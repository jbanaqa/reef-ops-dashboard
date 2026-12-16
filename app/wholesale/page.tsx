import { intakeEnabled } from "@/lib/wholesale/notification";
import { signupOrigin } from "@/lib/wholesale/signup";
import WholesaleInbox from "./Inbox";

export const dynamic = "force-dynamic";

export default function WholesalePage() {
  const signupUrl = intakeEnabled() ? (signupOrigin() || "") + "/wholesale/apply" : null;
  return <WholesaleInbox signupUrl={signupUrl} />;
}
