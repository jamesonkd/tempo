// Loading the collector's files, and small helpers for reading them.
const cache = new Map();

export function load(name) {
  if (!cache.has(name)) {
    const request = fetch(`data/${name}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null));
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

export const previousPatch = (patches, patch) => patches[patches.indexOf(patch) + 1] ?? null;
