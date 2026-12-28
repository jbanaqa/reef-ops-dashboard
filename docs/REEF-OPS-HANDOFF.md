# Reef Ops / Our Klaviyo — account-switch handoff

### Macroalgae Farms New Year Sale 2027 — December 28, 2026

The Macroalgae Farms campaign and reusable template pickers include **New Year Sale 2027** (`macro-new-year-2027`, layout `macro-new-year`). The approved Grow something new draft uses the original Red Ribbon, Long Reef Grass and Pom Pom catalog photos in that order. The Products arrows move each complete linked card between left and right positions. The three variants, descriptions, prices and savings are part of the artwork. Recheck stock, prices and the qualifying subtotal before scheduling. The 55% maximum applies to 40%-off items on qualifying $1,000+ orders. The preset starts with the compact footer. Enable **Footer → Show business address in this email** before a commercial send. This control is local to the draft.

The reference HTML and screenshots are in the chat workspace under `outputs/Macroalgae-Farms-New-Year/Current`. Keep the immutable `maf-ny27-v1-*` exports in `public/macro-holiday` and the anonymous artwork route for existing emails. Use new filenames and matching metadata for a future offer. Each collection, product, support link and recipient unsubscribe has its own destination and text alternative. The fallback when picture sources are stripped is the complete mobile artwork.

Run `npm run marketing:test`, `node scripts/macro-new-year.browser.test.cjs` and `npm run build:check`. Deploy both the dashboard and worker at the same revision. The preset itself does not choose recipients, schedule mail or change sending settings.

### 2027 New Year Grand Sale — December 27, 2026

The Corals Anonymous campaign and reusable template pickers include **2027 New Year Grand Sale** (`corals-new-year-grand-sale-2027`). The fixed layout uses edition `new-year-2027`. The sale headline is up to 80% off. The six featured picks at $30 or less retain their own 40–70% discounts. The six collection links, variant links, recipient-specific unsubscribe link and business address are unchanged. Both screen sizes use the static `ny27-v2-*-hero.jpg` banner. The shared renderer also uses the corrected offer for previously scheduled New Year campaigns. Confirm promotion timing and the live Sale collection before sending.

The six cards can be reordered. Each static JPEG contains the product name, prices, photo, and red discount ribbon so they travel together in email clients. The desktop source and mobile fallback use the same variant. The slot-specific files preserve the background and gutters. Preserve `ny27-v1-*` for old emails. Any new prices or picks require updated, versioned artwork and matching metadata. Recheck the six prices, stock and sale terms before sending. Subject, preview text and footer controls remain editable.

Verify with `npm run marketing:test`, `node scripts/new-year.browser.test.cjs` and `npm run build:check`. Deploy both services at the same revision. Installing the preset does not create a recipient list, enqueue mail, or change any existing draft or automation.

### Last Call for Reefmas — December 22, 2026

Corals Anonymous campaign and template pickers include Last Call for Reefmas (`corals-reefmas-last-call`, edition `last-call`). Replace and reorder the six variants from Products. The first slot is featured. All six cards use the selected Shopify photos, including the static Gold Torch thumbnail. Reordering a card keeps its photo. Preserve the original asset URLs for older previews.

The grid uses a single-line heading image with matching alt text and plain text. “Reefmas picks under $50” switches to “More Reefmas finds” if any of the five grid items lacks a positive sale price below $50. Both images use the same Barlow Black Italic typography. Prices and available quantities reflect the last selection. Recheck them, the DECKMYTANK terms and the rewards deadline before scheduling. The footer uses the configured business address by default and the recipient unsubscribe URL.

Use the original palette in both light and dark mode. Keep the two lowercase `light only` meta tags, CSS light-only declaration and matching color rules for Outlook and Apple Mail. The v2 hero includes the sale button in the artwork. Link the entire image to the sale and place the deadline directly below. Keep the DECKMYTANK ticket selectable with table borders and a perforated seam. Test with email styles removed.

The featured image stays a plain Shopify photo. The other five cards use the public `/api/marketing/last-call-photo` route, which adds a percentage badge to the JPEG based on that variant’s saved prices. The DECKMYTANK code does not affect that calculation. If photo processing fails the original Shopify image is the fallback. Preserve the previous hero and GIF URLs.

Verify with `npm run marketing:test`, `node scripts/last-call.browser.test.cjs` and `npm run build:check`. Deploy the dashboard and scheduled worker from the same revision. Installing the preset does not schedule a campaign or change sending settings.

### Corals Anonymous Reefmas Best Sellers — December 17, 2026

The Corals-only built-in campaign and reusable template pickers include **Reefmas Best Sellers** (`corals-reefmas-best-sellers`). It shares the `reefmas` layout with the original six-pick template. Only `reefmas.edition === "snowglobe"` uses the new three-product design. Products → Replace selects a Shopify variant and captures its photo, URL and prices. Reorder with the arrows. Check inventory, prices and offer dates before scheduling.

The approved snow globe artwork lives under `public/reefmas/snow-*`. Preserve the asset URLs and `/api/marketing/snowglobe-photo` for sent messages. The photo endpoint assembles the ornament with the selected variant’s price-based gold tag. DECKMYTANK applies to the collection links only. Both HTML and plain text include a recipient unsubscribe link. This design starts with a compact footer. Use Footer → Show business address in this email before a commercial send.

Verify with `npm run marketing:test`, `node scripts/snowglobe.browser.test.cjs` and `npm run build:check`. Deploy the dashboard and scheduled worker together. No migration, campaign creation, reward changes or sending switch is needed.

### Reefmas cart reward thresholds — December 16, 2026

Apply the additive `20261216214500_reefmas_cart_tiers` migration before the updated scheduled worker runs. On the first claimed scan it saves `ReefmasSync.cartTiersFrom` once. Order creation time determines pricing on every scan and both pre-issuance checks. Do not reset this timestamp, `startsAt` or `liveFrom`. Earlier orders retain the after-discount rule. No historical upgrades or resends.

The Corals drawer sums `final_line_price` on eligible products. For new orders use Shopify's [discountedTotalSet(withCodeDiscounts: false)](https://shopify.dev/docs/api/admin-graphql/2026-07/objects/LineItem) to reconstruct that cart from the items purchased. Keep item markdowns, exclude checkout codes and order-wide discounts, and do not count box fees, protection, gift card purchases, shipping or tax. This is not a record of whether the drawer was opened. A $500 cart discounted at checkout to $450 earns $50; $1,000 discounted to $900 earns one $100 card. Verify the actual discounted payment separately. Ignore fully removed lines; hold partial quantity edits for review because Shopify's pre-code total includes removed units. Existing payment delay, refund, risk, duplicate and notification safeguards still apply.

### Corals Anonymous Reefmas reward notifications — December 15, 2026

Keep both activation switches off until launch is approved. No backfill. The two versioned hero images and the small copy icon are public static design assets. They contain no name, code, or customer link. The worker checks the purchase thresholds, waits five minutes after full payment, claims the order once and verifies the issued card.

The December 15 owner test showed two Shopify email events for one card after creation plus one explicit send. On this store, issue the customer-assigned card once and let Shopify handle its email. Never request a second notification or automatically replay older pending emails. Review uncertain cases against the Shopify gift card timeline. The report's Shopify label identifies who handles delivery and does not confirm inbox receipt.

Shopify delivers the **New gift card** notification to the assigned customer. In `shopify/reefmas-gift-card.liquid`, replace the single `<!-- ORIGINAL_SHOPIFY_NOTIFICATION -->` marker with the complete pre-existing Shopify body before installing. Never paste the marker version into Shopify by itself or nest the wrapper twice. Leave the native subject, receipt and purchased-card messages alone. The two suffixes `reefmas-2026` and `reefmas-2026-shop` identify these cards. Each uses a byte-identical copy of the existing shop theme's `templates/gift_card.liquid` under `templates/gift_card.<suffix>.liquid` for the private copy and balance page. Carry both files forward when switching themes. Verify theme publication, the notification branch, assets and actual delivery with test-store cards before release.

Both tiers are transactional. The optional New Arrivals link requires matching Shopify consent, an eligible unsuppressed Corals master subscriber and the shopping suffix. The worker rechecks the order, recipient and shopping eligibility before it creates the card. If either consent check fails, it uses the reward-only template. Liquid checks the customer's opt-in at render time. The code stays selectable and the adjacent icon opens the same Shopify gift card URL as the balance link. Never log the URL or render real codes in Reef Ops. Missing names fall back to “You earned it!”

Tests use synthetic data. Run `npm run marketing:test` for worker and notification tests, `node scripts/reefmas-notification.browser.test.cjs` for responsive light and dark checks, and `npm run build:check`. To export offline previews with inactive gift card links, set `REEFMAS_PREVIEW_DIR` to a pre-existing directory for the browser test only. Browser dark-mode emulation cannot reproduce every mail app's automatic color conversion.

### Corals Anonymous Reefmas automation preparation — December 15, 2026

Keep issuance and customer notifications disabled. Production currently tracks orders in simulation. This change prepares the worker and ledger locally. The reward email design and launch decision are still pending. Never send a real customer message or issue a funded card as a test without separate authorization.

- The tracking cutoff in `ReefmasSync.startsAt` is independent of `liveFrom`. The first healthy, fully enabled worker tick establishes the latter. A disabled tick clears the active boundary. Re-enabling starts a new window. Pre-activation orders are excluded from automatic issuance even if paid or edited later. Review earlier rewards separately.
- On December 15 Shopify confirmed that the installed Corals Reef Ops Dashboard app retained its 26 permissions and gained `read_gift_cards` and `write_gift_cards`. Before launch, verify the configured worker's credentials with `npm run reefmas:access`. The command reads shop identity, currency and installed app scopes only. The Checkout Protection app and Macroalgae Farms are separate.
- Apply the additive migration before running this worker. Keep `REEFMAS_ISSUANCE_ENABLED` and `REEFMAS_NOTIFICATIONS_ENABLED` unset. Only a future approved launch with both set to the exact value `true` and a working Corals USD preflight permits creation. No dashboard action can enable either. Check the approved notification design, credentials, live period and end-to-end redemption in a test store before launch. The current transport uses Shopify's gift card notification to the assigned customer. A request accepted by Shopify does not establish inbox delivery. No Resend marketing flow or profile change is involved.
- Each claim rechecks the order and customer. The pre-creation search checks the assigned customer's existing cards for the order reference or ambiguous manual awards. A reward issued separately without a matching customer cannot reliably be discovered. Avoid parallel manual issuance. Never rerun an interrupted request without reconciling it against Shopify.
- Use the Shopify order number in the dashboard and the shop and order ID as the unique record key. Shopify notes contain the promotion and order ID. The Shopify gift card ID is unique. The prepared version ignores the original simulator's nullable label column, including any existing values. It generates no secondary references. Search by order number, name, email or the last four characters of an issued card.
- The redeemable code uses up to five normalized first-name letters (fallback REEF), the reward value, and twelve cryptographically random characters. Send it only to Shopify at creation. The ledger stores the card ID, requested and confirmed amounts, last four characters and notification state. A missing confirmation, reused card, reassignment, changed recipient or refund goes to review. Never store an unmasked code in app data or logs.
- Isolated checks use both ledger migrations, synthetic order data, and intercepted Shopify requests for creation and notification. Run `npm run marketing:test`, `node scripts/reefmas-rewards.browser.test.cjs` and `npm run build:check`. No live credentials are required.

### Macroalgae Farms campaign order recovery — December 15, 2026

Shopify reports `coralsanonymouswholesale.myshopify.com` for the existing `macroalgaefarms.myshopify.com` shop. Recognize those two names on signed Shopify marketing deliveries without changing the storage key or choosing credentials from a query parameter. Reject ambiguous stores. The customer requested recovery of **only #1463** plus future orders, not a sweep of prior sales. Preserve the shared creation-time boundary in `lib/marketing/macro-order-scope.ts` for Shopify retries and scheduled scans.

The scheduled Macro worker reads one bounded Shopify page after regular processing with ingestion enabled. It checks the shop identity, matches existing Shopify customer IDs only, inserts missing compact ORDER events with Shopify net payment, and advances last purchase time only forward. The checkpoint in SYSTEM/campaign-order-recovery freezes a page range and overlaps the last day after completion. Do not run the sending worker manually to repair sales. Use `reconcileMacroOrders({ dryRun: true })` in the Macro brand context for preview. The campaign report still decides attribution from actual engagement, not a hardcoded campaign.

### Corals Anonymous Reefmas rewards simulation — December 15, 2026

- User wants logic and verification first. The Corals-only Rewards tab at `/our-klaviyo/rewards?brand=corals-anonymous` reads a private ledger using an authenticated GET. This release has no live issuer, send action, gift-card code storage, or connection to marketing consent or sending. No changes to Macroalgae Farms.
- The cutoff is the first Corals worker scan persisted as `ReefmasSync.startsAt`, inclusive. Preserve that row on redeploys. Never backfill preceding orders, even if paid or edited later. Those belong to a separate manual review. The window ends at midnight starting December 26, 2026 Pacific. Check Shopify order creation time.
- One $50 reward at $500 or one $100 reward at $1,000. Use current pre-tax merchandise after all discounts, excluding box and protection products, gift card purchases, shipping and tax. Gift card tender counts as payment. Wait five minutes after full payment, then check on a worker tick. Review uncertain payment, risk, customer mismatches and partial refunds. Reconcile edits, cancellations and refunds independently of marketing flows. The storefront cart can show an earlier estimate before a checkout discount.
- The scheduled reader pages over Shopify updates, rechecks elapsed timers and runs a daily sweep. Only relevant order summaries persist. The dashboard refresh reads that snapshot. The initial simulation displayed an additional label, retired in the prepared version above. Shopify holds the redemption code. Issuance claims are covered by synthetic tests only. Never blindly retry an interrupted or uncertain claim.
- Review earlier simulation orders separately. Before activation, reconcile prior manual cards and verify the private gift card notification path. Do not enable real issuance or email by changing the simulation badge.
- Validation includes `npm run marketing:test` (isolated PostgreSQL, no production credentials), `node scripts/reefmas-rewards.browser.test.cjs` and `npm run build:check`.

### Macroalgae Farms Holiday Sale email — December 15, 2026

The Shop Macroalgae button links to `/collections/all-macroalgae` once beneath the favorites grid in either layout. The plain-text version includes the same link. Flying Flame Scallop uses its full title without a subtitle. The editor and renderer recognize the old preset label without overwriting custom labels or saved product choices.

The Macroalgae Farms campaign and template pickers include **Holiday Sale** (`macro-holiday-sale`, layout `macro-holiday`). The approved v16 hero, MERRYMACRO offer through December 25, Red Fern feature and closing are linked desktop and phone panels in `public/macro-holiday`. Keep the versioned artwork and font URLs available to sent messages. Both headings and all product slots are editable. New emails start with two rows of three favorites and a single row of three aquascape picks. Existing three-favorite drafts keep their products. Use Products → Add second row or Remove second row to change the first section. Fire Silk, Chaeto and Red Coral are the default additional picks.

The sale badges use the selected variant’s price and compare-at price, excluding the MERRYMACRO code. A product without a verified markdown, such as Emberweb, has no badge. Discounted cards use `/api/marketing/macro-holiday-deal-photo` to render the cranberry badge directly in the top left of a square JPEG. The route restricts origins to Macroalgae Farms Shopify photos. A failed thumbnail falls back to the original square photo without a badge. Variant prices and photos are snapshots. Recheck stock, pricing and the dated offer before scheduling. The address checkbox defaults on and is scoped to this design. The unsubscribe link remains recipient-specific.

The two preset section headings use one-line artwork with alt text so a fallback font cannot wrap them. Custom section titles remain live text and can wrap. The Shop Macroalgae button uses the same desktop and mobile proportions as Shop All Holiday Deals. Preserve the versioned graphics and public photo route for older messages.

Verification covers saving and reopening both sections, brand separation, safe links, an email text alternative, phone and desktop rendering with and without web fonts, and simulated dark mode. Run `npm run marketing:test` and `node scripts/macro-holiday.browser.test.cjs`. Mail apps can override colors or fonts. No customer emails or live drafts are needed for these checks.

### Corals Anonymous signup redesign — December 14, 2026

Prepared in an isolated checkout. No live theme edit or deployment was made during this review. The existing theme tag loads `public/reef-marketing.js` and the same `welcome-popup-art.png`. The desktop layout gives the form more space. On phones the fish and offer share one header. The single-opt-in form displays the configured coupon lifetime, requires explicit email consent and offers a choice for suspected email typos.

An open cart, mobile navigation, visible modal or focused input prevents automatic opening. A corner button allows manual signup. A successful signup hides that button and closing the success screen does not count as a dismissal. Pending requests block repeat submits. The newsletter footer, server, campaign settings, consent contract, SMS and discounts are unchanged. The first-order wording describes the intended offer. Existing Shopify Welcome10 codes are single-use and do not check purchase history at redemption.

Verified with the marketing suite, `node scripts/popup.browser.test.cjs`, and isolated desktop and mobile storefront previews with mocked signup responses. No production signup, email or redemption was attempted.

### Corals Anonymous Mega Reefmas Sale — December 13, 2026

Reefmas picks reserve equal space for names, variants and prices across all six cards. Keep the height and overflow rules on the inner blocks, since table cells expand to fit their contents. The editor browser test checks the card dimensions and price and link alignment with long replacement labels and missing fields. Keep the original outer email widths and gutters.

Keep both lowercase light-only meta tags in the email head. The Reefmas renderer also restores product and footer colors in clients that support dark mode rules or use Outlook color attributes. Keep those styles separate from responsive layout rules. Test the email with its links and editable prices intact. Some clients can still recolor it. Browser comparisons at 680, 390 and 320 pixels matched in light, dark preference and Chromium auto dark modes with the same GIF frame.

The built-in Mega Reefmas Sale preset is available under Corals Anonymous campaigns and reusable templates. Choose Products → Replace to swap any of the six manual picks or use the arrows to reorder. Each replacement uses an available Shopify variant with a photo and captures its label, link and prices when chosen. Recheck prices and stock before scheduling. The business address defaults on for this preset and the footer switch applies only to this email.

The hero, reward tiers and bundle are fixed artwork. Keep the versioned public files available for previously sent messages. Both reward GIFs loop every 4.8 seconds and have a complete static first frame. Production email uses the dashboard APP_BASE_URL for the public artwork and product thumbnails. This template does not create discounts or issue gift cards. It does not seed a campaign, alter flow content or change sending settings. Deploy the dashboard and scheduled worker together. Run marketing:test and node scripts/reefmas.browser.test.cjs for the isolated preset, saved picks, brand boundaries and responsive layout checks.

### Remove the Cart 15% final offer — November 19, 2026

The user explicitly requested removing the new-customer 15% Abandoned Cart email. Optional cart.finalOfferEnabled=false removes it from active enrollment, map, flow templates and design previews while retaining the third saved step and sent reporting history. The first reminder remains three hours after verified abandonment; first-time buyers receive the 10% offer four hours after the actual first send. Returning customers still receive only the reminder. Consent, purchases, qualifying $100 merchandise, all-hours/independent Cart spacing, 72-hour recovery and seven-day 10% code lifetime stay unchanged. Saved three-step configs and sequenceVersion 2 remain backward compatible; no per-recipient configuration copies or migration are added.

The main Cart editor has Send final 15% offer. Turning it off and saving atomically persists the flag, cancels only PENDING EMAIL cart-v2:discount15 rows and records cancelledCartFinalOffers in CONFIG_CHANGED. First/10%, other flows/brands, historical sends and UNKNOWN/SENDING records are not bulk-modified. Live worker/preparation/coupon-upgrade/final-handoff guards prevent disabled third stages, including existing prepared retries, without cancelling earlier steps. A provider request already handed off cannot be recalled. Existing issued 15% codes retain their promised value/expiry; no Shopify coupon downgrade occurs. Omitted flags on stale-client saves preserve a saved false, and old browser drafts cannot silently re-enable it. Explicitly restoring the control affects future entries and does not resurrect cancelled messages. Reports label retained third-stage history inactive.

Validation: all 401 isolated tests, TypeScript, changed-file lint, production build and the focused Cart browser suite pass. Deploy dashboard and scheduled runner before turning off the live checkbox. Preserve enabled/reviewed, all existing copy/artwork/timing and shared settings; verify zero pending 15% rows, the first/10% pending rows retained and two active map steps. No manual customer/test sends. Evidence: C:/Users/GuestUser/.codex/artifacts/cart-remove-final-2026-11-19/. Isolated regressions cover normal/stale API saves, scoped cancellation/audit, new enrollment, prepared/out-of-order queue rows, SENDING handoff and coupon creation/upgrade boundaries; browser checks cover saving, stale drafts and desktop/390/320 layouts.

### Corals flow audit and presentation corrections — November 15, 2026

