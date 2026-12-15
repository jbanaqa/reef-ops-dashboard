import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Liquid } from "liquidjs";
import sharp from "sharp";
import { GET as asset } from "../app/api/marketing/reefmas-assets/[file]/route";
import { rewardTemplate, shoppingTemplate } from "../lib/reefmas/program";

const liquid = new Liquid();
const template = readFileSync("shopify/reefmas-gift-card.liquid", "utf8");
const marker = "<!-- ORIGINAL_SHOPIFY_NOTIFICATION -->";
const fallback = "Regular gift card for {{ gift_card.initial_value }}";
const render = (patch: Record<string, unknown>): string => liquid.parseAndRenderSync(template.replace(marker, fallback), {
  shop: { currency: "USD" },
  gift_card: { currency: "USD", code: "Jade N100 K7PM 4X9R 2WQH", initial_value: 10000,
    url: "https://shop.example/gift_cards/private?key=one&two=2", customer: { first_name: "Jaden", accepts_marketing: true },
    template_suffix: shoppingTemplate, ...patch },
}).trim();

test("only designated, owner-only, USD Reefmas cards use the special notification", () => {
  assert.equal(template.split(marker).length, 2);
  for (const patch of [{ template_suffix: null }, { template_suffix: "birthday" },
    { template_suffix: "reefmas-2026-fake" }, { currency: "CAD" }, { recipient: { name: "Someone" } },
    { product: { id: 42 } }, { code: "" }, { url: "" }, { expires_on: "2027-01-01" }])
    assert.equal(render(patch), "Regular gift card for 10000");
  assert.equal(render({ template_suffix: null, initial_value: 5000 }), "Regular gift card for 5000");
  assert.equal(render({ initial_value: 7500 }), "Regular gift card for 7500");
});

test("reward value and actual selectable code match, both private links stay with Shopify", async () => {
  for (const amount of [50, 100]) {
    const code = "JADEN" + amount + "K7PM4X9R2WQH";
    const html = render({ initial_value: amount * 100, code: amount === 100 ? "Jade N100 K7PM 4X9R 2WQH" : code });
    assert.ok(html.includes("Enjoy $" + amount + " toward your next reef addition."));
    assert.equal(html.split(code).length, 2);
    assert.ok(html.includes(">" + code + "</td>"));
    assert.ok(!html.includes(amount === 50 ? "$100" : "$50"));
    assert.ok(html.includes("You earned it, Jaden!"));
    assert.match(html, /Discount code or gift card/);
    assert.equal(html.split('href="https://shop.example/gift_cards/private?key=one&amp;two=2"').length, 3);
    assert.doesNotMatch(html, /<script|onclick|41025|Press and hold|Thanks for your order/i);
    assert.match(html, /collections\/new-arrivals/);
    assert.ok(html.includes("reward-" + amount + "-v1.jpg"));
    const files = Array.from(html.matchAll(/<img [^>]*src="https:\/\/reef-ops-dashboard-production\.up\.railway\.app\/api\/marketing\/reefmas-assets\/([^"]+)"/g), m => m[1]);
    assert.deepEqual(files, ["reward-" + amount + "-v1.jpg", "reward-copy-v1.png"]);
    for (const file of files) {
      const response = await asset(new Request("https://example.com"), { params: Promise.resolve({ file }) });
      assert.equal(response.status, 200);
      const bytes = await response.arrayBuffer();
      assert.ok(bytes.byteLength < 300000);
      const { width, height } = await sharp(bytes).metadata();
      assert.deepEqual([width, height], file.endsWith(".jpg") ? [936, 790] : [64, 64]);
    }
  }
});

test("unsubscribed and unknown customers still get redemption details with no promotion", () => {
  for (const patch of [{ template_suffix: rewardTemplate }, { customer: { first_name: "Jane" } },
    { customer: { accepts_marketing: false } }, { customer: null }]) {
    const html = render(patch);
    assert.doesNotMatch(html, /Explore New Arrivals|collections\/new-arrivals/);
    assert.ok(html.includes("View gift card &amp; check balance"));
    assert.ok(html.includes("JADEN100K7PM4X9R2WQH"));
  }
  assert.match(render({ customer: null }), /You earned it!/);
  assert.match(render({ customer: { first_name: " <b> & " } }), /You earned it, &lt;b&gt; &amp;!/);
});
