// Comps you play only when you are offered a certain augment: their rows in the comp list, and a
// page for each. They come from TFT Academy's guides and have no numbers.
import { augmentComps, augmentPanel, board, lockedUnits } from "./comp.js";
import { costOf, nameIn, plainText } from "./data.js";
import { byCost, championLink, el, note, tile, unitFigure } from "./views.js";

const kind = () => el("span", { className: "style-tag uses-tag",
  title: "Only play this if you are offered its augment", textContent: "Needs its augment" });

function row(comp, game) {
  const champion = game.champions[comp.carry];
  const art = el("div", { className: `art cost-${costOf(game, comp.carry)}` },
    tile(game.augments, comp.augment, "medium"));
  const picture = champion.splash ?? champion.icon;
  if (picture) art.style.setProperty("--art", `url("${encodeURI(picture)}")`);
  return el("li", { className: "card comp augment-comp" }, art,
    el("div", { className: "body" },
      el("div", { className: "title" },
        el("h3", {}, el("a", { href: `#/augment/${comp.id}`, textContent: champion.name })),
        el("span", { className: "variant", textContent: game.augments[comp.augment].name }), kind()),
      el("div", { className: "units" }, ...byCost(game, comp.units).map((u) =>
        championLink(u.id, unitFigure(game, u.id, { items: u.held }))))));
}

// Entries for the comp list; see compList in views.js.
export const augmentRows = ({ stats, game }) => augmentComps(stats, game).map((comp) => ({
  comp,
  name: `${nameIn(game.champions, comp.carry)} ${game.augments[comp.augment].name}`,
  row: () => row(comp, game),
}));

export function augmentPage({ stats, game, id }) {
  const back = el("a", { href: "#/", className: "back", textContent: "← All comps" });
  const comp = augmentComps(stats, game).find((c) => c.id === id);
  if (!comp) return [back, note("This augment comp isn't available right now.")];
  const augment = game.augments[comp.augment];
  const positions = new Map(comp.units.map((u) => [u.id, comp.guide.units[u.id]]));
  return [
    back,
    el("div", { className: "comp-head" },
      el("h1", {}, nameIn(game.champions, comp.carry),
        el("span", { className: "variant", textContent: augment.name }), kind())),
    el("div", { className: "card needs-augment" }, tile(game.augments, comp.augment, "medium"),
      el("div", {}, el("b", { textContent: `Only play this if you are offered ${augment.name}` }),
        el("p", { textContent: plainText(augment.desc) }))),
    el("div", { className: "comp-layout" },
      el("div", { className: "comp-main" },
        el("section", { className: "card panel" }, el("h3", { textContent: "Board" }),
          board({ comp, stats, game, positions }))),
      el("div", { className: "comp-side" },
        augmentPanel(comp, game, null, [], comp.augments.filter((a) => a !== comp.augment)),
        lockedUnits(comp, game))),
  ];
}
