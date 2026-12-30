import {
  NextRequest,
  NextResponse,
} from "next/server";

import { prisma } from "@/lib/prisma";

import {
  getShopifyShopDomain,
} from "@/lib/shopify";

import {
  getCollectionWithProducts,
  getCollectionForRotation,
} from "@/lib/collection-rotation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ControlledAssignmentInput = {
  position?: unknown;
  productId?: unknown;
};

type SaveControlBody = {
  collectionId?: unknown;
  controlRevision?: unknown;
  controlledTopCount?: unknown;
  assignments?: unknown;
  controlledBottomCount?: unknown;
  bottomAssignments?: unknown;
};

class CollectionMembershipChangedError extends Error {}

// Ignore metadata updates from previews, scheduling and other tabs. A revision
// represents the edit being replaced, including pins outside the collection.
function controlRevision(rotation: {
  controlledTopCount: number;
  controlledBottomCount: number;
  controlledProducts: {zone: string; position: number; shopifyProductId: string}[];
} | null) {
  return JSON.stringify([rotation?.controlledTopCount ?? 0, rotation?.controlledBottomCount ?? 0,
    (rotation?.controlledProducts ?? []).map(p => [p.zone, p.position, p.shopifyProductId]).sort()]);
}

function normalizeCollectionId(
  value: unknown
) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

export async function GET(
  request: NextRequest
) {
  try {
    const collectionId =
      normalizeCollectionId(
        request.nextUrl.searchParams.get(
          "collectionId"
        )
      );

    if (!collectionId) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "collectionId is required.",
        },
        {
          status: 400,
        }
      );
    }

    const shop =
      getShopifyShopDomain();

    const [collection, rotation] =
      await Promise.all([
        getCollectionForRotation(
          collectionId
        ),

        prisma.collectionRotation.findUnique({
          where: {
            shop_shopifyCollectionId: {
              shop,
              shopifyCollectionId:
                collectionId.startsWith(
                  "gid://"
                )
                  ? collectionId
                  : `gid://shopify/Collection/${collectionId}`,
            },
          },
          include: {
            controlledProducts: {
              orderBy: {
                position: "asc",
              },
            },
          },
        }),
      ]);

    const liveProductIds = new Set(collection.products.map(p => p.id));
    const currentAssignments = rotation?.controlledProducts ?? [];
    const missing = currentAssignments.filter(p => !liveProductIds.has(p.shopifyProductId));

    const topAssignments =
      currentAssignments
        .filter(
          (assignment) =>
            assignment.zone === "TOP"
        )
        .map((assignment) => ({
          position: assignment.position,
          productId:
            assignment.shopifyProductId,
        }));

    const bottomAssignments =
      currentAssignments
        .filter(
          (assignment) =>
            assignment.zone === "BOTTOM"
        )
        .map((assignment) => ({
          position: assignment.position,
          productId:
            assignment.shopifyProductId,
        }));

    return NextResponse.json({
      ok: true,

      collection: {
        id: collection.id,
        title: collection.title,
        handle: collection.handle,
        productCount:
          collection.products.length,
      },

      controlledTopCount:
        rotation?.controlledTopCount ??
        0,

      assignments: topAssignments,

      controlledBottomCount:
        rotation?.controlledBottomCount ??
        0,

      bottomAssignments: bottomAssignments,

      controlRevision: controlRevision(rotation),
      products: [
        ...collection.products.map(p => ({
          id: p.id, title: p.title, handle: p.handle, availability: p.availability,
          imageUrl: p.featuredImage?.url ?? null,
        })),
        ...missing.map(p => ({
          id: p.shopifyProductId, title: p.productTitle, handle: p.productHandle,
          imageUrl: p.imageUrl, availability: "MISSING",
        })),
      ],
    });
  } catch (error) {
    console.error(
      "Failed to load controlled products:",
      error
    );

    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to load controlled products.",
      },
      {
        status: 500,
      }
    );
  }
}

