"""Cache of fetched matches, so no match is requested twice.

Only what the stats need is kept in the match records: no player names or PUUIDs. (The separate
player pool below keeps opaque Riot IDs, in the private cache only.)
"""
import datetime
import gzip
import json
import re

RANKED_QUEUE = 1100
KEEP_PATCHES = 2
MAX_MATCHES = 500000
# The ranks we care about most: asked about first, kept longest and shown together on the site.
HIGH_TIERS = ("challenger", "grandmaster", "master", "diamond")
# When the cache is full, Platinum games go first, then Emerald; anything else is kept longest.
KEEP_PRIORITY = {"platinum": 0, "emerald": 1}
# Set 19 matches carry no readable version, so their patch comes from the date
# played. Add each new patch from Riot's TFT patch schedule:
# https://support.riotgames.com/en-us/tft/events/patch-schedule-teamfight-tactics
PATCH_DATES = {"19.1": "2026-12-01", "19.2": "2026-12-15"}
# Roughly when a patch day's maintenance is over in each region (UTC). Patches reach Korea first
# and North America last, so a game near a patch boundary is placed by the region it was played in.
RELEASE_HOUR_UTC = {"americas": 18, "europe": 10, "asia": 2, "sea": 2}
DEFAULT_RELEASE_HOUR = 18

# Match IDs start with the server they were played on, such as NA1_ or EUW1_.
SERVER_REGION = {
    "NA1": "americas", "BR1": "americas", "LA1": "americas", "LA2": "americas",
    "EUW1": "europe", "EUN1": "europe", "TR1": "europe", "RU": "europe", "ME1": "europe",
    "KR": "asia", "JP1": "asia",
    "OC1": "sea", "SG2": "sea", "TW2": "sea", "VN2": "sea", "PH2": "sea", "TH2": "sea",
}


def region_of(match_id):
    """americas, europe, asia or sea, from the start of a match ID; None if it isn't known."""
    return SERVER_REGION.get(str(match_id).split("_")[0].upper())


def patch_of(game_version):
    # "TFT Unreal Version ..." would give an engine number, not a patch.
    if "Unreal" in (game_version or ""):
        return None
    found = re.search(r"(\d+)\.(\d+)", game_version or "")
    return f"{found[1]}.{found[2]}" if found else None


def scheduled_patch(set_number, milliseconds, region=None):
    """The patch of this set that was live when the game was played."""
    patches = sorted((p for p in PATCH_DATES if patch_key(p)[0] == set_number), key=patch_key)
    if not patches or not milliseconds:
        return None
    live = patches[0]
    for patch in patches:
        day = datetime.datetime.fromisoformat(PATCH_DATES[patch])
        hour = RELEASE_HOUR_UTC.get(region, DEFAULT_RELEASE_HOUR)
        released = day.replace(hour=hour, tzinfo=datetime.timezone.utc)
        if milliseconds >= released.timestamp() * 1000:
            live = patch
    return live


def match_patch(info, region=None):
    return patch_of(info.get("game_version")) or scheduled_patch(
        info.get("tft_set_number"), info.get("game_datetime"), region)


def patch_key(patch):
    return tuple(int(part) for part in patch.split("."))


def queue_of(info):
    # Riot has used both spellings.
    return info.get("queue_id", info.get("queueId"))


def describe(info):
    """Why a game was or wasn't counted. Game settings only, nothing about players."""
    version = str(info.get("game_version", ""))[:60]
    return (f"queue_id={info.get('queue_id')} queueId={info.get('queueId')} "
            f"type={info.get('tft_game_type')} set={info.get('tft_set_number')} "
            f"patch={match_patch(info)} version={version!r}")


