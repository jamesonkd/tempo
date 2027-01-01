// Builds each page's DOM. Text always goes in through textContent.
import { wantedEmblem } from "./augments.js";
import { drawEmblem } from "./emblem.js";
import {
  fewBoards, STYLES, adjustedAverage, compLabels, costOf, difficulty, itemsFor, matchingComp, nameIn, percent,
  playstyle, isFinished, recipeOf, plainText, sevenCosts, tierLetter, plain, itemKind,
} from "./data.js";
import { UNLOCK_PATCH, unlockOf } from "./unlocks.js";

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const initials = (name) =>
  name.split(/[\s']+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

// A picture of a champion, item or trait, with initials underneath as the fallback.
export function tile(table, id, className = "") {
  const name = nameIn(table, id);
  const box = el("span", { className: `tile ${className}`, title: name },
    el("span", { textContent: initials(name) }));
  const url = table?.[id]?.icon;
  if (url) {
    const image = el("img", { src: url, alt: name, loading: "lazy" });
    image.onerror = () => image.remove();
    image.onload = () => box.classList.add("loaded");  // hides the initials behind see-through art
    box.append(image);
  }
  // Champions that start locked get a faint padlock; clicking it says how to unlock them.
  const how = table?.[id]?.cost != null && !className.includes("small") ? unlockOf(id, name) : null;
  if (how) {
    box.append(el("button", { type: "button", className: "lock", ariaLabel: `How to unlock ${name}`,
      innerHTML: LOCK }));
    box.dataset.unlock = how;
    box.dataset.unlockName = name;
  }
  return box;
}

const LOCK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 7V5a3 3 0 0 1 6 0v2h.5A1.5 1.5 0 0 1 13 8.5v4a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 3 12.5v-4A1.5 1.5 0 0 1 4.5 7H5Zm1.5 0h3V5a1.5 1.5 0 0 0-3 0v2Z"/></svg>';

// One popover for every padlock on the page.
let unlockCard = null;
function closeUnlock() { unlockCard?.remove(); unlockCard = null; document.body.classList.remove("unlock-open"); }
// Pressing the padlock must not also focus the champion, which would open its item card on top.
document.addEventListener("pointerdown", (event) => {
  if (event.target.closest?.(".tile .lock")) event.preventDefault();
}, true);
document.addEventListener("click", (event) => {
  const lock = event.target.closest?.(".tile .lock");
  if (!lock) {
    if (unlockCard && !unlockCard.contains(event.target)) closeUnlock();
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  const holder = lock.closest(".tile");
  const reopen = unlockCard?.dataset.for === holder.dataset.unlockName && unlockCard.dataset.at === String(holder.offsetLeft);
  closeUnlock();
  if (reopen) return;
  unlockCard = el("div", { className: "unlock-card", role: "dialog", ariaLabel: "How to unlock" },
    el("b", { textContent: `Unlock ${holder.dataset.unlockName}` }),
    el("p", { textContent: holder.dataset.unlock }),
    el("small", { textContent: `Patch ${UNLOCK_PATCH}` }));
  unlockCard.dataset.for = holder.dataset.unlockName;
  unlockCard.dataset.at = String(holder.offsetLeft);
  document.body.append(unlockCard);
  document.body.classList.add("unlock-open");
  const box = holder.getBoundingClientRect();
  const width = unlockCard.offsetWidth;
  const left = Math.max(8, Math.min(innerWidth - width - 8, box.left + box.width / 2 - width / 2));
  unlockCard.style.left = `${left + scrollX}px`;
  const below = box.bottom + 8 + unlockCard.offsetHeight < innerHeight;
  unlockCard.style.top = `${(below ? box.bottom + 8 : box.top - unlockCard.offsetHeight - 8) + scrollY}px`;
}, true);
document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeUnlock(); });

// Grey shapes shown while a page's files load, shaped like the page that is coming.
export function skeleton(page) {
  const bar = (width, height = 14) =>
    el("div", { className: "skel", style: `width: ${width}; height: ${height}px` });
  const row = () => el("li", { className: "card skeleton" },
    el("div", { className: "skel art" }),
    el("div", { className: "body" }, bar("45%", 18), bar("70%"),
      el("div", { className: "units" },
        ...Array.from({ length: 7 }, () => el("div", { className: "skel unit-skel" })))));
  if (page === "" || page === "comp") {
    return [bar("30%", 28), bar("18%"),
      el("ol", { className: "comps" }, ...Array.from({ length: 6 }, row))];
  }
  return [bar("30%", 28),
    ...Array.from({ length: 3 }, () => el("div", { className: "card skeleton" }, bar("40%", 18), bar("90%"), bar("75%")))];
}

// Wraps a picture or name so that clicking it opens the item builds for it.
export const championLink = (id, node) =>
  el("a", { href: `#/builds/${id}`, className: "plain" }, node);
export const itemLink = (id, node) =>
  el("a", { href: `#/builds/item/${id}`, className: "plain" }, node);

export function unitFigure(game, id, { items = [], large = false, caption } = {}) {
  const size = large ? "large" : "";
  return el("div", { className: `unit ${size}` },
    tile(game?.champions, id, `${size} cost-${costOf(game, id)}`),
    items.length
      ? el("div", { className: "items" }, ...items.map((i) => tile(game?.items, i, "small")))
      : null,
    el("span", { className: "name", textContent: nameIn(game?.champions, id) }),
    caption ? el("span", { className: "score muted", textContent: caption }) : null);
}

export function difficultyMark(comp, game) {
  if (!game) return null;
  const { level, why } = difficulty(comp, game);
  return el("span", { className: `difficulty ${level.toLowerCase()}`,
    title: `${level} to put together: ${why}`, textContent: level });
}

export const chip = (table, id) =>
  el("span", { className: "chip", title: plainText(table?.[id]?.desc) || nameIn(table, id) },
    tile(table, id, "medium"), el("span", { textContent: nameIn(table, id) }));

export const note = (text) => el("p", { className: "card muted", textContent: text });

const badge = (letter) => el("b", { className: `badge tier-${letter}`, textContent: letter });

export const statBlock = (row) =>
  el("dl", { className: "stats" }, ...[
    ["Average", row.average.toFixed(2)], ["Top 4", percent(row.top4)],
    ["Win", percent(row.win)], ["Boards", row.boards],
  ].map(([label, value]) =>
    el("div", {}, el("dt", { textContent: label }), el("dd", { textContent: value }))));

export function compTitle(comp, game) {
  return `${nameIn(game?.traits, comp.trait)} · ${nameIn(game?.champions, comp.carry)}`;
}

// Negative change in average placement is an improvement.
export function trend(comp, before) {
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

// One active trait as the game draws it: a hexagon in the tier's color with the number of units.
// With a label it is the full badge; without one it is the small version for lists.
export function synergyBadge(game, t, { label = true } = {}) {
  const name = nameIn(game?.traits, t.id);
  // The game's own color once the collector has recorded it; until then, by level.
  const tone = t.color ?? (t.count === 1 ? "unique"
    : ["bronze", "silver", "gold", "prismatic"][Math.min(t.tier, 4) - 1]);
  return el("li", { className: `synergy ${tone}${label ? "" : " compact"}`, title: `${t.count} ${name}` },
    tile(game?.traits, t.id, "small"),
    el("b", { textContent: t.count }),
    label ? el("span", { textContent: name }) : null);
}

// Up to three units that are usually built: the carry first, then the most consistent.
export function builtUnits(comp) {
  if (comp.guide) return comp.units.filter((u) => u.held.length);
  const rate = (u) => u.topItems[0].boards / u.highBoards;
  return comp.units
    .filter((u) => u.topItems?.length && rate(u) >= 0.25)
    .sort((a, b) => (b.id === comp.carry) - (a.id === comp.carry) || rate(b) - rate(a))
    .slice(0, 3);
}

export const byCost = (game, units) => [...units].sort((a, b) => costOf(game, a.id) - costOf(game, b.id));

// Traits the comp's core units reach, biggest first.
export function traitChips(game, comp) {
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
  average: ["Average placement", (a, b) => adjustedAverage(a) - adjustedAverage(b)],
  top4: ["Top 4 rate", (a, b) => b.top4 - a.top4],
  win: ["Win rate", (a, b) => b.win - a.win],
  pick: ["Pick rate", (a, b) => b.boards - a.boards],
};
// Remembered while moving between pages.
const listState = { search: "", champs: [], sort: "average", difficulty: "", style: "", unlock: "",
  emblems: [], solidOnly: false, open: false, page: 0 };
// A comp counts as using an emblem you hold when at least this share of its boards ran it.
const USES_EMBLEM = 0.15;

function compRow({ comp, letter, label, needs = [], uses = [], stats, before, game, base }) {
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
        label ? el("span", { className: "variant", textContent: label }) : null,
        comp.boards < fewBoards(stats)
          ? el("span", { className: "variant", textContent: "· few games" }) : null,
        difficultyMark(comp, game),
        playstyle(comp, game)
          ? el("span", { className: "style-tag", textContent: playstyle(comp, game) }) : null,
        needs.length ? el("span", { className: "style-tag unlock-tag",
          title: needs.map((id) => `${nameIn(game?.champions, id)}: ${unlockOf(id, nameIn(game?.champions, id)) ?? "needs a quest"}`).join(String.fromCharCode(10)),
          textContent: "Needs 7-cost" }) : null,
        ...uses.map((e) => el("span", { className: "style-tag uses-tag",
          textContent: `${nameIn(game?.items, e.id)} in ${percent(e.share)} of games` })),
        wantedEmblem(comp) && !uses.some((e) => e.id === wantedEmblem(comp).id) ? el("span", { className: "style-tag",
          textContent: `Wants ${nameIn(game?.items, wantedEmblem(comp).id)}` }) : null,
        trend(comp, before)),
      comp.traits?.length
        ? el("ul", { className: "synergy-row" },
          ...comp.traits.map((t) => synergyBadge(game, t, { label: false }))) : null,
      el("div", { className: "units" }, ...byCost(game, comp.units).map((u) =>
        championLink(u.id, unitFigure(game, u.id, {
          items: built.has(u.id) ? itemsFor(u, stats, comp).items : [],
        }))))),
    el("dl", { className: "stats" }, ...numbers.map(([label, value, tone]) =>
      el("div", {}, el("dt", { textContent: label }),
        el("dd", { textContent: value, className: tone ?? "" })))));
}

