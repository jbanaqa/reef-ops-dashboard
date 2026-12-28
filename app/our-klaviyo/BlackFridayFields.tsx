"use client";

import { useRef, useState } from "react";
import {
  BLACK_FRIDAY_DAILY_PRODUCTS,
  BLACK_FRIDAY_MAX_SECTION_PRODUCTS,
  BLACK_FRIDAY_MAX_SECTIONS,
  BLACK_FRIDAY_TODAY_GRID_PRODUCTS,
  type BlackFridayCollection,
  type BlackFridayDesign,
} from "@/lib/marketing/black-friday";
import {
  holidayDiscountPercent,
  MACRO_HOLIDAY_EXPANDED_COUNT,
  MACRO_HOLIDAY_PICK_COUNT,
  macroHolidayCampaignTemplate,
} from "@/lib/marketing/macro-holiday";
import type { CampaignEmailProduct } from "@/lib/marketing/rules";
import { useMarketingRequest } from "./MarketingBrand";

function move<T>(items: T[], index: number, direction: -1 | 1) {
  const next = index + direction;
  if (next < 0 || next >= items.length) return items;
  const reordered = [...items];
  [reordered[index], reordered[next]] = [reordered[next], reordered[index]];
  return reordered;
}

function productPath(value: string) {
  try {
    return new URL(value).pathname.replace(/\/+$/, "").toLowerCase();
  } catch {
    return value;
  }
}

function sameProduct(current: CampaignEmailProduct, product: CampaignEmailProduct) {
  return current.id === product.id || productPath(current.url) === productPath(product.url);
}

function HolidayDiscount({ product }: { product: CampaignEmailProduct }) {
  const percent = holidayDiscountPercent(product);
  return percent > 0 ? <b className="mk-holiday-discount">{percent}% off</b> : null;
}

function ProductThumbnail({ product }: { product: CampaignEmailProduct }) {
  if (!product.image) return null;
  // eslint-disable-next-line @next/next/no-img-element -- Shopify catalog image URLs are supplied by the search result.
  return <img className="mk-bf-product-photo" width={40} height={40} alt="" loading="lazy" src={product.image} />;
}

type FixedGrid = "reefmas" | "macro-holiday" | "snowglobe" | "last-call" | "new-year-2027";

function hasVariantChoices(grid?: FixedGrid) {
  return grid === "macro-holiday" || grid === "snowglobe" || grid === "last-call";
}

