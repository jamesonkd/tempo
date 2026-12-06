// Loading the collector's files, and small helpers for reading them.
const cache = new Map();

// Item parts aren't recommendations. Older stats files still list them, so drop them here.
export const isFinished = (id) => !id.includes("Component");

function withoutParts(file) {
  for (const unit of (file?.comps ?? []).flatMap((c) => c.units)) {
    unit.items = unit.items?.filter(isFinished);
    unit.topItems = unit.topItems?.filter((i) => isFinished(i.id));
  }
  return file;
}

// Up to three finished items for a champion: what this comp's top-4 boards used, topped up
// with what the champion usually holds elsewhere.
export function itemsFor(unit, stats) {
  const items = (unit.topItems?.length ? unit.topItems.map((i) => i.id) : unit.items ?? []).slice(0, 3);
  const own = items.length;
  if (own < 3) {
    const elsewhere = new Map();
    const count = (id, boards) => elsewhere.set(id, (elsewhere.get(id) ?? 0) + boards);
    for (const row of stats.builds?.[unit.id]?.items ?? []) count(row.items[0], row.boards);
    if (!elsewhere.size) {
      for (const other of stats.comps.flatMap((c) => c.units).filter((u) => u.id === unit.id)) {
        for (const item of other.topItems ?? []) count(item.id, item.boards);
      }
    }
    const extra = [...elsewhere].sort((a, b) => b[1] - a[1]).map(([id]) => id)
      .filter((id) => !items.includes(id));
    items.push(...extra.slice(0, 3 - own));
  }
  const from = items.length === own ? "In this comp"
    : own ? "In this comp, filled in from other comps" : "Across all comps";
  return { items, from };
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
  return median >= 9 ? "Fast 9" : median >= 8 ? "Fast 8" : "Standard (level 8)";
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

export const previousPatch = (patches, patch) => patches[patches.indexOf(patch) + 1] ?? null;
