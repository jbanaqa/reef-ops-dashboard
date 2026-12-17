import { timingSafeEqual } from "node:crypto";
import { getShopifyShopDomain, shopifyGraphql } from "./shopify";

// Liquid enforces the matching role for each marker. The installed app cannot
// query themes. Never infer publication from the theme ID or reuse a marker.
export const recoveryThemeId = "190877696226";
const shopDomain = "corals-anonymous.myshopify.com";
const cooldownMs = 60_000;

export function recoveryOrigin() {
  const base = process.env.REEF_OPS_PUBLIC_URL || process.env.APP_BASE_URL;
  if (!base) return null;
  try {
    const url = new URL(base);
    if (url.protocol === "https:" ||
        (url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname))) return url.origin;
  } catch { /* A missing or invalid dashboard origin disables writes. */ }
  return null;
}

export function recoveryConfig() {
  const draft = process.env.CART_REFRESH_DRAFT_THEME_ID;
  const live = process.env.CART_REFRESH_LIVE_THEME_ID;
  if (!((draft === recoveryThemeId && !live) || (live === recoveryThemeId && !draft))) return null;
  const mode = live ? "live" : "draft";
  const origin = recoveryOrigin();
  const password = process.env.DASHBOARD_PASSWORD;
  const secret = process.env.CART_REFRESH_ADMIN_SECRET;
  if (!origin || !process.env.DASHBOARD_USERNAME || !password?.trim() ||
      !process.env.SHOPIFY_CLIENT_ID || !process.env.SHOPIFY_CLIENT_SECRET ||
      !process.env.SHOPIFY_SHOP_DOMAIN || getShopifyShopDomain() !== shopDomain) return null;
  // A malformed override must never silently downgrade to the dashboard login.
  if (secret !== undefined && (secret.trim().length < 20 || secret === password)) return null;
  const credential = secret ?? password;
  if (credential.length > 256 || credential === process.env.SHOPIFY_CLIENT_SECRET) return null;
  return {
    origin, mode, confirm: `refresh-${mode}`,
    credentialLabel: secret ? "Admin passphrase" : "Dashboard password",
    field: {
      namespace: "reef_ops", type: "single_line_text_field",
      key: live ? `cart_live_refresh_${recoveryThemeId}` : `cart_refresh_${recoveryThemeId}`,
    },
  } as const;
}

type RecoveryConfig = NonNullable<ReturnType<typeof recoveryConfig>>;

// One shared dashboard account. Never trust forwarded IPs to group attempts.
// This process-local guard supplements the store-wide Shopify write cooldown.
let failures: number[] = [];
export function checkConfirmation(value: unknown) {
  const now = Date.now();
  failures = failures.filter(at => now - at < cooldownMs);
  if (failures.length >= 5) return { valid: false, retry: Math.ceil((failures[0] + cooldownMs - now) / 1000) };
  const secret = process.env.CART_REFRESH_ADMIN_SECRET ?? process.env.DASHBOARD_PASSWORD;
  const a = Buffer.from(secret || "");
  const b = Buffer.from(typeof value === "string" && value.length <= 256 ? value : "");
  const valid = !!secret && a.length === b.length && timingSafeEqual(a, b);
  if (valid) failures = [];
  else failures.push(now);
  return { valid, retry: 0 };
}

const checkQuery = `query CartRefreshCheck($key: String!, $namespace: String!) {
  shop {
    id
    myshopifyDomain
    refresh: metafield(namespace: $namespace, key: $key) { value type compareDigest }
  }
  metafieldDefinition(identifier: { ownerType: SHOP, namespace: $namespace, key: $key }) {
    type { name }
  }
}`;

const createMutation = `mutation CartRefreshDefine($definition: MetafieldDefinitionInput!) {
  metafieldDefinitionCreate(definition: $definition) {
    createdDefinition { key namespace type { name } }
    userErrors { code }
  }
}`;

const setMutation = `mutation CartRefreshSend($input: MetafieldsSetInput!) {
  metafieldsSet(metafields: [$input]) {
    metafields { namespace key value }
    userErrors { code }
  }
}`;

