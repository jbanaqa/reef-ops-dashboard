"use client";
import { defaultMacroCampaignContent } from "@/lib/marketing/brands";
import { useMarketingBrand } from "./MarketingBrand";
import { useEffect, useRef, useState } from "react";
import {
  Content,
  defaultProductGridStyle,
  defaultCampaignContent,
  type CampaignEmailProduct,
  type EmailLayout,
  escapeHtml,
  footerBackgroundColor,
  footerTitle,
  defaultFooterCopyright,
  defaultGeneratedEmailCopy,
  campaignProductFeed,
  campaignProductFeeds,
  campaignProductFeedOrders,
} from "@/lib/marketing/rules";
import EmailPreview from "./EmailPreview";
import RichEmailCopy from "./RichEmailCopy";
import CampaignEmailFields from "./CampaignEmailFields";
import Artwork from "./EmailArtwork";
import MacroNewsletterFields from "./MacroNewsletterFields";
import BlackFridayFields, { BlackFridayProductPicker } from "./BlackFridayFields";
import { applyCoralsReefDesign, reefDesignDefaults } from "@/lib/marketing/corals-reef";
import { MACRO_BLACK_FRIDAY_FEATURED_LIMIT, MACRO_BLACK_FRIDAY_GRID_LIMIT } from "@/lib/marketing/macro-black-friday";
import { holidaySectionLabels, MACRO_HOLIDAY_EXPANDED_COUNT, MACRO_HOLIDAY_HERO, MACRO_HOLIDAY_PICK_COUNT, MACRO_HOLIDAY_TITLE_LIMIT, type MacroHolidaySection } from "@/lib/marketing/macro-holiday";
import { REEFMAS_PICK_COUNT, SNOWGLOBE_PICK_COUNT, lastCallCampaignTemplate, newYearCampaignTemplate, snowglobeCampaignTemplate } from "@/lib/marketing/reefmas";

const emailLayoutNames: Record<EmailLayout, string> = {
  standard: "Standard",
  "b2b-wholesale": "B2B wholesale",
  "cart-recovery": "Cart recovery",
  welcome: "Welcome offer",
  "welcome-social": "Welcome social",
  "campaign-sale": "Campaign sale",
  "macro-newsletter": "Approved Macroalgae Farms newsletter",
  "corals-reef": "Corals Anonymous · Reef cards",
  "black-friday": "Corals Anonymous · Black Friday Sale",
  "macro-black-friday": "Macroalgae Farms · Black Friday Sale",
  "macro-holiday": "Macroalgae Farms · Holiday Sale",
  "macro-new-year": "Macroalgae Farms · New Year Sale 2027",
  reefmas: "Corals Anonymous · Mega Reefmas Sale",
};