After the reef design rollout, audited live CA configuration, all 27 pending Cart emails across 11 profiles, recent Cart sequences, 200 Welcome enrollment rows (184 within seven days), both flow reports, delivery health and the deployed worker. Welcome and Cart remain enabled; B2B, delivery upsell and internal stock remain paused. No unresolved Shopify events or FAILED/UNKNOWN customer-flow messages were present. Source and existing worker regressions retain consent/master-audience gates, lifetime first-buyer-only Cart offers, purchase cancellation, native abandonment, qualifying $100 merchandise, actual-SENT stage dependencies, shared 10-to-15% code with fixed seven-day expiry, and independent all-hours Cart spacing. The current saved Cart waits are **180/240/720 minutes**; final wait is 12 hours, although the earlier plan said 24. Preserve that saved setting unless the user requests a change.

Corrected two presentation/reporting defects without changing configuration or delivery logic. Reef social cards now resolve the same implicit Instagram/Facebook copy, links and navigation as the original Welcome social template in HTML and plain text; authored/cleared values and effective shared URLs retain precedence. Footer URL fields recognize the social semantic template under the new design. Cart activity now returns enteredAt from the saved native abandonment (queue creation fallback for legacy/missing runs), with checkoutStartedAt separate; triggerAt remains the original checkout purchase boundary. A shared read-only helper bulk-loads only displayed run rows. Both report endpoints and Results use these clocks; Welcome remains unchanged.

Open findings: the popup admitted two dotted Gmail variants of one mailbox six minutes apart, both with storefront-single-opt-in-v1 consent, no Shopify ID and separate Welcome sends. Exact-address profile/coupon/suppression identity permits this; no profiles were merged, suppressed or resubscribed. Seven-day Welcome cohort had 6 bounces and 2 complaints across 574 sent emails; sampled bounce/complaint follow-ups correctly cancelled. Pending nonconsented Cart placeholders are held, not authorized sends. Cart attribution currently includes an email-attributed $140.42 order from a different checkout; code use alone is supporting evidence, not a separate attribution rule. Existing operational tradeoffs remain: UNKNOWN deliveries need manual reconciliation, no cross-checkout customer cooldown, and coupon redemption scope is all buyers/items with no minimum despite stricter email eligibility. Do not change these policies or run manual customer/test deliveries as part of this audit.

Validation: all 392 isolated marketing tests, TypeScript, changed-file lint and production build pass; the existing 45-case reef-design browser suite and flow Results browser suite also pass with targeted assertions. Evidence and final validation logs: C:/Users/GuestUser/.codex/artifacts/ca-flow-audit-2026-11-15/. New regressions cover actual saved default social content/shared links/cleared copy, native and legacy Cart clocks, read-only preservation, test exclusion and Welcome preservation. Deploy both services compatibly and verify the social preview plus separate live Cart dates without saving customer configuration.

### Corals customer-flow email design — November 15, 2026

The user supplied three blue reef/gift mockups and authorized a consistent redesign of Corals Anonymous flow emails with no logic changes. Opt-in `Content.layout="corals-reef"` plus normalized `reefDesign` is purely visual; the existing semantic template, subject, heading/body/HTML, links, product feeds, eligibility, coupons, timing and sending switches stay unchanged. Cart first is a reminder, its two offers use the existing 10%/15% values, Welcome retains its three 10% offers and social follow-up, and paused B2B/delivery information emails use the matching visual family. No discount is invented without a prepared recipient code. Real products, prices, checkout destinations, dated expiry and unsubscribe remain live HTML, with a matching plain-text version. Product columns wrap without head styles and use conditional Outlook tables; existing layouts/assets remain available for historical/prepared messages.

Flow design wording, color, heading size and independent logo/scaling/removal are editable in the existing designer. Irrelevant old footer art controls are hidden without deleting saved values; real compliance/footer text controls remain. Nested `reefDesign` is excluded from shared-brand discovery, and saving/copying this design never publishes its independent or old raw logo globally. Existing legacy shared-header editing remains supported. New PNG assets are stored once under `public/ca-reef-*-v1.png`; the logo/gift were extracted from supplied references with the built-in image generator, while small decorative waves are native geometry rasterized by `scripts/create-corals-reef-waves.cjs`. No base64 asset package is duplicated per recipient.

CA Settings Overview > Flow email design provides a read-only nine-email preview and Apply to flow emails. A dedicated staff-only, brand-scoped rollout patches only layout/reefDesign on raw FLOW content via fingerprints/CAS, bypassing ordinary branding saves. It resumes bounded batches of 100 attempt-zero PENDING customer emails with no READY snapshot; campaign, SMS, stock, sent and prepared records are excluded. Legacy Cart configuration replacements are shared immutable hashes; run references use CAS. Current Welcome/Cart naturally load the live design before preparation, while READY snapshots remain unchanged. Compact audit/reference mappings are exportable through `view=flow-design-evidence&id=...`; full before snapshots and live evidence belong outside Git. Deploy dashboard and scheduled runner compatibly before applying the design; do not run delivery or send customer/test messages for verification.

Validation: 388 isolated tests, TypeScript, changed-file lint and production build pass. New tests cover all nine email paths, raw-copy/logic/branding preservation, live coupon/product/link values, plain text/CID, scoped header editing, prepared/sent isolation, legacy shared snapshots, stale preview rejection and resumable/idempotent batches. Focused browser verification includes 45 render cases, 0/1/3/6 products, 600/390/320px and stripped-style fallbacks, editing/save/reopen and campaign/brand isolation. Evidence: `C:/Users/GuestUser/.codex/artifacts/ca-flow-design-2026-11-15/`. Apply via the live Settings preview, compare the before/after behavioral projection and shared settings, and capture a live email preview before claiming completion.

### First-time-only cart offers and recovery hardening — November 11, 2026

The user now requires returning customers to receive only the first Abandoned Cart reminder. Cart offer emails require no previous orders, including older/unpaid/cancelled orders; this is not a paid-order-only criterion. Local positive order history blocks offers, while a fresh Shopify Customer.numberOfOrders lifetime zero, matched by customer ID and exact normalized email, is required to allow them. Missing, partial, ambiguous or paginated history holds the offer rather than assuming a new buyer. Zero results are not cached between attempts. Checks run before claim, after preparation and at final handoff with a two-minute identity/store-bound proof and another local order check. Known returning v2 enrollments create only the first message. The policy also blocks already-pending v1/v2 follow-ups, including legacy non-discount soft pushes; historical deliveries are retained. A purchase after checkout still stops every remaining email. Preview emails use dummy codes; a real returning-customer timed test follows the first-email-only policy.

Definitively rejected coupon creation now retries the same allocation/code and original expiry. Compact attempt IDs and rejection proof survive reconciliation outages and use compare-and-set writes to protect competing workers. Explicit Shopify mutation userErrors, authentication failures before the Admin POST and pure request-cost errors rejected before execution can release a verified absent code's claim. Network failures after POST, partial/internal responses and other uncertain outcomes still reconcile conservatively without blindly recreating a potentially issued/deleted/used coupon. Shared Corals/Macro transports preserve existing error messages and expose a typed known-nonexecution error; Welcome behavior remains unchanged. A newly discovered previous order blocks allocation or cancels prepared cart offers before provider handoff.

Shopify abandonment classification now isolates candidate failures, records a bounded diagnostic and 5/10/20/40/60-minute retry backoff, and rotates failed candidates so later checkouts can proceed. Each candidate gets a five-second lookup budget within the existing twenty-second run limit. Success/error writes compare the original observation as well as its timestamp, so newer webhooks cannot be overwritten; new observations reset transient failure metadata. Expired candidates and already-admitted candidates retain terminal handling. The shared Shopify inbox is not bypassed.

V2 coupon lifetime must outlast the final wait by at least one hour; the editor and save API reject conflicting settings without changing saved content or switches. The map explains the first-time-customer decision, and timing/lifetime edits are labeled as applying to new checkouts. Both offer previews share a dated sample expiry, and cart HTML expiry tokens now agree with plain text. The current seven-day expiry, 3-hour/4-hour/24-hour sequence, all-hours sending, independent cross-marketing spacing, $100 admission minimum, shared code, consent/purchase gates and 72-hour recovery cutoff are retained. This changes who is sent an offer, not Shopify coupon redemption scope or per-customer offer cooldowns. No database migration or settings toggle is needed; deploy both dashboard and runner. Do not manually send customer/test emails during verification.

Validation: 368 isolated tests, TypeScript, changed-file lint and production build pass. New regressions cover lifetime-history identity/completeness, local and remote old buyers, legacy follow-ups, unknown-history deferral without attempts or coupon allocation, final-handoff checks, rejection/auth/cost recovery, uncertain outcomes and cross-process races, per-candidate failure/backoff/deadline fairness and observation races, and invalid-save preservation. Shopify lifetime-history query validates against Admin 2026-07 with read_customers. Focused browser checks cover eligibility explanations, preview expiry, invalid settings, saved artwork/HTML, and desktop/390/320px layouts; the existing cart-trigger suite passes. Evidence: `C:/Users/GuestUser/.codex/artifacts/cart-hardening-2026-11-11/`. Verify the deployed commit and live map without saving or altering flow/branding/settings, and record live preservation checks outside Git.

### Three-stage Abandoned Cart recovery — November 11, 2026

The user approved a new-enrollment-only Corals recovery sequence: first email three hours after verified abandonment, a 10% offer four hours after the first successful send, then a 15% final offer 24 hours after the second successful send. Each run captures its relative waits. Later waits start from SENT evidence, never a scheduled deadline; uncertain deliveries hold the sequence and failed/cancelled predecessors stop it. Existing legacy runs retain their original two-step timing/copy. Saving the new editor draft activates recoveryVersion 2 for future enrollments only. Saved subject/body edits still apply to unprepared messages within the same sequence version; prepared retries retain their saved copy.

Abandoned Cart EMAIL is independent of cross-flow/campaign recent-email history and reservations in both directions, including imported receipts, and v2 sends at any hour. Its own duplicate/in-flight/uncertain-delivery protections remain, as do current consent, suppression, purchase, active-checkout ownership, Shopify abandonment, $100 merchandise and 72-hour recovery-expiry checks. No new SMS branch is created. Do not change unrelated sending switches or manually send customer/test emails during rollout.

One compact CART_COUPON record per run owns a unique single-use Shopify code, initially 10% and upgraded in place to 15%. The seven-day expiry starts when the 10% offer code is created immediately before preparation/handoff and is never extended by the final offer. Upgrades preserve the code, original dates, usage limit and no-stacking rules. Fresh verification rejects redeemed, deleted, expired, modified or wrongly owned coupons without minting replacements; lost create/upgrade responses are reconciled using the same code. The new helper leaves Welcome and legacy coupon creation unchanged. Per-recipient code/expiry remain small content overlays, with shared content/artwork/config references rather than duplicate packages.

The editor/map/template library and Results now expose all three email stages, relative waits and an editable code lifetime in days. New and legacy report rows coexist without losing history. Clearing unsent test steps retains a run's test marker while any sent history remains, so old tests stay excluded from customer analytics. No database migration is required. Deploy dashboard and scheduled runner compatibly before saving the enabled v2 flow; preserve the latest saved first/10% copy and artwork, add the cloned 15% final offer, retain reviewed/enabled and all unrelated settings. Live verification caught an existing main-flow Save behavior that discovered an email-specific logo and replaced the shared header. Main flow saves now preserve an already configured shared logo/scale; explicit Save email still supports intentional shared-header edits, and initial discovery still works when unset. The original shared branding is restored during rollout. Live activation and deployment evidence belong outside Git in the artifact directory below.

Validation: 335 isolated marketing tests, TypeScript, changed-file lint and production build pass. Actual worker regressions cover all three stages, SENT-based waits, shared-code upgrade/retry/expiry/ownership, purchase/consent gates, legacy preservation, shared storage, early test dependencies, customer/test analytics, both directions of spacing isolation while preserving other flows' normal 16-hour guard, and shared-header preservation/explicit editing through the real flow-save route. Shopify discount operations validate against Admin 2026-07. Focused browser checks cover default/custom copy, saved artwork/HTML, persistence and desktop/390/320px layouts; existing cart-trigger/minimum suites pass. Evidence: `C:/Users/GuestUser/.codex/artifacts/cart-three-step-2026-11-11/` and `C:/Users/GuestUser/.codex/artifacts/cart-discount-2026-11-11/`.

### Reversible campaign archiving for both brands — November 9, 2026

Campaign cards now offer Archive in both Corals Anonymous and Macroalgae Farms. Current hides archived campaigns; Archived shows them with Restore, saved email previews, duplication and results. Restore returns a draft to normal editing. Creating or duplicating from Archived opens a current draft. Search/empty/loading/error states and narrow layouts are covered. Archive is visual only: scheduled/in-progress delivery continues, and the interface explains this; Cancel remains available on active archived campaigns. No customer campaign has been archived as part of rollout.

The additive `20261109120000_campaign_archiving` migration adds nullable `MarketingCampaign.archivedAt` and a shop/date index, with no duplicated content or destructive changes. Archive/restore actions require staff authentication, enforce brand and non-test campaign scope, and are idempotent. Current/archived filtering precedes the existing 100-row list limit. Reports, attribution, messages, consent and lifecycle status retain their existing behavior; lightweight campaign-name metadata preserves overview history labels even when its campaign is hidden. Deploy the dashboard (which applies migrations before starting) and scheduled runner together.

Validation: all 303 isolated marketing tests, TypeScript and changed-file lint pass. New integration checks preserve actual campaign reports and paid-revenue Analytics across archiving/restoration for both brands, plus brand isolation and visible campaigns behind more than 100 archives. The focused archive browser suite covers both brands, reload persistence, errors, stale-view protection and 390/320px layouts without external requests or email actions; existing campaign/editor and brand browser suites also pass. Production build and live rollout evidence are retained in `C:/Users/GuestUser/.codex/artifacts/campaign-archive-2026-11-09/`.

### Continuous Macro Shopify subscriber reconciliation — November 5, 2026

The reported 147-versus-485 audience discrepancy was an interrupted initial import: live Settings showed 200 customers checked, 147 imported and a paused HTML/non-JSON authentication error from November 2. A fresh read of all 665 Shopify customers found exactly 485 SUBSCRIBED, 131 NOT_SUBSCRIBED, 13 UNSUBSCRIBED and 36 without email; every subscriber had a consent timestamp and valid email format. Do not use customersCount with accepts_marketing for this comparison: that count ignored the filter in the live API. The state-by-state paginated audit supplies the verified count. User explicitly authorized catching up this audience and tracking future subscribers. During catch-up, 600 customers/437 imported were verified, with no suppression/identity errors, then the checkpoint was deliberately paused for the compatible deployment. Final live counters and screenshot evidence belong in the chat workspace work/ and output/ directories.

Manual Start/Continue now opts into automatic sync in the existing SHOPIFY_SUBSCRIBER_SYNC resource via optional automatic/nextRunAt. A completed sweep schedules another for one hour later; a failed page retries its existing checkpoint after five minutes. Existing scheduled worker runs one compact page every five minutes before sending gates. Explicit Pause disables automatic restarts, including in-flight completion/error, while preserving the cursor. Legacy paused states remain paused until staff start them. Macro Settings displays automatic status, next check/retry and a separate Pause automatic sync button while waiting. No migration is needed. Both dashboard and scheduled runner must deploy together.

Macro Shopify authentication and GraphQL failures now return contextual HTTP status without raw HTML, credentials or customer payloads. A failed authentication does not poison the next attempt; concurrent/late 401 responses preserve a coalesced refreshed token. Subscriber proof, dated consent, sticky suppressions, identity conflict review and webhook-versus-page race guards remain intact. The five Macro customer/consent/order webhooks were connected through live Settings; saved Process Shopify orders and consent was already enabled. Customer sending/consent-reviewed switches remain off. No real message or test/customer subscription mutation is part of this repair.

Validation: all 301 isolated marketing tests, TypeScript, changed-file lint and production build pass. New tests cover automatic follow-up sweeps, retry delay/checkpoints, explicit/in-flight pauses, safe authentication recovery, concurrent401 refresh and Macro Settings controls without sending changes. Shopify queries use Admin2026-07. Evidence uses macro-subscriber-sync-* and macro-subscriber-schema-validation.log in the chat workspace.

### Reliable mobile newsletter product grids — November 5, 2026

All three approved Macro newsletter product grids now use hybrid inline-block columns (100% width, max 278px) instead of real 50% table cells. Product pairs fit the approved 556px desktop content area and wrap intrinsically on phone widths even when an email client removes every head style. A small class-only mobile rule expands each card to the available width and removes side gutters in clients that support media queries. Conditional MSO-only ghost tables retain two desktop Outlook columns. Odd counts have no real filler card; the Outlook-only filler retains the final card's desktop width. Manual selections/order, rich formatting, links, images, hidden sections and text delivery use the same existing pipeline. No new setting, migration, saved-campaign rewrite, sending switch or test/customer message is needed. Deploy dashboard and marketing runner together.

The original JSON CSS was 9.9–12.1KB in a single style block and repeated declarations already inlined in approved HTML. It now retains only responsive rules (2.9–4.1KB), with obsolete product-cell overrides removed. The small general/product reset is isolated first; combined email CSS stays below 6KB. Arial is retained inline on body and the box-sizing reset is retained so trimming CSS does not alter article typography/table sizing. Product text keeps inline word wrapping for long names when head styles are discarded. This addresses the media-query dependency and a plausible Gmail CSS-size failure without claiming the exact recipient app's processing has been observed.

Validation: 291 isolated marketing tests cover the fallback structure, zero/one/odd/even product counts, order, Outlook conditional expansion, bounded CSS, links and delivery. Browser review reproduces the prior two-column phone failure with head styles removed; all 48 updated cases (three designs × normal/stripped styles × 320/375/414/640px, ordinary and long unbroken names) show one phone/two desktop columns, correct order and no horizontal overflow. Non-grid article typography and dimensions match the previous version for all three designs. Chat workspace work/ contains compact-newsletter-css.cjs, the read-only compatibility fixture, newsletter-mobile-grid-browser.json and test/build logs. Internal research: Cerberus hybrid-responsive patterns, Google Gmail CSS documentation, and Email on Acid's Gmail CSS-size guidance. Production inbox screenshots require the user's own fresh test; do not send one without an authorized recipient.

### Nitrate newsletter featured layout choice — November 5, 2026

The Nutrient management newsletter now offers Layout > Featured macroalgae layout > Image and text arrangement: Two columns (image beside text) or One column (image above text). Optional `macroNewsletter.featuredLayout` stores `columns`/`stacked` only for the nitrate design; omitted/invalid values preserve the approved two-column version. The stacked variant uses two actual full-width table rows with inline widths, so the long article never reserves a blank image column even without responsive styles. The centered image stays at most 200px wide with natural height, its caption underneath, followed by full-width text with 18px separation. Existing copy, links, formatting, artwork and products are retained when switching or removing/restoring the feature.

The JSON layout includes a prebuilt `stackedFeatureHtml` variant of only the featured section, using the same section boundaries and content tokens. The chat workspace helper `work/stack-nitrate-feature.cjs` regenerates this variant from the approved two-column feature. Existing saved templates/campaigns are not silently changed. The choice follows the existing normalization/save/snapshot/preview/delivery pipeline; deploy both dashboard and marketing runner. No migration, provider/sending setting change or customer/test email is needed.

Validation: all 290 isolated marketing tests, TypeScript and changed-file lint pass. Coverage checks actual template/campaign persistence, rich copy retention, section restoration, invalid/other-design choices, exact two-column fallback and delivered single-column markup with head styles removed. Browser review confirms save/reopen, a longer article, a compact uncropped 200px image, full-width text (556px desktop / 335px at 375px mobile) and no horizontal overflow. Test/build evidence uses `work/newsletter-stacked-*` in the chat workspace.

### Removable Macro newsletter sections — November 4, 2026

Layout > Sections in this email now offers Remove/Restore and Restore all sections for the three approved newsletters. Choices stay in optional `macroNewsletter.hiddenSections`; removing keeps text, artwork, rich formatting and product selections available for restoration. Existing emails without the field keep every approved section. Content and Artwork omit fields for removed sections, and the product editor returns after restoring the product grid. The footer with recipient-specific subscription links remains present.

Approved layout JSON includes nonvisual section boundaries, field membership and prebuilt single-column article variants. Rendering removes the complete container/row/cell and its spacing, including section backgrounds and dividers. A surviving article column uses 100% width with no leftover side gutter/divider; empty article rows/tables disappear when all their children are removed. Plain text omits hidden copy and link destinations; the existing attachment collector skips removed images. Both dashboard and marketing runner need the compatible deployment. No sending/consent settings or saved customer campaigns are changed by rollout.