const PAGE = 15;

const AUGMENT_STYLE = "Augment comp";

// `augmentRows` are comps to play only when offered an augment, as {comp, name, row()}. They have no
// results to sort by, so they follow the ranked comps and come before those with few games.
export function compList({ stats, before, game, base, augmentRows = [] }) {
  if (!stats.comps.length) return [note("Not enough games yet to group comps.")];
  const labels = compLabels(stats.comps, game);
  // Tiers come from average placement, whatever the list is sorted by. Comps with only a few
  // games get none and go last, so a lucky streak can't top the list.
  // Averages are adjusted for how few games a comp has. Comps that need a 7-cost champion are
  // tiered among themselves: reaching one usually means the game was already being won.
  const fewLimit = fewBoards(stats);
  const solid = stats.comps.filter((c) => c.boards >= fewLimit);
  const pools = [solid.filter((c) => !sevenCosts(c, game).length),
    solid.filter((c) => sevenCosts(c, game).length)]
    .map((pool) => pool.sort((a, b) => adjustedAverage(a) - adjustedAverage(b)));
  const graded = stats.comps.map((comp) => {
    const pool = pools.find((p) => p.includes(comp));
    const place = pool ? pool.indexOf(comp) : -1;
    return {
      comp,
      letter: place < 0 ? "–" : tierLetter(place, pool.length),
      label: labels.get(comp.id),
      needs: sevenCosts(comp, game),
      level: game ? difficulty(comp, game).level : "",
      style: playstyle(comp, game) ?? "",
      order: place < 0 ? 2 : 0,
    };
  });
  graded.push(...augmentRows.map(({ comp, name, row }) => ({
    comp, name, row, letter: "–", needs: [], level: "", style: AUGMENT_STYLE, order: 1,
  })));
  // Some champions have more than one id (a form or variant); they count as the same one.
  const sameChamp = (a, b) => a === b || nameIn(game?.champions, a) === nameIn(game?.champions, b);
  // Comps that are built around a chosen champion come first.
  const carried = (comp) => listState.champs.filter((id) => sameChamp(comp.carry, id)).length;
  const usedBy = (comp) => (comp.emblems ?? []).filter((e) => e.share >= USES_EMBLEM);
  const emblems = [...new Set(stats.comps.flatMap((c) => usedBy(c).map((e) => e.id)))]
    .sort((a, b) => nameIn(game?.items, a).localeCompare(nameIn(game?.items, b)));
  const list = el("ol", { className: "comps" });
  const count = el("p", { className: "muted small" });
  const pager = el("nav", { className: "pager", ariaLabel: "Pages of comps" });
  const draw = (keepPage = false) => {
    if (!keepPage) listState.page = 0;
    const term = plain(listState.search);
    const matches = ({ comp, name, label, level, style, needs }) =>
      (!listState.difficulty || level === listState.difficulty) &&
      (!listState.style || style === listState.style) &&
      (!listState.unlock || (listState.unlock === "needs") === Boolean(needs.length)) &&
      (!listState.solidOnly || name || comp.boards >= fewLimit) &&
      listState.champs.every((id) => comp.units.some((u) => sameChamp(u.id, id))) &&
      (!term || [
        name ?? compTitle(comp, game), label ?? "",
        ...comp.units.flatMap((u) => [nameIn(game?.champions, u.id),
          ...(game?.champions?.[u.id]?.traits ?? [])]),
      ].some((text) => plain(text).includes(term)));
    // Emblems picked for another patch or region may not be offered here; they don't filter.
    const held = listState.emblems.filter((id) => emblems.includes(id));
    const rows = graded.filter(matches)
      .map((row) => ({ ...row, uses: usedBy(row.comp).filter((e) => held.includes(e.id)) }))
      .filter((row) => !held.length || row.uses.length)
      .sort((a, b) => a.order - b.order || b.uses.length - a.uses.length || carried(b.comp) - carried(a.comp) ||
        (listState.sort === "pick" ? 0 : Boolean(a.needs.length) - Boolean(b.needs.length)) ||
        (a.name ? 0 : SORTS[listState.sort][1](a.comp, b.comp)));
    count.textContent = `${rows.length} of ${graded.length} comps · tiers allow for comps with few games`;
    drawChips();
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    listState.page = Math.min(listState.page, pages - 1);
    const shown = rows.slice(listState.page * PAGE, (listState.page + 1) * PAGE);
    drawPager(pages, rows.length);
    list.replaceChildren(...(rows.length
      ? shown.map((row) => (row.row ? row.row() : compRow({ ...row, stats, before, game, base })))
      : [el("li", { className: "card muted", textContent: held.length
          ? "No comp here uses those emblems with your other filters. Remove one to see more."
          : listState.champs.length > 1
          ? "No comp plays all of those champions together. Remove one to see more."
          : "No comps match those filters." })]));
  };
  const go = (page) => {
    listState.page = page;
    draw(true);
    document.getElementById("view").scrollIntoView({ block: "start" });
  };
  const drawPager = (pages, total) => {
    pager.hidden = pages < 2;
    if (pages < 2) return;
    const at = listState.page;
    // First, last and the pages around this one, with a gap marked by an ellipsis.
    const numbers = [...new Set([0, at - 1, at, at + 1, pages - 1])].filter((n) => n >= 0 && n < pages)
      .sort((a, b) => a - b);
    const buttons = [];
    numbers.forEach((n, i) => {
      if (i && n - numbers[i - 1] > 1) buttons.push(el("span", { className: "gap", textContent: "…" }));
      buttons.push(el("button", { type: "button", textContent: String(n + 1), ariaCurrent: n === at ? "page" : null,
        className: n === at ? "current" : "", onclick: () => go(n) }));
    });
    pager.replaceChildren(
      el("button", { type: "button", textContent: "‹ Prev", disabled: at === 0, onclick: () => go(at - 1) }),
      ...buttons,
      el("button", { type: "button", textContent: "Next ›", disabled: at === pages - 1, onclick: () => go(at + 1) }),
      el("small", { className: "muted", textContent: `${at * PAGE + 1}–${Math.min(total, (at + 1) * PAGE)} of ${total}` }));
  };
  // Champions that show up in these comps, to pick from while typing.
  const inComps = new Set(graded.flatMap(({ comp }) => comp.units.map((u) => u.id)));
  // Everything that is narrowing the list shows as a tag that takes itself off again.
  const chips = el("div", { className: "chips" });
  const toggle = el("button", { type: "button", className: "filter-toggle" });
  const tag = (text, remove, picture = null) => el("button", { type: "button",
    className: `champ-chip${picture ? "" : " plain-chip"}`, ariaLabel: `Remove ${text}`,
    onclick: () => { remove(); sync(); draw(); } }, picture, text, el("b", { textContent: "✕" }));
  const region = document.getElementById("region");
  const regions = [...region.options].map((o) => [o.value, o.text]);
  const setRegion = (value) => {
    region.value = value;
    region.onchange();  // loads that region's stats and draws the page again
  };
  const drawChips = () => {
    const picked = [
      listState.difficulty && tag(listState.difficulty, () => { listState.difficulty = ""; }),
      listState.unlock && tag(listState.unlock === "needs" ? "Needs 7-cost" : "No 7-cost",
        () => { listState.unlock = ""; }),
      listState.style && tag(listState.style, () => { listState.style = ""; }),
      listState.solidOnly && tag("Hiding few games", () => { listState.solidOnly = false; }),
      regions.length > 1 && region.value !== regions[0][0] &&
        tag(region.selectedOptions[0].text, () => setRegion(regions[0][0])),
      ...listState.emblems.map((id) => tag(nameIn(game?.items, id),
        () => { listState.emblems = listState.emblems.filter((e) => e !== id); },
        tile(game?.items, id, "holder"))),
    ].filter(Boolean);
    toggle.textContent = picked.length ? `Filters (${picked.length})` : "Filters";
    const champs = listState.champs.map((id) => tag(nameIn(game?.champions, id),
      () => { listState.champs = listState.champs.filter((c) => c !== id); },
      tile(game?.champions, id, "holder")));
    chips.replaceChildren(...champs, ...picked);
  };
  const suggest = el("div", { className: "suggest", hidden: true });
  const pick = (id) => {
    listState.champs.push(id);
    listState.search = search.value = "";
    suggest.hidden = true;
    draw();
  };
  const suggestions = () => {
    const term = plain(search.value);
    if (!term || !game?.champions) return [];
    const seen = new Set(listState.champs.map((id) => nameIn(game.champions, id)));
    return [...inComps]
      .map((id) => [id, plain(nameIn(game.champions, id))])
      .filter(([id, name]) => name.includes(term) && !seen.has(nameIn(game.champions, id)) &&
        (seen.add(nameIn(game.champions, id)), true))
      .sort((a, b) => b[1].startsWith(term) - a[1].startsWith(term) || a[1].localeCompare(b[1]))
      .slice(0, 6).map(([id]) => id);
  };
  const search = el("input", { type: "search", value: listState.search, autocomplete: "off",
    placeholder: "Find a champion or trait", ariaLabel: "Search comps" });
  search.oninput = () => {
    listState.search = search.value;
    const found = suggestions();
    suggest.hidden = !found.length;
    suggest.replaceChildren(...found.map((id) => el("button", { type: "button", className: "pick",
      onpointerdown: (event) => { event.preventDefault(); pick(id); } },
      tile(game?.champions, id, "holder"), nameIn(game?.champions, id))));
    draw();
  };
  search.onkeydown = (event) => {
    const [first] = suggestions();
    if (event.key === "Enter" && first) pick(first);
  };
  search.onblur = () => { suggest.hidden = true; };
  const controls = [];  // put the panel's controls back in step after a tag is removed
  const picker = (key, label, options) => {
    const select = el("select", { ariaLabel: label },
      ...options.map(([value, text]) => new Option(text, value)));
    if (!options.some(([value]) => value === listState[key])) listState[key] = options[0][0];
    select.value = listState[key];
    select.onchange = () => { listState[key] = select.value; draw(); };
    controls.push(() => { select.value = listState[key]; });
    return select;
  };
  const field = (name, control) => el("label", { className: "field" }, el("span", { textContent: name }), control);
  const sync = () => controls.forEach((update) => update());
  const regionSelect = el("select", { ariaLabel: "Region" },
    ...regions.map(([value, text]) => new Option(text, value)));
  regionSelect.value = region.value;
  regionSelect.onchange = () => setRegion(regionSelect.value);
  const solidOnly = el("input", { type: "checkbox", checked: listState.solidOnly });
  solidOnly.onchange = () => { listState.solidOnly = solidOnly.checked; draw(); };
  controls.push(() => { solidOnly.checked = listState.solidOnly; });

  // Tap an emblem you're holding; tap it again to drop it.
  const emblemButtons = emblems.map((id) => {
    const button = el("button", { type: "button", className: "emblem-pick" },
      tile(game?.items, id, "holder"), nameIn(game?.items, id).replace(/ Emblem$/, ""));
    const mark = () => button.setAttribute("aria-pressed", String(listState.emblems.includes(id)));
    button.onclick = () => {
      listState.emblems = listState.emblems.includes(id)
        ? listState.emblems.filter((e) => e !== id) : [...listState.emblems, id];
      mark();
      draw();
    };
    mark();
    controls.push(mark);
    return button;
  });
  const panel = el("div", { className: "card filter-panel", id: "filter-panel", hidden: !listState.open },
    el("div", { className: "fields" },
      field("Difficulty", picker("difficulty", "Difficulty",
        [["", "Any difficulty"], ...["Easy", "Medium", "Hard"].map((v) => [v, v])])),
      field("7-cost champions", picker("unlock", "7-cost champions",
        [["", "Any"], ["none", "No 7-cost"], ["needs", "Needs 7-cost"]])),
      field("Comp type", picker("style", "Comp type", [["", "Any comp type"],
        ...[...STYLES, AUGMENT_STYLE].filter((s) => graded.some((g) => g.style === s)).map((s) => [s, s])])),
      regions.length > 1 ? field("Region", regionSelect) : null),
    el("label", { className: "check" }, solidOnly, "Hide comps with few games"),
    emblems.length ? el("div", { className: "held" }, el("h3", { textContent: "Emblems I have" }),
      el("div", { className: "emblem-shelf" }, ...emblemButtons)) : null);
  toggle.setAttribute("aria-controls", "filter-panel");
  toggle.setAttribute("aria-expanded", String(listState.open));
  toggle.onclick = () => {
    listState.open = !listState.open;
    panel.hidden = !listState.open;
    toggle.setAttribute("aria-expanded", String(listState.open));
  };
  const bar = el("div", { className: "filters" },
    el("div", { className: "finder" }, search, suggest),
    toggle,
    picker("sort", "Sort comps", Object.entries(SORTS).map(([key, [label]]) => [key, label])));
  draw();
  return [
    el("div", { className: "list-head" }, el("h1", { textContent: "Best comps" }), bar),
    panel,
    chips,
    count,
    list,
    pager,
  ];
}