export default function EmailDesigner({
  title,
  subject,
  content,
  html,
  previewError,
  busy,
  status,
  onSubject,
  onContent,
  onSave,
  onClose,
  onTest,
  organizationName,
  postalAddress,
  contentFields,
  previewSubject,
  previewCaption,
  recoveryLink,
  flowKey,
  flowStepIndex,
  flowBranch,
  editProducts = false,
  subjectEditable = true,
  backLabel = "Back to flow",
  readOnly = false,
}: {
  backLabel?: string;
  readOnly?: boolean;
  editProducts?: boolean;
  subjectEditable?: boolean;
  recoveryLink?: boolean;
  flowKey?: string;
  flowStepIndex?: number;
  flowBranch?: "yes" | "no";
  contentFields?: React.ReactNode;
  previewSubject?: string;
  previewCaption?: string;
  organizationName: string;
  postalAddress: string;
  title: string;
  subject: string;
  content: Content;
  html: string;
  previewError: string;
  busy: boolean;
  status: string;
  onSubject: (value: string) => void;
  onContent: (key: keyof Content, value: Content[keyof Content]) => void;
  onSave?: () => Promise<boolean>;
  onClose: () => void;
  onTest?: (
    to: string,
    subject: string,
    content: Content,
  ) => void | Promise<unknown>;
}) {
  const { marketingFetch, href, brand } = useMarketingBrand();
  const isMacro = brand.id === "macroalgae-farms";
  const dialog = useRef<HTMLDialogElement>(null);
  const [panel, setPanel] = useState<
    "content" | "layout" | "artwork" | "footer" | "test"
  >("content");
  const visualLayout = content.layout || content.template || "standard";
  const isNewsletter = visualLayout === "macro-newsletter" && !!content.macroNewsletter;
  const isReef = visualLayout === "corals-reef" && !isMacro;
  const blackFriday = visualLayout === "black-friday" && !isMacro ? content.blackFriday : undefined;
  const macroBlackFriday = visualLayout === "macro-black-friday" && isMacro ? content.macroBlackFriday : undefined;
  const macroHoliday = visualLayout === "macro-holiday" && isMacro && content.macroHoliday
    ? { ...content.macroHoliday, sections: content.macroHoliday.sections.map(holidaySectionLabels) }
    : undefined;
  const macroNewYear = visualLayout === "macro-new-year" && isMacro ? content.macroNewYear : undefined;
  const reefmas = visualLayout === "reefmas" && !isMacro ? content.reefmas : undefined;
  const snowglobe = reefmas?.edition === "snowglobe";
  const lastCall = reefmas?.edition === "last-call";
  const newYear = reefmas?.edition === "new-year-2027";
  const reefmasTitle = newYear ? newYearCampaignTemplate.name
    : lastCall ? lastCallCampaignTemplate.name : snowglobe ? snowglobeCampaignTemplate.name : "Reefmas picks";
  const fixedPicks = reefmas ?? macroHoliday ?? macroNewYear;
  const fixedPicksKey = macroNewYear ? "macroNewYear" : macroHoliday ? "macroHoliday" : "reefmas";
  const isSalePreset = !!(blackFriday || macroBlackFriday || fixedPicks);
  const reef = content.reefDesign || (flowKey ? applyCoralsReefDesign(content, flowKey, flowStepIndex, flowBranch).reefDesign : undefined);
  const reefDefaults = reefDesignDefaults(reef?.variant || "cart");
  const cartCopy = content.template === "cart-recovery" || visualLayout === "cart-recovery";
  const socialCopy = visualLayout === "welcome-social" || (isReef && reef?.variant === "social");
  const gridStyle = {
    ...defaultProductGridStyle,
    ...(content.productGridStyle || {}),
  };
  const [mobile, setMobile] = useState(false);
  const desktopWidth = newYear ? 618 : reefmas ? 680 : 640;
  const [mobileWidth, setMobileWidth] = useState(fixedPicks ? 390 : 375);
  const [removedHolidayRow, setRemovedHolidayRow] = useState<CampaignEmailProduct[]>([]);
  const [recipient, setRecipient] = useState("");
  const [work, setWork] = useState<"save" | "test" | null>(null);
  const working = work !== null;
  const [notice, setNotice] = useState("");
  const [socialFeedLoading, setSocialFeedLoading] = useState(false);
  const [socialFeedError, setSocialFeedError] = useState("");
  const socialFeed = content.socialProductFeed || campaignProductFeed({ key: "newnew1", limit: 6 })!;
  useEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement as HTMLElement | null;
    node?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      node?.close();
      previous?.focus();
      document.body.style.overflow = overflow;
    };
  }, []);
  const copy =
    content.bodyHtml !== undefined
      ? content.bodyHtml
      : content.body
          .split("\n")
          .slice(content.template === "b2b-wholesale" && !isReef ? 2 : 0)
          .map((line) => (line ? "<p>" + escapeHtml(line) + "</p>" : ""))
          .join("\n");
  const includesHeading =
    content.template === "b2b-wholesale" &&
    !!content.bodyHtml?.trim() &&
    (/<h1\b/i.test(content.bodyHtml) ||
      /first_name\s*\|\s*default/i.test(content.bodyHtml));
  function changeContent(key: keyof Content, value: Content[keyof Content]) {
    setNotice("");
    onContent(key, value);
  }
  function changeHolidaySection(index: number, patch: Partial<MacroHolidaySection>) {
    if (!macroHoliday) return;
    changeContent("macroHoliday", {
      ...macroHoliday,
      sections: macroHoliday.sections.map((section, position) =>
        position === index ? { ...section, ...patch } : section),
    });
  }
  function changeReef<K extends keyof NonNullable<Content["reefDesign"]>>(key: K, value: NonNullable<Content["reefDesign"]>[K]) {
    changeContent("reefDesign", { ...reefDefaults, ...reef, [key]: value });
  }
  function changeProductGrid(
    key: keyof typeof gridStyle,
    value: (typeof gridStyle)[keyof typeof gridStyle],
  ) {
    changeContent("productGridStyle", { ...gridStyle, [key]: value });
  }
  function changeSocialGrid(key: keyof typeof gridStyle, value: (typeof gridStyle)[keyof typeof gridStyle]) {
    changeContent("productGridStyle", {
      ...defaultProductGridStyle,
      buttonBackground: "#e69a49",
      buttonTextColor: "#ffffff",
      productImageWidth: 168,
      ...(content.productGridStyle || {}),
      [key]: value,
    });
  }
  async function previewSocialProducts() {
    setSocialFeedLoading(true);
    setSocialFeedError("");
    try {
      const response = await marketingFetch("/api/marketing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview-welcome-social-feed", content: { ...content, socialProductFeed: socialFeed } }),
      });
      const raw = await response.text();
      let result: { content?: Content; error?: string };
      try { result = JSON.parse(raw) as typeof result; }
      catch { throw new Error("The product preview did not finish. Please try again."); }
      if (!response.ok || !result.content) throw new Error(result.error || "Could not load products.");
      changeContent("products", result.content.products || []);
    } catch (error) {
      setSocialFeedError(error instanceof Error ? error.message : "Could not load products.");
    } finally {
      setSocialFeedLoading(false);
    }
  }
  async function save() {
    if (!onSave) return;
    setWork("save");
    setNotice("");
    try {
      setNotice(
        (await onSave())
          ? "Email saved"
          : "Save failed. Your draft is still here; check the settings and try again.",
      );
    } catch {
      setNotice("Save failed. Your draft is still here. Please try again.");
    } finally {
      setWork(null);
    }
  }
  return (
    <dialog
      ref={dialog}
      className={`mk-designer ${readOnly ? "is-read-only" : ""} ${fixedPicks ? "mk-fixed-picks-editor" : ""}`}
      aria-label="Email editor"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="mk-designer-header">
        <button
          type="button"
          className="mk-back-button"
          onClick={onClose}
          aria-label={backLabel}
        >
          ← <span>{backLabel}</span>
        </button>
        <div className="mk-designer-title">
          <span>EMAIL EDITOR</span>
          <h2>{title}</h2>
        </div>
        <div className="mk-designer-header-actions">
          <span className="mk-draft-badge">
            {readOnly ? "Read-only email" : working || busy ? "Working…" : "Email draft"}
          </span>
          {!readOnly && (
            <button
              className="mk-primary"
              type="button"
              disabled={busy || working || !!previewError}
              onClick={save}
            >
              {work === "save" ? "Saving…" : "Save email"}
            </button>
          )}
        </div>
      </header>
      <div className="mk-designer-body">
        {!readOnly && <aside className="mk-designer-sidebar">
          <nav className="mk-designer-tabs" aria-label="Email editing sections">
            {(["content", "layout", "artwork", "footer", "test"] as const)
              .filter((tab) => tab !== "test" || !!onTest)
              .filter((tab) => !isSalePreset || tab !== "artwork")
              .filter((tab) => !macroBlackFriday || tab !== "footer")
              .map((tab) => (
                <button
                  key={tab}
                  type="button"
                  aria-pressed={panel === tab}
                  onClick={() => setPanel(tab)}
                >
                   {tab === "content"
                      ? "Content"
                    : tab === "layout"
                      ? macroBlackFriday || fixedPicks ? "Products" : "Layout"
                    : tab === "artwork"
                      ? "Artwork"
                      : tab === "footer"
                        ? "Footer"
                        : "Send test"}
                </button>
              ))}
          </nav>
          <div className="mk-designer-fields">
            {panel === "content" && isNewsletter && <>
              <section className="mk-editor-section">
                <h3>Inbox details</h3>
                <label>{subjectEditable ? "Subject" : "Preview subject"}<input readOnly={!subjectEditable} value={subject} onChange={event => onSubject(event.target.value)} /></label>
                <label>Preview text<input value={content.preview || ""} onChange={event => changeContent("preview", event.target.value)} /></label>
              </section>
              <MacroNewsletterFields content={content} onChange={changeContent} panel="content" />
            </>}
            {panel === "content" && isSalePreset && <section className="mk-editor-section">
              <h3>Inbox details</h3>
              <label>{subjectEditable ? "Subject" : "Preview subject"}<input readOnly={!subjectEditable} value={subject} onChange={event => onSubject(event.target.value)} /></label>
              <label>Preview text<input value={content.preview || ""} onChange={event => changeContent("preview", event.target.value)} /></label>
              {blackFriday && <button type="button" onClick={() => setPanel("layout")}>
                {blackFriday.design === "today" ? "Edit products" : "Edit products and sections"}
              </button>}
              {fixedPicks && <div className="mk-campaign-builder-actions">
                <button type="button" onClick={() => setPanel("layout")}>
                  {newYear || macroNewYear ? "Reorder products" : macroHoliday ? "Edit products and titles" : `Edit ${reefmasTitle}`}
                </button>
              </div>}
              {macroHoliday && <p>Red Fern and the Dec 25 offer are fixed. Check prices and stock before scheduling.</p>}
              {macroNewYear && <p>Check prices and stock before scheduling. The 55% offer applies to items marked 40% off on orders of $1,000 or more.</p>}
              {newYear && <p>The prices and discount ribbons are part of each card. Check prices and stock before scheduling.</p>}
              {(snowglobe || lastCall) && <p>Check prices, stock and the DECKMYTANK offer before scheduling.</p>}
            </section>}
            {panel === "content" && macroBlackFriday && <section className="mk-editor-section">
              <h3>Sale message</h3>
              <label>Subtext under Black Friday Sale
                <textarea rows={4} value={content.body} onChange={event => changeContent("body", event.target.value)} />
              </label>
              <button type="button" onClick={() => setPanel("layout")}>Edit products</button>
            </section>}
            {panel === "content" && !isNewsletter && !isSalePreset &&
              (contentFields || (content.template === "campaign-sale" && visualLayout === "campaign-sale" ? (
                <section className="mk-editor-section">
                  <h3>Inbox details</h3>
                  <p>Edit the sale structure in Layout. These details appear in the inbox.</p>
                  <label>Subject<input value={subject} onChange={(event) => onSubject(event.target.value)} /></label>
                  <label>Preview text<input value={content.preview || ""} onChange={(event) => changeContent("preview", event.target.value)} /></label>
                </section>
              ) : (
                <>
                  <section className="mk-editor-section">
                    <h3>Inbox details</h3>
                    <p>The first thing your customer sees.</p>
                    <label>
                      {subjectEditable ? "Subject" : "Preview subject"}
                      <input
                        readOnly={!subjectEditable}
                        value={subject}
                        onChange={(e) => {
                          setNotice("");
                          onSubject(e.target.value);
                        }}
                      />
                    </label>
                    <label>
                      Preview text
                      <input
                        value={content.preview || ""}
                        placeholder="A short introduction beside the subject"
                        onChange={(e) =>
                          changeContent("preview", e.target.value)
                        }
                      />
                    </label>
                  </section>
                  <section className="mk-editor-section">
                    <h3>Email content</h3>
                    {!includesHeading ? (
                      <label>
                        Heading
                        <input
                          aria-label="Heading"
                          value={content.heading}
                          onChange={(e) =>
                            changeContent("heading", e.target.value)
                          }
                        />
                        <small>
                          Personalize with {`{{ first_name|default:"Aloha" }}`}.
                        </small>
                      </label>
                    ) : (
                      <p>Your heading is included in the message below.</p>
                    )}
                    {!includesHeading &&
                      (content.template === "b2b-wholesale" ||
                        visualLayout === "b2b-wholesale") && (
                      <label>
                        {isReef ? "Intro line (optional)" : "Intro line"}
                        <input
                          aria-label={isReef ? "Intro line (optional)" : "Intro line"}
                          value={
                            content.introText !== undefined
                              ? content.introText
                              : isReef ? "" : content.body.split("\n")[0] ||
                                defaultGeneratedEmailCopy.b2bIntro
                          }
                          onChange={(event) =>
                            changeContent("introText", event.target.value)
                          }
                        />
                        <small>
                          Appears between the heading and Message. Leave blank to
                          show no separate intro line.
                        </small>
                      </label>
                    )}
                    <RichEmailCopy
                      value={copy}
                      onChange={(value) => changeContent("bodyHtml", value)}
                    />
                  </section>
                  {isReef && <details className="mk-editor-section mk-editor-disclosure">
                    <summary><span>Flow design</span><small>Card headings and sign-off</small></summary>
                    <div className="mk-editor-disclosure-body">
                      {([
                        ["eyebrow", "Small introduction", 120],
                        ...(reef?.variant === "gift" ? [["offerTitle", "Offer heading", 120], ["offerScope", "Offer subtitle", 160]] as const : []),
                        ["productsTitle", "Product section heading", 120],
                        ["closing", "Closing line", 120],
                        ["signature", "Team signature", 160],
                      ] as const).map(([key, label, limit]) => <label key={key}>{label}
                        <input maxLength={limit} value={reef?.[key] ?? reefDefaults[key]} onChange={event => changeReef(key, event.target.value)} />
                      </label>)}
                    </div>
                  </details>}
                  {((isReef ? reef?.variant === "gift" || socialCopy || !!content.couponCode : content.template?.startsWith("welcome") ||
                    content.template === "cart-recovery" ||
                    visualLayout === "welcome" ||
                    visualLayout === "welcome-social" ||
                    visualLayout === "cart-recovery" ||
                    content.couponCode)) && (
                    <details className="mk-editor-section mk-editor-disclosure">
                      <summary>
                        <span>Automatic text</span>
                        <small>Coupon, greeting, and social wording</small>
                      </summary>
                      <div className="mk-editor-disclosure-body">
                        {((isReef ? reef?.variant === "gift" || !!content.couponCode : content.template?.startsWith("welcome") ||
                          content.template === "cart-recovery" ||
                          visualLayout === "welcome" ||
                          visualLayout === "cart-recovery" ||
                          content.couponCode)) && (
                          <>
                            <label>
                              Coupon heading
                              <input
                                value={
                                  content.couponLabel ??
                                  (cartCopy
                                    ? defaultGeneratedEmailCopy.cartCouponLabel
                                    : content.offerAboveBody
                                      ? defaultGeneratedEmailCopy.welcomeCouponLabelAbove
                                      : defaultGeneratedEmailCopy.welcomeCouponLabel)
                                }
                                onChange={(event) =>
                                  changeContent("couponLabel", event.target.value)
                                }
                              />
                            </label>
                            <label>
                              Coupon terms
                              <textarea
                                rows={3}
                                value={
                                  content.couponTerms ??
                                  (cartCopy
                                    ? defaultGeneratedEmailCopy.cartCouponTerms
                                    : defaultGeneratedEmailCopy.welcomeCouponTerms)
                                }
                                onChange={(event) =>
                                  changeContent("couponTerms", event.target.value)
                                }
                              />
                            </label>
                            <label>
                              Expiration sentence
                              <input
                                value={
                                  content.couponExpiryText ??
                                  defaultGeneratedEmailCopy.couponExpiry
                                }
                                onChange={(event) =>
                                  changeContent(
                                    "couponExpiryText",
                                    event.target.value,
                                  )
                                }
                              />
                              <small>
                                Use {"{{ coupon_expires }}"} for the customer&apos;s
                                expiration date.
                              </small>
                            </label>
                            <label>
                              Expiration fallback
                              <input
                                value={
                                  content.couponExpiryFallbackText ??
                                  defaultGeneratedEmailCopy.couponExpiryFallback
                                }
                                onChange={(event) =>
                                  changeContent(
                                    "couponExpiryFallbackText",
                                    event.target.value,
                                  )
                                }
                              />
                              <small>
                                Used only in previews when no expiration date has
                                been assigned yet.
                              </small>
                            </label>
                          </>
                        )}
                        {visualLayout === "welcome" && (
                          <>
                            {(content.offerAboveBody || !content.welcomeVariant || content.welcomeVariant === "standard") && (
                              <label>
                                Welcome banner greeting
                                <input
                                  value={
                                    content.welcomeHeroGreeting ??
                                    (content.offerAboveBody
                                      ? defaultGeneratedEmailCopy.welcomeFirstHeroGreeting
                                      : defaultGeneratedEmailCopy.welcomeHeroGreeting)
                                  }
                                  onChange={(event) =>
                                    changeContent("welcomeHeroGreeting", event.target.value)
                                  }
                                />
                              </label>
                            )}
                            <label>
                              Welcome banner message
                              <textarea
                                rows={3}
                                value={
                                  content.welcomeHeroText ??
                                  (content.offerAboveBody
                                    ? defaultGeneratedEmailCopy.welcomeHeroAbove
                                    : defaultGeneratedEmailCopy.welcomeHeroBelow)
                                }
                                onChange={(event) =>
                                  changeContent(
                                    "welcomeHeroText",
                                    event.target.value,
                                  )
                                }
                              />
                            </label>
                          </>
                        )}
                        {socialCopy && (
                          <>
                            <label>
                              Social-card introduction
                              <input
                                value={
                                  content.socialFollowText ??
                                  defaultGeneratedEmailCopy.socialFollow
                                }
                                onChange={(event) =>
                                  changeContent("socialFollowText", event.target.value)
                                }
                              />
                            </label>
                            {(
                              [
                                ["Instagram", "instagramHeading", "instagramHandle", "instagramText"],
                                ["Facebook", "facebookHeading", "facebookHandle", "facebookText"],
                              ] as const
                            ).map(([name, heading, handle, text]) => (
                              <fieldset key={name}>
                                <legend>{name} card</legend>
                                <label>
                                  Heading
                                  <input
                                    value={
                                      content[heading] ??
                                      defaultGeneratedEmailCopy[heading]
                                    }
                                    onChange={(event) =>
                                      changeContent(heading, event.target.value)
                                    }
                                  />
                                </label>
                                <label>
                                  Handle
                                  <input
                                    value={
                                      content[handle] ??
                                      defaultGeneratedEmailCopy[handle]
                                    }
                                    onChange={(event) =>
                                      changeContent(handle, event.target.value)
                                    }
                                  />
                                </label>
                                <label>
                                  Message
                                  <textarea
                                    rows={3}
                                    value={
                                      content[text] ??
                                      defaultGeneratedEmailCopy[text]
                                    }
                                    onChange={(event) =>
                                      changeContent(text, event.target.value)
                                    }
                                  />
                                </label>
                              </fieldset>
                            ))}
                          </>
                        )}
                      </div>
                    </details>
                  )}
                  {content.template !== "b2b-wholesale" &&
                    !content.template?.startsWith("welcome") && (
                      <label>
                        Hero image URL
                        <input
                          type="url"
                          value={content.hero || ""}
                          onChange={(e) =>
                            changeContent("hero", e.target.value || undefined)
                          }
                        />
                      </label>
                    )}
                  <section className="mk-editor-section">
                    <h3>Call to action</h3>
                    <p>The button at the end of your message.</p>
                    <label>
                      Button text
                      <input
                        value={content.button}
                        onChange={(e) =>
                          changeContent("button", e.target.value)
                        }
                      />
                    </label>
                    <label>
                      {recoveryLink
                        ? "Customer checkout link"
                        : "Button destination"}
                      {recoveryLink && (
                        <small>
                          Filled automatically for each customer. This example
                          link is only used in previews and test emails.
                        </small>
                      )}
                      <input
                        readOnly={recoveryLink}
                        type="url"
                        value={content.url}
                        placeholder="https://"
                        onChange={(e) => changeContent("url", e.target.value)}
                      />
                    </label>
                  </section>
                  {editProducts && (
                    <section className="mk-editor-section">
                      {" "}
                      <h3>Product cards</h3>
                      {(content.products || []).map((p, i) => (
                        <fieldset key={i}>
                          <legend>Product {i + 1}</legend>
                          {(["title", "url", "image", "price", "compareAtPrice"] as const).map(
                            (key) => (
                              <label key={key}>
                                {key}
                                <input
                                  value={p[key] || ""}
                                  onChange={(e) =>
                                    changeContent(
                                      "products",
                                      content.products!.map((v, n) =>
                                        n === i
                                          ? { ...v, [key]: e.target.value }
                                          : v,
                                      ),
                                    )
                                  }
                                />
                              </label>
                            ),
                          )}
                          <button
                            onClick={() =>
                              changeContent(
                                "products",
                                content.products!.filter((_, n) => n !== i),
                              )
                            }
                          >
                            Remove product
                          </button>
                        </fieldset>
                      ))}
                      <button
                        onClick={() =>
                          changeContent("products", [
                            ...(content.products || []),
                            {
                              title: "",
                              url: brand.storefrontOrigin,
                              price: "",
                            },
                          ])
                        }
                      >
                        Add product
                      </button>
                    </section>
                  )}
                </>
              )))}
            {panel === "layout" && (
              <>
                {isNewsletter && <section className="mk-editor-section"><h3>Newsletter layout</h3><p>Choose which sections to include. Remaining sections keep their approved layout. Edit their text in Content and pictures in Artwork.</p></section>}
                {!isNewsletter && !isSalePreset && <details className="mk-editor-section mk-editor-disclosure">
                  <summary><span>Email layout</span><small>{emailLayoutNames[visualLayout]}</small></summary>
                  <div className="mk-editor-disclosure-body">
                  <p>
                    Change the appearance without changing this email&apos;s trigger,
                    timing, audience, coupon, or dynamic customer data.
                  </p>
                  <label>
                    Visual preset
                    <select
                      aria-label="Visual preset"
                      value={visualLayout}
                      onChange={(event) => {
                        const layout = event.target.value as EmailLayout;
                        changeContent("layout", layout);
                        if (layout === "corals-reef" && flowKey) {
                          const designed = applyCoralsReefDesign(content, flowKey, flowStepIndex, flowBranch);
                          changeContent("reefDesign", designed.reefDesign);
                        }
                        if (layout === "campaign-sale" && !content.campaignLayout) {
                          const campaignLayout = structuredClone(
                            (isMacro ? defaultMacroCampaignContent : defaultCampaignContent).campaignLayout!,
                          );
                          if (content.template !== "campaign-sale")
                            campaignLayout.sections = [];
                          changeContent("campaignLayout", campaignLayout);
                        }
                      }}
                    >
                      <option value="standard">Standard</option>
                      {!isMacro && (flowKey || isReef) && <option value="corals-reef">Corals Anonymous · Reef cards</option>}
                      {!isMacro && <option value="b2b-wholesale">B2B wholesale</option>}
                      {!isMacro && <option value="cart-recovery">Cart recovery</option>}
                      {!isMacro && <option value="welcome">Welcome offer</option>}
                      {!isMacro && <option value="welcome-social">Welcome social</option>}
                      <option value="campaign-sale">Campaign sale</option>
                      {isMacro && content.macroNewsletter && <option value="macro-newsletter">Approved newsletter</option>}
                    </select>
                  </label>
                  {content.layout && (
                    <button type="button" onClick={() => changeContent("layout", undefined)}>
                      Restore this email&apos;s original layout
                    </button>
                  )}
                  </div>
                </details>}
                {isReef && <details className="mk-editor-section mk-editor-disclosure">
                  <summary><span>Flow design</span><small>Colors and heading size</small></summary>
                  <div className="mk-editor-disclosure-body">
                    <p>{reef?.variant === "gift" ? `${reef.offerPercent || 10}% offer` : reef?.variant === "social" ? "Social email" : reef?.variant === "message" ? "Information email" : "Cart reminder · no offer"}. Offer eligibility stays controlled by the flow.</p>
                    <label>Background color<input aria-label="Flow background color" type="color" value={reef?.backgroundColor ?? reefDefaults.backgroundColor} onChange={event => changeReef("backgroundColor", event.target.value)} /></label>
                    <label>Accent color<input aria-label="Flow accent color" type="color" value={reef?.accentColor ?? reefDefaults.accentColor} onChange={event => changeReef("accentColor", event.target.value)} /></label>
                    <label>Heading size<input aria-label="Flow heading size" type="number" min={24} max={64} value={reef?.headingSize ?? reefDefaults.headingSize} onChange={event => changeReef("headingSize", Number(event.target.value))} /></label>
                  </div>
                </details>}
                {visualLayout === "welcome" && (
                  <details className="mk-editor-section mk-editor-disclosure">
                    <summary><span>Welcome illustration</span><small>Clownfish and coral background</small></summary>
                    <div className="mk-editor-disclosure-body">
                      {!content.offerAboveBody && (
                        <label>
                          Banner style
                          <select
                            value={content.welcomeVariant || "standard"}
                            onChange={(event) => changeContent("welcomeVariant", event.target.value as "standard" | "reminder" | "final-reminder")}
                          >
                            <option value="standard">Standard</option>
                            <option value="reminder">Offer reminder</option>
                            <option value="final-reminder">Final reminder</option>
                          </select>
                        </label>
                      )}
                      <label>
                        <input
                          type="checkbox"
                          checked={content.showWelcomeIllustration !== false}
                          onChange={(event) =>
                            changeContent("showWelcomeIllustration", event.target.checked)
                          }
                        />
                        Show illustrated welcome banner
                      </label>
                      <p>The banner message remains editable in Content → Automatic text. A Hero image in Artwork replaces the illustrated banner.</p>
                    </div>
                  </details>
                )}
                {visualLayout === "welcome-social" && (
                  <details className="mk-editor-section mk-editor-disclosure">
                    <summary><span>Social email layout</span><small>Navigation and product feed</small></summary>
                    <div className="mk-editor-disclosure-body">
                      <p>The cards use the editable wording in Content → Automatic text. The six-product grid uses a live Shopify feed when this email is prepared to send.</p>
                      {(content.socialNavigation || [
                        { label: "🔥 New Corals", url: "https://coralsanonymous.com/collections/new-arrivals" },
                        { label: "🏷️ Deal Busters", url: "https://coralsanonymous.com/collections/deal-busters" },
                        { label: "✚ Earn Points & Save!", url: "https://coralsanonymous.com/pages/rewards" },
                      ]).map((link, index, links) => (
                        <fieldset key={index}>
                          <legend>Navigation link {index + 1}</legend>
                          <label>Text<input value={link.label} onChange={(event) => changeContent("socialNavigation", links.map((item, at) => at === index ? { ...item, label: event.target.value } : item))} /></label>
                          <label>Destination<input type="url" value={link.url} onChange={(event) => changeContent("socialNavigation", links.map((item, at) => at === index ? { ...item, url: event.target.value } : item))} /></label>
                        </fieldset>
                      ))}
                      <label>Product selection
                        <select value={socialFeed.key} onChange={(event) => { changeContent("socialProductFeed", campaignProductFeed({ key: event.target.value, order: socialFeed.order, limit: socialFeed.limit })); changeContent("products", []); }}>
                          {campaignProductFeeds.map((feed) => <option key={feed.key} value={feed.key}>{feed.name}</option>)}
                        </select>
                      </label>
                      <label>Product order
                        <select value={socialFeed.order} onChange={(event) => { changeContent("socialProductFeed", campaignProductFeed({ key: socialFeed.key, order: event.target.value, limit: socialFeed.limit })); changeContent("products", []); }}>
                          {campaignProductFeedOrders.map((order) => <option key={order.value} value={order.value}>{order.label}</option>)}
                        </select>
                      </label>
                      <label>Products shown
                        <input type="number" min="1" max="12" value={socialFeed.limit} onChange={(event) => { changeContent("socialProductFeed", campaignProductFeed({ key: socialFeed.key, order: socialFeed.order, limit: Number(event.target.value) })); changeContent("products", []); }} />
                      </label>
                      <label>Product image width <small>{content.productGridStyle?.productImageWidth || 168}px</small>
                        <input type="range" min="80" max="180" step="4" value={content.productGridStyle?.productImageWidth || 168} onChange={(event) => changeSocialGrid("productImageWidth", Number(event.target.value))} />
                      </label>
                      <label>Product button text
                        <input value={content.productGridStyle?.buttonLabel || "Shop now"} onChange={(event) => changeSocialGrid("buttonLabel", event.target.value)} />
                      </label>
                      <label>Product button color
                        <input type="color" value={content.productGridStyle?.buttonBackground || "#e69a49"} onChange={(event) => changeSocialGrid("buttonBackground", event.target.value)} />
                      </label>
                      <button type="button" disabled={socialFeedLoading} onClick={previewSocialProducts}>{socialFeedLoading ? "Loading products…" : "Refresh product preview"}</button>
                      {socialFeedError && <p role="alert">{socialFeedError}</p>}
                    </div>
                  </details>
                )}
                {visualLayout === "cart-recovery" && (
                  <details className="mk-editor-section mk-editor-disclosure" open>
                    <summary>
                      <span>Cart hero</span>
                      <small>Ocean artwork, lettering, and button band</small>
                    </summary>
                    <div className="mk-editor-disclosure-body">
                      <p>
                        The ocean texture is the default. Upload Hero artwork in
                        the Artwork tab to replace it while keeping the message editable.
                      </p>
                      <label>
                        <input
                          type="checkbox"
                          checked={content.showCartOceanTexture !== false}
                          onChange={(event) =>
                            changeContent("showCartOceanTexture", event.target.checked)
                          }
                        />
                        Show default ocean texture when no Hero image is uploaded
                      </label>
                      <label>
                        Lettering size <small>{content.cartHeroTextSize ?? 32}px</small>
                        <input
                          aria-label="Cart hero lettering size"
                          type="range"
                          min="22"
                          max="42"
                          value={content.cartHeroTextSize ?? 32}
                          onChange={(event) =>
                            changeContent("cartHeroTextSize", Number(event.target.value))
                          }
                        />
                      </label>
                      <label>
                        Button band color
                        <input
                          aria-label="Cart button band color"
                          type="color"
                          value={content.cartHeroBandColor ?? "#95dce5"}
                          onChange={(event) =>
                            changeContent("cartHeroBandColor", event.target.value)
                          }
                        />
                      </label>
                      <label>
                        Button width <small>{content.cartHeroButtonWidth ?? 234}px</small>
                        <input
                          aria-label="Cart hero button width"
                          type="range"
                          min="140"
                          max="360"
                          step="2"
                          value={content.cartHeroButtonWidth ?? 234}
                          onChange={(event) =>
                            changeContent("cartHeroButtonWidth", Number(event.target.value))
                          }
                        />
                      </label>
                    </div>
                  </details>
                )}
                {visualLayout === "cart-recovery" && (
                  <details className="mk-editor-section mk-editor-disclosure" open>
                    <summary>
                      <span>Product grid</span>
                      <small>Campaign-style cards</small>
                    </summary>
                    <div className="mk-editor-disclosure-body">
                      <p>
                        Live abandoned-cart recommendations appear two per row
                        on desktop and one per row on mobile.
                      </p>
                      <label>
                        Product image width <small>{gridStyle.productImageWidth}px</small>
                        <input
                          aria-label="Product image width"
                          type="range"
                          min="60"
                          max="280"
                          step="5"
                          value={gridStyle.productImageWidth}
                          onChange={(event) =>
                            changeProductGrid("productImageWidth", Number(event.target.value))
                          }
                        />
                      </label>
                      <label>
                        Product alignment
                        <select
                          value={gridStyle.productAlignment}
                          onChange={(event) =>
                            changeProductGrid(
                              "productAlignment",
                              event.target.value as "left" | "center" | "right",
                            )
                          }
                        >
                          <option value="left">Left</option>
                          <option value="center">Center</option>
                          <option value="right">Right</option>
                        </select>
                      </label>
                      <label>
                        Space between products <small>{gridStyle.productGap}px</small>
                        <input
                          aria-label="Space between products"
                          type="range"
                          min="0"
                          max="60"
                          step="2"
                          value={gridStyle.productGap}
                          onChange={(event) =>
                            changeProductGrid("productGap", Number(event.target.value))
                          }
                        />
                      </label>
                      <label>
                        Product title size <small>{gridStyle.titleSize}px</small>
                        <input
                          aria-label="Product title size"
                          type="range"
                          min="11"
                          max="32"
                          value={gridStyle.titleSize}
                          onChange={(event) =>
                            changeProductGrid("titleSize", Number(event.target.value))
                          }
                        />
                      </label>
                      <label>
                        Price size <small>{gridStyle.priceSize}px</small>
                        <input
                          aria-label="Price size"
                          type="range"
                          min="11"
                          max="34"
                          value={gridStyle.priceSize}
                          onChange={(event) =>
                            changeProductGrid("priceSize", Number(event.target.value))
                          }
                        />
                      </label>
                      <label>
                        Price color
                        <input
                          aria-label="Product price color"
                          type="color"
                          value={gridStyle.salePriceColor}
                          onChange={(event) =>
                            changeProductGrid("salePriceColor", event.target.value)
                          }
                        />
                      </label>
                      <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <input
                          style={{ width: "auto", margin: 0 }}
                          type="checkbox"
                          checked={gridStyle.showButton}
                          onChange={(event) =>
                            changeProductGrid("showButton", event.target.checked)
                          }
                        />{" "}
                        Show a button on each product
                      </label>
                      {gridStyle.showButton && (
                        <>
                          <label>
                            Product button text
                            <input
                              maxLength={80}
                              value={gridStyle.buttonLabel}
                              onChange={(event) =>
                                changeProductGrid("buttonLabel", event.target.value)
                              }
                            />
                          </label>
                          <label>
                            Button color
                            <input
                              aria-label="Product button color"
                              type="color"
                              value={gridStyle.buttonBackground}
                              onChange={(event) =>
                                changeProductGrid("buttonBackground", event.target.value)
                              }
                            />
                          </label>
                          <label>
                            Button text color
                            <input
                              aria-label="Product button text color"
                              type="color"
                              value={gridStyle.buttonTextColor}
                              onChange={(event) =>
                                changeProductGrid("buttonTextColor", event.target.value)
                              }
                            />
                          </label>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          changeContent("productGridStyle", { ...defaultProductGridStyle })
                        }
                      >
                        Restore product grid defaults
                      </button>
                    </div>
                  </details>
                )}
                {isNewsletter && <MacroNewsletterFields content={content} onChange={changeContent} panel="products" />}
                {blackFriday && <BlackFridayFields design={blackFriday} onChange={design => changeContent("blackFriday", design)} />}
                {reefmas && <section className="mk-editor-section" aria-label={reefmasTitle}>
                  <h3>{reefmasTitle}</h3>
                  <p>{newYear
                    ? "Use the arrows to reorder the six cards. Each photo, title, price and discount ribbon stays together with its product link."
                    : lastCall
                    ? "The first product is featured. Use the arrows to reorder, or Replace to select a Shopify variant. Prices and stock reflect the last selection."
                    : snowglobe
                    ? "Replace a product or size, or use the arrows to reorder. Discount tags use the selected Shopify prices."
                    : "Replace a pick with a Shopify product or use the arrows to reorder the grid."}</p>
                  <BlackFridayProductPicker
                    products={reefmas.products}
                    limit={snowglobe ? SNOWGLOBE_PICK_COUNT : REEFMAS_PICK_COUNT}
                    onChange={products => changeContent("reefmas", { ...reefmas, products })}
                    fixedGrid={reefmas.edition ?? "reefmas"}
                  />
                </section>}
                {macroNewYear && <section className="mk-editor-section" aria-label="Farm favorites on sale">
                  <h3>Farm favorites on sale</h3>
                  <p>Use the arrows to reorder the three cards. Each photo, description, price and discount stays with its product link.</p>
                  <BlackFridayProductPicker
                    fixedGrid="new-year-2027"
                    products={macroNewYear.products}
                    limit={3}
                    onChange={products => changeContent("macroNewYear", { ...macroNewYear, products })}
                  />
                </section>}
                {macroHoliday?.sections.map((section, index) => (
                  <section key={index} className="mk-editor-section mk-holiday-section" aria-label={`Section ${index + 1}`}>
                    <label>Section {index + 1} title
                      <input required maxLength={MACRO_HOLIDAY_TITLE_LIMIT} value={section.title}
                        onChange={event => changeHolidaySection(index, { title: event.target.value })} />
                    </label>
                    <BlackFridayProductPicker
                      fixedGrid="macro-holiday"
                      products={section.products}
                      limit={index === 0 ? MACRO_HOLIDAY_EXPANDED_COUNT : MACRO_HOLIDAY_PICK_COUNT}
                      optionalRow={index === 0 ? { removed: removedHolidayRow, remember: setRemovedHolidayRow } : undefined}
                      reservedProducts={[
                        MACRO_HOLIDAY_HERO,
                        ...macroHoliday.sections.flatMap((other, position) => position === index ? [] : other.products),
                      ]}
                      onChange={products => changeHolidaySection(index, { products })}
                    />
                  </section>
                ))}
                {macroBlackFriday && <>
                  <details className="mk-editor-section mk-editor-disclosure" open>
                    <summary><span>Featured products</span><small>{macroBlackFriday.featuredProducts.length} / {MACRO_BLACK_FRIDAY_FEATURED_LIMIT} products</small></summary>
                    <div className="mk-editor-disclosure-body">
                      <BlackFridayProductPicker
                        products={macroBlackFriday.featuredProducts}
                        limit={MACRO_BLACK_FRIDAY_FEATURED_LIMIT}
                        onChange={featuredProducts => changeContent("macroBlackFriday", { ...macroBlackFriday, featuredProducts })}
                        editVariantLabel
                      />
                    </div>
                  </details>
                  <details className="mk-editor-section mk-editor-disclosure">
                    <summary><span>Product grid</span><small>{macroBlackFriday.gridProducts.length} / {MACRO_BLACK_FRIDAY_GRID_LIMIT} products</small></summary>
                    <div className="mk-editor-disclosure-body">
                      <BlackFridayProductPicker
                        products={macroBlackFriday.gridProducts}
                        limit={MACRO_BLACK_FRIDAY_GRID_LIMIT}
                        onChange={gridProducts => changeContent("macroBlackFriday", { ...macroBlackFriday, gridProducts })}
                        editVariantLabel
                      />
                    </div>
                  </details>
                </>}
                {visualLayout === "campaign-sale" && content.campaignLayout && (
                  <CampaignEmailFields
                    content={content}
                    subject={subject}
                    onSubject={onSubject}
                    onChange={changeContent}
                    showInbox={false}
                  />
                )}
              </>
            )}
            {panel === "artwork" && isNewsletter && <MacroNewsletterFields content={content} onChange={changeContent} panel="artwork" />}
            {panel === "artwork" && !isNewsletter && !isSalePreset && (
              <>
                <div className="mk-editor-section">
                  <h3>Brand artwork</h3>
                  <p>
                    Upload once, then adjust the size. Images scale to fit on
                    mobile.
                  </p>
                </div>
                <Artwork
                  label="Hero"
                  value={content.hero}
                  scale={1}
                  onChange={(value) => changeContent("hero", value)}
                />
                {visualLayout === "welcome" && content.welcomeVariant === "reminder" && (
                  <Artwork
                    label="Optional reminder image"
                    value={content.welcomeFeatureImage}
                    scale={1}
                    onChange={(value) => changeContent("welcomeFeatureImage", value)}
                  />
                )}
                {isReef ? <>
                  <Artwork label="Flow logo" value={reef?.logo ?? reefDefaults.logo} scale={reef?.logoScale ?? reefDefaults.logoScale ?? 1}
                    onChange={value => changeReef("logo", value ?? "")} onScale={value => changeReef("logoScale", value)} />
                  <button type="button" onClick={() => changeReef("logo", undefined)}>Use default flow logo</button>
                </> : <Artwork
                  label="Logo"
                  value={content.logo}
                  scale={
                    content.logoScale ??
                    (content.logoWidth ? content.logoWidth / 260 : 1)
                  }
                  onChange={(value) => changeContent("logo", value)}
                  onScale={(value) => changeContent("logoScale", value)}
                />}
                {!isReef && <Artwork
                  label="Footer"
                  value={content.footerImage}
                  scale={
                    content.footerScale ??
                    (content.footerWidth ? content.footerWidth / 560 : 1)
                  }
                  onChange={(value) => changeContent("footerImage", value)}
                  onScale={(value) => changeContent("footerScale", value)}
                />}
              </>
            )}
            {panel === "footer" && isNewsletter && <MacroNewsletterFields content={content} onChange={changeContent} panel="footer" />}
            {panel === "footer" && (blackFriday || fixedPicks) && <section className="mk-editor-section">
              <h3>Footer details</h3>
              <p>{macroNewYear
                ? "The footer includes Contact us, Shipping & policies and Unsubscribe. Include a valid business mailing address before sending a commercial email."
                : snowglobe
                ? "The footer includes both collection links, Corals Anonymous and Unsubscribe. Include a valid business mailing address before sending a commercial email."
                : "The footer includes the store name and unsubscribe link. The mailing address follows your marketing settings."}</p>
              {fixedPicks && <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input type="checkbox" style={{ width: "auto", margin: 0 }}
                  checked={fixedPicks.showPostalAddress ?? !(snowglobe || macroNewYear)}
                  onChange={event => changeContent(fixedPicksKey, {
                    ...fixedPicks, showPostalAddress: event.target.checked,
                  })}
                />
                Show business address in this email
              </label>}
              <label>Business mailing address<textarea readOnly rows={3} value={postalAddress} /></label>
              <p><a href={href("/our-klaviyo/settings")} target="_blank" rel="noreferrer">Open marketing settings</a></p>
            </section>}
            {panel === "footer" && !isNewsletter && !isSalePreset && (
              <section className="mk-editor-section">
                <h3>Footer content</h3>
                {isReef ? <p>Closing and signature: Content → Flow design. Footer details use this brand&apos;s shared settings.</p> : <p>
                  Add a closing message, contact details, or a note for your
                  customers.
                </p>}
                {!isReef && <>
                <label>
                  Footer background color
                  <input
                    aria-label="Footer background color"
                    type="color"
                    value={footerBackgroundColor(content)}
                    onChange={(event) =>
                      changeContent(
                        "footerBackgroundColor",
                        event.target.value,
                      )
                    }
                  />
                </label>
                <label>
                  Footer text color
                  <input
                    aria-label="Footer text color"
                    type="color"
                    value={content.footerTextColor || "#ffffff"}
                    onChange={(event) =>
                      changeContent("footerTextColor", event.target.value)
                    }
                  />
                </label>
                <button
                  type="button"
                  disabled={content.footerBackgroundColor === undefined}
                  onClick={() =>
                    changeContent("footerBackgroundColor", undefined)
                  }
                >
                  Use this layout&apos;s default footer color
                </button>
                <label>
                  Footer heading
                  <input
                    maxLength={200}
                    value={footerTitle(content)}
                    onChange={(e) =>
                      changeContent("footerTitle", e.target.value)
                    }
                  />
                </label>
                </>}
                <label>
                  Footer message
                  <textarea
                    aria-label="Footer message"
                    rows={5}
                    maxLength={2000}
                    value={content.footerText ?? ""}
                    onChange={(e) =>
                      changeContent("footerText", e.target.value)
                    }
                  />
                </label>
                <label
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <input
                    style={{ width: "auto", margin: 0 }}
                    type="checkbox"
                    checked={content.showFooterCopyright !== false}
                    onChange={(e) =>
                      changeContent("showFooterCopyright", e.target.checked)
                    }
                  />{" "}
                  Show copyright line
                </label>
                <label>
                  Copyright line
                  <input
                    aria-label="Copyright line"
                    maxLength={300}
                    disabled={content.showFooterCopyright === false}
                    value={
                      content.footerCopyrightText ?? defaultFooterCopyright
                    }
                    onChange={(e) =>
                      changeContent("footerCopyrightText", e.target.value)
                    }
                  />
                  <small>
                    Use {"{{ year }}"} for the current year and{" "}
                    {"{{ organization }}"} for the sender name from Settings.
                  </small>
                </label>
                <label
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <input
                    style={{ width: "auto", margin: 0 }}
                    type="checkbox"
                    checked={content.showFooterSocial !== false}
                    onChange={(event) =>
                      changeContent("showFooterSocial", event.target.checked)
                    }
                  />{" "}
                  Show social media in footer
                </label>
                {content.showFooterSocial !== false && !isReef && (
                  <>
                    <label>
                      Social heading
                      <input
                        aria-label="Social heading"
                        maxLength={100}
                        value={
                          content.footerSocialHeading ??
                          (visualLayout === "campaign-sale"
                            ? ""
                            : defaultGeneratedEmailCopy.footerSocialHeading)
                        }
                        onChange={(event) =>
                          changeContent(
                            "footerSocialHeading",
                            event.target.value,
                          )
                        }
                      />
                      <small>
                        Appears above footer social icons. Leave blank to hide
                        it.
                      </small>
                    </label>
                  </>
                )}
                <label>
                  Unsubscribe introduction
                  <textarea
                    aria-label="Unsubscribe introduction"
                    rows={3}
                    maxLength={300}
                    value={
                      content.footerUnsubscribeText ??
                      defaultGeneratedEmailCopy.unsubscribeIntro
                    }
                    onChange={(e) =>
                      changeContent("footerUnsubscribeText", e.target.value)
                    }
                  />
                </label>
                <label>
                  Unsubscribe link text
                  <input
                    maxLength={100}
                    value={
                      content.footerUnsubscribeLinkText ??
                      defaultGeneratedEmailCopy.unsubscribeLink
                    }
                    onChange={(event) =>
                      changeContent(
                        "footerUnsubscribeLinkText",
                        event.target.value,
                      )
                    }
                  />
                </label>
                {content.showFooterSocial !== false && (
                  <>
                    <label>
                      Instagram link
                      <input
                        type="url"
                        placeholder="https://instagram.com/your-account"
                        value={
                          content.instagramUrl ??
                          (socialCopy
                            ? defaultGeneratedEmailCopy.instagramUrl
                            : "")
                        }
                        onChange={(e) =>
                          changeContent(
                            "instagramUrl",
                            e.target.value || undefined,
                          )
                        }
                      />
                    </label>
                    {!isReef && <Artwork
                      label="Instagram icon"
                      value={content.instagramIcon}
                      scale={1}
                      maxFileBytes={500_000}
                      onChange={(value) =>
                        changeContent("instagramIcon", value)
                      }
                    />}
                    <label>
                      Facebook link
                      <input
                        type="url"
                        placeholder="https://facebook.com/your-page"
                        value={
                          content.facebookUrl ??
                          (socialCopy
                            ? defaultGeneratedEmailCopy.facebookUrl
                            : "")
                        }
                        onChange={(e) =>
                          changeContent(
                            "facebookUrl",
                            e.target.value || undefined,
                          )
                        }
                      />
                    </label>
                    {!isReef && <Artwork
                      label="Facebook icon"
                      value={content.facebookIcon}
                      scale={1}
                      maxFileBytes={500_000}
                      onChange={(value) =>
                        changeContent("facebookIcon", value)
                      }
                    />}
                    <small>
                      Square icons work best. Custom icons appear at 32 pixels
                      in the email footer; the built-in symbols remain when no
                      icon is uploaded.
                    </small>
                  </>
                )}
                <small>
                  The logo, footer artwork, social links, and social icons saved
                  here are shared by every flow, campaign, template, and future
                  email. The Unsubscribe link stays in every email.
                </small>
                <h3 style={{ marginTop: 24 }}>Sender details</h3>
                <label
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <input
                    style={{ width: "auto", margin: 0 }}
                    type="checkbox"
                    checked={content.showPostalAddress === true}
                    onChange={(e) =>
                      changeContent("showPostalAddress", e.target.checked)
                    }
                  />{" "}
                  Show business address in every email footer
                </label>
                {!content.showPostalAddress && (
                  <small>
                    Turn this on before sending customer marketing emails. A
                    valid postal address is required.
                  </small>
                )}
                <p>
                  {organizationName}
                  <br />
                  {postalAddress ||
                    "Add your mailing address in Settings before sending."}
                </p>
                <a
                  href={href("/our-klaviyo/settings")}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Edit sender details in Settings ↗
                </a>
              </section>
            )}
            {panel === "test" && (
              <section className="mk-editor-section">
                <h3>Check your inbox</h3>
                <p>
                  Send the current draft to an internal email address to check
                  it in your email app.
                </p>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!onTest) return;
                    setWork("test");
                    setNotice("");
                    try {
                      const result = await onTest(recipient, subject, content);
                      setNotice(
                        result
                          ? "Test email sent. Check your inbox."
                          : "Test could not be sent. Check the address and sender settings.",
                      );
                    } catch {
                      setNotice(
                        "Test could not be sent. Check the address and sender settings.",
                      );
                    } finally {
                      setWork(null);
                    }
                  }}
                >
                  <label>
                    Test recipient
                    <input
                      type="email"
                      required
                      value={recipient}
                      placeholder="you@company.com"
                      onChange={(e) => setRecipient(e.target.value)}
                    />
                  </label>
                  <button
                    type="submit"
                    className="mk-primary"
                    disabled={
                      !onTest || !recipient || busy || working || !!previewError
                    }
                  >
                    {work === "test" ? "Sending…" : "Send test email"}
                  </button>
                </form>
                <small>
                  The test email goes to the address entered above. Sending a
                  test does not enable the flow. Preview sends do not test the
                  Shopify trigger or unsubscribe; those need a workflow email.
                </small>
              </section>
            )}
          </div>
          <footer className="mk-designer-draft">
            <span className="mk-draft-dot" />{" "}
            <span>{status.replaceAll("Save flow", "Save email")}</span>
          </footer>
        </aside>}
        <section className="mk-designer-canvas" aria-label="Live email preview">
          <div className="mk-preview-toolbar">
            <div
              className="mk-device-switch"
              role="group"
              aria-label="Preview device"
            >
              <button
                type="button"
                aria-pressed={!mobile}
                onClick={() => setMobile(false)}
              >
                Desktop
              </button>
              <button
                type="button"
                aria-pressed={mobile}
                onClick={() => setMobile(true)}
              >
                Mobile
              </button>
            </div>
            {mobile ? (
              <label className="mk-device-size">
                Width
                <select
                  aria-label="Mobile preview width"
                  value={mobileWidth}
                  onChange={(e) => setMobileWidth(Number(e.target.value))}
                >
                  <option value={320}>320 px · small</option>
                  <option value={375}>375 px · standard</option>
                  {fixedPicks && <option value={390}>390 px · {newYear || macroNewYear ? "New Year" : reefmas ? "Reefmas" : "Holiday Sale"}</option>}
                  <option value={414}>414 px · large</option>
                </select>
              </label>
            ) : (
              <span>Desktop · up to {desktopWidth} px</span>
            )}
          </div>
          {notice && (
            <p className="mk-designer-notice" role="status">
              {notice}
            </p>
          )}
          {previewError && (
            <p className="mk-editor-error mk-designer-notice" role="alert">
              {previewError}
            </p>
          )}
          <div className="mk-preview-scroll">
            <div
              className="mk-preview-envelope"
              style={{ width: mobile ? mobileWidth : desktopWidth }}
            >
              <div className="mk-preview-inbox">
                <span>Subject</span>
                <strong>
                  {previewSubject ?? (subject || "No subject yet")}
                </strong>
                {content.preview && <p>{content.preview}</p>}
              </div>
              {html ? (
                <EmailPreview
                  html={html}
                  mobile={mobile}
                  mobileWidth={mobileWidth}
                  desktopWidth={desktopWidth}
                />
              ) : (
                <div className="mk-preview-empty">
                  Fix the highlighted field to restore your preview.
                </div>
              )}
            </div>
            <p className="mk-preview-caption">
              {previewCaption ||
                "Responsive preview · Send a test to check your email app."}
            </p>
          </div>
        </section>
      </div>
    </dialog>
  );
}