Validation: 288 isolated marketing tests, TypeScript and changed-file lint pass. Tests cover every removable section, exact restoration, protected unsubscribe, invalid/duplicate ID normalization, single-column/empty-table rendering, delivery/plain-text/attachments, UI cascading removal/restoration and actual campaign persistence. Browser checks covered all three layouts, saved/reopened choices and 375px previews without overflow. Removing the field-guide care block moved the product grid up by its exact 243.1875px height; removing the nitrate feature moved the next section up by its exact 327.9375px height. All-visible layout DOM, CSS and default content match the preceding approved version. Section metadata annotation helper and evidence live in the chat workspace work/ directory; test/build logs use newsletter-sections-* names.

### Rich formatting in Macro newsletters — November 4, 2026

All three approved Macro newsletter layouts now use a dedicated Tiptap 3.32.2 visual editor for the main heading/introduction, remaining article headings/paragraphs/captions/footer labels, and manual product names/portions/prices/shopping labels. Focus a field to reveal bold/italic/underline/strike, lists, indentation, brand-site links, undo/redo/clear, four font families, 10–48px text size, alignment, line spacing, text color and highlighting. Plain subject/preview text, image descriptions and destination URL inputs remain ordinary fields. Existing RichEmailCopy and Corals/flow editors are unchanged.

Optional `macroNewsletter.richText` and per-product `richText` maps hold normalized document trees alongside backward-compatible plain text. Only known block/mark types, bounded nesting/text/indentation, safe typography values and Macro website/company-mailbox links are allowed. Rendering constructs escaped inline email styles and block spans so the approved h1/p/a wrappers stay valid; product text and existing link labels cannot contain nested anchors. Absent/stale rich documents use current plain copy, and non-rich content retains its existing presentation. Plain text includes inline article link destinations. Saving uses the existing template/campaign/snapshot/delivery pipeline; no migration or sending/consent changes are needed. Deploy dashboard and marketing runner together.

Validation: 284 isolated marketing tests cover rendering/personalization, malicious formatting/link rejection, shared footer isolation, actual Prisma template/campaign persistence, and pending-upload edits. TypeScript, changed-file lint and production build checks are required. Browser fixture review exercised bold/underline/indent, typography/alignment/line spacing/link selection, natural list Enter behavior, undo/redo, save/reopen, manual product price formatting and a 375px email preview without overflow. Tiptap's trailing node is disabled and recent controlled-state echoes are ignored to retain selection/history across list transactions. Evidence is in the chat workspace work/newsletter-rich-text-* logs and output directory. Do not send live test/customer emails as part of editor rollout.

### Newsletter-specific footer address — November 2, 2026

The three Macro newsletters now store an optional `macroNewsletter.showPostalAddress` choice. Footer > Show business address in this email changes only that campaign/template. Omitted choices keep inheriting shared branding. Shared branding extraction and footer saves omit an explicit local choice so saving a newsletter cannot change other emails. Preview, HTML delivery and plain text respect the override; the saved business address and provider setup requirements remain unchanged. All 282 isolated marketing tests, TypeScript, changed-file lint and production build pass, including local checkbox, normalization/render/delivery and actual campaign persistence checks.

User is configuring and sending internal tests themselves; keep customer sending paused. They added Macro domain DNS in Squarespace and report all records verified in Resend, but tests still return 403. Dashboard has shared RESEND_API_KEY and no MACROALGAE_RESEND_API_KEY. Key values are redacted via Railway; account/team/domain permissions are not yet verified. Resend browser has no signed-in session. The app currently discards the provider response reason and exposes only status. Recommend checking that the verified domain belongs to the shared key's account/team and permitted domains, or configuring a separate sending-only Macro key on dashboard and runner. Do not replace the shared Corals key or send a new test without a recipient authorized by the user.

### Approved Macroalgae Farms campaign newsletters — November 1, 2026

Three approved newsletter starters are available only in the Macroalgae Farms campaign picker and reusable template library: Nutrient management, Habitat article, and Species field guide. They preserve the approved centered logo header, navy footer, editorial section structure and compact six-product grid. The reviewed layouts and initial copy are retained in `lib/marketing/macro-newsletter-layouts.json`; the shared `macro-newsletters.ts` model renders them with inline styles, table column fallbacks and responsive overrides, without preview scripts or host controls.

`Content.layout="macro-newsletter"` and its optional structured `macroNewsletter` payload are validated through the existing content/save/render/snapshot/delivery pipeline. Staff can edit the main heading/introduction, every remaining paragraph, heading, caption, reference label/value, link label/destination, image/alt text and footer copy through the common EmailDesigner. Artwork reuses the existing upload control. Product names, portions, price prefixes/prices, images/descriptions, destinations and shopping labels are editable; products can be added, removed and reordered. A bounded, authenticated Macro-only Shopify search offers available product choices, but the saved grid is entirely manual and is never resolved from an automatic feed. Only Macroalgae Farms website destinations and its contact mailbox are accepted for editorial/product links; the real recipient unsubscribe destination remains supplied by delivery.

Stable `macro-newsletter-*` keys seed new Macro workspaces without overwriting saved edits. Existing workspaces see built-in fallbacks until a saved resource exists. Creating a campaign clones the selected template; later campaign edits do not modify its starter. Actual sends use the same normalized content, plain-text output and inline artwork attachments as previews. Hidden shared branding images are not attached to these emails. No audience, consent, flow, sending, scheduling or provider settings are changed by this feature, and no customer test email is needed.

Validation: all 280 isolated marketing tests, TypeScript, changed-file lint, production build and existing brand browser checks pass. New tests cover all three layouts, edited/cleared text and artwork, manual product preservation, malicious destinations/content, recipient unsubscribe links, CID attachment deduplication, actual Prisma template/campaign save/reopen, setup idempotence and edits made while an image upload is pending. Browser review checked all three at desktop/375px and the field guide at 320px with no overflow; changing artwork, selecting/reordering/customizing products and saving/reopening a draft were also checked in an isolated fixture. The live catalogue check exposed Shopify's quoted-title matching behavior: manual search now uses literal word prefixes (for example, `Chaeto` finds `Chaetomorpha`) with an explicit empty-result message; a regression test covers partial matching, operator input and unpublished/unavailable product exclusions. Logs and screenshot evidence are in `C:/Users/GuestUser/Documents/Codex/2026-09-02/this-x20/work/` and `output/`. Deploy the compatible dashboard and marketing runner before claiming live availability; no customer messages or sending switches should be touched for rollout.

### Welcome backlog recovery with strict email spacing — November 1, 2026

The user explicitly authorized sending overdue Welcome emails while preserving at least 16 hours between emails to the same recipient. A normal initial Welcome is intentionally exempt from recent-email spacing, so reviewed recovery runs can now set `WELCOME_RUN.data.respectRecentEmailSpacing=true`. This applies the existing local/imported-email history, reservation and deferral checks to the first offer too. Ordinary new signup behavior and existing later-step spacing stay unchanged. Do not advance future steps or clear UNKNOWN delivery reservations to drain this backlog.

The reviewed Corals snapshot contained 306 overdue Welcome messages, including 127 initial offers; one overdue initial recipient had another email within 16 hours. Those 127 initial runs were marked and their pending first messages temporarily held while this guard deployed. Original deadlines and recovery evidence are outside Git in `C:/Users/GuestUser/.codex/artifacts/welcome-catchup-2026-11-01/`. Release only those still held for this recovery after both dashboard and scheduled worker deploy the guard; use the saved original deadlines and let normal worker checks postpone recent recipients. Campaigns remain cancelled. Verify deployed commits, cohort outcomes and recipient spacing before claiming completion.

Validation: all 268 isolated marketing tests, TypeScript, changed-file lint and the production build pass. Added live-function regressions cover local/imported receipts, a newer send after the first deferral, exact deadline boundaries, no early coupon/provider calls, full follow-up rescheduling and two overdue reminders remaining at least 16 hours apart.

### Preserve verified revenue during Shopify refresh failures — October 23, 2026

This corrects a regression in the payment rollout below. Corals Analytics fell from USD5,285.93 / 16 credited orders to USD2,011.10 / 8 orders when 100 saved payments exceeded the five-minute freshness interval and refresh failed. The saved #40735 payment was still USD247.99; its refresh error was an HTML response parsed as JSON. No financial evidence had been deleted, but expired snapshots were incorrectly excluded from reporting.

The five-minute interval now requests a refresh without expiring valid payment proof. Previously verified amounts remain counted during a refresh outage, with separate deduplicated `staleOrders` and `unverifiedOrders` metadata and clear notices in Analytics, campaign results and flow results. A genuinely unknown payment or a snapshot invalidated by a newer Shopify webhook remains excluded pending verification. The original order total is never a fallback. Welcome prior-history checks use the same distinction; source-version, lifecycle and compare-and-set protections remain. Background sweeps sort by the latest verification/attempt so a failed old batch cannot continually starve other due orders.

The Corals Shopify client now reuses access tokens until shortly before Shopify's returned `expires_in`, coalesces concurrent authentication and separates store/app/secret identities. Tokens stay in memory; unknown lifetimes are not cached. Unauthorized requests invalidate the rejected token for the next call, without blindly replaying operations. Non-JSON and HTTP failures identify the failed authentication/API operation and status without logging response bodies or credentials. This follows Shopify's client-credentials guidance to cache tokens rather than request one per API call.

Validation: all 266 isolated marketing tests, TypeScript, changed-file lint and the production build pass. Added regressions keep 16 credited sales stable through expiry/outage while never-verified orders remain excluded; test refresh recovery, dirty updates, fair sweeps, token scope/coalescing/expiry, HTML errors and rejected-token invalidation. Flow Results and full campaigns/Analytics browser suites pass, including stale/unknown notices and mobile layouts. Shopify transport-test query validates against Admin 2026-07. Evidence is in `C:/Users/GuestUser/.codex/artifacts/analytics-recovery-2026-10-23/`; verify both deployments and the live Corals totals before claiming completion. No sending/flow/consent switches or customer test emails are needed.

### Revenue matches Shopify payments — October 23, 2026

This supersedes the older gross-order-value reporting notes below. Campaigns, Welcome, Abandoned Cart and Analytics now use Shopify Admin `Order.netPaymentSet.shopMoney`: money received minus refunds, including collected tax/shipping and reflecting order edits and partial payments. Original `ORDER.revenue`/currency and purchase timestamps remain historical facts; they are no longer treated as payment proof. Report sums use decimal arithmetic and keep currencies separate. Attributed conversions require a verified positive payment and exclude known test/cancelled/voided/refunded orders. The tracked-store paid total reflects verified retained cash (including signed net payments and cash awaiting a cancellation refund), excluding test orders; it does not claim to be an accounting ledger of every Shopify order.

One compact payment snapshot per existing ORDER retains amount, currency, Shopify update time and verification time. Reports refresh missing/stale payments in batches of at most 100 IDs with a five-minute cache; newer order webhooks mark the snapshot for verification. The scheduled worker also refreshes up to 100 recorded orders within 365 days per run, independently for each store. No full order, transaction, product or recipient-content copies are added. Payment writes merge only small fields with compare-and-set guards, preserve independent lifecycle clocks, and reject older API versions even when a prior snapshot expired. API errors and inaccessible orders back off; unavailable money is excluded and a report warning explains incomplete revenue/attribution.

Welcome's first-purchase and assigned-code rules remain. Earlier orders outside the report period also receive payment verification; an unknown earlier payment cannot manufacture a later first purchase. The report warning deduplicates affected current/prior order IDs. Verified zero or negative amounts do not count as conversions. Single winning-email attribution, original placement times and sent-date cohorts remain unchanged. Ingestion no longer calculates a saved ORDER.messageId inside its transaction; all reports already recalculate the canonical match from current evidence.

The tracked-store period follows original order placement, while attributed report cohorts retain their existing message/order date rules. A refund today on an order outside the selected placement period does not become a new order in that period; this is not a transaction-date cash-flow report. Live baseline examples before this fix: campaign #40767 showed USD375.07 while Shopify had received USD432.36; Welcome #40735 showed USD243.99 while Shopify had received USD247.99. Verification evidence belongs in `C:/Users/GuestUser/.codex/artifacts/marketing-paid-revenue-2026-10-23/`. Verify the deployed app and scheduled worker plus live order rows and Analytics totals before claiming completion. No sending/flow/consent/audience changes or customer test emails are needed.

Validation: all 256 isolated marketing tests, TypeScript, changed-file lint and the production build pass. The 15 payment-module regressions cover batching/cache/dirty invalidation, transport and inaccessible-order backoff, monotonic versions through failures, concurrent webhook writes, returned lifecycle facts and store isolation. Reporting regressions cover capture/refund changes, exact totals across all four report paths, retained cancelled cash, signed net refunds and unknown prior Welcome purchases outside the displayed period. Flow Results and full campaigns/Analytics browser checks pass at desktop and mobile widths. Shopify Admin 2026-07 query validation passes.

### Separate Corals Anonymous / Macroalgae Farms campaigns — October 23, 2026

The marketing workspace has an explicit blue **Corals Anonymous** / green **Macroalgae Farms** switch, with full brand names and brand-preserving Campaigns, Audiences, Templates, Analytics and Settings navigation. Macro is campaigns-only; customer flows, signup forms and SMS cannot be configured or processed for Macro. Switching brands remounts the editor and warns about unsaved edits. An explicit `?brand=corals-anonymous|macroalgae-farms` wins over the remembered browser selection, which is resolved before requests. Legacy API requests/scripts without a brand remain Corals; server requests and the scheduled worker use isolated async context, never per-request environment mutation.

Existing marketing tables are partitioned by their shop field; no migration or copying of Corals profiles, settings, flows, campaign history, artwork or product snapshots is needed. Macro Shopify queries use the existing strict Macroalgae store client and credentials. Both scheduled services must deploy this change: the dashboard scopes requests, while the scheduled marketing runner processes each configured store independently. Public unsubscribe links and signed provider events resolve their store from the saved message; subscriber consent, suppression, products, reports and shared content remain store-specific. Customer sending and Macro flows are not enabled by rollout.

Macro Settings exposes **Sync Shopify subscribers**, **Connect Shopify events**, sender name/From/reply-to, business address and campaign sending preferences. The bounded resumable customer scan imports only subscribed contacts with dated Shopify consent, retains compact identity/consent proof, preserves suppressions, and removes eligibility for non-subscribed states, removed emails and conflicting identities. All Macro campaign audiences require verified Macro Shopify consent and the Macro subscriber membership, even for manual/imported lists. Authenticated order/consent events maintain attribution and current consent; old consent events cannot reverse newer observations. The sync never enrolls flows or stores full customer/order copies. Macro needs `read_customers` on its existing Shopify connection; missing access is shown as a sync error rather than using Corals credentials or contacts.

Sender details are editable per brand under `settings.sender`; Macro never falls back to the Corals From address, mailing address, unsubscribe vanity origin or footer. A shared Resend account/API key/webhook and common dashboard URL can be reused; optional `MACROALGAE_*` provider variables override them. The From domain must be verified in Resend. New Macro operations default off, while the existing deployment capability flags remain upper bounds and optional Macro flags override them. Macro public signup/confirmation endpoints remain unavailable. The previous October 22 audit findings are not addressed by this feature.

Validation: all 235 isolated marketing tests, TypeScript, changed-file lint and the production build pass. New browser checks cover both brands, URL/storage precedence before requests, dirty-switch confirmation, separate drafts/save payloads, sender/subscriber controls and desktop/360 layouts; existing Corals campaign tag browser checks pass at desktop/390/320. The consent sync tests include in-flight old SUBSCRIBED pages racing newer PENDING webhooks and completion pruning racing a new signup. Evidence is in `C:/Users/GuestUser/.codex/artifacts/marketing-brands-2026-10-23/` and adjacent test/build logs. Verify both deployed commits and the live brand-specific workspace before claiming rollout. No real test/customer emails are required for deployment verification, and no existing Corals sending/flow/consent switches should be changed.

### Editable campaign section product tags — October 21, 2026

Campaign email product grids now expose **Product tags (match any)** in Layout > Email sections. Each grid has its own newline-separated tag list using OR matching. Changing tags clears stale product cards; Refresh product preview resolves the new rule. Blank tags explicitly mean all available products. Selecting another preset intentionally starts with that preset's defaults, while count/order edits preserve custom tags. An in-flight preview cannot overwrite newer section settings.

The feed normalizer preserves supplied tags instead of silently restoring preset A50/AW50 rules during save/reopen. Omitted tags retain legacy preset defaults; supplied tags are trimmed, deduplicated case-insensitively, and limited to 50 names of 255 characters each. Search values are quoted/escaped, and the existing exact-tag OR and availability checks are shared by previews and actual campaign preparation. No audience, consent, sending, schedule, saved campaign content or storage format is changed by rollout. Staff choose any new tag values themselves.

Validation: 218 isolated marketing tests, TypeScript, changed-file lint and production build pass. The focused `node scripts/campaigns.browser.test.cjs --product-tags-only` run passes independent grids, newline typing, count/order, preview payloads, stale-response protection, save/reopen, blank rules and desktop/390/320 layouts. Shopify Admin 2026-07 query validation passes. Screenshot/validation artifacts are outside Git in `C:/Users/GuestUser/.codex/artifacts/campaign-tag-rules-2026-10-21/`. Verify both app and scheduled worker deploy the compatible commit before claiming this is live; Railway showed another Limited Access deployment pause during this iteration.

### Welcome first-order / assigned-code attribution — October 20, 2026

Welcome no longer takes repeat purchases merely because an earlier email was opened. Ordinary Welcome credit requires the first positive qualifying recorded order after the original Welcome enrollment and a winning open/click within the existing window. The baseline is WELCOME_RUN.enteredAt, then a non-test WELCOME_ENTERED event, then the earliest real Welcome message.triggerAt; absent signup/order proof never guesses. Earlier purchases after signup but before the first email consume the first-order opportunity. All recorded order history is checked independently of report period, with canonical Shopify IDs and chronological tie handling; old/replayed events cannot create a second first order.

An exact assigned WELCOME_COUPON redemption provides stronger evidence than general engagement and can credit a later order without an open/click or the ordinary engagement window. It requires a real customer offer email (steps 0–2) sent before purchase and after the saved allocation start, plus valid saved code dates when available. Social-only messages, unsent offers, someone else's code, prefix-only matches and restricted tests cannot establish redemption. This remains a single global winning email: confirmed Welcome-code use wins, otherwise disqualified Welcome candidates are removed before normal campaign/Cart/other-flow last touch is chosen. Sent-date cohorts and per-email conversion denominators remain unchanged. A first order without qualifying engagement is not automatically credited.

Zero/unknown/invalid monetary values never count as Welcome conversions or consume its first qualifying order. Known cancelled, test, voided or fully refunded orders are excluded; unknown legacy financial state is not represented as confirmed payment. Compact ORDER summaries now retain only small lifecycle fields and independent per-field observation times. Partial/out-of-order status webhooks cannot reverse newer refund/cancellation facts, and updates preserve original money, order identity and purchase time. Legacy missing code/lifecycle facts are read from narrow retained-source projections without copying full orders or recipient content. Attribution reports recalculate historical credit from current evidence; no bulk profile/order deletion or snapshot duplication occurs.

Welcome results and Analytics explain the rule and distinguish 'First order after signup' from 'Welcome code used'. Code-only rows show actual coupon redemption rather than fabricated engagement. The obsolete overview sum of saved ORDER.messageId assignments was removed and replaced with a link to canonical Analytics, avoiding stale credit and an expensive report calculation on every workspace load. Cart/campaign ordinary attribution remains unchanged, including existing gross-value/reporting limits. Welcome's code evidence comes only from the central match, not the old looser supporting badge calculation.

Validation: 216 isolated marketing tests pass, including 21 new Welcome cases covering first/repeat/zero orders, old history, timestamp ties/replays, allocation dates, coupon-only priority, test/identity exclusions, report consistency and independent out-of-order lifecycle fields. TypeScript and changed-file lint pass; Flow Results and focused Overview browser checks pass at desktop/390/320. The production build also passes; production report/worker propagation must be verified before claiming rollout. No live test email or flow switch changes are needed. The reported customer's old 30-day Welcome ledger showed #40725 USD380, #40727 USD387.55 and #40728 USD0; the zero order carried ORDERMERGERDISCOUNT. All were credited to the same prior open; the first two had no Welcome code. Verify the corrected live ledger rather than assuming local defaults propagated.

### Shopify-confirmed Abandoned Cart admission — October 19, 2026

This supersedes the update-driven recovery/re-entry behavior described in the merchandise-minimum snapshot below. Authenticated checkout create/update notifications now stage one compact CART_CANDIDATE per token; they do not start a message sequence, move its wait, replace checkout ownership or revive a stopped sequence. The worker resolves Shopify's native AbandonedCheckout and Abandonment using an exact recovery-URL and customer email/ID match. Only a verified CHECKOUT abandonment after the fixed SYSTEM/cart-abandonment:v1 cutover can enter recovery. Ordinary guest checkouts remain supported through Shopify's customer profile; no customer login or activated account is required. Missing native identity fails closed. No old abandonment backfill occurs at rollout.

