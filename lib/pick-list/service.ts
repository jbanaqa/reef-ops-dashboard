import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../../app/generated/prisma/client";
import {
  buildPickList, validatePickMergeChoice,
  type PickDateChoice, type PickDateExclusion, type PickMergeChoice, type PickOrder, type PickPhotos,
} from "./model";

type ReviewAnchor = { orderId: string; fingerprint: string };
export type PickDateChange = ReviewAnchor & (
  | { action?: "include"; selectedDate?: string }
  | { action: "exclude" }
  | { action: "merge"; finalOrderNumber: string; sourceOrderNumbers: string[] }
);

export type PickListReviewState = {
  choices: PickDateChoice[];
  exclusions: PickDateExclusion[];
  merges: PickMergeChoice[];
};

export type PickListReviewWrite =
  | { action: "include"; choice: PickDateChoice }
  | { action: "exclude"; exclusion: PickDateExclusion }
  | { action: "merge"; merge: PickMergeChoice };

export type PickListSource = {
  orders: (date: string, extraOrderIds: string[]) => Promise<PickOrder[]>;
  lookupOrderIds: (orderNumbers: string[]) => Promise<{ id: string; name: string }[]>;
  choicesOnDate: (date: string) => Promise<PickDateChoice[]>;
  exclusionsOnDate?: (date: string) => Promise<PickDateExclusion[]>;
  reviewForOrders: (orderIds: string[]) => Promise<PickListReviewState>;
  // Compare the exact affected state in the same short DB transaction as the write.
  saveReview: (change: PickListReviewWrite, orderIds: string[], expected: PickListReviewState) => Promise<void>;
  photos: (ids: { productIds: string[]; variantIds: string[] }) => Promise<PickPhotos>;
};

const CHANGE_MESSAGE = "This review changed or isn’t ready to confirm. Generate the pick list again before making a decision.";
export class PickListDateChangedError extends Error {}

const mergeIds = ({ finalOrderId, sourceOrderIds }: PickMergeChoice) => [finalOrderId, ...sourceOrderIds];
const stable = <T>(values: T[]) => values.map((value) => JSON.stringify(value)).sort();

export function reviewStateKey({ choices, exclusions, merges }: PickListReviewState) {
  return JSON.stringify([
    stable(choices.map((r) => [r.orderId, r.date, r.fingerprint])),
    stable(exclusions.map((r) => [r.orderId, r.date, r.fingerprint])),
    stable(merges.map((r) => [r.finalOrderId, [...r.sourceOrderIds].sort(), r.fingerprint])),
  ]);
}

const decisionColumns = { orderId: true, date: true, fingerprint: true } as const;

export function createPickListReviewStore(prisma: PrismaClient, shop: string) {
  async function readState(db: Prisma.TransactionClient, orderIds: string[]): Promise<PickListReviewState> {
    if (!orderIds.length) return { choices: [], exclusions: [], merges: [] };
    const where = { shop, orderId: { in: orderIds } };
    const [choices, exclusions, saved] = await Promise.all([
      db.pickListDeliveryDate.findMany({ where, select: decisionColumns }),
      db.pickListDateExclusion.findMany({ where, select: decisionColumns }),
      db.pickListMergeChoice.findMany({
        where: { shop, members: { some: { orderId: { in: orderIds } } } },
        select: { finalOrderId: true, fingerprint: true, members: { select: { orderId: true } } },
      }),
    ]);
    const merges = saved.map(({ finalOrderId, fingerprint, members }) => ({
      finalOrderId, fingerprint,
      sourceOrderIds: members.map(({ orderId }) => orderId).filter((orderId) => orderId !== finalOrderId),
    }));
    return { choices, exclusions, merges };
  }
  return {
    choicesOnDate: (date: string) => prisma.pickListDeliveryDate.findMany({
      where: { shop, date }, select: decisionColumns,
    }),
    exclusionsOnDate: (date: string) => prisma.pickListDateExclusion.findMany({
      where: { shop, date }, select: decisionColumns,
    }),
    reviewForOrders: (ids: string[]) => prisma.$transaction(
      (tx) => readState(tx, ids), { isolationLevel: "RepeatableRead" },
    ),
    async saveReview(change: PickListReviewWrite, ids: string[], expected: PickListReviewState) {
      try {
        await prisma.$transaction(async (tx) => {
          const current = await readState(tx, ids);
          if (reviewStateKey(current) !== reviewStateKey(expected)) throw new PickListDateChangedError(CHANGE_MESSAGE);
          if (change.action === "include") {
            const { orderId, date, fingerprint } = change.choice;
            await tx.pickListDeliveryDate.upsert({
              where: { shop_orderId: { shop, orderId } }, create: { shop, orderId, date, fingerprint }, update: { date, fingerprint },
            });
            await tx.pickListDateExclusion.deleteMany({ where: { shop, orderId, date } });
          } else if (change.action === "exclude") {
            const { orderId, date, fingerprint } = change.exclusion;
            await tx.pickListDateExclusion.upsert({
              where: { shop_date_orderId: { shop, date, orderId } }, create: { shop, orderId, date, fingerprint }, update: { fingerprint },
            });
            await tx.pickListDeliveryDate.deleteMany({ where: { shop, orderId, date } });
          } else {
            const { finalOrderId, sourceOrderIds, fingerprint } = change.merge;
            // Each order, including the final, is allowed in at most one saved manual group.
            await tx.pickListMergeChoice.deleteMany({ where: { shop, finalOrderId } });
            await tx.pickListMergeChoice.create({ data: {
              shop, finalOrderId, fingerprint,
              members: { create: [finalOrderId, ...sourceOrderIds].map((orderId) => ({ orderId })) },
            } });
          }
        }, { isolationLevel: "Serializable" });
      } catch (error) {
        if (error instanceof Error && "code" in error && (error.code === "P2034" || error.code === "P2002")) {
          throw new PickListDateChangedError(CHANGE_MESSAGE);
        }
        throw error;
      }
    },
  };
}

