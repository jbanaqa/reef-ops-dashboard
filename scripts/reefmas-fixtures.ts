import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../app/generated/prisma/client";
import type { ReefmasOrder } from "../lib/reefmas/orders";

export const launch = new Date("2026-12-15T19:00:00.250Z");
export const later = (minutes: number) => new Date(launch.getTime() + minutes * 60_000);
const money = (amount: string) => ({ shopMoney: { currencyCode: "USD", amount } });
export function order(id: number, amount = "1000.00", created = later(1)): ReefmasOrder {
  return {
    id: "gid://shopify/Order/" + id, name: "#" + id, createdAt: created.toISOString(),
    updatedAt: later(1).toISOString(), cancelledAt: null, test: false, email: "test@example.com",
    currencyCode: "USD", presentmentCurrencyCode: "USD", displayFinancialStatus: "PAID", fullyPaid: true,
    customer: { id: "gid://shopify/Customer/42", firstName: "Jadén",
      defaultEmailAddress: { emailAddress: "test@example.com" } },
    currentTotalPriceSet: money(amount), netPaymentSet: money(amount), totalRefundedSet: money("0"),
    risk: { recommendation: "ACCEPT", assessments: [{ riskLevel: "LOW" }] },
    transactions: [{ kind: "CAPTURE", status: "SUCCESS", test: false,
      processedAt: later(1).toISOString(), amountSet: money(amount) }],
    lineItems: { pageInfo: { hasNextPage: false }, nodes: [{
      product: { id: "gid://shopify/Product/1" }, quantity: 1, currentQuantity: 1, isGiftCard: false,
      discountedTotalSet: money(amount),
      priceAfterAllDiscountsBeforeTaxesSet: money(amount),
    }] },
  };
}
export const pageOf = (...orders: ReefmasOrder[]) => async () => ({ orders, next: null });

export async function withLedger(run: (db: PrismaClient) => Promise<void>) {
  const database = await PGlite.create();
  const socket = new PGLiteSocketServer({ db: database, host: "127.0.0.1", port: 0, maxConnections: 1 });
  let client: PrismaClient | undefined;
  try {
    await database.exec(await readFile("prisma/migrations/20260907000000_add_our_klaviyo/migration.sql", "utf8"));
    await database.exec(await readFile("prisma/migrations/20261215120000_reefmas_rewards/migration.sql", "utf8"));
    await database.exec(await readFile("prisma/migrations/20261215194000_reefmas_issuance/migration.sql", "utf8"));
    await database.exec(await readFile("prisma/migrations/20261216214500_reefmas_cart_tiers/migration.sql", "utf8"));
    await socket.start();
    const db = client = new PrismaClient({
      adapter: new PrismaPg({ connectionString: "postgresql://postgres:postgres@" + socket.getServerConn() + "/postgres", max: 1 }),
    });
    await run(db);
  } finally {
    await client?.$disconnect();
    await socket.stop();
    await database.close();
  }
}
