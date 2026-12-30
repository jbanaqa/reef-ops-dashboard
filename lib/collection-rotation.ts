import { hydrateRotationAvailability, isDealBusters, rotationRead } from "./collection-rotation-availability";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { buildCollectionRotationPlan } from "@/lib/collection-rotation-plan";
import {
  getShopifyShopDomain,
  shopifyGraphql,
} from "@/lib/shopify";

const PRODUCT_PAGE_SIZE = 250;
const COLLECTION_PAGE_SIZE = 100;
const MAX_MOVES_PER_JOB = 250;
const JOB_POLL_INTERVAL_MS = 1_500;
const JOB_TIMEOUT_MS = 120_000;
// A deploy or terminated cron process can leave a run marked Running forever.
// Allow ample time for a real multi-chunk reorder before recovering it.
const STALE_RUN_AFTER_MS = 3 * 60 * 60 * 1_000;

async function assertNoActiveCollectionOperation(
  shop: string,
  collectionId: string
) {
  const staleBefore = new Date(Date.now() - STALE_RUN_AFTER_MS);

  await prisma.collectionRotationRun.updateMany({
    where: {
      shop,
      shopifyCollectionId: collectionId,
      status: "Running",
      startedAt: { lt: staleBefore },
    },
    data: {
      status: "Failed",
      errorMessage: "The collection operation stopped before it could finish.",
      completedAt: new Date(),
    },
  });

  const activeRun = await prisma.collectionRotationRun.findFirst({
    where: {
      shop,
      shopifyCollectionId: collectionId,
      status: "Running",
    },
    select: { id: true },
  });

  if (activeRun) {
    throw new Error("This collection already has an operation in progress.");
  }
}

// Two workers can finish planning together. Serialize only the claim, never
// hold a database transaction open during the Shopify network calls.
async function claimOperation(data: Prisma.CollectionRotationRunUncheckedCreateInput) {
  return prisma.$transaction(async tx => {
    const key = JSON.stringify(["rotation-run", data.shop, data.shopifyCollectionId]);
    await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    const active = await tx.collectionRotationRun.findFirst({
      where: { shop: data.shop, shopifyCollectionId: data.shopifyCollectionId, status: "Running" },
      select: { id: true },
    });
    if (active) throw new Error("This collection already has an operation in progress.");
    return tx.collectionRotationRun.create({ data });
  });
}

type ShopifyUserError = {
  field?: string[] | null;
  message: string;
};

export type CollectionProduct = {
  id: string;
  legacyResourceId: string;
  title: string;
  handle: string;
  // ACTIVE, ARCHIVED, or DRAFT - Shopify collection membership doesn't drop
  // a product just because it's been archived or unpublished, but neither
  // status is ever visible/purchasable on the storefront. See
  // collection-rotation-plan.ts, which excludes non-ACTIVE products from
  // scoring for the same reason it excludes out-of-stock ones: there's no
  // real "position" to compute for something Shopify won't actually show.
  status: string;
  onlineStoreUrl: string | null;
  featuredImage: {
    url: string;
    altText: string | null;
  } | null;
  createdAt: string;
};

export type ShopifyCollectionSummary = {
  id: string;
  legacyResourceId: string;
  title: string;
  handle: string;
  sortOrder: string;
  productsCount: number;
};

export type ShopifyCollection =
  ShopifyCollectionSummary & {
    products: CollectionProduct[];
  };

type ProductMove = {
  id: string;
  newPosition: string;
};

type CollectionsPageResponse = {
  data?: {
    collections?: {
      nodes: Array<{
        id: string;
        legacyResourceId: string;
        title: string;
        handle: string;
        sortOrder: string;
        productsCount: {
          count: number;
        };
      }>;
      pageInfo: {
        hasNextPage: boolean;
        endCursor: string | null;
      };
    };
  };
};

