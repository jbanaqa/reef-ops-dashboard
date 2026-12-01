import assert from "node:assert/strict";
import test from "node:test";

import { resolvePickListProductType } from "../lib/pick-list/product-types";

test("keeps coral subtypes in a single print section but retains their useful subheadings", () => {
  const subgroups = [
    ["HAMMER", "Hammer"],
    ["TORCH", "Torch"],
    ["FROGSPAWN", "Frogspawn"],
    ["MUSHROOM", "Mushroom"],
    ["DISCOSOMA", "Mushroom"],
    ["RICORDEA", "Mushroom"],
    ["ZOA", "Zoa"],
  ] as const;

  for (const [type, subgroup] of subgroups) {
    const classification = resolvePickListProductType(type);
    assert.equal(classification.sectionId, "corals", type);
    assert.equal(classification.subgroup, subgroup, type);
  }

  assert.equal(resolvePickListProductType("PLATE").sectionId, "corals");
});

test("maps stocked livestock and supplies to their own top-level sheets", () => {
  const examples = [
    ["BUBBLETIPANEMONE", "anemones"],
    ["CARPETANEMONE", "anemones"],
    ["MACROALGAE", "macroalgae"],
    ["SEACUCUMBER", "inverts"],
    ["SHRIMP", "inverts"],
    ["FISH", "fish"],
    ["SEAHORSE", "fish"],
    ["Aquarium Supplies", "supplies"],
  ] as const;

  for (const [type, sectionId] of examples) {
    const classification = resolvePickListProductType(type);
    assert.equal(classification.sectionId, sectionId, type);
    assert.equal(classification.subgroup, null, type);
  }
});

test("uses exact aliases after normalizing case, surrounding space, and simple separators", () => {
  const examples = [
    ["  tORCH  ", "TORCH"],
    ["frammer", "FRAMMER"],
    ["  bubble-tip anemone ", "BUBBLETIPANEMONE"],
    [" HELL-FIRE ANEMONE ", "HELLFIREANEMONE"],
    ["Sea Cucumber", "SEACUCUMBER"],
    [" Aquarium   Supplies ", "Aquarium Supplies"],
  ] as const;

  for (const [alias, observed] of examples) {
    const expected = resolvePickListProductType(observed);
    assert.notEqual(expected.sectionId, "needs-category", observed);
    assert.deepEqual(resolvePickListProductType(alias), expected, alias);
  }
});

test("keeps ambiguous, unknown, non-stock, and blank types visible for review rather than guessing", () => {
  const reviewTypes = [
    null, undefined, "", "   ", "warranty", "Gift Card", "Aquarium Decor",
    "Fish-like something", "unmapped new type", "constructor",
  ];

  for (const type of reviewTypes) {
    const classification = resolvePickListProductType(type);
    assert.equal(classification.sectionId, "needs-category", String(type));
    assert.equal(classification.subgroup, null, String(type));
  }
});

test("uses verified product exceptions only when the saved type is ambiguous Aquarium Decor", () => {
  const verified = [
    ["gid://shopify/Product/5542241534112", "Coral Pack"],
    ["gid://shopify/Product/7840825311458", "Balanophyllia"],
    ["gid://shopify/Product/8155915059426", "Mushroom"],
  ] as const;

  for (const [productId, subgroup] of verified) {
    assert.deepEqual(resolvePickListProductType("  AQUARIUM-Decor ", productId), { sectionId: "corals", subgroup });
    assert.deepEqual(resolvePickListProductType("ZOA", productId), { sectionId: "corals", subgroup: "Zoa" });
    assert.equal(resolvePickListProductType(null, productId).sectionId, "needs-category");
  }

  assert.equal(resolvePickListProductType("Aquarium Decor", "gid://shopify/Product/123").sectionId, "needs-category");
});

test("covers the catalog snapshot except known non-stock and ambiguous type labels", () => {
  // Exact Corals Anonymous Shopify product-type labels observed on 2026-11-30.
  // This checks coverage without hardcoding one expected category per catalog label.
  const observedTypes = [
    "ACANS", "ACANTHOPHYLLIA", "ACROPORA", "ALVEOPORA", "ANACROPORA", "ANEMONE",
    "Anemone", "Aquarium Decor", "aquarium decor", "AUSTRALOMUSSA", "BLASTO", "BOUNCE",
    "BOWERBANKI", "BUBBLE CORAL", "bubble tip anemone", "BUBBLETIPANEMONE", "CANDYCANE",
    "CARNATION", "CARPETANEMONE", "CHALICE", "CLAM", "CLOVES", "CONDYANEMONE", "CORALPACK",
    "CRAB", "CYNARINA", "CYPHASTREA", "DISCOSOMA", "DUNCAN", "Duncan", "ECHINATA", "Echinopora",
    "EEL", "ELEGANCE", "elegance", "FAVIA", "FAVITES", "FEATHER DUSTER", "FISH", "FOXCORAL",
    "FRAMMER", "Frammer", "FROGSPAWN", "GALAXEA", "Gift Card", "GONIOPORA", "GORGONIAN",
    "HAMMER", "HELL FIRE ANEMONE", "HELLFIREANEMONE", "HYDNOPHORA", "INDOPHYLLIA",
    "INVERTEBRATES", "JAWBREAKER", "LEPTASTREA", "LEPTOSERIS", "LOBOPHYLLIA",
    "LONGTENTACLEANEMONE", "MACROALGAE", "Merulina", "MICROMUSSA", "MONTIPORA", "MOSELEYA",
    "MUSHROOM", "OCTOPUS", "OCTOSPAWN", "PAGODA", "PAVONA", "PECTINIA", "PLATE", "PLATYGYRA",
    "POCILLOPORA", "PSAMMOCORA", "RHODACTIS", "RICORDEA", "Ritteri", "SCOLY", "SEACUCUMBER",
    "SEAHORSE", "SEASQUIRT", "SEBAEANEMONE", "SERIATOPORA", "SHRIMP", "SLUG", "SNAIL",
    "SOFTCORAL", "SPONGE", "SPS", "STARFISH", "STYLOCOENIELLA", "SUNCORAL", "Symphyllia",
    "SYMPODIUM", "TOADSTOOL", "TORCH", "TRACHY", "TUBEANEMONE", "TUBIPORA", "URCHIN",
    "warranty", "WELLSO", "WILSONI", "WORM", "XENIA", "YUMA", "ZOA",
  ];

  assert.equal(new Set(observedTypes).size, 106);
  const manualReview = observedTypes.filter((type) => resolvePickListProductType(type).sectionId === "needs-category");
  assert.deepEqual(manualReview, ["Aquarium Decor", "aquarium decor", "Gift Card", "warranty"]);
});
