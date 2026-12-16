import assert from "node:assert/strict";
import test from "node:test";
import { createIndex } from "../lib/reef-search/engine";
import type { SearchProduct, SearchVariant } from "../lib/reef-search/types";

function option(id: string, price = 999, available = true, sku = ""): SearchVariant {
  return { id, title: id, price, available, sku };
}
function product(
  id: string,
  type = "",
  variants = [option("Default Title")],
  tags: string[] = [],
): SearchProduct {
  return { id, title: id, handle: id.toLowerCase().replace(/ /g, "-"), variants, tags, image: null, type };
}
const sold = [option("Single Polyp", 9000, false)];

test("all products compete before pagination, independently of their input order", () => {
  const choices = Array.from({ length: 60 }, (_, i) => product("Purple Torch " + i, "TORCH"));
  const exact = product("Gold Torch", "TORCH");
  const listings = [
    ...choices,
    product("Gold Hammer"),
    product("Gold Carpet Anemone"),
    product("Indo Gold Torch"),
    product("Golden Sun Torch"),
    product("Blue Gold Torch", "TORCH", sold),
    exact,
  ];
  const { search } = createIndex(listings);
  const first = search("gold torch");
  assert.deepEqual([first.matches, first.related, first.sold, first.total], [3, 60, 1, 64]);
  assert.equal(first.items[0].product, exact);
  assert.equal(first.items[2].group, "match");
  assert.equal(first.items[3].group, "related");
  assert.equal(first.items.length, 24);
  const pages = [1, 2, 3].flatMap((page) => search("gold torch", { page }).items);
  assert.equal(new Set(pages.map((item) => item.product.id)).size, 64);
  assert.deepEqual(pages, createIndex(listings.reverse()).search("Gold Torch", { limit: 100 }).items);
  assert.equal(search("gold torch", { page: 4 }).items.length, 0);
  assert.equal(search("torch coral").related, 0);
});

test("only one sold-out direct hit leads available alternatives when there are no live matches", () => {
  const { search } = createIndex([
    product("Dragon Soul Favia"),
    product("Gold Torch"),
    product("Dragon Soul Torch", "TORCH", sold),
    product("Ultra Dragon Soul Indo Torch", "TORCH", sold),
  ]);
  const { items } = search("dragon soul torch");
  assert.deepEqual(
    items.map((x) => x.group),
    ["sold", "related", "sold"],
  );
  assert.equal(items[0].product.title, "Dragon Soul Torch");
  assert.deepEqual(
    search("dragon soul torch", { inStock: true }).items.map((x) => x.product.title),
    ["Gold Torch"],
  );
});

test("BTA uses product type and only suggests bubble tips, RFA includes flower anemones", () => {
  const { search } = createIndex([
    product("Sakura Pink Bubble Tip Anemone"),
    product("Pink Lantern Tip", "BUBBLETIPANEMONE"),
    product("Pink Carpet Anemone"),
    product("Rose Bubble Tip Anemone"),
    product("Pink Anemone Crab", "CRAB"),
    product("Pederson's Anemone Shrimp"),
    product("Blue Flower Anemone"),
  ]);
  const pink = search("pink BTA");
  assert.equal(pink.matches, 2);
  assert.equal(pink.related, 1);
  assert.equal(pink.items[2].product.title, "Rose Bubble Tip Anemone");
  assert.equal(search("RBTA").items[0].product.title, "Rose Bubble Tip Anemone");
  assert.equal(search("RFA").items[0].product.title, "Blue Flower Anemone");
  assert.equal(search("nems").total, 5);
  assert.equal(search("anemone crab").matches, 1);
});

