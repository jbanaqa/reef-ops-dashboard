# Broken links in Reef Ops

**Merchandising → Broken links** shows the latest Corals Anonymous storefront scan. A row identifies an internal URL that returned an actual `404` or `410` and the sampled pages that still link to it. Use the source pages to decide whether to update a storefront link or, if the old address has a clear successor, to review a Shopify redirect separately. The report cannot edit either one. It does not change Booster, Shopify redirects, the live theme, or a draft theme.

The Reef Ops homepage shows a shortcut to the report when the latest saved scan confirms a broken link. The scan runs in the background, so staff can continue using the dashboard as usual.

## What it checks

- The homepage, links in public storefront HTML, and a bounded sample of indexable pages from [Shopify's sitemap](https://help.shopify.com/en/manual/promoting-marketing/seo/find-site-map). It prioritizes navigation and key content and rotates supplemental product samples. It does not check every product or infer links generated only by JavaScript.
- Each scheduled scan samples up to 16 source pages and 60 destinations. It makes at most 85 requests, including sitemap and redirect requests. Tracking queries and fragments are not tested. Cart, checkout, account, app actions, and offsite URLs are excluded. No Shopify credentials or shopper cookies are used.
- Working internal redirects are followed and not flagged. If a same-store redirect ends in `404` or `410`, the report shows the originally linked URL. Timeouts, rate limits, blocked requests and redirects it cannot verify are not reported as confirmed broken links.
- This identifies links published on sampled storefront pages. It does **not** measure customer visits to old URLs from bookmarks, ads, emails, search results, or other websites. An incomplete sample with no findings is not a store-wide clean bill of health.

## Rollout

1. Deploy the Reef Ops code and apply `20261128130000_broken_link_report` through the normal migration process. The page does not start a scan when opened and its results are read-only.
2. For a read-only preview with no database write, run `npm run broken-links:preview`. It checks the live public storefront and prints the sample report.
3. When ready, set `BROKEN_LINK_REPORT_ENABLED=true` on Railway's **Collection Rotation Cron** service. Its command remains `npm run scheduled:all`. The new task runs about once per day and saves its result to Reef Ops only. Leave Booster and existing Shopify redirects alone.
4. Review **Merchandising → Broken links** and the `[broken-links]` cron output. Long-running operational jobs take priority, so a scan can wait for the next tick. If a scan cannot verify any links, Reef Ops keeps the previous useful report and retries later. Turning the environment flag off pauses future scans without erasing the saved result.

Use `npm run broken-links:test` to run fixture tests without touching Shopify or the live store. Do not run the combined cron command as a test; it also runs unrelated store jobs.
