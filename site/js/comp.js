// One comp: its board, how to play it, items, and the guide we write ourselves.
import { augmentsFor, wantedEmblem } from "./augments.js";
import {
  STYLES, compLabels, costOf, fewBoards, itemsFor, matchingComp, nameIn, percent, playstyle, rerollTargets,
} from "./data.js";
import { listGuides, myId, saveGuide } from "./guides.js";
import { TIERS } from "./tiers.js";
import { UNLOCK_PATCH, unlockOf } from "./unlocks.js";
import {
  builtUnits, byCost, championLink, chip, compTitle, difficultyMark, el, itemLink, note, statBlock,
  synergyBadge, tile, trend, unitFigure,
} from "./views.js";
import { LEARNED } from "./learned.js";

const COLUMNS = 7;
const ROWS = 4;  // row 0 is the front line
const FRONT_ORDER = [3, 2, 4, 1, 5, 0, 6];
const BACK_ORDER = [0, 6, 1, 5, 2, 4, 3];
const DEFENSIVE = /ChainVest|NegatronCloak|GiantsBelt/;

const itemsOf = (unit) => unit.topItems?.length ? unit.topItems.map((i) => i.id) : unit.items ?? [];

// Positive for units built to take hits, negative for units built to deal damage.
function toughness(unit, game) {
  let score = 0;
  for (const item of itemsOf(unit).slice(0, 3)) {
    for (const part of game?.items?.[item]?.recipe ?? []) {
      if (!/Spatula|FryingPan/.test(part)) score += DEFENSIVE.test(part) ? 1 : -1;
    }
  }
  return score;
}

// Where published boards usually put a champion: its most common row, then the most common
// column in that row (ties go to the lower number). Null for a champion they don't cover.
export function usualCell(id, learned = LEARNED) {
  const seen = learned[id];
  if (!seen?.length) return null;
  const most = (values) => {
    const counts = new Map();
    for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  };
  const row = most(seen.map((cell) => Math.floor(cell / COLUMNS)));
  const column = most(seen.filter((cell) => Math.floor(cell / COLUMNS) === row).map((cell) => cell % COLUMNS));
  return row * COLUMNS + column;
}

let published = null;
// The boards the collector reads from other sites (boards.json), or null before it has any.
export const useBoards = (boards) => { published = boards; };

const SAME_COMP = 0.6;  // how many of the champions two boards must share

const isChampion = (game) => (id) => !game?.champions || id in game.champions;

// The board sharing most champions with the comp, if it shares at least `least` of them.
function closest(comp, game, list, champions, least = SAME_COMP) {
  const mine = comp.units.map((u) => u.id).filter(isChampion(game));
  return list
    .map((board) => {
      const theirs = champions(board).filter(isChampion(game));
      const shared = mine.filter((id) => theirs.includes(id)).length;
      return [shared / Math.max(mine.length, theirs.length), board];
    })
    .filter(([share]) => share >= least)
    .sort((a, b) => b[0] - a[0])[0]?.[1];
}

// The augments TFT Academy recommends for this comp. Their guide can name another champion as
// the carry (Ionic Spark around Gwen or Jinx), so nearly the same lineup also counts, unless the
// guide is built around one augment.
const SAME_LINEUP = 0.85;
export function publishedAugments(comp, game, boards = published) {
  const guides = (boards?.academy ?? []).filter((b) => b.augments?.length);
  const units = (b) => Object.keys(b.units);
  const found = closest(comp, game, guides.filter((b) => b.carry === comp.carry), units)
    ?? closest(comp, game, guides.filter((b) => !b.main), units, SAME_LINEUP);
  return found?.augments ?? [];
}

