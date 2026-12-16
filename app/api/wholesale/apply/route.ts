import { after } from "next/server";
import { prisma } from "@/lib/wholesale/db";
import { handle, json } from "@/lib/wholesale/http";
import { intakeEnabled, notifyApplication } from "@/lib/wholesale/notification";
import { submitApplication } from "@/lib/wholesale/submission";

export function POST(request: Request) {
  return handle(request, async () => {
    if (!intakeEnabled()) {
      return json({error: "Applications are temporarily unavailable. Please contact wholesale@coralsanonymous.com."}, 503);
    }
    const id = await submitApplication(prisma, request);
    if (id) after(async () => {
      try { await notifyApplication(prisma, id); }
      catch { console.error("[wholesale] Staff alert deferred to the scheduler."); }
    });
    return json({ok:true}, 201);
  }, "signup");
}
