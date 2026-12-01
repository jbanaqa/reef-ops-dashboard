import assert from "node:assert/strict";
import test from "node:test";

import { pickListCsv } from "../app/pick-list/csv";

test("exports grouped variants as UTF-8 CSV with safe text fields and blank optional fields", () => {
  const csv = pickListCsv([{
    id: "corals",
    label: "Corals",
    products: [{
      id: "zoa",
      title: 'Zoë, "Blue"\nZoa',
      subgroup: "Zoa",
      photoUrl: null,
      variants: [{
        id: "default",
        title: "Default Title",
        sku: null,
        quantity: 2,
        orderNumbers: ["#1001", "#1002"],
        photoUrl: null,
      }, {
        id: "two",
        title: "Two frags",
        sku: "=stock-2",
        quantity: 1,
        orderNumbers: ["#1002"],
        photoUrl: null,
      }],
    }],
  }]);

  assert.equal(csv, [
    "\uFEFFCategory,Subcategory,Product,Variant,SKU,Quantity,Order #s",
    'Corals,Zoa,"Zoë, ""Blue""\nZoa",,,2,"#1001, #1002"',
    `Corals,Zoa,"Zoë, ""Blue""\nZoa",Two frags,'=stock-2,1,#1002`,
    "",
  ].join("\r\n"));
});