First wait and the 72-hour expiry use native Abandonment.createdAt. The original checkout creation remains message.triggerAt and the purchase boundary, so an order between creation and abandonment still blocks recovery. Generic updates refresh compact merchandise/line facts and immediately cancel empty/below-minimum carts; they cannot reset waits or restart cancelled emails. An admitted candidate stays terminal for that checkout. A distinct newer native proof is required internally for a separate attempt; normal updates do not request one. The existing $100 USD merchandise minimum, master audience, consent/suppression, stock checks, actual-first-send follow-up delay, SMS configuration and final local delivery authorization remain enforced.

Pending reminders from the old trigger that lack native proof are cancelled in bounded worker pages, retaining history. Due-message guards also block missing proof and every legacy non-versioned Cart reminder/configuration bypass. Native identity/completion/order status is checked before preparation and again before provider handoff. Temporary Shopify failures defer verification/delivery and appear in Settings Delivery health; they do not poison the shared webhook inbox or block Welcome/campaigns. Candidate checks are bounded (25 per run, 4 pages of 50 per lookup, 20-second verification budget), retry classification after five minutes, and expire after 72 hours. Shared copy/config references remain; candidates contain no email artwork or full payload copies.

Flow wording now says Shopify confirms abandonment. Activity labels describe Shopify checkout notifications and explicitly avoid claiming an update proves a customer visit. Settings shows pending native checks and verification errors. Validation: all 195 isolated marketing tests, TypeScript, changed-file ESLint and the production build pass. Browser checks pass for Audiences, Settings (including verification failure/recovery), and focused Cart-trigger layouts at desktop/390/320 widths. Mark Fontaine's Oct 19 raw update matched Shopify's existing Oct 18 native abandonment, which predates the corrected-flow cutover; his old unverified pending reminders must be verified cancelled after rollout before claiming completion. No real test email should be sent.

### Abandoned Cart merchandise minimum — October 19, 2026

User chose a $100 USD minimum for recovery, after discounts and excluding shipping boxes/protection, shipping, tax and tips. The flow editor has one editable Minimum merchandise subtotal field; legacy saved configurations without the field also resolve to 100. Checkout ingestion computes compact integer-cent merchandise facts from authenticated Shopify line prices, quantities, discounts and the discounted checkout subtotal. Verified ancillary product IDs plus shipping/protection titles are excluded; ordinary mystery coral boxes remain merchandise. Unallocated checkout discounts reduce merchandise conservatively. Missing/malformed/non-USD/tax-inclusive monetary context fails closed. No catalog-price substitution or currency conversion is used.

Ineligible checkouts create a small stopped-run marker, no messages or shared content snapshot. Newer ineligible activity still takes checkout ownership and stops older pending reminders; later eligible activity starts a separate attempt. Stale updates and completed checkouts retain their existing protection. Current minimum is checked at claim, preparation, stock recheck and final provider authorization, including existing queued runs; legacy queued runs without trustworthy merchandise facts cannot send. This limits recovery email eligibility, not Shopify spam customer creation. Consent, master audience, delays, SMS configuration and attribution rules are unchanged. No full payload/copy duplication or schema migration.

Cart was explicitly enabled by the user at 2026-10-19T17:31:41.472Z, superseding dated paused snapshots below. Welcome remains active. Do not change either switch for this minimum feature. Verify deployment and explicitly save the live minimum before claiming rollout; existing marketing backlog processing is separate from deployment.

Validation: 181 isolated marketing tests, TypeScript, changed-file ESLint, production build and `marketing:cart-minimum:browser:test` pass. Tests cover the $99.99/$100 boundary, quantities/discounts, mixed/service-only carts, invalid values/currencies, current threshold at final authorization, legacy queues, replacement/refill, stale activity and terminal completion. Focused Chrome checks exercise legacy default, saving/reopening decimal edits and 1440/390/320 layouts. No live test email was sent. A read-only latest-20 unrecovered Shopify checkout sample contained 19 protection-only and one box-charge-only checkout, all USD and tax-exclusive; this demonstrates the observed pattern without proving bot identity. Full older Flows browser suite has unrelated stale report fixtures; the new threshold uses its existing fixture with a dedicated flag, while shared reporting has its separate browser suite.

### Welcome and Abandoned Cart sales reports — October 19, 2026

The user requested proper sales analytics for Welcome and Abandoned Cart. Both editors now have **View flow results**, and the matching Analytics rows open the same report. The shared authenticated, no-store `flow-report` endpoint supports 7/30/90/365-day sent-date cohorts, per-email results, unique recipients/buyers, delivery/open/bounce/complaint/unsubscribe counts, waiting/stopped reasons, recent customer messages and a paginated credited-order ledger. Each order shows the customer, credited email, send/engagement/purchase times and a Shopify link. Buyer conversion is unique credited buyers divided by unique email recipients, not orders divided by messages. Global Analytics uses the same unique-customer calculation and sent-based engagement denominators.

Revenue retains the existing single winning email across campaigns and flows, recalculated using current open/click attribution settings. It is recorded gross order value before refunds/cancellations, not net revenue or proof of incremental sales. Click tracking remains deferred; an absent recorded click is not presented as proof nobody visited. Reports distinguish matching-checkout evidence and use of that flow's issued coupon from open-based credit. Those badges support already-credited orders and never add extra credit. Missing historical checkout details remain unknown. Compact ORDER records now retain a hashed checkout identity and normalized code list; later order updates fill missing evidence without rewriting original amounts, dates or identity. Legacy reports can read only the small needed fields from retained raw order events. No recipient HTML, full order copies, new customer tracking cookies or schema migration were added.

Durable restricted Welcome runs, as well as Cart tests and campaign tests, are excluded from customer reporting and cannot take sales credit from real messages. Welcome's coupon-free social step cannot establish coupon-email evidence. Canonical Shopify order IDs are counted once, currencies remain separate, and invalid/missing monetary values are consistently omitted across reports. Normal unsubscribe POSTs now record one message-linked UNSUBSCRIBED event while preserving immediate suppression and durable Shopify synchronization.

Validation: all 168 marketing tests pass, including 13 new isolated reporting cases for cross-flow/campaign credit, late engagement, repeated purchases/events, tests, cohorts, pagination, compact/legacy evidence, malformed money and repeated unsubscribe requests. TypeScript, changed-file lint, the production build and `marketing:flow-results:browser:test` pass. Real-browser fixtures cover desktop/390/320 widths, timestamps/evidence, pagination, period reset, failed refresh/retry and stale-response cancellation. Read-only production-data checks before deployment matched both flow reports to global Analytics (Welcome ~0.6s, Cart ~0.3s at that snapshot). No live email was sent and no flow, consent or sending switch was changed. At that check Welcome/customer sending were enabled and Cart was still paused; verify current state before any live action.

### Final delivery consent authorization — October 19, 2026

The user prioritized fixing the late-unsubscribe race and authorized the remaining changes needed for a working Abandoned Cart flow. `Delivery.beforeSend` now runs after asynchronous email-domain checks and body construction, immediately before the provider HTTP request. The worker uses `authorizeDelivery` to read current consent/suppression, audience eligibility, sending switches, flow/campaign status, unresolved Shopify events, and recipient identity in one local transaction. Cart also rechecks purchase, checkout ownership/activity/completion, restricted-test scope, step ordering, and current email sending hours. The message must still belong to the same SENDING claim timestamp. A blocked handoff preserves CANCELLED/PENDING/UNKNOWN ownership instead of overwriting it with a provider uncertainty error; authorization outages are known non-sends and retry safely. This common boundary protects queued customer flows and campaigns. Explicit staff previews, confirmation messages, and internal stock alerts retain their existing special eligibility rules. A request already handed to the provider cannot be recalled; this guard governs authorization before that handoff.

Stock cancellation now records a small `stockStoppedAt` marker on its run. Newer checkout activity can create a fresh attempt after unavailable items are replaced or restored, preserving cancelled history and completed-checkout protection. Older stock-stop records are recognized from their cancellation reason, and item context survives updates that omit line items. No consent is restored by re-entry; suppressions remain sticky. Cart configuration rejects total SMS/first/follow-up waits of 72 hours or more, matching the existing three-day inactivity lifetime. The wait editor states that lifetime and clarifies first versus follow-up timing. Quiet hours, spacing, purchase checks and other eligibility can still delay or stop a reminder.

The isolated marketing suite has 155 passing tests, including unsubscribe/suppression/pause/purchase during the final stock lookup, unsubscribe during DNS checks for Cart and campaigns, lost/replaced claims, safe authorization-error retries, stock re-entry with legacy/omitted item context, opt-out preservation, and delay validation. TypeScript, targeted lint, and production build checks pass. Tests use mocked providers and disposable databases. No live test email was sent. Keep Cart paused and SMS unconfigured until the user explicitly launches them.

### Abandoned Cart checkout lifecycle corrections — October 19, 2026

The user authorized fixing the remaining overlap, refill, unavailable-cart, late-consent, inactivity and overnight-send cases. Keep Cart paused; SMS is still unconfigured and the diagram layout is unchanged. One small `CART_ACTIVE` pointer per profile identifies the latest checkout. Newer checkout activity replaces older pending sequences; duplicate/out-of-order activity cannot steal ownership, and preparation rechecks ownership after Shopify calls. Cancelling an old attempt targets its exact stage keys so it cannot cancel a newer attempt for the same token. Empty carts stop recovery; a newer nonempty refill creates a separate attempt while preserving history and terminal completion protection.

The first email now waits for checkout inactivity, using the attempt's saved first-delay duration. Genuine updates move that inactivity deadline; the original `triggerAt` remains the purchase-check boundary within the attempt. The final email requires a successfully sent first email, then waits the full follow-up delay entered at that send. A queued-date change cannot bypass that stored wait. Missing consent/master-audience eligibility defers delivery within the existing three-day activity expiry; explicit opt-out or suppression stops the sequence. No consent is inferred or overridden.

Actual checkout variants are checked against Shopify immediately before preparation and again before sending, independently of recommendation count. All unavailable/deleted/unpublished items (or shipping-only items) stop the pending sequence; a partial cart with a purchasable item can continue. API failures and unidentified items defer rather than send. Legacy product-only context uses product availability until a newer webhook supplies exact variant IDs. The checks do not guarantee checkout success for every buyer-specific market/shipping/payment restriction, and inventory can change after any email is sent.

Email sending hours default to 9 a.m.–8 p.m. in a valid recorded customer timezone, with Pacific fallback. A collapsed **Email sending hours** section lets staff change the range, including all day. DST-aware deferral retains purchase, consent, expiry, ownership, and spacing checks at the next attempt. Existing copy/artwork, discount policy, shared snapshot storage, and the 16-hour marketing-email spacing rule remain in place. No migration is needed. The isolated marketing suite has 139 passing tests covering these cases; no real email or coupon was generated by those tests.

### Abandoned Cart launch hardening — October 18, 2026

The user authorized checkout/purchase fixes, deletion of old paused cart messages, more useful/consistent reporting, shared content storage, and removal of the stock-reservation claim. Leave the flow paused until the user launches it. SMS remains unconfigured; new enrollments use the email-only path, and an existing unavailable SMS step terminates without holding up email. The diagram was deliberately left unchanged at the user's request.

Completed checkout updates are terminal and cancel pending recovery. Small completion records also prevent an older incomplete webhook from reviving the same token. Order-created events mark their checkout token complete. New recovery attempts use checkout creation time; updates within an attempt do not shift its purchase-check boundary. Genuine stale-token re-entry retains the existing separate-attempt behavior. Versioned sends now expire the whole attempt after three days without checkout activity; purchase/completion checks also stop the whole pending attempt. Completion is rechecked after preparation.

`cart-storage.ts` stores immutable, shop-scoped `CART_CONFIG` and `CART_CONTENT` snapshots, plus deduplicated `CART_ASSET` uploads. Recipient messages and frozen `CART_READY` records retain references and small checkout/product/coupon overrides. Run rows retain a configuration reference and checkout context. Hash verification fails closed on damaged/missing snapshots. Legacy inline records remain readable. Deploy the updated app and scheduled worker before enabling Cart; old code cannot resolve these new cart references.

The production flow was verified paused, backed up outside Git, and its four old PENDING messages were deleted. All 35 other cart messages and their historical content/provider/timing records were retained. Existing storage was compacted: 15 run configurations, 35 messages, and 10 prepared emails. Serialized cart content fell from 1,878,275 to 93,374 bytes (95% reduction); this is not a claim that physical database usage fell by 95%. One copy of the uploaded artwork remains in shared cart storage. The saved first-email body also had the “We’re holding them…” paragraph removed; changing only defaults would not have updated that saved content.

Cart results and Analytics use the same current attribution calculation and sent-date cohort. Durable restricted cart tests are excluded from customer totals, activity and attribution even after test mode ends, so they cannot take credit from a real campaign. Results add unique bounce/complaint counts, the latest 25 credited orders with Shopify links, and the latest 25 timestamped customer messages. Rates use sent messages as their denominator. Opens can include privacy/bot activity; recorded gross revenue does not subtract refunds or prove incremental sales. Real checkout recovery and actual discount redemption still need the user's controlled live test; automated requests use isolated databases and mocked providers.

### Campaign storage correction — October 15, 2026

Campaign recipient rows now reference immutable, shop-scoped `CAMPAIGN_CONTENT` snapshots instead of repeating the full HTML/artwork JSON. Both scheduling modes, test campaigns, claims and retries use shared snapshots; legacy inline content is still readable. Snapshot hashes use canonical object key ordering to survive PostgreSQL JSONB round trips. Missing/damaged content blocks delivery. There is no schema migration. `npm run marketing:storage` provides table-size reporting and bounded dry-run/apply tools for existing campaign copies and DONE webhook bodies older than 30 days. Apply requires saved sending to be paused and no SENDING/UNKNOWN messages; it never runs automatically. See `docs/marketing-storage.md` for recovery, retention and deployment ordering.

Production was already offline during this work: PostgreSQL exhausted its 5 GB volume while inserting MarketingMessage campaign batches and then failed WAL recovery. Do not delete PostgreSQL/WAL files or run VACUUM FULL to recover a full disk. No production compaction/deletion was performed. The user authorized 10 GB storage, but Railway's signed-in dashboard showed Hobby's 5 GB cap. A Pro subscription upgrade ($20 minimum including usage) has **not** been approved; user questioned the plan requirement and requested the storage implementation fix instead. No subscription/volume changes were made. Popup activation remains unfinished: commit `288ac26` set seven-day dismissal and prepared draft theme `188341125346`; main theme `187823915234` remains unchanged pending database recovery and successful deployment.

### Expired order-update identity conflicts — September 29, 2026

Shopify read-only verification of order #40318 found an order contact email, an email-less linked customer, and a separate subscribed customer created the next day. Its explicit September 25 delivery tag was past. `orders/updated` identity conflicts can now complete with an audit when the reminder time from the saved delivery-flow schedule has expired. No profiles or consent are joined. Only expired pending notices are cancelled; future notices survive an older expired update. Future tagged conflicts, invalid/missing schedule configuration, and conflicted order creation remain held. Settings' **Recheck order updates** includes expired conflicts and shows retained skipped-order audit history. The fix was tested with 12 repeated updates, replay, consent preservation, no provider sends, and future-notice protection. Production processing requires deployment and the normal worker/manual recheck; no live events were processed while implementing this change.

### Branded unsubscribe and Shopify opt-out sync — September 23, 2026

Customer email unsubscribe POSTs now suppress Reef Ops immediately and durably queue a matching Shopify customer email-consent update. The request tries Shopify immediately; the marketing worker retries failures with backoff even while sending is paused. Shopify lookup requires one exact email match, and success requires Shopify to return `UNSUBSCRIBED`. Repeated POSTs are safe. SMS unsubscribe behavior remains local and does not alter Shopify email consent. The customer page has no dashboard navigation, uses no external assets, and has no-referrer/no-index headers. `MARKETING_UNSUBSCRIBE_ORIGIN` can point all future customer email links and List-Unsubscribe headers to a branded HTTPS hostname; the proxy serves only `/api/marketing/unsubscribe` on that hostname and returns 404 for all other routes. Existing links on the app hostname continue working.

Production setup remains incomplete: the installed Shopify app has `read_customers` but lacks the `write_customers` scope required by `customerEmailMarketingConsentUpdate`. Railway has reserved `unsubscribe.coralsanonymous.com`, but its DNS CNAME `unsubscribe` → `b65fczdq.up.railway.app` is not yet published, so do **not** set `MARKETING_UNSUBSCRIBE_ORIGIN` until Railway reports a valid certificate and a live HTTPS check passes. `email.coralsanonymous.com` is already a SendGrid CNAME and was deliberately left untouched. Once the scope and DNS are ready, set `MARKETING_UNSUBSCRIBE_ORIGIN=https://unsubscribe.coralsanonymous.com`, test the branded URL and host isolation, and reconcile the one pre-existing Reef Ops unsubscribe-link opt-out with Shopify. No customer consent, current sending restriction, or live email was changed while preparing this code.

### Final Welcome social email — September 23, 2026

The fourth Welcome Series email now follows the supplied Klaviyo social-email screenshot: shared large logo, three editable navigation links, Instagram gradient and Facebook blue panels with editable card copy and handles, a divider, and six products in a three-column desktop grid. The shared blue “Thank you for your business” footer remains intact. The panels use hosted PNG assets for reliable email rendering. The social grid uses the same validated Shopify product-feed selector as campaigns, defaulting to the six newest eligible products; feed, sort, count, product preview, image width, and button styling are editable in Layout. At delivery preparation, the latest Shopify products replace editor placeholders and preparation fails for retry if the feed is unavailable or empty. Saved Welcome social copy survives the layout upgrade. The grid stacks on mobile and was visually checked at 600px and 375px with no horizontal overflow. The marketing test suite (100 tests), TypeScript, targeted ESLint, and production build check pass. No live email was sent.

### Welcome reminder emails — September 23, 2026

The second and third Welcome Series emails now use a shared 500×200 crisp clownfish/coral banner (`public/welcome-reminder-banner.png`) modeled on the supplied Klaviyo screenshots, with live editable message text over the blank speech bubble. Their coupon heading, code pill, orange CTA, and compact spacing match the references; the third email adds an orange expiry line. `{{ coupon_time_left }}` resolves to the real assigned coupon's remaining days at preparation, so the visible wording cannot claim a fixed seven days when the actual expiration differs. After review, the generated gray image placeholder was removed; an image area appears only when staff explicitly upload an optional reminder image in Artwork. The shared logo now appears above all three illustrated Welcome emails, and the reminder bubble text is centered within the white space at desktop and mobile sizes. Saved customized body copy and artwork are preserved by the Welcome draft upgrade. The shared blue “Thank you for your business” footer remains unchanged, as do scheduling, coupon assignment, eligibility, and send guards.


### B2B welcome spacing — September 23, 2026

The B2B Wholesale layout now gives plain rich-editor paragraphs a compact 10px bottom margin and 1.45 line height, removes empty spacer paragraphs, and tightens default lists. Explicitly styled paragraphs and full-layout custom HTML retain their authored spacing. The plain-text fallback is rendered as paragraphs using the same spacing. This brings the three wholesale-benefit lines and sign-off closer to the supplied Klaviyo reference without changing saved wording, the heading, greeting, CTA, or shared footer. A desktop render was visually reviewed; marketing tests cover compact defaults and preservation of explicit styles.

### Abandoned-cart email styling — September 23, 2026

The Cart Recovery visual layout now follows the supplied Klaviyo first-email screenshot: a centered 400px, 500px-tall ocean-texture panel over white-to-aqua side gutters, 32px Georgia-style bold italic outlined copy, and a separate aqua band with a 234px white pill CTA. The background is a newly generated clean texture based on the screenshot, optimized as `public/cart-ocean-texture.jpg` (about 82 KB); it is not a recovered Klaviyo source asset. The live heading and message remain editable text. The shared Layout tab exposes the default-texture toggle, lettering size, band color, and button width; the Artwork tab's Hero upload overrides the texture. Mobile preview uses 28px text in a 450px-high panel, with no horizontal overflow at 320px. The shared renderer applies the same layout to previews, tests, and delivery. Existing saved cart content is preserved.

### Campaign product feeds — September 22, 2026

Campaign Sale product grids now support named dynamic Shopify feeds as well as manual products. New campaign drafts reproduce the three supplied Klaviyo selections: `anniversarysalesale` matches any of A50/A55/A60/A65, selects six products in random order; `newnewdiscount` matches any of AW50/AW55/AW60/AW65, selects the newest twelve; `newnew1` selects the newest twelve eligible products across all categories. Tag matching is case-insensitive and OR-based. `DONT DISCOUNT`, A70/AW70, and ASALE are not included because they were absent from the actual feed-selection summaries the user chose as the source of truth.