const TIER_TABS = [["units", "Units", "champions"], ["items", "Items", "items"], ["traits", "Traits", "traits"]];

// A trait with no emblem item gets one drawn to match the emblems you can't craft
// (js/emblem.js). Until it is ready, or if it can't be drawn, the trait's own symbol shows.
function emblemLike(game, id) {
  const box = tile(game.traits, id, "medium emblem-art made");
  const uncraftable = Object.keys(game.items ?? {})
    .filter((item) => itemKind(item) === "emblem" && !recipeOf(game, item).length && game.items[item].icon)
    .sort().map((item) => game.items[item].icon);
  const symbol = game.traits?.[id]?.icon;
  if (symbol && uncraftable.length) {
    drawEmblem(symbol, uncraftable).then((art) => {
      if (!art) return;
      box.classList.remove("made");
      box.querySelector("img")?.remove();
      box.append(el("img", { src: art, alt: nameIn(game.traits, id) }));
    });
  }
  return box;
}

export function tierPage({ stats, game, tab }) {
  const [key, , table] = TIER_TABS.find(([k]) => k === tab) ?? TIER_TABS[0];
  // Once game data is loaded, leave out rows it doesn't know (summons and the like).
  // Item parts are left out too: they aren't something to aim for.
  const rows = stats[key].filter((r) => (!game?.[table] || game[table][r.id]) &&
    (key !== "items" || isFinished(r.id)));
  const graded = rows.map((row, index) => ({ ...row, letter: tierLetter(index, rows.length) }));
  // A trait that comes as an emblem item is shown with that item's picture.
  const emblems = new Map(Object.entries(game?.items ?? {})
    .filter(([id]) => itemKind(id) === "emblem").map(([id, item]) => [plain(item.name), id]));
  const emblemOf = (id) => emblems.get(plain(`${nameIn(game?.traits, id)} Emblem`));
  return [
    el("h1", { textContent: "Tier lists" }),
    el("div", { className: "tabs" }, ...TIER_TABS.map(([k, label]) =>
      el("a", { href: `#/tiers/${k}`, textContent: label, className: k === key ? "active" : "" }))),
    ...["S", "A", "B", "C", "D"].map((letter) => {
      const members = graded.filter((r) => r.letter === letter);
      return members.length && el("div", { className: "tier-row" },
        el("b", { className: `tier-${letter}`, textContent: letter }),
        el("div", { className: "units" }, ...members.map((row) => {
          // Traits are pictured as their emblem items.
          const emblem = key === "traits" ? emblemOf(row.id) : null;
          const picture = [
            emblem ? tile(game.items, emblem, "medium emblem-art")
              : key === "traits" && game ? emblemLike(game, row.id)
                : tile(game?.[table], row.id, key === "units" ? `cost-${costOf(game, row.id)}` : ""),
            el("span", { className: "name", textContent: nameIn(game?.[table], row.id) })];
          const figure = el("div", { className: "unit" }, ...picture,
            el("span", { className: "score", textContent: row.average.toFixed(2) }));
          figure.title = `${nameIn(game?.[table], row.id)}: average ${row.average}, ` +
            `top 4 ${percent(row.top4)}, ${row.boards} boards`;
          if (key === "units") return championLink(row.id, figure);
          return key === "items" ? itemLink(row.id, figure) : figure;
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
  const members = (trait) => champions.filter(([, c]) => c.traits.includes(trait.name));
  // Traits shared by several champions first; one champion's own trait is a footnote.
  const traits = Object.entries(game.traits)
    .filter(([, t]) => members(t).length)
    .sort(([, a], [, b]) => (members(a).length < 2) - (members(b).length < 2)
      || a.name.localeCompare(b.name));
  const standard = (id) => ["TFT_Item_", `TFT${game.set}_`, "DA_"].some((p) => id.startsWith(p));
  const items = Object.entries(game.items)
    .map(([id, i]) => [id, { ...i, recipe: recipeOf(game, id) }])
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
          return championLink(id, figure);
        })))),
    traits.length ? el("h2", { textContent: "Synergy cheat sheet" })
      : note("Champion traits for this set aren't available yet."),
    el("div", { className: "grid" }, ...traits.map(([id, trait]) =>
      el("div", { className: "card" },
        chip(game.traits, id),
        el("p", { className: "score", textContent: trait.breakpoints.filter(Boolean).join(" / ") }),
        el("div", { className: "units" }, ...members(trait)
          .map(([champion]) => championLink(champion, unitFigure(game, champion)))),
        el("p", { className: "muted", textContent: plainText(trait.desc) })))),
    items.length ? el("h2", { textContent: "Item recipes" }) : "",
    el("div", { className: "grid" }, ...items.map(([id, item]) =>
      el("div", { className: "card" },
        chip(game.items, id),
        el("div", { className: "chip" }, ...item.recipe.map((part) => tile(game.items, part, "medium")))))),
    el("p", { className: "muted small legal", textContent:
      "Tempo isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or " +
      "anyone officially involved in producing or managing Riot Games properties. Riot Games and all " +
      "associated properties are trademarks or registered trademarks of Riot Games, Inc." }),
  ];
}
