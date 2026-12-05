// Best comps, read from the files the collector publishes under data/.
const $ = (id) => document.getElementById(id);

async function load(name) {
  const response = await fetch(`data/${name}`, { cache: "no-store" });
  return response.ok ? response.json() : null;
}

const percent = (value) => `${Math.round(value * 100)}%`;
const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
// Falls back to the raw ID, minus its set prefix, while game data is missing.
const nameIn = (table, id) => table?.[id]?.name ?? String(id ?? "").replace(/^.*?_/, "");

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function fill(select, values, label = (v) => v) {
  const previous = select.value;
  select.replaceChildren(...values.map((v) => new Option(label(v), v)));
  if (values.includes(previous)) select.value = previous;
}

function compRow(comp, game) {
  const champion = (id) => nameIn(game?.champions, id);
  const row = element("li", "", "card");
  const title = `${nameIn(game?.traits, comp.trait)} · ${champion(comp.carry)}`;
  row.append(
    element("h2", title),
    element("p", `Average ${comp.average} · Top 4 ${percent(comp.top4)} · ${comp.boards} boards`),
    element("p", comp.units.map((u) => champion(u.id)).join(", "), "muted")
  );
  return row;
}

export async function showStats() {
  const meta = $("stats-meta");
  const warning = $("stats-warning");
  try {
    const [index, status, game] = await Promise.all(
      ["index.json", "status.json", "gamedata.json"].map(load)
    );
    warning.hidden = status?.ok !== false;
    if (!warning.hidden) {
      warning.textContent = `The refresh on ${when(status.attempted)} failed. ` +
        (index ? "Showing the last good data." : "No stats have been published yet.");
    }
    if (!index) {
      meta.textContent = "No stats yet. Run the Collect stats workflow.";
      return;
    }

    const patches = [...new Set(index.slices.map((s) => s.patch))];
    fill($("patch"), patches);

    const render = async () => {
      const inPatch = index.slices.filter((s) => s.patch === $("patch").value);
      fill($("rank"), inPatch.map((s) => s.rank),
        (r) => (r === "all" ? "All sampled" : r[0].toUpperCase() + r.slice(1)));
      const slice = inPatch.find((s) => s.rank === $("rank").value);
      const stats = await load(slice.file);
      meta.textContent =
        `Patch ${stats.patch} · Updated ${when(stats.updated)} · ${stats.matches} matches` +
        (stats.early ? " · Early data" : "");
      // Game data is for the current set only, so it may not match an old one.
      $("comps").replaceChildren(...stats.comps.map((c) => compRow(c, game)));
      if (!stats.comps.length) {
        $("comps").replaceChildren(element("li", "Not enough games yet to group comps.", "card muted"));
      }
    };
    $("patch").onchange = render;
    $("rank").onchange = render;
    await render();
  } catch {
    meta.textContent = "Couldn't load stats. Try reloading.";
  }
}
