import { createSign, randomUUID } from "node:crypto";

import { getCollectionRotationIntervalMinutes } from "@/lib/collection-rotation-schedule";
import { prisma } from "@/lib/prisma";
import {
  getShopifyShopDomain,
  shopifyGraphql,
} from "@/lib/shopify";

export type AnalyticsSource = "SHOPIFY_REPORTS" | "GA4";

type AnalyticsRow = {
  productId: string;
  productTitle: string | null;
  productViews: number;
  listViews: number;
  listClicks: number;
  addsToCart: number;
  purchases: number;
  unitsSold: number;
  revenue: number;
};

type ShopifyQlResponse = {
  data?: {
    shopifyqlQuery?: {
      parseErrors: string[];
      tableData?: {
        columns: Array<{
          name: string;
          dataType: string;
          displayName: string;
        }>;
        rows: unknown[];
      } | null;
    } | null;
  };
};

const SHOPIFY_REPORT_QUERY = `
  query CollectionRotationSales($query: String!) {
    shopifyqlQuery(query: $query) {
      parseErrors
      tableData {
        columns {
          name
          dataType
          displayName
        }
        rows
      }
    }
  }
`;

function numberValue(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeProductId(value: unknown) {
  const text = String(value ?? "").trim();
  const gidMatch = text.match(/^gid:\/\/shopify\/Product\/(\d+)$/i);

  if (gidMatch) {
    return gidMatch[1];
  }

  const shopifyItemMatch = text.match(/^shopify_[A-Z]{2}_(\d+)_\d+$/i);

  if (shopifyItemMatch) {
    return shopifyItemMatch[1];
  }

  return /^\d+$/.test(text) ? text : "";
}

function rowObject(
  row: unknown,
  columns: Array<{ name: string }>
) {
  if (Array.isArray(row)) {
    return Object.fromEntries(
      columns.map((column, index) => [column.name, row[index]])
    );
  }

  return typeof row === "object" && row !== null
    ? (row as Record<string, unknown>)
    : {};
}

const SALES_REPORT_LIMIT = 1000;
const MAX_SALES_PAGES = 10;
const SALES_FIELDS = ["product_id", "product_title", "net_items_sold", "orders", "net_sales"];
const SHOP_TIME_ZONE = "America/Los_Angeles";

export function rotationSalesWindow(lookbackDays: number, periodOffset: number, now: Date) {
  if (!Number.isInteger(lookbackDays) || lookbackDays < 1 || ![0, 1].includes(periodOffset)) {
    throw new Error("Invalid sales reporting period.");
  }
  // ShopifyQL includes both dates. Move calendar dates, never 24-hour offsets
  // from the current instant (a Pacific day can last 23 or 25 hours).
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: SHOP_TIME_ZONE,
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  const day = (offset: number) =>
    new Date(Date.parse(today + "T00:00:00Z") + offset * 86_400_000).toISOString().slice(0, 10);
  function midnight(date: string) {
    // At 08 UTC it's either midnight or 1 am, before the 2 am DST change.
    const offset = new Intl.DateTimeFormat("en-US", {
      timeZone: SHOP_TIME_ZONE, timeZoneName: "longOffset",
    }).formatToParts(new Date(date + "T08:00:00Z"))
      .find((part) => part.type === "timeZoneName")?.value.slice(3);
    if (!offset) throw new Error("Could not determine Pacific midnight.");
    return new Date(date + "T00:00:00" + offset);
  }
  const end = -periodOffset * lookbackDays;
  const since = day(end - lookbackDays + 1);
  return {
    since,
    until: day(end),
    windowStartedAt: midnight(since),
    windowEndedAt: periodOffset === 0 ? now : new Date(midnight(day(end + 1)).getTime() - 1),
  };
}

function salesMetric(value: unknown, name: string) {
  if (
    (typeof value !== "number" && (typeof value !== "string" || !value.trim())) ||
    !Number.isFinite(Number(value)) ||
    (name !== "net_sales" && !Number.isSafeInteger(Number(value)))
  ) {
    throw new Error(`Incomplete Shopify sales report: invalid ${name}.`);
  }
  return Number(value);
}

async function fetchSalesPage(query: string) {
  const response = await shopifyGraphql<ShopifyQlResponse>(
    SHOPIFY_REPORT_QUERY,
    { query }
  );
  const result = response.data?.shopifyqlQuery;

  if (!result || !Array.isArray(result.parseErrors)) {
    throw new Error("Shopify did not return complete report data.");
  }

  if (result.parseErrors.length > 0) {
    throw new Error(
      `ShopifyQL could not parse the sales report: ${result.parseErrors.join(
        "; "
      )}`
    );
  }

  const table = result.tableData;
  if (
    !Array.isArray(table?.rows) || !Array.isArray(table.columns) ||
    !SALES_FIELDS.every((field) => table.columns.some((column) => column?.name === field))
  ) {
    throw new Error("Shopify returned an incomplete sales report.");
  }
  if (table.rows.length > SALES_REPORT_LIMIT) {
    throw new Error("Incomplete Shopify sales report: page exceeds requested limit.");
  }
  return table.rows.map((raw) => {
    const row = rowObject(raw, table.columns);
    if (!SALES_FIELDS.every((field) => row[field] !== undefined) ||
        (row.product_title !== null && typeof row.product_title !== "string")) {
      throw new Error("Incomplete Shopify sales report row.");
    }
    return row;
  });
}

function salesBoundary(row: Record<string, unknown>) {
  return JSON.stringify(SALES_FIELDS.map((field) => row[field]));
}

export async function fetchShopifyReportMetrics(
  lookbackDays: number,
  periodOffset = 0,
  now = new Date()
): Promise<AnalyticsRow[]> {
  const { since, until } = rotationSalesWindow(lookbackDays, periodOffset, now);
  const query = [
    "FROM sales",
    "SHOW net_items_sold, orders, net_sales",
    "GROUP BY product_id, product_title",
    `SINCE ${since}`,
    `UNTIL ${until}`,
    "ORDER BY product_id ASC, product_title ASC",
    `LIMIT ${SALES_REPORT_LIMIT}`,
  ].join(" ");
  const rows: AnalyticsRow[] = [];
  const groups = new Set<string>();
  let boundary: string | undefined;
  for (let page = 0; page < MAX_SALES_PAGES; page++) {
    // Re-read the previous last group, including its metrics. If the sort
    // shifted, the report changed or Shopify ignored OFFSET, don't publish.
    const offset = page * (SALES_REPORT_LIMIT - 1);
    const batch = await fetchSalesPage(offset ? `${query} OFFSET ${offset}` : query);
    if (boundary && (!batch.length || salesBoundary(batch[0]) !== boundary)) {
      throw new Error("Incomplete Shopify sales report: page boundary changed.");
    }
    for (const row of batch.slice(boundary ? 1 : 0)) {
      const productId = row.product_id === null ? null : normalizeProductId(row.product_id);
      const group = JSON.stringify([productId, row.product_title]);
      if (groups.has(group)) {
        throw new Error("Incomplete Shopify sales report: duplicate product and title.");
      }
      groups.add(group);
      // A renamed product may have multiple distinct titles. Custom sales
      // without a Shopify product cannot participate in rotation.
      if (productId === null) continue;
      if (!productId || !/^[1-9]\d*$/.test(productId)) {
        throw new Error("Incomplete Shopify sales report: invalid product ID.");
      }
      rows.push({
        productId,
        productTitle: String(row.product_title ?? "").trim() || null,
        productViews: 0,
        listViews: 0,
        listClicks: 0,
        addsToCart: 0,
        purchases: salesMetric(row.orders, "orders"),
        unitsSold: salesMetric(row.net_items_sold, "net_items_sold"),
        revenue: salesMetric(row.net_sales, "net_sales"),
      });
    }
    if (batch.length < SALES_REPORT_LIMIT) {
      if (groups.size && !rows.length) {
        throw new Error("Incomplete Shopify sales report: no identifiable products.");
      }
      return rows;
    }
    boundary = salesBoundary(batch[batch.length - 1]);
  }
  throw new Error("Shopify sales report still full at the page safety limit. Rotation paused.");
}

function base64Url(value: string | Buffer) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

async function getGoogleAccessToken() {
  const email = process.env.GA4_SERVICE_ACCOUNT_EMAIL;
  const privateKey = process.env.GA4_SERVICE_ACCOUNT_PRIVATE_KEY?.replace(
    /\\n/g,
    "\n"
  );

  if (!email || !privateKey) {
    throw new Error(
      "GA4_SERVICE_ACCOUNT_EMAIL and GA4_SERVICE_ACCOUNT_PRIVATE_KEY are required."
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({
      iss: email,
      scope: "https://www.googleapis.com/auth/analytics.readonly",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })
  );
  const unsignedToken = `${header}.${claims}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsignedToken);
  signer.end();
  const assertion = `${unsignedToken}.${base64Url(
    signer.sign(privateKey)
  )}`;
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const data = (await response.json()) as {
    access_token?: string;
    error_description?: string;
  };

  if (!response.ok || !data.access_token) {
    throw new Error(
      data.error_description || "Google did not issue an analytics token."
    );
  }

  return data.access_token;
}

export async function fetchGa4Metrics(
  lookbackDays: number
): Promise<AnalyticsRow[]> {
  const propertyId = process.env.GA4_PROPERTY_ID?.replace(
    /^properties\//,
    ""
  );

  if (!propertyId) {
    throw new Error("GA4_PROPERTY_ID is required.");
  }

  const accessToken = await getGoogleAccessToken();
  const response = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        dateRanges: [{ startDate: `${lookbackDays}daysAgo`, endDate: "yesterday" }],
        dimensions: [{ name: "itemId" }, { name: "itemName" }],
        metrics: [
          { name: "itemViewEvents" },
          { name: "itemsViewedInList" },
          { name: "itemListClickEvents" },
          { name: "itemsAddedToCart" },
          { name: "itemsPurchased" },
          { name: "itemRevenue" },
        ],
        limit: "100000",
      }),
    }
  );
  const data = (await response.json()) as {
    rows?: Array<{
      dimensionValues?: Array<{ value?: string }>;
      metricValues?: Array<{ value?: string }>;
    }>;
    error?: { message?: string };
  };

  if (!response.ok) {
    throw new Error(data.error?.message || "GA4 report request failed.");
  }

  return (data.rows ?? [])
    .map((row) => {
      const dimensions = row.dimensionValues ?? [];
      const metrics = row.metricValues ?? [];

      return {
        productId: normalizeProductId(dimensions[0]?.value),
        productTitle: dimensions[1]?.value || null,
        productViews: Math.round(numberValue(metrics[0]?.value)),
        listViews: Math.round(numberValue(metrics[1]?.value)),
        listClicks: Math.round(numberValue(metrics[2]?.value)),
        addsToCart: Math.round(numberValue(metrics[3]?.value)),
        purchases: Math.round(numberValue(metrics[4]?.value)),
        unitsSold: Math.round(numberValue(metrics[4]?.value)),
        revenue: numberValue(metrics[5]?.value),
      };
    })
    .filter((row) => row.productId);
}

function aggregateAnalyticsRows(rows: AnalyticsRow[]): AnalyticsRow[] {
  const byProductId = new Map<string, AnalyticsRow>();

  for (const row of rows) {
    const existing = byProductId.get(row.productId);

    if (!existing) {
      byProductId.set(row.productId, { ...row });
      continue;
    }

    // Different tracking sources (or a Shopify integration change mid-window)
    // can report the same product under more than one item ID string ‑ e.g.
    // a bare numeric ID from one tag and "shopify_US_<productId>_<variantId>"
    // from another. normalizeProductId() collapses both to the same product
    // ID, so once that happens here we combine their metrics instead of
    // letting the second row silently overwrite the first.
    existing.productTitle = existing.productTitle ?? row.productTitle;
    existing.productViews += row.productViews;
    existing.listViews += row.listViews;
    existing.listClicks += row.listClicks;
    existing.addsToCart += row.addsToCart;
    existing.purchases += row.purchases;
    existing.unitsSold += row.unitsSold;
    existing.revenue += row.revenue;
  }

  return [...byProductId.values()];
}

export function getAnalyticsAvailability() {
  return {
    shopifyReports: true,
    ga4: Boolean(
      process.env.GA4_PROPERTY_ID &&
        process.env.GA4_SERVICE_ACCOUNT_EMAIL &&
        process.env.GA4_SERVICE_ACCOUNT_PRIVATE_KEY
    ),
  };
}

// Legacy syncs are append-only upserts with no record of which period was
// refreshed. Version the sync ID to distinguish complete replacements and
// isolate prior-period attempts without changing the UI's source field.
function salesSyncScope(shop: string, lookbackDays: number, periodOffset: number) {
  return {
    shop, lookbackDays, source: "SHOPIFY_REPORTS",
    id: { startsWith: `sales-v2-${periodOffset}-` },
  };
}

const newestSyncFirst = [{ startedAt: "desc" as const }, { id: "desc" as const }];

export async function readRotationSalesSnapshot(shop: string, lookbackDays: number, periodOffset = 0) {
  const scope = salesSyncScope(shop, lookbackDays, periodOffset);
  // Read the receipt and rows from the same snapshot even if a second
  // refresh commits between statements. A real, complete 0-row report is OK.
  return prisma.$transaction(async (tx) => {
    const sync = await tx.collectionAnalyticsSync.findFirst({
      where: scope, orderBy: newestSyncFirst,
    });
    if (sync?.status !== "Completed" || !sync.completedAt) {
      throw new Error(`No complete ${lookbackDays}-day Shopify sales snapshot. Refresh analytics before rotating.`);
    }
    const age = Date.now() - sync.startedAt.getTime();
    if (age > (getCollectionRotationIntervalMinutes() + 30) * 60_000) {
      throw new Error(`Stale ${lookbackDays}-day Shopify sales snapshot. Refresh analytics before rotating.`);
    }
    const rows = await tx.collectionProductAnalytics.findMany({
      where: { shop, source: scope.source, lookbackDays, periodOffset },
    });
    const syncedAt = sync.completedAt;
    const { windowStartedAt, windowEndedAt } = rotationSalesWindow(lookbackDays, periodOffset, sync.startedAt);
    if (
      rows.length !== sync.rowCount || rows.length !== sync.matchedCount ||
      rows.some((row) => row.syncedAt.getTime() !== syncedAt.getTime() ||
        row.windowStartedAt.getTime() !== windowStartedAt.getTime() ||
        row.windowEndedAt.getTime() !== windowEndedAt.getTime())
    ) {
      throw new Error(`Incomplete ${lookbackDays}-day Shopify sales snapshot. Refresh analytics before rotating.`);
    }
    return { rows, syncedAt };
  }, { isolationLevel: "RepeatableRead" });
}

export async function syncCollectionAnalytics(
  source: AnalyticsSource,
  lookbackDays: number,
  periodOffset = 0
) {
  const shop = getShopifyShopDomain();
  const normalizedLookback = Math.min(
    90,
    Math.max(7, Math.round(lookbackDays))
  );
  const scope = salesSyncScope(shop, normalizedLookback, periodOffset);
  const sync = await prisma.collectionAnalyticsSync.create({
    data: {
      shop, source, lookbackDays: normalizedLookback,
      ...(source === "SHOPIFY_REPORTS" ? { id: scope.id.startsWith + randomUUID() } : {}),
    },
  });

  try {
    const rawRows = source === "GA4"
      ? await fetchGa4Metrics(normalizedLookback)
      : await fetchShopifyReportMetrics(normalizedLookback, periodOffset, sync.startedAt);
    const rows = aggregateAnalyticsRows(rawRows);
    const key = { shop, source, lookbackDays: normalizedLookback, periodOffset };
    if (source === "SHOPIFY_REPORTS") {
      const { windowStartedAt, windowEndedAt } =
        rotationSalesWindow(normalizedLookback, periodOffset, sync.startedAt);
      await prisma.$transaction(async (tx) => {
        // Fetch outside the lock. An older, slower response must never
        // overwrite a more recent sync, including one with zero sales.
        const lock = JSON.stringify(key);
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
        const latest = await tx.collectionAnalyticsSync.findFirst({
          where: scope, orderBy: newestSyncFirst, select: { id: true },
        });
        if (latest?.id !== sync.id) {
          throw new Error("Sales refresh superseded by a newer report.");
        }
        const syncedAt = new Date();
        await tx.collectionProductAnalytics.deleteMany({ where: key });
        if (rows.length) {
          // Combine returns across different titles for the same product
          // before applying the existing nonnegative scoring boundaries.
          await tx.collectionProductAnalytics.createMany({
            data: rows.map((row) => ({
              ...key, ...row, windowStartedAt, windowEndedAt, syncedAt,
              purchases: Math.max(0, row.purchases),
              unitsSold: Math.max(0, row.unitsSold),
              revenue: Math.max(0, row.revenue),
            })),
          });
        }
        await tx.collectionAnalyticsSync.update({
          where: { id: sync.id },
          data: {
            status: "Completed", rowCount: rows.length,
            matchedCount: rows.length, completedAt: syncedAt,
          },
        });
      });
    } else {
      // GA4 is an independent source, not a substitute for Shopify sales.
      const windowEndedAt = new Date();
      const windowStartedAt = new Date(windowEndedAt.getTime() - normalizedLookback * 86_400_000);
      await prisma.$transaction([
        ...rows.map((row) => prisma.collectionProductAnalytics.upsert({
          where: {
            shop_productId_source_lookbackDays_periodOffset: { ...key, productId: row.productId },
          },
          create: { ...key, ...row, windowStartedAt, windowEndedAt },
          update: { ...row, windowStartedAt, windowEndedAt, syncedAt: windowEndedAt },
        })),
        prisma.collectionAnalyticsSync.update({
          where: { id: sync.id },
          data: {
            status: "Completed", rowCount: rows.length,
            matchedCount: rows.length, completedAt: windowEndedAt,
          },
        }),
      ]);
    }

    return {
      source: periodOffset > 0 ? `${source} (prior period)` : source,
      lookbackDays: normalizedLookback,
      rowCount: rows.length,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Analytics sync failed.";

    await prisma.collectionAnalyticsSync.updateMany({
      where: { id: sync.id, status: "Running" },
      data: { status: "Failed", errorMessage: message, completedAt: new Date() },
    });

    throw error;
  }
}

// Refreshes analytics for every collection that's actually enabled for
// automatic rotation, right before the scheduled cycle shuffles them - so
// every shuffle works from data that's at most a few minutes old rather than
// whatever happened to be synced last (which, before this existed, could
// silently be hours or days stale if nobody remembered to click "Refresh
// analytics" and COLLECTION_ROTATION_ANALYTICS_AUTO_SYNC wasn't set).
//
// This intentionally does NOT skip based on how recently data was synced -
// the whole point is "as accurate as possible right before this specific
// shuffle," and re-running a ShopifyQL report per enabled lookback window
// every few hours is cheap. It also syncs each DISTINCT analyticsLookbackDays
// value actually configured across enabled collections (14/30/60/90), rather
// than one hardcoded global window - previously, a collection configured for
// e.g. a 90-day lookback would never get its own analytics populated by the
// scheduled sync (which only ever synced one fixed window), silently leaving
// it scoring against empty data until someone manually opened that
// collection's Strategy panel and clicked Refresh.
export async function syncAnalyticsForEnabledRotations() {
  // Kept as an explicit opt-OUT (not opt-in) escape hatch - e.g. for staging
  // environments that shouldn't hit Shopify's API automatically. Auto-sync
  // now happens by default, since depending on someone remembering to flip
  // this to "true" was exactly the gap this replaces.
  if (
    process.env.COLLECTION_ROTATION_ANALYTICS_AUTO_SYNC?.trim().toLowerCase() ===
    "false"
  ) {
    return { skipped: true, reason: "disabled via env var", results: [] };
  }

  const shop = getShopifyShopDomain();
  const enabledRotations = await prisma.collectionRotation.findMany({
    where: { shop, isEnabled: true },
    select: { analyticsLookbackDays: true },
  });

  if (enabledRotations.length === 0) {
    return { skipped: true, reason: "no enabled collections", results: [] };
  }

  const lookbackDaysList = [
    ...new Set(
      enabledRotations.map((rotation) =>
        Math.min(90, Math.max(7, Math.round(rotation.analyticsLookbackDays)))
      )
    ),
  ];
  const availability = getAnalyticsAvailability();
  const sources: AnalyticsSource[] = [
    "SHOPIFY_REPORTS",
    ...(availability.ga4 ? (["GA4"] as AnalyticsSource[]) : []),
  ];
  const results: Array<Record<string, unknown>> = [];

  for (const lookbackDays of lookbackDaysList) {
    for (const source of sources) {
      try {
        // syncCollectionAnalytics already returns its own lookbackDays (the
        // normalized value), so nothing extra needs to be added here.
        results.push(await syncCollectionAnalytics(source, lookbackDays));

        // Sales momentum (recent vs. prior period) only needs Shopify
        // Reports data, and only the current-period sync above needs to
        // have succeeded for the prior-period one to be worth attempting.
        if (source === "SHOPIFY_REPORTS") {
          try {
            results.push(
              await syncCollectionAnalytics(source, lookbackDays, 1)
            );
          } catch (priorError) {
            results.push({
              source: `${source}_PRIOR_PERIOD`,
              lookbackDays,
              error:
                priorError instanceof Error
                  ? priorError.message
                  : "Prior-period sync failed",
            });
          }
        }
      } catch (error) {
        results.push({
          source,
          lookbackDays,
          error: error instanceof Error ? error.message : "Sync failed",
        });
      }
    }
  }

  return { skipped: false, results };
}
