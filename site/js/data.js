// Loading the collector's files, and small helpers for reading them.
import { compatible, effectsOf, fits, possible } from "./itemrules.js";
import { groupFamilies } from "./families.js";

const cache = new Map();

// Item parts aren't recommendations, and neither are the Tactician's items: they add a team slot
// but no stats, so they sit on whoever was spare and look good only because those boards win.
// The stats files still list both, so they are dropped here.
export const isFinished = (id) => !id.includes("Component") && !id.includes("Tactician");

function withoutParts(file) {
  for (const unit of (file?.comps ?? []).flatMap((c) => c.units)) {
    unit.items = unit.items?.filter(isFinished);
    unit.topItems = unit.topItems?.filter((i) => isFinished(i.id));
  }
  for (const build of Object.values(file?.builds ?? {})) {
    for (const key of ["items", "emblems", "pairs", "sets"]) {
      build[key] = build[key]?.filter((row) => row.items.every(isFinished));
    }
  }
  if (file?.comps && !file.grouped) {
    file.grouped = true;
    file.comps = groupFamilies(file.comps);
  }
  return file;
}

// What sort of item an ID is. Artifacts are the Ornn items; "special" ones come from a trait or
// champion.
export const ITEM_KINDS = [
  ["normal", "Completed"], ["artifact", "Artifacts (Ornn)"], ["radiant", "Radiant"],
  ["emblem", "Emblems"], ["special", "Special"],
];
export function itemKind(id) {
  if (id.includes("Emblem")) return "emblem";
  if (id.includes("Artifact")) return "artifact";
  if (id.includes("Radiant")) return "radiant";
  return /^DA_[A-Za-z]+\d+_/.test(id) ? "special" : "normal";
}

// What each craftable emblem is made from. Riot's data leaves these empty, so until it lists them
// they are kept here (checked against MetaTFT's item data). Class emblems take a Frying Pan,
// origin emblems a Spatula. Emblems missing here can't be crafted.
const C = (name) => `DA_Component_${name}`;
export const EMBLEM_RECIPES = {
  DA_Arcanist19_Emblem: [C("FryingPan"), C("NeedlesslyLargeRod")],
  DA_Hitmaker19_Emblem: [C("FryingPan"), C("BFSword")],
  TFT_Emblem_CHANGEME: [C("FryingPan"), C("TearOfTheGoddess")],  // Prodigy
  DA_Renegade19_Emblem: [C("FryingPan"), C("SparringGloves")],
  DA_Swiftstriker19_Emblem: [C("FryingPan"), C("RecurveBow")],
  DA_Oceansong19_Emblem: [C("Spatula"), C("TearOfTheGoddess")],  // Beach Pop
  DA_Virtuosos19_Emblem: [C("Spatula"), C("RecurveBow")],  // Classical
  DA_Heartsteel19_Emblem: [C("Spatula"), C("ChainVest")],
  DA_IonicSpark19_Emblem: [C("Spatula"), C("NegatronCloak")],
  DA_Bodyguard19_Emblem: [C("FryingPan"), C("ChainVest")],
  DA_Frontman19_Emblem: [C("FryingPan"), C("GiantsBelt")],
  DA_Mosher19_Emblem: [C("FryingPan"), C("NegatronCloak")],  // Slayer
  DA_DemonVision19_Emblem: [C("Spatula"), C("SparringGloves")],  // Rock
  DA_IllBeats19_Emblem: [C("Spatula"), C("GiantsBelt")],
  DA_KDA19_Emblem: [C("Spatula"), C("NeedlesslyLargeRod")],
  DA_Pentakill19_Emblem: [C("Spatula"), C("BFSword")],
};

// The parts an item is made from: the game data's own when it has them.
export function recipeOf(game, id) {
  const listed = game?.items?.[id]?.recipe ?? [];
  const parts = listed.length ? listed : EMBLEM_RECIPES[id] ?? [];
  return parts.filter((part) => game?.items?.[part]);
}

