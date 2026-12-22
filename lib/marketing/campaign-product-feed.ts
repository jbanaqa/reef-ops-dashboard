import { getShopifyShopDomain, shopifyGraphql } from "./shopify";
import {
  type CampaignEmailProduct,
  type CampaignProductFeed,
  type CampaignProductFeedOrder,
  type Content,
} from "./rules";
import { recommendationHistory } from "./cart-feed";
import { currentMarketingBrand } from "./context";
import type { NewsletterProduct } from "./macro-newsletters";
import { MACROALGAE_STOREFRONT } from "./macro-black-friday";
import { MACRO_HOLIDAY_PHOTO_PREFIX } from "./macro-holiday";
import { blackFridayShopifyPhoto } from "./black-friday-badged-photo-url";

type ShopifyProduct = {
  id: string;
  title: string;
  handle: string;
  tags: string[];
  createdAt: string;
  onlineStoreUrl: string | null;
  featuredImage: { url: string } | null;
  variants: {
    nodes: Array<{
      id: string;
      title: string;
      availableForSale: boolean;
      inventoryQuantity?: number | null;
      inventoryPolicy?: string;
      inventoryItem?: { tracked: boolean };
      price: string;
      compareAtPrice: string | null;
      image: { url: string } | null;
    }>;
  };
};

type ProductsResponse = {
  data?: {
    products?: {
      nodes: ShopifyProduct[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  };
};

const PRODUCTS = `
  query MarketingCampaignProducts($after: String, $query: String!, $sortKey: ProductSortKeys!, $reverse: Boolean!, $withStock: Boolean! = false) {
    products(first: 50, after: $after, query: $query, sortKey: $sortKey, reverse: $reverse) {
      nodes {
        id title handle tags createdAt onlineStoreUrl
        featuredImage { url }
        variants(first: 10) {
          nodes {
            id title availableForSale price compareAtPrice image { url }
            inventoryQuantity @include(if: $withStock)
            inventoryPolicy @include(if: $withStock)
            inventoryItem @include(if: $withStock) { tracked }
          }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

function money(value: string | null) {
  if (!value) return undefined;
  const amount = Number(value);
  return Number.isFinite(amount)
    ? amount.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: 2,
      })
    : undefined;
}

function numberHash(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededShuffle<T>(items: T[], seed: string) {
  const result = [...items];
  let state = numberHash(seed) || 1;
  const random = () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  for (let index = result.length - 1; index > 0; index--) {
    const target = Math.floor(random() * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function feedQuery(feed: CampaignProductFeed) {
  if (!feed.tags.length) return "status:active";
  // Tag names are literal search values, including spaces and query punctuation.
  const tags = feed.tags.map((tag) => `tag:"${tag.replace(/[\\":()]/g, "\\$&")}"`).join(" OR ");
  return `status:active AND (${tags})`;
}

async function feedCatalog(feed: CampaignProductFeed) {
  const products: ShopifyProduct[] = [];
  let after: string | null = null;
  let complete = false;
  // A bounded catalogue read prevents a malformed store response from holding
  // campaign preparation indefinitely. Refuse to send rather than truncate.
  for (let page = 0; page < 10; page++) {
    const response: ProductsResponse = await shopifyGraphql<ProductsResponse>(
      PRODUCTS,
      {
        after,
        query: feedQuery(feed),
        ...shopifySort(feed.order),
      },
    );
    const connection = response.data?.products;
    if (!connection) throw new Error("Shopify did not return the product catalogue.");
    products.push(...connection.nodes);
    const eligible = eligibleProducts(products, feed);
    if (isShopifyOrdered(feed.order) && eligible.length >= feed.limit) {
      complete = true;
      break;
    }
    if (!connection.pageInfo.hasNextPage) {
      complete = true;
      break;
    }
    after = connection.pageInfo.endCursor;
    if (!after) throw new Error("Shopify product pagination was incomplete.");
  }
  if (!complete)
    throw new Error(`The ${feed.name} feed is too large to prepare safely in one request.`);
  return products;
}

