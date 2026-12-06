// "My games": our own results, kept privately in Firestore by the collector. It shows how games
// went and how rank moved; it never reads anything from the game and says nothing about what to do
// in one.
import { compTitle, el, note, unitFigure } from "./views.js";
import { compLabels, costOf, matchingComp, nameIn, percent } from "./data.js";
import { listLpHistory, listMyGames, listPlayers, setSharing } from "./guides.js";

const QUEUES = { 1100: "Ranked", 1090: "Normal", 1130: "Hyper Roll", 1160: "Double Up" };
const queueName = (queue) => QUEUES[queue] ?? "Other";
// Remembered while moving around.
const FIRST = 10;  // games shown at first, then five more each time
const MORE = 5;
const state = { player: "", queue: "", shown: FIRST };

// Double Up is played in pairs: places 1-2 are first, 3-4 second, and so on.
const doubleUp = (g) => g.queue === 1160;
const place = (g) => (doubleUp(g) ? Math.ceil(g.placement / 2) : g.placement);
const size = (g) => (doubleUp(g) ? 4 : 8);
const isTop = (g) => place(g) <= size(g) / 2;
function letterOf(g) {
  const p = place(g);
  const share = (p - 1) / (size(g) - 1);
  return p === 1 ? "S" : share <= 0.33 ? "A" : share <= 0.5 ? "B" : share <= 0.75 ? "C" : "D";
}

const average = (list) => list.reduce((sum, v) => sum + v, 0) / (list.length || 1);
const name = (riotId) => riotId.split("#")[0];
const ordinal = (n) => `${n}${["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? "th"}`;