function ProductSearch({ products, limit, onPick, showVariant, fixedGrid, currentSlot }: {
  products: CampaignEmailProduct[];
  limit: number;
  onPick: (product: CampaignEmailProduct) => void;
  showVariant: boolean;
  fixedGrid?: FixedGrid;
  currentSlot?: CampaignEmailProduct;
}) {
  const request = useMarketingRequest();
  const variantChoices = hasVariantChoices(fixedGrid);
  const searchVersion = useRef(0);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CampaignEmailProduct[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");
  const isSelected = (product: CampaignEmailProduct) => products.some(current => {
    // A holiday pick can change size or refresh its price without allowing
    // the same Shopify product in two different positions.
    if (current === currentSlot) return current.url === product.url &&
      current.salePrice === product.salePrice && current.compareAtPrice === product.compareAtPrice &&
      current.image === product.image && current.stockQuantity === product.stockQuantity;
    return sameProduct(current, product);
  });

  async function search() {
    const terms = query.trim();
    if (!terms || searching) return;
    const version = ++searchVersion.current;
    setSearching(true);
    setSearched(false);
    setResults([]);
    setError("");
    try {
      const view = `${fixedGrid || "black-friday"}-products`;
      const result = await request<{ products: CampaignEmailProduct[] }>(
        `/api/marketing?view=${view}&q=${encodeURIComponent(terms)}`,
      );
      if (version !== searchVersion.current) return;
      setResults(result.products);
      setSearched(true);
    } catch (failure) {
      if (version === searchVersion.current) {
        setError(failure instanceof Error ? failure.message : "Could not load products. Try again.");
      }
    } finally {
      if (version === searchVersion.current) setSearching(false);
    }
  }

  return <>
    <label>Find a Shopify product
      <input
        autoFocus={!!fixedGrid}
        value={query}
        maxLength={120}
        placeholder="Search by name"
        onChange={(event) => {
          searchVersion.current++;
          setQuery(event.target.value);
          setResults([]);
          setSearching(false);
          setSearched(false);
          setError("");
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void search();
          }
        }}
      />
    </label>
    <button type="button" disabled={searching || !query.trim()} onClick={search}>{searching ? "Searching…" : "Search products"}</button>
    {!fixedGrid && products.length === limit && <p>Remove a product to make room for another.</p>}
    {error && <p role="alert" className="mk-editor-error">{error}</p>}
    {searched && !results.length && <p role="status">No matching available products. Try a shorter name.</p>}
    {results.length > 0 && <ul className="mk-bf-product-list" aria-label="Shopify search results">
      {results.map((product) => {
        const selected = isSelected(product);
        const variant = variantChoices && product.variantLabel ? ` · ${product.variantLabel}` : "";
        return <li key={variantChoices ? product.url : product.id}>
          <div className="mk-bf-product-info">
            <ProductThumbnail product={product} />
            <div>
              <strong>{product.title}</strong>
              {showVariant && product.variantLabel && <span>{product.variantLabel}</span>}
              {product.salePrice && <span>{product.salePrice}</span>}
              {fixedGrid === "last-call" && product.stockQuantity != null && <span>{product.stockQuantity} in stock</span>}
              {variantChoices && <HolidayDiscount product={product} />}
            </div>
          </div>
          <button
            type="button"
            aria-label={selected ? `${product.title} is selected` : `${fixedGrid ? "Choose" : "Add"} ${product.title}${variant}`}
            disabled={selected || (!fixedGrid && products.length >= limit)}
            onClick={() => onPick(product)}
          >{selected ? "Selected" : fixedGrid ? "Choose" : "Add"}</button>
        </li>;
      })}
    </ul>}
  </>;
}

type OptionalHolidayRow = {
  removed: CampaignEmailProduct[];
  remember: (products: CampaignEmailProduct[]) => void;
};

function HolidayRowControl({ products, reserved, row, onChange }: {
  products: CampaignEmailProduct[];
  reserved: CampaignEmailProduct[];
  row: OptionalHolidayRow;
  onChange: (products: CampaignEmailProduct[]) => void;
}) {
  const [pending, setPending] = useState<CampaignEmailProduct[] | null>(null);
  const expanded = products.length === MACRO_HOLIDAY_EXPANDED_COUNT;
  const used = [...products, ...reserved];
  const available = (product: CampaignEmailProduct) => !used.some(item => sameProduct(item, product));
  const picks = pending?.filter(available);
  function addRow(candidates: CampaignEmailProduct[]) {
    const next: CampaignEmailProduct[] = [];
    for (const pick of candidates) {
      if (!available(pick) || next.some(item => sameProduct(item, pick))) continue;
      next.push(pick);
      if (next.length === MACRO_HOLIDAY_PICK_COUNT) {
        setPending(null);
        onChange([...products, ...next]);
        return;
      }
    }
    // A customized draft may already use most of the presets in another
    // section. Keep the saved grid valid until the remaining picks are chosen.
    setPending(next);
  }
  function toggle() {
    if (picks) return setPending(null);
    if (expanded) {
      row.remember(products.slice(MACRO_HOLIDAY_PICK_COUNT));
      onChange(products.slice(0, MACRO_HOLIDAY_PICK_COUNT));
      return;
    }
    const defaults = macroHolidayCampaignTemplate.content.macroHoliday.sections[0].products;
    addRow([
      ...row.removed,
      ...defaults.slice(MACRO_HOLIDAY_PICK_COUNT),
      ...defaults.slice(0, MACRO_HOLIDAY_PICK_COUNT),
    ]);
  }
  return <>
    <div className="mk-bf-product-count mk-holiday-count">
      <strong>{products.length} products</strong>
      <button type="button" onClick={toggle}>
        {picks ? "Cancel" : expanded ? "Remove second row" : "Add second row"}
      </button>
    </div>
    {picks && <div className="mk-holiday-remaining">
      <p role="status">Choose {MACRO_HOLIDAY_PICK_COUNT - picks.length} more to complete the second row.</p>
      {picks.length > 0 && <p>{picks.map(product => product.title).join(" · ")}</p>}
      <ProductSearch key={picks.length} fixedGrid="macro-holiday" showVariant
        products={[...used, ...picks]} limit={MACRO_HOLIDAY_EXPANDED_COUNT}
        onPick={product => addRow([...picks, product])} />
    </div>}
  </>;
}

