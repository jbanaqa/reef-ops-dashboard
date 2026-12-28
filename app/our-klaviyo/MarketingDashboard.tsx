"use client";
import { useMarketingBrand } from "./MarketingBrand";
import { defaultMacroCampaignContent, type MarketingBrand } from "@/lib/marketing/brands";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import EmailDesigner from "./EmailDesigner";
import { flowEmailTemplates } from "@/lib/marketing/flow-email-templates";
import { blackFridayCampaignTemplate, blackFridayTodayCampaignTemplate } from "@/lib/marketing/black-friday";
import { macroBlackFridayCampaignTemplate } from "@/lib/marketing/macro-black-friday";
import { macroHolidayCampaignTemplate } from "@/lib/marketing/macro-holiday";
import { macroNewYearCampaignTemplate } from "@/lib/marketing/macro-new-year";
import { lastCallCampaignTemplate, newYearCampaignTemplate, reefmasCampaignTemplate, snowglobeCampaignTemplate } from "@/lib/marketing/reefmas";
import { macroNewsletterDefinitions, macroNewsletterTemplates } from "@/lib/marketing/macro-newsletters";
import FlowsWorkspace from "./FlowsWorkspace";
import "./flows.css";
import "./flow-results.css";
import "./stock.css";
import AudienceWorkspace from "./AudienceWorkspace";
import SettingsWorkspace from "./SettingsWorkspace";
import AnalyticsWorkspace from "./AnalyticsWorkspace";
import CampaignOrders from "./CampaignOrders";
import type { CampaignReport } from "./campaign-report-types";
import "./settings.css";
import "./audiences.css";
import {
  Content,
  editSharedEmailFooter,
  EmailBranding,
  isSharedFooterContentKey,
  render,
  defaultCampaignContent,
  defaultMarketingSettings,
  MarketingSettings,
  withBranding,
} from "@/lib/marketing/rules";
import "./marketing.css";
import "./campaign-tests.css";

