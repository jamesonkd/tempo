// Item builds per champion: three-item sets, single items and emblems, from our own matches.
import { costOf, nameIn, percent } from "./data.js";
import { el, note, tile, unitFigure } from "./views.js";

const TABS = [["sets", "Three-item sets"], ["items", "Single items"], ["emblems", "Emblems"]];
const SORTS = {
  average: ["Best placement", (a, b) => a.average - b.average || b.boards - a.boards],
  boards: ["Most used", (a, b) => b.boards - a.boards || a.average - b.average],
};
// Remembered while moving between champions.
const state = { tab: "sets", sort: "average" };

function championGrid({ stats, game }) {
  const ids = Object.keys(stats.builds)
    .filter((id) => !game?.champions || game.champions[id])
    .sort((a, b) => costOf(game, a) - costOf(game, b) ||
      nameIn(game?.champions, a).localeCompare(nameIn(game?.champions, b)));
  return [
    el("h1", { textContent: "Item builds" }),
    el("p", { className: "muted", textContent: "Pick a champion." }),
    el("div", { className: "card units picker" }, ...ids.map((id) =>
      el("a", { href: `#/builds/${id}` }, unitFigure(game, id)))),
  ];
}

function buildTable(game, rows) {
  if (!rows.length) return note("Not enough games with these yet.");
  return el("ol", { className: "builds" }, ...rows.map((row) =>
    el("li", { className: "card build" },
      el("div", { className: "build-items" }, ...row.items.map((i) => tile(game?.items, i, "medium"))),
      el("span", { className: "build-names", textContent:
        row.items.map((i) => nameIn(game?.items, i)).join(" · ") }),
      el("dl", { className: "stats" }, ...[
        ["Avg", row.average.toFixed(2), row.average < 4.5 ? "better" : "worse"],
        ["Top 4", percent(row.top4)],
        ["Games", row.boards],
      ].map(([label, value, tone]) => el("div", {},
        el("dt", { textContent: label }),
        el("dd", { textContent: value, className: tone ?? "" })))))));
}

export function buildsPage({ stats, game, id }) {
  if (!stats.builds) return [el("h1", { textContent: "Item builds" }),
    note("Item builds appear after the next collector run.")];
  if (!id) return championGrid({ stats, game });
  const back = el("a", { href: "#/builds", textContent: "← All champions" });
  const build = stats.builds[id];
  if (!build) return [back, note("Not enough games with this champion in the selected patch and rank.")];

  const body = el("div", {});
  const tabs = el("div", { className: "tabs" });
  const draw = () => {
    tabs.replaceChildren(...TABS.map(([key, label]) => el("button", {
      type: "button", textContent: label, className: key === state.tab ? "" : "quiet",
      onclick: () => { state.tab = key; draw(); },
    })));
    body.replaceChildren(buildTable(game, [...build[state.tab]].sort(SORTS[state.sort][1])));
  };
  const sort = el("select", { ariaLabel: "Sort builds" },
    ...Object.entries(SORTS).map(([key, [label]]) => new Option(label, key)));
  sort.value = state.sort;
  sort.onchange = () => { state.sort = sort.value; draw(); };
  draw();
  return [
    back,
    el("div", { className: "list-head" },
      el("h1", { className: "build-title" },
        tile(game?.champions, id, `medium cost-${costOf(game, id)}`), nameIn(game?.champions, id)),
      el("div", { className: "filters" }, sort)),
    tabs,
    body,
    el("p", { className: "muted small", textContent:
      `From ${build.boards} final boards where this champion held items. A few games can swing ` +
      "an average, so check the games count. Full builds usually belong to boards that " +
      "lasted longer, so compare sets with other sets." }),
  ];
}