test("preserve a specified subtype in alternatives and distinguish host species", () => {
  const { search } = createIndex([
    product("Pink Flower Anemone", "ANEMONE"),
    product("Ultra Rock Flower Anemone", "ANEMONE"),
    product("Blue Haddoni Carpet Anemone", "CARPETANEMONE"),
    product("Bubble Gum Pink Carpet Anemone", "CARPETANEMONE"),
    product("Rose Bubble Tip Anemone"),
    product("Pom Pom Anemone Crab", "CRAB"),
    product("Anemone Shrimp", "INVERTEBRATES"),
    product("Aiptasia (Nudibranch Food)", "ANEMONE"),
    product("Blue Leg Hermit Crab"),
    product("Decorator Crab"),
    product("Pink Branching Hammer"),
    product("Blue Wall Hammer"),
  ]);
  const related = (q: string) =>
    search(q).items.filter((x) => x.group === "related").map((x) => x.product.title);
  assert.deepEqual(related("pink flower nem"), ["Ultra Rock Flower Anemone"]);
  assert.deepEqual(related("blue rock nem"), ["Ultra Rock Flower Anemone", "Pink Flower Anemone"]);
  assert.deepEqual(related("blue bubble anemone"), ["Rose Bubble Tip Anemone"]);
  assert.deepEqual(related("pink haddoni anemone"), ["Blue Haddoni Carpet Anemone"]);
  assert.deepEqual(related("red hermit crab"), ["Blue Leg Hermit Crab"]);
  assert.deepEqual(related("gold wall hammer"), ["Blue Wall Hammer"]);
  assert.equal(search("anemones").total, 5);
  assert.equal(search("anem").total, 5);
  assert.equal(search("pink anemone").total, 5);
  assert.equal(search("anemone crab").matches, 1);
  assert.equal(search("anemone shrimp").matches, 1);
});

test("supply or freshwater searches do not recommend saltwater livestock", () => {
  const { search } = createIndex([
    product("Ocellaris Clownfish"),
    product("Clownfish Food"),
    product("Purple Torch"),
    product("Nassarius Snail"),
    product("Cleaner Shrimp"),
    product("Gold Torch Mystery Box"),
  ]);
  for (const term of ["clownfish food", "torch glue", "snail shells", "freshwater shrimp", "torch rack"]) {
    assert.equal(search(term).related, 0);
  }
  assert.equal(search("clownfish food").matches, 1);
  assert.equal(search("clownfish").total, 1);
  assert.equal(search("red torch").related, 1);
});

test("hobby shorthand preserves named look-alikes such as Clown Goby", () => {
  const { search } = createIndex([
    product("Ocellaris Clownfish", "FISH"),
    product("Yellow Clown Goby", "FISH"),
    product("Green Leather", "SOFTCORAL"),
    product("Red Lobo", "LOBOPHYLLIA"),
    product("Yellow Lobophyllia"),
    product("Chaeto Macroalgae"),
    product("Magician Zoa"),
  ]);
  for (const q of ["clown", "clowns", "ocellaris clown", "anemonefish"]) {
    assert.equal(search(q).items[0].product.title, "Ocellaris Clownfish");
  }
  assert.equal(search("clown goby").items[0].product.title, "Yellow Clown Goby");
  assert.equal(search("softies").matches, 1);
  assert.equal(search("lobos").matches, 2);
  assert.equal(search("chaetomorpha algae").matches, 1);
  assert.equal(search("zoanthus").matches, 1);
});

test("avoid false positives from namesakes, accessories and incidental colors", () => {
  const { search } = createIndex([
    product("Sour Tang Acropora", "ACROPORA"),
    product("Spotted Acropora Crab"),
    product("Coral Banded Shrimp", "SHRIMP"),
    product("Coralline Purple Encrusting Algae"),
    product("Corals Anonymous Gift Card", "Gift Card"),
    product("Quickset Coral Glue"),
    product("Gumdrop Coral Croucher", "FISH"),
    product("Aiptasia (Berghia Nudibranch Food)", "ANEMONE"),
    product("Pink Flagtail Shrimp Goby", "FISH"),
    product("Blue Starfish"),
    product("Gold Carpet Anemone"),
    product("Aiptasia Eating Filefish"),
    product("Ocellaris Clownfish"),
    product("Saltwater Butterfly Fish"),
  ]);
  assert.equal(search("corals").matches, 1);
  assert.equal(search("coral glue").matches, 1);
  assert.equal(search("coral banded shrimp").matches, 1);
  assert.equal(search("tang").total, 0);
  assert.equal(search("shrimp").total, 1);
  assert.equal(search("shrimp goby").matches, 1);
  assert.equal(search("nudibranch").total, 0);
  assert.equal(search("acro").total, 1);
  assert.equal(search("fish").total, 5);
  assert.equal(search("star fish").total, 1);
  assert.equal(search("clown fish").total, 1);
  assert.equal(search("gold torch").total, 0);
  assert.equal(search("cleaner shrimp").related, 1);
});

