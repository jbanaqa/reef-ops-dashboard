import type { SearchProduct, SearchOptions, SearchPage, SearchHit } from "./types";

type Variant = SearchProduct["variants"][number];
type Entry = {
  product: SearchProduct;
  title: string;
  titleWords: Set<string>;
  words: Set<string>;
  variants: { variant: Variant; sku: string; words: Set<string> }[];
};
type Ranked = { hit: SearchHit; score: number; title: string };

const aliases = new Map(
  Object.entries({
    bta: "bubble tip anemone",
    btas: "bubble tip anemone",
    rbta: "rose bubble tip anemone",
    gbta: "green bubble tip anemone",
    rfa: "rock flower anemone",
    rfas: "rock flower anemone",
    nem: "anemone",
    nems: "anemone",
    anem: "anemone",
    anemo: "anemone",
    anemon: "anemone",
    clowns: "clownfish",
    clownfishes: "clownfish",
    anemonefish: "clownfish",
    softies: "soft coral",
    softy: "soft coral",
    softie: "soft coral",
    lobo: "lobophyllia",
    lobos: "lobophyllia",
    zoanthus: "zoa",
    zooanthid: "zoa",
    zooanthids: "zoa",
    zoanthids: "zoa",
    zoanthid: "zoa",
    zoas: "zoa",
    goni: "goniopora",
    gonis: "goniopora",
    blasto: "blastomussa",
    blastos: "blastomussa",
    acro: "acropora",
    acros: "acropora",
    monti: "montipora",
    montis: "montipora",
    chaetomorpha: "chaeto",
    gsp: "green star polyp",
    wysi: "wysiwyg",
    ricordia: "ricordea",
    anenome: "anemone",
    anenomes: "anemone",
    anenomie: "anemone",
    gongiopora: "goniopora",
    goniapora: "goniopora",
    euphylliaa: "euphyllia",
    bilenny: "blenny",
    mushrpooms: "mushroom",
    anemones: "anemone",
    gobies: "goby",
    blennies: "blenny",
    colonies: "colony",
    torches: "torch",
    scolymia: "scoly",
    trachyphyllia: "trachy",
    invertebrates: "invert",
    invertebrate: "invert",
    bubbletipanemone: "bubble tip anemone",
    carpetanemone: "carpet anemone",
    tubeanemone: "tube anemone",
    condyanemone: "condy anemone",
    longtentacleanemone: "long tentacle anemone",
    sebaeanemone: "sebae anemone",
    softcoral: "soft coral",
    candycane: "candy cane",
    coralpack: "coral pack",
    bubbletip: "bubble tip",
    seacucumber: "sea cucumber",
    seasquirt: "sea squirt",
    suncoral: "sun coral",
    foxcoral: "fox coral",
    hellfireanemone: "hellfire anemone",
    acanth: "acanthophyllia",
  }),
);

function normalize(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f’']/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\b(c u c|clean ?up crew)\b/g, "cuc")
    .replace(
      /\b(clown|star|box|butterfly|lion|pipe|angel|cardinal|file|hawk|rabbit|puffer|trigger) fish\b/g,
      "$1fish",
    )
    .replace(/\bsea stars?\b/g, "starfish")
    .replace(/\bsea horses?\b/g, "seahorse")
    .replace(/\bfrog spawn\b/g, "frogspawn")
    .replace(/\bmacro algae\b/g, "macroalgae")
    .replace(/\b(?:chaeto|chaetomorpha) algae\b/g, "chaeto")
    .replace(/\bocellaris clown\b/g, "ocellaris clownfish")
    .replace(/\bmidas benny\b/g, "midas blenny")
    .replace(
      /\b(acan|hammer|mushroom|coral|anemone|frag|pack|head|tip|invert|clam|snail|crab|shrimp|urchin|polyp|card|tank|duncan|wrasse|seahorse|nudibranch|tang|sponge|conch|eel|starfish|zoanthid|rock|colony|gorgonian)s\b/g,
      "$1",
    )
    .replace(/\b[a-z]+\b/g, (word) => aliases.get(word) ?? word);
}