// You can't count on being offered these, so they aren't recommended.
const plannable = (id) => !["artifact", "radiant"].includes(itemKind(id));

// The champion's usual three items. Its most used pair of items comes first (a tank's two key
// items matter more than whichever third one it happens to hold), then the most played set that
// has that pair, else its most held single item that goes with them.
export function usualItems(id, stats, covered = new Set()) {
  const build = stats.builds?.[id];
  if (!build) return [];
  const most = (rows) => [...rows].sort((a, b) => b.boards - a.boards);
  const usable = (items) => items.every((i) => itemKind(i) === "normal" && plannable(i))
    && possible(items, covered);
  const holds = (set, pair) => {
    const rest = [...set];
    return pair.every((i) => { const at = rest.indexOf(i); if (at < 0) return false; rest.splice(at, 1); return true; });
  };
  for (const { items: pair } of most(build.pairs ?? []).filter((r) => usable(r.items))) {
    const set = most(build.sets).find((r) => usable(r.items) && holds(r.items, pair));
    if (set) return set.items;
    const third = most(build.items).map((r) => r.items[0])
      .find((i) => usable([...pair, i]));
    return third ? [...pair, third] : pair;
  }
  const set = most(build.sets).find((r) => usable(r.items));
  return set ? set.items : compatible(most(build.items).map((r) => r.items[0])
    .filter((i) => itemKind(i) === "normal"), 3, covered);
}

// Up to three finished items for a champion, taken from a set of items that boards really held
// together. The comp's own most used items say which set to take; a set nobody built, such as
// three popular items that could not be held at once, is never suggested.
export function itemsFor(unit, stats, comp = null) {
  if (unit.held) return { items: unit.held, from: "", real: true };  // a guide says what it holds
  // Inside a comp, items are chosen carry first so no effect is covered twice.
  if (comp) {
    const chosen = compItems(comp, stats).get(unit.id);
    if (chosen) return chosen;
  }
  return chooseItems(unit, stats, new Set());
}

const byComp = new WeakMap();

// What each built champion of a comp should hold, in the order of builtUnits (carry first).
function compItems(comp, stats) {
  if (byComp.has(comp)) return byComp.get(comp);
  const covered = new Set();
  const result = new Map();
  const rate = (u) => u.topItems[0].boards / u.highBoards;
  const order = comp.units
    .filter((u) => u.topItems?.length && rate(u) >= 0.25)
    .sort((a, b) => (b.id === comp.carry) - (a.id === comp.carry) || rate(b) - rate(a))
    .slice(0, 3);
  for (const unit of order) {
    const chosen = chooseItems(unit, stats, covered);
    chosen.items.forEach((i) => effectsOf(i).forEach((e) => covered.add(e)));
    result.set(unit.id, chosen);
  }
  byComp.set(comp, result);
  return result;
}

function chooseItems(unit, stats, covered) {
  const enough = Math.max(5, 0.15 * (unit.highBoards ?? 0));
  const wanted = compatible((unit.topItems ?? [])
    .filter((i) => i.boards >= enough && plannable(i.id)).map((i) => i.id), 3, covered);
  const sets = (stats.builds?.[unit.id]?.sets ?? [])
    .filter((r) => r.items.every((i) => itemKind(i) === "normal") && possible(r.items, covered));
  // The set sharing most items with what this comp uses; ties go to the more played set.
  const shared = (r) => r.items.filter((i) => wanted.includes(i)).length;
  const real = [...sets].sort((a, b) => shared(b) - shared(a) || b.boards - a.boards)
    .find((r) => shared(r) >= Math.min(2, wanted.length));
  const items = real ? [...real.items] : [...wanted];
  if (!real) {
    // No real set to go by: the comp's own items, then the champion's usual ones.
    const elsewhere = () => {
      const counts = new Map();
      for (const other of stats.comps.flatMap((c) => c.units).filter((u) => u.id === unit.id)) {
        for (const i of other.topItems ?? []) counts.set(i.id, (counts.get(i.id) ?? 0) + i.boards);
      }
      return [...counts].sort((a, b) => b[1] - a[1]).map(([id]) => id).filter(plannable);
    };
    if (items.length < 3) {
      for (const id of [...usualItems(unit.id, stats, covered), ...elsewhere()]) {
        if (items.length < 3 && fits(items, id, covered)) items.push(id);
      }
    }
  }
  const own = items.filter((i) => wanted.includes(i)).length;
  const from = own === items.length ? "In this comp"
    : own ? "In this comp, plus its usual items" : "This champion's usual items";
  return { items, from, real: Boolean(real) };
}

