"""Names, costs, traits, item recipes and augments for the current set.

Community Dragon has the most detail. Right after a new set launches it can lag,
so Riot's Data Dragon fills in names and pictures until it catches up.
"""
import json
import re
import urllib.request
from urllib.parse import quote

SOURCE = "https://raw.communitydragon.org/latest/cdragon/tft/en_us.json"
ASSETS = "https://raw.communitydragon.org/latest/game/"
DRAGON = "https://ddragon.leagueoflegends.com"
DRAGON_KINDS = ("champion", "trait", "item", "augments")


def fetch_json(url):
    request = urllib.request.Request(url, headers={"User-Agent": "tempo-collector"})
    with urllib.request.urlopen(request, timeout=120) as response:
        return json.load(response)


def download():
    return fetch_json(SOURCE)


def download_dragon():
    """(version, {kind: entries by id}) from the newest Data Dragon release."""
    version = fetch_json(f"{DRAGON}/api/versions.json")[0]
    return version, {
        kind: fetch_json(f"{DRAGON}/cdn/{version}/data/en_US/tft-{kind}.json")["data"]
        for kind in DRAGON_KINDS
    }


def icon_url(path):
    if not path:
        return None
    return ASSETS + path.lower().replace(".tex", ".png").replace(".dds", ".png")


def trim(raw, set_number):
    """Cut the all-sets file down to what the site needs for one set."""
    sets = [s for s in raw.get("setData", []) if s.get("number") == set_number]
    if not sets:
        raise ValueError(f"game data has no set {set_number} yet")
    # Several modes share a set number; the standard one is TFTSet<N>.
    current = next((s for s in sets if s.get("mutator") == f"TFTSet{set_number}"), sets[0])
    return {
        "set": set_number,
        "champions": {
            c["apiName"]: {
                "name": c.get("name"),
                "cost": c.get("cost"),
                "traits": c.get("traits", []),
                "icon": icon_url(c.get("tileIcon") or c.get("squareIcon") or c.get("icon")),
            }
            for c in current.get("champions", [])
        },
        "traits": {
            t["apiName"]: {
                "name": t.get("name"),
                "desc": t.get("desc"),
                "breakpoints": [e.get("minUnits") for e in t.get("effects", [])],
                "icon": icon_url(t.get("icon")),
            }
            for t in current.get("traits", [])
        },
        "items": {
            i["apiName"]: {
                "name": i.get("name"),
                "desc": i.get("desc"),
                "recipe": i.get("composition", []),
                "icon": icon_url(i.get("icon")),
            }
            for i in raw.get("items", [])
            if i.get("apiName") and i.get("name") and "Augment" not in i["apiName"]
        },
    }


def from_dragon(version, files, set_number, raw):
    """Same shape as trim. Item recipes still come from Community Dragon."""
    if not any(str(set_number) in key for key in files["champion"]):
        raise ValueError(f"game data has no set {set_number} yet")

    def picture(kind, entry, field="full"):
        image = entry.get("image", {})
        name = image.get(field) or image.get("full")
        return f"{DRAGON}/cdn/{version}/img/tft-{kind}/{name}" if name else None

    known = {i["apiName"]: i for i in raw.get("items", []) if i.get("apiName")}

    def item(key):
        entry, extra = files["item"].get(key, {}), known.get(key, {})
        return {
            "name": entry.get("name") or extra.get("name"),
            "desc": extra.get("desc"),
            "recipe": extra.get("composition", []),
            "icon": picture("item", entry) or icon_url(extra.get("icon")),
        }

    items = {key: item(key) for key in files["item"]}
    for part in [part for value in items.values() for part in value["recipe"]]:
        if part not in items:
            items[part] = item(part)
    return {
        "set": set_number,
        "champions": {
            key: {
                "name": c.get("name"),
                "cost": c.get("cost"),
                "traits": [],  # Data Dragon doesn't list them
                "icon": picture("champion", c, "icon"),
                "splash": picture("champion", c),
            }
            for key, c in files["champion"].items()
        },
        "traits": {
            key: {"name": t.get("name"), "desc": None, "breakpoints": [],
                  "icon": picture("trait", t)}
            for key, t in files["trait"].items()
        },
        "items": items,
    }


def augments(version, files, set_number):
    """This set's augments and the general ones, for suggestions. Never with stats."""
    def usable(key):
        other_set = re.match(r"DA_(\d+)_", key)
        return not other_set or int(other_set[1]) == set_number

    return {
        key: {
            "name": a.get("name"),
            "desc": a.get("description"),
            "icon": f"{DRAGON}/cdn/{version}/img/tft-augment/{quote(a['image']['full'])}"
                    if a.get("image", {}).get("full") else None,
        }
        for key, a in files.get("augments", {}).items()
        if usable(key)
    }


def build(set_number, community=download, dragon=download_dragon):
    raw, data = {}, None
    try:
        raw = community()
        data = trim(raw, set_number)
    except (OSError, ValueError, KeyError):
        pass
    try:
        version, files = dragon()
    except (OSError, ValueError, KeyError):
        if data is None:
            raise
        return {**data, "augments": {}}
    if data is None:
        data = from_dragon(version, files, set_number, raw)
    return {**data, "augments": augments(version, files, set_number)}
