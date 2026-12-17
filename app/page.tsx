import Link from "next/link";
import { Suspense } from "react";
import { getLatestBrokenLinkReport } from "@/lib/broken-links/report";
import { prisma } from "@/lib/prisma";
import { ReefIcon, type IconName } from "./ReefIcon";
import { groups, marketing } from "./workspaces";
import "./overview.css";

export const dynamic = "force-dynamic";

function Metric({ label, value, hint, href, icon }: {
  label: string; value: number | null; hint: string; href: string; icon: IconName;
}) {
  return (
    <Link href={href} className="ops-metric" data-kind={icon}>
      <span className="ops-icon"><ReefIcon name={icon} size={21} /></span>
      <span className="ops-metric-label">{label}</span>
      <ReefIcon name="launch" size={17} />
      <strong>{value?.toLocaleString("en-US") ?? "—"}</strong>
      <small>{hint}</small>
    </Link>
  );
}

async function LinkMetric() {
  const report = await getLatestBrokenLinkReport().catch(() => undefined);
  const value = report?.issues.length ?? null;
  const hint = report === undefined ? "Report unavailable" : !report ? "No report yet" :
    report.incomplete ? "Partial storefront scan" : "Latest storefront scan";
  return <Metric label="Broken links" value={value} hint={hint} icon="links"
    href={value ? "/broken-links#broken-links-issues" : "/broken-links"} />;
}

export default async function DashboardPage() {
  const [requests, rotations] = await Promise.all([
    prisma.productRestockWaitlist.count({ where: { status: "Waiting" } }),
    prisma.collectionRotation.count({ where: { isEnabled: true } }),
  ]);
  const date = new Intl.DateTimeFormat("en-US", {
    weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles",
  }).format(new Date());

  return (
    <div className="ops-home">
      <header className="ops-banner">
        <p>{date}</p>
        <h1>Operations overview</h1>
        <div className="ops-actions">
          <Link href="/pick-list"><ReefIcon name="pick" size={17} />Generate pick list</Link>
          <Link href="/receive-shipment"><ReefIcon name="shipment" size={18} />Receive shipment</Link>
        </div>
      </header>

      <section className="ops-metrics" aria-label="Store activity">
        <Metric label="Restock requests" value={requests} hint="Waiting for stock" icon="restock" href="/restock-waitlist" />
        <Metric label="Active rotations" value={rotations} hint="Collections enabled" icon="rotation" href="/collection-rotation" />
        <Suspense fallback={<Metric label="Broken links" value={null} hint="Loading report…" icon="links" href="/broken-links" />}>
          <LinkMetric />
        </Suspense>
      </section>

      <section className="ops-tools" aria-label="Workspaces">
        {groups.map(group => (
          <section key={group.label} className="ops-group">
            <h2>{group.label}</h2>
            {(group.items === marketing ? marketing.filter(({ icon }) =>
              ["mail", "campaigns", "flows", "audiences"].includes(icon)
            ) : group.items).map(tool => (
              <Link key={tool.href} href={tool.href} prefetch={["/wholesale", "/cart-recovery"].includes(tool.href) ? false : null} className="ops-tool">
                <span className="ops-icon"><ReefIcon name={tool.icon} size={19} /></span>
                <span>{tool.label}<small>{tool.description}</small></span>
                <ReefIcon name="right" size={16} />
              </Link>
            ))}
          </section>
        ))}
      </section>
    </div>
  );
}
