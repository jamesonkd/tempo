// Builds each page's DOM. Text always goes in through textContent.
import { matchingComp, nameIn, percent, plainText, tierLetter } from "./data.js";

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const initials = (name) =>
  name.split(/[\s']+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

// A picture of a champion, item or trait, with initials underneath as the fallback.
function tile(table, id, className = "") {
  const name = nameIn(table, id);
  const box = el("span", { className: `tile ${className}`, title: name },
    el("span", { textContent: initials(name) }));
  const url = table?.[id]?.icon;
  if (url) {
    const image = el("img", { src: url, alt: name, loading: "lazy" });
    image.onerror = () => image.remove();
    box.append(image);
  }
  return box;
}

const costOf = (game, id) => game?.champions?.[id]?.cost ?? 1;

function unitFigure(game, id, { items = [], large = false, caption } = {}) {
  const size = large ? "large" : "";
  return el("div", { className: `unit ${size}` },
    tile(game?.champions, id, `${size} cost-${costOf(game, id)}`),
    items.length
      ? el("div", { className: "items" }, ...items.map((i) => tile(game?.items, i, "small")))
      : null,
    el("span", { className: "name", textContent: nameIn(game?.champions, id) }),
    caption ? el("span", { className: "score muted", textContent: caption }) : null);
}

const chip = (table, id) =>
  el("span", { className: "chip", title: plainText(table?.[id]?.desc) || nameIn(table, id) },
    tile(table, id, "medium"), el("span", { textContent: nameIn(table, id) }));

const note = (text) => el("p", { className: "card muted", textContent: text });

const badge = (letter) => el("b", { className: `badge tier-${letter}`, textContent: letter });

const statBlock = (row) =>
  el("dl", { className: "stats" }, ...[
    ["Average", row.average], ["Top 4", percent(row.top4)],
    ["Win", percent(row.win)], ["Boards", row.boards],
  ].map(([label, value]) =>
    el("div", {}, el("dt", { textContent: label }), el("dd", { textContent: value }))));

function compTitle(comp, game) {
  return `${nameIn(game?.traits, comp.trait)} · ${nameIn(game?.champions, comp.carry)}`;
}

// Negative change in average placement is an improvement.
function trend(comp, before) {
  if (!before) return null;
  const old = matchingComp(comp, before.comps);
  if (!old) return el("span", { className: "trend muted", textContent: `New since ${before.patch}` });
  const change = comp.average - old.average;
  const direction = Math.abs(change) < 0.05 ? "muted" : change < 0 ? "better" : "worse";
  const text = direction === "muted"
    ? `Level with ${before.patch}`
    : `${Math.abs(change).toFixed(2)} ${direction} than ${before.patch}`;
  return el("span", { className: `trend ${direction}`, textContent: text });
}

// Up to three units that are usually built: the carry first, then the most consistent.
function builtUnits(comp) {
  const rate = (u) => u.topItems[0].boards / u.highBoards;
  return comp.units
    .filter((u) => u.topItems?.length && rate(u) >= 0.25)
    .sort((a, b) => (b.id === comp.carry) - (a.id === comp.carry) || rate(b) - rate(a))
    .slice(0, 3);
}

const byCost = (game, units) => [...units].sort((a, b) => costOf(game, a.id) - costOf(game, b.id));

// Traits the comp's core units reach, biggest first.
function traitChips(game, comp) {
  if (!game) return null;
  const counts = new Map();
  for (const unit of comp.units) {
    for (const trait of game.champions[unit.id]?.traits ?? []) {
      counts.set(trait, (counts.get(trait) ?? 0) + 1);
    }
  }
  const byName = new Map(Object.entries(game.traits).map(([id, t]) => [t.name, id]));
  const active = [...counts].filter(([name, count]) => {
    const first = game.traits[byName.get(name)]?.breakpoints.find(Boolean);
    return first && count >= first;
  });
  return el("div", { className: "traits" }, ...active
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => el("span", { className: "trait", title: name },
      tile(game.traits, byName.get(name), "small"), `${count} ${name}`)));
}

const SORTS = {
  average: ["Average placement", (a, b) => a.average - b.average],
  top4: ["Top 4 rate", (a, b) => b.top4 - a.top4],
  win: ["Win rate", (a, b) => b.win - a.win],
  pick: ["Pick rate", (a, b) => b.boards - a.boards],
};
// Remembered while moving between pages.
const listState = { search: "", sort: "average" };

function compRow({ comp, letter, stats, before, game, base }) {
  const built = new Set(builtUnits(comp).map((u) => u.id));
  const numbers = [
    ["Avg", comp.average.toFixed(2), comp.average < 4.5 ? "better" : "worse"],
    ["Top 4", percent(comp.top4)],
    ["Win", percent(comp.win)],
    ["Pick", `${(100 * comp.boards / stats.boards).toFixed(1)}%`],
  ];
  // The carry's picture fills the strip; without one it shows a cost-colored wash.
  const art = el("div", { className: `art cost-${costOf(game, comp.carry)}` }, badge(letter));
  const carry = game?.champions?.[comp.carry];
  const picture = carry?.splash ?? carry?.icon;
  if (picture) art.style.setProperty("--art", `url("${encodeURI(picture)}")`);
  return el("li", { className: "card comp", title: `${comp.boards} boards` },
    art,
    el("div", { className: "body" },
      el("div", { className: "title" },
        el("h3", {}, el("a", { href: `${base}${comp.id}`, textContent: compTitle(comp, game) })),
        trend(comp, before)),
      traitChips(game, comp),
      el("div", { className: "units" }, ...byCost(game, comp.units).map((u) =>
        unitFigure(game, u.id, {
          items: built.has(u.id) ? u.topItems.slice(0, 3).map((i) => i.id) : [],
        })))),
    el("dl", { className: "stats" }, ...numbers.map(([label, value, tone]) =>
      el("div", {}, el("dt", { textContent: label }),
        el("dd", { textContent: value, className: tone ?? "" })))));
}

export function compList({ stats, before, game, base }) {
  if (!stats.comps.length) return [note("Not enough games yet to group comps.")];
  // Tiers come from average placement, whatever the list is sorted by.
  const graded = stats.comps.map((comp, i) => ({ comp, letter: tierLetter(i, stats.comps.length) }));
  const list = el("ol", { className: "comps" });
  const draw = () => {
    const term = listState.search.trim().toLowerCase();
    const matches = ({ comp }) => !term || [
      compTitle(comp, game),
      ...comp.units.flatMap((u) => [nameIn(game?.champions, u.id),
        ...(game?.champions?.[u.id]?.traits ?? [])]),
    ].some((text) => text.toLowerCase().includes(term));
    const rows = graded.filter(matches)
      .sort((a, b) => SORTS[listState.sort][1](a.comp, b.comp));
    list.replaceChildren(...(rows.length
      ? rows.map((row) => compRow({ ...row, stats, before, game, base }))
      : [el("li", { className: "card muted", textContent: "No comps match that search." })]));
  };
  const search = el("input", { type: "search", value: listState.search,
    placeholder: "Search champion or trait", ariaLabel: "Search comps" });
  search.oninput = () => { listState.search = search.value; draw(); };
  const sort = el("select", { ariaLabel: "Sort comps" },
    ...Object.entries(SORTS).map(([key, [label]]) => new Option(label, key)));
  sort.value = listState.sort;
  sort.onchange = () => { listState.sort = sort.value; draw(); };
  draw();
  return [
    el("div", { className: "list-head" },
      el("h1", { textContent: "Best comps" }),
      el("div", { className: "filters" }, search, sort)),
    list,
  ];
}

export function compPage({ stats, before, game, id }) {
  const back = el("a", { href: "#/", textContent: "← All comps" });
  const comp = stats.comps.find((c) => c.id === id);
  if (!comp) return [back, note("This comp isn't in the selected patch and rank.")];
  const built = builtUnits(comp);
  return [
    back,
    el("h1", {}, compTitle(comp, game), trend(comp, before)),
    el("div", { className: "card" }, statBlock(comp)),
    el("h2", { textContent: "Final board" }),
    el("div", { className: "card units" }, ...byCost(game, comp.units).map((u) =>
      unitFigure(game, u.id, { large: true, caption: percent(u.share) }))),
    el("p", { className: "muted", textContent: "The percentage is how often each unit is on the board." }),
    el("h2", { textContent: "Items on top-4 boards" }),
    built.length
      ? el("div", { className: "grid" }, ...built.map((u) =>
          el("div", { className: "card" },
            chip(game?.champions, u.id),
            ...u.topItems.map((item) => el("div", { className: "item-line" },
              chip(game?.items, item.id),
              el("small", { textContent: `${item.boards}/${u.highBoards}` }))))))
      : note("No item data yet. It appears after the next collector run."),
    el("p", { className: "muted",
      textContent: "Riot's match data has final boards only, so early and mid boards, " +
        "level timings and positioning will come from your own plans." }),
  ];
}

const TIER_TABS = [["units", "Units", "champions"], ["items", "Items", "items"], ["traits", "Traits", "traits"]];

export function tierPage({ stats, game, tab }) {
  const [key, , table] = TIER_TABS.find(([k]) => k === tab) ?? TIER_TABS[0];
  // Once game data is loaded, leave out rows it doesn't know (summons and the like).
  const rows = stats[key].filter((r) => !game?.[table] || game[table][r.id]);
  const graded = rows.map((row, index) => ({ ...row, letter: tierLetter(index, rows.length) }));
  return [
    el("h1", { textContent: "Tier lists" }),
    el("div", { className: "tabs" }, ...TIER_TABS.map(([k, label]) =>
      el("a", { href: `#/tiers/${k}`, textContent: label, className: k === key ? "active" : "" }))),
    ...["S", "A", "B", "C", "D"].map((letter) => {
      const members = graded.filter((r) => r.letter === letter);
      return members.length && el("div", { className: "tier-row" },
        el("b", { className: `tier-${letter}`, textContent: letter }),
        el("div", { className: "units" }, ...members.map((row) => {
          const figure = el("div", { className: "unit" },
            tile(game?.[table], row.id, key === "units" ? `cost-${costOf(game, row.id)}` : ""),
            el("span", { className: "name", textContent: nameIn(game?.[table], row.id) }),
            el("span", { className: "score", textContent: row.average.toFixed(2) }));
          figure.title = `${nameIn(game?.[table], row.id)}: average ${row.average}, ` +
            `top 4 ${percent(row.top4)}, ${row.boards} boards`;
          return figure;
        })));
    }).filter(Boolean),
    rows.length
      ? el("p", { className: "muted", textContent: "The number is average placement. Lower is better." })
      : note("Not enough games yet."),
  ];
}

export function guidePage({ game }) {
  if (!game) return [note("Game data hasn't been published yet.")];
  // Early in a set the data can have no traits yet. Otherwise, a champion without
  // any is a summon or a training dummy.
  const hasTraits = Object.values(game.champions).some((c) => c.traits.length);
  const champions = Object.entries(game.champions)
    .filter(([, c]) => !hasTraits || c.traits.length)
    .sort(([, a], [, b]) => a.cost - b.cost || a.name.localeCompare(b.name));
  const traits = Object.entries(game.traits)
    .filter(([, t]) => champions.some(([, c]) => c.traits.includes(t.name)))
    .sort(([, a], [, b]) => a.name.localeCompare(b.name));
  const standard = (id) => ["TFT_Item_", `TFT${game.set}_`, "DA_"].some((p) => id.startsWith(p));
  const items = Object.entries(game.items)
    .filter(([id, i]) => standard(id) && i.recipe.length === 2)
    .sort(([, a], [, b]) => a.name.localeCompare(b.name));
  const costs = [...new Set(champions.map(([, c]) => c.cost))];
  return [
    el("h1", { textContent: `Set ${game.set} guide` }),
    el("h2", { textContent: "Champions" }),
    ...costs.map((cost) => el("div", { className: "card" },
      el("h3", { textContent: `${cost}-cost` }),
      el("div", { className: "units" }, ...champions.filter(([, c]) => c.cost === cost)
        .map(([id, c]) => {
          const figure = unitFigure(game, id);
          figure.title = `${c.name}: ${c.traits.join(", ")}`;
          return figure;
        })))),
    traits.length ? el("h2", { textContent: "Synergy cheat sheet" })
      : note("Champion traits for this set aren't available yet."),
    el("div", { className: "grid" }, ...traits.map(([id, trait]) =>
      el("div", { className: "card" },
        chip(game.traits, id),
        el("p", { className: "score", textContent: trait.breakpoints.filter(Boolean).join(" / ") }),
        el("div", { className: "units" }, ...champions.filter(([, c]) => c.traits.includes(trait.name))
          .map(([champion]) => unitFigure(game, champion))),
        el("p", { className: "muted", textContent: plainText(trait.desc) })))),
    items.length ? el("h2", { textContent: "Item recipes" }) : "",
    el("div", { className: "grid" }, ...items.map(([id, item]) =>
      el("div", { className: "card" },
        chip(game.items, id),
        el("div", { className: "chip" }, ...item.recipe.map((part) => tile(game.items, part, "medium")))))),
  ];
}
