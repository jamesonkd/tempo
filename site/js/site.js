// Routing between pages, and the patch and rank filters they share. The filters sit at the foot
// of the page; a notice at the top appears only while an older patch is showing.
import { augmentPage, augmentSection } from "./augcomps.js";
import { buildsPage } from "./builds.js";
import { clearCache, load, previousPatch, when } from "./data.js";
import { compList, guidePage, skeleton, tierPage } from "./views.js";
import { compPage, useBoards } from "./comp.js";
import { minePage } from "./mine.js";
import { playPage } from "./play.js";

const $ = (id) => document.getElementById(id);
const RANKS = { all: "All sampled", diamondplus: "Diamond+" };
const rankLabel = (r) => RANKS[r] ?? r[0].toUpperCase() + r.slice(1);
const REGIONS = { global: "All regions", americas: "Americas", europe: "Europe", asia: "Korea and Japan", sea: "Southeast Asia" };
const regionLabel = (r) => REGIONS[r] ?? r;
// Files from before regions existed have none: they hold the one region that was collected.
const regionOf = (slice) => slice.region ?? "global";

let active = false;
let renders = 0;

// Signed in on a wide screen, the account sits at the foot of the sidebar. Otherwise it stays
// in the top bar, so the sign-in button is never inside the hidden sidebar.
const wide = window.matchMedia("(min-width: 701px)");
const account = document.querySelector(".account");

function placeAccount() {
  document.querySelector(active && wide.matches ? "#nav" : "header").append(account);
}
wide.addEventListener("change", placeAccount);

function fill(select, values, label = (v) => v) {
  const previous = select.value;
  select.replaceChildren(...values.map((v) => new Option(label(v), v)));
  if (values.includes(previous)) select.value = previous;
}

// Numbers count up from zero when they appear. The real text is always put back at the end.
function countUp(root) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const node of root.querySelectorAll(".stats dd, .stat-tile b, .record b")) {
    const text = node.textContent.trim();
    const [, whole, decimals = "", suffix] = text.match(/^(\d+)(?:\.(\d+))?(%?)$/) ?? [];
    if (whole === undefined) continue;
    const target = Number(`${whole}.${decimals || 0}`);
    const places = decimals.length;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / 700);
      node.textContent = t === 1 ? text : `${(target * (1 - (1 - t) ** 3)).toFixed(places)}${suffix}`;
      if (t < 1) requestAnimationFrame(step);
    };
    node.textContent = `${(0).toFixed(places)}${suffix}`;
    requestAnimationFrame(step);
  }
}

