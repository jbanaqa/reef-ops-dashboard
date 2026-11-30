import { Decimal } from "@prisma/client/runtime/client";
import { isOfferRevenueDate, offerRevenueDay } from "./ranges";

export const REEF_OPS_POST_PURCHASE_APP_ID = "gid://shopify/App/402622840833";

export type RevenueSale = {
  id: string;
  action: string;
  lineType: string;
  quantity: number | null;
  amount: string;
  tax: string;
  currencyCode: string;
  lineItem?: {
    id: string;
    variantId?: string | null;
    currentQuantity: number;
    attributes: readonly { key: string; value: string }[];
  };
};

export type RevenueAgreement = {
  id: string;
  happenedAt: string;
  kind: string;
  appId?: string | null;
  appTitle?: string | null;
  sales: readonly RevenueSale[];
};

export type RevenueOrder = {
  id: string;
  createdAt: string;
  currencyCode: string;
  test: boolean;
  cancelledAt: string | null;
  displayFinancialStatus: string | null;
  fullyPaid: boolean;
  agreements: readonly RevenueAgreement[];
};

type Surface = "checkout" | "post-purchase";
export type OfferRevenueRow = {
  surface: Surface;
  orders: number;
  items: number;
  revenue: { currency: string; amount: number }[];
};
export type OfferRevenueDay = {
  date: string;
  rows: OfferRevenueRow[];
};
type LineSale = { agreement: RevenueAgreement; sale: RevenueSale };

function decimal(value: string) {
  if (!/^-?\d+(?:\.\d+)?$/.test(value) || value.length > 96) {
    throw new Error("Shopify returned invalid offer revenue amounts.");
  }
  return new Decimal(value);
}

function sourceSurface({ agreement, sale }: LineSale): Surface | undefined {
  if (agreement.kind === "OrderAgreement" && sale.lineItem?.attributes.some(
    attribute => attribute.key === "_reef_ops_offer" && attribute.value === "checkout-upsell",
  )) return "checkout";
  if (agreement.kind === "OrderEditAgreement" && agreement.appId === REEF_OPS_POST_PURCHASE_APP_ID) {
    return "post-purchase";
  }
}

function attributedLine(sales: readonly LineSale[]) {
  const purchases = sales.filter(({ sale }) => sale.action === "ORDER" && Number(sale.quantity) > 0);
  if (!purchases.length) return;
  const surface = sourceSurface(purchases[0]);
  // A shared line with additional purchases from another origin cannot be split
  // accurately. In particular an original checkout line cannot count again as a
  // post-purchase sale, even when a later edit refers to the same line ID.
  if (!surface || purchases.some(purchase => sourceSurface(purchase) !== surface)) return;
  if (sales.some(({ sale }) => !["ORDER", "RETURN", "UPDATE"].includes(sale.action))) return;

  const currency = purchases[0].sale.currencyCode;
  if (!/^[A-Z]{3}$/.test(currency) || sales.some(({ sale }) => sale.currencyCode !== currency)) {
    throw new Error("Shopify returned inconsistent offer revenue currencies.");
  }
  const purchasedQuantity = purchases.reduce((sum, { sale }) => {
    if (!Number.isSafeInteger(sale.quantity) || Number(sale.quantity) <= 0) {
      throw new Error("Shopify returned invalid offer revenue quantities.");
    }
    return sum + Number(sale.quantity);
  }, 0);
  const quantities = sales.map(({ sale }) => sale.lineItem!.currentQuantity);
  if (quantities.some(quantity => !Number.isSafeInteger(quantity) || quantity < 0)) {
    throw new Error("Shopify returned invalid retained offer quantities.");
  }
  const retained = Math.min(purchasedQuantity, ...quantities);
  if (retained <= 0) return;

  // ProductSale.totalAmount already includes all allocated discounts and taxes.
  // Both amount and tax are signed for returns; subtract tax once, then sum the
  // exact same-line ledger. Shipping, unallocated order adjustments and other
  // products cannot be assigned to an offer and are deliberately excluded.
  const net = sales.reduce((sum, { sale }) => sum.plus(decimal(sale.amount).minus(decimal(sale.tax))), new Decimal(0));
  return { surface, currency, items: retained, amount: Decimal.max(0, net) };
}