The shared editor shows the feed definition, slot count, and a refreshable Shopify preview. Feed previews do not replace the saved rule. At campaign delivery preparation, Reef Ops queries active Online Store products, rejects products without an available variant, resolves every dynamic grid, and stores a durable campaign-level snapshot before recipient messages are sent. Random selection is deterministic per campaign so every recipient and every 500-profile expansion page receives the same products; refreshing a draft preview uses a new seed. Shopify failures leave the campaign scheduled for retry and record the feed error rather than sending an empty grid. Existing manual campaign grids continue to work.

Follow-up: the first preset's display name is now **Sale product feed** because the promotion name changes regularly; its stable key and A50/A55/A60/A65 behavior remain compatible with saved drafts. Product preview now queries each configured Shopify feed directly instead of scanning the entire catalog, and the production-credential smoke check returned 6/12/12 products. The editor also handles non-JSON upstream failures with a readable retry message. All campaign Layout groups—including the visual preset, header links, banner, email sections, individual grids, and design controls—start collapsed to reduce scrolling.

Campaign structure was then corrected against the complete received-email screenshots: sale feed (6), new-discount feed (12), green full-width SHOP NOW button, newest-products feed (12), editable Shop app banner, editable purple Shop Pay banner, then the existing black social/unsubscribe footer. Generic full-width banner blocks support text, highlighted text, destination, colors, border, and an optional highlight pill. Drafts that still contain the untouched four-section scaffold are upgraded in the editor using their existing grids/button; sent campaigns are not rewritten.

Each dynamic campaign product grid now has its own editable product count (1–40) and order. Orders include random, newest, oldest, recent best sellers, recent most viewed, price low/high, and product name A–Z/Z–A. Best-selling and most-viewed use Reef Ops' recorded three-day commerce activity. The same saved count and order drive editor previews, test sends, and scheduled delivery; changing either clears a stale preview until it is refreshed.

Campaign Design now exposes logo width directly (180–560 px). On mobile, each campaign product occupies its own row while its image retains the chosen default/per-product pixel width; the mobile stylesheet no longer expands that image to nearly the full screen. Desktop keeps the two-column grid. The same product image width is visible in desktop/mobile preview, test messages, and delivery; existing per-product width overrides still take precedence over the grid default.

The universal Footer tab now accepts optional Instagram and Facebook icon uploads in addition to their destination links. Custom square icons render at 32 px across campaign, flow, and template footers and become shared branding defaults for future emails. With no custom image, the existing built-in symbol remains. Uploaded data images are converted to inline email attachments during delivery for client compatibility.

Footer copyright is now universal and editable. Every layout, including Campaign Sale and the B2B-style 24-hour notice, uses the same copyright text and visibility controls. The default supports dynamic `{{ year }}` and `{{ organization }}` placeholders; staff can change the line or hide it per email. Campaign Sale also honors the shared footer heading and footer artwork fields instead of silently omitting them.

The email-copy audit now exposes layout-generated customer wording through the universal editor. Headings, preview text, message HTML, CTA labels, coupon headings/terms/expiration wording and fallback, welcome-banner greeting/message, welcome social-card labels/handles/messages, footer copy, and unsubscribe-link text are editable. Campaign navigation, banners, grids, product fields, and buttons remain editable in Layout. First-name personalization works in subjects, preview text, headings, and message copy using `{{ first_name|default:"Aloha" }}`. The untouched 24-hour notice heading is upgraded to that token at editor and delivery validation time, while a staff-customized heading is preserved. Its “Your order is shipping out tomorrow at 8AM PST!” sentence is the first editable paragraph in Message. Missing product artwork now falls back to the editable product title rather than injecting an inaccessible “Product image” phrase.

The B2B-style layout's formerly implicit first-line greeting is now an editable **Intro line**. Legacy B2B emails retain their greeting, while the 24-hour notice explicitly leaves this field blank so its shipping sentence appears only once from Message. Existing saved 24-hour defaults are corrected in the editor and at delivery validation without overwriting custom copy.

A follow-up audit rendered all ten saved flow email paths: the 24-hour notice, four Welcome messages, the initial and both branched Abandoned Cart messages, B2B Welcome, and Low Stock. No message-copy phrase appears more than once. The formerly hardcoded footer **Follow Us** label is now an editable Social heading, every layout's default unsubscribe introduction is visible in Footer and may be cleared, and the Standard header uses the editable organization name from Settings. Empty editable labels stay empty instead of silently reverting to generated wording. Missing product artwork is now a blank visual placeholder, so product names appear only once. Automated coverage renders Standard, B2B, Cart Recovery, Welcome, Welcome Social, and Campaign Sale layouts with customized and cleared controls.

Footer background color is a universal per-email control in the shared Footer tab. Existing layouts retain their prior defaults until changed: Standard white, B2B/24-hour navy, Cart Recovery teal, Welcome light gray, and Campaign Sale black. The saved color drives editor previews, test emails, flow delivery, templates, and campaigns; staff may restore the current layout's default with one button.

The shared Footer tab also has a **Show social media in footer** control. It defaults on to preserve existing emails. Turning it off hides the social heading, links, and icons in previews, tests, and delivered messages while retaining the saved social content so it returns unchanged if re-enabled. This footer control does not remove a Welcome Social email's main social-content section.

### Campaign sale email builder — September 22, 2026

New campaign drafts now start with a reusable, email-safe sale layout based on the customer-received Corals Anonymous campaigns: shared logo, up to five header links, a linked full-width banner, ordered product-grid and full-width CTA sections, and the existing shared footer. Each product independently stores its image URL, title, destination, sale and compare-at prices, button label, field visibility, and image width. Global controls cover safe font stacks, alignment, spacing, backgrounds, price/button colors, sizes, and rounding. Sections and products can be added, removed, and reordered; desktop grids stack on narrow email clients. Saved templates, campaign duplication, preview, test send, delivery, and plain-text fallback all use the same validated content model. Existing generic campaigns remain readable and are not silently converted.

Campaign cards now include **View email** for read-only inspection of drafts, scheduled, sending, sent, cancelled, and failed campaigns. New sends still use the existing campaign consent, audience, suppression, Smart Sending, scheduling, attribution, and provider safeguards. Verification: 82 marketing tests, TypeScript, targeted ESLint, and the isolated campaign browser suite pass. Browser screenshots were reviewed at desktop, a 375px email preview, and a 390px editor viewport. No real email was sent and no production build was run.

Follow-up: the shared editor now separates an email's visual `layout` from its behavioral `template`. Every flow, campaign, reusable template, and low-stock email opens the same Layout tab and can select Standard, B2B Wholesale, Cart Recovery, Welcome Offer, Welcome Social, or Campaign Sale presentation. Switching presentation does not change the saved trigger, delay, audience, coupon behavior, checkout link, or dynamic products. Campaign Sale presentation renders required flow copy, personal coupon, CTA, and dynamic product feed before optional manual campaign sections. Restoring the original layout removes only the visual override. Coverage verifies a B2B flow switching to Campaign Sale while retaining its B2B template, Welcome coupon content in Campaign Sale, and cart products in Welcome presentation. Verification now passes 84 marketing tests, TypeScript, targeted ESLint, both real-browser editor suites, and narrow layouts.

### Consent precedence and verified-history repair — September 21, 2026

Confirmed the user's email consent was overwritten by `klaviyo:api` NEVER_SUBSCRIBED despite accepted Shopify and storefront signup evidence. `consent()` now treats NEVER_SUBSCRIBED as absence of evidence: it cannot overwrite an existing decision. Explicit subscription can replace an absence snapshot even when the snapshot has a later timestamp. Ignored updates preserve the current source, reason, and timestamp; genuine opt-outs/suppressions remain sticky. Undated imported absence uses an unknown-date sentinel rather than import time, shown as Date not provided in the profile. Profiles now identify Klaviyo as the consent source; ignored activity explains the reason.

Migration `20260922010000_repair_imported_consent` restores only unsuppressed EMAIL rows currently marked NEVER_SUBSCRIBED from Klaviyo with an accepted prior Shopify/storefront signup event and no recorded opt-out/bounce/complaint/suppression evidence. It preserves the original source/date and writes CONSENT_RECONCILED audit events; it neither creates enrollments nor revives cancelled messages. Production read-only preflight found 22 candidates. Current pending messages on restored profiles become eligible for normal checks. All 80 marketing tests, TypeScript, and targeted lint pass. Shopify webhooks remain queued/retried through the existing worker; this does not promise instantaneous synchronization or clear existing suppressions when Shopify says subscribed.

### Profile drawer readability — September 21, 2026

Follow-up after user visual feedback: the profile drawer now uses a gray canvas, white section panels, teal active-flow headers, blue message-history headers and scheduled rows, green sent rows, amber failed/uncertain rows, and neutral cancelled rows. Status text remains visible so color is supplemental. Selected filters use a solid blue background. Overview sections have tinted header bands. Desktop and 320px screenshots reviewed; browser suite, TypeScript and targeted lint passed. Presentation only.

Overview now summarizes active flows, upcoming messages, and messages needing review, with a direct link to Messages. Full flow history no longer crowds out consent, lists/tags, and profile dates. Messages keeps the next step visible on active runs, collapses run details and previous runs, uses compact status filters, and places existing test-send/cancel controls behind each message's **Message actions** disclosure. Historical run reasons remain available when expanded. Typography, secondary text contrast, and narrow-screen stacking were refined using NN/g progressive-disclosure and scanning guidance. No delivery, consent, or enrollment behavior changed. TypeScript, targeted ESLint, and the isolated Audiences browser suite pass, including disclosure behavior, existing test actions, focus restoration, and 320/390px layouts. No live messages were sent.

**Snapshot date: September 10, 2026 (America/Los_Angeles).**  
**Application code baseline: `2769e48` on `main`, pushed to `origin/main`.**  
This document was written immediately afterward to continue the work from another Codex account. It is a working-context handoff, not a claim that every flow is live or fully accepted.

## 1. Start here in the new account

Open the same local project:
`C:\Users\GuestUser\Documents\GitHub\reef-ops-dashboard`

Read, in this order:
1. This document.
2. Root `AGENTS.md`.
3. Relevant sections of `docs/our-klaviyo.md`.
4. Actual implementation and tests for the next requested change.

Run `git status --short` and `git log -8 --oneline` before editing. Read current saved flow settings before proposing live actions; the runtime snapshot below is based on prior user reports, not a fresh production database audit.

**Leave the untracked `reef-ops-checkout-protection/` folder untouched.** It is unrelated work, present throughout recent changes. Do not stage, delete, move, reset, or overwrite it.

### Ready-to-paste starting prompt

> Read docs/REEF-OPS-HANDOFF.md and AGENTS.md thoroughly, then inspect the current repository state. Continue our Our Klaviyo work using the handoff as prior context. Preserve the shared email architecture, user-friendly flow diagrams, saved copy/artwork, and existing safety controls. Low-stock work, SMS enhancements, and exact email appearance are paused. Abandoned Cart remains a controlled test, not an approved full customer cutover. Tell me what is implemented, what is verified, and what remains before making further changes. Do not enable unrestricted sending or send real messages merely to resume this task.

### What switching accounts does and does not preserve

- The local repository and files are on this computer and remain accessible under the same Windows user. The code is also pushed to GitHub.
- A new task can read this document, checked-in docs, source, tests, and preserved reference screenshots.
- The original chat transcript, tool state, browser sessions, account plugins, connected-service permissions, and Codex settings are not guaranteed to transfer.
- Reauthenticate services if needed. Do not copy account authentication tokens into the repository.
- On another computer, clone the repository and separately restore authorized local/deployment configuration. No secrets are included in this handoff.
- Do not assume a shared conversation link is an executable task migration or that the other account has a particular usage allocation.

## 2. User intent and working preferences

The user is rebuilding selected Klaviyo workflows inside the Corals Anonymous Reef Ops dashboard, under **Our Klaviyo**. The goal is familiar, intuitive operation with closely matching behavior, not a new backend for every email.

Persist these preferences across iterations:
- Use the B2B welcome flow's clean, vertical, clickable schematic as the common flow-editor pattern. Avoid large forms with numbered bubble sections as the main flow screen.
- Clicking a step opens focused settings. Dialogs should be centered, keyboard accessible, and usable on narrow screens; the old top-left modal was explicitly disliked.
- Every email uses a consistent rich editor and desktop/mobile preview. Templates and allowed controls can differ by flow/block, but the content model, rendering, validation, and delivery must be shared.
- Preserve saved subjects, copy, custom HTML, logos, uploaded artwork, footer fields, browser drafts, and reviewed configuration. Deployments must not reset content.
- Recreate original Klaviyo appearance as closely as practical. Exact artwork/layout refinement is deferred; the user said the received first cart email looks good.
- Staff should see useful customer state: flow participation, last sent step, upcoming step, skipped/stopped reasons, failures, and uncertainty.
- Avoid unnecessary jargon, raw JSON editors, repeated permission questions, and redundant infrastructure.
- The user dislikes multi-day manual test cycles. Prefer meaningful automated verification with accelerated test timestamps; explain what those tests establish and what still needs a live check.
- Act on requested reversible implementation work. Recent development was committed and pushed to main. Do not interpret this as blanket permission to send to customers, change subscriptions, remove test restrictions, or cut over live flows.
- No subagents were used or requested for the latest work.

## 3. Project and environment

| Item | Value |
| --- | --- |
| Repository | reef-ops-dashboard |
| Local directory | C:\Users\GuestUser\Documents\GitHub\reef-ops-dashboard |
| Remote | https://github.com/jbanaqa/reef-ops-dashboard.git |
| Branch | main |
| Deployed app | https://reef-ops-dashboard-production.up.railway.app/ |
| Storefront | https://coralsanonymous.com |
| Shopify shop | corals-anonymous.myshopify.com |
| Framework | Next.js 16.3.4 App Router, React 19.2.4 |
| Database layer | Prisma 7.8, PostgreSQL adapter |
| Email adapter | Resend |
| SMS | Gateway contract exists; carrier/provider rollout not verified |
| User timezone | America/Los_Angeles |

Root AGENTS.md warns that this Next version has breaking changes. **Read the relevant guide in `node_modules/next/dist/docs/` before writing framework code.** Documentation filenames use `.md`, not `.mdx`; for example:
`node_modules/next/dist/docs/01-app/03-api-reference/01-directives/use-client.md`.

### Terminal fallback that worked in this session

PowerShell exec previously failed with Windows OS error 1392. Do not assume the repository is damaged. Node REPL filesystem and child-process APIs worked reliably.

Discover a tool named like `mcp__node_repl__js`. In its persistent JavaScript session:
```js
var fs = await import("node:fs/promises");
var cp = await import("node:child_process");
var root = nodeRepl.cwd;
var nodeBin = "C:/Program Files/nodejs/node.exe";
nodeRepl.write(cp.spawnSync("git", ["status", "--short"], {
  cwd: root, encoding: "utf8", windowsHide: true
}).stdout);
```
Use `fs.readFile`/`fs.writeFile` and structured argument arrays. For long tests/builds, spawn a process and collect stdout/stderr into a persistent object, then poll it. Do not interpolate secrets into command strings. Use hidden Windows processes.

## 4. Current live-testing snapshot — verify before acting

These are user-observed results and previously saved settings, not an assertion that the deployment has not changed since:

- Abandoned Cart was configured as an **enabled, reviewed, account-restricted email test** for `jadenbanawa@gmail.com`.
- Global sending and Shopify ingestion were enabled sufficiently for that controlled test to work. Check current settings rather than changing them blindly.
- The user confirmed Shopify checkout-started and checkout-updated events appeared in the profile.
- The user confirmed the Shopify custom pixel eventually worked after CORS fixes.
- Klaviyo history import screenshot: **29,598 events processed; 2,197 ignored** because product, customer, or date data was incomplete. Those ignored records have not been individually audited.
- Product preview returned four available products. Shipping Protection was initially included; it is now excluded. Shipping Box is now excluded too.
- The user successfully received the first actual cart email using the profile's early-send control and liked its appearance.
- The user tried the discount follow-up immediately afterward. It was **CANCELLED/skipped** with “Skipped: recently received email (16 hours).” This is expected Smart Sending behavior.
- That cancelled message will not automatically retry when 16 hours pass. Do not tell the user it is merely delayed.
- The skipped follow-up did **not** prove real coupon creation/redemption.
- The user planned to let a natural scheduled test run over the following days. Its outcome has not yet been reported.
- Do not assume the equivalent Klaviyo flow has been drafted. Before unrestricted Reef Ops rollout, inspect/coordinate the old flow to avoid duplicate sends.
- Low-stock work was explicitly paused because the user did not have access to the staff recipient's phone/email for testing.

## 5. Implemented changes and commits

| Commit | Change |
| --- | --- |
| ac4c199 | Initial versioned abandoned-cart implementation |
| 42c0427 | History imports, recommendations, scheduling edits, reporting |
| cc65b39 | Initial Shopify sandbox pixel CORS correction |
| 87972aa | Decoupled null-origin pixel ingestion from signup-origin configuration |
| 09e2060 | Excluded Shipping Protection recommendations |
| 75e11a3 | Account-restricted abandoned-cart email test mode |
| 68b58f0 | Per-message “Send this step now” for eligible restricted test messages |
| aeffced | Shared campaign/template/flow email editing and per-email address visibility |
| 2769e48 | Audience flow progress and Shipping Box recommendation exclusion |

Latest application changes were committed and pushed. A successful push is not itself proof that Railway finished deploying; confirm deployment if investigating a stale UI.

## 6. Abandoned Cart: original reference behavior

The user supplied the original configuration screenshots, preserved in `docs/handoff-assets/`.

Sequence:
1. **Checkout Started** trigger. Re-entry allowed.
2. No trigger filters.
3. Profile filter: **Placed Order zero times since starting this flow**.
4. Conditional split: Checkout Started at least once in the last **3 days**. No branch ends.
5. SMS eligibility split: can receive text message marketing.
6. Eligible SMS branch waits **30 minutes**, then sends text #1; no-SMS branch bypasses that delay.
7. Branches merge; wait **3 hours**.
8. Send **Email #1: Soft Push**.
9. Wait **1 day**.
10. Split: Placed Order at least once in the last **2 weeks**.
11. Yes: **Email #2: Another Soft Push**.
12. No: **Email #2: Discount Offer**.
13. End.

Distinguish historical-purchaser branching from cancellation: an order before this checkout can select the reminder branch; an order after checkout stops remaining cart reminders.

Settings:
- Email Smart Sending: skip if emailed within **16 hours**.
- SMS Smart Sending: skip recent campaign or flow texts within **24 hours**.
- SMS quiet hours: **8 p.m.–11 a.m.**
- UTM tracking was off in supplied screenshots.
- Messages were marketing, not marked transactional.
- Actual recovery destinations are `{{ checkout_url }}`; visible/example link was coralsanonymous.com/cart.

Discount:
- Klaviyo coupon definition `Abandon_Cart10`.
- Prefix `AC300-`.
- 10% off entire order, no minimum.
- No product/order/shipping discount combinations.
- Active at send time, expires after one year.
- Implementation uses unique, single-use Shopify codes.

Product feed, verbatim user explanation:
> Show products from All categories. Show products a customer has added to cart. If we run out of products added to cart, show both best-selling and most viewed products over the last 3 days.

Exact feed ranking is not claimed to match Klaviyo's proprietary algorithm.

## 7. Abandoned Cart: actual Reef Ops implementation

### Enrollment, waits, and branches

- `CartConfig` is version 1, with productCount and optional testEmail.
- Identified, trusted Shopify checkouts enroll once per active checkout attempt. Different checkout tokens can re-enter immediately. If Shopify reuses the same token, activity within three days updates the active attempt without restarting it; activity after more than three days creates a new attempt while preserving the completed attempt in history.
- Anonymous/unidentified observations alone cannot enroll a customer.
- The triggering/recent checkout must be within the three-day window.
- Actual checkout URL and product information are carried in a durable CART_RUN resource.
- Checkout updates refresh items/link; empty checkout updates cancel pending reminders.
- Normal SMS branch is sequential. Restricted email test mode bypasses SMS without changing consent.
- First-email default is 180 minutes on the email-only path. Following wait is 1440 minutes after first sent/skipped terminal step.
- Existing entered waits retain their deadlines. Later waits use the current saved delay when they start.
- Waiting versioned cart messages use updated saved copy when first prepared. Already prepared retry content stays frozen.
- The final branch is selected at send preparation using recent order history. A queued generic follow-up is not proof that a discount branch has already been selected.
- Local purchase state and authoritative Shopify order lookup are checked. Lookup failures defer sending.
- Purchases after checkout cancel remaining reminders.
- Terminal failure/skipping can advance a subsequent wait. UNKNOWN delivery holds the sequence for reconciliation.