function eligibleProducts(products: ShopifyProduct[], feed: CampaignProductFeed) {
  const wanted = new Set(feed.tags.map((tag) => tag.toLocaleLowerCase()));
  const eligible = products.filter((product) => {
    if (!product.onlineStoreUrl) return false;
    if (!product.variants.nodes.some((variant) => variant.availableForSale)) return false;
    return (
      wanted.size === 0 ||
      product.tags.some((tag) => wanted.has(tag.toLocaleLowerCase()))
    );
  });
  return eligible;
}

function shopifySort(order: CampaignProductFeedOrder) {
  if (order === "oldest") return { sortKey: "CREATED_AT", reverse: false };
  if (order === "title-asc") return { sortKey: "TITLE", reverse: false };
  if (order === "title-desc") return { sortKey: "TITLE", reverse: true };
  return { sortKey: "CREATED_AT", reverse: true };
}

function isShopifyOrdered(order: CampaignProductFeedOrder) {
  return ["newest", "oldest", "title-asc", "title-desc"].includes(order);
}

type Popularity = { sales: Map<string, number>; views: Map<string, number> };

function numericProductId(product: ShopifyProduct) {
  return product.id.split("/").pop() || product.id;
}

function productPrice(product: ShopifyProduct) {
  const variant = product.variants.nodes.find((item) => item.availableForSale);
  const amount = Number(variant?.price);
  return Number.isFinite(amount) ? amount : Number.POSITIVE_INFINITY;
}

export function sortCampaignProducts(
  products: ShopifyProduct[],
  order: CampaignProductFeedOrder,
  popularity?: Popularity,
) {
  const result = [...products];
  const newest = (a: ShopifyProduct, b: ShopifyProduct) =>
    Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id);
  if (order === "random") return result;
  if (order === "newest") return result.sort(newest);
  if (order === "oldest") return result.sort((a, b) => -newest(a, b));
  if (order === "title-asc")
    return result.sort((a, b) => a.title.localeCompare(b.title) || newest(a, b));
  if (order === "title-desc")
    return result.sort((a, b) => b.title.localeCompare(a.title) || newest(a, b));
  if (order === "price-low")
    return result.sort((a, b) => productPrice(a) - productPrice(b) || newest(a, b));
  if (order === "price-high")
    return result.sort((a, b) => productPrice(b) - productPrice(a) || newest(a, b));
  const scores = order === "best-selling" ? popularity?.sales : popularity?.views;
  return result.sort(
    (a, b) =>
      (scores?.get(numericProductId(b)) || 0) -
        (scores?.get(numericProductId(a)) || 0) || newest(a, b),
  );
}

function emailProduct(
  product: ShopifyProduct,
  variant = product.variants.nodes.find((item) => item.availableForSale)!,
): CampaignEmailProduct {
  return {
    id: product.id,
    title: product.title,
    url:
      product.onlineStoreUrl ||
      `https://${getShopifyShopDomain()}/products/${product.handle}`,
    image: variant.image?.url || product.featuredImage?.url,
    salePrice: money(variant.price),
    compareAtPrice: money(variant.compareAtPrice),
    button: "Shop now",
    showSalePrice: true,
    showCompareAtPrice: true,
    showButton: true,
  };
}

async function manualProductSearch(value: string, withStock = false): Promise<ShopifyProduct[]> {
  const terms = value.trim().slice(0, 120).match(/[\p{L}\p{N}]+/gu) || [];
  if (!terms.length) return [];
  // Prefix each literal word so partial names such as "Chaeto" find
  // "Chaetomorpha" without interpreting staff input as search operators.
  const query = `status:active AND ${terms.map(term => `title:${term}*`).join(" AND ")}`;
  const response = await shopifyGraphql<ProductsResponse>(PRODUCTS, { after: null, query, sortKey: "TITLE", reverse: false, withStock });
  if (!response.data?.products) throw new Error("Shopify did not return the product catalogue.");
  return response.data.products.nodes
    .filter(product => product.onlineStoreUrl && product.variants.nodes.some(variant => variant.availableForSale))
    .slice(0, 20);
}