test("prefer crew collection over a bare CUC tag, never treat cucumber as shorthand", () => {
  const { search } = createIndex([
    product("Cerith Snail", "SNAIL", undefined, ["clean-up-crew"]),
    product("Sea Cucumber", "SEACUCUMBER"),
    product("Rainbow Digitata", "MONTIPORA", undefined, ["CUC"]),
  ]);
  for (const q of ["CUC", "C.U.C.", "clean-up crew", "cleanup crew", "clean up crew"]) {
    assert.equal(search(q).total, 1);
    assert.equal(search(q).items[0].product.title, "Cerith Snail");
  }
});

test("common aliases, final word prefixes, distinct substrings, and conservative typo correction", () => {
  const { search } = createIndex([
    product("Reef Green Star Polyp Soft Coral"),
    product("Acans Frag"),
    product("Acanthophyllia"),
    product("Orange Zoa"),
    product("Ocellaris Clownfish"),
    product("Blue Torch"),
    product("Rose Anemone"),
    product("Green Goniopora"),
    product("Goni's Garden", "GONIOPORA"),
  ]);
  for (const [a, b] of [
    ["GSP", "green star polyps"],
    ["ZOANTHIDS", "zoa"],
    ["anenome", "anemone"],
    ["goni", "gonipora"],
    ["torhc", "torches"],
    ["clown fish", "clownfihs"],
  ]) {
    assert.deepEqual(search(a).items, search(b).items);
    assert.ok(search(a).total > 0);
  }
  assert.equal(search("ocell").matches, 1);
  assert.equal(search("acan").total, 1);
  assert.equal(search("acanth").total, 1);
  assert.equal(search("unknown specimen").total, 0);
});

test("SKU and variant matches never combine sibling variants or substitute a different SKU", () => {
  const { search } = createIndex([
    product("Nassarius Snail", "SNAIL", [
      option("Small 15 pack", 1100, true, "T-15"),
      option("Large 5 pack", 700, false, "T-05"),
    ]),
    product("Gold Hammer", "HAMMER", [option("Large 5 pack")]),
    product("Nassarius Snail (Pack of 5)"),
    product("Dwarf Seahorse", "SEAHORSE", [
      option("1 Seahorse", 2200),
      option("Macroalgae (seahorses not included)", 1200),
    ]),
  ]);
  const five = search("Nassarius 5 pack");
  assert.deepEqual([five.matches, five.sold], [1, 1]);
  assert.equal(five.items[1].variant.title, "Large 5 pack");
  assert.equal(search("small nassarius 5 pack").total, 0);
  assert.equal(search("t-05").items[0].variant.id, "Large 5 pack");
  assert.equal(search("T-05", { inStock: true }).total, 0);
  assert.equal(search("T-05", { maxPrice: 699 }).total, 0);
  assert.equal(search("macroalgae").total, 0);
  assert.equal(search("Dwarf Seahorse").items[0].variant.price, 2200);
});

test("searchAll uses the same filters, prices and ranking as every page combined", () => {
  const items = Array.from({ length: 243 }, (_, i) =>
    product((i % 3 ? "Gold" : "Red") + " Torch " + i, "TORCH", [option("One", i + 99, i % 4 !== 0)]),
  );
  const { search, searchAll } = createIndex(items);
  for (const options of [{}, { sort: "price-asc" as const, inStock: true, minPrice: 134 }]) {
    const all = searchAll("gold torch", { ...options, page: 2, limit: 7 });
    const pages = [1, 2, 3].flatMap((page) => search("gold torch", { ...options, page, limit: 1000 }).items);
    assert.equal(all.page, 1);
    assert.equal(all.limit, all.total);
    assert.ok(all.total > 100);
    assert.deepEqual(all.items, pages);
    assert.equal(search("gold torch", { limit: 1000 }).items.length, 100);
  }
  assert.equal(searchAll("unrelated").total, 0);
  assert.equal(searchAll("").limit, 1);
});

