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

const alone = (id) => ALONE.includes(id);

// Can this item be suggested next to the ones already chosen? (The same item twice is fine: a
// champion can hold two Gargoyle Stoneplates.)
export function fits(chosen, id) {
  if (alone(id)) return chosen.length === 0;
  if (chosen.some(alone)) return false;
  return !OVERLAP.some((pair) => pair.includes(id) && chosen.some((c) => c !== id && pair.includes(c)));
}

// Up to `max` items from a best-first list, skipping any that don't fit the ones before them.
export function compatible(ids, max = 3) {
  const chosen = [];
  for (const id of ids) {
    if (chosen.length < max && fits(chosen, id)) chosen.push(id);
  }
  return chosen;
}

// Is this a set a champion could really hold?
export const possible = (ids) => compatible(ids, ids.length).length === ids.length;