export function BlackFridayProductPicker({ products, limit, onChange, editVariantLabel = false, fixedGrid, reservedProducts = [], optionalRow }: {
  products: CampaignEmailProduct[];
  limit: number;
  onChange: (products: CampaignEmailProduct[]) => void;
  editVariantLabel?: boolean;
  fixedGrid?: FixedGrid;
  reservedProducts?: CampaignEmailProduct[];
  optionalRow?: OptionalHolidayRow;
}) {
  const [replacing, setReplacing] = useState<number | null>(null);
  const [editingLabels, setEditingLabels] = useState<number | null>(null);
  const replaceButton = useRef<HTMLButtonElement>(null);
  const reorderOnly = fixedGrid === "new-year-2027";
  const editLabels = fixedGrid === "macro-holiday" || fixedGrid === "last-call";
  const variantChoices = hasVariantChoices(fixedGrid);
  function updateProduct(index: number, patch: Partial<CampaignEmailProduct>) {
    onChange(products.map((current, position) => position === index ? { ...current, ...patch } : current));
  }
  return <div className="mk-bf-product-picker">
    {optionalRow ? (
      <HolidayRowControl products={products} reserved={reservedProducts} row={optionalRow} onChange={next => {
        setReplacing(null);
        setEditingLabels(null);
        onChange(next);
      }} />
    ) : (
      <div className="mk-bf-product-count"><strong>Selected products</strong><span>{products.length} / {limit}</span></div>
    )}
    {products.length === 0 && !fixedGrid && <p>Search Shopify to add products to this section.</p>}
    {products.length > 0 && <ul className="mk-bf-product-list" aria-label="Selected products">
      {products.map((product, index) => <li key={fixedGrid ? index : product.id}>
        <div className="mk-bf-product-info">
          {fixedGrid && <strong>{index + 1}</strong>}
          <ProductThumbnail product={product} />
          <div>
            {fixedGrid === "last-call" && index === 0 && <span>Featured product</span>}
            <strong>{product.title}</strong>
            {fixedGrid && product.variantLabel && <span>{product.variantLabel}</span>}
            {product.salePrice && <span>{product.salePrice}</span>}
            {fixedGrid === "last-call" && product.stockQuantity != null && <span>{product.stockQuantity} in stock</span>}
            {(variantChoices || reorderOnly) && <HolidayDiscount product={product} />}
          </div>
        </div>
        {!reorderOnly && editVariantLabel && <label>Variant label
          <input
            aria-label={`Variant label for ${product.title}`}
            value={product.variantLabel || ""}
            maxLength={120}
            onChange={event => updateProduct(index, { variantLabel: event.target.value })}
          />
        </label>}
        <div className="mk-campaign-builder-actions">
          <button type="button" aria-label={`Move ${product.title} up`} disabled={replacing !== null || editingLabels !== null || index === 0} onClick={() => onChange(move(products, index, -1))}>↑</button>
          <button type="button" aria-label={`Move ${product.title} down`} disabled={replacing !== null || editingLabels !== null || index === products.length - 1} onClick={() => onChange(move(products, index, 1))}>↓</button>
          {editLabels && <button type="button"
            aria-label={`${editingLabels === index ? "Close labels for" : "Edit labels for"} ${product.title}`}
            aria-expanded={editingLabels === index}
            onClick={() => {
              setReplacing(null);
              setEditingLabels(editingLabels === index ? null : index);
            }}
          >{editingLabels === index ? "Done" : "Edit labels"}</button>}
          {reorderOnly ? null : fixedGrid ? (
            <button type="button"
              ref={replacing === index ? replaceButton : undefined}
              aria-expanded={replacing === index}
              aria-label={`${replacing === index ? "Cancel replacing" : "Replace"} ${product.title}`}
              onClick={() => {
                setEditingLabels(null);
                setReplacing(replacing === index ? null : index);
              }}
            >{replacing === index ? "Cancel" : "Replace"}</button>
          ) : (
            <button type="button" aria-label={`Remove ${product.title}`} onClick={() => onChange(products.filter((_, itemIndex) => itemIndex !== index))}>Remove</button>
          )}
        </div>
        {editLabels && editingLabels === index && <>
          <label>Product name
            <input required maxLength={200} value={product.title}
              onChange={event => updateProduct(index, { title: event.target.value })} />
          </label>
          <label>Variant label
            <input maxLength={120} value={product.variantLabel || ""}
              onChange={event => updateProduct(index, { variantLabel: event.target.value })} />
          </label>
        </>}
        {!reorderOnly && replacing === index && <ProductSearch
          fixedGrid={fixedGrid}
          showVariant
          products={[...products, ...reservedProducts]}
          currentSlot={variantChoices ? product : undefined}
          limit={limit}
          onPick={next => {
            onChange(products.map((current, position) => position === index ? next : current));
            setReplacing(null);
            replaceButton.current?.focus();
          }}
        />}
      </li>)}
    </ul>}
    {!fixedGrid && <ProductSearch
      showVariant={editVariantLabel}
      products={products}
      limit={limit}
      onPick={product => onChange([...products, editVariantLabel ? product : { ...product, button: "View deal" }])}
    />}
  </div>;
}

