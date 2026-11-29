# Corals Anonymous product-photo alt text

This is a Reef Ops scheduled job, not a theme change. It proposes a short label based on the Shopify product title for product photos with no alt text set. Existing labels are left as-is. It does not replace or recompress images, change video, change URLs, or monitor broken links. Macroalgae Farms is outside its scope.

## Preview first

From the Reef Ops repo, using its existing Corals Anonymous Shopify configuration, run:

```sh
npm run product-image-alt:preview
```

The preview reads the Shopify catalog page by page. It doesn't update alt text or need the Reef Ops database. It reports scan totals and up to 12 sample labels. Review the samples before turning anything on. Run it separately from an active alt-text run; the scan may take several minutes.

To preview before deployment with the existing Railway credentials, use [Railway's local run command](https://docs.railway.com/cli/run) from the repo linked to the intended project and environment:

```sh
railway run --service "Collection Rotation Cron" --no-local npm run product-image-alt:preview
```

## Enable when ready

1. Deploy the Reef Ops code and apply its `20261128120000_product_image_alt_sweep` migration using the standard deployment process. Leave the feature off while testing.
2. Turn off **only** Booster's image alt-text automation and verify that it isn't still editing image labels. Booster can remain installed for testing other features.
3. Set `PRODUCT_IMAGE_ALT_ENABLED=true` and `PRODUCT_IMAGE_ALT_BOOSTER_PAUSED=true` on the **Collection Rotation Cron** Railway service. Its command stays `npm run scheduled:all`. The job uses the existing Corals Anonymous Shopify credentials; it needs `read_products` and `write_files` access. It is inactive unless both flags are explicitly set.
4. Check the cron log for `[product-image-alt]` and sample a few resulting labels in Shopify. To pause future writes, set `PRODUCT_IMAGE_ALT_ENABLED=false`. That does not remove labels already written.

The audit considers ready product photos attached to active products published in the Online Store. It checks the full catalog, including drafts and archived products, and skips files shared across products. It cannot tell if a file is also reused on a page or in a banner. Missing means Shopify reports no value (`null`). It leaves empty strings and whitespace alone because they can be intentional. If the product title is longer than 125 characters, the job skips it rather than truncating the label. Its labels are defaults, not descriptions of an individual photo's details.

Before each write, the worker checks the product title, publication, and current alt text again. It skips any image it cannot reconfirm among the product's first 50 current media items.

The worker normally scans daily. It reads up to 12 pages in each five-minute cron tick, within its time limit. It can take several ticks to finish scanning the catalog before it makes any writes. It queues up to 100 candidates per scan, attempts at most 10 edits per tick, and discards unfinished work more than two hours after the scan started. If the audit found more than 100, it starts a fresh scan 30 minutes after finishing the queued batches and resumes after the last photo examined. If the catalog reaches Shopify's 25,000-product pagination limit, the job stops without writing rather than inferring ownership from a truncated scan.

Shopify does not offer a conditional alt-text edit, so leave Booster's alt-text automation off rather than running both writers. See [Shopify's alt-text guidance](https://help.shopify.com/en/manual/products/product-media/add-alt-text) and [Shopify file uploads](https://help.shopify.com/en/manual/shopify-admin/productivity-tools/file-uploads).

Use `npm run product-image-alt:test` for local tests. Do not run the combined cron command to test this feature: it also runs the store's other scheduled jobs.
