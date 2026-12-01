# Pick list

In Reef Ops, open **Inventory & demand → Pick list** and choose the scheduled arrival or pickup date, not the ship date. Generate the list, then review any conflicting dates before printing. A confirmed date is saved in Reef Ops for later views; it does not change Shopify tags or fulfillment. Regenerate if Shopify orders were edited after the report was loaded.

The report reads Shopify orders and catalog photos from the Corals Anonymous connection. A delivery/pickup tag brings an order into scope regardless of fulfillment status. Canceled orders, removed line quantities, shipping protection, box charges, and gift cards are not picked. The sheet prints quantity as sold: three packs means three packs, not three individual animals. Missing photos do not change the counts.

Verified TrioM sources and superseded merged orders are never counted alongside their current merged order. If that shipment has conflicting dates, staff can choose one of the reported dates for the whole shipment. If the app cannot verify which merge is current, it asks staff to check Shopify instead of resolving the merge from dates alone. Changing the underlying merge evidence can invalidate a prior decision.

The app uses the existing dashboard-access policy and never returns Shopify order notes or customer details to the browser. It requires the primary Shopify app to have `read_orders` and `read_products`. Shopify may require `read_all_orders` for older order history. Apply the checked-in Prisma migration before first use (the standard production start command applies migrations).

Local verification with an isolated test database: `npm run build:check`, then `npm run pick-list:test` with `DATABASE_URL` configured for Prisma Client generation. The pick-list tests create their own disposable database and do not use that URL for data access. Run `node --test scripts/pick-list.browser.test.cjs` with a local Reef Ops test server; it stubs pick-list requests and defaults to port 3349. Set `PICK_LIST_TEST_URL` or `PICK_LIST_BROWSER_EXECUTABLE` to use another local server or Chromium installation.
