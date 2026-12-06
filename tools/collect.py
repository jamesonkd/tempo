"""Scheduled collector: record LP, fetch high-rank matches, publish comp stats.

Environment: RIOT_API_KEY, RIOT_REGION, and optionally RIOT_REGIONS (a comma list such as
americas,europe,asia to sample several regions), RIOT_PLATFORM, RIOT_ID, FRIEND_RIOT_ID,
FIREBASE_SERVICE_ACCOUNT. Logs never include names or IDs.
"""
import argparse
import collections
import datetime
import json
import os
import random
import sys
import time
from pathlib import Path

import aggregate
import gamedata
import lp
import mygames
import store
import traits
from fetch_test_match import RiotError
from riot import Riot

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "data" / "matches.jsonl.gz"
OUTPUT = ROOT / "data" / "public"
APEX_TIERS = ("challenger", "grandmaster", "master")
LOWER_TIERS = ("diamond", "emerald", "platinum")  # used while the apex ladders are thin
TIERS = APEX_TIERS + LOWER_TIERS
MIN_PLAYERS = 50
LOOKBACK_SECONDS = 3 * 24 * 3600


def log(message):
    print(message, flush=True)


def stop_run(error):
    """Errors that will not fix themselves by trying the next request."""
    return error.status in (401, 403, 429)


def find_players(riot):
    """(puuid, tier) from the highest ranks that have enough players."""
    players = [(puuid, tier) for tier in APEX_TIERS for puuid in riot.ladder(tier)]
    for tier in LOWER_TIERS:
        if len(players) >= MIN_PLAYERS:
            break
        log(f"Only {len(players)} players so far; also sampling {tier}.")
        for division in ("I", "II", "III", "IV"):
            players += [(puuid, tier) for puuid in riot.entries(tier, division)]
    return players


def rejection_report(rejected):
    """The most common kinds of game that were not counted."""
    kinds = collections.Counter()
    examples = {}
    for text in rejected:
        # Group without the build number, which differs between servers.
        key = text.split(" version=")[0]
        kinds[key] += 1
        examples.setdefault(key, text)
    return "; ".join(f"{count} x [{examples[key]}]" for key, count in kinds.most_common(4))


def crawl(riot, records, deadline, clock=time.monotonic, now=time.time, shuffle=random.shuffle,
          rejected=None):
    """Add unseen matches to records until the time budget runs out."""
    players = find_players(riot)
    if not players:
        notes = "; ".join(getattr(riot, "ladder_notes", []))
        raise RiotError(f"the ladders returned no players ({notes})")
    shuffle(players)
    added = failures = 0
    for puuid, tier in players:
        if clock() >= deadline:
            break
        try:
            ids = riot.match_ids(puuid, now() - LOOKBACK_SECONDS)
            for match_id in ids:
                if clock() >= deadline:
                    break
                if match_id not in records:
                    match = riot.match(match_id)
                    try:
                        records[match_id] = store.compact(match, tier)
                    except KeyError as error:
                        raise RiotError(f"unexpected match format, no {error}. "
                                        f"{store.field_names(match['info'])}") from None
                    if rejected is not None and "boards" not in records[match_id]:
                        rejected.append(store.describe(match["info"]))
                    added += 1
            failures = 0
        except RiotError as error:
            failures += 1
            if stop_run(error) or failures >= 10:
                raise
    return added


GLOBAL = "global"


def regions_of(env):
    """The regions to sample, the home region first. RIOT_REGIONS lists them; RIOT_REGION is home."""
    home = env.get("RIOT_REGION", "").strip().lower()
    listed = [r.strip().lower() for r in env.get("RIOT_REGIONS", "").split(",") if r.strip()]
    regions = list(dict.fromkeys([home, *listed] if home else listed))
    return [r for r in regions if r]


def build_slices(records, home=None):
    """Stats per patch, region and rank for the newest set: {(patch, region, rank): summary}.

    The region comes from the match ID. "global" holds every region together; with only one
    region collected there is just "global".
    """
    ranked = [r for r in records.values() if r.get("boards")]
    if not ranked:
        raise RiotError("no ranked matches collected yet")
    set_number = max(r["set"] or 0 for r in ranked)
    ranked = [r for r in ranked if r["set"] == set_number]
    slices = {}
    for patch in sorted({r["patch"] for r in ranked}, key=store.patch_key, reverse=True):
        in_patch = [r for r in ranked if r["patch"] == patch]
        # Worked out once from every rank and region: more boards give a surer answer.
        champion_traits = {**traits.champion_traits([b for r in in_patch for b in r["boards"]]),
                           **traits.known_traits(set_number)}
        where = {r["id"]: store.region_of(r["id"]) or home for r in in_patch}
        present = sorted({w for w in where.values() if w}, key=lambda w: (w != home, w))
        groups = [(GLOBAL, in_patch)]
        if len(present) > 1:
            groups += [(w, [r for r in in_patch if where[r["id"]] == w]) for w in present]
        for region, members in groups:
            for rank in ("all", *TIERS):
                chosen = [r for r in members if rank in ("all", r["rank"])]
                if chosen:
                    slices[patch, region, rank] = {**aggregate.summarize(chosen),
                                                   "championTraits": champion_traits}
    return set_number, slices


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, separators=(",", ":")), encoding="utf-8")
    temporary.replace(path)