const day = (time) => new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric" });
function ago(time) {
  const minutes = (Date.now() - time) / 60000;
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))}m ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h ago`;
  return day(time);
}

// ---------- rank ----------

const TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER",
  "GRANDMASTER", "CHALLENGER"];
const DIVISIONS = ["IV", "III", "II", "I"];
const APEX = 7;  // Master and up have no divisions, only LP

const title = (text) => text[0] + text.slice(1).toLowerCase();

// One number for a standing, so rank can be drawn as a line.
function ladder(entry) {
  const tier = TIERS.indexOf(String(entry.tier).toUpperCase());
  if (tier < 0) return null;
  if (tier >= APEX) return APEX * 400 + (entry.lp ?? 0);
  return tier * 400 + Math.max(0, DIVISIONS.indexOf(entry.division)) * 100 + (entry.lp ?? 0);
}

function rankLabel(entry) {
  const tier = TIERS.indexOf(String(entry.tier).toUpperCase());
  return `${title(entry.tier)}${tier >= 0 && tier < APEX ? ` ${entry.division}` : ""} · ${entry.lp} LP`;
}

// What a tick on the rank axis is called.
function tickName(value) {
  if (value >= APEX * 400) return `Master ${value - APEX * 400} LP`;
  const tier = Math.floor(value / 400);
  return `${title(TIERS[tier])} ${DIVISIONS[(value % 400) / 100]}`;
}

// ---------- drawing ----------

const NS = "http://www.w3.org/2000/svg";
function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children.filter(Boolean));
  return node;
}

// Charts are drawn at about the width they are shown, so their text stays readable on a phone.
let W = 640;
const MARGIN = { left: 92, right: 18, top: 14, bottom: 26 };
function sizeCharts() {
  // Two charts sit side by side when there is room (see ".grid.two"), less the card's padding.
  const room = document.getElementById("view")?.clientWidth || document.documentElement.clientWidth - 32;
  const column = room >= 620 ? (room - 12) / 2 : room;
  W = Math.round(Math.max(280, Math.min(640, column - 32)));
  MARGIN.left = W < 420 ? 80 : 92;
}

// A vertical line that follows the pointer to the nearest point, with a readout beside it.
// Everything it shows is also in the table view below the chart.
function follow(wrap, chart, xs, bottom, describe) {
  const tip = el("div", { className: "chart-tip", hidden: true });
  const hair = svg("line", { class: "hair", y1: MARGIN.top, y2: bottom, visibility: "hidden" });
  chart.append(hair);
  wrap.append(tip);
  const show = (i) => {
    hair.setAttribute("x1", xs[i]);
    hair.setAttribute("x2", xs[i]);
    hair.setAttribute("visibility", "visible");
    const { head, rows } = describe(i);
    tip.replaceChildren(el("strong", { textContent: head }),
      ...rows.map((text) => el("span", { textContent: text })));
    tip.hidden = false;
    const at = xs[i] / W;
    tip.style.left = `${at * 100}%`;
    tip.style.transform = at > 0.6 ? "translateX(calc(-100% - 12px))" : "translateX(12px)";
  };
  const hide = () => { hair.setAttribute("visibility", "hidden"); tip.hidden = true; };
  const nearest = (clientX) => {
    const box = chart.getBoundingClientRect();
    const x = ((clientX - box.left) / box.width) * W;
    return xs.reduce((best, value, i) => (Math.abs(value - x) < Math.abs(xs[best] - x) ? i : best), 0);
  };
  let current = xs.length - 1;
  chart.addEventListener("pointermove", (event) => show(current = nearest(event.clientX)));
  chart.addEventListener("pointerdown", (event) => show(current = nearest(event.clientX)));
  chart.addEventListener("pointerleave", hide);
  chart.addEventListener("blur", hide);
  chart.setAttribute("tabindex", "0");
  chart.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") current = Math.max(0, current - 1);
    else if (event.key === "ArrowRight") current = Math.min(xs.length - 1, current + 1);
    else return;
    event.preventDefault();
    show(current);
  });
}

const linePath = (points) => points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");

const grid = (y, label) => [
  svg("line", { class: "grid", x1: MARGIN.left, x2: W - MARGIN.right, y1: y, y2: y }),
  svg("text", { class: "tick", x: MARGIN.left - 8, y: y + 4, "text-anchor": "end" }, label),
];

function table(headings, rows) {
  return el("details", { className: "chart-table" },
    el("summary", { textContent: "Show as a table" }),
    el("table", {},
      el("thead", {}, el("tr", {}, ...headings.map((h) => el("th", { textContent: h })))),
      el("tbody", {}, ...rows.map((row) =>
        el("tr", {}, ...row.map((cell) => el("td", { textContent: cell })))))));
}

// Rank over time, from the standings the collector recorded.
function rankChart(entries) {
  const points = entries.map((e) => ({ at: e.at, value: ladder(e), entry: e })).filter((p) => p.value !== null);
  if (points.length < 2) {
    return el("section", { className: "card chart-card" }, el("h3", { textContent: "Rank over time" }),
      el("p", { className: "muted", textContent: points.length
        ? `You're ${rankLabel(points[0].entry)}. The graph appears once your rank has changed.`
        : "Your rank graph starts once you have a ranked standing: the collector records it at " +
          "each run, and only when it changes." }));
  }
  const height = 190;
  const bottom = height - MARGIN.bottom;
  const low = Math.min(...points.map((p) => p.value));
  const high = Math.max(...points.map((p) => p.value));
  const step = high - low >= 700 ? 400 : 100;
  const min = Math.floor((low - step * 0.25) / step) * step;
  const max = Math.ceil((high + step * 0.25) / step) * step;
  const t0 = points[0].at;
  const span = Math.max(points.at(-1).at - t0, 1);
  const x = (time) => MARGIN.left + ((time - t0) / span) * (W - MARGIN.left - MARGIN.right);
  const y = (value) => bottom - ((value - min) / (max - min)) * (bottom - MARGIN.top);
  const xs = points.map((p) => x(p.at));
  const line = points.map((p, i) => [xs[i], y(p.value)]);

  const chart = svg("svg", { viewBox: `0 0 ${W} ${height}`, class: "chart", role: "img",
    "aria-label": `Rank over time, from ${rankLabel(points[0].entry)} to ${rankLabel(points.at(-1).entry)}` });
  for (let v = min; v <= max; v += step) chart.append(...grid(y(v), tickName(v)));
  chart.append(
    svg("text", { class: "tick", x: MARGIN.left, y: height - 6 }, day(t0)),
    svg("text", { class: "tick", x: W - MARGIN.right, y: height - 6, "text-anchor": "end" }, day(points.at(-1).at)),
    svg("path", { class: "area", d: `${linePath(line)} L${xs.at(-1)} ${bottom} L${xs[0]} ${bottom} Z` }),
    svg("path", { class: "line", pathLength: 1, d: linePath(line) }),
    svg("circle", { class: "dot", cx: xs.at(-1), cy: y(points.at(-1).value), r: 4.5 }));
  const wrap = el("div", { className: "chart-wrap" }, chart);
  follow(wrap, chart, xs, bottom, (i) => ({ head: rankLabel(points[i].entry),
    rows: [new Date(points[i].at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })] }));
  return el("section", { className: "card chart-card" }, el("h3", { textContent: "Rank over time" }), wrap,
    table(["When", "Rank"], points.map((p) => [new Date(p.at).toLocaleString(), rankLabel(p.entry)])));
}