function scopedState(state: PickListReviewState, ids: string[]): PickListReviewState {
  const idSet = new Set(ids);
  return {
    choices: state.choices.filter((choice) => idSet.has(choice.orderId)),
    exclusions: state.exclusions.filter((row) => idSet.has(row.orderId)),
    merges: state.merges.filter((choice) => mergeIds(choice).some((id) => idSet.has(id))),
  };
}

function reviewToken(date: string, orderId: string, fingerprint: string, state: PickListReviewState) {
  return createHash("sha256").update(JSON.stringify([
    date, orderId, fingerprint, reviewStateKey(scopedState(state, [orderId])),
  ])).digest("hex");
}

function orderNumber(raw: string) {
  const match = /^#?(\d{4,12})$/.exec(raw.trim());
  if (!match) throw new PickListDateChangedError("Enter valid Shopify order numbers.");
  return `#${match[1]}`;
}

export async function generatePickList(date: string, source: PickListSource, change?: PickDateChange) {
  // A chosen date or a confirmed merge can refer to a member without the selected Shopify tag.
  const [choicesOnDate, exclusionsOnDate] = await Promise.all([
    source.choicesOnDate(date), source.exclusionsOnDate?.(date) ?? [],
  ]);
  const baseIds = [...choicesOnDate, ...exclusionsOnDate].map(({ orderId }) => orderId);
  async function load(additionalIds: string[] = []) {
    const extras = new Set([...baseIds, ...additionalIds]);
    for (let pass = 0; pass < 6; pass++) {
      const orders = await source.orders(date, [...extras]);
      const orderIds = [...new Set(orders.map(({ id }) => id))];
      const orderSet = new Set(orderIds);
      const state = await source.reviewForOrders(orderIds);
      const missing = state.merges.flatMap(mergeIds).filter((id) => !orderSet.has(id));
      if (!missing.length) return { orders, state };
      if (missing.some((id) => extras.has(id))) {
        throw new PickListDateChangedError("A saved merged order no longer resolves in Shopify. Review the original orders before printing.");
      }
      missing.forEach((id) => extras.add(id));
    }
    throw new PickListDateChangedError("There are too many linked order reviews to generate this pick list safely.");
  }

  let { orders, state } = await load();
  const makeList = (photos?: PickPhotos) => buildPickList({ date, orders, ...state, photos });
  const findConflict = () => makeList().conflicts.find(({ orderId }) => orderId === change?.orderId);
  if (change) {
    let conflict = findConflict();
    if (!conflict || reviewToken(date, conflict.orderId, conflict.fingerprint, state) !== change.fingerprint) {
      throw new PickListDateChangedError(CHANGE_MESSAGE);
    }
    const action = change.action ?? "include";

    if (action === "exclude") {
      const affected = [conflict.orderId];
      const exclusion = { orderId: conflict.orderId, date, fingerprint: conflict.fingerprint };
      await source.saveReview({ action, exclusion }, affected, scopedState(state, affected));
      state = {
        ...state,
        choices: state.choices.filter((choice) => choice.orderId !== exclusion.orderId || choice.date !== date),
        exclusions: [...state.exclusions.filter((row) => row.orderId !== exclusion.orderId || row.date !== date), exclusion],
      };
    } else if (change.action === "merge") {
      if (!change.sourceOrderNumbers.length || change.sourceOrderNumbers.length > 20) {
        throw new PickListDateChangedError("Enter between one and 20 original order numbers.");
      }
      const final = orderNumber(change.finalOrderNumber);
      const originals = change.sourceOrderNumbers.map(orderNumber);
      const expectedNames = [final, ...originals];
      if (new Set(expectedNames).size !== expectedNames.length) throw new PickListDateChangedError("Enter each order number once.");
      const currentlyLoaded = new Set(orders.map((order) => order.name));
      const unknownNames = expectedNames.filter((name) => !currentlyLoaded.has(name));
      if (unknownNames.length) {
        const discovered = await source.lookupOrderIds(unknownNames);
        if (unknownNames.some((name) => !discovered.some((order) => order.name === name))) {
          throw new PickListDateChangedError("One or more exact order numbers couldn’t be found in Shopify.");
        }
        ({ orders, state } = await load(discovered.map(({ id }) => id)));
        conflict = findConflict();
        if (!conflict || reviewToken(date, conflict.orderId, conflict.fingerprint, state) !== change.fingerprint) {
          throw new PickListDateChangedError(CHANGE_MESSAGE);
        }
      }
      const idForName = new Map(orders.map(({ id, name }) => [name, id]));
      const finalOrderId = idForName.get(final);
      const sourceOrderIds = originals.map((name) => idForName.get(name));
      if (!finalOrderId || sourceOrderIds.some((id) => id === undefined)) throw new PickListDateChangedError(CHANGE_MESSAGE);
      let merge: PickMergeChoice;
      try {
        merge = validatePickMergeChoice(orders, finalOrderId, sourceOrderIds as string[]);
      } catch {
        throw new PickListDateChangedError("These orders don’t have enough matching Shopify merge evidence. Check the final and original order numbers.");
      }
      const ids = mergeIds(merge);
      if (!ids.includes(conflict.orderId)) throw new PickListDateChangedError("This merge does not include the order you are reviewing.");
      const overlaps = state.merges.some((saved) =>
        saved.finalOrderId !== merge.finalOrderId && mergeIds(saved).some((id) => ids.includes(id))
      );
      if (overlaps) throw new PickListDateChangedError("An original order is already part of another confirmed merge.");
      await source.saveReview({ action: "merge", merge }, ids, scopedState(state, ids));
      state = {
        ...state,
        merges: [...state.merges.filter((saved) => saved.finalOrderId !== merge.finalOrderId), merge],
      };
    } else {
      const selectedDate = change.action === undefined ? change.selectedDate ?? date : date;
      if (conflict.reason || !conflict.dates.includes(selectedDate)) {
        throw new PickListDateChangedError("Confirm the merged order first. Only dates supported by Shopify can be included.");
      }
      const affected = [conflict.orderId];
      const choice = { orderId: conflict.orderId, date: selectedDate, fingerprint: conflict.fingerprint };
      await source.saveReview({ action: "include", choice }, affected, scopedState(state, affected));
      state = {
        ...state,
        choices: [...state.choices.filter((row) => row.orderId !== choice.orderId), choice],
        exclusions: state.exclusions.filter((row) => row.orderId !== choice.orderId || row.date !== selectedDate),
      };
    }
  }

  let report = makeList();
  const products = report.sections.flatMap((section) => section.products);
  const productIds = [...new Set(products.map(({ id }) => id).filter((id) => /^gid:\/\/shopify\/Product\/\d+$/.test(id)))];
  const variantIds = [...new Set(products.flatMap((product) => product.variants.map(({ id }) => id)).filter((id) => /^gid:\/\/shopify\/ProductVariant\/\d+$/.test(id)))];
  if (productIds.length || variantIds.length) {
    try {
      report = makeList(await source.photos({ productIds, variantIds }));
    } catch (error) {
      // Photos assist picking, but a media-only outage must not change counts or block the list.
      console.warn("[pick-list] Product photo lookup unavailable", error instanceof Error ? error.name : "UnknownError");
      report = { ...report, warnings: [...report.warnings, "Product photos couldn’t be loaded. The order quantities are unchanged."] };
    }
  }
  return {
    ...report,
    conflicts: report.conflicts.map((conflict) => ({
      ...conflict, fingerprint: reviewToken(date, conflict.orderId, conflict.fingerprint, state),
    })),
  };
}
