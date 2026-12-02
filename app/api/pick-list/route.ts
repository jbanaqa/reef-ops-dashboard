import { isDashboardRequestAuthorized } from "@/lib/dashboard-request-auth";
import { isPickDate } from "@/lib/pick-list/model";
import { createPickListReviewStore, generatePickList, PickListDateChangedError, type PickDateChange, type PickListSource } from "@/lib/pick-list/service";
import { fetchPickListOrders, fetchPickListPhotos, lookupPickListOrderIds } from "@/lib/pick-list/shopify";
import { prisma } from "@/lib/prisma";
import { getShopifyShopDomain } from "@/lib/shopify";

const PRIVATE = { "Cache-Control": "private, no-store" };
function pickListSource(): PickListSource {
  const shop = getShopifyShopDomain().trim().toLowerCase();
  return {
    orders: fetchPickListOrders,
    photos: fetchPickListPhotos,
    lookupOrderIds: lookupPickListOrderIds,
    ...createPickListReviewStore(prisma, shop),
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
  if (!isDashboardRequestAuthorized(request)) return problem("Dashboard access is required.", 403);
  // Railway can rewrite request.url to an internal address. The browser's
  // request metadata is independent of that rewrite.
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site" || fetchSite === "same-site") {
    return problem("Open the pick list in Reef Ops to save this review.", 403);
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return problem("Send the date confirmation as JSON.", 415);
  }

  const payload: unknown = await request.json().catch(() => null);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return problem("Invalid date confirmation.", 400);
  const { date, orderId, selectedDate, fingerprint, action, finalOrderNumber, sourceOrderNumbers } = payload as Record<string, unknown>;
  if (typeof date !== "string" || !isPickDate(date)
    || typeof orderId !== "string" || !/^gid:\/\/shopify\/Order\/\d{1,24}$/.test(orderId)
    || typeof fingerprint !== "string" || !/^[a-f\d]{64}$/i.test(fingerprint)) {
    return problem("Choose a valid action from the order review card.", 400);
  }

  const anchor = { orderId, fingerprint: fingerprint.toLowerCase() };
  let change: PickDateChange;
  if (action === "include") {
    if (selectedDate !== undefined && (typeof selectedDate !== "string" || !isPickDate(selectedDate))) {
      return problem("Choose a valid delivery or pickup date.", 400);
    }
    change = { ...anchor, action, selectedDate };
  } else if (action === "exclude") change = { ...anchor, action };
  else if (action === undefined && typeof selectedDate === "string" && isPickDate(selectedDate)) {
    change = { ...anchor, selectedDate }; // Previously rendered confirmation forms stay valid.
  } else if (action === "merge") {
    const validNumber = (value: unknown): value is string =>
      typeof value === "string" && value.length <= 32 && /^#?\d{4,12}$/.test(value.trim());
    if (!validNumber(finalOrderNumber) || !Array.isArray(sourceOrderNumbers) || !sourceOrderNumbers.length
      || sourceOrderNumbers.length > 20 || !sourceOrderNumbers.every(validNumber)) {
      return problem("Enter the final order and between one and 20 original Shopify order numbers.", 400);
    }
    change = { ...anchor, action, finalOrderNumber, sourceOrderNumbers };
  } else return problem("Confirm a date, leave the order off this date, or verify the merge.", 400);

  try {
    const result = await generatePickList(date, pickListSource(), change);
    return Response.json(result, { headers: PRIVATE });
  } catch (error) {
    if (error instanceof PickListDateChangedError) return problem(error.message, 409);
    console.error("[pick-list] Could not confirm the selected date", error instanceof Error ? error.name : "UnknownError");
    return problem("The review couldn’t be completed. Regenerate the pick list before printing.", 503);
  }
}
