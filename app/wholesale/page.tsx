import { headers } from "next/headers";
import { wholesaleAccess } from "@/lib/wholesale/access";
import { intakeEnabled } from "@/lib/wholesale/notification";
import { embedOrigin, signupOrigin } from "@/lib/wholesale/signup";
import WholesaleInbox from "./Inbox";
import WholesaleAccess from "./Access";

export const dynamic = "force-dynamic";

export default async function WholesalePage() {
  const signupUrl = intakeEnabled() ? (signupOrigin() || embedOrigin() || "") + "/wholesale/apply" : null;
  const access = await wholesaleAccess(await headers());
  return <WholesaleAccess access={access}>
    {access && <WholesaleInbox signupUrl={signupUrl} />}
  </WholesaleAccess>;
}
