// Augment suggestions: the ones another site's guide recommends for the comp, or, without a guide,
// those whose text fits it. No results are involved, and none are shown (Riot's TFT policy).
import { nameIn, plainText } from "./data.js";
import { TIERS, tierOf } from "./tiers.js";

// A comp "wants" an emblem when this share of its boards runs it.
export const WANTS_EMBLEM = 0.4;

export const wantedEmblem = (comp) =>
  comp.emblems?.find((e) => e.share >= WANTS_EMBLEM) ?? null;

// Augments Riot has switched off but still lists. Star Power: off since 19.2, a rework is planned
// for 19.3.
const DISABLED = new Set(["DA_KDA19_StarPower"]);

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The name as a whole word, so "Sett" doesn't match "Setting".
const position = (text, name) =>
  name ? text.search(new RegExp(`(?<![A-Za-z])${escape(name)}(?![A-Za-z])`, "i")) : -1;
const mentions = (text, name) => position(text, name) >= 0;

// Fillers for when too few augments fit the comp: useful to most boards, in this order.
const GENERAL = [
  [/\b(item|component|anvil)s?\b/i, "General pick: items"],
  [/\b(gold|XP)\b/i, "General pick: economy"],
  [/\breroll/i, "General pick: rerolls"],
  [/\b(Health|Attack|Ability Power|Damage)\b/i, "General pick: combat"],
];

// Every augment that could suit the comp as {id, points, reason}, strongest first.
export function rankAugments(comp, game, style) {
  if (!game?.augments) return [];
  const champion = (id) => nameIn(game.champions, id);
  const carry = champion(comp.carry);
  const others = comp.units.filter((u) => u.id !== comp.carry).map((u) => champion(u.id));
  const trait = nameIn(game.traits, comp.trait);
  const traitNames = Object.values(game.traits ?? {}).map((t) => t.name).filter(Boolean);
  const championNames = Object.values(game.champions ?? {}).map((c) => c.name).filter(Boolean);
  const emblem = wantedEmblem(comp);
  const emblemName = emblem ? nameIn(game.items, emblem.id) : null;
  const carryItems = (comp.units.find((u) => u.id === comp.carry)?.topItems ?? [])
    .slice(0, 3)
    .flatMap((i) => [i.id, ...(game.items?.[i.id]?.recipe ?? [])])
    .map((id) => nameIn(game.items, id));

  const score = (id, augment) => {
    const text = `${augment.name ?? ""}. ${plainText(augment.desc)}`;
    if (emblemName && mentions(text, emblemName)) return [100, `Gives the ${emblemName}`];
    if (id.includes("HeroAugment")) {
      if (mentions(text, carry)) return [95, `${carry} hero augment`];
      const unit = others.find((name) => mentions(text, name));
      return unit ? [30, `${unit} hero augment`] : null;
    }
    // The first trait an augment names is the one it's built around. If that isn't this
    // comp's trait, the augment doesn't belong here, whatever else it mentions.
    const [theme] = traitNames
      .map((name) => [name, position(text, name)])
      .filter(([, at]) => at >= 0)
      .sort((a, b) => a[1] - b[1])[0] ?? [];
    if (theme && theme !== trait) return null;
    if (theme) return [80, `About ${trait}`];
    if (mentions(text, carry)) return [60, `Mentions ${carry}`];
    if (style?.endsWith("reroll") && /reroll/i.test(text)) return [50, "Helps you reroll"];
    if (style?.startsWith("Fast")) {
      if (/\bXP\b/.test(text)) return [45, "Helps you level"];
      if (/\bgold\b/i.test(text)) return [35, "Gives gold"];
    }
    const item = carryItems.find((name) => mentions(text, name));
    if (item) return [40, `Gives ${item}`];
    const unit = others.find((name) => mentions(text, name));
    if (unit) return [20, `Mentions ${unit}`];
    // Not a filler if it hands out a champion this comp doesn't play.
    if (championNames.some((name) => mentions(text, name))) return null;
    const general = GENERAL.findIndex(([pattern]) => pattern.test(text));
    return general < 0 ? null : [10 - general, GENERAL[general][1]];
  };

  return Object.entries(game.augments)
    .filter(([id]) => !DISABLED.has(id))
    .map(([id, augment]) => ({ id, found: score(id, augment) }))
    .filter((row) => row.found)
    .map(({ id, found: [points, reason] }) => ({ id, points, reason }))
    .sort((a, b) => b.points - a.points || a.id.localeCompare(b.id));
}

// Up to `count` of each tier, in priority order. Within a tier there are at most two for the
// same reason, and one version of each name ("X", "X+", "X II").
export async function suggestByTier(comp, game, style, count = 3, readTier = tierOf) {
  const ranked = rankAugments(comp, game, style);
  const picks = Object.fromEntries(TIERS.map((t) => [t, []]));
  const seen = new Set();
  // Pictures are only read as far down the list as it takes to fill every tier.
  for (let at = 0; at < ranked.length && TIERS.some((t) => picks[t].length < count); at += 12) {
    const batch = ranked.slice(at, at + 12);
    const tiers = await Promise.all(batch.map((row) => readTier(game.augments[row.id].icon)));
    batch.forEach((row, i) => {
      const list = picks[tiers[i]];
      if (!list || list.length >= count) return;
      const name = `${tiers[i]} ${String(game.augments[row.id].name).replace(/(\s+I{1,3}|\++)$/, "")}`;
      if (seen.has(name) || list.filter((p) => p.reason === row.reason).length >= 2) return;
      seen.add(name);
      list.push(row);
    });
  }
  return picks;
}

// A guide's own augments by tier, in the guide's order. A tier the guide has nothing for is filled
// with suggestions, and so is everything if the guide names no augment we know.
export async function augmentsFor(comp, game, style, guided = [], readTier = tierOf) {
  const known = guided.filter((id) => game.augments[id] && !DISABLED.has(id));
  const tiers = await Promise.all(known.map((id) => readTier(game.augments[id].icon)));
  const own = Object.fromEntries(TIERS.map((t) => [t, known.filter((_, i) => tiers[i] === t)
    .map((id) => ({ id, reason: "Recommended for this comp" }))]));
  const picked = TIERS.some((t) => own[t].length);
  if (TIERS.every((t) => own[t].length)) return { picks: own, picked };
  const suggested = await suggestByTier(comp, game, style, 3, readTier);
  return { picks: Object.fromEntries(TIERS.map((t) => [t, own[t].length ? own[t] : suggested[t]])), picked };
}