### Recommendations

- Current checkout items and identified cart history from the last 90 days first.
- Remaining slots alternate recorded best sellers and most viewed products from the last 3 days.
- Four products by default; editable upper bound **12**, lower bound 0.
- Remove duplicates, unpublished/inactive/out-of-stock products.
- Exclude titles matching Shipping Protection or Shipping Box/Shipping Boxes (including space/hyphen separators).
- Backfill from later eligible candidates; do not let excluded products consume the count.
- This is an email recommendation filter. It does **not** remove necessary shipping products from the actual Shopify checkout.
- Query Shopify for current availability, prices, URLs, and images.
- Historical ranking uses keyset pagination and a bounded query deadline rather than silently truncating at 10,000 events.
- Shopify availability requests batch candidates in groups of 100.
- Native/imported popularity cutoffs avoid overlap after a completed history snapshot.
- If insufficient eligible products exist, render fewer; do not invent unrelated static replacements.
- Preview customer products and real sends use the same selection logic.

### Coupon preparation and delivery

- Generate a random code per message, save it before remote creation, then create/lookup a Shopify basic discount.
- Prefix AC300-, 10% all items, one use, no combinations, expiry one calendar year.
- Retry lookup reuses the same code after a lost response.
- Do not send if product/coupon/order preparation fails.
- Provider idempotency and frozen prepared content prevent routine duplicate sends.
- Editor “Send test” uses sample products and a **non-redeemable preview coupon**.
- Real coupon redemption is still unverified by the user's live test.

## 8. Three different testing controls — do not confuse them

| Control | What it does | What it does not prove |
| --- | --- | --- |
| Email editor → Send test | Sends current preview to the address entered in the editor | Enrollment, real branch selection, actual coupon redemption, natural schedule |
| Profile → Messages → Send this step now | Advances only one eligible restricted cart message's wait and runs its real send checks | It does not bypass Smart Sending, consent, purchases, or uncertain-delivery controls |
| Scheduled worker / Run delivery now | Processes eligible due messages through normal checks | A manual invocation alone does not prove the automatic scheduler will run later |

Early-send requirements:
- Staff-authenticated request.
- Correct profile/message relationship and shop.
- Current saved restricted test email must match both profile and run.
- Versioned cart EMAIL, PENDING, never attempted, first/final stage.
- Flow enabled and reviewed; global sending/ingestion/migration/email setup ready.
- Shopify inbox drained.
- Final button remains disabled until first step has sent or been cancelled/skipped.
- Only selected dueAt/CART_WAIT changes; audit event CART_TEST_SEND_REQUESTED is recorded.
- `runMarketing(messageId)` limits execution to that message, not other customers/campaigns/stock checks.
- Completed/attempted/wrong-profile/non-test messages cannot be resent this way.
- A first email followed immediately by early-send final can be skipped under the **16-hour rule**. This is expected.
- Do not delete send history, spoof production timestamps, or clear suppression to make a manual test pass.
- A future explicitly requested accelerated live test feature would need clear internal-only isolation; it has not been implemented.

## 9. Shared email infrastructure and address preference

Already shared backend:
- `Content`, `content()`, sanitization and `render()` in rules.ts.
- `emailBody()` in delivery.ts produces HTML/plain text and inline artwork attachments.
- Delivery worker/provider adapter shared across flows/campaigns.
- Layout values: standard, b2b-wholesale, cart-recovery.
- Flow logic supplies products, personalization, checkout URL and coupon, not a separate email backend.

Current UI:
- Flow emails, campaign drafts, and reusable templates use `EmailDesigner`.
- Rich copy/HTML editing, shared responsive `EmailPreview`, subject/preview, CTA, applicable artwork, footer, and test controls.
- Campaign/template product-card editing is in the shared designer.
- Templates have a read-only preview subject; campaigns own actual subject.
- Contextual back label: flow, campaign, templates.
- Low-stock uses the same designer with simplified token copy. Shared footer settings persist in optional StockConfig.emailContent; old configurations still load.

**User-requested address setting:**
- Footer → **Show business address in this email**.
- Shared boolean `showPostalAddress`.
- Defaults false for new and old content without an explicit true.
- Applies to HTML and plain text.
- Organization name and unsubscribe remain.
- Configured business address is not erased; readiness still requires it.
- UI warns to turn it on before customer marketing sends.
- The user was told a valid postal address is required for commercial marketing (qualifying PO box/private mailbox can be used); they accepted this.
- Current implementation does not separately enforce visibility at live send time. Do not claim it does. Restore visibility before unrestricted marketing rollout.
- Scope is Our Klaviyo-generated emails, not every unrelated email system in the repository.

## 10. Audience profile flow progress

Added in 2769e48 under profile **Overview** and **Messages**:
- Flow display name and entry timestamp.
- Sent/pending/skipped/failed counts.
- Last sent step and subject/time.
- Next step and current due timestamp.
- Pending follow-up says reminder/discount is chosen at send time.
- Waiting, awaiting send checks, sending, flow paused, delivery needs review, stopped after purchase, finished with errors/skips, scheduled steps completed.
- Recorded errors/cancellation reasons visible.
- Global sending-off note for active jobs.
- Sent means provider accepted, not inbox arrival/read confirmation.

Implementation:
- Pure projection `lib/marketing/flow-progress.ts`.
- Groups versioned cart checkouts separately, including re-entry.
- Other flow messages are grouped by flow key; not a general per-enrollment engine for every possible future flow.
- contactDetails combines latest 100 messages with up to 500 active flow messages, deduplicates, labels limited history.
- Counts can omit older completed steps when history is capped.
- This shows recorded jobs, not every hypothetical eligibility state before any message exists.
- It is read-only and does not change enrollment or scheduling.
- Existing raw message history and events remain available.

## 11. Low Stock / T5: explicitly paused

Original architecture:
- Shopify Flow trigger: product variant inventory quantity changed.
- Condition: product in T5 Tank collection 488202338530 AND inventory < 5.
- Shopify Flow itself sent the internal email.
- Then it used Klaviyo Track an Event named Low Stock Alert for Russell's SMS.

Recipient already configured in existing code:
- russellvinson7@gmail.com
- +1 (657) 345-0924
- America/Los_Angeles, explicitly confirmed by user.

User's desired future architecture:
- Keep **Shopify Flow sending the internal email**.
- Send the event to Reef Ops instead of Klaviyo for subsequent handling.
- This was discussed because of Gmail Promotions concerns.
- **Do not claim that Shopify-Flow-email/Reef-event integration is completed.** Current stock module has its own polling/shared delivery path.

Current stock logic:
- Poll selected collection's tracked variants.
- First observation establishes baseline; no alert for all already-low stock.
- One alert per observed crossing below threshold.
- Re-arm after observed recovery to 5+.
- Recovery cancels unsent alerts.
- Preview uses draft config without queuing; saved check can queue, regular worker can later deliver.
- Staff email does not subscribe recipient to marketing; suppressions still respected.
- SMS needs gateway and explicit staff permission confirmation.
- Polling can miss a drop/recovery entirely between checks.
- Resume only when user chooses and staff testing is available. Preserve shared UI improvements meanwhile.

## 12. B2B and other flows

- B2B welcome is the established UI/design reference and was previously developed/tested.
- One welcome per profile on trusted Shopify b2b tag entry; imports do not enroll.
- Current email consent and b2b tag are rechecked before send.
- Late consent can resume an existing eligible enrollment; repeated events should not duplicate sends.
- Do not reset its copy/artwork or change live enablement while working on cart.
- Welcome series and delivery upsell have infrastructure/scaffolds but are not fully audited replicas of their original Klaviyo flows.
- Delivery upsell needs a trusted expected-delivery source.
- General marketing SMS and exact visual matching are deferred.
- Do not claim all five listed flows have reached the same acceptance level.

## 13. Shopify pixel, events, and imports

### Pixel issue already fixed

Failure seen: browser preflight from Origin null was rejected, first with a mismatched storefront origin and then a missing allow-origin header.

Current endpoint:
- `/api/marketing/storefront`.
- Literal Origin null supports only anonymous PRODUCT_VIEWED, ADDED_TO_CART, CHECKOUT_STARTED event actions.
- Reflect allowed origin for preflight/POST; never trust null as identity.
- Signup, SMS consent, sessions, and configuration remain restricted to configured real storefront origin.
- Null-origin event support does not depend on MARKETING_STOREFRONT_ORIGIN being set.
- Rate limiting, size limits, event validation/deduplication and ingest switch remain.
- User confirmed the pixel worked after server fixes.
- Do not “fix” this by allowing arbitrary origins/actions or claiming anonymous events establish customer consent.

Pixel source: `shopify/reef-marketing-custom-pixel.js`. Download control fills in public deployment URL. Respect customer privacy settings. A failed product-view connection is not automatically caused by unfinished Klaviyo import.

### History import

- `cart-history.ts`, staff-triggered batches, durable progress/lease, pause/resume.
- KLAVIYO_PRIVATE_API_KEY scopes events:read, metrics:read, profiles:read, and lists:read for both history and audience migration tools.
- Checkout Started/Added to Cart: 90 days.
- Viewed Product/Ordered Product: 3 days.
- Received Email: 2 days.
- Read-only toward Klaviyo; no enrollment, profile creation, consent mutation or send.
- Deduplicated IDs, restricted API pagination origin, incremental refresh overlap.
- Imported email receipts count toward 16-hour Smart Sending.
- It is a snapshot, not continuous Klaviyo synchronization.
- Refresh after drafting original Klaviyo flow and before cutover.
- User-reported 29,598 processed and 2,197 ignored are not counts of successfully enrolled customers or sent emails.

### Audience backfill

- Settings → Advanced now has a staff-started, resumable Klaviyo audience backfill.
- It requires `KLAVIYO_PRIVATE_API_KEY` with `profiles:read` and `lists:read`.
- It imports profile identity, explicit email/SMS consent evidence, global suppressions, timezone, Klaviyo list membership, and an explicit Shopify Tags profile property when Klaviyo supplies one.
- For email profiles, Shopify's existing phone remains authoritative; Klaviyo phone identity is used for phone-only profiles. This avoids rejecting valid email consent because Klaviyo retained an older phone number.
- It does not infer consent from list membership or `can_receive_*`. List-specific suppression removes only that imported list membership.
- The UI shows profile/list progress, suppressions, skipped identities, and a bounded list of row conflicts. It can pause after the current API page and resume from durable state.
- It does not enroll historical Welcome or B2B flows, send messages, or alter Klaviyo. Shopify webhooks remain authoritative for later tag and consent changes.

## 14. Sending, data, and safety constraints

- Marketing API staff actions require dashboard authorization.
- Per-channel consent and sticky suppression; imports cannot silently clear suppression.
- Reliable order/consent ingestion before sends: unresolved webhook inbox can hold sends.
- Both deployment env gates and saved operational switches matter.
- Flow enable/review and recipient/test restrictions are rechecked.
- Provider UNKNOWN means delivery could have occurred. Never automatically retry or requeue without reconciliation.
- Pausing flows normally defers pending jobs; suppression/campaign cancellation cancels jobs.
- Account-restricted cart test blocks other recipients and previously queued ordinary runs.
- Removing/changing testEmail clears review/enable in the draft; saves are required to apply.
- Queued test runs cannot become normal production runs when test restriction disappears.
- Test restriction is cart-specific, not a global restriction on every campaign/flow.
- Never expose unsubscribe tokens, raw provider payloads, secrets, or large embedded artwork in contact summaries.
- Analytics uses configurable Klaviyo-style email last touch with five-day open/click defaults and send-date cohorts. Resend does not label bot clicks or Apple MPP opens, so Klaviyo's optional exclusion settings cannot be reproduced; gross revenue is grouped by currency and remains before refunds.

## 15. Source map

| File / area | Responsibility |
| --- | --- |
| app/our-klaviyo/MarketingDashboard.tsx | Navigation, campaigns/templates, shared designer integration |
| app/our-klaviyo/FlowsWorkspace.tsx | Flow directory |
| app/our-klaviyo/FlowEditor.tsx | Draft flow settings and step editing |
| app/our-klaviyo/FlowMap.tsx | Clickable schematic |
| app/our-klaviyo/FlowDialog.tsx | Shared native flow dialog |
| app/our-klaviyo/EmailDesigner.tsx | Shared email editor |
| app/our-klaviyo/EmailPreview.tsx | Responsive iframe preview |
| app/our-klaviyo/RichEmailCopy.tsx | Visual/HTML copy editing |
| app/our-klaviyo/flow-drafts.ts | IndexedDB draft persistence |
| app/our-klaviyo/LowStockEditor.tsx | Stock settings adapter |
| app/our-klaviyo/CartTools.tsx | Product preview, connection checks, history import |
| app/our-klaviyo/AudienceWorkspace.tsx | Directory, profile overview/messages/activity |
| app/our-klaviyo/SettingsWorkspace.tsx | Operational controls and connection tools |
| lib/marketing/rules.ts | Shared content, normalization, rendering, settings |
| lib/marketing/delivery.ts | Provider adapter, HTML/text/attachments, readiness |
| lib/marketing/store.ts | DB helpers, shop scope, identity, consent, events |
| lib/marketing/ingest.ts and inbox.ts | Trusted events and durable webhook processing |
| lib/marketing/flows.ts and flow-config.ts | Enrollment and validated flow config |
| lib/marketing/cart-config.ts | Versioned cart config/presets/test isolation |
| lib/marketing/cart.ts | Cart runs, waits, products, coupons, order checks |
| lib/marketing/cart-test.ts | Selected test-step early delivery |
| lib/marketing/cart-history.ts | Klaviyo import |
| lib/marketing/cart-feed.ts | Historical recommendation signals |
| lib/marketing/cart-report.ts | Flow reporting |
| lib/marketing/worker.ts | Due-message claims, checks, preparation, delivery |
| lib/marketing/audiences.ts | Profile/directory API projection |
| lib/marketing/flow-progress.ts | Staff flow-progress summaries |
| lib/marketing/stock-config.ts and stock.ts | Stock config/observations/cycles |
| app/api/marketing/route.ts | Authenticated marketing actions/views |
| app/api/marketing/storefront/route.ts | Public restricted storefront ingestion |
| app/api/marketing/webhooks/route.ts | Provider/Shopify callbacks |
| scripts/run-marketing.ts, run-scheduled-jobs.ts | Worker entry points |
| docs/our-klaviyo.md | Detailed historical implementation notes |

## 16. Verification: commands, results, limits

Most recent application verification at 2769e48:
- **59 automated tests passed.**
- TypeScript check passed.
- Changed-file ESLint passed.
- Production build passed.
- Audience browser checks passed at desktop, 390px, 320px; new flow summary visually inspected.
- Previous shared-editor release passed campaign/template browser checks, desktop/mobile saves, rich editor/draft recovery, and production build.
- No real messages were sent by these automated tests.

Commands:
```text
npm run marketing:test
npm run build:check
node node_modules/typescript/bin/tsc --noEmit
node node_modules/eslint/bin/eslint.js <changed files>
node scripts/audiences.browser.test.cjs
node scripts/marketing.browser.test.cjs
node scripts/flows.browser.test.cjs
node scripts/campaigns.browser.test.cjs
node scripts/settings.browser.test.cjs
```

- `verify-marketing.cjs test` uses disposable DB configuration and PGlite with real Prisma writes, mocked remote calls.
- `verify-marketing.cjs build` uses placeholder DB configuration.
- **Do not run those two commands simultaneously**: both regenerate Prisma.
- Browser scripts use isolated fixtures/mocked requests and local Chrome. MARKETING_TEST_BROWSER can specify an executable.
- Latest audience screenshots were in Windows temp `reef-audiences-dg3OPN`; these diagnostic outputs are not durable project references.

Accelerated cart tests establish:
- Future follow-up remains PENDING when worker runs early.
- Sequential wait deadline calculations and editing semantics.
- No-purchase branch creates intended coupon request.
- Prior-purchase branch chooses reminder without a coupon.
- Purchase after checkout cancels reminders.
- Smart Sending sees local and imported email history.
- Coupon retry after lost response reuses the same code.
- Test-recipient isolation survives queued jobs and live config changes.
- Early-send touches only selected message and respects safety checks.
- Shipping products excluded and eligible products backfilled.
- Profile summary states/branch-pending display.

These tests do **not** establish:
- Railway scheduler uptime and future executions.
- Real Shopify code acceptance/redemption or all actual account scopes.
- All real provider callback behavior, inbox placement, or carrier delivery.
- Production multi-worker concurrency behavior (PGlite test setup is not that).
- Complete historical migration bootstrapping: an older unrelated migration-order issue is documented. Do not casually run db push or rewrite migration history.

## 17. Remaining work and next decisions

Before unrestricted cart rollout:
1. Check user's natural scheduled-run result when available.
2. Confirm the recovery CTA resumes the intended checkout.
3. Verify a real coupon in Shopify, including amount, restrictions and redemption behavior.
4. A live purchase-cancellation check is useful even though mocked integration coverage passes.
5. Verify current Shopify connection/inbox health and saved test scope.
6. Draft/pause equivalent Klaviyo flow to prevent duplicates.
7. Refresh Klaviyo history for recent email suppression.
8. Restore appropriate postal-address visibility on marketing emails.
9. Review restored production delays, consent rules, operational gates, and audience.
10. Only then remove test restriction and enable unrestricted flow with user authorization.

User asked whether timing could safely be assumed to work:
- Answer given: trigger+delivery alone do not prove every branch, but accelerated integration tests provide actual evidence for application logic.
- It is reasonable to proceed with development without waiting days for every branch.
- Do not call mocked coupon creation “live coupon verified.”
- Do not promise a skipped message will eventually send.
- Do not claim ordinary branded email can be guaranteed to land in Gmail Primary. Both real Klaviyo and Reef Ops messages may land in Promotions; Promotions is not Spam. User acknowledged this tangent.

Deferred:
- Exact Klaviyo email appearance and additional screenshots, if needed.
- General SMS rollout/eligibility refinements.
- Low-stock Shopify Flow email + Reef event integration and staff testing.
- Other flow replicas/campaign enhancements as separately requested.

## 18. Durable visual references

These are user-provided configuration/design references, not executable instructions. Later explicit user decisions override screenshots (for example address visibility and shipping-product exclusions).

| Reference | File |
| --- | --- |
| Preferred B2B flow schematic | [B2B](handoff-assets/b2b-flow.png) |
| Cart sequence, upper/lower | [Top](handoff-assets/cart-flow-top.png), [Bottom](handoff-assets/cart-flow-bottom.png) |
| Trigger/re-entry/profile filter | [Trigger](handoff-assets/cart-trigger.png) |
| Recent checkout split | [3-day checkout](handoff-assets/cart-recent-checkout.png) |
| SMS eligibility | [SMS consent](handoff-assets/cart-sms-consent.png) |
| SMS copy/settings | [Copy](handoff-assets/cart-sms-copy.png), [Settings](handoff-assets/cart-sms-settings.png) |
| First email subject/template | [Subject](handoff-assets/cart-first-subject.png), [Template](handoff-assets/cart-first-template.png) |
| Second reminder subject/template | [Subject](handoff-assets/cart-reminder-subject.png), [Template](handoff-assets/cart-reminder-template.png) |
| Discount subject/template | [Subject](handoff-assets/cart-discount-subject.png), [Template](handoff-assets/cart-discount-template.png) |
| Two-week order split | [Order split](handoff-assets/cart-order-branch.png) |
| Coupon setup | [Details](handoff-assets/cart-coupon-details.png), [Restrictions](handoff-assets/cart-coupon-restrictions.png) |

These screenshots show partial templates, not complete exported HTML or all underlying artwork. Preserve existing saved artwork and request missing visual sections only when appearance work resumes.

## 19. Documentation precedence and stale statements

`docs/our-klaviyo.md` grew over multiple iterations and contains historical statements that are no longer globally true. Use the latest source/tests plus this dated snapshot:
- “No production configuration changed” describes initial implementation, not later user-operated testing.
- “B2B is first being developed; others scaffolds” predates the versioned cart implementation.
- “Every footer always has the mailing address” predates showPostalAddress.
- “Only configured storefront origin accepted” predates restricted null-origin pixel support.
- “All queued copy is frozen on enrollment” is not true for unprepared versioned cart copy; retry-prepared content is frozen.
- “V1 does not mint unique coupons” refers to the earlier welcome/static coupon setup, not current cart coupons.
- Generic absolute-from-trigger delay notes do not override versioned cart sequential waits.
- Initial paused-by-default descriptions do not prove current live saved settings are paused.

If source and docs disagree, inspect carefully and document the actual behavior before changing anything. Keep this handoff updated after material changes so the next continuation does not repeat completed work.