export async function POST(
  request: NextRequest
) {
  try {
    const body =
      (await request.json()) as SaveControlBody;

    const collectionId =
      normalizeCollectionId(
        body.collectionId
      );

    if (!collectionId) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "collectionId is required.",
        },
        {
          status: 400,
        }
      );
    }

    const collection =
      await getCollectionWithProducts(
        collectionId
      );

    const shop = getShopifyShopDomain();
    const where = { shop_shopifyCollectionId: { shop, shopifyCollectionId: collection.id } };
    const existing = await prisma.collectionRotation.findUnique({ where, include: { controlledProducts: true } });
    const conflict = "Fixed product positions have changed. Reopen Fixed product positions before saving.";
    if (body.controlRevision !== controlRevision(existing)) throw new CollectionMembershipChangedError(conflict);
    const controlledTopCount = Number(body.controlledTopCount);
    const controlledBottomCount = Number(body.controlledBottomCount);
    // A collection may shrink below its saved capacity. Never truncate a pin
    // silently. Preserve the previous capacity until staff explicitly shrink it.
    const capacity = Math.max(collection.products.length,
      (existing?.controlledTopCount ?? 0) + (existing?.controlledBottomCount ?? 0));
    if (!Array.isArray(body.assignments) || !Array.isArray(body.bottomAssignments) ||
        !Number.isInteger(controlledTopCount) || controlledTopCount < 0 ||
        !Number.isInteger(controlledBottomCount) || controlledBottomCount < 0 ||
        controlledTopCount + controlledBottomCount > capacity) {
      return NextResponse.json({ok: false, error: "Check the number of fixed positions and refresh the collection."}, {status: 400});
    }

    const productById =
      new Map(
        collection.products.map(
          (product) => [
            product.id,
            product,
          ]
        )
      );

    const usedProductIds =
      new Set<string>();

    function parseZoneAssignments(
      zone: "TOP" | "BOTTOM",
      rawInput: unknown,
      zoneCount: number
    ) {
      const rawAssignments =
        Array.isArray(rawInput)
          ? (rawInput as ControlledAssignmentInput[])
          : [];

      const usedPositions =
        new Set<number>();

      return rawAssignments.map(
        (assignment) => {
          const position =
            typeof assignment.position ===
            "number"
              ? Math.floor(
                  assignment.position
                )
              : Number(
                  assignment.position
                );

          const productId =
            typeof assignment.productId ===
            "string"
              ? assignment.productId.trim()
              : "";

          if (
            !Number.isInteger(position) ||
            position < 1 ||
            position > zoneCount
          ) {
            throw new Error(
              `Position ${position} is outside the controlled ${zone === "TOP" ? "top" : "bottom"} range.`
            );
          }

          const saved = existing?.controlledProducts.find(pin =>
            pin.zone === zone && pin.position === position && pin.shopifyProductId === productId);
          const product = productById.get(productId) ?? (saved && {
            id: productId, title: saved.productTitle, handle: saved.productHandle,
            featuredImage: { url: saved.imageUrl },
          });

          if (!product) {
            throw new CollectionMembershipChangedError(
              `The product assigned to ${zone === "TOP" ? "top" : "bottom"} position ${position} is no longer in this collection. Reopen Fixed product positions to refresh the list, then try again.`
            );
          }

          if (
            usedPositions.has(position)
          ) {
            throw new Error(
              `${zone === "TOP" ? "Top" : "Bottom"} position ${position} was assigned more than once.`
            );
          }

          if (
            usedProductIds.has(productId)
          ) {
            throw new Error(
              `${product.title} was assigned more than once - a product can only be pinned to one position.`
            );
          }

          usedPositions.add(position);
          usedProductIds.add(productId);

          return {
            zone,
            position,
            shopifyProductId:
              product.id,
            productTitle:
              product.title,
            productHandle:
              product.handle,
            imageUrl:
              product.featuredImage
                ?.url ?? null,
          };
        }
      );
    }

    const topAssignments =
      parseZoneAssignments(
        "TOP",
        body.assignments,
        controlledTopCount
      );

    const bottomAssignments =
      parseZoneAssignments(
        "BOTTOM",
        body.bottomAssignments,
        controlledBottomCount
      );

    const assignments = [
      ...topAssignments,
      ...bottomAssignments,
    ];

    const revision = await prisma.$transaction(async tx => {
      // Serialize saves even on a brand-new collection with no rotation row.
      const lock = JSON.stringify(["rotation-controls", shop, collection.id]);
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
      const latest = await tx.collectionRotation.findUnique({ where, include: { controlledProducts: true } });
      if (controlRevision(latest) !== body.controlRevision) throw new CollectionMembershipChangedError(conflict);
      const config = {
        collectionTitle: collection.title, collectionHandle: collection.handle,
        controlledTopCount, controlledBottomCount,
      };
      const rotation = await tx.collectionRotation.upsert({
        where, update: config, create: { ...where.shop_shopifyCollectionId, ...config },
      });
      await tx.collectionControlledProduct.deleteMany({ where: { rotationId: rotation.id } });
      if (assignments.length) await tx.collectionControlledProduct.createMany({
        data: assignments.map(pin => ({ rotationId: rotation.id, ...pin })),
      });
      return controlRevision({ ...config, controlledProducts: assignments });
    });

    return NextResponse.json({
      ok: true,
      controlRevision: revision,
      controlledTopCount,
      controlledAssignedCount:
        topAssignments.length,
      controlledBottomCount,
      controlledBottomAssignedCount:
        bottomAssignments.length,
    });
  } catch (error) {
    if (error instanceof CollectionMembershipChangedError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
    }

    console.error(
      "Failed to save controlled products:",
      error
    );

    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Failed to save controlled products.",
      },
      {
        status: 500,
      }
    );
  }
}
