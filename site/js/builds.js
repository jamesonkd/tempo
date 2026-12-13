// Item builds from our own matches: by champion (best items) and by item (best champions).
// "#/builds" lists champions, "#/builds/<champion>" is one champion, "#/builds/items" lists
// items and "#/builds/item/<item>" is one item.
import { ITEM_KINDS, costOf, itemKind, nameIn, percent, recipeOf, plain } from "./data.js";
import { compatible, possible } from "./itemrules.js";
import { compTitle, el, note, tile, unitFigure } from "./views.js";

const FEW = 20;  // below this many games an average swings a lot, so it is marked
// "Best build" picks the top result out of many sets, so a lucky small one wins easily. It
// takes more games to be called best than just to be ranked.
const BEST_NEEDS = 50;
const SORTS = {
  average: ["Best placement", (a, b) => (a.boards < FEW) - (b.boards < FEW) || a.average - b.average],
  boards: ["Most used", (a, b) => b.boards - a.boards || a.average - b.average],
};
// Remembered while moving around.
const state = { tab: "sets", sort: "average", kind: "normal", search: "" };

// Every champion's single items, emblems included.
const singles = (build) => [...build.items, ...build.emblems];

// A small sample is pulled towards no change first, so a lucky handful of games can't rank (or
// earn a tier) above a result backed by many more. The order and the tiers both use this.
const SHRINK = 20;
const steadyChange = (r) => (r.change ?? 0) * r.boards / (r.boards + SHRINK);

// Most helpful first: how much the item improves on the usual placement, lower being better.
const byChange = (a, b) => steadyChange(a) - steadyChange(b) || b.boards - a.boards;

// What a champion averages anyway, to compare an item against.
const baseline = (stats, id) =>
  stats.builds[id]?.average ?? stats.units.find((u) => u.id === id)?.average ?? null;

// {item: {boards, average, users: [{unit, boards, average, top4, change, share}]}}
function byItem(stats) {
  const items = new Map();
  for (const [unit, build] of Object.entries(stats.builds)) {
    const usual = baseline(stats, unit);
    for (const row of singles(build)) {
      const id = row.items[0];
      if (!items.has(id)) items.set(id, { id, boards: 0, total: 0, users: [] });
      const item = items.get(id);
      item.boards += row.boards;
      item.total += row.average * row.boards;
      item.users.push({ ...row, unit, share: row.boards / build.boards,
        change: usual === null ? null : row.average - usual });
    }
  }
  for (const item of items.values()) {
    item.average = item.total / item.boards;
    // The change across its champions, weighted by how often each holds it.
    const known = item.users.filter((u) => u.change !== null);
    const games = known.reduce((sum, u) => sum + u.boards, 0);
    item.change = games ? known.reduce((sum, u) => sum + u.change * u.boards, 0) / games : null;
  }
  return items;
}

// A tier from how much an item improves a champion's placement, not from its place in the list,
// so several items can share a tier, and a champion can have none in S. A small sample is pulled
// towards no change first, so a lucky handful of games can't earn a top tier.
const GRADES = [[-0.5, "S"], [-0.25, "A"], [0, "B"], [0.3, "C"]];
const gradeOf = (row) => (GRADES.find(([limit]) => steadyChange(row) <= limit) ?? [0, "D"])[1];

// Best first, each with a tier by change in placement. Those with too few games to judge go
// last, without one.
function graded(rows) {
  const judged = rows.filter((r) => r.boards >= FEW && r.change !== null).sort(byChange);
  return [
    ...judged.map((r, i) => ({ ...r, letter: gradeOf(r), place: i })),
    ...rows.filter((r) => !judged.includes(r)).sort(byChange)
      .map((r, i) => ({ ...r, letter: null, place: judged.length + i })),
  ];
}

// An item's picture. Hovering, focusing or tapping it shows what it is made from.
function itemPicture(game, id, size) {
  const picture = tile(game?.items, id, size);
  const recipe = recipeOf(game, id);
  if (!recipe.length) return picture;
  return el("span", { className: "hoverable recipe-wrap", tabIndex: 0 },
    picture,
    el("span", { className: "item-card below recipe-card", role: "tooltip" },
      el("span", { className: "item-card-row" },
        ...recipe.map((part) => {
          const node = tile(game?.items, part, "medium");
          node.setAttribute("aria-label", nameIn(game?.items, part));
          return node;
        }))));
}

const tierBadge = (letter) => letter
  ? el("b", { className: `badge tier-${letter}`, textContent: letter })
  : el("b", { className: "badge", textContent: "–", title: "Too few games to rank" });

