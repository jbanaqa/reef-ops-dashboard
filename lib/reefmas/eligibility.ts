import { isCartServiceLine } from "../marketing/cart-merchandise";
import { normalizeEmail } from "../marketing/email-address";
import type { ReefmasOrder } from "./orders";
import type { ReefmasEvaluation, ReefmasRules } from "./types";

const firstTier = 50_000;
const upperTier = 100_000;
const delayMs = 5 * 60_000;
const orderCreationSkewMs = 10 * 60_000;

function cents(money: ReefmasOrder["netPaymentSet"]): number | null {
  const value = money?.shopMoney;
  if (value?.currencyCode !== "USD" || typeof value.amount !== "string") return null;
  const match = /^(\d+)(?:\.(\d{1,2})0*)?$/.exec(value.amount);
  if (!match) return null;
  const amount = Number(match[1] + (match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(amount) ? amount : null;
}

function merchandise({ lineItems }: ReefmasOrder, cartTiers: boolean) {
  const totals = { subtotal: 0, netSubtotal: 0 };
  if (!Array.isArray(lineItems?.nodes) || lineItems.pageInfo?.hasNextPage !== false)
    return { ...totals, issue: "Order items are incomplete" };
  for (const item of lineItems.nodes) {
    if (!Number.isSafeInteger(item?.currentQuantity) || item.currentQuantity < 0)
      return { ...totals, issue: "Check item quantities" };
    if (!item.currentQuantity || item.isGiftCard || isCartServiceLine(item)) continue;
    // The drawer sums final_line_price: sale and line discounts still apply,
    // but a code entered at checkout must not undo an unlocked tier. Shopify's
    // pre-code total includes removed units; never prorate a partially edited line.
    if (cartTiers && item.quantity !== item.currentQuantity)
      return { ...totals, issue: "Check the cart subtotal after a quantity change" };
    const net = cents(item.priceAfterAllDiscountsBeforeTaxesSet);
    const amount = cartTiers ? cents(item.discountedTotalSet) : net;
    // The report persists subtotalCents in a PostgreSQL integer.
    if (net === null || amount === null || net > amount || totals.subtotal + amount > 2_147_483_647)
      return { ...totals, issue: "Check item prices" };
    if (amount && (item.isGiftCard !== false || !/^gid:\/\/shopify\/Product\/[1-9]\d*$/.test(item.product?.id ?? "")))
      return { ...totals, issue: "Check an unidentified item" };
    totals.subtotal += amount;
    totals.netSubtotal += net;
  }
  return { ...totals, issue: "" };
}

function address(value: string | null | undefined) {
  try { return normalizeEmail(value); } catch { return ""; }
}

// An authorization is not a payment. On split tenders use the final successful
// capture or sale. Never start the clock from an order edit or a delayed scan.
function fullPayment(order: ReefmasOrder, paid: number | null) {
  if (order.fullyPaid !== true || !Array.isArray(order.transactions))
    return { payment: null, paymentIssue: "Check payment records" };
  const earliest = Date.parse(order.createdAt) - orderCreationSkewMs;
  let latest = 0;
  let received = 0;
  for (const tx of order.transactions) {
    if (tx.status !== "SUCCESS" || !["SALE", "CAPTURE"].includes(tx.kind)) continue;
    const amount = cents(tx.amountSet);
    if (tx.test !== false || !amount || !Number.isSafeInteger(received + amount))
      return { payment: null, paymentIssue: "Check payment amounts" };
    const timestamp = Date.parse(tx.processedAt ?? "");
    if (!Number.isFinite(timestamp) || timestamp < earliest || !Number.isFinite(new Date(timestamp + delayMs).getTime()))
      return { payment: null, paymentIssue: "Check payment time" };
    received += amount;
    latest = Math.max(latest, timestamp);
  }
  // This also catches missing transactions. Gift card tender counts like any
  // other payment, although purchasing a gift card earns no reward.
  if (!latest || received !== paid)
    return { payment: null, paymentIssue: "Payments do not match the amount paid" };
  return { payment: latest, paymentIssue: "" };
}

export function evaluateReefmasOrder(order: ReefmasOrder, rules: ReefmasRules, now: Date): ReefmasEvaluation {
  const created = Date.parse(order.createdAt);
  const cartTiers = rules.cartTiersFrom !== null && created >= Date.parse(rules.cartTiersFrom);
  const { subtotal, netSubtotal, issue } = merchandise(order, cartTiers);
  const total = cents(order.currentTotalPriceSet);
  const paid = cents(order.netPaymentSet);
  const refunded = cents(order.totalRefundedSet);
  const { payment, paymentIssue } = fullPayment(order, paid);
  const ready = payment === null ? null : payment + delayMs;
  const financial = order.displayFinancialStatus;
  const email = address(order.email);
  const customerEmail = address(order.customer?.defaultEmailAddress?.emailAddress);
  const customerId = order.customer?.id ?? null;
  const tier = issue ? 0 : subtotal >= upperTier ? 10_000 : subtotal >= firstTier ? 5_000 : 0;
  // Do not fill the review queue with ordinary small orders. Include borderline
  // totals and orders that previously qualified but now have a refund.
  const relevant = (cartTiers && !!issue) || total === null ||
    Math.max(subtotal, total, (paid ?? 0) + (refunded ?? 0)) >= firstTier;
  function result(status: ReefmasEvaluation["status"], reason: string): ReefmasEvaluation {
    return {
      orderId: order.id, orderName: order.name, createdAt: order.createdAt, updatedAt: order.updatedAt,
      paidAt: payment === null ? null : new Date(payment).toISOString(),
      readyAt: ready === null ? null : new Date(ready).toISOString(),
      customerId, firstName: order.customer?.firstName?.trim() || "", email,
      subtotalCents: issue ? 0 : subtotal, rewardCents: status === "excluded" ? 0 : tier,
      status, reason, relevant,
    };
  }
  const start = Date.parse(rules.startsAt), end = Date.parse(rules.endsAt);
  if (![created, start, end, Date.parse(order.updatedAt), now.getTime()].every(Number.isFinite) || start >= end)
    return result("review", "Check order and sale dates");
  if (created < start || created >= end) return result("excluded", "Outside the Reefmas sale");
  if (order.test || order.transactions?.some(t => t.test)) return result("excluded", "Test order");
  if (order.cancelledAt) return result("excluded", "Order cancelled");
  if (financial === "REFUNDED") return result("excluded", "Fully refunded");
  if (financial === "EXPIRED" || financial === "VOIDED") return result("excluded", "Payment voided or expired");
  if (order.currencyCode !== "USD" || order.presentmentCurrencyCode !== "USD")
    return result("review", "Check order currency");
  if (financial === "PARTIALLY_REFUNDED" || (refunded !== null && refunded > 0))
    return result("review", "Check refund before issuing");
  if (issue) return result("review", issue);
  if (!tier) return result("excluded", "Merchandise under $500");
  if (total === null || paid === null || refunded === null || order.cancelledAt !== null || order.test !== false)
    return result("review", "Check order and payment details");
  if (!total) return result("excluded", "No payment due");
  if (financial && ["PENDING", "AUTHORIZED", "PARTIALLY_PAID"].includes(financial))
    return result("waiting", "Awaiting full payment");
  // Payment must cover the actual discounted order, not its pre-code tier.
  if (financial !== "PAID" || !order.fullyPaid || !paid || paid !== total || !netSubtotal || netSubtotal > total)
    return result("review", "Check payment against order total");
  if (order.transactions?.some(t => t.kind === "REFUND" && !["FAILURE", "ERROR"].includes(t.status)))
    return result("review", "Check refund before issuing");
  if (paymentIssue) return result("review", paymentIssue);
  if (ready === null || payment === null || payment > now.getTime())
    return result("review", "Check payment time");
  if (!customerId || !/^gid:\/\/shopify\/Customer\/[1-9]\d*$/.test(customerId) || !email || !customerEmail)
    return result("review", "Confirm customer and email");
  if (email !== customerEmail) return result("review", "Order and customer emails differ");
  if (!["ACCEPT", "NONE"].includes(order.risk?.recommendation) || !Array.isArray(order.risk?.assessments) ||
      order.risk.assessments.some(a => !["LOW", "NONE"].includes(a.riskLevel)))
    return result("review", "Check Shopify risk assessment");
  if (now.getTime() < ready) return result("waiting", "Five minutes after full payment");
  return result("eligible", "Ready to issue");
}