type CollectionPageResponse = {
  data?: {
    collection?: {
      id: string;
      legacyResourceId: string;
      title: string;
      handle: string;
      sortOrder: string;
      productsCount: {
        count: number;
      };
      products: {
        nodes: CollectionProduct[];
        pageInfo: {
          hasNextPage: boolean;
          endCursor: string | null;
        };
      };
    } | null;
  };
};

type CollectionUpdateResponse = {
  data?: {
    collectionUpdate?: {
      collection?: {
        id: string;
        sortOrder: string;
      } | null;
      job?: {
        id: string;
        done: boolean;
      } | null;
      userErrors: ShopifyUserError[];
    } | null;
  };
};

type CollectionReorderResponse = {
  data?: {
    collectionReorderProducts?: {
      job?: {
        id: string;
      } | null;
      userErrors: ShopifyUserError[];
    } | null;
  };
};

type JobResponse = {
  data?: {
    job?: {
      id: string;
      done: boolean;
    } | null;
  };
};

const COLLECTIONS_QUERY = `
  query CollectionsForRotation($after: String) {
    collections(first: ${COLLECTION_PAGE_SIZE}, after: $after) {
      nodes {
        id
        legacyResourceId
        title
        handle
        sortOrder
        productsCount {
          count
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

const COLLECTION_PRODUCTS_QUERY = `
  query CollectionProducts($id: ID!, $after: String) {
    collection(id: $id) {
      id
      legacyResourceId
      title
      handle
      sortOrder
      productsCount {
        count
      }
      products(first: ${PRODUCT_PAGE_SIZE}, after: $after) {
        nodes {
          id
          legacyResourceId
          title
          handle
          status
          onlineStoreUrl
          createdAt
          featuredImage {
            url
            altText
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

const UPDATE_COLLECTION_SORT_ORDER_MUTATION = `
  mutation UpdateCollectionSortOrder(
    $input: CollectionUpdateInput!
  ) {
    collectionUpdate(collection: $input) {
      collection {
        id
        sortOrder
      }
      job {
        id
        done
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const REORDER_COLLECTION_PRODUCTS_MUTATION = `
  mutation ReorderCollectionProducts(
    $id: ID!
    $moves: [MoveInput!]!
  ) {
    collectionReorderProducts(id: $id, moves: $moves) {
      job {
        id
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const JOB_QUERY = `
  query ShopifyJob($id: ID!) {
    job(id: $id) {
      id
      done
    }
  }
`;

function toCollectionGid(collectionId: string) {
  if (
    collectionId.startsWith(
      "gid://shopify/Collection/"
    )
  ) {
    return collectionId;
  }

  return `gid://shopify/Collection/${collectionId}`;
}

function formatUserErrors(
  errors: ShopifyUserError[]
) {
  return errors
    .map((error) => {
      const field = error.field?.length
        ? `${error.field.join(".")}: `
        : "";

      return `${field}${error.message}`;
    })
    .join("; ");
}

function sleep(milliseconds: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function arraysEqual(
  first: readonly string[],
  second: readonly string[]
) {
  if (first.length !== second.length) {
    return false;
  }

  return first.every(
    (value, index) =>
      value === second[index]
  );
}

function parseStoredProductIds(value: unknown) {
  if (!Array.isArray(value)) {
    throw new Error(
      "The saved product-order snapshot is invalid."
    );
  }

  const productIds = value.filter(
    (item): item is string =>
      typeof item === "string"
  );

  if (productIds.length !== value.length) {
    throw new Error(
      "The saved product-order snapshot contains invalid IDs."
    );
  }

  return productIds;
}

function validateTargetOrder(
  currentProductIds: readonly string[],
  targetProductIds: readonly string[]
) {
  if (
    currentProductIds.length !==
    targetProductIds.length
  ) {
    throw new Error(
      "The target order no longer matches the number of products in the collection."
    );
  }

  const currentIdSet =
    new Set(currentProductIds);

  const targetIdSet =
    new Set(targetProductIds);

  if (
    currentIdSet.size !==
    currentProductIds.length
  ) {
    throw new Error(
      "The current collection order contains duplicate product IDs."
    );
  }

  if (
    targetIdSet.size !==
    targetProductIds.length
  ) {
    throw new Error(
      "The target order contains duplicate product IDs."
    );
  }

  for (const productId of currentProductIds) {
    if (!targetIdSet.has(productId)) {
      throw new Error(
        "The target order does not contain the same products as the collection."
      );
    }
  }
}

export function createProductMoves(
  currentProductIds: readonly string[],
  targetProductIds: readonly string[]
): ProductMove[] {
  validateTargetOrder(
    currentProductIds,
    targetProductIds
  );

  const workingOrder = [
    ...currentProductIds,
  ];

  const moves: ProductMove[] = [];

  for (
    let targetIndex = 0;
    targetIndex <
    targetProductIds.length;
    targetIndex += 1
  ) {
    const desiredProductId =
      targetProductIds[targetIndex];

    if (
      workingOrder[targetIndex] ===
      desiredProductId
    ) {
      continue;
    }

    const currentIndex =
      workingOrder.indexOf(
        desiredProductId,
        targetIndex + 1
      );

    if (currentIndex === -1) {
      throw new Error(
        `Could not locate product ${desiredProductId} while preparing the Shopify moves.`
      );
    }

    moves.push({
      id: desiredProductId,
      newPosition: String(targetIndex),
    });

    workingOrder.splice(
      currentIndex,
      1
    );

    workingOrder.splice(
      targetIndex,
      0,
      desiredProductId
    );
  }

  return moves;
}

function chunkMoves(moves: ProductMove[]) {
  const chunks: ProductMove[][] = [];

  for (
    let index = 0;
    index < moves.length;
    index += MAX_MOVES_PER_JOB
  ) {
    chunks.push(
      moves.slice(
        index,
        index + MAX_MOVES_PER_JOB
      )
    );
  }

  return chunks;
}

async function waitForShopifyJob(
  jobId: string
) {
  const startedAt = Date.now();

  while (
    Date.now() - startedAt <
    JOB_TIMEOUT_MS
  ) {
    const response =
      await shopifyGraphql<JobResponse>(
        JOB_QUERY,
        {
          id: jobId,
        }
      );

    const job = response.data?.job;

    if (!job) {
      throw new Error(
        `Shopify job could not be found: ${jobId}`
      );
    }

    if (job.done) {
      return;
    }

    await sleep(
      JOB_POLL_INTERVAL_MS
    );
  }

  throw new Error(
    `Shopify did not finish the reorder within ${
      JOB_TIMEOUT_MS / 1000
    } seconds.`
  );
}

export async function listShopifyCollections() {
  const collections:
    ShopifyCollectionSummary[] = [];

  let after: string | null = null;

  do {
    const response: CollectionsPageResponse =
      await shopifyGraphql<CollectionsPageResponse>(
        COLLECTIONS_QUERY,
        {
          after,
        }
      );

    const connection =
      response.data?.collections;

    if (!connection) {
      throw new Error(
        "Shopify did not return a collection list."
      );
    }

    collections.push(
      ...connection.nodes.map(
        (collection) => ({
          id: collection.id,
          legacyResourceId: String(
            collection.legacyResourceId
          ),
          title: collection.title,
          handle: collection.handle,
          sortOrder:
            collection.sortOrder,
          productsCount:
            collection.productsCount.count,
        })
      )
    );

    after =
      connection.pageInfo.hasNextPage
        ? connection.pageInfo.endCursor
        : null;
  } while (after);

  return collections.sort(
    (first, second) =>
      second.productsCount -
        first.productsCount ||
      first.title.localeCompare(
        second.title
      )
  );
}

export async function getCollectionWithProducts(
  collectionId: string
): Promise<ShopifyCollection> {
  const gid =
    toCollectionGid(collectionId);

  let after: string | null = null;

  let baseCollection:
    | Omit<
        ShopifyCollection,
        "products"
      >
    | null = null;

  const products: CollectionProduct[] =
    [];

  do {
    const response: CollectionPageResponse =
      await rotationRead<CollectionPageResponse>(
        COLLECTION_PRODUCTS_QUERY,
        {
          id: gid,
          after,
        }
      );

    const collection =
      response.data?.collection;

    if (!collection) {
      throw new Error(
        `Shopify collection was not found: ${collectionId}`
      );
    }

    if (!baseCollection) {
      baseCollection = {
        id: collection.id,
        legacyResourceId: String(
          collection.legacyResourceId
        ),
        title: collection.title,
        handle: collection.handle,
        sortOrder:
          collection.sortOrder,
        productsCount:
          collection.productsCount.count,
      };
    }

    if (collection.id !== gid || collection.productsCount.count !== baseCollection.productsCount ||
        (collection.products.pageInfo.hasNextPage && (!collection.products.pageInfo.endCursor ||
        collection.products.pageInfo.endCursor === after || !collection.products.nodes.length)) ||
        products.length + collection.products.nodes.length > baseCollection.productsCount) {
      throw new Error("Collection changed during pagination. Please retry.");
    }

    products.push(
      ...collection.products.nodes
    );

    after =
      collection.products.pageInfo
        .hasNextPage
        ? collection.products.pageInfo
            .endCursor
        : null;
  } while (after);

  if (!baseCollection) {
    throw new Error(
      "Shopify returned no collection information."
    );
  }

  if (products.length !== baseCollection.productsCount || new Set(products.map(p => p.id)).size !== products.length) {
    throw new Error("Incomplete Shopify collection. Please retry.");
  }
  return {
    ...baseCollection,
    products,
  };
}

export async function getCollectionForRotation(collectionId: string) {
  const collection = await getCollectionWithProducts(collectionId);
  const prices = isDealBusters(getShopifyShopDomain(), collection.id);
  return { ...collection, products: await hydrateRotationAvailability(collection.products, prices) };
}

async function ensureManualSortOrder(
  collection: ShopifyCollection
) {
  if (
    collection.sortOrder === "MANUAL"
  ) {
    return;
  }

  const response =
    await shopifyGraphql<CollectionUpdateResponse>(
      UPDATE_COLLECTION_SORT_ORDER_MUTATION,
      {
        input: {
          id: collection.id,
          sortOrder: "MANUAL",
        },
      }
    );

  const payload =
    response.data?.collectionUpdate;

  if (!payload) {
    throw new Error(
      "Shopify did not return a collection update result."
    );
  }

  if (
    payload.userErrors.length > 0
  ) {
    throw new Error(
      `Shopify could not change the collection sorting to Manual: ${formatUserErrors(
        payload.userErrors
      )}`
    );
  }

  if (
    payload.job &&
    !payload.job.done
  ) {
    await waitForShopifyJob(
      payload.job.id
    );
  }

  const updatedCollection =
    await getCollectionWithProducts(
      collection.id
    );

  if (
    updatedCollection.sortOrder !==
    "MANUAL"
  ) {
    throw new Error(
      "Shopify did not change the collection sorting to Manual."
    );
  }
}

async function submitMoveChunk(
  collectionId: string,
  moves: ProductMove[]
) {
  if (moves.length === 0) {
    return null;
  }

  const response =
    await shopifyGraphql<CollectionReorderResponse>(
      REORDER_COLLECTION_PRODUCTS_MUTATION,
      {
        id: collectionId,
        moves,
      }
    );

  const payload =
    response.data
      ?.collectionReorderProducts;

  if (!payload) {
    throw new Error(
      "Shopify did not return a collection reorder result."
    );
  }

  if (
    payload.userErrors.length > 0
  ) {
    throw new Error(
      `Shopify rejected the collection reorder: ${formatUserErrors(
        payload.userErrors
      )}`
    );
  }

  if (!payload.job?.id) {
    throw new Error(
      "Shopify accepted the reorder but did not return a job ID."
    );
  }

  await waitForShopifyJob(
    payload.job.id
  );

  return payload.job.id;
}

async function applyTargetOrder(
  collectionId: string,
  currentProductIds: string[],
  targetProductIds: string[]
) {
  const moves = createProductMoves(
    currentProductIds,
    targetProductIds
  );

  const moveChunks =
    chunkMoves(moves);

  const jobIds: string[] = [];

  for (const moveChunk of moveChunks) {
    const jobId =
      await submitMoveChunk(
        collectionId,
        moveChunk
      );

    if (jobId) {
      jobIds.push(jobId);
    }
  }

  return {
    movesCount: moves.length,
    jobIds,
  };
}

export async function shuffleCollection(
  collectionId: string,
  triggerType = "Manual",
  explicitSeed?: string
) {
  const shop =
    getShopifyShopDomain();

  const originalCollection =
    await getCollectionForRotation(
      collectionId
    );

  if (
    originalCollection.products.length <
    2
  ) {
    throw new Error(
      "This collection needs at least two products before it can be shuffled."
    );
  }

  await assertNoActiveCollectionOperation(shop, originalCollection.id);

  const rotation =
    await prisma.collectionRotation.upsert({
      where: {
        shop_shopifyCollectionId: {
          shop,
          shopifyCollectionId:
            originalCollection.id,
        },
      },
      update: {
        collectionTitle:
          originalCollection.title,
        collectionHandle:
          originalCollection.handle,
      },
      create: {
        shop,
        shopifyCollectionId:
          originalCollection.id,
        collectionTitle:
          originalCollection.title,
        collectionHandle:
          originalCollection.handle,
      },
      include: {
        controlledProducts: {
          select: {
            shopifyProductId: true,
            position: true,
            zone: true,
          },
        },
      },
    });

  if (triggerType === "Scheduled" && !rotation.isEnabled) {
    throw new Error("Rotation is no longer enabled for this collection.");
  }

  const originalProductIds =
    originalCollection.products.map(
      (product) => product.id
    );

  let plan = await buildCollectionRotationPlan({
    shop,
    products: originalCollection.products,
    rotation,
    seed: explicitSeed,
  });

  let targetProductIds = plan.targetProductIds;

  const run =
    await claimOperation({
      rotationId: rotation.id,
      shop,
      shopifyCollectionId:
        originalCollection.id,
      collectionTitle:
        originalCollection.title,
      triggerType,
      status: "Running",
      productCount:
        originalProductIds.length,
      previousProductIds:
        originalProductIds,
      shuffledProductIds:
        targetProductIds,
      scoringSnapshot: plan,
    });

  try {
    await ensureManualSortOrder(
      originalCollection
    );

    const latestCollection =
      await getCollectionForRotation(
        originalCollection.id
      );

    const latestProductIds =
      latestCollection.products.map(
        (product) => product.id
      );

    if (
      !arraysEqual(
        originalProductIds,
        latestProductIds
      ) || latestCollection.products.some((p, i) =>
        p.availability !== originalCollection.products[i].availability ||
        p.minimumDiscount !== originalCollection.products[i].minimumDiscount ||
        p.onlineQuantity !== originalCollection.products[i].onlineQuantity)
    ) {
      plan = await buildCollectionRotationPlan({
        shop,
        products: latestCollection.products,
        rotation,
        seed: plan.seed,
      });
      targetProductIds = plan.targetProductIds;

      await prisma.collectionRotationRun.update({
        where: {
          id: run.id,
        },
        data: {
          productCount:
            latestProductIds.length,
          previousProductIds:
            latestProductIds,
          shuffledProductIds:
            targetProductIds,
          scoringSnapshot: plan,
        },
      });
    }

    // Stop if a staff edit during the Shopify reads invalidated this plan.
    const latest = await prisma.collectionRotation.findUniqueOrThrow({
      where: { id: rotation.id },
      include: { controlledProducts: true },
    });
    const settings = (r: typeof rotation) => JSON.stringify([
      r.strategy, r.performanceWeight, r.exposureWeight, r.freshnessWeight, r.explorationWeight,
      r.analyticsLookbackDays, r.controlledTopCount, r.controlledBottomCount, r.isEnabled,
      r.controlledProducts.map(p => [p.zone, p.position, p.shopifyProductId]).sort(),
    ]);
    if (settings(latest) !== settings(rotation) || latestCollection.sortOrder !== "MANUAL") {
      throw new Error("Collection rotation settings changed. Refresh and retry.");
    }

    const reorderResult =
      await applyTargetOrder(
        latestCollection.id,
        latestProductIds,
        targetProductIds
      );

    const verifiedCollection =
      await getCollectionWithProducts(
        latestCollection.id
      );

    const verifiedProductIds =
      verifiedCollection.products.map(
        (product) => product.id
      );

    if (
      !arraysEqual(
        verifiedProductIds,
        targetProductIds
      )
    ) {
      throw new Error(
        "Shopify finished the reorder, but the final collection order did not match the generated order."
      );
    }

    const completedAt =
      new Date();

    await prisma.$transaction([
      prisma.collectionRotationRun.update({
        where: {
          id: run.id,
        },
        data: {
          status: "Completed",
          shopifyJobIds:
            reorderResult.jobIds,
          completedAt,
        },
      }),

      prisma.collectionRotation.update({
        where: {
          id: rotation.id,
        },
        data: {
          lastShuffledAt:
            completedAt,
          lastStatus: "Completed",
          lastError: null,
        },
      }),
    ]);

    return {
      runId: run.id,
      collection: {
        id: verifiedCollection.id,
        title:
          verifiedCollection.title,
        handle:
          verifiedCollection.handle,
        productCount:
          verifiedCollection.products
            .length,
      },
      controlledTopCount: Math.min(rotation.controlledTopCount, plan.scores.length),
      controlledAssignedCount: plan.appliedPins.filter(p => p.zone === "TOP").length,
      controlledBottomCount: Math.min(rotation.controlledBottomCount, plan.scores.length),
      controlledBottomAssignedCount: plan.appliedPins.filter(p => p.zone === "BOTTOM").length,
      skippedPins: plan.skippedPins,
      movesCount:
        reorderResult.movesCount,
      jobIds: reorderResult.jobIds,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown collection shuffle error.";

    await prisma.$transaction([
      prisma.collectionRotationRun.update({
        where: {
          id: run.id,
        },
        data: {
          status: "Failed",
          errorMessage: message,
          completedAt: new Date(),
        },
      }),

      prisma.collectionRotation.update({
        where: {
          id: rotation.id,
        },
        data: {
          lastStatus: "Failed",
          lastError: message,
        },
      }),
    ]);

    throw error;
  }
}

export async function undoLastCollectionShuffle(
  collectionId: string
) {
  const shop =
    getShopifyShopDomain();

  const collection =
    await getCollectionWithProducts(
      collectionId
    );

  const rotation =
    await prisma.collectionRotation.findUnique({
      where: {
        shop_shopifyCollectionId: {
          shop,
          shopifyCollectionId:
            collection.id,
        },
      },
    });

  if (!rotation) {
    throw new Error(
      "This collection does not have a saved shuffle to undo."
    );
  }

  await assertNoActiveCollectionOperation(shop, collection.id);

  const originalRun =
    await prisma.collectionRotationRun.findFirst({
      where: {
        rotationId: rotation.id,
        status: "Completed",
        undoneAt: null,
        triggerType: {
          in: [
            "Manual",
            "Batch",
            "Scheduled",
          ],
        },
      },
      orderBy: {
        completedAt: "desc",
      },
    });

  if (!originalRun) {
    throw new Error(
      "This collection does not have a completed shuffle available to undo."
    );
  }

  const savedPreviousIds =
    parseStoredProductIds(
      originalRun.previousProductIds
    );

  const currentProductIds =
    collection.products.map(
      (product) => product.id
    );

  const currentIdSet =
    new Set(currentProductIds);

  const savedIdSet =
    new Set(savedPreviousIds);

  const restoredExistingIds =
    savedPreviousIds.filter(
      (productId) =>
        currentIdSet.has(productId)
    );

  const newlyAddedIds =
    currentProductIds.filter(
      (productId) =>
        !savedIdSet.has(productId)
    );

  const targetProductIds = [
    ...restoredExistingIds,
    ...newlyAddedIds,
  ];

  validateTargetOrder(
    currentProductIds,
    targetProductIds
  );

  const undoRun =
    await claimOperation({
      rotationId: rotation.id,
      shop,
      shopifyCollectionId:
        collection.id,
      collectionTitle:
        collection.title,
      triggerType: "Undo",
      status: "Running",
      productCount:
        currentProductIds.length,
      previousProductIds:
        currentProductIds,
      shuffledProductIds:
        targetProductIds,
    });

  try {
    await ensureManualSortOrder(
      collection
    );

    const latestCollection =
      await getCollectionWithProducts(
        collection.id
      );

    const latestProductIds =
      latestCollection.products.map(
        (product) => product.id
      );

    const latestIdSet =
      new Set(latestProductIds);

    const latestSavedIdSet =
      new Set(savedPreviousIds);

    const latestRestoredIds =
      savedPreviousIds.filter(
        (productId) =>
          latestIdSet.has(productId)
      );

    const latestNewIds =
      latestProductIds.filter(
        (productId) =>
          !latestSavedIdSet.has(
            productId
          )
      );

    const latestTargetIds = [
      ...latestRestoredIds,
      ...latestNewIds,
    ];

    validateTargetOrder(
      latestProductIds,
      latestTargetIds
    );

    await prisma.collectionRotationRun.update({
      where: {
        id: undoRun.id,
      },
      data: {
        productCount:
          latestProductIds.length,
        previousProductIds:
          latestProductIds,
        shuffledProductIds:
          latestTargetIds,
      },
    });

    const reorderResult =
      await applyTargetOrder(
        latestCollection.id,
        latestProductIds,
        latestTargetIds
      );

    const verifiedCollection =
      await getCollectionWithProducts(
        latestCollection.id
      );

    const verifiedProductIds =
      verifiedCollection.products.map(
        (product) => product.id
      );

    if (
      !arraysEqual(
        verifiedProductIds,
        latestTargetIds
      )
    ) {
      throw new Error(
        "Shopify finished the undo operation, but the restored order did not match the saved order."
      );
    }

    const completedAt =
      new Date();

    await prisma.$transaction([
      prisma.collectionRotationRun.update({
        where: {
          id: undoRun.id,
        },
        data: {
          status: "Completed",
          shopifyJobIds:
            reorderResult.jobIds,
          completedAt,
        },
      }),

      prisma.collectionRotationRun.update({
        where: {
          id: originalRun.id,
        },
        data: {
          status: "Undone",
          undoneAt: completedAt,
        },
      }),

      prisma.collectionRotation.update({
        where: {
          id: rotation.id,
        },
        data: {
          lastStatus:
            "Undo Completed",
          lastError: null,
        },
      }),
    ]);

    return {
      runId: undoRun.id,
      undoneRunId:
        originalRun.id,
      collection: {
        id: verifiedCollection.id,
        title:
          verifiedCollection.title,
        handle:
          verifiedCollection.handle,
        productCount:
          verifiedCollection.products
            .length,
      },
      movesCount:
        reorderResult.movesCount,
      jobIds:
        reorderResult.jobIds,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown collection undo error.";

    await prisma.$transaction([
      prisma.collectionRotationRun.update({
        where: {
          id: undoRun.id,
        },
        data: {
          status: "Failed",
          errorMessage: message,
          completedAt: new Date(),
        },
      }),

      prisma.collectionRotation.update({
        where: {
          id: rotation.id,
        },
        data: {
          lastStatus:
            "Undo Failed",
          lastError: message,
        },
      }),
    ]);

    throw error;
  }
}