function names(value: string) {
  return new Set(value.split(" "));
}
const fish = names(
  "clownfish damselfish lionfish pipefish boxfish butterflyfish triggerfish pufferfish filefish hawkfish angelfish rabbitfish cardinalfish wrasse blenny tang goby seahorse chromis dragonet jawfish dottyback anthias grouper basslet eel guppy molly",
);
const inverts = names(
  "snail crab shrimp urchin starfish nudibranch conch clam worm sponge lobster scallop slug cucumber squirt jellyfish chiton",
);
const largePolyp = names(
  "torch hammer frogspawn acan acanthophyllia goniopora duncan favia favites blastomussa scoly trachy chalice elegance alveopora galaxea cynarina octospawn frammer lobophyllia echinata fungia plate leptoseris platygyra wilsoni pectinia micromussa bowerbanki wellso pagoda",
);
const smallPolyp = names("acropora montipora stylophora pocillopora seriatopora pavona psammocora anacropora");
const coral = new Set([
  ...largePolyp,
  ...smallPolyp,
  ...names(
    "zoa mushroom yuma rhodactis discosoma ricordea gorgonian xenia leather sympodium tubipora toadstool cloves cyphastrea carnation jawbreaker bounce hydnophora leptastrea stylocoeniella echinopora merulina",
  ),
]);
const subjects = new Set([...coral, ...fish, ...inverts, "anemone", "macroalgae"]);
const categories = names("fish invert coral lps sps wysiwyg euphyllia cuc");
const common = names("the of in and for with a");
const corrections = [...subjects, "euphyllia", "ocellaris", "nassarius"];
// An animal named in a request for supplies is not a useful substitute for the supplies.
const skipSuggestions = names(
  "food feed feeding pellets flakes seaweed nori glue equipment tank aquarium supplies shell shells rack plugs plug care disease treatment pox freshwater",
);

// Permit one missing, inserted, substituted or transposed character only when
// an unknown word unambiguously points to a known reef term.
function near(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length)
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  return (
    a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
  );
}

function entry(product: SearchProduct, crewCollection: boolean): Entry | undefined {
  const title = normalize(product.title);
  if (
    !title ||
    /^warranty$/i.test(product.type) ||
    /^shipping-(protection|box-charge)\b/i.test(product.handle) ||
    /^shipping (protection|box charge)\b/.test(title)
  )
    return;
  const type = normalize(product.type);
  const words = names((title + " " + type).trim());
  const has = (set: Set<string>) => Array.from(words).some((word) => set.has(word));
  const isFish = type === "fish" || fish.has(type) || (!type && has(fish));
  if (isFish) words.add("fish");
  if (!isFish && !type.includes("anemone") && has(inverts)) words.add("invert");
  if (!isFish && !words.has("invert") && !words.has("anemone") && !words.has("macroalgae")) {
    for (const tag of product.tags) {
      if (/^(sps|lps|soft coral|beginner coral)$/i.test(tag)) {
        normalize(tag)
          .split(" ")
          .forEach((word) => words.add(word));
      }
    }
    if (has(largePolyp) || type === "candy cane") words.add("lps");
    if (has(smallPolyp)) words.add("sps");
    if (has(coral) || words.has("lps") || words.has("sps")) words.add("coral");
    if (/\b(discosoma|yuma|rhodactis|ricordea)\b/.test(type || title)) words.add("mushroom");
    if (words.has("torch") || words.has("hammer") || words.has("frogspawn")) words.add("euphyllia");
  }
  if (words.has("golden")) words.add("gold");
  if (words.has("anemone") && words.has("flower")) words.add("rock");
  // Most tags are operational or promotional, and would pollute free-text results.
  if (product.tags.some((t) => /^wysiwyg$/i.test(t))) words.add("wysiwyg");
  // Legacy "CUC" tags include unrelated corals. Prefer collection membership.
  if (
    crewCollection
      ? product.tags.includes("clean-up-crew")
      : product.tags.some((t) => /^(cuc|clean[ -]?up[ -]crew)$/i.test(t)) ||
        /\b(nassarius|cerith|trochus|turbo snail|hermit crab|emerald crab|cleaner shrimp)\b/.test(title)
  )
    words.add("cuc");
  return {
    product,
    title,
    words,
    titleWords: names(title),
    variants: product.variants
      .filter((v) => !/\bnot included\b/i.test(v.title))
      .map((variant) => ({
        variant,
        sku: variant.sku.trim().toLowerCase(),
        words: names(normalize(variant.title).replace(/^default title$/, "")),
      })),
  };
}

const anemoneKinds = names("rock flower carpet haddoni tube condy sebae hellfire");
function subtype(tokens: string[]) {
  if (tokens.includes("hermit") && tokens.includes("crab")) return ["hermit"];
  if (tokens.includes("hammer")) return tokens.filter((t) => t === "wall" || t === "branching");
  if (!tokens.includes("anemone")) return [];
  // A bubble gum carpet is a carpet, not a bubble tip.
  const specific = tokens.filter((t) => anemoneKinds.has(t));
  if (specific.length) return specific;
  if (tokens.includes("bubble")) return ["bubble", "tip"];
  if (tokens.includes("long") && tokens.includes("tentacle")) return ["long", "tentacle"];
  return [];
}

