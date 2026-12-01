import { Fragment, useState } from "react";
import type { PickListProduct, PickListSection } from "@/lib/pick-list/model";
import { pickDateLabel } from "./format";
import styles from "./pick-list.module.css";

function photoUrl(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function PickListPhoto({ src, title }: { src: string | null; title: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) {
    return <span className={styles.photoMissing} aria-label="No reference photo">—</span>;
  }

  // The Shopify image already has its requested size. Load and decode it for printing.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={title} width={64} height={64} loading="eager"
    decoding="async" referrerPolicy="no-referrer" className={styles.photo}
    onError={() => setFailed(src)} />;
}

function ProductRows({ product }: { product: PickListProduct }) {
  const productPhoto = photoUrl(product.photoUrl);
  const photos = product.variants.map(variant => photoUrl(variant.photoUrl) ?? productPhoto);
  const sharedPhoto = photos[0] && photos.every(photo => photo === photos[0]) ? photos[0] : productPhoto;
  const firstSpecific = photos.findIndex(photo => photo !== sharedPhoto);
  const leadingRows = firstSpecific >= 0 ? firstSpecific : product.variants.length;
  const firstShared = photos.indexOf(sharedPhoto);

  return (
    <tbody className={styles.product}>
      <tr className={styles.productTitle}>
        <td className={styles.photoCell} rowSpan={leadingRows + 1}>
          {leadingRows > 0 && <PickListPhoto src={sharedPhoto} title={product.title} />}
        </td>
        <th colSpan={4} scope="rowgroup">{product.title}</th>
      </tr>
      {product.variants.map((variant, index) => (
        <tr key={variant.id} className={styles.variant}>
          {index >= leadingRows && (
            <td className={styles.photoCell}>
              {photos[index] === sharedPhoto
                ? firstShared === index && <PickListPhoto src={sharedPhoto} title={product.title} />
                : photos[index] !== photos[index - 1] &&
                  <PickListPhoto src={photos[index]} title={`${product.title} — ${variant.title}`} />}
            </td>
          )}
          <td>{variantLabel(variant.title)}</td>
          <td>{variant.sku?.trim() || "—"}</td>
          <td className={styles.quantity}>{variant.quantity.toLocaleString("en-US")}</td>
          <td>{variant.orderNumbers.join(", ") || "—"}</td>
        </tr>
      ))}
    </tbody>
  );
}

function productGroups(products: PickListProduct[]) {
  const grouped = new Map<string | null, PickListProduct[]>();
  for (const product of products) {
    if (!product.variants.length) continue;
    const key = product.subgroup?.trim() || null;
    const group = grouped.get(key);
    if (group) group.push(product);
    else grouped.set(key, [product]);
  }
  return [...grouped];
}

function variantLabel(value: string | null) {
  const label = value?.trim();
  return label && !/^default(?: title)?$/i.test(label) ? label : "—";
}

export function PickListSheet({ section, date }: { section: PickListSection; date: string }) {
  const groups = productGroups(section.products);
  const titleId = `pick-sheet-${section.id}`;
  if (!groups.length) return null;
  return (
    <section className={styles.sheet} aria-labelledby={titleId}>
      <table className={styles.table} aria-labelledby={titleId}>
        <colgroup>
          <col className={styles.photoColumn} />
          <col className={styles.variantColumn} />
          <col className={styles.skuColumn} />
          <col className={styles.quantityColumn} />
          <col />
        </colgroup>
        <thead>
          <tr>
            <td colSpan={5} className={styles.sheetTitle}>
              <h2 id={titleId}>{section.label}</h2>
              <p>{pickDateLabel(date)}</p>
            </td>
          </tr>
          <tr className={styles.columnHeaders}>
            <th scope="col">Photo</th>
            <th scope="col">Variant</th>
            <th scope="col">SKU</th>
            <th scope="col" className={styles.quantity}>Quantity</th>
            <th scope="col">Order #s</th>
          </tr>
        </thead>
        {groups.map(([label, products]) => (
          <Fragment key={label ?? ""}>
            {label && (
              <tbody className={styles.subgroup}>
                <tr><th colSpan={5}>{label}</th></tr>
              </tbody>
            )}
            {products.map(product => <ProductRows key={product.id} product={product} />)}
          </Fragment>
        ))}
      </table>
    </section>
  );
}
