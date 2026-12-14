import Link from "next/link";
import { Suspense } from "react";
import { getLatestBrokenLinkReport } from "@/lib/broken-links/report";
import { prisma } from "@/lib/prisma";
import { ReefIcon } from "./ReefIcon";
export const dynamic = "force-dynamic";
const tools = [
  { title: "Receive shipment", description: "Import an RVS invoice, match products, and add confirmed stock to Shopify.", href: "/receive-shipment", icon: "shipment" },
  { title: "Pick list", description: "Group delivery and pickup orders by product and print the list for your team.", href: "/pick-list", icon: "shipment" },
  { title: "Restock alerts", description: "See who’s waiting and manage customer restock notifications.", href: "/restock-waitlist", icon: "restock" },
  { title: "Collection rotation", description: "Arrange storefront products and manage automatic rotation.", href: "/collection-rotation", icon: "rotation" },
  { title: "Our Klaviyo", description: "Manage campaigns, customer journeys, audiences, and email design.", href: "/our-klaviyo/overview", icon: "mail" },
];

async function BrokenLinkNotice() {
  const report = await getLatestBrokenLinkReport().catch(() => null);
  const count = report?.issues.length ?? 0;
  if (count === 0) return null;

  return (
    <section className="ops-panel" aria-label="Storefront link check">
      <Link className="ops-tool" href="/broken-links#broken-links-issues">
        <span className="ops-tool-icon"><ReefIcon name="shop" size={22} /></span>
        <div>
          <strong>{count} broken storefront {count === 1 ? "link" : "links"}</strong>
          <p>See where each link appears.</p>
        </div>
        <ReefIcon name="arrow" size={17} />
      </Link>
    </section>
  );
}

export default async function DashboardPage() {
  const [waitingAlerts, enabledRotations] = await Promise.all([
    prisma.productRestockWaitlist.count({ where: { status: "Waiting" } }),
    prisma.collectionRotation.count({ where: { isEnabled: true } }),
  ]);
  const metrics = [
    { label: "Customers waiting", value: waitingAlerts, hint: "Active restock requests", href: "/restock-waitlist" },
    { label: "Collection rotations", value: enabledRotations, hint: "Enabled collections", href: "/collection-rotation" },
  ];
  return <div className="ops-home">
    <header className="ops-heading"><div><p className="ops-eyebrow">OPERATIONS WORKSPACE</p><h1>Your store, at a glance</h1><p>Review what needs attention, then pick up where you left off.</p></div><Link className="button button-primary" href="/receive-shipment"><ReefIcon name="shipment" size={17} />&nbsp; Receive shipment</Link></header>
    <section className="ops-metrics" aria-label="Operational summary">{metrics.map(metric=><Link key={metric.href} href={metric.href} className={`ops-metric ${metric.value ? "attention" : ""}`}><span>{metric.label}</span><strong>{metric.value}</strong><small>{metric.hint}</small></Link>)}</section>
    <Suspense fallback={null}><BrokenLinkNotice /></Suspense>
    <div className="ops-workspace-grid">
      <section className="ops-panel">
        <header><h2>Your workspace</h2><span>{tools.length} connected workflows</span></header>
        {tools.map(tool => (
          <Link href={tool.href} className="ops-tool" key={tool.href}>
            <span className="ops-tool-icon"><ReefIcon name={tool.icon} size={22} /></span>
            <div><strong>{tool.title}</strong><p>{tool.description}</p></div>
            <ReefIcon name="arrow" size={17} />
          </Link>
        ))}
      </section>
      <aside className="ops-panel ops-quick">
        <h2>Pick up a task</h2>
        <Link href="/receive-shipment">Receive a shipment<small>Import an invoice and prepare stock.</small></Link>
        <Link href="/pick-list">Generate a pick list<small>Choose a delivery or pickup date.</small></Link>
        <Link href="/our-klaviyo/flows">Review customer journeys<small>Open your saved marketing flows.</small></Link>
      </aside>
    </div>
  </div>;
}