// TFT Academy's comps built around one augment that aren't in the list already. Matches don't say
// which augments were taken, so our own numbers can never show these comps.
export function augmentComps(stats, game, boards = published) {
  const solid = stats.comps.filter((c) => c.boards >= fewBoards(stats));
  return (boards?.academy ?? [])
    .filter((b) => b.main && b.held && b.carry in (game?.champions ?? {}) && game.augments?.[b.main])
    .filter((b) => !solid.some((c) => c.carry === b.carry && closest(c, game, [b], (x) => Object.keys(x.units))))
    .map((b) => ({
      guide: b, id: b.slug, carry: b.carry, augment: b.main, augments: b.augments,
      units: Object.keys(b.units).filter(isChampion(game)).map((id) => ({
        id, held: b.held[id] ?? [], topItems: [],
        highBoards: 100, threeStar: b.three.includes(id) ? 100 : 0,  // as if every board did this
      })),
    }))
    .sort((a, b) => b.augment.includes("HeroAugment") - a.augment.includes("HeroAugment") ||
      nameIn(game.champions, a.carry).localeCompare(nameIn(game.champions, b.carry)));
}

// The other sites' board for this comp, as unit ID to the hexes to try, best first. TFT Academy's,
// picked by a person, when they have the comp. MetaTFT's players place everyone else: the whole
// comp when TFT Academy lacks it, or the champions their board leaves out.
export function publishedSpots(comp, game, boards = published) {
  const mine = comp.units.map((u) => u.id).filter(isChampion(game));
  const picked = closest(comp, game, (boards?.academy ?? []).filter((b) => b.carry === comp.carry),
    (b) => Object.keys(b.units));
  const spots = new Map(mine.filter((id) => id in (picked?.units ?? {}))
    .map((id) => [id, [picked.units[id]]]));
  const played = closest(comp, game, (boards?.meta ?? []).filter((b) => b.units.includes(comp.carry)),
    (b) => b.units);
  // Most placements first, so a shared favourite hex goes to the champion seen on it most.
  for (const id of mine.filter((i) => !spots.has(i) && played?.spots[i])
    .sort((a, b) => played.spots[b][0] - played.spots[a][0])) {
    spots.set(id, played.spots[id].slice(1));
  }
  return spots;
}

// Unit ID to cell. Saved positions win; then another site's board for the comp; then the usual
// place from published boards, moved to the nearest free hex in its row; everyone else is placed
// by what they usually build.
export function layout(comp, game, saved = {}, learned = LEARNED, boards = published) {
  const cells = new Map();
  const taken = new Set();
  const put = (id, cell) => { cells.set(id, cell); taken.add(cell); };
  for (const unit of comp.units) {
    const cell = saved[unit.id];
    if (Number.isInteger(cell) && cell >= 0 && cell < COLUMNS * ROWS && !taken.has(cell)) {
      put(unit.id, cell);
    }
  }
  for (const [id, choices] of publishedSpots(comp, game, boards)) {
    const cell = choices.find((c) => !taken.has(c));
    if (!cells.has(id) && cell !== undefined) put(id, cell);
  }
  // The carry first, so it gets the corner.
  const order = [...comp.units].sort((a, b) => (b.id === comp.carry) - (a.id === comp.carry));
  for (const unit of order) {
    const usual = cells.has(unit.id) ? null : usualCell(unit.id, learned);
    if (usual === null) continue;
    const row = Math.floor(usual / COLUMNS);
    const free = Array.from({ length: COLUMNS }, (_, c) => row * COLUMNS + c)
      .filter((cell) => !taken.has(cell))
      .sort((a, b) => Math.abs(a - usual) - Math.abs(b - usual) || a - b)[0];
    if (free !== undefined) put(unit.id, free);
  }
  for (const unit of order) {
    if (cells.has(unit.id)) continue;
    const back = toughness(unit, game) < 0;
    const rows = back ? [3, 2, 1, 0] : [0, 1, 2, 3];
    const columns = back ? BACK_ORDER : FRONT_ORDER;
    const free = rows.flatMap((r) => columns.map((c) => r * COLUMNS + c))
      .find((cell) => !taken.has(cell));
    if (free !== undefined) put(unit.id, free);
  }
  return cells;
}

// A champion's traits: the game data's own once it has them, until then the ones the collector
// worked out from final boards.
function traitsOf(id, stats, game) {
  const listed = game?.champions?.[id]?.traits ?? [];
  if (!listed.length) return stats.championTraits?.[id] ?? [];
  return Object.keys(game.traits).filter((t) => listed.includes(game.traits[t].name));
}