export default function BlackFridayFields({ design, onChange }: {
  design: BlackFridayDesign;
  onChange: (design: BlackFridayDesign) => void;
}) {
  const patchSection = (id: string, patch: Partial<BlackFridayCollection>) =>
    onChange({
      ...design,
      sections: design.sections.map(section => section.id === id ? { ...section, ...patch } : section),
    });
  const [openSectionId, setOpenSectionId] = useState("");

  if (design.design === "today") {
    const picks = design.sections[0];
    return <>
      <details className="mk-editor-section mk-editor-disclosure" open>
        <summary><span>Limited Time Only</span><small>{design.dailyProducts.length} / {BLACK_FRIDAY_DAILY_PRODUCTS} products</small></summary>
        <div className="mk-editor-disclosure-body">
          <BlackFridayProductPicker
            products={design.dailyProducts}
            limit={BLACK_FRIDAY_DAILY_PRODUCTS}
            onChange={dailyProducts => onChange({ ...design, dailyProducts })}
          />
        </div>
      </details>
      {picks && <details className="mk-editor-section mk-editor-disclosure">
        <summary><span>More Black Friday Picks</span><small>{picks.products.length} / {BLACK_FRIDAY_TODAY_GRID_PRODUCTS} products</small></summary>
        <div className="mk-editor-disclosure-body">
          <BlackFridayProductPicker
            products={picks.products}
            limit={BLACK_FRIDAY_TODAY_GRID_PRODUCTS}
            onChange={products => patchSection(picks.id, { products })}
          />
        </div>
      </details>}
    </>;
  }

  return <>
    <details className="mk-editor-section mk-editor-disclosure">
      <summary><span>Daily Super Deals</span><small>{design.dailyProducts.length} / {BLACK_FRIDAY_DAILY_PRODUCTS} products</small></summary>
      <div className="mk-editor-disclosure-body">
        <p>The timer counts down to the next midnight Pacific time each time the email app fetches it. Some inboxes may show a saved or still image. The Daily Super Deals link takes shoppers to the current offers.</p>
        <label>Live Daily Super Deals URL
          <input type="url" maxLength={500} value={design.dailyDealsUrl} onChange={event => onChange({ ...design, dailyDealsUrl: event.target.value })} />
        </label>
        <BlackFridayProductPicker products={design.dailyProducts} limit={BLACK_FRIDAY_DAILY_PRODUCTS} onChange={dailyProducts => onChange({ ...design, dailyProducts })} />
      </div>
    </details>
    <section className="mk-editor-section" aria-label="Collection sections">
      <h3>Collection sections</h3>
      <p>Choose what appears below Daily Super Deals. Edit the heading, collection link and products for each section.</p>
      <div className="mk-campaign-section-list">
        {design.sections.map((section, index) => <details className="mk-campaign-builder-card" key={section.id} open={section.id === openSectionId || undefined} onToggle={event => {
          if (!event.currentTarget.open) setOpenSectionId(current => current === section.id ? "" : current);
        }}>
          <summary>{section.title.trim() || `Collection section ${index + 1}`} · {section.products.length} / {BLACK_FRIDAY_MAX_SECTION_PRODUCTS} products</summary>
          <div className="mk-campaign-builder-actions">
            <button type="button" disabled={index === 0} onClick={() => onChange({ ...design, sections: move(design.sections, index, -1) })}>Move up</button>
            <button type="button" disabled={index === design.sections.length - 1} onClick={() => onChange({ ...design, sections: move(design.sections, index, 1) })}>Move down</button>
            <button type="button" onClick={() => onChange({ ...design, sections: design.sections.filter(current => current.id !== section.id) })}>Remove section</button>
          </div>
          <label>Section title
            <input maxLength={100} value={section.title} onChange={event => patchSection(section.id, { title: event.target.value })} />
          </label>
          <label>Subtitle (optional)
            <input maxLength={160} value={section.subtitle || ""} onChange={event => patchSection(section.id, { subtitle: event.target.value })} />
          </label>
          <label>Collection link text
            <input maxLength={100} placeholder="Shop this collection" value={section.linkLabel || ""} onChange={event => patchSection(section.id, { linkLabel: event.target.value })} />
          </label>
          <label>Collection URL
            <input type="url" maxLength={500} placeholder="https://coralsanonymous.com/collections/…" value={section.linkUrl || ""} onChange={event => patchSection(section.id, { linkUrl: event.target.value })} />
          </label>
          <p className="mk-bf-link-help">The collection link appears below the products when you enter both fields.</p>
          <BlackFridayProductPicker products={section.products} limit={BLACK_FRIDAY_MAX_SECTION_PRODUCTS} onChange={products => patchSection(section.id, { products })} />
        </details>)}
      </div>
      {design.sections.length === 0 && <p>Add a collection section to feature more products below Daily Super Deals.</p>}
      <button type="button" disabled={design.sections.length >= BLACK_FRIDAY_MAX_SECTIONS} onClick={() => {
        const id = crypto.randomUUID();
        onChange({ ...design, sections: [...design.sections, { id, title: "New collection", linkLabel: "", linkUrl: "", products: [] }] });
        setOpenSectionId(id);
      }}>Add collection section</button>
      {design.sections.length >= BLACK_FRIDAY_MAX_SECTIONS && <p>You can add up to {BLACK_FRIDAY_MAX_SECTIONS} collection sections.</p>}
    </section>
  </>;
}