// Lower placement is better, so a negative change is good.
const changeCell = (change) => change === null ? ["Change", "–"]
  : ["Change", `${change > 0 ? "+" : ""}${change.toFixed(2)}`,
    change < -0.05 ? "better" : change > 0.05 ? "worse" : ""];

const numbers = (row, extra = []) => {
  const cells = [
    ["Avg", row.average.toFixed(2), row.average < 4.5 ? "better" : "worse"],
    ...extra,
    ["Games", row.boards],
  ];
  const list = el("dl", { className: "stats" }, ...cells.map(([label, value, tone]) =>
    el("div", {}, el("dt", { textContent: label }),
      el("dd", { textContent: value, className: tone ?? "" }))));
  list.style.setProperty("--cells", cells.length);
  return list;
};

const fewMark = (boards) =>
  boards < FEW ? el("span", { className: "few", textContent: "few games" }) : null;

function buildRow(game, row, { usual, total }) {
  const link = row.items.length === 1 ? `#/builds/item/${row.items[0]}` : null;
  const names = row.items.map((i) => nameIn(game?.items, i)).join(" · ");
  return el("li", { className: "card build" },
    el("div", { className: "build-items" }, tierBadge(row.letter),
      ...row.items.map((i) => itemPicture(game, i, "medium"))),
    el("span", { className: "build-names" },
      link ? el("a", { href: link, textContent: names }) : names, fewMark(row.boards)),
    numbers(row, [
      changeCell(usual === null ? null : row.average - usual),
      ["Top 4", percent(row.top4)],
      ["Played", percent(row.boards / total)],
    ]));
}

const searchBox = (label, draw) => {
  const input = el("input", { type: "search", value: state.search, placeholder: label,
    ariaLabel: label });
  input.oninput = () => { state.search = input.value; draw(); };
  return input;
};

const matches = (name) => plain(name).includes(plain(state.search));

const sortPicker = (draw, best = SORTS.average[0]) => {
  const sort = el("select", { ariaLabel: "Sort" },
    ...Object.entries(SORTS).map(([key, [label]]) =>
      new Option(key === "average" ? best : label, key)));
  sort.value = state.sort;
  sort.onchange = () => { state.sort = sort.value; draw(); };
  return sort;
};

const pills = (options, current, pick) => options.map(([key, label]) => el("button", {
  type: "button", textContent: label, className: key === current ? "" : "quiet",
  onclick: () => pick(key),
}));

// The two ways in: by champion or by item.
const modes = (current) => el("div", { className: "tabs" },
  ...[["champions", "By champion", "#/builds"], ["items", "By item", "#/builds/items"]]
    .map(([key, label, href]) =>
      el("a", { href, textContent: label, className: key === current ? "active" : "" })));

function championList({ stats, game }) {
  const ids = Object.keys(stats.builds)
    .filter((id) => !game?.champions || game.champions[id])
    .sort((a, b) => nameIn(game?.champions, a).localeCompare(nameIn(game?.champions, b)));
  const body = el("div", {});
  const draw = () => {
    const shown = ids.filter((id) => matches(nameIn(game?.champions, id)));
    const costs = [...new Set(shown.map((id) => costOf(game, id)))].sort((a, b) => a - b);
    body.replaceChildren(...(shown.length ? costs.map((cost) => el("div", { className: "card" },
      el("h3", { textContent: `${cost}-cost` }),
      el("div", { className: "units picker" }, ...shown.filter((id) => costOf(game, id) === cost)
        .map((id) => el("a", { href: `#/builds/${id}` }, unitFigure(game, id))))))
      : [note("No champion matches that search.")]));
  };
  const search = searchBox("Search champion", draw);
  draw();
  return [
    el("div", { className: "list-head" }, el("h1", { textContent: "Item builds" }), search),
    modes("champions"),
    body,
  ];
}