// The card that appears when a champion is hovered, focused or tapped: pictures only.
function itemCard(unit, stats, game, side, comp) {
  const { items } = itemsFor(unit, stats, comp);
  const traits = traitsOf(unit.id, stats, game);
  const picture = (table, id, className) => {
    const node = tile(table, id, className);
    node.setAttribute("aria-label", nameIn(table, id));
    return node;
  };
  return el("span", { className: `item-card ${side}`, role: "tooltip" },
    el("a", { className: "plain", href: `#/builds/${unit.id}`,
      textContent: nameIn(game?.champions, unit.id) }),
    traits.length ? el("span", { className: "item-card-row traits-row" },
      ...traits.map((t) => picture(game?.traits, t, "small"))) : null,
    items.length ? el("span", { className: "item-card-row" },
      ...items.map((i) => itemLink(i, picture(game?.items, i, "medium")))) : null);
}

// With a mouse, hovering shows the card and clicking opens the champion's builds. By touch, a tap
// shows the card and a second tap closes it; the card has the links.
function attachCard(node, card, id) {
  let pointer = "";
  let wasOpen = false;
  node.classList.add("hoverable");
  node.tabIndex = 0;
  node.onpointerdown = (event) => {
    pointer = event.pointerType;
    wasOpen = node.contains(document.activeElement);
  };
  node.onclick = (event) => {
    if (event.target.closest("a")) return;
    // In the Play view a click only shows the card, so a stray one can't leave the comp.
    if (pointer === "mouse" && !node.closest(".play")) location.hash = `#/builds/${id}`;
    else if (wasOpen) document.activeElement.blur();
    else node.focus();
  };
  node.onkeydown = (event) => {
    if (event.key === "Enter" && event.target === node) location.hash = `#/builds/${id}`;
    if (event.key === "Escape") document.activeElement.blur();
  };
  node.append(card);
}

// iPads keep a card open when you tap elsewhere unless we close it ourselves.
document.addEventListener("pointerdown", (event) => {
  const open = document.activeElement?.closest?.(".hoverable");
  if (open && !open.contains(event.target)) document.activeElement.blur();
});

// The picture's own pop-up name would cover the card.
const untitle = (node) => node.querySelectorAll("[title]").forEach((n) => n.removeAttribute("title"));

// The hex board. When onMove is given, units can be dragged, or tapped and then placed.
export function board({ comp, stats, game, positions, onMove }) {
  const built = new Set(builtUnits(comp).map((u) => u.id));
  const stars = new Set(rerollTargets(comp, game).map((u) => u.id));
  const byCell = new Map([...positions].map(([id, cell]) => [cell, id]));
  let picked = null;

  const cells = Array.from({ length: COLUMNS * ROWS }, (_, cell) => {
    const id = byCell.get(cell);
    const unit = comp.units.find((u) => u.id === id);
    const slot = el("div", { className: "slot" });
    if (unit) {
      const name = nameIn(game?.champions, id);
      slot.append(
        tile(game?.champions, id, `board-tile cost-${costOf(game, id)}`),
        el("span", { className: "slot-name", textContent: name }));
      if (stars.has(id)) slot.append(el("span", { className: "stars", textContent: "★★★" }));
      if (built.has(id)) {
        slot.append(el("span", { className: "slot-items" },
          ...itemsFor(unit, stats, comp).items.map((i) => tile(game?.items, i, "small"))));
      }
      if (!onMove) {
        untitle(slot);
        const row = Math.floor(cell / COLUMNS);
        const column = cell % COLUMNS;
        attachCard(slot, itemCard(unit, stats, game,
          `${row < 2 ? "below" : "above"} ${column < 2 ? "left" : column > 4 ? "right" : ""}`, comp), id);
      }
    }
    if (onMove) {
      slot.draggable = Boolean(unit);
      slot.tabIndex = 0;
      slot.setAttribute("role", "button");
      slot.setAttribute("aria-label", unit ? nameIn(game?.champions, id) : "Empty hex");
      slot.ondragstart = (event) => event.dataTransfer.setData("text/plain", id);
      slot.ondragover = (event) => event.preventDefault();
      slot.ondrop = (event) => {
        event.preventDefault();
        onMove(event.dataTransfer.getData("text/plain"), cell);
      };
      slot.onclick = () => {
        if (picked) return onMove(picked, cell);
        if (!unit) return;
        picked = id;
        slot.classList.add("picked");
      };
      slot.onkeydown = (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        slot.click();
      };
    }
    return slot;
  });

  return el("div", { className: `board ${onMove ? "editing" : ""}` },
    ...Array.from({ length: ROWS }, (_, row) => el("div", { className: "board-row" },
      ...cells.slice(row * COLUMNS, (row + 1) * COLUMNS))));
}

