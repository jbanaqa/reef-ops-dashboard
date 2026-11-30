import { Decimal } from "@prisma/client/runtime/client";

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
