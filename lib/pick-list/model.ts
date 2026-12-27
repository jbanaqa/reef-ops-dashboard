import { createHash } from "node:crypto";

import { PICK_LIST_CORAL_SUBGROUPS, PICK_LIST_SECTIONS, resolvePickListProductType, type PickListSectionId } from "./product-types";

export type PickSourceItem = {
  id: string;
  title: string;
  variantTitle: string | null;
  sku: string | null;
  currentQuantity: number;
  originalQuantity?: number;
  productId: string | null;
  variantId: string | null;
  productType: string | null;
  isGiftCard: boolean;
};

export type PickOrder = {
  id: string;
  name: string;
  createdAt: string;
  cancelledAt: string | null;
  appName: string | null;
  tags: string[];
  note: string | null;
  attributes: { key: string; value: string | null }[];
  deliveryMethods: string[];
  items: PickSourceItem[];
  // Server-only evidence. These fields must not be returned in a pick-list result.
  customerId?: string | null;
  shippingAddressKey?: string | null;
  mergeHistoryComplete?: boolean;
  mergeHistoryOnly?: boolean;
  trioMPair?: boolean;
};

export type PickPhoto = { id: string | null; url: string };
export type PickPhotos = {
  products: Record<string, PickPhoto | null>;
  variants: Record<string, PickPhoto | null>;
};
export type PickDateChoice = { orderId: string; date: string; fingerprint: string };
export type PickMergeChoice = { finalOrderId: string; sourceOrderIds: string[]; fingerprint: string };
export type PickDateExclusion = { orderId: string; date: string; fingerprint: string };
type PickDateEvidence = { date: string; orderNumber: string; source: "tag" | "checkout" };
type PickMergeCandidate = { finalOrderNumber: string; sourceOrderNumbers: string[] };
export type PickListVariant = {
  id: string;
  title: string;
  sku: string | null;
  quantity: number;
  orderNumbers: string[];
  photoUrl: string | null;
};
export type PickListProduct = {
  id: string;
  title: string;
  subgroup: string | null;
  photoUrl: string | null;
  variants: PickListVariant[];
};
export type PickListSection = { id: PickListSectionId; label: string; products: PickListProduct[] };
export type PickListConflict = {
  orderId: string;
  orderNumber: string;
  dates: string[];
  fingerprint: string;
  selectedDate: string | null;
  orderNumbers: string[];
  unitCount: number;
  reason: string | null;
  excludedForDate: boolean;
  dateEvidence: PickDateEvidence[];
  mergeCandidates: PickMergeCandidate[];
  removedItems?: string[];
};
export type PickListResult = {
  date: string;
  orderCount: number;
  unitCount: number;
  sections: PickListSection[];
  conflicts: PickListConflict[];
  warnings: string[];
};

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;
const monthNumbers = new Map<string, number>(MONTHS.flatMap((month, i) => [
  [month.toLowerCase(), i + 1], [month.slice(0, 3).toLowerCase(), i + 1],
]));
monthNumbers.set("sept", 9);
const pacificDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", year: "numeric", month: "numeric", day: "numeric",
});
const pickCollator = new Intl.Collator("en-US", { sensitivity: "base", numeric: true });

export function isPickDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function datesForMonthDay(year: number, month: number, day: number) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Plausible exact Shopify tag values; order tagging is checked again after fetching. */
export function scheduledDateTags(date: string): string[] {
  if (!isPickDate(date)) return [];
  const [year, month, day] = date.split("-").map(Number);
  const names = [MONTHS[month - 1], MONTHS[month - 1].slice(0, 3)];
  const days = [...new Set([String(day), String(day).padStart(2, "0")])];
  const standard = names.flatMap((name) => days.flatMap((d) => [
    `${name} ${d} ${year}`, `${name} ${d}, ${year}`, `${name} ${d}`,
  ]));
  const observed = `${names[0]} ${day} ${year}`;
  return [...new Set([
    date, ...standard,
    ...["Shipping", "Shiping", "Ship", "Delivery", "Pickup", "Pick-up", "Local Pickup"].flatMap((prefix) => [
      `${prefix} ${observed}`, `${prefix}: ${observed}`, `${prefix} ${date}`,
    ]),
  ])];
}

function toPickDate(raw: string, createdAt: string) {
  const value = raw.trim().replace(/^(?:shipping|shiping|ship|delivery|(?:local\s+)?pick[ -]?up)(?:\s+date)?[\s:_-]+/i, "");
  if (isPickDate(value)) return value;
  const parts = /^([A-Za-z]+)\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(value);
  if (!parts) return null;
  const month = monthNumbers.get(parts[1].toLowerCase());
  if (!month) return null;
  const day = Number(parts[2]);
  if (parts[3]) {
    const date = datesForMonthDay(Number(parts[3]), month, day);
    return isPickDate(date) ? date : null;
  }
  // Legacy tags without a year are interpreted against the order's creation
  // date in the store timezone rather than the day a report is reprinted.
  const created = new Date(createdAt);
  if (!Number.isFinite(created.getTime())) return null;
  const anchor = new Map(pacificDate.formatToParts(created).map((p) => [p.type, Number(p.value)]));
  const year = anchor.get("year")!;
  const anchorDay = Date.parse(datesForMonthDay(year, anchor.get("month")!, anchor.get("day")!));
  return [year, year + 1, year - 1]
    .map((y) => datesForMonthDay(y, month, day))
    .filter(isPickDate)
    .sort((a, b) => Math.abs(Date.parse(a) - anchorDay) - Math.abs(Date.parse(b) - anchorDay))[0] ?? null;
}

function orderTagDates(order: PickOrder): string[] {
  return [...new Set(order.tags.map((tag) => toPickDate(tag, order.createdAt)).filter((date): date is string => date !== null))].sort();
}

export function orderHasScheduledDateTag(order: PickOrder, date: string) {
  return orderTagDates(order).includes(date);
}

function checkoutDates(order: PickOrder): string[] {
  return [...new Set(order.attributes.flatMap((attr) => {
    const key = attr.key.trim().toLowerCase().replace(/[\s_-]+/g, "");
    if (!attr.value || !/^(?:delivery(?:arrival)?|(?:local)?pickup)date$/.test(key)) return [];
    const date = toPickDate(attr.value, order.createdAt);
    return date ? [date] : [];
  }))].sort();
}