// General advice for the comp type. Our own text goes alongside it.
export function typicalPlan(style, comp, game) {
  if (!style) return null;
  const names = rerollTargets(comp, game).map((u) => nameIn(game?.champions, u.id)).join(", ");
  const carry = nameIn(game?.champions, comp.carry);
  if (style.endsWith("reroll")) {
    const level = style.match(/\d/)[0];
    return `Stay at level ${level} and roll only the gold above 50 until ` +
      `${names || "your carries"} reach three stars. Level up after that.`;
  }
  if (style === "Fast 9") return `Protect your health, save gold and push to level 9. Roll there for ${carry}.`;
  if (style === "Fast 8") return `Build up your economy, reach level 8 and roll for ${carry} and the front line.`;
  return `Level steadily, reach level 8 and roll for ${carry} and the front line.`;
}

// Item parts to take first: the carry's items come first.
export function carouselParts(comp, game) {
  const parts = builtUnits(comp)
    .flatMap((u) => u.topItems.slice(0, 3))
    .flatMap((i) => game?.items?.[i.id]?.recipe ?? []);
  return [...new Set(parts)].slice(0, 6);
}

const panel = (title, ...children) =>
  el("section", { className: "card panel" }, el("h3", { textContent: title }), ...children);

const lines = (text) => String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

const paragraph = (text) => el("p", { className: "written", textContent: text });

// A champion under the board, with the same item card.
function rosterUnit(unit, stats, game, comp) {
  const figure = unitFigure(game, unit.id, { caption: percent(unit.share) });
  untitle(figure);
  const card = itemCard(unit, stats, game, "above", comp);
  // Pull the card back in if it would run off the right of the screen.
  figure.onpointerenter = figure.onfocusin = () => {
    card.style.marginLeft = "";
    requestAnimationFrame(() => {
      const over = card.getBoundingClientRect().right - (document.documentElement.clientWidth - 8);
      if (over > 0) card.style.marginLeft = `${-over}px`;
    });
  };
  attachCard(figure, card, unit.id);
  return figure;
}

// Augments someone typed into the guide come first; the suggestions always follow.
export function augmentPanel(comp, game, style, written, guided = publishedAugments(comp, game)) {
  const body = el("div", { className: "tiers" });
  // Grey tiles hold the place until the pictures have been read.
  if (game?.augments) {
    body.append(...TIERS.map(() => el("div", {}, ...Array.from({ length: 3 }, () =>
      el("div", { className: "skel aug-skel" })))));
  }
  const status = el("p", { className: "muted small",
    textContent: game?.augments ? "" : "Suggestions appear after the next collector run." });
  if (game?.augments) {
    augmentsFor(comp, game, style, guided).then(({ picks, picked }) => {
      const filled = TIERS.filter((tier) => picks[tier].length);
      body.replaceChildren(...filled.map((tier) => el("div", {},
        el("h4", { className: `augment-tier ${tier}`,
          textContent: tier[0].toUpperCase() + tier.slice(1) }),
        el("ol", { className: "augments" }, ...picks[tier].map(({ id, reason }, place) => {
          const row = el("li", { title: reason },
            el("b", { textContent: place + 1 }),
            tile(game.augments, id, "medium"),
            el("span", { textContent: game.augments[id].name }));
          untitle(row);
          return row;
        })))));
      status.textContent = filled.length
        ? picked ? "Picked for this comp, not worked out from results."
          : "The top one is the first choice. Picked from what each augment says, not from results."
        : "Couldn't read the augment pictures. Try reloading.";
    });
  }
  return panel("Augments to look for",
    written.length ? el("ul", {}, ...written.map((a) => el("li", { textContent: a }))) : null,
    body, status);
}