def compact(match, rank):
    """Reduce a Riot match to a record. Non-ranked games keep only their ID."""
    info = match["info"]
    record = {"id": match["metadata"]["match_id"], "time": info.get("game_datetime", 0)}
    patch = match_patch(info, region_of(record["id"]))
    if queue_of(info) != RANKED_QUEUE or not patch:
        return record
    record.update(
        patch=patch,
        set=info.get("tft_set_number"),
        rank=rank,
        boards=[
            {
                "placement": p["placement"],
                "level": p.get("level", 0),
                "gold": p.get("gold_left", 0),
                "units": [
                    {"id": u["character_id"], "stars": u.get("tier", 1), "items": u.get("itemNames", [])}
                    for u in p.get("units", [])
                ],
                "traits": [
                    {"id": t["name"], "tier": t["tier_current"], "count": t.get("num_units", 0),
                     "style": t.get("style"), "total": t.get("tier_total")}
                    for t in p.get("traits", [])
                    if t.get("tier_current", 0) > 0
                ],
            }
            for p in info["participants"]
        ],
    )
    return record


def field_names(info):
    """Names of the fields in a match, never their values."""
    participant = (info.get("participants") or [{}])[0]
    parts = {"participant": participant}
    for name in ("units", "traits"):
        parts[name[:-1]] = (participant.get(name) or [{}])[0]
    return "; ".join(f"{label} fields: {','.join(sorted(value))}" for label, value in parts.items())


def sharing():
    """Keep one copy of each champion and trait entry that many boards repeat.

    Hundreds of thousands of matches held one copy per board need more memory than the
    collector's machine has. Nothing changes an entry after it is read.
    """
    seen = {}

    def share(found):
        if "stars" in found:
            key = (found["id"], found["stars"], *found["items"])
        elif "tier" in found:
            key = tuple(found.values())
        else:
            return found
        return seen.setdefault(key, found)

    return share


def load(path):
    if not path.exists():
        return {}
    with gzip.open(path, "rt", encoding="utf-8") as file:
        share = sharing()
        return {record["id"]: record
                for record in (json.loads(line, object_hook=share) for line in file)}


# Players worth asking about again, found as opponents in games already collected. The IDs are
# Riot's own opaque ones, kept only in this private cache and never published.
MAX_PLAYERS = 30000


def load_players(path):
    """{puuid: {"t": rank, "r": region, "q": when last asked (seconds), "f": when found}}."""
    if not path.exists():
        return {}
    try:
        with gzip.open(path, "rt", encoding="utf-8") as file:
            return json.load(file)
    except (OSError, ValueError):
        return {}  # a damaged cache only costs us the shortcut


def save_players(path, players):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    with gzip.open(temporary, "wt", encoding="utf-8") as file:
        json.dump(players, file, separators=(",", ":"))
    temporary.replace(path)


def prune_players(players):
    """When there are too many, keep confirmed Diamond+ players, then the most recently found."""
    if len(players) <= MAX_PLAYERS:
        return players

    def worth(puuid):
        known = players[puuid]
        return bool(known.get("v")) and known.get("t") in HIGH_TIERS, known.get("f", 0)

    return {p: players[p] for p in sorted(players, key=worth, reverse=True)[:MAX_PLAYERS]}


def prune(records):
    """Keep the newest patches' ranked games, plus recent skipped IDs."""
    patches = sorted({r["patch"] for r in records.values() if "patch" in r}, key=patch_key)
    keep = set(patches[-KEEP_PATCHES:])
    ordered = sorted(records.values(), key=lambda r: r["time"], reverse=True)
    # A newer patch always beats an older one, then rank; the sort leaves newest first within each.
    ranked = sorted((r for r in ordered if r.get("patch") in keep),
                    key=lambda r: (patch_key(r["patch"]), KEEP_PRIORITY.get(r.get("rank"), 2)),
                    reverse=True)[:MAX_MATCHES]
    skipped = [r for r in ordered if "patch" not in r][:MAX_MATCHES]
    return {r["id"]: r for r in ranked + skipped}


def save(path, records):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    with gzip.open(temporary, "wt", encoding="utf-8") as file:
        for record in records.values():
            file.write(json.dumps(record, separators=(",", ":")) + "\n")
    temporary.replace(path)
