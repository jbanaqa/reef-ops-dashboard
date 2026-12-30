import type { PrismaClient } from "@/app/generated/prisma/client";

export const EXPOSURE_BASIS = "online-eligible-v1";

type ExposureRun = {
  trusted: boolean;
  ids: string[] | null;
};

// A completed run saves every Shopify ID, including unavailable products
// and pins, but only eligible items have scores. Project those IDs in the
// actual applied order in Postgres so the dashboard and cron never transfer
// full score breakdowns or thousands of unavailable IDs for scored runs.
export function loadExposureHistory(
  db: Pick<PrismaClient, "$queryRaw">,
  shop: string,
  rotationId: string,
  since: Date
) {
  return db.$queryRaw<ExposureRun[]>`
    WITH history AS (
      SELECT "completedAt", "shuffledProductIds" AS ordered,
             "scoringSnapshot"->>'exposureBasis' AS basis,
             CASE WHEN jsonb_typeof("scoringSnapshot"->'scores') = 'array'
                       AND ("scoringSnapshot"->'scores' = '[]'::jsonb OR
                            jsonb_path_exists("scoringSnapshot", '$.scores[*].productId ? (@.type() == "string")'))
                  THEN "scoringSnapshot"->'scores' END AS scores
        FROM "CollectionRotationRun"
       WHERE shop = ${shop} AND "rotationId" = ${rotationId}
         AND status = 'Completed' AND "undoneAt" IS NULL
         AND "completedAt" >= ${since}
         AND jsonb_typeof("shuffledProductIds") = 'array'
    )
    SELECT scores IS NOT NULL AND COALESCE(basis = ${EXPOSURE_BASIS}, false) AS trusted,
           CASE WHEN scores IS NULL THEN ordered
                ELSE (
                  SELECT jsonb_agg(p.id ORDER BY p.pos)
                    FROM jsonb_array_elements_text(ordered) WITH ORDINALITY AS p(id, pos)
                    JOIN jsonb_array_elements(scores) AS s(score)
                      ON s.score->>'productId' = p.id
                ) END AS ids
      FROM history
     ORDER BY "completedAt" DESC
  `;
}

export function eligibleRunOrders(runs: ExposureRun[], currentEligibleIds: string[]) {
  const current = new Set(currentEligibleIds);
  const orders: string[][] = [];
  for (const run of runs) {
    if (!Array.isArray(run.ids)) continue;
    // Old scores could include stale inventory. Approximate those runs with
    // the intersection of then-scored and currently eligible products. For
    // runs before scoring existed, intersect the saved order with today's IDs.
    // New snapshots preserve every eligible position even after sellouts.
    const ids = new Set<string>();
    for (const id of run.ids) {
      if (typeof id === "string" && id && (run.trusted || current.has(id))) ids.add(id);
    }
    if (ids.size) orders.push([...ids]);
  }
  return orders;
}
