import type { PickListSection } from "@/lib/pick-list/model";
import { pickProductGroups, pickVariantLabel } from "./format";

function csvCell(value: string | number) {
  if (typeof value === "number") return String(value);
  // CSV quoting is not enough to prevent spreadsheets from interpreting untrusted text as a formula.
  const text = /^(?:[\t\r\n]|\s*[=+@＝＋－＠-])/u.test(value) ? "'" + value : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function pickListCsv(sections: PickListSection[]) {
  const rows = ["Category,Subcategory,Product,Variant,SKU,Quantity,Order #s"];
  for (const section of sections) {
    for (const [subgroup, products] of pickProductGroups(section.products)) {
      for (const product of products) {
        for (const variant of product.variants) {
          rows.push([
            section.label,
            subgroup ?? "",
            product.title,
            pickVariantLabel(variant.title),
            variant.sku?.trim() ?? "",
            variant.quantity,
            variant.orderNumbers.join(", "),
          ].map(csvCell).join(","));
        }
      }
    }
  }
  // The UTF-8 marker helps Excel preserve accented names when opening the file directly.
  return "\ufeff" + rows.join("\r\n") + "\r\n";
}