/** Current retained product sales for the fully paid, source-selected order cohort. */
export function summarizeOfferRevenue(orders: readonly RevenueOrder[]): OfferRevenueRow[] {
  const totals = new Map<Surface, { orders: Set<string>; items: number; revenue: Map<string, Decimal> }>([
    ["checkout", { orders: new Set(), items: 0, revenue: new Map() }],
    ["post-purchase", { orders: new Set(), items: 0, revenue: new Map() }],
  ]);
  const seenOrders = new Set<string>();
  for (const order of orders) {
    if (seenOrders.has(order.id)) continue;
    seenOrders.add(order.id);
    if (order.test || order.cancelledAt || order.fullyPaid !== true ||
        !["PAID", "PARTIALLY_REFUNDED"].includes(order.displayFinancialStatus ?? "")) continue;

    const lines = new Map<string, LineSale[]>();
    const seenSales = new Set<string>();
    for (const agreement of order.agreements) {
      for (const sale of agreement.sales) {
        if (seenSales.has(sale.id)) continue;
        seenSales.add(sale.id);
        if (sale.lineType !== "PRODUCT" || !sale.lineItem) continue;
        const line = lines.get(sale.lineItem.id) ?? [];
        line.push({ agreement, sale });
        lines.set(sale.lineItem.id, line);
      }
    }
    for (const sales of lines.values()) {
      const line = attributedLine(sales);
      if (!line) continue;
      const total = totals.get(line.surface)!;
      total.orders.add(order.id);
      total.items += line.items;
      total.revenue.set(line.currency, (total.revenue.get(line.currency) ?? new Decimal(0)).plus(line.amount));
    }
  }
  return [...totals].map(([surface, total]) => ({
    surface,
    orders: total.orders.size,
    items: total.items,
    revenue: [...total.revenue].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => ({
      currency, amount: amount.toNumber(),
    })),
  }));
}

function orderPacificDay(createdAt: string) {
  // Shopify timestamps include a timezone. Refuse ambiguous local dates rather
  // than allowing the reporting server's timezone to change the order cohort.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(createdAt) ||
      !isOfferRevenueDate(createdAt.slice(0, 10))) {
    throw new Error("Shopify returned an invalid offer order timestamp.");
  }
  const instant = new Date(createdAt);
  if (!Number.isFinite(instant.getTime())) throw new Error("Shopify returned an invalid offer order timestamp.");
  return offerRevenueDay(instant);
}

/** Both offer surfaces belong to the order's Pacific creation-date cohort. */
export function summarizeOfferRevenueByDay(orders: readonly RevenueOrder[]): OfferRevenueDay[] {
  const byDay = new Map<string, RevenueOrder[]>();
  const seenOrders = new Set<string>();
  for (const order of orders) {
    if (seenOrders.has(order.id)) continue;
    seenOrders.add(order.id);
    const date = orderPacificDay(order.createdAt);
    const day = byDay.get(date) ?? [];
    day.push(order);
    byDay.set(date, day);
  }
  return [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, day]) => ({
    date, rows: summarizeOfferRevenue(day),
  }));
}

/** Combines unique daily snapshots without retaining any individual order data. */
export function combineOfferRevenueDays(days: readonly OfferRevenueDay[]): OfferRevenueRow[] {
  const totals = new Map<Surface, { orders: number; items: number; revenue: Map<string, Decimal> }>([
    ["checkout", { orders: 0, items: 0, revenue: new Map() }],
    ["post-purchase", { orders: 0, items: 0, revenue: new Map() }],
  ]);
  const seenDays = new Set<string>();
  for (const day of days) {
    if (!isOfferRevenueDate(day.date) || seenDays.has(day.date)) throw new Error("Offer revenue dates must be valid and unique.");
    seenDays.add(day.date);
    const seenSurfaces = new Set<Surface>();
    for (const row of day.rows) {
      const total = totals.get(row.surface);
      if (!total || seenSurfaces.has(row.surface) ||
          !Number.isSafeInteger(row.orders) || row.orders < 0 || !Number.isSafeInteger(row.items) || row.items < 0) {
        throw new Error("Invalid daily offer revenue counts.");
      }
      seenSurfaces.add(row.surface);
      total.orders += row.orders;
      total.items += row.items;
      if (!Number.isSafeInteger(total.orders) || !Number.isSafeInteger(total.items)) {
        throw new Error("Daily offer revenue counts exceeded the safe range.");
      }
      const seenCurrencies = new Set<string>();
      for (const money of row.revenue) {
        if (!/^[A-Z]{3}$/.test(money.currency) || seenCurrencies.has(money.currency) ||
            !Number.isFinite(money.amount) || money.amount < 0) throw new Error("Invalid daily offer revenue amounts.");
        seenCurrencies.add(money.currency);
        total.revenue.set(money.currency, (total.revenue.get(money.currency) ?? new Decimal(0)).plus(new Decimal(money.amount)));
      }
    }
    if (seenSurfaces.size !== 2) throw new Error("Daily offer revenue must include both surfaces.");
  }
  return [...totals].map(([surface, total]) => ({
    surface, orders: total.orders, items: total.items,
    revenue: [...total.revenue].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => {
      const value = amount.toNumber();
      if (!Number.isFinite(value)) throw new Error("Daily offer revenue exceeded the safe range.");
      return { currency, amount: value };
    }),
  }));
}
