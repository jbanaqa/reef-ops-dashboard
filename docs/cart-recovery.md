# Corals Anonymous cart recovery

In **Storefront → Cart recovery**, check the **Preview only** or **Live storefront** badge and the theme number before using **Force Storefront Refresh**. Reenter the dashboard password or the separate admin passphrase if prompted. Choose **Confirm refresh** for a draft or **Confirm live refresh** to ask customers’ idle storefront tabs to reload.

A successful result means Shopify accepted the request. The panel shows the last request time for that mode in Pacific time. It cannot count reloads or reach tabs opened before the recovery code was installed.

## Scope and access

Set exactly one server target. Both modes are off by default. Setting both, using an invalid preview ID, or supplying a numeric live ID disables the control. The browser confirms the displayed theme number. Only the server selects the marker.

| Server setting | Liquid role | Shop marker |
| --- | --- | --- |
| `CART_REFRESH_DRAFT_THEME_ID=<numeric ID>` | `unpublished` | `reef_ops.cart_refresh_<numeric ID>` |
| `CART_REFRESH_LIVE_THEME_ID=auto` | `main` | `reef_ops.cart_live_refresh` |

The installed app lacks `read_themes`. In live mode Reef Ops checks [the public session section](https://coralsanonymous.com/?section_id=ca-session-state) without cookies, redirects or caching when the page opens and immediately before each Shopify mutation. It requires exactly one `template` bearing `data-ca-session-marker`, `data-scope="main"`, a positive numeric `data-theme-id` and `data-recovery-version="2"`. A timeout, unsupported theme, preview response or changed number blocks the request. Select **Recheck theme** and review the current number before confirming again. Discovery and Shopify’s write are separate operations. Avoid switching themes while sending a request.

To migrate, install the version 2 reader in the intended themes, remove the draft setting, and replace the old numeric live setting with `auto`. All protected live copies use the same marker and cooldown, including after a rollback. Reef Ops ignores older per-theme live markers. No server setting needs changing when another compatible copy goes live. An incompatible rollback disables sending until a protected theme is live again.

Preview mode accepts one server-configured ID of 1–20 digits without leading zeros. It never checks the public section and writes only that preview's marker. The Liquid reader must select its marker by role and use the preview's actual ID for unpublished themes. Unset both settings to stop new requests. Disabling the control does not retract an accepted request.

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

Run `npm run cart-recovery:test` for the route and Shopify mocks. After `npm run build:check`, run `npm run cart-recovery:browser` with Chrome installed. It serves the production build on loopback with fake credentials and intercepts outbound requests. It checks navigation, authentication, cancel, a rejected passphrase, confirmation, mobile layout, a live theme switch, cooldown after rollback and rejection of an unsupported storefront.

The browser test saves screenshots and mock events in `test-results/cart-recovery/` and `test-results/cart-recovery-live/`. For storefront QA, read each `metafield.json`, load the corresponding theme tab with the previous value, then expose the event as `shop.metafields[event.namespace][event.key] = { value: event.value }` on the next mocked section request. Set the test clock to match the event time if needed. Check the idle reload once, deferral during active work, and no action for the opposite role or a different preview ID.
