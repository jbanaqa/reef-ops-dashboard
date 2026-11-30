import type { prisma } from "../prisma";
import { readPostPurchaseConfigs } from "./offers";

const KIND = "POST_PURCHASE_SETTINGS";
const KEY = "offer-display";

export type PostPurchaseSettings = { paused: boolean; updatedAt: string | null };
export type PostPurchaseSettingsDb = Pick<typeof prisma, "marketingResource">;
type SettingsOptions = {
  env?: Record<string, string | undefined>;
  db?: PostPurchaseSettingsDb;
};

function configuredKey(shop: string, env: Record<string, string | undefined>) {
  if (!readPostPurchaseConfigs(env).some(config => config.shopDomain === shop)) {
    throw new Error("This shop is not configured for post-purchase offers.");
  }
  return { shop, kind: KIND, key: KEY };
}

async function settingsDb(db: PostPurchaseSettingsDb | undefined) {
  return db ?? (await import("../prisma")).prisma;
}

function settingsOf(row: { enabled: boolean; updatedAt: Date } | null): PostPurchaseSettings {
  // A missing row preserves existing behavior only after a successful DB read.
  if (!row) return { paused: false, updatedAt: null };
  if (typeof row.enabled !== "boolean") throw new Error("Post-purchase settings are unavailable.");
  return { paused: !row.enabled, updatedAt: row.updatedAt.toISOString() };
}

export async function readPostPurchaseSettings(
  shop: string, { env = process.env, db }: SettingsOptions = {},
): Promise<PostPurchaseSettings> {
  const key = configuredKey(shop, env);
  const client = await settingsDb(db);
  const row = await client.marketingResource.findUnique({
    where: { shop_kind_key: key }, select: { enabled: true, updatedAt: true },
  });
  return settingsOf(row);
}

export async function setPostPurchasePaused(
  shop: string, paused: boolean, { env = process.env, db }: SettingsOptions = {},
): Promise<PostPurchaseSettings> {
  const key = configuredKey(shop, env);
  if (typeof paused !== "boolean") throw new Error("Choose whether post-purchase offers are paused.");
  const client = await settingsDb(db);
  const row = await client.marketingResource.upsert({
    where: { shop_kind_key: key },
    create: { ...key, name: "Post-purchase offer display", data: {}, enabled: !paused },
    update: { enabled: !paused },
    select: { enabled: true, updatedAt: true },
  });
  return settingsOf(row);
}
