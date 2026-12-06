// What the game and the meta say about which items can or should go together. Only add a rule
// here when it is certain; a wrong rule hides a good item.

// These take every slot: nothing else can be held with them.
const ALONE = ["DA_ThiefsGloves", "DA_ThiefsGlovesRadiant"];

// Items that give a champion the same effect, so a second one adds little. Only one of each group
// is suggested together. Red Buff and Morellonomicon both apply burn and anti-heal, which does not
// stack, so a champion that hits several enemies wants one of them.
const OVERLAP = [["DA_RedBuff", "DA_Morellonomicon"]];

const alone = (id) => ALONE.includes(id);

// Can this item be suggested next to the ones already chosen?
export function fits(chosen, id) {
  if (alone(id)) return chosen.length === 0;
  if (chosen.some(alone) || chosen.includes(id)) return false;
  return !OVERLAP.some((group) => group.includes(id) && chosen.some((c) => group.includes(c)));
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