// Every recent game as a dot, with the average of the last ten as a line.
function placementChart(games) {
  const recent = games.slice(-50);
  if (recent.length < 3) return null;
  const top = Math.max(...recent.map(size));
  const height = 190;
  const bottom = height - MARGIN.bottom;
  const x = (i) => MARGIN.left + (i / Math.max(recent.length - 1, 1)) * (W - MARGIN.left - MARGIN.right);
  const y = (p) => MARGIN.top + ((p - 1) / (top - 1)) * (bottom - MARGIN.top);
  const rolling = recent.map((_, i) => average(recent.slice(Math.max(0, i - 9), i + 1).map(place)));
  const xs = recent.map((_, i) => x(i));

  const chart = svg("svg", { viewBox: `0 0 ${W} ${height}`, class: "chart", role: "img",
    "aria-label": `Placement in each of your last ${recent.length} games, with the ten-game average` });
  for (let p = 1; p <= top; p += 1) chart.append(...grid(y(p), ordinal(p)));
  chart.append(
    svg("text", { class: "tick", x: MARGIN.left, y: height - 6 }, day(recent[0].time)),
    svg("text", { class: "tick", x: W - MARGIN.right, y: height - 6, "text-anchor": "end" }, day(recent.at(-1).time)),
    svg("path", { class: "line", pathLength: 1, d: linePath(rolling.map((v, i) => [xs[i], y(v)])) }),
    ...recent.map((g, i) => svg("circle", { class: "dot small", cx: xs[i], cy: y(place(g)), r: 4 })));
  const wrap = el("div", { className: "chart-wrap" }, chart);
  follow(wrap, chart, xs, bottom, (i) => ({ head: `${ordinal(place(recent[i]))} place`,
    rows: [`${queueName(recent[i].queue)} · ${ago(recent[i].time)}`, `Ten-game average ${rolling[i].toFixed(2)}`] }));
  return el("section", { className: "card chart-card" },
    el("h3", { textContent: "Placement over time" }),
    el("p", { className: "legend" },
      el("span", {}, el("i", { className: "key dot-key" }), "Each game"),
      el("span", {}, el("i", { className: "key line-key" }), "Average of the last 10")),
    wrap,
    table(["Game", "When", "Place", "10-game average"],
      recent.map((g, i) => [i + 1, new Date(g.time).toLocaleDateString(), ordinal(place(g)), rolling[i].toFixed(2)])));
}

// How many games ended in each place.
function spread(games) {
  if (!games.length) return null;
  const top = Math.max(...games.map(size));
  const counts = Array.from({ length: top }, (_, i) => games.filter((g) => place(g) === i + 1).length);
  const height = 150;
  const base = height - 24;
  const peak = Math.max(...counts, 1);
  const band = (W - MARGIN.left - MARGIN.right) / top;
  const chart = svg("svg", { viewBox: `0 0 ${W} ${height}`, class: "chart", role: "img",
    "aria-label": `How many of your ${games.length} games ended in each place` });
  chart.append(svg("line", { class: "grid", x1: MARGIN.left, x2: W - MARGIN.right, y1: base, y2: base }));
  const wrap = el("div", { className: "chart-wrap" }, chart);
  const tip = el("div", { className: "chart-tip", hidden: true });
  wrap.append(tip);
  counts.forEach((count, i) => {
    const middle = MARGIN.left + band * (i + 0.5);
    const tall = (count / peak) * (base - 30);
    if (count) {
      // Rounded at the top only, square on the baseline.
      const left = middle - 12;
      const right = middle + 12;
      const topY = base - tall;
      const r = Math.min(4, tall);
      chart.append(svg("path", { class: `bar p${i + 1}`,
        d: `M${left} ${base} V${topY + r} Q${left} ${topY} ${left + r} ${topY} H${right - r} Q${right} ${topY} ${right} ${topY + r} V${base} Z` }),
      svg("text", { class: "value", x: middle, y: topY - 6, "text-anchor": "middle" }, count));
    }
    chart.append(svg("text", { class: "tick", x: middle, y: height - 6, "text-anchor": "middle" }, ordinal(i + 1)));
    const hit = svg("rect", { class: "hit", x: middle - band / 2, y: 0, width: band, height: base + 24 });
    const say = () => {
      tip.replaceChildren(el("strong", { textContent: `${ordinal(i + 1)} place` }),
        el("span", { textContent: `${count} game${count === 1 ? "" : "s"} · ${percent(count / games.length)}` }));
      tip.hidden = false;
      tip.style.left = `${(middle / W) * 100}%`;
      tip.style.transform = middle / W > 0.6 ? "translateX(calc(-100% - 12px))" : "translateX(12px)";
    };
    hit.addEventListener("pointermove", say);
    hit.addEventListener("pointerdown", say);
    hit.addEventListener("pointerleave", () => { tip.hidden = true; });
    chart.append(hit);
  });
  return el("section", { className: "card chart-card" }, el("h3", { textContent: "Where you finish" }), wrap);
}