function emblemPanel(comp, game) {
  if (!comp.emblems) {
    return panel("Emblems", el("p", { className: "muted small",
      textContent: "Emblem use appears after the next collector run." }));
  }
  const wanted = wantedEmblem(comp);
  return panel("Emblems",
    wanted ? el("p", { textContent:
      `This comp often runs the ${nameIn(game?.items, wanted.id)}.` }) : null,
    comp.emblems.length
      ? el("ul", { className: "emblems" }, ...comp.emblems.slice(0, 4).map((e) => el("li", {},
          itemLink(e.id, tile(game?.items, e.id, "medium")),
          el("div", {},
            el("strong", { textContent: nameIn(game?.items, e.id) }),
            el("small", { className: "muted", textContent:
              `On ${percent(e.share)} of boards · average ${e.average.toFixed(2)} · ` +
              `usually on ${nameIn(game?.champions, e.holder)}` })))))
      : el("p", { className: "muted small", textContent: "This comp rarely uses an emblem." }));
}

// The guides written for this comp (or one with mostly the same units), mine first.
export function guidesFor(comp, guides) {
  const mine = myId();
  const byOwner = new Map();
  for (const guide of guides) {
    const asComp = { units: (guide.units ?? []).map((id) => ({ id })) };
    const matches = guide.compId === comp.id || matchingComp(comp, [asComp]);
    if (!matches) continue;
    if (!byOwner.has(guide.ownerUid) || guide.compId === comp.id) byOwner.set(guide.ownerUid, guide);
  }
  return [...byOwner.values()].sort((a, b) => (b.ownerUid === mine) - (a.ownerUid === mine));
}