type Check = {
  shop: {
    id: string;
    myshopifyDomain: string;
    refresh: { value: string; type: string; compareDigest: string } | null;
  };
  metafieldDefinition: { type: { name: string } } | null;
};

export class RecoveryUnavailable extends Error {}

// Read-only: verifies shop identity and checks the type, digest and last event.
export async function checkCartRecovery({ field }: RecoveryConfig) {
  const { data } = await shopifyGraphql<{ data: Check }>(checkQuery,
    { key: field.key, namespace: field.namespace });
  if (data?.shop?.myshopifyDomain !== shopDomain || !/^gid:\/\/shopify\/Shop\/[1-9]\d*$/.test(data.shop.id)) {
    throw new RecoveryUnavailable("Shopify could not verify the Corals Anonymous store.");
  }
  const refresh = data.shop.refresh;
  if ((data.metafieldDefinition !== null && data.metafieldDefinition?.type?.name !== field.type) ||
      (refresh !== null && (refresh?.type !== field.type || typeof refresh.value !== "string" ||
        !/^[1-9]\d{12}$/.test(refresh.value) || Number(refresh.value) > Date.now() ||
        typeof refresh.compareDigest !== "string" || !refresh.compareDigest))) {
    throw new RecoveryUnavailable("The existing refresh setting needs review. No refresh was sent.");
  }
  return {
    ownerId: data.shop.id, needsDefinition: data.metafieldDefinition === null,
    previous: refresh?.value ?? null, compareDigest: refresh?.compareDigest ?? null,
  };
}

export function waitSeconds(previous: string | null) {
  return Math.max(0, Math.ceil((Number(previous) + cooldownMs - Date.now()) / 1000));
}

type DefinitionResult = {
  metafieldDefinitionCreate: {
    createdDefinition: { key: string; namespace: string; type: { name: string } } | null;
    userErrors: unknown[];
  };
};

type SetResult = {
  metafieldsSet: {
    metafields: { namespace: string; key: string; value: string }[] | null;
    userErrors: { code: string }[];
  };
};

export async function sendCartRefresh(config: RecoveryConfig) {
  const { field, mode } = config;
  let state = await checkCartRecovery(config);
  if (state.needsDefinition) {
    const remaining = waitSeconds(state.previous);
    if (remaining) return { sent: false as const, remaining };
    const definition = { ...field, ownerType: "SHOP", name: `${mode === "live" ? "Live" : "Draft"} cart refresh ${recoveryThemeId}` };
    const { data } = await shopifyGraphql<{ data: DefinitionResult }>(createMutation, { definition });
    const result = data?.metafieldDefinitionCreate;
    const created = result?.createdDefinition;
    if (result?.userErrors?.length !== 0 || created?.key !== field.key ||
        created.namespace !== field.namespace || created.type?.name !== field.type) {
      throw new RecoveryUnavailable("Shopify could not confirm the refresh setting. Check the draft before retrying.");
    }
    // A second admin can act while setup runs.
    const checked = await checkCartRecovery(config);
    if (checked.needsDefinition || checked.ownerId !== state.ownerId) throw new RecoveryUnavailable("Refresh setup could not be verified.");
    state = checked;
  }
  const remaining = waitSeconds(state.previous);
  if (remaining) return { sent: false as const, remaining };

  // Explicit null is create-only. Never retry a stale or unconfirmed write.
  const input = { ...field, ownerId: state.ownerId, value: String(Date.now()), compareDigest: state.compareDigest };
  const { data } = await shopifyGraphql<{ data: SetResult }>(setMutation, { input });
  const result = data?.metafieldsSet;
  if (result?.userErrors?.some(error => error.code === "STALE_OBJECT"))
    throw new RecoveryUnavailable("Another refresh changed this setting. Reload the page to see its status.");
  const saved = result?.metafields?.[0];
  if (result?.userErrors?.length !== 0 || result?.metafields?.length !== 1 ||
      saved?.namespace !== field.namespace || saved.key !== field.key || saved.value !== input.value) {
    throw new RecoveryUnavailable("Shopify did not confirm the refresh. Check the last request before retrying.");
  }
  return { sent: true as const, value: saved.value, remaining: waitSeconds(saved.value) };
}