// ---------- numbers ----------

function tile3(label, value, detail, tone = "") {
  return el("div", { className: `stat-tile k-${label.toLowerCase().replace(/\W+/g, "-")}` },
    el("span", { className: "label", textContent: label }),
    el("b", { className: tone, textContent: value }),
    detail ? el("small", { textContent: detail }) : null);
}

function summary(games, latestRank) {
  const places = games.map(place);
  const wins = games.filter((g) => place(g) === 1).length;
  const avg = average(places);
  const last = games.slice(-10);
  const before = games.slice(-20, -10);
  let detail = "";
  let tone = "";
  if (last.length >= 5 && before.length >= 5) {
    const change = average(last.map(place)) - average(before.map(place));
    detail = `${change > 0 ? "+" : ""}${change.toFixed(2)} over the last 10`;
    tone = change < -0.05 ? "better" : change > 0.05 ? "worse" : "";
  }
  return el("div", { className: "mine-stats" },
    latestRank ? tile3("Rank", rankLabel(latestRank).split(" · ")[0], `${latestRank.lp} LP`) : null,
    tile3("Games", String(games.length), wins === 1 ? "1 win" : `${wins} wins`),
    tile3("Average place", avg.toFixed(2), detail, tone),
    tile3("Top 4", percent(games.filter(isTop).length / games.length)),
    tile3("Wins", percent(games.filter((g) => place(g) === 1).length / games.length)));
}

// The longest run of games for which keep() holds, and the run that is still going.
function runs(games, keep) {
  let best = 0;
  let now = 0;
  for (const g of games) {
    now = keep(g) ? now + 1 : 0;
    best = Math.max(best, now);
  }
  return { best, now };
}

function records(games) {
  const top = runs(games, isTop);
  const wins = runs(games, (g) => place(g) === 1);
  const low = runs(games, (g) => !isTop(g));
  const length = games.filter((g) => g.duration).map((g) => g.duration);
  const week = 7 * 24 * 3600 * 1000;
  const since = Date.now() - week;
  const thisWeek = games.filter((g) => g.time >= since).length;
  const lastWeek = games.filter((g) => g.time < since && g.time >= since - week).length;
  const rows = [
    ["Top 4 streak", top.now, `best ${top.best}`, "good"],
    ["Bottom 4 streak", low.now, `best ${low.best}`, "bad"],
    ["Best win streak", wins.best, wins.now ? `${wins.now} now` : "", "gold"],
    ["Games this week", thisWeek, `${lastWeek} the week before`, "blue"],
    ["Average level", average(games.map((g) => g.level)).toFixed(1), "", ""],
    length.length ? ["Average game", `${Math.round(average(length) / 60)}`, "minutes", ""]
      : ["Worst finish", ordinal(Math.max(...games.map(place))), "", ""],
  ];
  return el("section", { className: "card" }, el("h3", { textContent: "Streaks and records" }),
    el("div", { className: "records" }, ...rows.map(([label, value, detail, tone]) =>
      el("div", { className: `record ${tone}` },
        el("b", { textContent: value }),
        el("span", { textContent: label }),
        detail ? el("small", { textContent: detail }) : null))));
}

// ---------- comps and champions ----------

