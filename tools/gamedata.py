"""Names, costs, traits and item recipes for the current set, from Community Dragon."""
import json
import urllib.request

SOURCE = "https://raw.communitydragon.org/latest/cdragon/tft/en_us.json"
ASSETS = "https://raw.communitydragon.org/latest/game/"


def download():
    request = urllib.request.Request(SOURCE, headers={"User-Agent": "tempo-collector"})
    with urllib.request.urlopen(request, timeout=120) as response:
        return json.load(response)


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