def publish(output, set_number, slices, updated, home=None):
    listing = []
    for (patch, region, rank), summary in slices.items():
        name = f"stats-{patch}-{region}-{rank}.json"
        write_json(output / name, {"patch": patch, "region": region, "rank": rank,
                                   "updated": updated, **summary})
        listing.append({"patch": patch, "region": region, "rank": rank, "file": name,
                        "matches": summary["matches"], "early": summary["early"]})
    write_json(output / "index.json", {"set": set_number, "updated": updated, "home": home,
                                       "slices": listing})
    current = {"index.json", "status.json", "gamedata.json", *(s["file"] for s in listing)}
    for old in output.glob("stats-*.json"):
        if old.name not in current:
            old.unlink()


def our_riot_ids(env, joined=()):
    """RIOT_ID, FRIEND_RIOT_ID and the Riot IDs people entered when they joined, without repeats."""
    ids = [env[k].strip() for k in ("RIOT_ID", "FRIEND_RIOT_ID") if env.get(k, "").strip()]
    seen, unique = set(), []
    for riot_id in [*ids, *joined]:
        if riot_id.lower() not in seen:
            seen.add(riot_id.lower())
            unique.append(riot_id)
    return unique


def joined_riot_ids(env):
    secret = env.get("FIREBASE_SERVICE_ACCOUNT", "").strip()
    if not secret:
        return []
    try:
        return mygames.allowlist_riot_ids(secret)
    except Exception as error:  # the accounts from the secrets still work
        log(f"::warning::Reading joined accounts failed: {type(error).__name__}")
        return []


def record_games(riot, env, riot_ids):
    secret = env.get("FIREBASE_SERVICE_ACCOUNT", "").strip()
    if not riot_ids or not secret:
        return
    try:
        exists, create = mygames.firestore_store(secret)
        added = mygames.record(riot, riot_ids, exists, create)
        log(f"Saved {added} new game(s) for {len(riot_ids)} account(s).")
    except Exception as error:  # our games must not stop the public stats
        detail = str(error) if isinstance(error, RiotError) else type(error).__name__
        log(f"::warning::Saving our games failed: {detail}")


def record_lp(riot, env, riot_ids):
    secret = env.get("FIREBASE_SERVICE_ACCOUNT", "").strip()
    if not riot_ids or not secret:
        log("LP not recorded: RIOT_ID or FIREBASE_SERVICE_ACCOUNT is not set.")
        return
    try:
        ranked = lp.record(riot, riot_ids, lp.firestore_writer(secret))
        log(f"LP recorded for {ranked} of {len(riot_ids)} account(s).")
    except Exception as error:  # LP must not stop the public stats
        # Only the type: messages from these libraries can contain private values.
        detail = str(error) if isinstance(error, RiotError) else type(error).__name__
        log(f"::warning::LP recording failed: {detail}")


def make_clients(env):
    """One Riot client per region to sample, the home region first."""
    key = env.get("RIOT_API_KEY", "").strip()
    if not key:
        raise RiotError("RIOT_API_KEY is not set")
    regions = regions_of(env)
    home = env.get("RIOT_REGION", "").strip().lower()
    # A platform override (RIOT_PLATFORM) belongs to the home region only.
    return [Riot(key, region, env.get("RIOT_PLATFORM", "").strip() if region == home else None)
            for region in (regions or [home])]


def crawl_regions(clients, records, minutes, rejected):
    """Share the time between the regions. A region that fails doesn't stop the others."""
    added = 0
    for number, client in enumerate(clients):
        deadline = time.monotonic() + minutes * 60 / len(clients)
        try:
            added += crawl(client, records, deadline, rejected=rejected)
        except RiotError as error:
            if stop_run(error) or len(clients) == 1:
                raise
            log(f"::warning::Collecting from {client.region} failed: {error}")
    return added


def run(env, minutes, riot=None, cache=CACHE, output=OUTPUT, build_gamedata=gamedata.build):
    now = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    records = store.load(cache)
    error_text = None
    try:
        clients = [riot] if riot is not None else make_clients(env)
        home_client = clients[0]
        home = getattr(home_client, "region", None)
        riot_ids = our_riot_ids(env, joined_riot_ids(env))
        record_lp(home_client, env, riot_ids)
        record_games(home_client, env, riot_ids)
        rejected = []
        try:
            added = crawl_regions(clients, records, minutes, rejected)
            log(f"Fetched {added} new matches, {added - len(rejected)} of them ranked"
                f" ({len(clients)} region{'s' if len(clients) != 1 else ''}).")
        finally:
            if rejected:
                log(f"Not counted: {rejection_report(rejected)}")
            records = store.prune(records)
            store.save(cache, records)  # keep what was fetched, even on failure
        if rejected and not any(r.get("boards") for r in records.values()):
            raise RiotError(f"no ranked matches; not counted: {rejection_report(rejected)}")
        set_number, slices = build_slices(records, home)
        publish(output, set_number, slices, now, home)
        log(f"Published {len(slices)} stat slices for set {set_number}.")
        try:
            write_json(output / "gamedata.json", build_gamedata(set_number))
        except (OSError, ValueError, KeyError) as error:
            # Game data files can lag a new set; stats are still good without them.
            log(f"::warning::Game data not updated: {error}")
    except RiotError as error:
        error_text = str(error)
        log(f"Collection failed: {error_text}")
    # Stats files are untouched on failure, so the site keeps the last good data.
    write_json(output / "status.json", {"ok": error_text is None, "attempted": now, "error": error_text})
    return 0 if error_text is None else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--minutes", type=float, default=40, help="time budget for fetching")
    return run(os.environ, parser.parse_args().minutes)


if __name__ == "__main__":
    sys.exit(main())