function compsTable(games, stats, game) {
  const groups = new Map();
  for (const g of games) {
    const matched = matchingComp({ units: g.units }, stats?.comps);
    const key = matched?.id ?? "other";
    if (!groups.has(key)) groups.set(key, { comp: matched, games: [] });
    groups.get(key).games.push(g);
  }
  const rows = [...groups.values()].sort((a, b) => b.games.length - a.games.length).slice(0, 10);
  if (!rows.length) return null;
  const labels = compLabels(stats?.comps ?? [], game);
  return el("section", { className: "card" }, el("h3", { textContent: "Comps you play" }),
    el("table", { className: "mine-table" },
      el("thead", {}, el("tr", {}, ...["Comp", "Games", "Average", "Top 4", "Others"].map((h) =>
        el("th", { textContent: h })))),
      el("tbody", {}, ...rows.map(({ comp, games: played }) => {
        const avg = average(played.map(place));
        const label = comp
          ? el("a", { href: `#/comp/${comp.id}`, textContent: compTitle(comp, game) },
            labels.get(comp.id) ? el("small", { className: "muted", textContent: ` ${labels.get(comp.id)}` }) : null)
          : el("span", { className: "muted", textContent: "Other boards" });
        const field = comp && played.every((g) => !doubleUp(g)) ? comp.average : null;
        return el("tr", {}, el("td", {}, label), el("td", { textContent: played.length }),
          el("td", { textContent: avg.toFixed(2),
            className: field === null ? "" : avg < field ? "better" : "worse" }),
          el("td", { textContent: percent(played.filter(isTop).length / played.length) }),
          el("td", { className: "muted", textContent: field === null ? "–" : field.toFixed(2) }));
      }))),
    el("p", { className: "muted small", textContent:
      "Others is what high-rank players average with the same comp. Green means you are doing better than that." }));
}

function champions(games, game) {
  const seen = new Map();
  for (const g of games) {
    for (const u of g.units) {
      if (!seen.has(u.id)) seen.set(u.id, []);
      seen.get(u.id).push(g);
    }
  }
  const top = [...seen].sort((a, b) => b[1].length - a[1].length).slice(0, 10);
  if (!top.length) return null;
  return el("section", { className: "card" }, el("h3", { textContent: "Champions you play most" }),
    el("div", { className: "units" }, ...top.map(([id, played]) =>
      unitFigure(game, id, { caption: `${played.length} · ${average(played.map(place)).toFixed(1)}` }))),
    el("p", { className: "muted small", textContent: "Games played, then your average place with them." }));
}

// ---------- history ----------

// A name for a board that matched no comp: its biggest trait and the champion with most items.
function boardName(g, game) {
  const trait = [...g.traits].sort((a, b) => b.tier - a.tier || b.count - a.count)[0];
  const carry = [...g.units].sort((a, b) => b.items.length - a.items.length ||
    costOf(game, b.id) - costOf(game, a.id))[0];
  return [trait && nameIn(game?.traits, trait.id), carry && nameIn(game?.champions, carry.id)]
    .filter(Boolean).join(" · ") || "Board";
}

function gameRow(g, stats, game) {
  const comp = matchingComp({ units: g.units }, stats?.comps);
  const heading = comp ? el("a", { href: `#/comp/${comp.id}`, textContent: compTitle(comp, game) })
    : el("span", { textContent: boardName(g, game) });
  return el("li", { className: "card game" },
    el("b", { className: `badge tier-${letterOf(g)}`, textContent: place(g),
      title: `${ordinal(place(g))} place` }),
    el("div", { className: "game-body" },
      el("div", { className: "game-head" }, el("h4", {}, heading),
        el("small", { className: "muted", title: new Date(g.time).toLocaleString(),
          textContent: `${queueName(g.queue)} · ${ago(g.time)} · level ${g.level}` })),
      el("div", { className: "units" }, ...[...g.units]
        .sort((a, b) => costOf(game, b.id) - costOf(game, a.id) || b.items.length - a.items.length)
        .map((u) => unitFigure(game, u.id, { items: u.items.filter((i) => !i.includes("Component")) })))));
}

// ---------- the page ----------

