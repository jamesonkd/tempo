// What the game and the meta say about which items can or should go together. Only add a rule
// here when it is certain; a wrong rule hides a good item.

// These take every slot: nothing else can be held with them.
const ALONE = ["DA_ThiefsGloves", "DA_ThiefsGlovesRadiant"];

// Pairs that are not suggested together. They were found from the games (a champion rarely holds
// both although each is common on it) and each was confirmed by hand. Only the pair itself is
// ruled out: either item can still go with others.
const OVERLAP = [
  ["DA_Morellonomicon", "DA_RedBuff"],         // both apply burn and anti-heal
  ["DA_Morellonomicon", "DA_StrikersFlail"],
  ["DA_SpiritVisage", "DA_SpiritVisage_Radiant"],
  ["DA_Bloodthirster", "DA_HextechGunblade"],
  ["DA_IonicSpark", "DA_VoidStaff"],
];

// Effects a comp only needs once. Two anti-heal items, or two armor or magic penetration items,
// on different champions mostly duplicate each other, so a comp's items are chosen to cover each
// effect with one item. (Only listed items count; others are unaffected.)
const EFFECTS = {
  "anti-heal": ["DA_Morellonomicon", "DA_RedBuff", "DA_SunfireCape"],
  "armor penetration": ["DA_LastWhisper"],
  "magic penetration": ["DA_VoidStaff"],
};

const alone = (id) => ALONE.includes(id);

// The effects an item brings, radiant versions included.
export const effectsOf = (id) => Object.entries(EFFECTS)
  .filter(([, ids]) => ids.some((i) => id === i || id === `${i}Radiant` || id === `${i}_Radiant`))
  .map(([name]) => name);

// Can this item be suggested next to the ones already chosen? (The same item twice is fine: a
// champion can hold two Gargoyle Stoneplates.)
// `covered` holds effects other champions in the comp already bring.
export function fits(chosen, id, covered = new Set()) {
  if (alone(id)) return chosen.length === 0;
  if (chosen.some(alone)) return false;
  if (effectsOf(id).some((e) => covered.has(e))) return false;
  if (effectsOf(id).some((e) => chosen.some((c) => c !== id && effectsOf(c).includes(e)))) return false;
  return !OVERLAP.some((pair) => pair.includes(id) && chosen.some((c) => c !== id && pair.includes(c)));
}

// Up to `max` items from a best-first list, skipping any that don't fit the ones before them.
export function compatible(ids, max = 3, covered = new Set()) {
  const chosen = [];
  for (const id of ids) {
    if (chosen.length < max && fits(chosen, id, covered)) chosen.push(id);
  }
  return chosen;
}

// Is this a set a champion could really hold?
export const possible = (ids, covered = new Set()) =>
  compatible(ids, ids.length, covered).length === ids.length;
