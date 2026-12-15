import { createRoot } from "react-dom/client";
import MarketingBrandWorkspace from "../app/our-klaviyo/MarketingBrand";
import ReefmasRewards from "../app/reefmas-rewards/ReefmasRewards";

createRoot(document.getElementById("root")!).render(
  location.pathname === "/our-klaviyo/overview"
    ? <MarketingBrandWorkspace tab="overview">{null}</MarketingBrandWorkspace>
    : <ReefmasRewards />,
);