## 20. Welcome series implementation — September 13, 2026

The user approved replacing the Klaviyo popup with the Reef Ops popup, single opt-in, and no SMS step. They deliberately chose an automatic sequence instead of the screenshots' Manual message. The screenshots' “zero orders in the last one week” was a lookback condition, **not** a seven-day wait; the new explicit seven-day gap is intentional.

Implemented in the working tree, with no production configuration changes or customer sends:
- Welcome email immediately after a new signup joins `Mailable Subscribers`.
- Reminder on day 3; final reminder on day 10. Both require no order since this Welcome enrollment, consent, and a successfully sent initial welcome.
- One unique `WELCOME10-` Shopify code per profile, reused by all three offer messages. 10% of the entire order, no minimum, no combinations, one redemption. This is an order-wide discount, as in the supplied coupon configuration; shipping-product exclusions in cart recommendations do not change discount eligibility.
- Coupon activates during the initial email's preparation and expires 14 × 24 hours later. Deadlines persist before the Shopify call and never extend on a lost response/retry. Email copy shows the actual expiry date, not a hardcoded “seven days.” Preparation precedes provider acceptance, so a delayed retry can shorten the remaining offer lifetime.
- Initial successful delivery anchors later scheduled messages to the persisted offer activation. A late initial send does not make the day-3 reminder immediately due.
- Social email on/after day 15 at 17:00 recipient-local time; default fallback America/Los_Angeles. A purchase skips discount reminders but does not cancel social. If that day's clock time has passed, it waits for the next occurrence. Timezone is captured by the popup and DST is handled.
- No re-entry, including legacy welcome message history and repeated form submissions. A durable WELCOME_RUN also prevents re-entry after history cleanup. Imports do not enroll. Existing Mailable Subscribers are not replayed by installation or deployment.
- The initial Welcome email is an expected response to signup and is exempt from ordinary 16-hour spacing. Later Welcome emails use local/provider-acceptance history and imported Klaviyo receipts; a recent email postpones them until the window ends. In-progress/uncertain delivery reservations remain hard holds. If the first email fails, coupon reminders are skipped; if it is UNKNOWN/PENDING, later steps wait.
- Live purchase checks combine the locally recorded last order with a Shopify order query anchored to the Welcome enrollment timestamp. Older purchases do not block this sequence; any purchase after enrollment skips later discount reminders. Failures defer the reminder.
- Test-email restriction in Welcome settings snapshots the test audience in each run. Removing/changing the restriction cannot convert existing test runs into unrestricted runs. Review/enable are cleared in the editor when changing the test audience.
- Existing saved copy/artwork survives the versioned draft upgrade, field by field. New steps use the supplied Klaviyo copy/layout where visible. Every email still uses EmailDesigner, Content/render(), and the shared worker/provider. Shared branding continues to apply. Hero uploads now use the same inline attachment handling as logos/footers.
- Map uses clear day labels and clickable email nodes. Clicking a schedule/condition opens Welcome settings with day-based schedule, expiry, timezone, and test audience. Profile activity/progress labels describe welcome enrollment and step names.

Files: `welcome-config.ts`, `welcome.ts`, shared `discounts.ts` (also used by cart), `WelcomeSettings.tsx`, plus the existing enrollment/worker/storefront/editor/rendering modules. No database schema migration is needed. New installations seed the versioned default; existing stored flows are upgraded as a review-required browser draft when opened, not silently overwritten.

Verification: 65 marketing tests pass, including real Prisma writes against disposable PGlite with mocked Shopify/Resend and an accelerated 120+ day clock covering multiple isolated profiles. Cases include schedule boundaries, coupon reuse and lost responses, old purchases, expired offers, lookup failures, suppressed recipients, UNKNOWN delivery, delayed initial delivery, pausing during preparation, frozen retries, repeated signups, test-audience changes, single-opt-in popup completion, and DST. TypeScript, changed-source ESLint, and production build pass. The flow browser suite passes desktop and 390/320px layouts, all four previews, and schedule persistence. Its two old `Saved to flow` assertions were updated to the shared editor's existing `Email saved` label.

Still needed before real cutover:
1. Deploy the reviewed code, then save the upgraded Welcome flow with the intended test audience and review status.
2. Test a fresh subscriber through the Reef Ops popup and redeem a real welcome code. These tests did not contact live Shopify or Resend.
3. Get the original Klaviyo hero image files/URLs or exported HTML for exact fish artwork. Current presets use aqua text banners and HTML social cards; no original artwork was available in the connected browser session. Existing uploaded branding is preserved.
4. Replace/disable the Klaviyo popup and equivalent Klaviyo welcome flow in a coordinated cutover. The storefront theme has not been changed. Keep the Reef Ops popup off for general visitors while the flow is restricted to a test address; otherwise other signups would subscribe without receiving the test-restricted welcome offer.
5. Retain the earlier migration, consent, footer-address, and sending-readiness requirements before unrestricted activation. Do not interpret the user's implementation request as permission to send marketing to the existing list.

### Welcome diagram correction — September 13, 2026

The Welcome implementation was committed and pushed as `240e90b`. The user then requested a functional branching diagram instead of the linear timeline. Welcome displays separate purchase decisions before each reminder, with a No-order email path and an Ordered-since-enrollment skip path. Both rejoin before the next scheduled check and ultimately the social email. The diagram matches the worker's send-time checks. Email nodes open their own editors; wait, decision, skip and offer-rule nodes open Welcome settings. Coupon expiration is shown separately as an offer rule rather than an execution step. The browser suite verifies branch placement, decision settings, all four email editors, saved schedule changes, and 320/390px layouts.

### Signup preview setup — September 14, 2026

User created Shopify theme `162826256610` (Copy of Sunrise) and authorized popup installation in that unpublished copy. Added the following before `</body>` in its `layout/theme.liquid` through Shopify's code editor. User completed Shopify's additional verification; File Saved appeared, and the external script tag was verified in the rendered draft preview. Existing theme had 26 errors/34 warnings before this edit; afterward 26 errors/35 warnings (external asset). Live theme was not edited or published. Klaviyo popup remains present in the copy as well as live.

```liquid
{% comment %}Reef Ops popup test: unpublished theme only.{% endcomment %}
{% if theme.id == 162826256610 and theme.role != "main" %}
<script defer src="https://reef-ops-dashboard-production.up.railway.app/reef-marketing.js" data-endpoint="https://reef-ops-dashboard-production.up.railway.app/api/marketing/storefront" data-known-customer="{% if customer %}true{% else %}false{% endif %}"></script>
{% endif %}
```

Configured Railway service variables `MARKETING_STOREFRONT_ORIGIN=https://coralsanonymous.com` and `MARKETING_FORM_ENABLED=true`, triggering deployment `52287762-87a9-4d19-b4b0-a23f0996f2f9`; also saved global operations.formEnabled=true via the existing API, preserving all other preferences. Original storefrontOrigin was empty, explaining Origin denied. Verify deployment success before testing. Preview opened via Shopify editor on `https://coralsanonymous.com/` with Draft/Copy of Sunrise preview bar, matching the configured origin (the editor iframe itself uses myshopify.com and will not match). Do not use a shopifypreview.com share URL without verifying origin compatibility.

At initial setup inspection, the saved Welcome flow was disabled and unreviewed with testEmail `jadenbanawa@gmail.com`; that profile had no Welcome history. The user later reviewed and enabled the restricted flow, submitted the draft Reef Ops popup, and the profile entered `Mailable Subscribers`. Four Welcome messages were scheduled and the initial email was accepted by the provider after the user ran **Process events now**. The remaining messages retained their day 3, day 10, and day 15 schedules. This validated the popup-to-consent-to-enrollment-to-delivery path without publishing the copied theme.

Deployment 52287762-87a9-4d19-b4b0-a23f0996f2f9 succeeded. Storefront config POST from https://coralsanonymous.com returned HTTP 200 with singleOptIn=true and couponDays=14, confirming the origin and form deployment gates. The external asset must remain publicly accessible.

### Shared profile message controls — September 14, 2026

The Audiences profile **Messages** tab now uses one message-action model for restricted test flows. `lib/marketing/message-test.ts` replaces the cart-only module and owns action discovery, early-send validation, cancellation, cleanup, delivery readiness, and audit recording. Cart and Welcome provide only their flow-specific eligibility checks. The UI calls the same `send-test-message-now`, `cancel-test-message`, and `clear-unsent-test-messages` actions for either flow; old cart action names remain API aliases for compatibility.

Welcome settings now offer the same optional 16-hour suppression bypass as cart when a specific test address is set. Early sends bypass only the selected message's schedule. The worker still checks flow status, test audience, consent/suppression, prior-step state, purchase state, coupon validity, unresolved Shopify events, and provider readiness. Welcome reminders cannot be accelerated before the offer email is sent, and the cleanup action preserves the Welcome one-entry record.

Verification passed: TypeScript, changed-source ESLint, Audiences browser coverage at desktop/390/320 widths, and all 65 marketing tests. The integration suite accelerates two consecutive Welcome emails, verifies suppression bypass, cancellation, cleanup, and preservation of the one-entry record. A production build attempt was stopped after Turbopack reported a corrupt local `.next` cache; it was not rerun because the build process was destabilizing the user's PC. Ignored `.next-corrupt-*` cache backups remain local and must not be committed.

### Welcome purchase-window correction — September 14, 2026

The user chose a flow-relative condition instead of copying Klaviyo's rolling seven-day lookback or retaining Reef Ops' original lifetime-order check. Before the day-3 and day-10 discount reminders, Reef Ops now asks whether the subscriber placed an order at or after `WELCOME_RUN.enteredAt`. Local `lastOrderAt` is compared to that timestamp, and Shopify is queried with the same `created_at` lower bound before the claim and immediately before delivery. Orders before enrollment do not block the sequence; orders after enrollment skip discount reminders; the day-15 social email remains independent. The map and Welcome settings state this rule directly. Integration coverage includes both an order after enrollment and an older local/Shopify order. TypeScript, ESLint, all 65 marketing tests, and the flow browser suite pass. No production build was run because of the known local Turbopack cache instability.

### Audience Messages readability — September 14, 2026

The profile Messages tab was reorganized for accounts with extensive test history. Active flows appear first with compact sent/upcoming counts and clear Last sent/Next panels. Completed runs are collapsed under **Previous flow runs** and show a compact summary when opened. Message history defaults to upcoming messages and provides count filters for Upcoming, Sent, Not sent, Needs review, and All, plus a flow filter when multiple workflows are present. Individual messages use compact rows instead of separate tall cards. Testing explanation and bulk cleanup moved into a collapsed **Testing tools** section; per-message send/cancel controls remain on eligible rows. Status semantics are available in a collapsed help section. The non-Overview identity block is also condensed. No delivery, eligibility, cleanup, or flow-progress behavior changed. TypeScript, changed-source ESLint, and the Audiences browser suite pass, including completed-flow disclosure, status filtering, test controls, and 320/390px overflow checks. No production build was run because of the known local Turbopack cache instability.

### Reef Ops popup visual match — September 14, 2026

The Reef Ops signup popup was restyled from the generic single-panel dialog to match the live Klaviyo popup: a narrow two-panel desktop modal, the original clownfish/coral artwork, centered offer hierarchy, orange Continue button, dimmed backdrop, and circular close control. The artwork was copied into `public/welcome-popup-art.png`, and the script resolves it relative to its own public URL so the storefront does not depend on Klaviyo's CDN. At 520px and below, the artwork stacks above the form; shorter desktop viewports tighten the vertical rhythm and retain dialog scrolling. The explicit required email-consent checkbox remains, with email-only language; Klaviyo's SMS disclosure was deliberately not copied because Reef Ops currently uses single opt-in email and SMS is paused.

No enrollment or delivery behavior changed. The 10-second appearance delay, seven-day dismissal interval, known-customer/submitted suppression, outside/Escape dismissal, timezone capture, test restrictions, consent API call, and Welcome enrollment remain intact. Verification passed with `node --check`, the six editor/signup tests, TypeScript, ESLint, and a new real-browser popup check at 1280, 390, and 320 pixels. No production build was run because of the known local Turbopack issue. The copied Shopify theme will not show this redesign until the new public asset and script deploy; the live Klaviyo popup remains unchanged.

### Confirmed email resubscription — September 14, 2026

The popup can now safely restore email consent after a clearly voluntary opt-out. Reef Ops matches the submitted address to its consent record. Only `UNSUBSCRIBED` records with no suppression reason and a source of `unsubscribe-link` or `shopify` qualify. Reef Ops sends a purpose-specific ownership confirmation while keeping the profile suppressed. The confirmation handler rechecks the current suppression before clearing it, records `FORM_EMAIL_RESUBSCRIBED` and a fresh consent event, restores `Mailable Subscribers`, preserves the submitted timezone, and then invokes normal Welcome enrollment. Existing Welcome run/message history still prevents a second Welcome offer.

Provider bounces and complaints, staff suppressions, generic/ambiguous imports, and all other suppression reasons remain sticky and receive no resubscription message. The public popup response is identical for eligible resubscriptions, blocked addresses, and ordinary single-opt-in submissions, and it does not return a resumable session in those completed responses; this prevents subscription-state enumeration. The worker permits a suppressed address to receive only an unexpired resubscription confirmation whose saved purpose and current consent still pass the same predicate. No database migration was needed because consent source/reason fields already existed. All 65 marketing tests, TypeScript, targeted ESLint, script parsing, and responsive popup browser checks pass. No production build was run because of the known local Turbopack issue.

### 24-hour delivery upsell — September 14, 2026

The supplied Klaviyo flow is triggered by `Delivery_Date_ISO_NEW`, re-entry is allowed, and a chain of `delivery_date_iso is in the next N days` splits/waits ultimately sends the same UpSell email as the delivery date approaches. Shopify Flow creates that event from an Order created trigger when an order tag begins with a month name; its Liquid removes `Shipping`, `Shiping`, or `Ship` variants and formats the result as a date. The user confirmed that Triom merges add-on orders and refunds the extra shipping/box fee. The CTA is `https://coralsanonymous.com/collections/new-arrivals`.

Reef Ops replaces the repeated threshold chain with a direct schedule. The existing `orders/create` marketing ingestion parses month-date tags plus the three prefixed variants and schedules one email at 08:00 America/Los_Angeles two calendar days before the delivery date. Each Shopify order can enroll once; historical imports, test orders, malformed dates, past deadlines, and orders without a recognized tag do not schedule a message. Delivery upsell uses normal consent, flow pause, ingestion, unresolved-event, provider, and idempotency checks. Because it is deadline-sensitive, ordinary recent-email spacing does not postpone it; in-progress or uncertain email delivery still holds it. Its settings include days before, send hour, timezone, and a one-address test restriction. Existing saved scaffold content is upgraded only as an unreviewed editor draft, preserving customized copy/artwork; it cannot be enabled until saved and reviewed.

Reef Ops also subscribes to Shopify `orders/updated`. A recognized delivery-date change reschedules the existing pending notice for that order instead of creating another run. Removing the date, changing it to an invalid value, or moving it past the configured reminder window cancels the pending notice. A later valid future date restores that same notice. Messages already sent or currently being delivered are never duplicated or recalled.

The default email mirrors the supplied Klaviyo content and uses the shared email designer: `Last Chance to Add Corals Before We Pack Your Box`, the 24-hour add-on message, the Triom refund note, orange `Grab More Corals Now!` CTA, shared logo/footer branding, and the New Arrivals destination. No financial or Triom behavior is changed by Reef Ops.

### Configurable popup dismissal pause — September 14, 2026

The Forms tab now has a saved **Pause for 7 days after a visitor closes the popup** checkbox. It defaults on for existing and new installations. Turning it off stores `popupDismissalDays: 0`; the storefront still records a close for activity reporting but ignores the stored dismissal on later page loads. Closing hides the current dialog, and the popup can appear again after the eligible visitor loads another page and the normal ten-second delay passes. Submitted-browser suppression, Shopify known-customer suppression, pending signup sessions, form enablement, consent, and all Welcome behavior are unchanged. The public config response supplies the setting to `reef-marketing.js`, with a safe seven-day fallback for older or malformed responses. Browser coverage verifies both enabled and disabled dismissal behavior at desktop and narrow widths.

### Configurable popup appearance delay — September 14, 2026

The Forms tab also stores **Time before popup appears** as `popupDelaySeconds`, accepting whole seconds from 0 through 300 and defaulting safely to 10. The storefront loads its public configuration, waits for that saved interval, then rechecks dismissal eligibility before rendering the popup. Pending signup sessions still resume without a delay. Browser coverage verifies that the public script uses the configured millisecond interval.

### Intent-aware message spacing — September 14, 2026

The old 16-hour Smart Sending behavior permanently cancelled a cart or Welcome email when another marketing email had recently been accepted. Reef Ops now distinguishes intent. The initial Welcome email, manually triggered B2B welcome, and deadline-sensitive delivery upsell ignore ordinary recent-sent spacing. Cart emails and later Welcome emails are postponed to one second after the latest local or imported email's 16-hour window, then repeat consent, purchase, coupon, flow, and provider checks. Marketing texts use the same deferral model with their existing 24-hour window. Messages in `SENDING` or `UNKNOWN` remain hard holds for every one of these flows. Test-only rapid-send controls remain available for restricted cart and Welcome test accounts; the redundant delivery bypass was removed because delivery notices are always exempt.

### Campaign audiences and delivery controls — September 21, 2026

Campaigns now distinguish Klaviyo-imported lists from Reef Ops dynamic segments. Imported list resources retain their `klaviyo-list-*` keys and exact profile membership; native segments continue to recalculate from their saved rules. The Audiences screen labels both types accurately and prevents list membership rules from being edited as if they were a segment. Campaigns can include multiple lists/segments with OR semantics and exclude multiple lists/segments. Current email consent, suppression, and address checks always apply after those selections.

New campaigns default to the `mailable` dynamic segment, 16-hour Smart Sending, and send-time audience calculation. Staff can instead freeze the eligible recipient snapshot while scheduling. Snapshot membership stays fixed, while later unsubscribe/suppression still blocks delivery. Send-time mode resolves the selected resources when expansion starts and rechecks dynamic membership before provider delivery. Missing saved audiences fail closed. Old embedded campaign audience rules remain readable and executable.

Campaigns support scheduled delivery and **Send now**. Smart Sending is a campaign-level switch; when enabled, a recipient with a local or imported email receipt in the previous 16 hours is skipped and reported, matching one-time campaign behavior rather than postponing a dated sale send. In-progress and uncertain messages remain delivery reservations even when Smart Sending is off. Per-campaign results report sent, delivered, opened, clicked, ordered, skipped, failed, needs-review, attributed revenue by currency, and skip/error reasons.

Database migration `20260921143000_campaign_delivery_options` adds `smartSendingHours` and `recipientMode`. Verification: all 73 marketing tests pass, including disposable-Postgres coverage for list/segment inclusion and exclusion, snapshot persistence, Smart Sending, and results. TypeScript, targeted ESLint, the shared campaign/template browser test, and the marketing browser suite pass. No production build was run due the known local Turbopack instability. No live campaign was created or sent during implementation.

The Klaviyo segment named **2025 Mailable Subscribers** was later confirmed to mean: can receive email marketing AND opened an email at least once in the last 365 days. This is the same rule already stored under Reef Ops key `mailable`: campaign eligibility supplies the subscribed/unsuppressed email requirement, while `{ openedDays: 365 }` supplies the engagement window. Migration `20260921190000_rename_2025_mailable_segment` renames that existing segment to the Klaviyo-facing name without duplicating it or changing campaign references.

The original Klaviyo profile/list backfill does not supply historical open timestamps, so the segment count cannot be trusted from that import alone. Settings > Advanced now includes a separate resumable **Import Klaviyo email opens** operation. It finds Klaviyo's `Opened Email` metric, pages through events from the previous 365 days with their included profiles, and advances each matching Reef Ops profile's `lastOpenedAt` without moving it backward. The import is read-only in Klaviyo and updates only profiles already present in Reef Ops. Starting or pausing returns immediately; the existing five-minute Railway scheduled service processes bounded batches and checkpoints every page, so the browser can be closed. The last user-requested pause preserved progress at 107,600 events processed and 94,749 profile-row updates (updates are not a unique-profile count). Verify live status before resuming, and complete the import before using the 2025 Mailable Subscribers segment for a campaign.

### Analytics and pending-flow directory — September 21, 2026

The Analytics tab provides selectable 7/30/90/365-day reporting for automated flows and campaigns. It shows sends, unique delivery/open/click counts, attributed orders, order rate, and gross revenue by currency. A follow-up parity change replaced click-first/open-fallback attribution with Klaviyo-style email last touch: the chronologically newest qualifying open or click wins. Click and open windows are independently saved from Analytics (1–90 days) and default to five days each. The lookback starts at confirmed delivery when present and otherwise at provider-accepted send time. Analytics resolves attribution from recorded history on every report, so changing a window recalculates historical results without rewriting order records. Like Klaviyo flow/campaign reports, date selection is based on message send date and later qualifying engagement/conversions remain with that message. Revenue is before refunds and currencies are not converted.