// Do not treat a host animal or descriptive word as the animal being sold.
function misleading(words: Set<string>, query: string[]) {
  if (
    query.includes("coral") &&
    (words.has("gift") || words.has("glue")) &&
    !query.includes("gift") &&
    !query.includes("glue")
  )
    return true;
  if (query.includes("shrimp") && words.has("fish") && !query.includes("goby") && !query.includes("fish"))
    return true;
  if (words.has("coral") && query.some((t) => fish.has(t)) && !query.some((t) => coral.has(t))) return true;
  if (
    words.has("food") &&
    !query.includes("food") &&
    query.some((q) => fish.has(q) || inverts.has(q) || q === "anemone")
  )
    return true;
  if (words.has("invert") && query.some((q) => coral.has(q)) && !query.some((q) => inverts.has(q))) return true;
  if (
    query.includes("anemone") &&
    (words.has("fish") || words.has("invert") || words.has("crab") || words.has("shrimp")) &&
    !query.some((q) => fish.has(q) || inverts.has(q))
  )
    return true;
  return (
    query.includes("coral") &&
    (words.has("fish") || words.has("invert") || words.has("macroalgae")) &&
    !query.some((q) => fish.has(q) || inverts.has(q))
  );
}

function positive(n: number | undefined, fallback: number) {
  return n && Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

// One index per authorized catalog snapshot. Never share entries, candidate
// caches or prices across buyer contexts. Index words across variants for
// retrieval only; every match below must belong to one specific variant.
export function createIndex(products: SearchProduct[]) {
  const postings = new Map<string, Entry[]>();
  const skus = new Map<string, Entry[]>();
  const seen = new Set<string>();
  function add(map: Map<string, Entry[]>, key: string, doc: Entry) {
    const list = map.get(key);
    if (list) list.push(doc);
    else map.set(key, [doc]);
  }

  const crewCollection = products.some((p) => p.tags.includes("clean-up-crew"));
  for (const product of products) {
    if (seen.has(product.id)) continue;
    const doc = entry(product, crewCollection);
    if (!doc || !doc.variants.length) continue;
    seen.add(product.id);
    const terms = new Set(doc.words);
    for (const option of doc.variants) {
      if (option.sku) add(skus, option.sku, doc);
      option.words.forEach((t) => terms.add(t));
    }
    for (const term of terms) if (term) add(postings, term, doc);
  }

  function rank(query: string, options: SearchOptions, all: boolean): SearchPage {
    const page = all ? 1 : positive(options.page, 1);
    const limit = all ? 1 : Math.min(100, positive(options.limit, 24));
    const raw = typeof query === "string" && query.length <= 160 ? query.trim().toLowerCase() : "";
    const sku = skus.get(raw);
    const terms = normalize(raw === "clown" ? "clownfish" : raw)
      .split(" ")
      .filter((t) => t && !common.has(t));
    const tokens = terms.map((word, i) => {
      if (word.length < 5 || !/^[a-z]+$/.test(word) || postings.has(word) || subjects.has(word)) return word;
      const matches = corrections.filter((candidate) => near(word, candidate));
      return matches.length === 1 && !(i === terms.length - 1 && matches[0].startsWith(word)) ? matches[0] : word;
    });
    const normalized = sku ? raw : tokens.join(" ");
    const results: SearchPage = { page, limit, normalized, total: 0, matches: 0, related: 0, sold: 0, items: [] };
    if (!sku && (normalized.length < 2 || tokens.length > 24)) return results;

    const last = tokens[tokens.length - 1];
    const partial =
      !sku && !postings.has(last) && !subjects.has(last) && !categories.has(last) && /^[a-z]{2,}$/.test(last);
    const subject = [...tokens].reverse().find((t) => subjects.has(t));
    const qualifiers = subtype(tokens);
    const alternatives =
      !sku &&
      subject &&
      tokens.some((t) => t !== subject && !qualifiers.includes(t) && !categories.has(t)) &&
      !tokens.some((t) => /^\d+$/.test(t) || skipSuggestions.has(t));
    const productType = options.type?.trim().toLowerCase();
    const wantsGsp = normalized.includes("green star polyp") && !tokens.includes("toadstool");
    const priced = options.sort === "price-asc" || options.sort === "price-desc";

    function candidates() {
      if (sku) return new Set(sku);
      if (subject) return postings.get(subject) ?? [];
      const exact = partial ? tokens.slice(0, -1) : tokens;
      if (exact.length) return exact.map((t) => postings.get(t) ?? []).sort((a, b) => a.length - b.length)[0];
      const prefix = new Set<Entry>();
      for (const [word, docs] of postings) if (word.startsWith(last)) docs.forEach((doc) => prefix.add(doc));
      return prefix;
    }

    const groups: Record<SearchHit["group"], Ranked[]> = { match: [], related: [], sold: [] };
    for (const doc of candidates()) {
      const { product, words, title, titleWords } = doc;
      if (productType && product.type.trim().toLowerCase() !== productType) continue;
      if (!sku && normalized === "coral" && /^aquarium decor$/i.test(product.type)) continue;
      if (!sku && wantsGsp && !/\bgreen (?:center )?star polyp\b/.test(title)) continue;
      if (!sku && title !== normalized && misleading(words, tokens)) continue;
      const missing = tokens.filter(
        (t) => !words.has(t) && !(partial && t === last && Array.from(words).some((word) => word.startsWith(t))),
      );
      const canSuggest =
        alternatives &&
        subject &&
        words.has(subject) &&
        !words.has("food") &&
        !words.has("mystery") &&
        qualifiers.every((t) => words.has(t)) &&
        !tokens.some((t) => (categories.has(t) || subjects.has(t)) && !words.has(t));

      let choice: Variant | undefined;
      let direct = false;
      for (const option of doc.variants) {
        const v = option.variant;
        if (sku && raw !== option.sku) continue;
        if (options.inStock && !v.available) continue;
        if (
          !Number.isSafeInteger(v.price) ||
          v.price < 0 ||
          (options.minPrice !== undefined && v.price < options.minPrice) ||
          (options.maxPrice !== undefined && v.price > options.maxPrice)
        )
          continue;
        const fits =
          !!sku ||
          missing.every(
            (t) =>
              option.words.has(t) ||
              (partial && t === last && Array.from(option.words).some((word) => word.startsWith(t))),
          );
        if (!fits && (!canSuggest || !v.available)) continue;
        if (choice) {
          const betterPrice = options.sort === "price-desc" ? v.price > choice.price : v.price < choice.price;
          if (fits !== direct) {
            if (!fits) continue;
          } else if (choice.available !== v.available) {
            if (!v.available) continue;
          } else if (!betterPrice) continue;
        }
        direct = fits;
        choice = v;
      }
      if (!choice) continue;
      const group = !choice.available ? "sold" : direct ? "match" : "related";
      const exact = title === normalized;
      const phrase = (" " + title + " ").includes(" " + normalized + " ");
      const hits = tokens.filter((t) => titleWords.has(t)).length;
      // Give mystery boxes less weight unless explicitly requested.
      const box = words.has("mystery") && !tokens.includes("mystery") && !tokens.includes("box");
      const grazer = normalized === "cuc" && /\b(snail|hermit crab|urchin|emerald crab)\b/.test(title);
      const score = (exact ? 100 : phrase ? 25 : 0) + hits * 5 + (grazer ? 20 : 0) - (box ? 35 : 0);
      const reason = sku
        ? "Exact SKU"
        : !direct
          ? "Same category"
          : exact
            ? "Exact title"
            : phrase
              ? "Title phrase"
              : missing.length
                ? "Variant match"
                : hits === tokens.length
                  ? "All words in title"
                  : partial
                    ? "Partial name"
                    : "Product type or alias";
      groups[group].push({ hit: { product, variant: choice, group, reason }, score, title });
    }

    results.matches = groups.match.length;
    results.related = groups.related.length;
    results.sold = groups.sold.length;
    results.total = results.matches + results.related + results.sold;
    const byRelevance = (a: Ranked, b: Ranked) =>
      b.score - a.score || a.title.length - b.title.length || a.hit.product.id.localeCompare(b.hit.product.id);
    const ordered: Ranked[] = [];
    if (priced) {
      const direction = options.sort === "price-desc" ? -1 : 1;
      ordered.push(...groups.match, ...groups.sold, ...groups.related);
      ordered.sort((a, b) => direction * (a.hit.variant.price - b.hit.variant.price) || byRelevance(a, b));
    } else {
      // When there are only sold-out direct matches, show the closest one
      // before available alternatives instead of filling page one with them.
      const sequence = [groups.match, groups.related, groups.sold];
      for (const group of sequence) {
        // Diversify identical WYSIWYG titles without losing a specimen.
        const repeated: Ranked[] = [];
        const titles = new Set<string>();
        for (const item of group.sort(byRelevance)) {
          if (item.title.includes("wysiwyg")) {
            const name = item.title.replace(/\s+\d+.*$/, "");
            if (titles.has(name)) {
              repeated.push(item);
              continue;
            }
            titles.add(name);
          }
          ordered.push(item);
        }
        ordered.push(...repeated);
      }
      if (!results.matches && results.sold && results.related) {
        ordered.unshift(ordered.splice(results.related, 1)[0]);
      }
    }
    if (all) results.limit = Math.max(1, results.total);
    const offset = (page - 1) * results.limit;
    results.items = (all ? ordered : ordered.slice(offset, offset + results.limit)).map((row) => row.hit);
    return results;
  }
  return {
    search: (query: string, options: SearchOptions = {}) => rank(query, options, false),
    // Server-side consumers can paginate the three groups independently after one sort.
    searchAll: (query: string, options: SearchOptions = {}) => rank(query, options, true),
  };
}
