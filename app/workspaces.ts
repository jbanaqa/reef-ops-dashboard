import type { IconName } from "./ReefIcon";

type Workspace = { label: string; href: string; icon: IconName; description: string };

export const overview: Workspace = {
  label: "Overview", href: "/", icon: "dashboard", description: "Store activity and shortcuts",
};

export const operations: Workspace[] = [
  { label: "Receive shipment", href: "/receive-shipment", icon: "shipment", description: "Import an invoice and update stock" },
  { label: "Pick list", href: "/pick-list", icon: "pick", description: "Prepare delivery and pickup orders" },
  { label: "SKU sync", href: "/sku-sync", icon: "sku", description: "Match SKUs across both stores" },
  { label: "Restock alerts", href: "/restock-waitlist", icon: "restock", description: "Manage customer stock requests" },
  { label: "Wholesale", href: "/wholesale", icon: "shop", description: "Review applications and reseller permits" },
];

export const storefront: Workspace[] = [
  { label: "Collection rotation", href: "/collection-rotation", icon: "rotation", description: "Arrange products and set rotations" },
  { label: "Sale rotation", href: "/sale-rotation", icon: "sale", description: "Schedule and manage discounts" },
  { label: "Post-purchase offers", href: "/post-purchase", icon: "offers", description: "Review offers and attributed revenue" },
  { label: "Reefmas rewards", href: "/reefmas-rewards", icon: "gift", description: "Track Corals Anonymous gift cards and orders" },
  { label: "Broken links", href: "/broken-links", icon: "links", description: "Find links that need attention" },
  { label: "Cart recovery", href: "/cart-recovery", icon: "recovery", description: "Refresh stale Corals Anonymous tabs" },
];

export const marketing: Workspace[] = [
  { label: "Marketing overview", href: "/our-klaviyo/overview", icon: "mail", description: "Our Klaviyo dashboard" },
  { label: "Campaigns", href: "/our-klaviyo/campaigns", icon: "campaigns", description: "Plan and send newsletters" },
  { label: "Flows", href: "/our-klaviyo/flows", icon: "flows", description: "Manage automated emails" },
  { label: "Forms", href: "/our-klaviyo/forms", icon: "forms", description: "Customize subscriber signups" },
  { label: "Audiences", href: "/our-klaviyo/audiences", icon: "audiences", description: "Find subscribers and segments" },
  { label: "Templates", href: "/our-klaviyo/templates", icon: "templates", description: "Edit reusable email designs" },
  { label: "Analytics", href: "/our-klaviyo/analytics", icon: "analytics", description: "Review email performance" },
  { label: "Settings", href: "/our-klaviyo/settings", icon: "settings", description: "Configure marketing and delivery" },
];

export const groups = [
  { label: "Operations", items: operations },
  { label: "Storefront", items: storefront },
  { label: "Marketing", items: marketing },
];

// Brand monitoring has its own URL but isn't a daily sidebar task.
export const pages: Workspace[] = [
  overview, ...operations, ...storefront, ...marketing,
  { label: "Brand monitoring", href: "/monitoring", icon: "monitor", description: "Search public mentions of your stores" },
];
