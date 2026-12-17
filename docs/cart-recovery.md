# Corals Anonymous cart recovery

In **Storefront → Cart recovery**, check the **Preview only** or **Live storefront** badge and the theme number before using **Force Storefront Refresh**. Reenter the dashboard password or the separate admin passphrase if prompted. Choose **Confirm refresh** for a draft or **Confirm live refresh** to ask customers’ idle storefront tabs to reload.

A successful result means Shopify accepted the request. The panel shows the last request time for that mode in Pacific time. It cannot count reloads or reach tabs opened before the recovery code was installed.

## Scope and access

Set exactly one server target. Both modes are off by default. A missing ID, a different ID, or two nonempty target settings disable the control. The browser cannot choose a target. Each request has to confirm the current server mode, so a preview page left open through a deployment cannot trigger a live refresh.

| Server setting | Liquid role | Shop marker |
| --- | --- | --- |
| `CART_REFRESH_DRAFT_THEME_ID=190877696226` | `unpublished` | `reef_ops.cart_refresh_190877696226` |
| `CART_REFRESH_LIVE_THEME_ID=190877696226` | `main` | `reef_ops.cart_live_refresh_190877696226` |

The installed app lacks `read_themes`. Reef Ops verifies the shop and writes only the configured marker. It cannot check the publication status. The matching Liquid reader must check both `theme.id == 190877696226` and the role before using the corresponding signal. Preview and live readers must ignore one another’s markers. Before enabling live mode, verify the role guard and confirm the intended theme is published. Remove the draft setting when enabling the live setting. Unset both to stop sending requests. Disabling the control does not retract a request that Shopify already accepted.

The web service needs the following server settings.

| Setting | Use |
| --- | --- |
| `DASHBOARD_USERNAME`, `DASHBOARD_PASSWORD` | Required even when `DASHBOARD_AUTH_DISABLED=true`. By default anyone with these credentials can confirm a refresh by reentering the password. |
| `CART_REFRESH_ADMIN_SECRET` | Optional separate passphrase for a narrower admin group. When set it replaces the second password prompt only. Use a random 20–256 character value distinct from the dashboard and Shopify credentials. An empty or malformed override disables the control. Keep credentials out of client settings, URLs and logs. |
| `REEF_OPS_PUBLIC_URL` | Exact HTTPS dashboard origin. Falls back to `APP_BASE_URL`. HTTP is allowed only on localhost or 127.0.0.1 for tests. |
| `SHOPIFY_SHOP_DOMAIN`, `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET` | Existing Reef Ops app for `corals-anonymous.myshopify.com`. |

The authenticated page checks the current shop and marker without writing. The first confirmed action creates the merchant-owned [Shop metafield definition](https://shopify.dev/docs/api/admin-graphql/2026-07/mutations/metafieldDefinitionCreate) if absent. It then verifies the definition and writes that mode’s marker as a `single_line_text_field` with an epoch-millisecond string. [Liquid can read the value](https://shopify.dev/docs/apps/build/metafields) without public Storefront API access. No theme file, customer cart, checkout or other store data is changed by this action.

After five failed confirmation attempts in one minute, that web process temporarily blocks further confirmations. Separately, each request rechecks the previous timestamp and enforces a one-minute cooldown across all instances for that mode. Shopify [compare-and-set](https://shopify.dev/docs/api/admin-graphql/2026-07/mutations/metafieldsSet) prevents concurrent overwrites. If confirmation fails, reload the page and check the last request before trying again. A failed definition or marker check blocks the write.

## Local verification

Run `npm run cart-recovery:test` for the route and Shopify mocks. After `npm run build:check`, run `npm run cart-recovery:browser` with Chrome installed. It serves the production build on loopback with fake credentials and intercepts outbound requests. It checks dashboard navigation, authentication, cancel, a rejected passphrase, confirmation, mobile layout and cooldown after reload.

The browser test saves screenshots and mock events in `test-results/cart-recovery/` and `test-results/cart-recovery-live/`. For storefront QA, read each `metafield.json`, load the corresponding theme tab with the previous value, then expose the event as `shop.metafields[event.namespace][event.key] = { value: event.value }` on the next mocked section request. Set the test clock to match the event time if needed. Check the idle reload once, deferral during active work, and no action for the opposite role or a different theme.
