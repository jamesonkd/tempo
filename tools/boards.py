"""Read TFT Academy's comp boards from their tier list page.

The page carries every comp as JSON inside a script tag, so one request is enough. Run directly
to check that the boards can be read: it prints counts only and saves nothing.
"""
import json
import re
import sys
import urllib.request

URL = "https://tftacademy.com/tierlist/comps"
AGENT = "tempo-boards"
HEXES = 28         # hex 0 is the left end of the front row, 27 the right end of the back row
MIN_BOARDS = 20    # fewer than this means the page was not read properly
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

    Units are champions or placeable objects. A unit without a hex is left out."""
    found = SCRIPT.search(page)
    if not found:
        raise ValueError("the page no longer carries the comp data")
    boards = []
    for guide in json.loads(json.loads(found.group(1))["body"])["guides"]:
        if not guide.get("isPublic") or (guide.get("displayIndex") or 0) > RETIRED:
            continue
        units = [{"id": u["apiName"], "hex": u["boardIndex"], "items": u.get("items") or []}
                 for u in guide.get("finalComp") or []
                 if u.get("boardIndex") is not None]
        boards.append({"slug": guide["compSlug"], "title": guide.get("title"),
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