/** A bounded staff search returns choices, never a saved automatic feed. */
export async function manualNewsletterProducts(value: string): Promise<NewsletterProduct[]> {
  if (currentMarketingBrand() !== "macroalgae-farms") throw new Error("Choose Macroalgae Farms to select newsletter products.");
  return (await manualProductSearch(value)).map(product => ({
    ...emailProduct(product), url: `https://www.macroalgaefarms.com/products/${product.handle}`,
    portion: "", pricePrefix: "From", alt: product.title, button: "View product", showCompareAtPrice: false,
  }));
}

// Holiday cards advertise one specific portion and price. Keep every available
// choice separate so selecting a product never substitutes a different size.
export async function manualMacroHolidayProducts(value: string): Promise<CampaignEmailProduct[]> {
  if (currentMarketingBrand() !== "macroalgae-farms") throw new Error("Choose Macroalgae Farms to select Holiday Sale products.");
  return (await manualProductSearch(value)).flatMap(product => product.variants.nodes.flatMap(variant => {
    const id = variant.id.split("/").at(-1);
    if (!variant.availableForSale || !id || !/^\d+$/.test(id)) return [];
    const card = emailProduct(product, variant);
    if (!card.image?.startsWith(MACRO_HOLIDAY_PHOTO_PREFIX) || !card.salePrice) return [];
    const url = new URL("/products/" + product.handle, MACROALGAE_STOREFRONT);
    url.searchParams.set("variant", id);
    return [{
      id: variant.id, title: card.title, image: card.image, url: url.href,
      variantLabel: variant.title === "Default Title" ? undefined : variant.title?.trim(),
      salePrice: card.salePrice,
      compareAtPrice: Number(variant.compareAtPrice) > Number(variant.price) ? card.compareAtPrice : undefined,
    }];
  }));
}

export async function manualReefmasProducts(value: string, { allVariants = false, withStock = false } = {}): Promise<CampaignEmailProduct[]> {
  if (currentMarketingBrand() !== "corals-anonymous") throw new Error("Choose Corals Anonymous to select Reefmas picks.");
  return (await manualProductSearch(value, withStock)).flatMap(product => {
    const available = product.variants.nodes
      .filter(v => v.availableForSale && (v.image?.url || product.featuredImage?.url))
      .sort((a, b) => Number(a.price) - Number(b.price));
    return (allVariants ? available : available.slice(0, 1)).flatMap(variant => {
      const card = emailProduct(product, variant);
      const id = variant.id.split("/").at(-1)!;
      if (allVariants && (!/^\d+$/.test(id) || !blackFridayShopifyPhoto(card.image || "") || !(Number(variant.price) > 0))) return [];
      const url = new URL("/products/" + product.handle, "https://coralsanonymous.com");
      url.searchParams.set("variant", id);
      // Capture a finite stock count only when the merchant actually limits sales to that quantity.
      const finiteStock = withStock && variant.inventoryItem?.tracked && variant.inventoryPolicy === "DENY";
      if (finiteStock && variant.inventoryQuantity != null && variant.inventoryQuantity <= 0) return [];
      return [{
        ...card, id: allVariants ? variant.id : card.id, url: url.href,
        ...(finiteStock && variant.inventoryQuantity ? { stockQuantity: variant.inventoryQuantity } : {}),
        variantLabel: variant.title === "Default Title" ? undefined : variant.title?.trim(),
        compareAtPrice: Number(variant.compareAtPrice) > Number(variant.price) ? card.compareAtPrice : undefined,
      }];
    });
  });
}

