import { intakeEnabled } from "@/lib/wholesale/notification";
import { embedOrigin, signupOrigin } from "@/lib/wholesale/signup";
import WholesaleInbox from "./Inbox";

export const dynamic = "force-dynamic";

export default function WholesalePage() {
  const signupUrl = intakeEnabled() ? (signupOrigin() || embedOrigin() || "") + "/wholesale/apply" : null;
  return <WholesaleInbox signupUrl={signupUrl} />;
}
