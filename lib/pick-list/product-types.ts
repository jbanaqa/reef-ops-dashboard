export const PICK_LIST_SECTIONS = [
  { id: "corals", label: "Corals" },
  { id: "macroalgae", label: "Macroalgae" },
  { id: "anemones", label: "Anemones" },
  { id: "inverts", label: "Inverts" },
  { id: "fish", label: "Fish" },
  { id: "supplies", label: "Supplies" },
  { id: "needs-category", label: "Needs category" },
] as const;

export type PickListSectionId = (typeof PICK_LIST_SECTIONS)[number]["id"];

// These are headings within Corals, not independent print sections.
const CORAL_GROUPS = [
  ["Hammer", ["hammer", "hammers", "hammer coral"]],
  ["Torch", ["torch", "torches", "torch coral"]],
  ["Frogspawn", ["frogspawn", "frogspawn coral"]],
  ["Frammer", ["frammer"]],
  ["Octospawn", ["octospawn"]],
  ["Euphyllia", ["euphyllia", "euphylia"]],
  ["Mushroom", ["mushroom", "mushrooms", "ricordea", "yuma", "rhodactis", "discosoma", "bounce", "jawbreaker"]],
  ["Zoa", ["zoa", "zoas", "zoanthid", "zoanthids"]],
  ["Acropora", ["acropora"]],
  ["Anacropora", ["anacropora"]],
  ["Montipora", ["montipora"]],
  ["SPS", ["sps", "pocillopora", "seriatopora", "psammocora", "pavona"]],
  ["Acan & Micromussa", ["acan", "acans", "acanthastrea", "micromussa"]],
  ["Acanthophyllia", ["acanthophyllia"]],
  ["Alveopora", ["alveopora"]],
  ["Australomussa", ["australomussa"]],
  ["Balanophyllia", ["balanophyllia"]],
  ["Blastomussa", ["blasto", "blastomussa"]],
  ["Bowerbanki", ["bowerbanki"]],
  ["Bubble Coral", ["bubble coral"]],
  ["Candy Cane", ["candy cane"]],
  ["Chalice", ["chalice", "echinopora"]],
  ["Cynarina", ["cynarina"]],
  ["Cyphastrea", ["cyphastrea"]],
  ["Duncan", ["duncan"]],
  ["Echinata", ["echinata"]],
  ["Elegance", ["elegance"]],
  ["Favia & Favites", ["favia", "favites"]],
  ["Fox Coral", ["fox coral"]],
  ["Galaxea", ["galaxea"]],
  ["Goniopora", ["goniopora"]],
  ["Gorgonian", ["gorgonian"]],
  ["Hydnophora", ["hydnophora"]],
  ["Indophyllia", ["indophyllia"]],
  ["Leptastrea", ["leptastrea"]],
  ["Leptoseris", ["leptoseris"]],
  ["Lobophyllia & Symphyllia", ["lobophyllia", "symphyllia"]],
  ["Merulina", ["merulina"]],
  ["Moseleya", ["moseleya"]],
  ["Pagoda", ["pagoda"]],
  ["Pectinia", ["pectinia"]],
  ["Plate", ["plate", "plate coral", "fungia"]],
  ["Platygyra", ["platygyra"]],
  ["Scoly", ["scoly", "scolymia"]],
  ["Soft Coral", ["soft coral", "carnation", "cloves", "sympodium", "toadstool", "xenia"]],
  ["Stylocoeniella", ["stylocoeniella"]],
  ["Sun Coral", ["sun coral"]],
  ["Trachy & Wellso", ["trachy", "trachyphyllia", "wellso", "wellsophyllia"]],
  ["Tubipora", ["tubipora"]],
  ["Wilsoni", ["wilsoni"]],
  ["Coral Pack", ["coral pack"]],
  ["Other Corals", ["coral", "corals", "lps"]],
] as const;

const SECTION_TYPES = [
  ["macroalgae", ["macroalgae"]],
  ["anemones", [
    "anemone", "anemones", "bubble tip anemone", "carpet anemone", "condy anemone",
    "hell fire anemone", "long tentacle anemone", "ritteri", "sebae anemone", "tube anemone",
  ]],
  ["inverts", [
    "inverts", "invertebrate", "invertebrates", "clam", "crab", "feather duster", "octopus",
    "sea cucumber", "sea squirt", "shrimp", "slug", "snail", "sponge", "starfish", "urchin", "worm",
  ]],
  ["fish", ["fish", "eel", "seahorse"]],
  ["supplies", ["supplies", "aquarium supplies", "aquarium equipment", "fish food"]],
] as const satisfies ReadonlyArray<readonly [PickListSectionId, readonly string[]]>;

export const PICK_LIST_CORAL_SUBGROUPS = Object.freeze(CORAL_GROUPS.map(([subgroup]) => subgroup));
type CoralSubgroup = (typeof PICK_LIST_CORAL_SUBGROUPS)[number];

export type PickListProductTypeMapping =
  | Readonly<{ sectionId: "corals"; subgroup: CoralSubgroup }>
  | Readonly<{ sectionId: Exclude<PickListSectionId, "corals">; subgroup: null }>;

function normalize(productType: string) {
  return productType.normalize("NFKC").toLowerCase().replace(/[\s_\-–—]+/g, "");
}

const types = new Map<string, PickListProductTypeMapping>();
function register(aliases: readonly string[], mapping: PickListProductTypeMapping) {
  const entry = Object.freeze(mapping);
  for (const alias of aliases) {
    const key = normalize(alias);
    const existing = types.get(key);
    if (existing && (existing.sectionId !== entry.sectionId || existing.subgroup !== entry.subgroup)) {
      throw new Error(`Conflicting pick-list mapping for ${alias}.`);
    }
    types.set(key, entry);
  }
}

for (const [subgroup, aliases] of CORAL_GROUPS) register(aliases, { sectionId: "corals", subgroup });
for (const [sectionId, aliases] of SECTION_TYPES) register(aliases, { sectionId, subgroup: null });

// Verified in the Corals Anonymous catalog on Nov 30, 2026. The merchant
// type "Aquarium Decor" is too broad to classify by name alone.
const aquariumDecorExceptions = new Map<string, CoralSubgroup>([
  ["gid://shopify/Product/5542241534112", "Coral Pack"], // Mystery Coral Fire Box
  ["gid://shopify/Product/7840825311458", "Balanophyllia"],
  ["gid://shopify/Product/8155915059426", "Mushroom"], // Mango Tango Rainbow Yuma Mushroom
]);

const NEEDS_CATEGORY = Object.freeze({ sectionId: "needs-category", subgroup: null } as const);

/** Classifies items for printing; never decides whether an order or item is eligible. */
export function resolvePickListProductType(
  productType: string | null | undefined,
  productId?: string | null,
): PickListProductTypeMapping {
  const key = normalize(productType ?? "");
  if (key === "aquariumdecor" && productId) {
    const subgroup = aquariumDecorExceptions.get(productId);
    if (subgroup) return { sectionId: "corals", subgroup };
  }
  return types.get(key) ?? NEEDS_CATEGORY;
}
