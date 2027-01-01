"""Where champions stand: TFT Academy's comp boards, and where MetaTFT's players put them.

TFT Academy's tier list page carries every comp as JSON inside a script tag, so one request is
enough. MetaTFT takes one request per comp. Run directly to check that TFT Academy's boards can
be read: it prints counts only and saves nothing.
"""
import datetime
import json
import re
import sys
import time
import urllib.request

URL = "https://tftacademy.com/tierlist/comps"
AGENT = "tempo-boards"
META = "https://api-hc.metatft.com/tft-comps-api/"
HEX_CHOICES = 6    # how many of a champion's favourite hexes are kept
REFRESH_AFTER = datetime.timedelta(hours=20)
HEXES = 28         # hex 0 is the left end of the front row, 27 the right end of the back row
MIN_BOARDS = 20    # fewer than this means the page was not read properly
FORMAT = 3         # raise when what is saved changes, so it is read again at once
RETIRED = 1000     # comps taken off their list keep a display number above this

SCRIPT = re.compile(
    r'<script type="application/json"[^>]*data-url="/api/tierlist/comps\?set=\d+"[^>]*>(.*?)</script>',
    re.S)


def fetch_page():
    request = urllib.request.Request(URL, headers={"User-Agent": AGENT})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read().decode("utf-8")


def parse(page):
    """The comps their tier list shows, each with the hex of every unit on its finished board.

    Units are champions or placeable objects. A unit without a hex is left out. `augments` are the
    ones they recommend for the comp; `main` is set when the comp is built around one augment."""
    found = SCRIPT.search(page)
    if not found:
        raise ValueError("the page no longer carries the comp data")
    boards = []
    for guide in json.loads(json.loads(found.group(1))["body"])["guides"]:
        if not guide.get("isPublic") or (guide.get("displayIndex") or 0) > RETIRED:
            continue
        units = [{"id": u["apiName"], "hex": u["boardIndex"], "items": u.get("items") or [],
                  "stars": u.get("stars") or 1}
                 for u in guide.get("finalComp") or []
                 if u.get("boardIndex") is not None]
        main = (guide.get("mainAugment") or {}).get("apiName")
        augments = [a["apiName"] for a in guide.get("augments") or [] if not a.get("disabled")]
        boards.append({"main": main, "augments": list(dict.fromkeys(filter(None, [main, *augments]))),
                       "slug": guide["compSlug"], "title": guide.get("title"),
                       "carry": (guide.get("mainChampion") or {}).get("apiName"),
                       "updated": guide.get("updated"), "units": units})
    return boards


def problems(boards):
    """Reasons not to trust a read. An empty list means it looks right."""
    found = []
    if len(boards) < MIN_BOARDS:
        found.append(f"found {len(boards)} boards, expected at least {MIN_BOARDS}")
    for board in boards:
        hexes = [u["hex"] for u in board["units"]]
        if not hexes:
            found.append(f"{board['slug']}: no units placed")
        elif len(set(hexes)) != len(hexes):
            found.append(f"{board['slug']}: two units on one hex")
        elif not all(isinstance(h, int) and 0 <= h < HEXES for h in hexes):
            found.append(f"{board['slug']}: a hex off the board")
    return found


def get_json(url):
    request = urllib.request.Request(url, headers={"User-Agent": AGENT})
    with urllib.request.urlopen(request, timeout=120) as response:
        return json.load(response)


def meta_comp(units_string, positioning):
    """One MetaTFT comp: its champions, and for each champion seen in it
    [placements on the favourite hex, favourite hex, next favourite, ...]."""
    spots = {}
    for unit, entry in (positioning.get("units") or {}).items():
        ranked = sorted(entry["positions"], key=lambda spot: -spot["count"])[:HEX_CHOICES]
        cells = [int(spot["cell"].split("_")[1]) - 1 for spot in ranked]
        if ranked:
            # Their cell 1 is the back left corner; our hex 0 is the front left one.
            spots[unit] = [ranked[0]["count"], *((3 - c // 7) * 7 + c % 7 for c in cells)]
    return {"units": [u.strip() for u in units_string.split(",")], "spots": spots}


def fetch_meta(get=get_json, pause=0.5):
    data = get(META + "comps_data?queue=1100")["results"]["data"]
    comps = []
    for key, detail in data["cluster_details"].items():
        found = get(f"{META}comp_details?comp={key}&cluster_id={data['cluster_id']}")
        positioning = found["results"].get("positioning")
        if positioning:
            comps.append(meta_comp(detail["units_string"], positioning))
        time.sleep(pause)
    return comps


def saved_board(board):
    """What the site needs of a comp. One built around an augment is shown as a comp of its own,
    as no match data could tell us about it, so it also keeps its items and stars."""
    units = board["units"]
    saved = {"carry": board["carry"], "units": {u["id"]: u["hex"] for u in units},
             "augments": board["augments"], "main": board["main"]}
    if board["main"]:
        saved.update(slug=board["slug"], held={u["id"]: u["items"] for u in units if u["items"]},
                     three=[u["id"] for u in units if u["stars"] >= 3])
    return saved


def read_academy():
    boards = parse(fetch_page())
    found = problems(boards)
    if found:
        raise ValueError("; ".join(found[:3]))
    return [saved_board(b) for b in boards]


def read_meta():
    comps = [c for c in fetch_meta() if c["spots"]]
    if len(comps) < MIN_BOARDS:
        raise ValueError(f"found {len(comps)} comps with positions, expected at least {MIN_BOARDS}")
    return comps


def refresh(path, now=None, readers=None):
    """Bring the saved boards up to date, at most about once a day. A source that cannot be read
    keeps what was saved. Returns the reasons for any that failed."""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        saved = {}
    tried = saved.get("tried")
    if tried and saved.get("format") == FORMAT and now - datetime.datetime.fromisoformat(tried) < REFRESH_AFTER:
        return []
    failed = []
    for name, read in (readers or {"academy": read_academy, "meta": read_meta}).items():
        try:
            saved[name] = read()
        except (OSError, ValueError, KeyError, TypeError) as error:
            failed.append(f"{name}: {error}")
    saved["format"] = FORMAT
    saved["tried"] = now.isoformat(timespec="seconds")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(saved, separators=(",", ":")), encoding="utf-8")
    return failed


def main():
    boards = parse(fetch_page())
    dates = sorted(b["updated"][:10] for b in boards if b["updated"])
    print(f"Boards read: {len(boards)}")
    print(f"Units placed: {sum(len(b['units']) for b in boards)}")
    if dates:
        print(f"Last changed: oldest {dates[0]}, newest {dates[-1]}")
    found = problems(boards)
    for line in found:
        print("PROBLEM:", line)
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
