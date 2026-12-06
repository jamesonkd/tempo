// The collector splits one comp into several groups when boards run different late units. Boards
// that reach those units were mostly winning already, so each group alone is misleading (the
// plain one looks bad, the extras look great). Here the groups that share a carry, a trait and
// most of their champions are put back together as one comp with its versions listed inside.
const SAME = 0.4; // share of champions two groups need in common to be the same comp
// The carry is the champion holding the most items, so one comp can be labelled with two
// champions in different regions (Jhin in one, Thresh in another). With a different carry the
// boards must be much closer to count as the same comp.
const SAME_OTHER_CARRY = 0.7;

const overlap = (a, b) => {
  let shared = 0;
  for (const x of a) if (b.has(x)) shared += 1;
  return shared / (a.size + b.size - shared || 1);
};

const weighted = (members, field) =>
  members.reduce((sum, m) => sum + m.boards * (m[field] ?? 0), 0) / members.reduce((n, m) => n + m.boards, 0);

function mergeUnit(unit, members) {
  const same = members.map((m) => m.units.find((u) => u.id === unit.id)).filter(Boolean);
  const items = new Map();
  for (const u of same) for (const i of u.topItems ?? []) items.set(i.id, (items.get(i.id) ?? 0) + i.boards);
  return {
    ...unit,
    highBoards: same.reduce((n, u) => n + (u.highBoards ?? 0), 0),
    threeStar: same.reduce((n, u) => n + (u.threeStar ?? 0), 0),
    topItems: [...items].map(([id, boards]) => ({ id, boards }))
      .sort((a, b) => b.boards - a.boards || (a.id < b.id ? -1 : 1)).slice(0, 6),
  };
}

function merge({ base, members }) {
  if (members.length === 1) return { ...base, variants: [] };
  const baseIds = new Set(base.units.map((u) => u.id));
  const levels = {};
  for (const m of members) for (const [level, n] of Object.entries(m.levels ?? {})) levels[level] = (levels[level] ?? 0) + n;
  return {
    ...base,
    boards: members.reduce((n, m) => n + m.boards, 0),
    average: weighted(members, "average"),
    top4: weighted(members, "top4"),
    win: weighted(members, "win"),
    levels,
    units: base.units.map((unit) => mergeUnit(unit, members)),
    variants: members.map((m) => {
      const ids = new Set(m.units.map((u) => u.id));
      return {
        id: m.id, main: m === base, boards: m.boards, average: m.average, top4: m.top4,
        extra: [...ids].filter((id) => !baseIds.has(id)),
        missing: [...baseIds].filter((id) => !ids.has(id)),
      };
    }),
  };
}

export function groupFamilies(comps) {
  const families = [];
  for (const comp of [...comps].sort((a, b) => b.boards - a.boards)) {
    const ids = new Set(comp.units.map((u) => u.id));
    const home = families.find((f) => f.base.trait === comp.trait &&
      overlap(f.ids, ids) >= (f.base.carry === comp.carry ? SAME : SAME_OTHER_CARRY));
    if (home) home.members.push(comp);
    else families.push({ base: comp, ids, members: [comp] });
  }
  return families.map(merge).sort((a, b) => a.average - b.average);
}