function itemList({ stats, game }) {
  const all = [...byItem(stats).values()].filter((i) => !game?.items || game.items[i.id]);
  const body = el("div", {});
  const chips = el("div", { className: "tabs" });
  const draw = () => {
    chips.replaceChildren(...pills(ITEM_KINDS, state.kind, (k) => { state.kind = k; draw(); }));
    const ofKind = all.filter((i) => itemKind(i.id) === state.kind);
    // Tiers compare items of one kind.
    const rows = graded(ofKind)
      .filter((i) => matches(nameIn(game?.items, i.id)))
      .sort(state.sort === "boards" ? SORTS.boards[1] : (a, b) => a.place - b.place);
    body.replaceChildren(rows.length ? el("ol", { className: "builds" }, ...rows.map((item) => {
      const href = `#/builds/item/${item.id}`;
      const top = graded(item.users).filter((u) => u.letter === "S").slice(0, 8);
      return el("li", { className: "card build item-row" },
        el("div", { className: "build-items" },
          tierBadge(item.letter),
          el("a", { href, ariaLabel: nameIn(game?.items, item.id) },
            itemPicture(game, item.id, "huge"))),
        el("span", { className: "build-names" },
          el("a", { href, textContent: nameIn(game?.items, item.id) }),
          fewMark(item.boards),
          el("span", { className: "holders" }, ...(top.length
            ? top.map((u) => el("a", { href: `#/builds/${u.unit}` },
                tile(game?.champions, u.unit, `holder cost-${costOf(game, u.unit)}`)))
            : [el("small", { className: "muted",
                textContent: "No champion has enough games to rank yet." })]))),
        numbers(item, [changeCell(item.change)]));
    })) : note("None of these in the selected patch and rank."));
  };
  const search = searchBox("Search item", draw);
  const sort = sortPicker(draw, "Biggest improvement");
  draw();
  return [
    el("div", { className: "list-head" }, el("h1", { textContent: "Item builds" }),
      el("div", { className: "filters" }, search, sort)),
    modes("items"),
    chips,
    body,
    el("p", { className: "muted small", textContent:
      `S to D ranks by Change: how much better champions place with the item than usual, once ` +
      `there are ${FEW} games. Below zero is better.` }),
  ];
}

function itemPage({ stats, game, item: id }) {
  const back = el("a", { href: "#/builds/items", className: "back", textContent: "← All items" });
  const item = byItem(stats).get(id);
  if (!item) return [back, note("Not enough games with this item in the selected patch and rank.")];
  const body = el("div", {});
  const users = graded(item.users);
  const draw = () => {
    const rows = [...users].sort(state.sort === "boards"
      ? SORTS.boards[1] : (a, b) => a.place - b.place);
    body.replaceChildren(el("ol", { className: "builds" },
      ...rows.map((u) =>
        el("li", { className: "card build" },
          el("div", { className: "build-items" },
            tierBadge(u.letter),
            el("a", { href: `#/builds/${u.unit}`, ariaLabel: nameIn(game?.champions, u.unit) },
              tile(game?.champions, u.unit, `holder cost-${costOf(game, u.unit)}`))),
          el("span", { className: "build-names" },
            el("a", { href: `#/builds/${u.unit}`, textContent: nameIn(game?.champions, u.unit) }),
            fewMark(u.boards)),
          numbers(u, [changeCell(u.change), ["Top 4", percent(u.top4)],
            ["Played", percent(u.share)]])))));
  };
  const sort = sortPicker(draw, "Biggest improvement");
  draw();
  const recipe = recipeOf(game, id);
  return [
    back,
    el("div", { className: "list-head" },
      el("h1", { className: "build-title" }, tile(game?.items, id, "huge"), nameIn(game?.items, id)),
      el("div", { className: "filters" }, sort)),
    recipe.length ? el("div", { className: "card recipe" }, el("span", { textContent: "Made from" }),
      ...recipe.map((part) => tile(game?.items, part, "medium"))) : null,
    el("h2", { textContent: "Best champions for it" }),
    body,
    el("p", { className: "muted small", textContent:
      `S to D ranks champions by Change, once they have ${FEW} games with this item. Change ` +
      "compares with the same champion in general; below zero is better. " +
      "Played is how often the champion holds it." }),
  ].filter(Boolean);
}

// With too few boards for exact three-item sets, three single items on their own: the ones that
// improved placement most among those with enough games, then the most used of the rest, which
// are marked as small samples.
function suggestedItems(game, rows) {
  const normal = rows.filter((r) => r.items.length === 1 && itemKind(r.items[0]) === "normal");
  const judged = normal.filter((r) => r.letter).sort(byChange);
  const rest = normal.filter((r) => !r.letter).sort((a, b) => b.boards - a.boards);
  const order = [...judged, ...rest];
  const best = compatible(order.map((r) => r.items[0])).map((id) => order.find((r) => r.items[0] === id));
  if (!best.length) return null;
  return el("div", { className: "card" },
    el("h3", { textContent: "Suggested items" }),
    el("div", { className: "build-items" }, ...best.map((r) => itemPicture(game, r.items[0], "medium"))),
    el("span", { className: "build-names",
      textContent: best.map((r) => `${nameIn(game?.items, r.items[0])} (${r.boards})`).join(" · ") }),
    el("small", { className: "muted", textContent: best.some((r) => !r.letter)
      ? "Not enough games for an exact set. The best single items so far, and the most used where " +
        "there are too few games to judge. Numbers in brackets are games."
      : "Not enough games for an exact set. These single items did best on their own. " +
        "Numbers in brackets are games." }));
}