export function load(name) {
  if (!cache.has(name)) {
    const request = fetch(`data/${name}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then(withoutParts);
    // A failed request shouldn't stick for the rest of the visit.
    request.catch(() => cache.delete(name));
    cache.set(name, request);
  }
  return cache.get(name);
}

export const clearCache = () => cache.clear();

// Falls back to the raw ID, minus its prefix, while game data is missing or behind.
export const nameIn = (table, id) =>
  table?.[id]?.name ?? String(id ?? "").replace(/^.*?_(Item_)?/, "");

export const percent = (value) => `${Math.round(value * 100)}%`;

export const when = (iso) =>
  new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

// Game text carries markup and unfilled @values@.
export const plainText = (text) =>
  String(text ?? "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/@[^@]*@/g, "…")
    .replace(/%i:[^%]*%/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const overlap = (a, b) => {
  const shared = a.filter((x) => b.includes(x)).length;
  return shared / (a.length + b.length - shared || 1);
};

// The same comp on another patch: the one whose units overlap most (at least 60%).
export function matchingComp(comp, others) {
  const ids = (c) => c.units.map((u) => u.id);
  let best = null;
  let score = 0.6;
  for (const other of others ?? []) {
    const value = overlap(ids(comp), ids(other));
    if (value >= score) [best, score] = [other, value];
  }
  return best;
}

// S to D by position in a list already sorted best first.
export const tierLetter = (index, total) => {
  const position = index / total;
  return position < 0.1 ? "S" : position < 0.3 ? "A" : position < 0.6 ? "B"
    : position < 0.85 ? "C" : "D";
};

export const costOf = (game, id) => game?.champions?.[id]?.cost ?? 1;

// Comp types, read from how top-4 boards ended. A comp without this data gets none.
export const STYLES = [
  "Level 5 reroll", "Level 6 reroll", "Level 7 reroll", "Standard (level 8)", "Fast 8", "Fast 9",
];
const REROLL_LEVEL = { 1: "Level 5 reroll", 2: "Level 6 reroll", 3: "Level 7 reroll" };

// Cheap units that top-4 boards often took to three stars, most often first.
export function rerollTargets(comp, game) {
  const rate = (u) => u.threeStar / u.highBoards;
  return comp.units
    .filter((u) => u.highBoards >= 5 && costOf(game, u.id) <= 3 && rate(u) >= 0.35)
    .sort((a, b) => rate(b) - rate(a));
}

export function playstyle(comp, game) {
  if (!comp.levels || !game) return null;
  const [target] = rerollTargets(comp, game);
  if (target) return REROLL_LEVEL[costOf(game, target.id)];
  const levels = Object.entries(comp.levels)
    .flatMap(([level, count]) => Array(count).fill(Number(level)))
    .sort((a, b) => a - b);
  if (!levels.length) return null;
  const median = levels[Math.floor(levels.length / 2)];
  // Most long games end at level 9, so the final level alone would call nearly everything Fast 9.
  // A comp has to be pushed to 9 only when several of its champions are the expensive ones.
  const expensive = comp.units.filter((u) => costOf(game, u.id) >= 5).length;
  return median >= 9 && expensive >= 3 ? "Fast 9" : median >= 8 ? "Fast 8" : "Standard (level 8)";
}

// A rough guide to how hard a comp is to put together, from what it needs. Not from results.
export function difficulty(comp, game) {
  const costs = comp.units.map((u) => costOf(game, u.id));
  const reasons = [];
  let points = 0;
  const add = (value, reason) => { points += value; reasons.push(reason); };
  const style = playstyle(comp, game);
  if (style === "Fast 9") add(3, "needs level 9");
  else if (style === "Fast 8") add(1, "needs level 8");
  else if (style === "Level 7 reroll") add(1, "rerolls 3-cost champions");
  else if (!style && costOf(game, comp.carry) >= 4) add(1, "expensive carry");
  const top = costs.filter((c) => c >= 5).length;
  if (top >= 2) add(2, `${top} champions costing 5 or more`);
  else if (top === 1) add(1, "a champion costing 5 or more");
  if (costs.filter((c) => c >= 4).length >= 4) add(1, "many expensive champions");
  if (comp.emblems?.some((e) => e.share >= 0.4)) add(2, "usually needs an emblem");
  const level = points >= 4 ? "Hard" : points >= 2 ? "Medium" : "Easy";
  return { level, why: reasons.join(", ") || "cheap champions and no special pieces" };
}

export const FEW_COMP_BOARDS = 40;  // below this, a comp's numbers are mostly luck
// The limit rises with the amount of data, so it stays meaningful once there are many more games.
export const fewBoards = (stats) => Math.max(FEW_COMP_BOARDS, Math.round((stats?.boards ?? 0) * 0.0015));

// A comp's average pulled towards the middle by how few games it has: each comp counts as if it also
// had PRIOR games at an average finish. A lucky comp with 40 boards can't then out-rank one
// with 400 that does nearly as well. Used for ordering and tiers; the plain average is still shown.
const PRIOR_BOARDS = 30;
const MIDDLE_PLACE = 4.5;
export const adjustedAverage = (comp) =>
  (comp.boards * comp.average + PRIOR_BOARDS * MIDDLE_PLACE) / (comp.boards + PRIOR_BOARDS);

// The 7-cost champions each need a quest, and boards that reach one were mostly winning already.
export const sevenCosts = (comp, game) =>
  comp.units.filter((u) => costOf(game, u.id) >= 7).map((u) => u.id);

// Comps can share a trait and carry. Each of those gets a short "with ..." to tell it apart:
// the champion the fewest of its namesakes also run. {compId: label}
export function compLabels(comps, game) {
  const groups = new Map();
  for (const comp of comps) {
    const key = `${comp.trait} ${comp.carry}`;
    groups.set(key, [...(groups.get(key) ?? []), comp]);
  }
  const labels = new Map();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const used = new Set();
    for (const comp of group) {
      const rarity = (id) => group.filter((c) => c.units.some((u) => u.id === id)).length;
      const names = comp.units.map((u) => u.id)
        .filter((id) => id !== comp.carry && rarity(id) < group.length)
        .sort((a, b) => rarity(a) - rarity(b) || costOf(game, b) - costOf(game, a))
        .map((id) => nameIn(game?.champions, id));
      const choices = [...names, ...names.flatMap((a, i) => names.slice(i + 1).map((b) => `${a}, ${b}`))];
      let label = choices.map((c) => `with ${c}`).find((c) => !used.has(c));
      label ??= `${comp.units.length} champions`;
      for (let n = 2; used.has(label); n += 1) label = `version ${n}`;
      used.add(label);
      labels.set(comp.id, label);
    }
  }
  return labels;
}

export const previousPatch = (patches, patch) => patches[patches.indexOf(patch) + 1] ?? null;

// For searching: capitals, spaces and punctuation don't count, so "kda" finds K/DA.
export const plain = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