test("separate retail and company scopes, filter and sort on the displayed variant", () => {
  const retail = createIndex([product("Gold Torch"), product("Purple Torch")]);
  const wholesale = createIndex([
    product("Gold Torch", "TORCH", [
      option("1 head", 699, false),
      option("2 heads", 1398),
      option("3 heads", 2097),
    ]),
    product("Green Torch", "TORCH", [option("1 head", 999)]),
    product("Pink Torch", "", [option("1 head", 1499)]),
  ]);
  assert.equal(retail.search("Gold Torch").items[0].variant.price, 999);
  assert.equal(wholesale.search("Gold Torch").items[0].variant.price, 1398);
  assert.equal(
    wholesale.search("torch").items.some((hit) => hit.product.title === "Purple Torch"),
    false,
  );
  const asc = wholesale.search("torch", { sort: "price-asc", inStock: true });
  assert.deepEqual(
    asc.items.map((x) => x.variant.price),
    [999, 1398, 1499],
  );
  const desc = wholesale.search("torch", { sort: "price-desc", type: "torch", maxPrice: 2097, minPrice: 999 });
  assert.deepEqual(
    desc.items.map((x) => x.variant.price),
    [2097, 999],
  );
  assert.equal(wholesale.search("torch", { minPrice: 999, maxPrice: 998 }).total, 0);
});

test("preserve distinct WYSIWYG specimens and suppress repeated listings", () => {
  const a = product("WYSIWYG Red Mushroom");
  const b = { ...a, id: "other", handle: "other" };
  const c = product("WYSIWYG Blue Mushroom");
  const { search } = createIndex([a, b, a, c]);
  const list = search("wysi mushroom");
  assert.equal(list.total, 3);
  assert.notEqual(list.items[0].product.title, list.items[1].product.title);
});

test("ignore checkout items, non-finite prices, empty terms and out-of-bounds queries", () => {
  const { search } = createIndex([
    product("Shipping Protection"),
    product("Shipping Box Charge"),
    product("Mushroom Mystery Box"),
    product("Shipping Fee", "Warranty"),
    product("Gold Torch", "", [option("Single", NaN)]),
  ]);
  for (const q of ["", "?", "  ", "the", "shipping", "torch", "t".repeat(250)]) {
    assert.equal(search(q).total, 0);
  }
  assert.equal(search("box", { limit: 10000 }).limit, 100);
  assert.equal(search("box", { limit: 0, page: -2 }).items[0].product.title, "Mushroom Mystery Box");
});

test("broad coral includes SPS and Candy Cane, and precise GSP excludes look-alikes", () => {
  const { search } = createIndex([
    product("Green Star Polyp Soft Coral", "SOFTCORAL"),
    product("Metallic Green Center Star Polyps Coral", "SOFTCORAL"),
    product("Star Polyp Green Toadstool Leather", "TOADSTOOL"),
    product("Green Peppermint Candy Cane", "CANDYCANE"),
    product("PC Rainbow Staghorn", "SPS"),
    product("Mystery Coral Fire Box", "Aquarium Decor"),
  ]);
  assert.equal(search("corals").total, 5);
  assert.equal(search("GSP").matches, 2);
  assert.equal(search("Mystery Coral Fire Box").matches, 1);
  assert.equal(search("GSP").items[0].product.title, "Green Star Polyp Soft Coral");
});

test("general reef searches favor named products, bundle searches favor requested boxes", () => {
  const { search } = createIndex([
    product("Zoa Mystery Box"),
    product("CA Pink Flamingo Zoa Colony"),
    product("Flying Scallop", "", undefined, ["clean-up-crew"]),
    product("Spider Conch Snail", "", undefined, ["clean-up-crew"]),
  ]);
  assert.equal(search("zoa").items[0].product.title, "CA Pink Flamingo Zoa Colony");
  assert.equal(search("zoa mystery").items[0].product.title, "Zoa Mystery Box");
  assert.equal(search("CUC").items[0].product.title, "Spider Conch Snail");
});