// Everything that a written guide can change: the board and the panels around it.
function guideArea({ comp, stats, game, belowMain = null }) {
  const root = el("div", { className: "comp-layout" });
  const state = { guides: [], shown: null, draft: null, message: "", loading: Boolean(myId()) };

  const startEditing = () => {
    const mine = state.guides.find((g) => g.ownerUid === myId());
    const source = mine ?? state.shown ?? {};
    state.draft = {
      id: mine?.id ?? `guide_${myId()}_${comp.id}`,
      style: source.style ?? "",
      when: source.when ?? "",
      how: source.how ?? "",
      augments: (source.augments ?? []).join("\n"),
      board: { ...source.board },
    };
    state.message = "";
    draw();
  };

  const save = async () => {
    const { id, augments, ...fields } = state.draft;
    state.message = "Saving…";
    draw();
    try {
      await saveGuide(id, {
        ...fields,
        augments: lines(augments),
        compId: comp.id,
        units: comp.units.map((u) => u.id),
      });
      state.draft = null;
      state.message = "";
      await refresh();
    } catch (error) {
      state.message = `Couldn't save (${error.code ?? error.message}). Your text is still here.`;
      draw();
    }
  };

  const field = (label, key, hint) => {
    const input = el("textarea", { value: state.draft[key], placeholder: hint, rows: 4, maxLength: 2000 });
    input.oninput = () => { state.draft[key] = input.value; };
    return el("label", { className: "field" }, el("span", { textContent: label }), input);
  };

  function draw() {
    const { draft, shown } = state;
    const guide = draft ?? shown;
    const positions = layout(comp, game, guide?.board);
    const style = guide?.style || playstyle(comp, game);

    const onMove = draft && ((id, cell) => {
      const from = positions.get(id);
      const other = [...positions].find(([, c]) => c === cell)?.[0];
      positions.set(id, cell);
      if (other && other !== id) positions.set(other, from);
      draft.board = Object.fromEntries(positions);
      draw();
    });

    const boardCard = panel("Board",
      board({ comp, stats, game, positions, onMove }),
      el("p", { className: "muted small", textContent: draft
        ? "Drag a champion, or tap it and then tap a hex."
        : guide?.board && Object.keys(guide.board).length
          ? "Positions from your guide. The top row is the front line."
          : "Suggested positions, from where strong players place each champion and what they usually build. The top row is the front line." }),
      el("div", { className: "units roster" }, ...byCost(game, comp.units).map((u) =>
        rosterUnit(u, stats, game, comp))),
      el("p", { className: "muted small", textContent: "The percentage is how often each unit is on the final board." }));

    let writing;
    if (draft) {
      const select = el("select", {},
        new Option(`Automatic (${playstyle(comp, game) ?? "not known yet"})`, ""),
        ...STYLES.map((s) => new Option(s, s)));
      select.value = draft.style;
      select.onchange = () => { draft.style = select.value; draw(); };
      writing = panel("Edit your guide",
        el("label", { className: "field" }, el("span", { textContent: "Comp type" }), select),
        field("When to go for it", "when", "Early 2-star carry\nAP components\nReroll augment"),
        field("How to play it", "how", "What to do in stage 2, 3 and 4"),
        field("Augments to look for (one per line)", "augments", "Augment name"),
        el("div", { className: "actions" },
          el("button", { type: "button", textContent: "Save guide", onclick: save }),
          el("button", { type: "button", className: "quiet", textContent: "Cancel",
            onclick: () => { state.draft = null; state.message = ""; draw(); } })),
        state.message ? el("p", { className: "muted", role: "status", textContent: state.message }) : null);
    }

    const plan = typicalPlan(style, comp, game);
    const howToPlay = panel("How to play",
      style ? el("span", { className: "style-tag", textContent: style }) : null,
      plan ? paragraph(plan)
        : note("The comp type appears after the next collector run."),
      !draft && shown?.when ? el("h4", { textContent: "When to go for it" }) : null,
      !draft && shown?.when ? el("ul", {}, ...lines(shown.when).map((l) => el("li", { textContent: l }))) : null,
      !draft && shown?.how ? el("h4", { textContent: "Our notes" }) : null,
      !draft && shown?.how ? paragraph(shown.how) : null);

    const others = state.guides.length > 1
      ? el("div", { className: "tabs" }, ...state.guides.map((g) => el("button", {
          type: "button",
          className: g === shown ? "" : "quiet",
          textContent: g.ownerUid === myId() ? "Yours" : g.ownerName || "Theirs",
          onclick: () => { state.shown = g; draw(); },
        })))
      : null;
    const mine = state.guides.some((g) => g.ownerUid === myId());
    const guideBar = draft ? null : panel("Guide",
      others,
      el("p", { className: "muted small", textContent: !myId() ? "Sign in to write a guide."
        : state.loading ? "Loading guides…"
        : state.message || (shown ? `Written by ${shown.ownerUid === myId() ? "you" : shown.ownerName}.`
          : "No guide yet for this comp.") }),
      myId() && !state.loading ? el("button", { type: "button",
        textContent: mine ? "Edit your guide" : "Write a guide", onclick: startEditing }) : null);

    const augments = guide && !draft ? shown.augments ?? [] : [];
    const parts = carouselParts(comp, game);
    const side = el("div", { className: "comp-side" },
      writing,
      guideBar,
      parts.length ? panel("Carousel priority",
        el("div", { className: "priority" }, ...parts.map((p) => tile(game?.items, p, "medium"))),
        el("p", { className: "muted small", textContent: "Item parts for this comp, carry first." })) : null,
      draft ? null : lockedUnits(comp, game),
      draft ? null : augmentPanel(comp, game, style, augments),
      draft ? null : emblemPanel(comp, game));

    root.replaceChildren(el("div", { className: "comp-main" }, boardCard, howToPlay, belowMain), side);
  }

  async function refresh() {
    try {
      state.guides = guidesFor(comp, await listGuides());
      state.shown = state.guides[0] ?? null;
    } catch (error) {
      console.error(error);
      state.message = `Couldn't load guides (${error.code ?? error.message}).`;
    }
    state.loading = false;
    if (!state.draft) draw();
  }

  draw();
  if (myId()) refresh();
  return root;
}

// The traits the comp usually has active, each with its number of units.
export function synergies(comp, game) {
  const rows = comp.traits ?? [];
  return el("div", { className: "card synergies" },
    el("h3", { textContent: "Synergies" }),
    rows.length
      ? el("ul", {}, ...rows.map((t) => synergyBadge(game, t)))
      : el("p", { className: "muted small",
          textContent: "Synergies appear after the next collector run." }));
}