type Resource = {
  id: string;
  key: string;
  kind: string;
  name: string;
  enabled: boolean;
  data: Record<string, unknown>;
  subject?: string;
  sourceFlow?: string;
  builtIn?: boolean;
};
function campaignPreset(template: { key: string; name: string; content: Content; subject: string }): Resource {
  return {
    id: template.key,
    key: template.key,
    kind: "TEMPLATE",
    name: template.name,
    data: { ...template.content },
    subject: template.subject,
    enabled: false,
    builtIn: true,
  };
}
const blackFridayTemplate = campaignPreset(blackFridayCampaignTemplate);
const blackFridayTodayTemplate = campaignPreset(blackFridayTodayCampaignTemplate);
const macroBlackFridayTemplate = campaignPreset(macroBlackFridayCampaignTemplate);
const macroHolidayTemplate = campaignPreset(macroHolidayCampaignTemplate);
const macroNewYearTemplate = campaignPreset(macroNewYearCampaignTemplate);
const reefmasTemplate = campaignPreset(reefmasCampaignTemplate);
const snowglobeTemplate = campaignPreset(snowglobeCampaignTemplate);
const lastCallTemplate = campaignPreset(lastCallCampaignTemplate);
const newYearTemplate = campaignPreset(newYearCampaignTemplate);
type Profile = {
  id: string;
  email: string | null;
  phone: string | null;
  name: string;
  lists: string[];
  tags: string[];
  consents: { channel: string; status: string; suppressed: boolean }[];
};
type Campaign = {
  id: string;
  testOfCampaignId?: string | null;
  messages?: { status: string; error: string | null; profile: { email: string | null } }[];
  name: string;
  subject: string;
  status: string;
  scheduledAt: string | null;
  createdAt?: string;
  archivedAt?: string | null;
  content: Content;
  audience: Record<string, unknown>;
  smartSendingHours: number;
  recipientMode: string;
  _count: { messages: number };
};
type CampaignAudience = {
  version: 2;
  includeKeys: string[];
  excludeKeys: string[];
};
type CampaignForm = {
  id?: string;
  name: string;
  subject: string;
  content: Content;
  audience: CampaignAudience;
  smartSending: boolean;
  recipientMode: "SEND_TIME" | "SCHEDULE_TIME";
};
type Data = {
  health?: {
    unresolved: number;
    shopifyHold?: "global" | "recipient" | null;
    cartAbandonment?: { cutoverAt: string | null; checkedAt: string | null; pending: number; error?: string };
    skippedOrderUpdates: number;
    lastProcessed: { processedAt: string; topic: string } | null;
    inbox: {
      id: string;
      topic: string;
      status: string;
      attempts: number;
      error: string | null;
      createdAt: string;
      dueAt: string;
      order: { label: string; deliveryDateTag: boolean | null } | null;
    }[];
    oldestPending: { dueAt: string; error: string | null } | null;
  };
  profiles: Profile[];
  nextCursor: string | null;
  campaigns: Campaign[];
  campaignNames?: Record<string, string>;
  campaignVisibility?: "current" | "archived";
  archivedCampaignCount?: number;
  campaignTests?: Campaign[];
  resources: Resource[];
  settings: MarketingSettings;
  counts: { profiles: number; mailable: number; suppressions: number };
  setup: Record<string, unknown>;
  eventCounts: { type: string; _count: number }[];
  messageCounts: {
    status: string;
    channel: string;
    campaignId: string | null;
    flowKey: string | null;
    _count: number;
  }[];
};
async function sendAction(body: unknown, marketingFetch: (path: string, options?: RequestInit) => Promise<Response>) {
  const response = await marketingFetch("/api/marketing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
const title = (value: string) => value[0].toUpperCase() + value.slice(1);
const flowTemplateGroups = [
  {
    key: "welcome",
    name: "Welcome Series",
    description: "Emails sent after a visitor joins the mailing list.",
  },
  {
    key: "b2b-welcome",
    name: "B2B Welcome",
    description: "The wholesale introduction for staff-tagged B2B contacts.",
  },
  {
    key: "delivery-upsell",
    name: "24-hour Add-on Notice",
    description: "The delivery-date reminder for adding to an existing order.",
  },
  {
    key: "abandoned-cart",
    name: "Abandoned Cart",
    description: "Cart recovery emails, including the two purchase-history outcomes.",
  },
] as const;
const campaignDefaults = (brand: MarketingBrand) => ({
  name: "",
  subject: "",
  content: structuredClone(brand === "macroalgae-farms" ? defaultMacroCampaignContent : defaultCampaignContent),
  audience: { version: 2 as const, includeKeys: ["mailable"], excludeKeys: [] },
  smartSending: true,
  recipientMode: "SEND_TIME" as const,
});
const sameRules = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const testRunStatus = (status: string) => ({
  PENDING: "Queued",
  SENDING: "Sending",
  SENT: "Sent",
  CANCELLED: "Skipped",
  FAILED: "Failed",
  UNKNOWN: "Needs review",
}[status] || status.toLowerCase());
const currentCampaignContent = (item: Campaign, brand: MarketingBrand) => {
  const saved = structuredClone(item.content);
  const sections = saved.campaignLayout?.sections;
  if (brand !== "corals-anonymous" || item.status !== "DRAFT" || !sections || sections.length !== 4) return saved;
  const byId = new Map(sections.map((section) => [section.id, section]));
  const saleProducts =
    byId.get("sale-products") || byId.get("anniversary-sale-products");
  if (
    !saleProducts ||
    !byId.has("new-discount-products") ||
    !byId.has("newest-products") ||
    !byId.has("shop-cta")
  ) return saved;
  const currentDefaults = defaultCampaignContent.campaignLayout!.sections;
  saved.campaignLayout!.sections = [
    { ...saleProducts, id: "sale-products" },
    byId.get("new-discount-products")!,
    byId.get("shop-cta")!,
    byId.get("newest-products")!,
    ...currentDefaults
      .filter((section) => section.type === "banner")
      .map((section) => structuredClone(section)),
  ];
  return saved;
};
const campaignForm = (item: Campaign, resources: Resource[], brand: MarketingBrand): CampaignForm => {
  const saved = item.audience as Partial<CampaignAudience>;
  const audience =
    saved.version === 2
      ? {
          version: 2 as const,
          includeKeys: Array.isArray(saved.includeKeys) ? saved.includeKeys : [],
          excludeKeys: Array.isArray(saved.excludeKeys) ? saved.excludeKeys : [],
        }
      : {
          version: 2 as const,
          includeKeys: resources
            .filter((resource) => resource.kind === "SEGMENT" && sameRules(resource.data, item.audience))
            .map((resource) => resource.key)
            .slice(0, 1),
          excludeKeys: [],
        };
  return {
    id: item.id,
    name: item.name,
    subject: item.subject,
    content: currentCampaignContent(item, brand),
    audience,
    smartSending: item.smartSendingHours > 0,
    recipientMode:
      item.recipientMode === "SCHEDULE_TIME" ? "SCHEDULE_TIME" : "SEND_TIME",
  };
};
function CampaignTestEmail({
  name,
  busy,
  canRun,
  onSend,
  onRun,
}: {
  name: string;
  busy: boolean;
  canRun: boolean;
  onSend: (recipient: string) => Promise<unknown>;
  onRun: (recipient: string, scheduledAt: string) => Promise<unknown>;
}) {
  const [recipient, setRecipient] = useState("");
  const [sendAt, setSendAt] = useState("");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const selectedDate = sendAt ? new Date(sendAt) : null;
  const validSendAt = !!selectedDate && !Number.isNaN(selectedDate.valueOf()) && selectedDate.valueOf() > now;
  return (
    <form
      className="mk-campaign-test-form"
      onSubmit={(event) => {
        event.preventDefault();
        const mode = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value;
        if (mode === "run") {
          if (!selectedDate || selectedDate.valueOf() <= Date.now()) return;
          void onRun(recipient.trim(), selectedDate.toISOString());
        } else void onSend(recipient.trim());
      }}
    >
      <label>
        Test recipient
        <input
          type="email"
          required
          autoComplete="email"
          placeholder="you@company.com"
          value={recipient}
          onChange={(event) => setRecipient(event.target.value)}
        />
      </label>
      <label>
        Campaign test send time (your device’s local timezone)
        <input
          type="datetime-local"
          value={sendAt}
          onChange={(event) => setSendAt(event.target.value)}
        />
      </label>
      <div className="mk-campaign-test-actions">
        <button type="submit" value="preview" disabled={busy || !recipient.trim()}>
          {busy ? "Working…" : "Send test email"}
        </button>
        <button type="submit" value="run" disabled={busy || !recipient.trim() || !canRun || !validSendAt}>
          {busy ? "Working…" : "Schedule campaign test"}
        </button>
      </div>
      <small>
        <strong>Send test email</strong> previews {name || "this campaign"} at the
        address you entered. <strong>Schedule campaign test</strong> queues one real campaign
        message for that same address at the selected local time. The worker sends it
        at or shortly after that time. The contact
        must be subscribed and in the selected audience. Tests bypass recent-email
        spacing; consent and suppression still apply. A sent test still counts
        toward normal campaign spacing. No other audience members are contacted.
      </small>
      {!sendAt && <small>Choose a future date and time to enable the campaign test. The direct email preview does not need a send time.</small>}
      {!!sendAt && !validSendAt && <small>Choose a future date and time for the campaign test.</small>}
      {!canRun && <small>Complete email setup, migration review, and customer sending in Settings before running a campaign test.</small>}
    </form>
  );
}
export default function MarketingDashboard({ tab }: { tab: string }) {
  const { brand, marketingFetch, href, setHasUnsavedChanges } = useMarketingBrand();
  const isMacro = brand.id === "macroalgae-farms";
  const newCampaign = useCallback(() => campaignDefaults(brand.id), [brand.id]);
  const action = useCallback((body: unknown) => sendAction(body, marketingFetch), [marketingFetch]);
  const [data, setData] = useState<Data | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);

  const [campaign, setCampaign] = useState<CampaignForm>(() => newCampaign());
  const [at, setAt] = useState(""),
    [editingEmail, setEditingEmail] = useState(false),
    [audienceCount, setAudienceCount] = useState<number | null>(null);
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [campaignStep, setCampaignStep] = useState(0);
  const [campaignSearch, setCampaignSearch] = useState("");
  const [campaignView, setCampaignView] = useState<"current" | "archived">("current");
  const loadSequence = useRef(0);
  const [campaignReport, setCampaignReport] = useState<CampaignReport | null>(null);
  const [testCampaignId, setTestCampaignId] = useState<string | null>(null);
  const [dismissalDraft, setDismissalDraft] = useState<boolean | null>(null);
  const [popupDelayDraft, setPopupDelayDraft] = useState<string | null>(null);
  const [resource, setResource] = useState<Resource | null>(null);
  const [previewingCampaign, setPreviewingCampaign] = useState<Campaign | null>(null);
  const [brandingDraft, setBrandingDraft] = useState<EmailBranding | null>(null);
  const canRunCampaignTest = !!(
    data?.setup.sendingEnabled &&
    data?.setup.emailReady &&
    data?.setup.migrationConfirmed
  );
  const templates: Resource[] = data
    ? [
        ...(isMacro ? [macroNewYearTemplate, macroHolidayTemplate, macroBlackFridayTemplate] : [newYearTemplate, lastCallTemplate, snowglobeTemplate, reefmasTemplate, blackFridayTodayTemplate, blackFridayTemplate]),
        ...(isMacro ? macroNewsletterTemplates(data.resources) : flowEmailTemplates(data.resources)),
        ...data.resources.filter((r) => r.kind === "TEMPLATE").map(resource => ({ ...resource, subject: resource.subject || (isMacro ? macroNewsletterDefinitions.find(definition => resource.key === `macro-newsletter-${definition.design}`)?.subject : undefined) })),
      ]
    : [];
  const reusableTemplates = templates.filter((template) => !template.sourceFlow);
  const campaignAudiences = (data?.resources || []).filter(
    (item) => item.kind === "SEGMENT",
  );
  const campaignLists = campaignAudiences.filter((item) =>
    item.key.startsWith("klaviyo-list-"),
  );
  const campaignSegments = campaignAudiences.filter(
    (item) => !item.key.startsWith("klaviyo-list-"),
  );
  const toggleAudience = (
    field: "includeKeys" | "excludeKeys",
    key: string,
  ) => {
    setCampaign((current) => {
      const selected = current.audience[field];
      const next = selected.includes(key)
        ? selected.filter((item) => item !== key)
        : [...selected, key];
      const other = field === "includeKeys" ? "excludeKeys" : "includeKeys";
      return {
        ...current,
        audience: {
          ...current.audience,
          [field]: next,
          [other]: current.audience[other].filter((item) => item !== key),
        },
      };
    });
    setAudienceCount(null);
  };
  const load = useCallback(async (signal?: AbortSignal) => {
    const sequence = ++loadSequence.current;
    const r = await marketingFetch(`/api/marketing?campaignVisibility=${campaignView}`, { cache: "no-store", signal });
    const d = await r.json();
    if (signal?.aborted || sequence !== loadSequence.current) return;
    if (!r.ok) throw new Error(d.error);
    setData(d);
  }, [marketingFetch, campaignView]);
  const hasActiveCampaignTest = !!data?.campaignTests?.some((test) =>
    ["PENDING", "SENDING"].includes(test.messages?.[0]?.status || ""),
  );
  useEffect(() => {
    if (tab !== "campaigns" || !hasActiveCampaignTest) return;
    const timer = window.setInterval(() => {
      void load().catch(() => {});
    }, 15000);
    return () => window.clearInterval(timer);
  }, [tab, hasActiveCampaignTest, load]);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [load]);
  useEffect(() => {
    setHasUnsavedChanges(editingEmail || campaignOpen || !!resource || brandingDraft !== null);
    return () => setHasUnsavedChanges(false);
  }, [editingEmail, campaignOpen, resource, brandingDraft, setHasUnsavedChanges]);
  async function run<T>(
    fn: () => Promise<T>,
    message: string | ((result: T) => string) = "Saved",
  ) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await fn();
      await load();
      setNotice(typeof message === "function" ? message(result) : message);
      return result;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }
  const update = (key: keyof Content, value: unknown) =>
    setCampaign((c) => ({ ...c, content: { ...c.content, [key]: value } }));
  const save = async () => {
    const r = await action({ action: "save-campaign", ...campaign });
    setCampaign((c) => ({ ...c, id: r.id }));
    return r.id;
  };
  const changeCampaignView = (view: "current" | "archived") => {
    setCampaignView(view);
    setCampaignSearch("");
    setCampaignReport(null);
    setTestCampaignId(null);
    setError("");
    setNotice("");
  };
  const changeCampaignArchive = (item: Campaign, archive: boolean) => run(async () => {
    await action({ action: archive ? "archive-campaign" : "restore-campaign", id: item.id });
    if (testCampaignId === item.id) setTestCampaignId(null);
    if (campaignReport?.campaign.id === item.id) setCampaignReport(null);
  }, archive
    ? ["SCHEDULED", "SENDING"].includes(item.status)
      ? "Campaign archived. Scheduled or in-progress delivery continues."
      : "Campaign archived. You can restore it from Archived."
    : "Campaign restored to Current.");
  const archivedCampaignView = campaignView === "archived";
  const campaignViewReady = (data?.campaignVisibility || "current") === campaignView;
  const visibleCampaigns = (data?.campaigns || []).filter((item) =>
    `${item.name} ${item.subject}`.toLowerCase().includes(campaignSearch.trim().toLowerCase()),
  );
  const editingContent = withBranding(
    previewingCampaign
      ? previewingCampaign.content
      : resource
        ? (resource.data as unknown as Content)
        : campaign.content,
    brandingDraft || data?.settings.branding,
  );
  let emailHtml = "",
    emailPreviewError = "";
  if (editingEmail || resource || previewingCampaign) {
    try {
      emailHtml = render(
        editingContent,
        "#unsubscribe",
        data?.settings.postalAddress || "",
        undefined,
        data?.settings.organizationName,
        brandingDraft || data?.settings.branding,
      );
    } catch (e) {
      emailPreviewError =
        e instanceof Error ? e.message : "Check the email content.";
    }
  }
  const savedPopupPause = data?.settings.popupDismissalDays !== 0;
  const popupPause = dismissalDraft ?? savedPopupPause;
  const savedPopupDelay = data?.settings.popupDelaySeconds ?? 10;
  const popupDelayValue = popupDelayDraft ?? String(savedPopupDelay);
  const popupDelaySeconds = Number(popupDelayValue);
  const popupDelayValid =
    Number.isInteger(popupDelaySeconds) &&
    popupDelaySeconds >= 0 &&
    popupDelaySeconds <= 300;
  return (
    <section className="marketing">
      {(editingEmail || resource || previewingCampaign) && (
        <EmailDesigner
          title={previewingCampaign?.name || (resource ? resource.name : campaign.name || "Campaign email")}
          backLabel={previewingCampaign ? "Back to campaigns" : resource ? "Back to templates" : "Back to campaign"}
          readOnly={!!previewingCampaign}
          editProducts
          subjectEditable={!resource}
          subject={previewingCampaign?.subject || (resource ? resource.subject || "Template preview" : campaign.subject)}
          content={editingContent}
          html={emailHtml}
          previewError={emailPreviewError}
          busy={busy}
          status={
            error ||
            notice ||
            (resource?.builtIn
              ? "Save email creates an editable copy of this preset."
              : resource?.sourceFlow
              ? "Save creates a separate template; the flow email stays unchanged."
              : "Save email to keep your changes.")
          }
          organizationName={
            data?.settings.organizationName || brand.name
          }
          postalAddress={data?.settings.postalAddress || ""}
          onSubject={(subject) => {
            if (!resource) setCampaign((c) => ({ ...c, subject }));
          }}
          onContent={(key, value) => {
            if (isSharedFooterContentKey(key))
              setBrandingDraft((current) =>
                editSharedEmailFooter(
                  current || data?.settings.branding || {},
                  key,
                  value,
                ),
              );
            else if (resource)
              setResource((r) =>
                r ? { ...r, data: { ...r.data, [key]: value } } : r,
              );
            else update(key, value);
          }}
          onClose={() => {
            setEditingEmail(false);
            setResource(null);
            setPreviewingCampaign(null);
            setBrandingDraft(null);
          }}
          onSave={async () =>
            !!(await run(async () => {
              if (resource?.builtIn || resource?.sourceFlow) {
                const copy = await action({
                  action: "save-resource",
                  kind: "TEMPLATE",
                  name: `${resource.name} copy`,
                  data: resource.data,
                  ...(resource.builtIn ? {} : { brandingSource: editingContent }),
                });
                setResource({
                  ...resource,
                  id: copy.id,
                  key: copy.key,
                  name: copy.name,
                  sourceFlow: undefined,
                  builtIn: undefined,
                });
              } else if (resource)
                await action({
                  action: "save-resource",
                  ...resource,
                  brandingSource: editingContent,
                });
              else {
                const r = await action({
                  action: "save-campaign",
                  ...campaign,
                  brandingSource: editingContent,
                });
                setCampaign((current) => ({ ...current, id: r.id }));
              }
              return true;
            }, "Email saved"))
          }
          onTest={async (to, subject, content) => {
            await action({ action: "test-email", to, subject, content });
          }}
        />
      )}
      <header className="mk-header">
        <div className="mk-page-heading">
          <h1>{title(tab)}</h1>
          {data && <span className={`mk-status ${data.setup.sendingEnabled ? "live" : ""}`}>
            {data.setup.sendingEnabled ? "Sending enabled" : "Sending disabled"}
          </span>}
        </div>
        {data && tab === "campaigns" && (
          campaignOpen ? <button onClick={() => setCampaignOpen(false)}>Back to campaigns</button> : (
            <button
              className="mk-campaign-primary"
              onClick={() => {
                changeCampaignView("current");
                setCampaign(newCampaign());
                setAt("");
                setAudienceCount(null);
                setCampaignOpen(true);
                setCampaignStep(0);
              }}
            >
              Create campaign
            </button>
          )
        )}
      </header>
      {error && (
        <div className="mk-alert" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="mk-notice" role="status">
          {notice}
        </div>
      )}
      {!data ? (
        <p>
          Marketing data will appear after database setup.{" "}
          <button onClick={() => run(load, "Refreshed")}>Retry</button>
        </p>
      ) : (
        <>
          {!data.resources.some((r) => r.kind === (isMacro ? "SEGMENT" : "FLOW")) && (
            <div className="mk-panel">
              <h2>{isMacro ? "Set up Macroalgae Farms" : "Set up Our Klaviyo"}</h2>
              <p>
                {isMacro ? "Create a campaign template and subscriber audience for this store. Customer sending stays paused." : "Create the five paused flows, standard email template, and default audiences."}
              </p>
              <button
                disabled={busy}
                onClick={() =>
                  run(
                    () => action({ action: "initialize" }),
                    isMacro ? "Macroalgae Farms campaign defaults created. Customer sending remains paused." : "Marketing defaults created. Flows remain paused for review.",
                  )
                }
              >
                Create defaults
              </button>
            </div>
          )}
          {tab === "overview" && (
            <>
              <div className="mk-metrics">
                {Object.entries(data.counts).map(([k, v]) => (
                  <article className="mk-panel" key={k}>
                    <span>{title(k)}</span>
                    <strong>{v.toLocaleString()}</strong>
                  </article>
                ))}
              </div>
              <div className="mk-columns mk-overview">
                <article className="mk-panel">
                  <h2>Delivery activity</h2>
                  {data.messageCounts.length ? (
                    <table>
                      <thead>
                        <tr>
                          <th>Channel / source</th>
                          <th>Status</th>
                          <th>Messages</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.messageCounts.map((m, i) => (
                          <tr key={i}>
                            <td>
                              {m.channel}
                              <small>
                                {m.flowKey ||
                                  data.campaigns.find(
                                    (c) => c.id === m.campaignId,
                                  )?.name ||
                                  data.campaignTests?.find(
                                    (c) => c.id === m.campaignId,
                                  )?.name ||
                                  (m.campaignId ? data.campaignNames?.[m.campaignId] : undefined) ||
                                  "Form"}
                              </small>
                            </td>
                            <td><span className="mk-delivery-state" data-status={m.status}>{m.status}</span></td>
                            <td>{m._count}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p>No messages yet.</p>
                  )}
                </article>
                <article className="mk-panel">
                  <h2>Engagement & attribution</h2>
                  {data.eventCounts.map((e) => (
                    <p key={e.type}>
                      {e.type} <b>{e._count.toLocaleString()}</b>
                    </p>
                  ))}
                  <Link href={href("/our-klaviyo/analytics")}>View attributed sales →</Link>
                  <small>
                    Opens can include
                    privacy-proxy activity. Event totals are not unique
                    recipient rates.
                  </small>
                </article>
              </div>
              <article className="mk-panel">
                <h2>Launch readiness</h2>
                <p>
                  {isMacro ? "Sync Shopify subscribers, confirm your email sender, and test a campaign before enabling customer sending." : "Import suppressions and historical engagement, review flow copy and timing, connect providers, and validate a small send before switching off Klaviyo."}
                </p>
                <Link href={href("/our-klaviyo/settings")}>
                  View setup and migration →
                </Link>
              </article>
            </>
          )}
          {tab === "analytics" && <AnalyticsWorkspace />}
          {tab === "campaigns" && (
            <div className={`mk-campaign-workspace ${campaignOpen ? "is-editing" : "is-browsing"}`}>
              <div className="mk-campaign-layout">
                {campaignOpen && <article className="mk-panel mk-campaign-composer">
                  <div className="mk-campaign-composer-heading">
                    <h2>{campaign.name || "New campaign"}</h2>
                    <span className="mk-status">
                      {campaign.id ? "Saved draft" : "New draft"}
                    </span>
                  </div>
                  <nav className="mk-campaign-steps" aria-label="Campaign setup">
                    {["Audience", "Email", "Review & schedule"].map((label, index) => (
                      <button key={label} aria-current={campaignStep === index ? "step" : undefined} onClick={() => setCampaignStep(index)}>{index + 1}. {label}</button>
                    ))}
                  </nav>
                  <section className="mk-campaign-section" hidden={campaignStep !== 0}>
                    <div className="mk-campaign-section-heading">
                      <span>1</span>
                      <div>
                        <h3>Campaign details</h3>
                        <p>Give the campaign an internal name and choose who receives it.</p>
                      </div>
                    </div>
                    <label>
                      Campaign name
                      <input
                        placeholder={isMacro ? "Example: New macroalgae arrivals" : "Example: September coral sale"}
                        value={campaign.name}
                        onChange={(e) =>
                          setCampaign({ ...campaign, name: e.target.value })
                        }
                      />
                    </label>
                    <div className="mk-audience-builder">
                      <div className="mk-audience-builder-heading">
                        <div>
                          <strong>Send to</strong>
                          <span>Recipients who belong to any selected group are included.</span>
                        </div>
                        <span className="mk-status">
                          {campaign.audience.includeKeys.length || "All"} selected
                        </span>
                      </div>
                      {!campaign.audience.includeKeys.length && (
                        <p className="mk-audience-warning">
                          All eligible email subscribers are selected. Choose a segment for a more focused campaign.
                        </p>
                      )}
                      <div className="mk-audience-kind">
                        <div>
                          <strong>Dynamic segments</strong>
                          <span>Rule-based groups that update as customer activity changes.</span>
                        </div>
                        <div className="mk-audience-options">
                          {campaignSegments.map((item) => (
                            <label key={item.id}>
                              <input
                                type="checkbox"
                                checked={campaign.audience.includeKeys.includes(item.key)}
                                onChange={() => toggleAudience("includeKeys", item.key)}
                              />
                              <span>{item.name}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                      <div className="mk-audience-kind">
                        <div>
                          <strong>Lists</strong>
                          <span>Explicit profile memberships imported from Klaviyo.</span>
                        </div>
                        <div className="mk-audience-options">
                          {campaignLists.map((item) => (
                            <label key={item.id}>
                              <input
                                type="checkbox"
                                checked={campaign.audience.includeKeys.includes(item.key)}
                                onChange={() => toggleAudience("includeKeys", item.key)}
                              />
                              <span>{item.name}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                      <details className="mk-audience-exclusions">
                        <summary>Don’t send to ({campaign.audience.excludeKeys.length})</summary>
                        <p>Anyone in any selected exclusion group is removed from this send.</p>
                        <div className="mk-audience-options">
                          {campaignAudiences.map((item) => (
                            <label key={item.id}>
                              <input
                                type="checkbox"
                                checked={campaign.audience.excludeKeys.includes(item.key)}
                                onChange={() => toggleAudience("excludeKeys", item.key)}
                              />
                              <span>
                                {item.name}
                                <small>{item.key.startsWith("klaviyo-list-") ? "List" : "Segment"}</small>
                              </span>
                            </label>
                          ))}
                        </div>
                      </details>
                    </div>
                    <div className="mk-campaign-audience-check">
                      <button
                        disabled={busy}
                        onClick={() =>
                          run(
                            async () =>
                              setAudienceCount(
                                (
                                  await action({
                                    action: "audience-count",
                                    audience: campaign.audience,
                                  })
                                ).count,
                              ),
                            "Audience checked",
                          )
                        }
                      >
                        Check audience
                      </button>
                      {audienceCount !== null && (
                        <p>
                          <b>{audienceCount.toLocaleString()}</b> currently eligible.
                          Send-time consent and suppression checks still apply.
                        </p>
                      )}
                    </div>
                  </section>
                  <section className="mk-campaign-section" hidden={campaignStep !== 1}>
                    <div className="mk-campaign-section-heading">
                      <span>2</span>
                      <div>
                        <h3>Email content</h3>
                        <p>Start with a proven layout, then tailor the message for this sale.</p>
                      </div>
                    </div>
                    <label>
                      Subject line
                      <input
                        placeholder="Example: 20% off new arrivals this weekend"
                        value={campaign.subject}
                        onChange={(e) =>
                          setCampaign({ ...campaign, subject: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Start from a template
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          const template = templates.find(
                            (r) => r.id === e.target.value,
                          );
                          if (template)
                            setCampaign({
                              ...campaign,
                              ...(template.subject ? { subject: template.subject } : {}),
                              content: structuredClone(template.data) as unknown as Content,
                            });
                        }}
                      >
                        <option value="">Choose a template</option>
                        {templates.map((template) => (
                          <option key={template.id} value={template.id}>
                            {template.sourceFlow
                              ? `${template.name} · ${flowTemplateGroups.find((group) => group.key === template.sourceFlow)?.name || "Flow"}`
                              : template.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="mk-campaign-email-action">
                      <div>
                        <strong>{campaign.subject || "Your campaign email"}</strong>
                        <span>{campaign.content.layout === "reefmas" && !isMacro
                          ? campaign.content.reefmas?.edition === "new-year-2027"
                            ? "Preview the New Year sale and use Products to reorder the six cards. Check prices and stock before scheduling."
                          : campaign.content.reefmas?.edition === "last-call"
                            ? "Open Products to replace or reorder all six picks. The first product is featured."
                          : campaign.content.reefmas?.edition === "snowglobe"
                            ? "Open Products in the editor to replace or reorder the three best sellers."
                            : "Open the editor to change your Reefmas picks and preview the email."
                          : campaign.content.layout === "macro-new-year" && isMacro
                          ? "Preview the New Year sale and open Products to reorder the three farm favorites."
                          : campaign.content.layout === "macro-holiday" && isMacro
                          ? "Open Products to edit both titles, swap picks or choose one or two rows of favorites."
                          : "Open the editor to update content, artwork, buttons, products, and preview."}</span>
                      </div>
                      <button onClick={() => setEditingEmail(true)}>
                        Edit email and preview
                      </button>
                    </div>
                    <div className="mk-actions">
                      <button disabled={busy} onClick={() => run(save, "Draft saved")}>
                        Save draft
                      </button>
                      <button
                        disabled={busy}
                        onClick={() =>
                          run(
                            () =>
                              action({
                                action: "save-resource",
                                kind: "TEMPLATE",
                                name: campaign.name || "Campaign template",
                                data: campaign.content,
                              }),
                            "Reusable template saved",
                          )
                        }
                      >
                        Save as template
                      </button>
                    </div>
                  </section>
                  <section className="mk-campaign-section" hidden={campaignStep !== 2}>
                    <div className="mk-campaign-review">
                      <strong>{campaign.name || "Campaign name needed"}</strong>
                      <p>Subject: {campaign.subject || "Subject line needed"}</p>
                      <p>{audienceCount === null ? "Audience count has not been checked." : `${audienceCount.toLocaleString()} currently eligible recipients.`}</p>
                      <button onClick={() => setEditingEmail(true)}>Review email</button>
                    </div>
                    <section className="mk-campaign-test" aria-label="Test campaign email">
                      <h3>Test this email</h3>
                      <p>Check the finished email in your own inbox before scheduling it.</p>
                      <CampaignTestEmail
                        name={campaign.name}
                        busy={busy}
                        canRun={canRunCampaignTest}
                        onSend={(to) =>
                          run(
                            () => action({
                              action: "test-email",
                              to,
                              subject: campaign.subject,
                              content: withBranding(
                                campaign.content,
                                brandingDraft || data.settings.branding,
                              ),
                            }),
                            `Test email sent to ${to}. The campaign is still a draft.`,
                          )
                        }
                        onRun={(to, scheduledAt) =>
                          run(async () => {
                            const id = await save();
                            return action({ action: "run-campaign-test", id, to, at: scheduledAt });
                          }, `One-contact campaign test scheduled for ${new Date(scheduledAt).toLocaleString()} for ${to}. Return to the campaign list to follow its result.`)
                        }
                      />
                    </section>
                    <div className="mk-campaign-section-heading">
                      <span>3</span>
                      <div>
                        <h3>Schedule</h3>
                        <p>Scheduling never bypasses your sending and audience safeguards.</p>
                      </div>
                    </div>
                    <div className="mk-delivery-options">
                      <fieldset>
                        <legend>Recipient timing</legend>
                        <label>
                          <input
                            type="radio"
                            name="recipientMode"
                            checked={campaign.recipientMode === "SEND_TIME"}
                            onChange={() => setCampaign({ ...campaign, recipientMode: "SEND_TIME" })}
                          />
                          <span>
                            <strong>Determine recipients at send time</strong>
                            <small>The segment is recalculated when delivery begins. Best for dynamic campaign segments.</small>
                          </span>
                        </label>
                        <label>
                          <input
                            type="radio"
                            name="recipientMode"
                            checked={campaign.recipientMode === "SCHEDULE_TIME"}
                            onChange={() => setCampaign({ ...campaign, recipientMode: "SCHEDULE_TIME" })}
                          />
                          <span>
                            <strong>Freeze recipients when scheduled</strong>
                            <small>Keeps the current audience snapshot even if segment membership changes later.</small>
                          </span>
                        </label>
                      </fieldset>
                      <label className="mk-smart-sending">
                        <input
                          type="checkbox"
                          checked={campaign.smartSending}
                          onChange={(event) => setCampaign({ ...campaign, smartSending: event.target.checked })}
                        />
                        <span>
                          <strong>16-hour Smart Sending</strong>
                          <small>Skip recipients who received another marketing email in the previous 16 hours.</small>
                        </span>
                      </label>
                    </div>
                    <label>
                      Send time (your device’s local timezone)
                      <input
                        type="datetime-local"
                        value={at}
                        onChange={(e) => setAt(e.target.value)}
                      />
                    </label>
                    <div className="mk-schedule-actions">
                      <button
                        disabled={busy || !at}
                        onClick={() =>
                          run(async () => {
                            const id = await save();
                            await action({
                              action: "schedule",
                              id,
                              at: new Date(at).toISOString(),
                            });
                            setCampaign(newCampaign());
                            setAt("");
                            setAudienceCount(null);
                            setCampaignOpen(false);
                          }, "Campaign scheduled. Sending requires completed setup and an active worker.")
                        }
                      >
                        Save and schedule
                      </button>
                      <button
                        className="mk-campaign-primary"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            const id = await save();
                            await action({ action: "send-now", id });
                            setCampaign(newCampaign());
                            setAt("");
                            setAudienceCount(null);
                            setCampaignOpen(false);
                          }, "Campaign queued to send now. Delivery begins on the next worker run.")
                        }
                      >
                        Send now
                      </button>
                    </div>
                  </section>
                  <div className="mk-campaign-navigation">
                    <button disabled={campaignStep === 0} onClick={() => setCampaignStep((step) => step - 1)}>Back</button>
                    {campaignStep < 2 && <button className="mk-campaign-primary" onClick={() => setCampaignStep((step) => step + 1)}>Continue to {campaignStep === 0 ? "email" : "review"} →</button>}
                  </div>
                </article>}
                {!campaignOpen && <aside className="mk-campaign-library">
                  <div className="mk-campaign-library-heading">
                    <div className="mk-campaign-view" role="group" aria-label="Campaign view">
                      <button type="button" aria-pressed={!archivedCampaignView} disabled={busy} onClick={() => changeCampaignView("current")}>Current</button>
                      <button type="button" aria-pressed={archivedCampaignView} disabled={busy} onClick={() => changeCampaignView("archived")}>Archived ({data.archivedCampaignCount || 0})</button>
                    </div>
                    {campaignViewReady && !!data.campaigns.length && (
                      <label className="mk-campaign-search">
                        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                          <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
                        </svg>
                        <input aria-label="Search campaigns" type="search" placeholder="Search by name or subject" value={campaignSearch} onChange={(event) => setCampaignSearch(event.target.value)} />
                      </label>
                    )}
                  </div>
                  <p className="mk-campaign-archive-hint">Archiving keeps history and results. It doesn’t stop delivery.</p>
                  {campaignReport && (
                    <section className="mk-campaign-report" aria-label={`${campaignReport.campaign.name} results`}>
                      <div className="mk-campaign-report-heading">
                        <div>
                          <p className="mk-eyebrow">CAMPAIGN RESULTS</p>
                          <h3>{campaignReport.campaign.name}</h3>
                        </div>
                        <button onClick={() => setCampaignReport(null)}>Close</button>
                      </div>
                      <div className="mk-campaign-report-grid">
                        {[
                          ["Sent", campaignReport.totals.sent],
                          ["Delivered", campaignReport.totals.delivered],
                          ["Opened", campaignReport.totals.opened],
                          ["Clicked", campaignReport.totals.clicked],
                          ["Ordered", campaignReport.totals.ordered],
                          ["Skipped", campaignReport.totals.skipped],
                          ["Failed", campaignReport.totals.failed],
                          ["Needs review", campaignReport.totals.needsAttention],
                        ].map(([label, value]) => (
                          <div key={String(label)}><span>{label}</span><strong>{Number(value).toLocaleString()}</strong></div>
                        ))}
                      </div>
                      {!!Object.keys(campaignReport.totals.revenue).length && (
                        <p className="mk-campaign-revenue">
                          Attributed paid revenue: {Object.entries(campaignReport.totals.revenue).map(([currency, amount]) => `${currency} ${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`).join(" · ")}
                        </p>
                      )}
                      <CampaignOrders key={campaignReport.campaign.id} report={campaignReport} onLoaded={setCampaignReport} />
                      {!!campaignReport.reasons.length && (
                        <details>
                          <summary>Why messages were skipped or need attention</summary>
                          <ul>{campaignReport.reasons.map((item) => <li key={item.reason}><span>{item.reason}</span><b>{item.count}</b></li>)}</ul>
                        </details>
                      )}
                    </section>
                  )}
                  {!campaignViewReady ? (
                    <div className="mk-campaign-empty" role="status">
                      {error ? <><strong>Campaigns could not be loaded</strong><button disabled={busy} onClick={() => run(() => load(), "Campaigns loaded")}>Try again</button></> : "Loading campaigns…"}
                    </div>
                  ) : <>
                  {!data.campaigns.length ? (
                    <div className="mk-campaign-empty">
                      <strong>{archivedCampaignView ? "No archived campaigns" : data.archivedCampaignCount ? "No current campaigns" : "No campaigns yet"}</strong>
                      <span>{archivedCampaignView ? "Campaigns you archive will appear here. Restore one whenever you need it." : data.archivedCampaignCount ? "Open Archived to restore a campaign, or create a new one." : "Create an email, choose your audience, and schedule your first campaign."}</span>
                      {!archivedCampaignView && <button className="mk-campaign-primary" onClick={() => { setCampaign(newCampaign()); setAt(""); setAudienceCount(null); setCampaignStep(0); setCampaignOpen(true); }}>Create {data.archivedCampaignCount ? "a new" : "your first"} campaign</button>}
                    </div>
                  ) : !visibleCampaigns.length ? (
                    <div className="mk-campaign-empty"><strong>No matching campaigns</strong><button onClick={() => setCampaignSearch("")}>Clear search</button></div>
                  ) : (
                    <div className="mk-campaign-list">
                      {visibleCampaigns.map((item) => {
                        const statusCounts = data.messageCounts.filter(
                          (count) => count.campaignId === item.id,
                        );
                        const sent = statusCounts
                          .filter((count) => count.status === "SENT")
                          .reduce((total, count) => total + count._count, 0);
                        const pending = statusCounts
                          .filter((count) => count.status === "PENDING")
                          .reduce((total, count) => total + count._count, 0);
                        return (
                          <article className="mk-campaign-card" key={item.id} aria-label={`${item.name} campaign`}>
                            <div className="mk-campaign-card-heading">
                              <span className={`mk-campaign-status mk-campaign-status-${item.status.toLowerCase()}`}>
                                {item.status.toLowerCase()}
                              </span>
                              {item.scheduledAt && (
                                <time dateTime={item.scheduledAt}>
                                  {new Date(item.scheduledAt).toLocaleString()}
                                </time>
                              )}
                            </div>
                            <h3>{item.name}</h3>
                            <p>{item.subject}</p>
                            <div className="mk-campaign-card-metrics">
                              <span>{item._count.messages} messages</span>
                              {sent > 0 && <span>{sent} sent</span>}
                              {pending > 0 && <span>{pending} pending</span>}
                            </div>
                            <div className="mk-actions">
                              {!archivedCampaignView && item.status === "DRAFT" && (
                                <button
                                  onClick={() => {
                                    setCampaign(campaignForm(item, data.resources, brand.id));
                                    setCampaignOpen(true);
                                    setCampaignStep(0);
                                    setAt("");
                                    setAudienceCount(null);
                                  }}
                                >
                                  Edit
                                </button>
                              )}
                              <button
                                onClick={() => setPreviewingCampaign(item)}
                              >
                                View email
                              </button>
                              {!archivedCampaignView && <button
                                aria-expanded={testCampaignId === item.id}
                                aria-controls={`campaign-test-${item.id}`}
                                onClick={() =>
                                  setTestCampaignId(
                                    testCampaignId === item.id ? null : item.id,
                                  )
                                }
                              >
                                Send test
                              </button>}
                              <button
                                onClick={() => {
                                  changeCampaignView("current");
                                  setCampaignOpen(true);
                                  setCampaignStep(0);
                                  setCampaign({
                                    name: `${item.name} copy`,
                                    subject: item.subject,
                                    content: item.content,
                                    audience: campaignForm(item, data.resources, brand.id).audience,
                                    smartSending: item.smartSendingHours > 0,
                                    recipientMode: item.recipientMode === "SCHEDULE_TIME" ? "SCHEDULE_TIME" : "SEND_TIME",
                                  });
                                  setAt("");
                                  setAudienceCount(null);
                                }}
                              >
                                Duplicate
                              </button>
                              {item._count.messages > 0 && (
                                <button
                                  disabled={busy}
                                  onClick={() =>
                                    run(async () => {
                                      const response = await marketingFetch(`/api/marketing?view=campaign-report&id=${encodeURIComponent(item.id)}`, { cache: "no-store" });
                                      const report = await response.json();
                                      if (!response.ok) throw new Error(report.error);
                                      setCampaignReport(report);
                                    }, "Campaign results loaded")
                                  }
                                >
                                  View results
                                </button>
                              )}
                              {["DRAFT", "SCHEDULED", "SENDING"].includes(item.status) && (
                                <button
                                  className="mk-cancel-campaign"
                                  disabled={busy}
                                  onClick={() =>
                                    run(
                                      () => action({ action: "cancel", id: item.id }),
                                      "Campaign cancelled. Messages already in flight may finish.",
                                    )
                                  }
                                >
                                  Cancel
                                </button>
                              )}
                              <button disabled={busy} onClick={() => changeCampaignArchive(item, !archivedCampaignView)}>
                                {archivedCampaignView ? "Restore" : "Archive"}
                              </button>
                            </div>
                            {testCampaignId === item.id && (
                              <div id={`campaign-test-${item.id}`} className="mk-campaign-test mk-campaign-test-card">
                                <h4>Test this email</h4>
                                <CampaignTestEmail
                                  name={item.name}
                                  busy={busy}
                                  canRun={canRunCampaignTest}
                                  onSend={(to) =>
                                    run(
                                      () => action({
                                        action: "test-email",
                                        to,
                                        subject: item.subject,
                                        content: withBranding(item.content, data.settings.branding),
                                      }),
                                      `Test email sent to ${to}. Campaign status is unchanged.`,
                                    )
                                  }
                                  onRun={(to, scheduledAt) =>
                                    run(
                                      () => action({ action: "run-campaign-test", id: item.id, to, at: scheduledAt }),
                                      `One-contact campaign test scheduled for ${new Date(scheduledAt).toLocaleString()} for ${to}. Check its result below after the scheduled time.`,
                                    )
                                  }
                                />
                              </div>
                            )}
                            {(data.campaignTests || []).filter((test) => test.testOfCampaignId === item.id).slice(0, 3).length > 0 && (
                              <div className="mk-campaign-test-runs">
                                <strong>Recent campaign tests</strong>
                                {(data.campaignTests || []).filter((test) => test.testOfCampaignId === item.id).slice(0, 3).map((test) => (
                                  <div key={test.id}>
                                    <span>{test.messages?.[0]?.profile.email || "Test contact"} · {testRunStatus(test.messages?.[0]?.status || test.status)} · {test.scheduledAt ? new Date(test.scheduledAt).toLocaleString() : "Queued"}</span>
                                    <span className="mk-campaign-test-run-actions">
                                      <button disabled={busy} onClick={() => run(async () => {
                                        const response = await marketingFetch(`/api/marketing?view=campaign-report&id=${encodeURIComponent(test.id)}`, { cache: "no-store" });
                                        const report = await response.json();
                                        if (!response.ok) throw new Error(report.error);
                                        setCampaignReport(report);
                                      }, "Campaign test result loaded")}>View test result</button>
                                      {["SCHEDULED", "SENDING"].includes(test.status) && test.messages?.[0]?.status === "PENDING" && (
                                        <button disabled={busy} onClick={() => run(
                                          () => action({ action: "cancel", id: test.id }),
                                          "Pending campaign test cancelled. A message already in flight may finish.",
                                        )}>Cancel test</button>
                                      )}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                  </>}
                </aside>}
              </div>
            </div>
          )}
          {tab === "audiences" && (
            <AudienceWorkspace sendingEnabled={!!data.setup.sendingEnabled} />
          )}
          {isMacro && ["flows", "forms"].includes(tab) && <section className="mk-card"><h2>Campaigns for Macroalgae Farms</h2><p>Flows and signup forms are not active for this brand. Create a campaign or review your Shopify subscribers.</p><Link href={href("/our-klaviyo/campaigns")}>Go to campaigns →</Link></section>}
          {tab === "flows" && !isMacro && (
            <FlowsWorkspace
              resources={data.resources.filter((r) => r.kind === "FLOW")}
              messageCounts={data.messageCounts}
              setup={data.setup}
              unresolved={data.health?.unresolved}
              shopifyHold={data.health?.shopifyHold}
              settings={data.settings || defaultMarketingSettings}
              busy={busy}
              refresh={() => run(load, "Flow status refreshed")}
              testEmail={(to, subject, content) =>
                run(
                  () => action({ action: "test-email", to, subject, content }),
                  "Flow test email sent",
                )
              }
              prepareTest={(key, to) => run(
                () => action({ action: "prepare-flow-test", key, to }),
                `One-contact flow test prepared for ${to}. Follow the Shopify trigger instructions shown above.`,
              )}
              stopTest={(key) => run(
                () => action({ action: "stop-flow-test", key }),
                "Flow test stopped and paused. Pending messages were cancelled.",
              )}
              simulateDelivery={(to, deliveryDate) => run(
                () => action({ action: "simulate-delivery-test", to, deliveryDate }),
                "One delivery notice test scheduled. The calculated send time is shown in the flow test panel.",
              )}
              cancelScheduledTest={(id) => run(
                () => action({ action: "cancel", id }),
                "Pending delivery notice test cancelled.",
              )}
              campaignTests={data.campaignTests || []}
              save={(resource, flow, enabled, brandingSource) =>
                run(
                  async () =>
                    action({
                      action: "save-resource",
                      kind: "FLOW",
                      key: resource.key,
                      name: resource.name,
                      data: flow,
                      enabled,
                      brandingSource,
                    }),
                  "Flow saved; already queued messages keep their reviewed content.",
                )
              }
            />
          )}
          {tab === "templates" && (
            <div className="mk-template-library">
              <p className="mk-muted">
                {isMacro ? "Reusable email layouts for Macroalgae Farms campaigns." : "Flow emails stay linked to their saved flows. Choose one to preview the exact email, or save a separate reusable copy."}
              </p>
              {flowTemplateGroups.map((group) => {
                const groupTemplates = templates.filter(
                  (template) => template.sourceFlow === group.key,
                );
                if (!groupTemplates.length) return null;
                return (
                  <section className="mk-template-group" key={group.key}>
                    <div className="mk-template-group-heading">
                      <div>
                        <p className="mk-eyebrow">FLOW EMAILS</p>
                        <h2>{group.name}</h2>
                        <p>{group.description}</p>
                      </div>
                      <span className="mk-status">
                        {groupTemplates.length} email{groupTemplates.length === 1 ? "" : "s"}
                      </span>
                    </div>
                    <div className="mk-template-grid">
                      {groupTemplates.map((template) => (
                        <article className="mk-template-card" key={template.id}>
                          <div className="mk-template-card-topline">
                            <span>{template.name}</span>
                            <span className="mk-status">From flow</span>
                          </div>
                          <p className="mk-template-label">Subject line</p>
                          <h3>{template.subject}</h3>
                          <button onClick={() => setResource(template)}>
                            Preview and make a copy
                          </button>
                        </article>
                      ))}
                    </div>
                  </section>
                );
              })}
              <section className="mk-template-group">
                <div className="mk-template-group-heading">
                  <div>
                    <p className="mk-eyebrow">STANDALONE TEMPLATES</p>
                    <h2>Reusable templates</h2>
                    <p>Campaign presets and saved layouts for this brand.</p>
                  </div>
                  <span className="mk-status">
                    {reusableTemplates.length} template{reusableTemplates.length === 1 ? "" : "s"}
                  </span>
                </div>
                {reusableTemplates.length ? (
                  <div className="mk-template-grid">
                    {reusableTemplates.map((template) => (
                      <article className="mk-template-card" key={template.id}>
                        <div className="mk-template-card-topline">
                          <span>{template.name}</span>
                          <span className="mk-status">{template.builtIn ? "Preset" : "Reusable"}</span>
                        </div>
                        <p className="mk-template-label">Template layout</p>
                        <h3>{template.subject || `${brand.name} email layout`}</h3>
                        <button onClick={() => setResource(template)}>{template.builtIn ? "Customize preset" : "Review and edit"}</button>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="mk-template-empty">
                    No standalone templates yet. Save a copy from a flow email to start one.
                  </div>
                )}
              </section>
            </div>
          )}
          {tab === "forms" && !isMacro && (
            <article className="mk-panel mk-signup-settings">
              <div>
                <h2>Storefront email signup</h2>
                <p>
                  Control when the storefront popup appears on desktop and mobile.
                  Submitted visitors and recognized profiles are suppressed.
                </p>
                <p>
                  The updated welcome flow uses single opt-in: agreeing to email
                  marketing starts the series without a confirmation email. SMS
                  signup is not part of this sequence. Save and review the welcome
                  flow before replacing the existing Klaviyo popup.
                </p>
                <dl className="mk-signup-facts">
                  <div><dt>Form enabled</dt><dd>{data.setup.formEnabled ? "Yes" : "No"}</dd></div>
                  <div><dt>Discounts</dt><dd>Managed in the welcome flow</dd></div>
                </dl>
              </div>
              <div className="mk-form-setting">
                <label>
                  Time before popup appears (seconds)
                  <input
                    type="number"
                    min="0"
                    max="300"
                    step="1"
                    value={popupDelayValue}
                    onChange={(event) => setPopupDelayDraft(event.target.value)}
                  />
                </label>
                <p>
                  Enter 0 to show it immediately, or up to 300 seconds. The
                  current setting is {savedPopupDelay} seconds.
                </p>
                <label className="mk-check">
                  <input
                    type="checkbox"
                    checked={popupPause}
                    onChange={(event) =>
                      setDismissalDraft(event.target.checked)
                    }
                  />
                  Pause for 7 days after a visitor closes the popup
                </label>
                <p>
                  {popupPause
                    ? "A visitor who closes the popup will not see it again in this browser for seven days."
                    : "Closing the popup hides it only for the current page. It can appear again after the visitor loads another page."}
                </p>
                <button
                  disabled={
                    busy ||
                    !popupDelayValid ||
                    (popupPause === savedPopupPause &&
                      popupDelaySeconds === savedPopupDelay)
                  }
                  onClick={() =>
                    void run(
                      () =>
                        action({
                          action: "save-settings",
                          settings: {
                            popupDismissalDays: popupPause ? 7 : 0,
                            popupDelaySeconds,
                          },
                        }),
                      "Popup display setting saved.",
                    )
                  }
                >
                  {busy ? "Saving…" : "Save popup setting"}
                </button>
              </div>
              <div className="mk-signup-activity">
                <p>
                  Install the storefront script and configure the permitted
                  storefront origin after testing the signup journey. Instructions
                  are in docs/our-klaviyo.md.
                </p>
                <h3>Form activity</h3>
                {data.eventCounts
                  .filter((e) => e.type.startsWith("FORM"))
                  .map((e) => (
                    <p key={e.type}>
                      {e.type}: {e._count}
                    </p>
                  ))}
              </div>
            </article>
          )}
          {tab === "settings" && (
            <SettingsWorkspace data={data} refresh={load} />
          )}
        </>
      )}
    </section>
  );
}