export async function manualBlackFridayProducts(value: string): Promise<CampaignEmailProduct[]> {
  const macro = currentMarketingBrand() === "macroalgae-farms";
  return (await manualProductSearch(value)).map(product => {
    const variants = product.variants.nodes.filter(variant => variant.availableForSale);
    const cheapest = variants.reduce((current, variant) => Number(variant.price) < Number(current.price) ? variant : current);
    const card = emailProduct(product, cheapest);
    const compareAtPrice = Number(cheapest.compareAtPrice) > Number(cheapest.price) ? card.compareAtPrice : undefined;
    if (macro) {
      const url = new URL(`/products/${product.handle}`, MACROALGAE_STOREFRONT);
      const variantLabel = cheapest.title?.trim();
      if (variantLabel && variantLabel !== "Default Title") {
        url.searchParams.set("variant", cheapest.id.split("/").at(-1)!);
        return { ...card, url: url.href, compareAtPrice, variantLabel };
      }
      return { ...card, url: url.href, compareAtPrice };
    }
    return {
      ...card,
      url: `https://coralsanonymous.com/products/${product.handle}`,
      salePrice: card.salePrice && variants.some(variant => Number(variant.price) !== Number(cheapest.price))
        ? "From " + card.salePrice : card.salePrice,
      compareAtPrice,
      button: "View deal",
    };
  });
}

export async function resolveCampaignProductFeeds(
  source: Content,
  seed = "campaign-preview",
) {
  const layout = source.campaignLayout;
  if (!layout?.sections.some((section) => section.type === "products" && section.feed))
    return source;
  const feeds = layout.sections.flatMap((section) =>
    section.type === "products" && section.feed
      ? [{ sectionId: section.id, feed: section.feed }]
      : [],
  );
  const catalogs = new Map(
    await Promise.all(
      feeds.map(
        async ({ sectionId, feed }) =>
          [sectionId, await feedCatalog(feed)] as const,
      ),
    ),
  );
  const needsPopularity = feeds.some(({ feed }) =>
    ["best-selling", "most-viewed"].includes(feed.order),
  );
  const popularity = needsPopularity ? await recommendationHistory() : undefined;
  return {
    ...source,
    campaignLayout: {
      ...layout,
      sections: layout.sections.map((section) => {
        if (section.type !== "products" || !section.feed) return section;
        const matching = sortCampaignProducts(
          eligibleProducts(catalogs.get(section.id) || [], section.feed),
          section.feed.order,
          popularity,
        );
        const selected =
          section.feed.order === "random"
            ? seededShuffle(matching, `${seed}:${section.id}:${section.feed.key}`)
            : matching;
        return {
          ...section,
          products: selected.slice(0, section.feed.limit).map(product => emailProduct(product)),
        };
      }),
    },
  } satisfies Content;
}

/** Resolve the Welcome social grid with the same Shopify selection as campaign feeds. */
export async function resolveWelcomeSocialProducts(source: Content, seed: string) {
  const feed = source.socialProductFeed;
  if (!feed) return source;
  const resolved = await resolveCampaignProductFeeds({
    ...source,
    campaignLayout: {
      navigation: [],
      sections: [{ id: "welcome-social-products", type: "products", feed, products: [] }],
      style: source.campaignLayout?.style || {
        fontFamily: "Arial", emailBackground: "#fff", contentBackground: "#fff",
        textColor: "#080808", salePriceColor: "#e84218", buttonBackground: "#e69a49",
        buttonTextColor: "#fff", productAlignment: "center", productGap: 12,
        sectionPadding: 12, productImageWidth: 168, buttonRadius: 4,
        titleSize: 15, priceSize: 15,
      },
    },
  }, seed);
  const section = resolved.campaignLayout?.sections[0];
  const products = section?.type === "products" ? section.products : [];
  if (!products.length) throw new Error("Welcome social product feed returned no eligible products.");
  return {
    ...source,
    products: products.map((product) => ({
      title: product.title,
      url: product.url,
      image: product.image,
      price: product.salePrice,
      compareAtPrice: product.compareAtPrice,
    })),
  } satisfies Content;
}
