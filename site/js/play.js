// Play view: one comp on one clean screen, to keep open beside a game. It shows the same fixed
// information as the comp page and never reads anything from the game.
import {
  augmentPanel, board, carouselParts, guidesFor, layout, lockedUnits, synergies, typicalPlan,
} from "./comp.js";
import { compLabels, itemsFor, nameIn, playstyle } from "./data.js";
import { listGuides, myId } from "./guides.js";
import { builtUnits, compTitle, difficultyMark, el, note, tile } from "./views.js";

let wakeLock = null;

// Stops the screen dimming while the view is open, where the browser allows it.
async function keepAwake() {
  const wanted = () => location.hash.startsWith("#/play/") && document.visibilityState === "visible";
  if (!wanted() || (wakeLock && !wakeLock.released)) return;
  try {
    wakeLock = await navigator.wakeLock?.request("screen");
    if (!wanted()) wakeLock?.release();
  } catch {
    wakeLock = null;  // refused, for example on low battery
  }
}
document.addEventListener("visibilitychange", keepAwake);
window.addEventListener("hashchange", () => {
  if (!location.hash.startsWith("#/play/")) wakeLock?.release();
});

// Shrinks whatever is too tall for the screen, so the view never needs scrolling on a window wide
// enough for two columns. Narrower ones (phones) stack everything and scroll as usual.
function fit() {
  const root = document.querySelector(".play");
  if (!root) return;
  const main = root.querySelector(".play-main");
  const side = root.querySelector(".play-side");
  const board = root.querySelector(".board");
  side.style.zoom = "";
  board.style.maxWidth = "";
  if (!matchMedia("(min-width: 900px)").matches) return;
  window.scrollTo(0, 0);
  const room = window.innerHeight - 10;
  // The lists first: they reflow as they shrink, so a few passes settle them.
  for (let pass = 0; pass < 4; pass++) {
    const box = side.getBoundingClientRect();
    if (box.bottom <= room) break;
    const zoom = parseFloat(getComputedStyle(side).zoom) || 1;
    side.style.zoom = zoom * Math.max(0.8, (room - box.top) / box.height);
  }
  // Then the board, which is about twice as wide as it is tall.
  for (let pass = 0; pass < 4; pass++) {
    const over = main.getBoundingClientRect().bottom - room;
    if (over <= 0) break;
    const { width, height } = board.getBoundingClientRect();
    board.style.maxWidth = `${Math.max(360, width - over * (width / height))}px`;
  }
}
window.addEventListener("resize", fit);

const block = (title, ...children) =>
  el("section", { className: "card panel" }, el("h3", { textContent: title }), ...children);

export function playPage({ stats, game, id }) {
  const comp = stats.comps.find((c) => c.id === id);
  const back = el("a", { href: comp ? `#/comp/${id}` : "#/", className: "close",
    textContent: "✕ Exit Play view" });
  if (!comp) return [back, note("This comp isn't in the selected patch and rank.")];
  const root = el("div", { className: "play" });

  // A saved guide, if there is one, takes the place of the automatic positions and plan.
  const draw = (guide) => {
    const style = guide?.style || playstyle(comp, game);
    const parts = carouselParts(comp, game);
    const plan = typicalPlan(style, comp, game);
    const carries = builtUnits(comp);
    root.replaceChildren(
      el("div", { className: "play-head" },
        el("h1", {}, compTitle(comp, game)),
        el("span", { className: "variant",
          textContent: compLabels(stats.comps, game).get(id) ?? "" }),
        difficultyMark(comp, game),
        style ? el("span", { className: "style-tag", textContent: style }) : null,
        back),
      synergies(comp, game),
      el("div", { className: "play-main" },
        el("section", { className: "card panel play-board" },
          board({ comp, stats, game, positions: layout(comp, game, guide?.board) })),
        plan || guide?.how ? block("Plan",
          plan ? el("p", { textContent: plan }) : null,
          guide?.how ? el("p", { className: "written", textContent: guide.how }) : null) : null),
      el("div", { className: "play-side" },
        carries.length ? block("Items to build",
          ...carries.map((unit) => el("div", { className: "carry" },
            tile(game?.champions, unit.id, "holder"),
            el("span", { textContent: nameIn(game?.champions, unit.id) }),
            ...itemsFor(unit, stats, comp).items.map((i) => tile(game?.items, i, "medium"))))) : null,
        parts.length ? block("Take first",
          el("div", { className: "priority" }, ...parts.map((p) => tile(game?.items, p, "medium"))))
          : null,
        lockedUnits(comp, game),
        augmentPanel(comp, game, style, guide?.augments ?? [])));
  };

  draw(null);
  // After the caller has put the view on the page, and again once the fonts have arrived.
  requestAnimationFrame(fit);
  document.fonts.ready.then(() => requestAnimationFrame(fit));
  if (myId()) {
    listGuides()
      .then((guides) => {
        const [guide] = guidesFor(comp, guides);
        if (guide) {
          draw(guide);
          requestAnimationFrame(fit);
        }
      })
      .catch((error) => console.error(error));
  }
  keepAwake();
  return [root];
}