// Champions in this comp that start locked, and how to unlock each: shown up front, no clicking.
export function lockedUnits(comp, game) {
  const seen = new Set();
  const rows = comp.units.filter((u) => {
    const name = nameIn(game?.champions, u.id);
    if (!unlockOf(u.id, name) || seen.has(u.id)) return false;
    seen.add(u.id);
    return true;
  });
  if (!rows.length) return null;
  return el("div", { className: "card unlocks" },
    el("h3", { textContent: "Champions to unlock" }),
    el("ul", {}, ...rows.map((u) => {
      const name = nameIn(game?.champions, u.id);
      return el("li", {}, tile(game?.champions, u.id, `medium cost-${costOf(game, u.id)}`),
        el("div", {}, el("b", { textContent: name }),
          el("span", { textContent: unlockOf(u.id, name) })));
    })),
    el("small", { className: "muted", textContent: `Patch ${UNLOCK_PATCH}` }));
}

// The boards of one comp that ran different late units, as a small table under the items.
function versions(comp, game) {
  if (!comp.variants?.length) return null;
  const names = (ids) => ids.map((id) => nameIn(game?.champions, id)).join(", ");
  const sorted = [...comp.variants].sort((a, b) => b.main - a.main || b.boards - a.boards);
  const usual = sorted.find((v) => v.main)?.average;
  // Against the usual board: a clear gap is marked, a small one is left plain.
  const tone = (v) => usual === undefined || v.main || Math.abs(v.average - usual) < 0.15 ? ""
    : v.average < usual ? "better" : "worse";
  const cell = (text, className = "") => el("td", { textContent: text, className });
  return el("section", { className: "card versions" },
    el("h3", { textContent: `Versions of this comp (${comp.variants.length})` }),
    el("table", { className: "versions-table" },
      el("thead", {}, el("tr", {}, ...["Version", "Boards", "Average", "Top 4"]
        .map((h) => el("th", { textContent: h })))),
      el("tbody", {}, ...sorted.map((v) => el("tr", {},
        el("td", {},
          el("strong", { textContent: v.main ? "Usual board"
            : v.extra.length ? `With ${names(v.extra)}` : `Without ${names(v.missing)}` }),
          !v.main && v.extra.length && v.missing.length
            ? el("small", { className: "muted", textContent: `without ${names(v.missing)}` }) : null),
        cell(v.boards.toLocaleString()),
        cell(v.average.toFixed(2), tone(v)),
        cell(percent(v.top4)))))),
    el("small", { className: "muted",
      textContent: "Versions with extra late champions look better because boards that reach them were usually already winning." }));
}

export function compPage({ stats, before, game, id }) {
  const back = el("a", { href: "#/", className: "back", textContent: "← All comps" });
  const comp = stats.comps.find((c) => c.id === id);
  if (!comp) return [back, note("This comp isn't in the selected patch and rank.")];
  const built = builtUnits(comp);
  const label = compLabels(stats.comps, game).get(comp.id);
  return [
    back,
    el("a", { href: `#/play/${id}`, className: "play-link", textContent: "▶ Play view" }),
    el("div", { className: "comp-head" },
      el("h1", {}, compTitle(comp, game),
        label ? el("span", { className: "variant", textContent: label }) : null,
        difficultyMark(comp, game), trend(comp, before)),
      comp.traits?.length
        ? el("ul", { className: "synergy-row head-synergies", ariaLabel: "Synergies" },
          ...comp.traits.map((t) => synergyBadge(game, t, { label: false }))) : null),
    el("div", { className: "card" }, statBlock(comp)),
    // The items sit under the board, in the space beside the long list on the right.
    guideArea({ comp, stats, game, belowMain: el("section", { className: "items-top" },
      el("h2", { textContent: "Items on top-4 boards" }),
      built.length
        ? el("div", { className: "grid" }, ...built.map((u) =>
            el("div", { className: "card" },
              championLink(u.id, chip(game?.champions, u.id)),
              el("a", { href: `#/builds/${u.id}`, textContent: "All builds and emblems →" }),
              ...u.topItems.map((item) => el("div", { className: "item-line" },
                itemLink(item.id, chip(game?.items, item.id)),
                el("small", { textContent: `${item.boards}/${u.highBoards}` }))))))
        : note("No item data yet. It appears after the next collector run.")) }),
    versions(comp, game),
  ];
}