// The champion's best set and most played set, side by side.
function highlights(game, build, usual, fallbackRows) {
  if (!build.sets.length) return fallbackRows ? suggestedItems(game, fallbackRows) : null;
  // With no set played that much yet, only the most played one is shown.
  const best = build.sets.filter((r) => r.boards >= BEST_NEEDS)
    .sort((a, b) => a.average - b.average)[0];
  const popular = [...build.sets].sort((a, b) => b.boards - a.boards)[0];
  return el("div", { className: "grid highlights" },
    ...[["Best build", best], ["Most played build", popular]].filter(([, row]) => row).map(([title, row]) =>
      el("div", { className: "card" },
        el("h3", { textContent: title }),
        el("div", { className: "build-items" }, ...row.items.map((i) => itemPicture(game, i, "medium"))),
        el("span", { className: "build-names",
          textContent: row.items.map((i) => nameIn(game?.items, i)).join(" · ") }),
        numbers(row, [changeCell(usual === null ? null : row.average - usual),
          ["Top 4", percent(row.top4)]]))));
}

function championPage({ stats, game, id }) {
  const back = el("a", { href: "#/builds", className: "back", textContent: "← All champions" });
  const build = stats.builds[id];
  if (!build) return [back, note("Not enough games with this champion in the selected patch and rank.")];
  const usual = baseline(stats, id);
  const ofKind = (kind) => singles(build).filter((r) => itemKind(r.items[0]) === kind);
  // Each tab is graded on its own, against what this champion places anyway.
  const withChange = (rows) =>
    graded(rows.map((r) => ({ ...r, change: usual === null ? null : r.average - usual })));
  const tabs = [["sets", "Three-item sets", withChange(build.sets.filter((r) => possible(r.items)))],
    ...ITEM_KINDS.map(([kind, label]) => [kind, label, withChange(ofKind(kind))])];
  const body = el("div", {});
  const bar = el("div", { className: "tabs" });
  const draw = () => {
    const [key, , rows] = tabs.find(([k]) => k === state.tab) ?? tabs[0];
    bar.replaceChildren(...pills(tabs.map(([k, label]) => [k, label]), key,
      (k) => { state.tab = k; draw(); }));
    const setsEmpty = key === "sets" && !rows.length;
    body.replaceChildren(setsEmpty ? note(
      "No exact three-item set has been seen often enough yet (each needs 5 boards with the same " +
      "three items). The Completed tab ranks single items instead.") : rows.length ? el("ol", { className: "builds" },
      ...[...rows].sort(state.sort === "boards" ? SORTS.boards[1] : (a, b) => a.place - b.place)
        .map((row) =>
        buildRow(game, row, { usual, total: build.boards })))
      : note("Not enough games with these yet."));
  };
  const sort = sortPicker(draw, "Best tier");
  draw();
  return [
    back,
    el("div", { className: "list-head" },
      el("h1", { className: "build-title" },
        tile(game?.champions, id, `medium cost-${costOf(game, id)}`), nameIn(game?.champions, id)),
      el("div", { className: "filters" }, sort)),
    highlights(game, build, usual, tabs.find(([k]) => k === "normal")?.[2]),
    bar,
    body,
    el("p", { className: "muted small", textContent:
      `From ${build.boards} final boards where this champion held items. Tiers come from Change ` +
      `once an entry has ${FEW} games: how much better the champion places with it than usual, ` +
      "so below zero is better. Several entries can share a tier, and small samples count for " +
      "less. Full builds usually belong to boards that lasted longer, so sets are only ranked " +
      "against other sets." }),
  ].filter(Boolean);
}

// A link back to the comp (or its Play view) this page was opened from.
function backToComp(origin, stats, game) {
  const [, kind, compId] = origin?.match(/^#\/(comp|play)\/([^/]+)/) ?? [];
  const comp = stats.comps?.find((c) => c.id === compId);
  if (!comp) return null;
  return el("a", { href: origin, className: "back-comp",
    textContent: `← Back to ${kind === "play" ? "Play view: " : ""}${compTitle(comp, game)}` });
}

export function buildsPage({ stats, game, id, extra, origin }) {
  const page = pageContent({ stats, game, id, extra });
  return [backToComp(origin, stats, game), ...page].filter(Boolean);
}

function pageContent({ stats, game, id, extra }) {
  if (!stats.builds) {
    return [el("h1", { textContent: "Item builds" }),
      note("Item builds appear after the next collector run.")];
  }
  if (id === "items") return itemList({ stats, game });
  if (id === "item") return itemPage({ stats, game, item: extra });
  return id ? championPage({ stats, game, id }) : championList({ stats, game });
}
