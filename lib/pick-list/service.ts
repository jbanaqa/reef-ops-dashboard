import { buildPickList, type PickDateChoice, type PickOrder, type PickPhotos } from "./model";

export type PickDateChange = { orderId: string; selectedDate: string; fingerprint: string };

export type PickListSource = {
  orders: (date: string, extraOrderIds: string[]) => Promise<PickOrder[]>;
  choicesOnDate: (date: string) => Promise<PickDateChoice[]>;
  choicesForOrders: (orderIds: string[]) => Promise<PickDateChoice[]>;
  saveChoice: (choice: PickDateChoice) => Promise<void>;
  photos: (ids: { productIds: string[]; variantIds: string[] }) => Promise<PickPhotos>;
};

export class PickListDateChangedError extends Error {}

export async function generatePickList(date: string, source: PickListSource, change?: PickDateChange) {
  // A staff-confirmed shipment may not carry the chosen date tag on the latest merged order.
  const choicesOnDate = await source.choicesOnDate(date);
  const orders = await source.orders(date, choicesOnDate.map(({ orderId }) => orderId));
  const orderIds = [...new Set(orders.map(({ id }) => id))];
  const choices = new Map((await source.choicesForOrders(orderIds)).map((choice) => [choice.orderId, choice]));

  const makeList = (photos?: PickPhotos) => buildPickList({ date, orders, choices: [...choices.values()], photos });
  let report = makeList();
  let toSave: PickDateChoice | undefined;
  if (change) {
    const conflict = report.conflicts.find(({ orderId }) => orderId === change.orderId);
    // Never accept a stale choice or a date not supported by the actual Shopify order history.
    if (!conflict || conflict.fingerprint !== change.fingerprint || conflict.reason || !conflict.dates.includes(change.selectedDate)) {
      throw new PickListDateChangedError("This order’s delivery details changed or need more review. Generate the pick list again before confirming a date.");
    }
    toSave = { orderId: conflict.orderId, date: change.selectedDate, fingerprint: conflict.fingerprint };
    choices.set(toSave.orderId, toSave);
    report = makeList();
  }

  const products = report.sections.flatMap((section) => section.products);
  const productIds = [...new Set(products.map(({ id }) => id).filter((id) => /^gid:\/\/shopify\/Product\/\d+$/.test(id)))];
  const variantIds = [...new Set(products.flatMap((product) => product.variants.map(({ id }) => id)).filter((id) => /^gid:\/\/shopify\/ProductVariant\/\d+$/.test(id)))];

  if (productIds.length || variantIds.length) {
    let photos: PickPhotos | undefined;
    try {
      photos = await source.photos({ productIds, variantIds });
    } catch (error) {
      // Photos assist picking, but a media-only outage must not change counts or block the list.
      console.warn("[pick-list] Product photo lookup unavailable", error instanceof Error ? error.name : "UnknownError");
      report = { ...report, warnings: [...report.warnings, "Product photos couldn’t be loaded. The order quantities are unchanged."] };
    }
    if (photos) report = makeList(photos);
  }

  if (toSave) await source.saveChoice(toSave);
  return report;
}