async function render() {
  if (!active) return;
  const turn = ++renders;
  const stale = () => !active || turn !== renders;
  const [page = "", argument, extra] = location.hash.replace(/^#\/?/, "").split("/");
  const view = $("view");
  // The Play view has the screen to itself: no menu, filters or footer.
  document.body.classList.toggle("playing", page === "play");
  const meta = $("stats-meta");
  // If the files take a moment, show the shape of the page instead of leaving it blank.
  const waiting = setTimeout(() => {
    if (!stale() && page !== "play" && page !== "guide") view.replaceChildren(...skeleton(page));
  }, 150);
  try {
    const [index, status, game, boards] = await Promise.all(
      ["index.json", "status.json", "gamedata.json", "boards.json"].map(load));
    if (stale()) return;
    useBoards(boards);

    const warning = $("stats-warning");
    warning.hidden = status?.ok !== false;
    if (!warning.hidden) {
      warning.textContent = `The refresh on ${when(status.attempted)} failed. ` +
        (index ? "Showing the last good data." : "No stats have been published yet.");
    }
    for (const link of document.querySelectorAll("#nav a:not(.brand)")) {
      const target = link.getAttribute("href").slice(2);
      link.classList.toggle("active", target === (["comp", "play", "augment"].includes(page) ? "" : page));
    }

    // The set guide needs only game data, so it has nothing to filter.
    $("older").hidden = page === "guide" || page === "me" || !index;
    if (page === "guide") {
      $("old-patch").hidden = true;
      meta.textContent = index
        ? `Patch ${index.slices[0].patch} · Updated ${when(index.updated)}` : "";
      return view.replaceChildren(...guidePage({ game }));
    }
    if (!index) {
      $("old-patch").hidden = true;
      meta.textContent = "No stats yet. Run the Collect stats workflow.";
      return view.replaceChildren();
    }

    const patches = [...new Set(index.slices.map((s) => s.patch))];
    fill($("patch"), patches);
    const inPatch = index.slices.filter((s) => s.patch === $("patch").value);
    // The combined view first (it has the most games), then your own region, then the others.
    const regions = [...new Set(inPatch.map(regionOf))]
      .sort((a, b) => (b === "global") - (a === "global") || (b === index.home) - (a === index.home));
    fill($("region"), regions, regionLabel);
    // The comp list has its own region picker, under Filters.
    const onList = !["comp", "play", "augment", "me", "tiers", "builds"].includes(page);
    $("region").closest("label").hidden = onList || regions.length < 2;
    $("older").querySelector("summary").textContent = onList ? "Patch and rank" : "Patch, region and rank";
    const region = $("region").value;
    const inRegion = inPatch.filter((s) => regionOf(s) === region);
    // Diamond and up comes first, except while it has too few games to trust (a new patch).
    const main = inRegion.some((s) => s.rank === "diamondplus" && !s.early) ? "diamondplus" : "all";
    const ranks = inRegion.map((s) => s.rank).sort((a, b) => (b === main) - (a === main));
    fill($("rank"), ranks, rankLabel);
    const rank = $("rank").value;
    const older = previousPatch(patches, $("patch").value);
    const oldSlice = index.slices.find((s) => s.patch === older && s.rank === rank && regionOf(s) === region);
    const [stats, before] = await Promise.all([
      load(inRegion.find((s) => s.rank === rank).file),
      oldSlice ? load(oldSlice.file) : null,
    ]);
    if (stale()) return;

    meta.textContent =
      `Patch ${stats.patch} · ${stats.matches} matches` +
      (regions.length > 1 ? ` · ${regionLabel(region)}` : "") +
      (rank === "all" ? "" : ` from ${rankLabel(rank)}`) +
      ` · Updated ${when(stats.updated)}` + (stats.early ? " · Early data" : "");
    const notice = $("old-patch");
    notice.hidden = stats.patch === patches[0];
    notice.querySelector("span").textContent = `You're looking at older patch ${stats.patch}.`;
    const context = { stats, before, game, set: index.set };
    // Our own games come from Firestore, so this page has to wait for them.
    const mine = page === "me" ? await minePage(context) : null;
    if (stale()) return;
    view.replaceChildren(...(
      page === "comp" ? compPage({ ...context, id: argument })
        : page === "play" ? playPage({ ...context, id: argument })
        : page === "me" ? mine
        : page === "tiers" ? tierPage({ ...context, tab: argument })
        : page === "builds" ? buildsPage({ ...context, id: argument, extra, origin })
        : page === "augment" ? augmentPage({ ...context, id: argument })
        // The guides are for the newest patch only.
        : compList({ ...context, base: "#/comp/",
          after: stats.patch === patches[0] ? augmentSection(context) : null })));
    countUp(view);
  } catch (error) {
    console.error(error);
    if (!stale()) {
      meta.textContent = "Couldn't load stats. Try reloading.";
      view.replaceChildren();
    }
  } finally {
    clearTimeout(waiting);
  }
}

// Going back to a page returns you to where you were on it.
history.scrollRestoration = "manual";
// The comp or Play view a builds page was opened from, so there is a way straight back to it.
let origin = null;
const trail = [];  // {page, scroll} for the pages behind this one
const pageOf = (url) => new URL(url).hash || "#/";

window.addEventListener("hashchange", async (event) => {
  const here = pageOf(event.newURL);
  const left = pageOf(event.oldURL);
  if (/^#\/(comp|play)\//.test(left)) origin = left;
  else if (!(left.startsWith("#/builds") && here.startsWith("#/builds"))) origin = null;
  const back = trail.at(-1)?.page === here ? trail.pop() : null;
  // Pages slide in from the side you are heading towards.
  document.body.dataset.nav = back ? "back" : "forward";
  if (!back) trail.push({ page: pageOf(event.oldURL), scroll: window.scrollY });
  window.scrollTo(0, 0);
  await render();
  if (back) window.scrollTo(0, back.scroll);
});
$("patch").onchange = render;
$("rank").onchange = render;
$("region").onchange = render;
$("old-patch").querySelector("button").onclick = () => {
  $("patch").selectedIndex = 0;  // newest first
  render();
};

export async function startSite() {
  active = true;
  clearCache();
  $("site").hidden = false;
  $("nav").hidden = false;
  placeAccount();
  await render();
}

export function hideSite() {
  active = false;
  document.body.classList.remove("playing");
  $("site").hidden = true;
  $("nav").hidden = true;
  placeAccount();
}