export async function minePage({ stats, game, set }) {
  let games;
  let lpHistory;
  let roster;
  try {
    roster = await listPlayers();
    const ids = [roster.me, ...roster.others].filter(Boolean);
    [games, lpHistory] = await Promise.all([listMyGames(ids), listLpHistory(ids)]);
  } catch (error) {
    console.error(error);
    return [el("h1", { textContent: "My games" }), note("Couldn't load your games. Try reloading.")];
  }
  // Only the current set: older ones use champions and items we have no pictures or names for.
  const older = set ? games.filter((g) => g.set && g.set !== set).length : 0;
  if (older) games = games.filter((g) => !g.set || g.set === set);
  const players = [...new Set([...games, ...lpHistory].map((r) => r.riotId))].sort();
  if (!players.length) {
    return [el("h1", { textContent: "My games" }),
      note(older ? `No Set ${set} games saved yet (${older} from older sets are hidden). They appear after the next Collect stats run.`
        : "Nothing to show yet. Your allowlist document needs a riotId field holding your Riot ID, " +
          "and the Collect stats run needs that Riot ID and the Firebase key (see the README).")];
  }
  // You first, then whoever has the most games.
  const played = (p) => games.filter((g) => g.riotId === p).length;
  if (!players.includes(state.player)) {
    state.player = players.includes(roster.me) ? roster.me
      : [...players].sort((a, b) => played(b) - played(a))[0];
  }
  const body = el("div", { className: "mine-body" });

  const draw = () => {
    sizeCharts();
    const mine = games.filter((g) => g.riotId === state.player);
    const counts = new Map();
    for (const g of mine) counts.set(g.queue, (counts.get(g.queue) ?? 0) + 1);
    const queues = [...counts].sort((a, b) => b[1] - a[1]).map(([q]) => q);
    if (!queues.includes(Number(state.queue))) state.queue = queues.includes(1100) ? 1100 : queues[0];
    const played = mine.filter((g) => g.queue === Number(state.queue)).sort((a, b) => a.time - b.time);
    const standings = lpHistory.filter((e) => e.riotId === state.player);
    const sections = [];
    if (played.length) {
      sections.push(summary(played, standings.at(-1)),
        el("div", { className: "grid two" }, rankChart(standings), placementChart(played)),
        el("div", { className: "grid two" }, spread(played), records(played)),
        compsTable(played, stats, game), champions(played, game));
      const recent = [...played].reverse();
      sections.push(el("h2", { textContent: "Match history" }),
        el("ol", { className: "games" }, ...recent.slice(0, state.shown).map((g) => gameRow(g, stats, game))),
        recent.length > state.shown ? el("button", { type: "button", className: "quiet",
          textContent: `Show ${Math.min(MORE, recent.length - state.shown)} more`,
          onclick: () => { state.shown += MORE; draw(); } }) : null,
        older ? el("p", { className: "muted small", textContent:
          `${older} game${older === 1 ? "" : "s"} from older sets ${older === 1 ? "is" : "are"} hidden.` }) : null);
    } else {
      sections.push(rankChart(standings), note("No games saved for this account yet."));
    }
    body.replaceChildren(...sections.filter(Boolean));
  };

  const pick = (label, options, key) => {
    const select = el("select", { ariaLabel: label },
      ...options.map(([value, text]) => new Option(text, value)));
    select.value = state[key];
    select.onchange = () => { state[key] = select.value; state.shown = FIRST; draw(); };
    return select;
  };
  const queueOptions = () => {
    const present = [...new Set(games.filter((g) => g.riotId === state.player).map((g) => g.queue))];
    return present.map((q) => [q, queueName(q)]);
  };
  const queuePicker = pick("Game mode", queueOptions(), "queue");
  const playerPicker = players.length > 1
    ? pick("Player", players.map((p) => [p, name(p)]), "player") : null;
  if (playerPicker) {
    playerPicker.addEventListener("change", () => {
      queuePicker.replaceChildren(...queueOptions().map(([value, text]) => new Option(text, value)));
      queuePicker.value = state.queue;
    });
  }
  draw();
  queuePicker.value = state.queue;
  const sharing = roster.me ? el("label", { className: "share-toggle" },
    el("input", { type: "checkbox", checked: roster.shared,
      onchange: (event) => {
        const box = event.target;
        setSharing(box.checked).catch(() => { box.checked = !box.checked; });
      } }),
    " Let other members see my games") : null;
  return [
    el("div", { className: "list-head" }, el("h1", { textContent: "My games" }),
      el("div", { className: "filters" }, playerPicker, queuePicker)),
    sharing,
    body,
  ];
}