export function orderDateCandidates(order: PickOrder): string[] {
  return [...new Set([...orderTagDates(order), ...checkoutDates(order)])].sort();
}

function dateEvidence(orders: readonly PickOrder[]): PickDateEvidence[] {
  const found = new Map<string, PickDateEvidence>();
  for (const order of orders) {
    function add(date: string, source: PickDateEvidence["source"]) {
      found.set(JSON.stringify([date, order.name, source]), { date, orderNumber: order.name, source });
    }
    for (const date of orderTagDates(order)) add(date, "tag");
    for (const date of checkoutDates(order)) add(date, "checkout");
  }
  return [...found.values()].sort((a, b) => a.date.localeCompare(b.date) ||
    pickCollator.compare(a.orderNumber, b.orderNumber) || a.source.localeCompare(b.source));
}

const MERGE_APPS = new Set(["triom: order merger", "triom: combine, merge orders", "triom: merge & edit orders", "triom"]);
export const isMergeOrder = (order: PickOrder) => MERGE_APPS.has((order.appName ?? "").trim().toLowerCase());
export const MERGE_HISTORY_MAX_LOOKBACK_DAYS = 21;

type ExplicitDirection = "from" | "into";
type ExplicitMergeReference = { refs: string[]; groups: string[][]; present: boolean; malformed: boolean };
const orderRefPattern = /^(?:(#[1-9]\d{3,11})|(?:gid:\/\/shopify\/Order\/)?([1-9]\d{3,23}))$/;

/** Exact dedicated note lines only, never customer prose or incidental references. */
function explicitMergeRefs(order: PickOrder, direction: ExplicitDirection): ExplicitMergeReference {
  if (direction === "from" ? !isMergeOrder(order) : !isMergeOrder(order) && !markedCombined(order)) {
    return { refs: [], groups: [], present: false, malformed: false };
  }
  const prefix = direction === "from" ? /^[ \t]*TrioM merged from:[ \t]*/i : /^[ \t]*TrioM merged into:[ \t]*/i;
  const groups = new Map<string, string[]>();
  const refs = new Set<string>();
  let malformed = false;
  let present = false;
  for (const line of (order.note ?? "").split(/\r?\n/)) {
    if (!prefix.test(line)) continue;
    present = true;
    let tail = line.replace(prefix, "").trim();
    if (tail.startsWith("[") && tail.endsWith("]")) tail = tail.slice(1, -1).trim();
    const parts = tail.split(/\s*[,_]\s*|\s+/);
    if (parts.length > (direction === "from" ? 20 : 1) || !tail) {
      malformed = true;
      continue;
    }
    const row = parts.map((part) => {
      const match = orderRefPattern.exec(part.replace(/^"([^"]+)"$/, "$1"));
      return match?.[1] ?? (match?.[2] ? `gid://shopify/Order/${match[2]}` : null);
    });
    if (row.some((value) => !value) || new Set(row).size !== row.length) {
      malformed = true;
      continue;
    }
    const valid = row.filter((value): value is string => value !== null);
    groups.set(JSON.stringify([...valid].sort()), valid);
    valid.forEach((ref) => refs.add(ref));
  }
  return { refs: [...refs], groups: [...groups.values()], present, malformed };
}

export const hasExplicitMergeSourceNote = (order: PickOrder) => explicitMergeRefs(order, "from").present;
export const hasExplicitMergeTargetNote = (order: PickOrder) => explicitMergeRefs(order, "into").present;
export const mergeExplicitSourceOrderIds = (order: PickOrder) => explicitMergeRefs(order, "from").refs.filter(ref => !ref.startsWith("#"));
export const mergeExplicitTargetOrderIds = (order: PickOrder) => explicitMergeRefs(order, "into").refs.filter(ref => !ref.startsWith("#"));
export const mergeExplicitSourceOrderNumbers = (order: PickOrder) => explicitMergeRefs(order, "from").refs.filter(ref => ref.startsWith("#"));
export const mergeExplicitTargetOrderNumbers = (order: PickOrder) => explicitMergeRefs(order, "into").refs.filter(ref => ref.startsWith("#"));

function explicitMergeSignature(order: PickOrder) {
  const from = explicitMergeRefs(order, "from");
  const into = explicitMergeRefs(order, "into");
  if (!from.present && !into.present) return undefined;
  return [from.present, from.malformed, from.groups.map((group) => [...group].sort().join(",")).sort(),
    into.present, into.malformed, into.refs.sort()];
}

/** TrioM copies note headers from earlier merges. Body mentions aren't links. */
export function mergeSourceOrderNumbers(order: PickOrder): string[] {
  if (!isMergeOrder(order)) return [];
  return [...new Set([...(order.note ?? "").matchAll(/^[ \t]*#(\d{4,12})[ \t]*:/gm)].map((match) => `#${match[1]}`))];
}

const feeProducts = new Set([
  "gid://shopify/Product/8132094165218", "gid://shopify/Product/8216362287330", "gid://shopify/Product/9275587821794",
]);

function pickableUnits(item: PickSourceItem): number {
  if (item.isGiftCard || (item.productId && feeProducts.has(item.productId)) ||
    /^(?:warranty|gift\s*card)$/i.test(item.productType?.trim() ?? "") ||
    /^(?:Shipping Box Charge|Shipping Protection\s*-)\s*\(/i.test(item.title.trim())) return 0;
  return Number.isSafeInteger(item.currentQuantity) && item.currentQuantity > 0 ? item.currentQuantity : 0;
}

/** A customer instruction was accidentally embedded in some SKU strings. */
function printedSku(sku: string | null) {
  return (sku ?? "").replace(/(?:\s*\|\||\s+II)\s*To Customer: Please Acclimate \u{1F4A7}/gu, "").trim() || null;
}

const blankTypeExceptions = new Map([
  ["gid://shopify/Product/8877521797346", "SHRIMP"],
  ["gid://shopify/Product/8879717777634", "STARFISH"],
]);
const verifiedTypeCorrections = new Map([
  ["gid://shopify/Product/8878087471330", "MACROALGAE"],
  ["gid://shopify/Product/9198201077986", "INVERTEBRATES"],
  ["gid://shopify/Product/8891517239522", "INVERTEBRATES"],
  ["gid://shopify/Product/8179042222306", "INVERTEBRATES"],
]);

function markedCombined(order: PickOrder) {
  return order.tags.some((tag) => tag.trim().toLowerCase() === "combined");
}

function snapshotSignature(order: PickOrder) {
  return {
    id: order.id, name: order.name, createdAt: order.createdAt, cancelledAt: order.cancelledAt,
    appName: order.appName, tags: [...order.tags].sort(), dateCandidates: orderDateCandidates(order),
    sources: mergeSourceOrderNumbers(order).sort(), deliveryMethods: [...order.deliveryMethods].sort(),
    explicit: explicitMergeSignature(order),
    customerId: order.customerId || undefined, shippingAddressKey: order.shippingAddressKey || undefined,
    items: [...order.items].sort((a, b) => a.id.localeCompare(b.id)).map((item) => [
      item.id, item.productId, item.variantId, item.title, item.variantTitle, item.sku,
      item.productType, item.currentQuantity, item.isGiftCard,
    ]),
  };
}

/** Label/fulfillment tags and display metadata do not alter a date confirmation. */
function dateChoiceFingerprint(order: PickOrder) {
  const quantities = new Map<string, number>();
  const seen = new Set<string>();
  for (const item of order.items) {
    const count = pickableUnits(item);
    if (!count || seen.has(item.id)) continue;
    seen.add(item.id);
    const id = item.variantId ?? `line:${item.id}`;
    quantities.set(id, (quantities.get(id) ?? 0) + count);
  }
  return {
    id: order.id, name: order.name, createdAt: order.createdAt, cancelled: !!order.cancelledAt,
    merge: isMergeOrder(order), combined: markedCombined(order), sources: mergeSourceOrderNumbers(order).sort(),
    explicit: explicitMergeSignature(order),
    tagDates: orderTagDates(order), dates: orderDateCandidates(order),
    quantities: [...quantities].sort(([a], [b]) => a.localeCompare(b)),
  };
}

type MergeNode = {
  order: PickOrder;
  snapshots: Map<string, PickOrder>;
  children: Set<MergeNode>;
  parents: Set<MergeNode>;
  exactSources: Set<MergeNode> | null;
  reasons: Set<string>;
};

function attachMerge(parent: MergeNode, source: MergeNode) {
  parent.children.add(source);
  source.parents.add(parent);
}

function makeMergeNodes(orders: readonly PickOrder[]) {
  const byId = new Map<string, MergeNode>();
  const byName = new Map<string, Set<MergeNode>>();
  for (const order of orders) {
    const signature = JSON.stringify(snapshotSignature(order));
    const existing = byId.get(order.id);
    if (existing) {
      if (!existing.snapshots.has(signature)) {
        existing.snapshots.set(signature, order);
        existing.reasons.add("Shopify returned differing copies of this order.");
      }
    } else {
      byId.set(order.id, {
        order, snapshots: new Map([[signature, order]]), children: new Set(), parents: new Set(), exactSources: null, reasons: new Set(),
      });
    }
    const name = order.name.trim();
    const sameName = byName.get(name) ?? new Set();
    sameName.add(byId.get(order.id)!);
    byName.set(name, sameName);
  }

  const matchesRef = (ref: string) => ref.startsWith("#") ? [...(byName.get(ref) ?? [])] :
    byId.has(ref) ? [byId.get(ref)!] : [];
  for (const node of byId.values()) {
    for (const snapshot of node.snapshots.values()) {
      if (!isMergeOrder(snapshot)) continue;
      const legacy = mergeSourceOrderNumbers(snapshot);
      const explicit = explicitMergeRefs(snapshot, "from");
      // A re-merge may copy the custom note from one of its older originals.
      // Ignore a copied set only when that original is separately named and
      // its full, resolved note set matches exactly.
      const possibleOriginals = [...new Set([...explicit.refs, ...legacy].flatMap(matchesRef))]
        .filter((original) => original !== node && isMergeOrder(original.order) &&
          original.snapshots.size === 1 && Date.parse(original.order.createdAt) < Date.parse(snapshot.createdAt));
      function resolvedGroup(refs: string[]) {
        const nodes = refs.map(matchesRef);
        return nodes.every((matches) => matches.length === 1) && new Set(nodes.map(([match]) => match)).size === refs.length
          ? new Set(nodes.map(([match]) => match)) : null;
      }
      const ownGroupsByIdentity = new Map<string, string[]>();
      for (const group of explicit.groups) {
        const members = resolvedGroup(group);
        const copied = members && possibleOriginals.some((original) => {
          if (members.has(original)) return false;
          const old = explicitMergeRefs(original.order, "from");
          if (old.malformed || old.groups.length !== 1) return false;
          const oldMembers = resolvedGroup(old.groups[0]);
          return oldMembers?.size === members.size && [...members].every((member) => oldMembers.has(member));
        });
        if (!copied) {
          const key = JSON.stringify((members ? [...members].map(({ order }) => order.id) : group).sort());
          ownGroupsByIdentity.set(key, group);
        }
      }
      const ownGroups = [...ownGroupsByIdentity.values()];
      const usesExplicit = explicit.present && (explicit.malformed || ownGroups.length > 0);
      if (explicit.malformed || ownGroups.length > 1) node.reasons.add("The TrioM source note is incomplete or has conflicting order IDs.");
      if (usesExplicit && ownGroups.length === 1 && !explicit.malformed) {
        const resolved = resolvedGroup(ownGroups[0]);
        if (resolved && node.snapshots.size === 1) node.exactSources = resolved;
        else node.reasons.add("One or more original order IDs in the TrioM note could not be verified.");
      }
      const refs = usesExplicit ? [...new Set(ownGroups.flat())] : legacy;
      for (const ref of refs) {
        const matches = matchesRef(ref);
        if (matches.length !== 1) node.reasons.add("One or more original order numbers could not be verified.");
        // Attach every plausible source, even if it only appeared on another copy.
        // It can't be safely counted on its own while the merge is unresolved.
        for (const child of matches) {
          attachMerge(node, child);
          if (usesExplicit && child === node) {
            node.reasons.add("The TrioM source note names the final order itself.");
          } else if (Date.parse(child.order.createdAt) > Date.parse(snapshot.createdAt)) {
            node.reasons.add("A referenced source order is newer than the merge.");
          }
        }
      }
    }
  }
  for (const source of byId.values()) {
    for (const snapshot of source.snapshots.values()) {
      const into = explicitMergeRefs(snapshot, "into");
      if (!into.present) continue;
      const refs = into.refs.filter((ref) => {
        const matches = matchesRef(ref);
        // A final may carry a copy of its original's exact note pointing to
        // the final itself or the earlier merge. It is not a successor link.
        return !(isMergeOrder(snapshot) && matches.length === 1 &&
          ((matches[0] === source && source.children.size > 0) || source.children.has(matches[0])));
      });
      const targets = refs.map(matchesRef);
      const resolvedTargets = new Set(targets.flat());
      if (into.malformed || resolvedTargets.size > 1) source.reasons.add("The TrioM successor note is incomplete or has conflicting order IDs.");
      for (const matches of targets) {
        if (matches.length !== 1 || !isMergeOrder(matches[0].order) ||
          !(Date.parse(matches[0].order.createdAt) > Date.parse(snapshot.createdAt) ||
            (Date.parse(matches[0].order.createdAt) === Date.parse(snapshot.createdAt) && matches[0].exactSources?.has(source)))) {
          source.reasons.add("The final order named in the TrioM note could not be verified.");
          continue;
        }
        const [target] = matches;
        if ((target.exactSources && !target.exactSources.has(source)) ||
          [...source.parents].some((parent) => parent !== target && parent.exactSources?.has(source))) {
          source.reasons.add("The TrioM notes disagree about which final order contains this original.");
        }
        attachMerge(target, source);
      }
    }
  }
  return byId;
}

function orderComponent(first: MergeNode, visited: Set<MergeNode>) {
  const stack = [first];
  const component: MergeNode[] = [];
  while (stack.length) {
    const next = stack.pop()!;
    if (visited.has(next)) continue;
    visited.add(next);
    component.push(next);
    stack.push(...next.children, ...next.parents);
  }
  return component;
}

function mergeIdentity(node: MergeNode) {
  const order = node.order;
  return [order.id, order.name, order.createdAt, isMergeOrder(order), markedCombined(order),
    mergeSourceOrderNumbers(order).sort()];
}

function manualMergeFingerprint(final: MergeNode, sources: readonly MergeNode[]) {
  return createHash("sha256").update(JSON.stringify({
    version: 1, final: mergeIdentity(final),
    originals: sources.map(mergeIdentity).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  })).digest("hex");
}

function readManualMerge(nodes: ReadonlyMap<string, MergeNode>, finalId: string, sourceIds: readonly string[]) {
  const final = nodes.get(finalId);
  if (!final || !isMergeOrder(final.order)) throw new Error("Choose an order created by TrioM as the final order.");
  if (!sourceIds.length || sourceIds.length > 20 || new Set(sourceIds).size !== sourceIds.length || sourceIds.includes(finalId)) {
    throw new Error("Choose distinct original orders for this merge.");
  }
  if (final.reasons.size) throw new Error("Shopify’s existing merge references could not be verified.");
  const byId = new Map([...final.children].map((node) => [node.order.id, node]));
  for (const id of sourceIds) {
    const source = nodes.get(id);
    if (!source || source.reasons.size) throw new Error("One or more original orders could not be verified.");
    if (final.exactSources && !final.exactSources.has(source)) {
      throw new Error("The selected original is not listed in the exact TrioM source note.");
    }
    if (byId.has(id)) continue;
    if (!markedCombined(source.order) || !(Date.parse(source.order.createdAt) < Date.parse(final.order.createdAt))) {
      throw new Error("Choose original orders marked COMBINED that predate the final order.");
    }
    byId.set(id, source);
  }
  const sources = [...byId.values()].sort((a, b) => a.order.id.localeCompare(b.order.id));
  const extras = sources.filter((source) => !final.children.has(source));
  return { final, sources, extras };
}

const shopifyVariantId = /^gid:\/\/shopify\/ProductVariant\/\d+$/;

function variantEvidence(order: PickOrder) {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  let total = 0;
  for (const item of order.items) {
    const amount = pickableUnits(item);
    if (!amount || seen.has(item.id)) continue;
    seen.add(item.id);
    total += amount;
    const variant = item.variantId;
    if (variant && shopifyVariantId.test(variant)) counts.set(variant, (counts.get(variant) ?? 0) + amount);
  }
  return { counts, total };
}

type ExactVariantEvidence = ReturnType<typeof variantEvidence>;
const shopifyCustomerId = /^gid:\/\/shopify\/Customer\/[1-9]\d*$/;
const MAX_HISTORY_MERGE_CANDIDATES = 16;
const MAX_HISTORY_STATES_PER_FINAL = 8_192;
const MAX_HISTORY_STATES_PER_REPORT = 32_768;
const HISTORY_LOOKBACK_MS = MERGE_HISTORY_MAX_LOOKBACK_DAYS * 86_400_000;

function exactVariantEvidence(order: PickOrder): ExactVariantEvidence | null {
  const seen = new Set<string>();
  for (const item of order.items) {
    if (!pickableUnits(item)) continue;
    if (seen.has(item.id) || !item.variantId || !shopifyVariantId.test(item.variantId)) return null;
    seen.add(item.id);
  }
  const evidence = variantEvidence(order);
  return evidence.total > 0 && Number.isSafeInteger(evidence.total) ? evidence : null;
}

function fitsVariantCounts(candidate: ExactVariantEvidence, remaining: ReadonlyMap<string, number>) {
  return [...candidate.counts].every(([id, quantity]) => (remaining.get(id) ?? 0) >= quantity);
}

// A merged copy can still list goods removed from an original after merging.
// Only propose a reduction when both originals point back to the same final
// and the entire difference is accounted for by fully removed variants.
// The corrected shipment stays off the sheet until a staff date confirmation.
function reviewTrioMPair(final: MergeNode) {
  const order = final.order;
  const blocked = (reason: string) => ({ order, reason, removed: [] as PickSourceItem[] });
  const sources = [...final.children];
  if (sources.length !== 2 || final.exactSources?.size !== 2 || sources.some(s =>
    !final.exactSources?.has(s) || s.order.cancelledAt || s.children.size || s.parents.size !== 1 ||
    !markedCombined(s.order) || !mergeExplicitTargetOrderIds(s.order).includes(order.id))) {
    return blocked("The two original orders could not both be verified against the final shipment.");
  }
  const originals = sources.flatMap(s => s.order.items);
  const active = exactVariantEvidence({ ...order, items: originals });
  const merged = exactVariantEvidence(order);
  if (!active || !merged || !fitsVariantCounts(active, merged.counts)) {
    return blocked("The merged shipment is missing items or has incomplete variant evidence.");
  }
  if (active.total === merged.total) return { order, reason: null, removed: [] };
  const removed = order.items.filter(item =>
    pickableUnits(item) && item.variantId && !active.counts.has(item.variantId));
  const omitted = new Set(removed.map(item => item.id));
  const adjusted = { ...order, items: order.items.filter(item => !omitted.has(item.id)) };
  const before = exactVariantEvidence({ ...order, items: originals.map(item =>
    item.currentQuantity === 0 && item.originalQuantity ? { ...item, currentQuantity: item.originalQuantity } : item) });
  if (!before || before.total !== merged.total || !fitsVariantCounts(before, merged.counts) ||
    variantEvidence(adjusted).total !== active.total) {
    return blocked("Merged and original quantities differ. Check edits and refunds before picking.");
  }
  return { order: adjusted, reason: null, removed };
}

type HistoricalCandidate = { node: MergeNode; evidence: ExactVariantEvidence };

function findUniqueHistoricalSources(
  final: ExactVariantEvidence, fixed: HistoricalCandidate[], optional: HistoricalCandidate[], budget: { left: number },
) {
  if (fixed.length + optional.length > MAX_HISTORY_MERGE_CANDIDATES) return null;
  const remaining = new Map(final.counts);
  let quantityLeft = final.total;
  function change(candidate: ExactVariantEvidence, sign: -1 | 1) {
    for (const [id, quantity] of candidate.counts) remaining.set(id, remaining.get(id)! + sign * quantity);
    quantityLeft += sign * candidate.total;
  }
  for (const { evidence } of fixed) {
    if (!fitsVariantCounts(evidence, remaining)) return null;
    change(evidence, -1);
  }
  let visited = 0;
  let exhausted = false;
  const matches: MergeNode[][] = [];
  const chosen = fixed.map(({ node }) => node);
  function visit(index: number) {
    if (matches.length > 1 || exhausted) return;
    if (++visited > MAX_HISTORY_STATES_PER_FINAL || budget.left-- <= 0) {
      exhausted = true;
      return;
    }
    if (quantityLeft === 0) {
      matches.push([...chosen]);
      return;
    }
    if (index >= optional.length) return;
    const { node, evidence } = optional[index];
    if (fitsVariantCounts(evidence, remaining)) {
      chosen.push(node);
      change(evidence, -1);
      visit(index + 1);
      change(evidence, 1);
      chosen.pop();
    }
    visit(index + 1);
  }
  visit(0);
  return !exhausted && matches.length === 1 && matches[0].length >= 2 ? matches[0] : null;
}

/**
 * History is corroboration, never an alternative to a complete direct link.
 * For older notes, infer only a single exact multiset of older, combined
 * Shopify variants belonging to the same customer and shipping destination.
 */
function applyHistoricalMerges(nodes: ReadonlyMap<string, MergeNode>, confirmed: Set<MergeNode>) {
  const customers = new Map<string, MergeNode[]>();
  for (const node of nodes.values()) {
    const customerId = node.order.customerId;
    if (!customerId || !shopifyCustomerId.test(customerId)) continue;
    const group = customers.get(customerId) ?? [];
    group.push(node);
    customers.set(customerId, group);
  }
  const budget = { left: MAX_HISTORY_STATES_PER_REPORT };
  const byNode = new Map<MergeNode, ExactVariantEvidence | null>();
  function evidenceFor(node: MergeNode) {
    if (!byNode.has(node)) byNode.set(node, exactVariantEvidence(node.order));
    return byNode.get(node) ?? null;
  }
  for (const [, group] of [...customers].sort(([a], [b]) => a.localeCompare(b))) {
    const members = [...group].sort((a, b) => a.order.id.localeCompare(b.order.id));
    if (!members.some(({ order }) => order.mergeHistoryComplete === true)) continue;
    const claims = new Map<MergeNode, Set<MergeNode>>();
    const proposals = new Map<MergeNode, MergeNode[]>();
    for (const final of members) {
      if (!isMergeOrder(final.order) || final.parents.size || final.children.size >= 2 || confirmed.has(final)) continue;
      const finalTime = Date.parse(final.order.createdAt);
      const finalAddress = final.order.shippingAddressKey;
      const finalEvidence = evidenceFor(final);
      const possible = members.filter((node) => {
        if (node === final || !markedCombined(node.order) ||
          (node.parents.size > 0 && !node.parents.has(final))) return false;
        const age = finalTime - Date.parse(node.order.createdAt);
        if (!(age > 0 && age <= HISTORY_LOOKBACK_MS)) return false;
        if (finalAddress && node.order.shippingAddressKey && node.order.shippingAddressKey !== finalAddress) return false;
        const evidence = evidenceFor(node);
        return !evidence || !finalEvidence || fitsVariantCounts(evidence, finalEvidence.counts);
      });
      const fixed = possible.filter((node) => final.children.has(node));
      const optional = possible.filter((node) => !final.children.has(node));
      const complete = final.order.mergeHistoryComplete === true && !final.order.cancelledAt &&
        !!finalAddress && !!finalEvidence && final.snapshots.size === 1 && !final.reasons.size &&
        !hasExplicitMergeSourceNote(final.order) && !hasExplicitMergeTargetNote(final.order) &&
        final.children.size === fixed.length && possible.every((node) => node.snapshots.size === 1 &&
          !node.reasons.size && node.order.shippingAddressKey === finalAddress && !!evidenceFor(node) &&
          (!isMergeOrder(node.order) || node.children.size >= 2 || confirmed.has(node)));
      const unique = complete && finalEvidence ? findUniqueHistoricalSources(
        finalEvidence, fixed.map(node => ({ node, evidence: evidenceFor(node)! })),
        optional.map(node => ({ node, evidence: evidenceFor(node)! })), budget,
      ) : null;
      if (unique) proposals.set(final, unique);
      // An unresolved, partial or canceled competing merge must not silently
      // lose one of its plausible originals to a different inferred final.
      for (const source of unique ?? possible) {
        const owners = claims.get(source) ?? new Set<MergeNode>();
        owners.add(final);
        claims.set(source, owners);
      }
    }
    for (const [final, sources] of proposals) {
      if (sources.some((node) => claims.get(node)?.size !== 1)) continue;
      for (const source of sources) attachMerge(final, source);
      confirmed.add(final);
    }
  }
}

// This is evidence for a human review, never a rule that links or counts orders.
// Accept a small amount of line-item churn (e.g. one removed/substituted item).
function supportsManualMerge(
  final: MergeNode, sources: readonly MergeNode[], extras: readonly MergeNode[], allowPartial = false,
) {
  const finalEvidence = variantEvidence(final.order);
  const finalCounts = finalEvidence.counts;
  const bySource = sources.map((source) => ({ source, ...variantEvidence(source.order) }));
  if (bySource.some(({ source, counts, total }) => {
    if (!extras.includes(source)) return false;
    const matched = [...counts].reduce((sum, [id, count]) => sum + Math.min(count, finalCounts.get(id) ?? 0), 0);
    return !total || matched < Math.ceil(total * 0.7);
  })) return false;
  const expected = new Map<string, number>();
  let total = 0;
  for (const evidence of bySource) {
    total += evidence.total;
    for (const [key, count] of evidence.counts) expected.set(key, (expected.get(key) ?? 0) + count);
  }
  const matched = [...expected].reduce((sum, [id, count]) => sum + Math.min(count, finalCounts.get(id) ?? 0), 0);
  return total > 0 && matched >= Math.ceil(total * 0.75) &&
    (allowPartial || matched >= Math.ceil(finalEvidence.total * 0.7));
}

/**
 * Validate a staff-confirmed link against Shopify facts, never against order
 * timing, item titles, or SKU text alone. Shopify's own source links are retained.
 */
export function validatePickMergeChoice(
  orders: readonly PickOrder[], finalOrderId: string, sourceOrderIds: readonly string[],
): PickMergeChoice {
  const { final, sources, extras } = readManualMerge(makeMergeNodes(orders), finalOrderId, sourceOrderIds);
  if (final.order.cancelledAt || final.parents.size || final.children.size >= 2) {
    throw new Error("Shopify already verified or superseded this order, so it cannot be relinked.");
  }
  if (!extras.length) throw new Error("Choose another verified original to fill in Shopify’s missing merge link.");
  if (extras.some((source) => source.parents.size !== 0)) {
    throw new Error("One or more originals are already linked to another merged order.");
  }
  if (!supportsManualMerge(final, sources, extras)) {
    throw new Error("The original orders do not have enough matching Shopify variants to confirm this merge.");
  }
  return { finalOrderId, sourceOrderIds: sources.map(({ order }) => order.id), fingerprint: manualMergeFingerprint(final, sources) };
}

function applyManualMerges(nodes: ReadonlyMap<string, MergeNode>, merges: readonly PickMergeChoice[]) {
  const confirmed = new Set<MergeNode>();
  for (const choice of merges) {
    const members = [...new Set([choice.finalOrderId, ...choice.sourceOrderIds])].flatMap((id) => {
      const member = nodes.get(id);
      return member ? [member] : [];
    });
    try {
      const { final, sources } = readManualMerge(nodes, choice.finalOrderId, choice.sourceOrderIds);
      if (choice.fingerprint !== manualMergeFingerprint(final, sources)) throw new Error("Changed lineage");
      for (const source of sources) attachMerge(final, source);
      confirmed.add(final);
    } catch {
      // Quarantine the whole affected group. A stale confirmation must never
      // quietly cause the final and the formerly linked originals to print.
      const main = nodes.get(choice.finalOrderId) ?? members[0];
      if (!main) continue;
      main.reasons.add("A saved merge no longer matches Shopify’s order links. Review the order in Shopify.");
      for (const member of members) if (member !== main) attachMerge(main, member);
    }
  }
  return confirmed;
}

function flagIncompleteMerges(nodes: ReadonlyMap<string, MergeNode>, confirmed: ReadonlySet<MergeNode>) {
  for (const node of nodes.values()) {
    if (isMergeOrder(node.order) && node.children.size < 2 && !confirmed.has(node)) {
      node.reasons.add("The merged order does not name enough source orders to verify it.");
    }
    if (markedCombined(node.order) && !isMergeOrder(node.order) && node.parents.size === 0) {
      node.reasons.add("This order is marked COMBINED, but its final merged order was not verified.");
    }
  }
}

function mergeSuggestions(nodes: ReadonlyMap<string, MergeNode>, confirmed: ReadonlySet<MergeNode>) {
  const result = new Map<MergeNode, PickMergeCandidate[]>();
  const orphans = [...nodes.values()].filter((node) =>
    markedCombined(node.order) && node.parents.size === 0 && !isMergeOrder(node.order) && node.snapshots.size === 1);
  for (const final of nodes.values()) {
    if (!isMergeOrder(final.order) || final.order.cancelledAt || final.parents.size ||
      final.children.size >= 2 || confirmed.has(final) || final.snapshots.size !== 1) continue;
    if (mergeSourceOrderNumbers(final.order).length !== final.children.size) continue;
    const fromNotes = [...final.children];
    const finalEvidence = variantEvidence(final.order);
    const finalDates = orderDateCandidates(final.order);
    const fresh = Date.parse(final.order.createdAt);
    const options = orphans.flatMap((source) => {
      const elapsed = fresh - Date.parse(source.order.createdAt);
      if (!(elapsed > 0) || !supportsManualMerge(final, [source], [source], true)) return [];
      const evidence = variantEvidence(source.order);
      const overlap = [...evidence.counts].reduce((sum, [key, qty]) => sum + Math.min(qty, finalEvidence.counts.get(key) ?? 0), 0);
      const dateMatch = orderDateCandidates(source.order).some((date) => finalDates.includes(date));
      return [{ source, overlap, dateMatch, elapsed }];
    }).sort((a, b) => b.overlap - a.overlap || Number(b.dateMatch) - Number(a.dateMatch) || a.elapsed - b.elapsed).slice(0, 8);
    const alternatives: { extras: MergeNode[]; distance: number; count: number; dateMatches: number }[] = [];
    for (let first = 0; first < options.length; first++) {
      for (const subset of [[options[first]], ...options.slice(first + 1).map((next) => [options[first], next])]) {
        const extras = subset.map(({ source }) => source);
        const candidates = [...fromNotes, ...extras];
        if (!supportsManualMerge(final, candidates, extras)) continue;
        const expected = new Map<string, number>();
        let missingIds = 0;
        for (const node of candidates) {
          const { counts, total } = variantEvidence(node.order);
          missingIds += total;
          for (const [id, qty] of counts) {
            expected.set(id, (expected.get(id) ?? 0) + qty);
            missingIds -= qty;
          }
        }
        let distance = missingIds;
        for (const id of new Set([...expected.keys(), ...finalEvidence.counts.keys()])) {
          distance += Math.abs((expected.get(id) ?? 0) - (finalEvidence.counts.get(id) ?? 0));
        }
        alternatives.push({
          extras, distance, count: candidates.length, dateMatches: subset.filter((option) => option.dateMatch).length,
        });
      }
    }
    alternatives.sort((a, b) => a.distance - b.distance || b.dateMatches - a.dateMatches || b.count - a.count);
    for (const { extras } of alternatives.slice(0, 3)) {
      const sources = [...fromNotes, ...extras];
      const candidate = { finalOrderNumber: final.order.name, sourceOrderNumbers: sources.map(({ order }) => order.name).sort(pickCollator.compare) };
      for (const member of [final, ...sources]) {
        const choices = result.get(member) ?? [];
        choices.push(candidate);
        result.set(member, choices);
      }
    }
  }
  return result;
}

function coversOriginals(candidate: MergeNode, other: MergeNode) {
  function leaves(root: MergeNode) {
    const found = new Set<string>();
    const pending = [root];
    const visited = new Set<MergeNode>();
    while (pending.length) {
      const next = pending.pop()!;
      if (visited.has(next)) continue;
      visited.add(next);
      if (next.children.size === 0) found.add(next.order.id);
      else pending.push(...next.children);
    }
    return found;
  }
  const covered = leaves(candidate);
  return [...leaves(other)].every((id) => covered.has(id));
}

function coversPickableItems(candidate: PickOrder, other: PickOrder) {
  const totals = new Map<string, number>();
  for (const item of candidate.items) {
    if (item.variantId) totals.set(item.variantId, (totals.get(item.variantId) ?? 0) + pickableUnits(item));
  }
  for (const item of other.items) {
    const count = pickableUnits(item);
    if (!count) continue;
    if (!item.variantId || (totals.get(item.variantId) ?? 0) < count) return false;
    totals.set(item.variantId, totals.get(item.variantId)! - count);
  }
  return true;
}

function finalOrder(component: MergeNode[], confirmed: ReadonlySet<MergeNode>): { node: MergeNode; reason: string | null } {
  const byNewest = (a: MergeNode, b: MergeNode) =>
    Date.parse(b.order.createdAt) - Date.parse(a.order.createdAt) || pickCollator.compare(b.order.name, a.order.name);
  const roots = component.filter((node) => node.parents.size === 0).sort(byNewest);
  const node = roots[0] ?? [...component].sort(byNewest)[0];
  const errors = [...new Set(component.flatMap((member) => [...member.reasons]))].sort();
  if (errors.length) return { node, reason: errors.join(" ") };
  // Topological removal detects cycles, even if the component also has a root.
  const degrees = new Map(component.map((member) => [member, member.parents.size]));
  const pending = [...roots];
  let removed = 0;
  while (pending.length) {
    const current = pending.pop()!;
    removed++;
    for (const child of current.children) {
      const remaining = degrees.get(child)! - 1;
      degrees.set(child, remaining);
      if (!remaining) pending.push(child);
    }
  }
  if (removed !== component.length) return { node, reason: "The order merge references form a loop." };
  if (roots.length > 1 && roots.some((root) => confirmed.has(root))) {
    return { node, reason: "A saved merge overlaps another final order. Review the latest merge in Shopify." };
  }
  if (roots.length > 1 && !roots.slice(1).every((other) =>
    Date.parse(node.order.createdAt) > Date.parse(other.order.createdAt) &&
    coversOriginals(node, other) && coversPickableItems(node.order, other.order))) {
    return { node, reason: "More than one merged order claims these items. The final order could not be verified." };
  }
  return { node, reason: null };
}

function photoPath(photo: PickPhoto | null | undefined) {
  try {
    const url = photo ? new URL(photo.url) : null;
    return url?.protocol === "https:" ? `${url.hostname}${url.pathname}` : null;
  } catch {
    return null;
  }
}

function usablePhoto(photo: PickPhoto | null | undefined) {
  return photo && photoPath(photo) ? photo : null;
}

function samePhoto(a: PickPhoto, b: PickPhoto) {
  return (!!a.id && a.id === b.id) || photoPath(a) === photoPath(b);
}

function putPhotos(product: PickListProduct, photos: PickPhotos | undefined) {
  const base = usablePhoto(photos?.products[product.id]);
  if (product.variants.length === 1) {
    const specific = usablePhoto(photos?.variants[product.variants[0].id]);
    product.photoUrl = (specific ?? base)?.url ?? null;
    return;
  }
  product.photoUrl = base?.url ?? null;
  for (const variant of product.variants) {
    const specific = usablePhoto(photos?.variants[variant.id]);
    if (specific && (!base || !samePhoto(base, specific))) variant.photoUrl = specific.url;
  }
}

export function buildPickList({
  date, orders, choices = [], merges = [], exclusions = [], photos,
}: {
  date: string;
  orders: readonly PickOrder[];
  choices?: readonly PickDateChoice[];
  merges?: readonly PickMergeChoice[];
  exclusions?: readonly PickDateExclusion[];
  photos?: PickPhotos;
}): PickListResult {
  if (!isPickDate(date)) throw new Error("Choose a valid pick-list date.");
  const result: PickListResult = { date, orderCount: 0, unitCount: 0, sections: [], conflicts: [], warnings: [] };
  const visited = new Set<MergeNode>();
  const selected: PickOrder[] = [];
  const graph = makeMergeNodes(orders);
  const confirmed = applyManualMerges(graph, merges);
  applyHistoricalMerges(graph, confirmed);
  flagIncompleteMerges(graph, confirmed);
  const suggestions = mergeSuggestions(graph, confirmed);
  for (const member of graph.values()) {
    if (visited.has(member)) continue;
    const component = orderComponent(member, visited);
    const snapshots = component.flatMap((node) => [...node.snapshots.values()]);
    const tagDates = new Set(snapshots.flatMap(orderTagDates));
    const dates = [...new Set(snapshots.flatMap(orderDateCandidates))].sort();
    const saved = choices.filter((choice) => component.some(({ order }) => order.id === choice.orderId));
    const choiceForReport = saved.some((choice) => choice.date === date);
    if (!choiceForReport && snapshots.every(order => order.mergeHistoryOnly === true)) continue;
    if (!(tagDates.size && dates.includes(date)) && !choiceForReport) continue;
    const resolved = finalOrder(component, confirmed);
    const node = resolved.node;
    const pair = !resolved.reason && node.order.trioMPair && !node.order.cancelledAt ? reviewTrioMPair(node) : null;
    const reason = resolved.reason ?? pair?.reason ?? null;
    const picked = pair?.order ?? node.order;
    const removed = pair?.removed ?? [];
    if (picked.cancelledAt && !reason) continue;
    if (reason || removed.length || dates.length > 1 || (!tagDates.has(date) && choiceForReport)) {
      const fingerprint = createHash("sha256").update(JSON.stringify({
        final: picked.id,
        orders: snapshots.map((order) => JSON.stringify(dateChoiceFingerprint(order))).sort(),
        removed: removed.length ? removed.map(item => [item.id, item.variantId, item.currentQuantity]).sort() : undefined,
        reason,
      })).digest("hex");
      const validChoices = new Set(saved.filter((choice) =>
        choice.orderId === picked.id && choice.fingerprint === fingerprint && dates.includes(choice.date),
      ).map((choice) => choice.date));
      const selectedDate = !reason && validChoices.size === 1 ? [...validChoices][0] : null;
      const excludedForDate = exclusions.some((choice) =>
        choice.orderId === picked.id && choice.date === date && choice.fingerprint === fingerprint);
      result.conflicts.push({
        orderId: picked.id, orderNumber: picked.name, dates, fingerprint, selectedDate,
        orderNumbers: [...new Set(snapshots.map((order) => order.name))].sort(pickCollator.compare),
        unitCount: picked.items.reduce((total, item) => total + pickableUnits(item), 0),
        reason, excludedForDate, dateEvidence: dateEvidence(snapshots),
        ...(removed.length && { removedItems: removed.map(item => `${item.currentQuantity} × ${item.title}`) }),
        mergeCandidates: reason ? [...new Set(component.flatMap((member) => suggestions.get(member) ?? []))] : [],
      });
      if (selectedDate === date && !excludedForDate) selected.push(picked);
    } else if (tagDates.has(date)) {
      selected.push(picked);
    }
  }

  const sections = new Map<PickListSectionId, Map<string, PickListProduct>>();
  const variants = new Map<PickListProduct, Map<string, PickListVariant>>();
  const productSections = new Map<string, PickListSectionId>();
  for (const order of selected.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || pickCollator.compare(a.name, b.name))) {
    let counted = false;
    const countedLines = new Set<string>();
    for (const item of order.items) {
      const quantity = pickableUnits(item);
      if (!quantity) continue;
      if (countedLines.has(item.id)) {
        result.warnings.push(`Duplicate line found on ${order.name}; it was counted only once.`);
        continue;
      }
      countedLines.add(item.id);
      counted = true;
      result.unitCount += quantity;
      const lineKey = `${order.id}:${item.id}`;
      const productId = item.productId || (item.variantId ? `variant-product:${item.variantId}` : `line-product:${lineKey}`);
      const variantId = item.variantId || `line-variant:${lineKey}`;
      const type = (item.productId ? verifiedTypeCorrections.get(item.productId) : null) ||
        item.productType?.trim() || (item.productId ? blankTypeExceptions.get(item.productId) : null);
      const mapping = resolvePickListProductType(type, item.productId);
      const sectionId = productSections.get(productId) ?? mapping.sectionId;
      productSections.set(productId, sectionId);
      let products = sections.get(sectionId);
      if (!products) { products = new Map(); sections.set(sectionId, products); }
      let product = products.get(productId);
      if (!product) {
        product = { id: productId, title: item.title, subgroup: mapping.subgroup, photoUrl: null, variants: [] };
        products.set(productId, product);
        variants.set(product, new Map());
      }
      const byVariant = variants.get(product)!;
      let variant = byVariant.get(variantId);
      if (!variant) {
        variant = { id: variantId, title: item.variantTitle?.trim() || "Default", sku: printedSku(item.sku), quantity: 0, orderNumbers: [], photoUrl: null };
        byVariant.set(variantId, variant);
        product.variants.push(variant);
      }
      variant.quantity += quantity;
      if (!variant.orderNumbers.includes(order.name)) variant.orderNumbers.push(order.name);
    }
    if (counted) result.orderCount++;
  }

  const subgroupOrder = new Map<string, number>(PICK_LIST_CORAL_SUBGROUPS.map((name, index) => [name, index]));
  for (const section of PICK_LIST_SECTIONS) {
    const products = sections.get(section.id);
    if (!products?.size) continue;
    const group = [...products.values()].sort((a, b) =>
      (subgroupOrder.get(a.subgroup ?? "") ?? Infinity) - (subgroupOrder.get(b.subgroup ?? "") ?? Infinity) ||
      pickCollator.compare(a.title, b.title) || a.id.localeCompare(b.id));
    for (const product of group) {
      product.variants.sort((a, b) => pickCollator.compare(a.title, b.title) || a.id.localeCompare(b.id));
      for (const variant of product.variants) variant.orderNumbers.sort(pickCollator.compare);
      putPhotos(product, photos);
    }
    result.sections.push({ id: section.id, label: section.label, products: group });
  }
  result.conflicts.sort((a, b) => pickCollator.compare(a.orderNumber, b.orderNumber));
  result.warnings = [...new Set(result.warnings)];
  return result;
}
