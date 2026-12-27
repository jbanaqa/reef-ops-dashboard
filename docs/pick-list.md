# Pick list

In Reef Ops, open **Inventory & demand → Pick list** and choose the scheduled arrival or pickup date, not the ship date. Generate the list and finish the items under **Needs your review** before printing or downloading. Saved decisions are available under **Already reviewed** and can be changed there. They do not change Shopify tags or fulfillment. Regenerate if Shopify orders were edited after the report was loaded.

The report reads Shopify orders and catalog photos from the Corals Anonymous connection. A delivery/pickup tag brings an order into scope regardless of fulfillment status. Canceled orders, removed line quantities, shipping protection, box charges, and gift cards are not picked. The sheet prints quantity as sold: three packs means three packs, not three individual animals. Missing photos do not change the counts.

Verified TrioM sources and superseded merged orders are never counted alongside the current merged order. Reef Ops prefers explicit TrioM references. For older merges missing those references, it checks bounded customer order history and only accepts a unique match supported by the same destination and exact pickable variant quantities. If merge verification is still needed, check the final and original order numbers in Shopify before linking them. A suggestion alone doesn't change what gets picked.

For conflicting dates, choose the verified delivery or pickup date from the dates found. **Show date sources** lists which order fields and tags supplied each date. Leaving a shipment off the current list does not schedule it for another date. If the evidence changes, Reef Ops may ask you to review the order again.

For new merges, configure TrioM's original-order note as `TrioM merged into: {new-order-id}` and its merged-order note as `TrioM merged from: {original-orders-ids}`. Keep existing tag inheritance and fulfillment actions unchanged.

For pairs of IDs joined by a hyphen, both originals must reference the final order. If the merged copy still lists a variant fully removed from the originals, Reef Ops checks the original quantities and shows the proposed omissions for review. Confirm the date only after verifying those omissions. The shipment is left off the sheet until confirmed. Partial differences or missing evidence still require investigation. These decisions affect picking only and never issue a refund.

The printout uses Letter paper, keeps categories on separate pages, retains the larger product photos, and repeats each category and its column headers on continuation pages. The Coralline Purple Encrusting Algae listing prints under Macroalgae; Flying Scallop, Marine Glass Shrimp, and Yellow Banded Coral Shrimp print under Inverts even when their Shopify product types are blank.

**Download CSV** exports the same quantities as the printout, with one row per product variant and columns for category, subcategory, product, variant, SKU, quantity, and order numbers. The filename includes the selected delivery or pickup date.

The app uses the existing dashboard-access policy and never returns Shopify order notes or customer details to the browser. It requires the primary Shopify app to have `read_orders` and `read_products`. Shopify may require `read_all_orders` for older order history. Apply the checked-in Prisma migration before first use (the standard production start command applies migrations).

Local verification with an isolated test database: `npm run build:check`, then `npm run pick-list:test` with `DATABASE_URL` configured for Prisma Client generation. The pick-list tests create their own disposable database and do not use that URL for data access. Run `node --test scripts/pick-list.browser.test.cjs` with a local Reef Ops test server; it stubs pick-list requests and defaults to port 3349. Set `PICK_LIST_TEST_URL` or `PICK_LIST_BROWSER_EXECUTABLE` to use another local server or Chromium installation.
