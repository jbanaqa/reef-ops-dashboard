import { isDashboardMutationAuthorized, isDashboardRequestAuthorized } from "@/lib/dashboard-request-auth";
import { isPickDate } from "@/lib/pick-list/model";
import { generatePickList, PickListDateChangedError, type PickListSource } from "@/lib/pick-list/service";
import { fetchPickListOrders, fetchPickListPhotos } from "@/lib/pick-list/shopify";
import { prisma } from "@/lib/prisma";
import { getShopifyShopDomain } from "@/lib/shopify";

const PRIVATE = { "Cache-Control": "private, no-store" };
const select = { orderId: true, date: true, fingerprint: true } as const;

function pickListSource(): PickListSource {
  const shop = getShopifyShopDomain().toLowerCase();
  return {
    orders: fetchPickListOrders,
    photos: fetchPickListPhotos,
    choicesOnDate: (date) => prisma.pickListDeliveryDate.findMany({ where: { shop, date }, select }),
    choicesForOrders: (orderIds) => orderIds.length
      ? prisma.pickListDeliveryDate.findMany({ where: { shop, orderId: { in: orderIds } }, select })
      : Promise.resolve([]),
    saveChoice: async ({ orderId, date, fingerprint }) => {
      await prisma.pickListDeliveryDate.upsert({
        where: { shop_orderId: { shop, orderId } },
        update: { date, fingerprint },
        create: { shop, orderId, date, fingerprint },
      });
    },
  };
}

function problem(error: string, status: number) {
  return Response.json({ error }, { status, headers: PRIVATE });
}

export async function GET(request: Request) {
  if (!isDashboardRequestAuthorized(request)) return problem("Dashboard access is required.", 401);
  const date = new URL(request.url).searchParams.get("date");
  if (!date || !isPickDate(date)) return problem("Choose a valid delivery date.", 400);

  try {
    return Response.json(await generatePickList(date, pickListSource()), { headers: PRIVATE });
  } catch (error) {
    console.error("[pick-list] Could not load the selected date", error instanceof Error ? error.name : "UnknownError");
    return problem("The pick list couldn’t be loaded completely. Please try again.", 503);
  }
}

export async function POST(request: Request) {
  if (!isDashboardMutationAuthorized(request)) return problem("Dashboard access is required.", 403);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return problem("Send the date confirmation as JSON.", 415);
  }

  const payload: unknown = await request.json().catch(() => null);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return problem("Invalid date confirmation.", 400);
  const { date, orderId, selectedDate, fingerprint } = payload as Record<string, unknown>;
  if (typeof date !== "string" || !isPickDate(date) || typeof selectedDate !== "string" || !isPickDate(selectedDate)
    || typeof orderId !== "string" || !/^gid:\/\/shopify\/Order\/\d{1,24}$/.test(orderId)
    || typeof fingerprint !== "string" || !/^[a-f\d]{64}$/i.test(fingerprint)) {
    return problem("Choose a valid date from the order review card.", 400);
  }

  try {
    const result = await generatePickList(date, pickListSource(), { orderId, selectedDate, fingerprint });
    return Response.json(result, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof PickListDateChangedError) return problem(error.message, 409);
    console.error("[pick-list] Could not confirm the selected date", error instanceof Error ? error.name : "UnknownError");
    return problem("The review couldn’t be completed. Regenerate the pick list before printing.", 503);
  }
}