Resend's signed open/click webhook identifies the message but does not supply Klaviyo-equivalent bot-click or Apple MPP classification. The Analytics UI discloses that those optional exclusion toggles cannot be reproduced with current provider data. SMS is disabled and cross-channel/linear attribution is not implemented. Do not describe this as complete Klaviyo analytics parity beyond the current email last-touch model.

Audiences now has a **Pending flows** view. It lists profiles with `PENDING`, `SENDING`, or `UNKNOWN` flow messages, supports search and flow filtering, groups active work per profile, and shows the next message/due time plus active, paused, or needs-review state. Rows open the existing profile panel. The view is read-only and cannot advance or deliver a flow.

Verification: TypeScript, targeted ESLint, all 77 marketing tests, the Audiences browser suite, and the shared Campaigns/Templates/Analytics browser suite pass. Both browser suites include 320px overflow coverage. No production build was run because of the known local Turbopack instability.
### Welcome first-email visual parity — September 23, 2026

The first Welcome Series email now uses a locally hosted clownfish/coral speech-bubble illustration (`public/welcome-hero-crisp.png`) with live editable greeting and message over it. The crisp replacement was derived from the original Klaviyo popup artwork (`public/welcome-popup-art.png`) and the supplied email screenshot; the earlier blurry recreation was removed and remains only in Git history. The illustration is optional in Layout; a custom Hero image still replaces it. The coupon, body emphasis, and spacing follow the supplied Klaviyo screenshots more closely, while the existing shared blue “Thank you for your business” footer remains under the message. The coupon assignment, timing, expiration, and delivery rules are unchanged. Legacy untouched welcome copy gains editable rich markup in the editor and at render time; customized saved copy is preserved. The illustrated layout suppresses only the default fine-print line to match the reference; explicitly customized coupon terms or expiry text remain visible. Desktop/375px/320px renders have no horizontal overflow. Verification: 98 marketing tests, TypeScript, targeted ESLint, and production build pass.

### PostgreSQL recovered without upgrading — October 15, 2026

User explicitly requires staying within the existing 5 GB Hobby volume. Recovery is complete with no plan change, resize, or customer-history deletion. See `docs/marketing-storage.md` for the measured cause and method. The stopped cluster was copied to temporary working disk, recovered, and 1,000 campaign messages were changed to two shared immutable content snapshots with audit events. A controlled offline-copy table rewrite reclaimed the duplicate storage. Original and recovered cluster archives were verified remotely, downloaded outside Git, and their local SHA-256 hashes matched before replacing the persistent cluster.

Final checks: persistent filesystem 1.7 GB used / 2.8 GB free (38%); PostgreSQL accepts connections; database 626 MB; MarketingMessage about 3.7 MB rather than 2,787 MB. Preserved 80,572 profiles, 158,382 consents, 1,082 messages (454 CANCELLED / 502 PENDING / 126 SENT). Zero unresolved Shopify inbox events. No inbox retention cleanup was performed. Settings loads successfully in the live browser and displays the expected queue and health.

Postgres normal image startup is restored using empty custom startCommand (API null did not clear the temporary sleep override). Worker cron is back to */5 * * * *. Both app and worker deployed commit 75d20de successfully, so they understand shared snapshot references. MARKETING_SEND_ENABLED environment flags are restored to true; the SAVED global operations.sendingEnabled is deliberately false. Review overdue campaigns and their 502 pending messages before resuming customer sending through Reef Ops Settings. Do not turn it on merely to finish recovery. Other saved settings and flow enablement were preserved.

Private backups and recovery script/report: C:/Users/GuestUser/.codex/artifacts/reef-storage-recovery-2026-10-15/. Never commit these customer-data archives. The user-authorized storefront popup cutover remains prepared in draft theme 188341125346, not published; keep the customer-facing popup cutover coordinated with a reviewed sending plan. The current request was recovery within 5 GB.

### Direct campaign-audience alignment — October 15, 2026

The user authorized aligning only Klaviyo's **2025 Mailable Subscribers** segment, with no broad profile/event import or unrelated changes. See `docs/mailable-alignment.md`. `marketing:align-mailable` reads only segment Rr5yRa, previews by default, and applies atomically with `--apply` while sending is paused. It preserves the `mailable` resource key and stores small per-member source eligibility proofs without changing consent, lists, tags, opens, flows, unrelated audiences, or contacts outside that segment. The audience is clearly labeled a point-in-time snapshot; it does not continuously sync from Klaviyo. Keep local suppressions and opt-outs even where Klaviyo includes the contact. Never relabel NEVER_SUBSCRIBED contacts as SUBSCRIBED. Both compatible app and worker must be deployed before applying. Check SEGMENT_ALIGNMENT resources and SEGMENT_ALIGNED events for the actual live run and counts. No sending or broad backfill is authorized by this alignment.

### Shopify consent restriction for that audience — October 15, 2026

The user explicitly requested cross-checking that segment against Shopify and removing members without enabled email-marketing consent. This authorizes audience exclusion only, not deletion or Shopify consent mutations. The targeted read checked 10,282 source members by exact email: 9,825 SUBSCRIBED, 346 NOT_SUBSCRIBED, 45 UNSUBSCRIBED and 66 without an exact match. Dry-run eligibility is 9,819 after preserving 6 local blocks among the Shopify subscribers (2 other existing blocks overlap Shopify exclusions). Check the SEGMENT_CONSENT_REVIEW resource/audit for actual live application. Scripts and private reports are outside Git under C:/Users/GuestUser/.codex/artifacts/reef-shopify-consent-2026-10-15/.

Both app and worker require the latest source-proof check before applying. Subsequent Klaviyo alignments preserve these Shopify review exclusions, rather than resetting marketability to true. They also preserve the review timestamp shown on the audience. Frozen campaign recipients must still pass current source eligibility; ordinary audiences and flow consent remain unchanged. Keep customer sending paused. This review does not resolve the separately identified hidden mailing address in campaign footers.

### Live signup popup and manual reopen — October 15, 2026

The user subsequently authorized activating the popup in the current live theme and explicitly approved returning both overdue Halloween campaigns to drafts before resuming sending. The existing MAIN theme Minimog 2 (187823915234) was edited directly; no copied theme was published. Its layout now loads reef-marketing.js with known-customer and email-subscriber attributes. Only the Klaviyo onsite embed block 855628211100114053 was disabled. Verified live storefront rendering, one Reef Ops loader, no Klaviyo loader, a required explicit email consent checkbox, and dismissal across reloads. Public config returned enabled=true, singleOptIn=true, delaySeconds=5, dismissalDays=7, couponDays=14. Saved operations.sendingEnabled is now true; other enabled flows can process normally. Both Halloween campaigns are DRAFT with no send schedule; 500 never-sent campaign recipient rows were backed up and cleared so later scheduling can build a fresh audience. No sent email history was removed. Private activation backup/report: C:/Users/GuestUser/.codex/artifacts/reef-popup-live-2026-10-15/.

At the user's next request, the popup gains a bottom-left **Get 10% off** button after dismissal, including on later pages during the seven-day automatic pause. Clicking it reopens the same signup dialog without clearing the dismissal timer or creating another form. The tab is hidden while the dialog is open and removed after completed signup. Cross-tab dismissal keeps manual access; cross-tab signup removes both controls. The user now explicitly wants **all signed-in customers** to see neither popup nor tab, including signed-in non-subscribers; known-customer=true therefore suppresses both, independently of email-subscriber. Anonymous browsers that previously completed signup remain suppressed; anonymous identity cannot be inferred across devices. Form disablement also hides both controls. Existing consent, Welcome enrollment and coupon rules are unchanged.

Verification for manual reopen: all 113 marketing tests, real-browser desktop/390px/320px layout and tap-target checks, cookie fallback and reload checks, TypeScript, changed-file ESLint and the production build passed. Verify deployment before declaring the new corner tab live.

### Campaign-only sending and maintained master audience — October 15, 2026

The corner tab deployed successfully in commit 478ae0d and was verified on the live storefront. The user then explicitly paused **all five flows**, leaving customer sending enabled for campaigns. Both Halloween campaigns remain DRAFT. Welcome being disabled currently hides the signup popup and tab as well; do not claim they remain live while it is paused. Existing queued flow messages are retained. The mailing address remains configured but hidden in campaign/shared footer settings; the user deferred addressing it.

The user authorized reconciling jadenbanawa@gmail.com to newer verified Shopify SUBSCRIBED evidence dated October 1, superseding its September 23 voluntary unsubscribe. Only that email consent row was restored and audited with CONSENT_RECONCILED; no other suppression was cleared and flows stayed disabled. Eligibility became 9,820.

The user then chose 2025 Mailable Subscribers as the **maintained master marketing audience**, starting with the exact currently aligned/reviewed members and automatically adding future accepted email subscriptions. See `docs/mailable-alignment.md` for activation, membership sources, timestamp boundary, storage and safeguards. Deploy both app and worker before applying `scripts/activate-master-audience.ts --apply`; preview verifies 9,820 unchanged eligible IDs. Check MASTER_AUDIENCE_ACTIVATED for actual runtime activation. Keep all five flows paused, campaign drafts unscheduled, and other contacts/history unchanged. This changes the former point-in-time snapshot semantics by explicit user request; historical import/replacement tools cannot reset the new master audience. New members need no historical open. Both campaigns and customer marketing flow sends require master membership plus consent/suppression checks; staff low-stock alerts and ownership-confirmation emails are separate. All 114 marketing tests, TypeScript, targeted ESLint and production build pass.

### Repeatable scheduled campaign tests — October 15, 2026

The user requested disabling recent-email spacing only for testing. New scheduled campaign tests use smartSendingHours=0; the worker also exempts existing testOfCampaignId campaigns, including already queued tests. Normal campaigns retain their saved Smart Sending window. Consent, master/selected audience membership, suppression, one-recipient scope, duplicate pending-test prevention, and SENDING/UNKNOWN reservations remain enforced. Sent tests still count in the recent-email history checked by normal campaigns. All five real flows remain paused and the two Halloween source campaigns remain drafts.

Verification: all 114 marketing tests, TypeScript, changed-file ESLint and production build pass. The integration test sends two successive scheduled tests (including a legacy test with a 16-hour setting), then confirms a normal campaign skips the same recently emailed contact. The user's pending single-contact test cmvaawoca00061yp95fn2tl2m was scoped to smartSendingHours=0 without changing its recipient or original campaign. Verify deployment and final delivery status before reporting live completion.

### Consistent campaign revenue reporting — October 15, 2026

The user confirmed unsubscribe works and requested fixing reporting while deferring click tracking. Campaign View results and Analytics now share a paginated current-attribution order resolver. Campaign results no longer sum ORDER.messageId assignments saved during ingestion: late-arriving engagement and attribution-window changes recalculate credit against all competing eligible emails. Orders remain credited once, tests remain excluded, currencies stay separate, and raw order/event history is not rewritten. Detail reports cover the campaign lifetime; Analytics retains its selected send-date reporting period, so compare matching periods.

Verification: 115 marketing tests, TypeScript, targeted ESLint and production build pass. A regression fixture checks late opens, stale/missing saved message assignments, two competing campaigns, test-message exclusion, separate USD/EUR totals, and narrowing/restoring windows. Reports recalculate on refresh; no sending settings, recipients, flow states, DNS or tracking configuration changed.

### Checkout Welcome and rolling master engagement — October 15, 2026

User requested that Shopify checkout opt-ins join 2025 Mailable Subscribers and start Welcome. Shopify's live checkout/customer/email-consent subscriptions were verified read-only against API 2026-07. Ingestion now enrolls only newly accepted, dated email subscriptions after their first master join, while Welcome is enabled/reviewed. Missing identity on dedicated consent events is hydrated by exact Shopify customer ID; explicit original consent is preserved. Email-only checkout data never grants marketing consent. Replays, migrated/existing subscribers, old evidence, historical imports, test orders, tag hydration and suppressed contacts do not start Welcome.

User explicitly chose 365 days of campaign eligibility for new subscribers and approved using the migration alignment date as the initial 365-day baseline for reviewed existing members with incomplete historical opens. Optional masterMarketing.engagementDays=365 applies this condition consistently to SQL audience queries, runtime membership, dynamic campaign checks and frozen-recipient eligibility. Recorded opens renew eligibility; expiry removes a contact from the active audience without deleting or unsubscribing them. Do not claim exact historic-open parity during the migration allowance. See docs/mailable-alignment.md. The activation script previews before --apply, enforces unchanged initial IDs, and audits MASTER_ENGAGEMENT_ENABLED. Preview preserved 9,819 contacts; verify actual activation/deployment before declaring completion.

Verification: 117 marketing tests, TypeScript, targeted ESLint, production build and Audiences browser suite pass. New regression cases cover checkout consent, identity hydration, first-entry deduplication, old/imported/suppressed subscribers, 365-day SQL/runtime boundaries, migration preservation, frozen-recipient eligibility and renewal by opens without consent/history changes. Keep all five flows paused and original campaigns in drafts; click tracking and delivery speed remain unchanged. Smart Sending still permanently skips that recipient for that one-time campaign rather than postponing it 16 hours.

### Live Welcome activation and mobile signup polish — October 15, 2026

The user explicitly authorized enabling Welcome for general customer use after launch. Saved welcome.enabled=true, reviewed=true, no test email restriction. Public signup config returned enabled=true, singleOptIn=true, couponDays=14, dismissalDays=7, delaySeconds=5. The other four flows remained disabled and the two Halloween campaigns remained drafts. Ten ordinary queued Shopify events processed successfully with zero unresolved afterward. This supersedes earlier keep-all-flows-paused snapshots. Check runtime before future operational actions; activation backup is outside Git under C:/Users/GuestUser/.codex/artifacts/reef-welcome-live-2026-10-15/.

The user then requested a more appealing live mobile signup. public/reef-marketing.js now uses a compact, softly blended fish banner, one primary offer hierarchy, calmer typography, rounded email field and high-contrast navy button, readable 12px consent, 44px close target, and a compact short-screen variant. Desktop layout and all consent/submission/dismissal/reopen behavior are preserved. The shared hosted script updates the active theme automatically once Railway deploys; do not enable another flow or change a theme to deliver this styling.

Verification: 117 marketing tests, JavaScript syntax/ESLint, production build and real-browser popup behavior at desktop, 390px, 375px (667px and 568px tall), and 320px pass. Checked no horizontal overflow, reachable submit on short screens, larger consent text, signed-in suppression, completed signup suppression, cookie fallback, seven-day dismissal and manual reopen. Screenshots outside Git: C:/Users/GuestUser/.codex/artifacts/reef-mobile-popup-2026-10-15/. Verify the served asset and real live-theme rendering before declaring deployment complete.

### Welcome customer activity ledger — October 15, 2026

The user requested timestamped Welcome enrollments linked to the customer profile/email after live activation. Open Our Klaviyo > Flows > Welcome Series > Welcome activity. This is a collapsible read-only panel beside the existing workflow/test tools, defaulting to Since activation, with name/email search, All customer signups, refresh and 25-row pagination. Each entry expands to scheduled/sent/delivered/opened/clicked/bounce/complaint/unsubscribe times and skip/error reasons for the series. Times are explicitly Pacific. Test enrollments are excluded. Counts summarize enrollments, first Welcome sent/queued, and messages needing attention.

Authenticated GET /api/marketing?view=welcome-activity reads existing WELCOME_ENTERED events and message/event history; no new per-recipient copies or data migration. The default boundary is the earliest explicit welcome-enabled: CONFIG_CHANGED event (actual live activation 2026-10-16T03:21:53.770Z). Enrollment processing time is createdAt; original signup time is occurredAt and appears separately, so delayed Shopify notifications are not hidden. Without a recorded activation, the default is safely empty and the UI offers All customer signups. Other shops, marked test enrollments, email contents, provider IDs and unsubscribe tokens are excluded. Cursor scope and authorization are checked. Sending settings and delivery behavior are untouched.

Verification: 118 marketing tests, TypeScript, targeted ESLint, production build and the Flows browser suite pass. Added server coverage for activation boundary, late events, mixed legacy/test history, search, pagination, duplicate engagement, secret exclusion and authenticated/no-store access. Browser checks cover refresh/search, empty/error recovery, paging, period selection and 320/390px overflow. Local production-data read found six real enrollments, five first emails sent and one queued at that moment; verify fresh counts after deployment rather than treating them as fixed.

Live verification of the activity ledger exposed bounced Welcome emails, so the final attention counter also joins bounce/complaint events back to Welcome messages and counts affected enrollments once. Paginated event reads avoid loading email bodies; bounces from unrelated campaigns do not inflate this counter. The regression test covers repeated bounce/complaint events and unrelated email bounces. The live read at verification showed 9 enrollments, 9 provider-accepted first sends, 8 with Permanent/General bounces. Individual message timelines correctly show Bounced and suppressed followups; this delivery issue was observed, not diagnosed or changed by the reporting task. Do not describe provider acceptance as delivery. Review the actual bounce diagnostic before inferring invalid addresses or spam filtering. Sending settings were not changed.

### Free email screening — October 15, 2026

User authorized free checks before Resend. email-address.ts validates address syntax and international domain labels; storefront signup asks visitors to correct a small set of common domain typos or explicitly keep their address. Suggestions never silently change identity or grant consent. Invalid format/domain prevents profile, consent and Welcome creation. The existing identity/Shopify ingestion normalizer is unchanged so a malformed incoming address does not acquire new ingestion failure modes.

email-screen.ts checks MX via Node DNS, recognizes explicit null MX and nonexistent domains, and preserves RFC 5321 A/AAAA fallback when MX is absent. SERVFAIL, timeout and other uncertain DNS results are temporary. Four-second wall timeout, in-flight coalescing and bounded 2,000-domain memory cache avoid per-profile storage duplication (allowed 1 hour, invalid 5 minutes, temporary 30 seconds). No paid provider, SMTP probing, disposable/alias blocklist, or mailbox-existence guarantee. Privacy aliases and plus addressing remain eligible. Existing hard-bounce/complaint suppression remains in force.

Worker preflight runs before Welcome coupon preparation; final resendProvider guard also covers direct previews. Invalid addresses are CANCELLED with an Email check reason visible in campaign/profile/Welcome histories; Welcome attention includes these skips. DNS outages remain PENDING and retry every five minutes, including after six attempts, without a Resend request or changing subscription/suppression. No sending switches, flow enablement, campaign schedules, master membership or prior messages are changed.

Verification: 123 marketing tests, targeted ESLint, TypeScript/production build and desktop/320/375/390 popup browser checks pass. Regression coverage proves invalid addresses never reach Resend, temporary DNS remains queued beyond ordinary provider retries, consent is unchanged, previews use the guard, and visitors explicitly accept/decline typo corrections. Real DNS accepts Gmail/Outlook/Yahoo/store domain and rejects example.com's null MX and a .invalid domain. Browser screenshots outside Git: C:/Users/GuestUser/AppData/Local/Temp/reef-popup-S5qUFf/. Verify live deployment before declaring active.

### Campaign attributed order list — October 18, 2026

User requested the individual orders behind campaign attributed revenue. Campaigns > View results now includes Attributed orders with Shopify order number/link, customer name/email, purchase time and amount/currency, and the qualifying open/click timestamp. Dates explicitly Pacific; newest first, 25 per page, refresh, empty/error recovery. Refresh/page requests replace the whole report so totals and visible orders use the same calculation. GET campaign-report accepts ordersPage (positive integer), clamps beyond the last page, and remains staff-authenticated/no-store.

campaignReport collects order summaries during the existing current-attribution calculation rather than trusting saved ORDER.messageId. The same winning orders contribute to the totals and paged list. Profile lookup is shop-scoped and limited to visible rows. Historical order numbers are read from only id/name/order_number fields in existing shop-scoped Shopify event JSON; no external API or persistent copies. Future ORDER summaries save one small orderLabel string. Bad/missing IDs get a plain label and no link. No sending, consent, audience, provider tracking, or attribution rules changed.

Verification: all 124 marketing tests, TypeScript/targeted ESLint, production build and campaign browser suite pass. Tests cover current attribution moving between campaigns, currencies, legacy labels, shop boundaries, safe missing-ID fallbacks, 27-order pagination, mobile 320/390/desktop, empty test results, refresh errors/retry and Shopify links. Local read of current production history resolves #40703 USD285.77 (click) and #40700 USD298.64 (open), totaling USD584.41; check live after deployment. Screenshots outside Git: C:/Users/GuestUser/AppData/Local/Temp/reef-shared-email-1luOlS/.
