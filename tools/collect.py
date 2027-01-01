"""Scheduled collector: record LP, fetch high-rank matches, publish comp stats.

Environment: RIOT_API_KEY, RIOT_REGION, and optionally RIOT_REGIONS (a comma list such as
americas,europe,asia to sample several regions), RIOT_PLATFORM, RIOT_ID, FRIEND_RIOT_ID,
FIREBASE_SERVICE_ACCOUNT. Logs never include names or IDs.
"""
import argparse
import collections
import concurrent.futures
import datetime
import json
import os
import random
import sys
import threading
import time
from pathlib import Path

import aggregate
import boards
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
PLAYERS = ROOT / "data" / "players.json.gz"
RECHECK_SECONDS = 3 * 3600   # a player asked about more recently than this has few new games
OVERLAP_SECONDS = 3600       # ask from a little before the last check, in case of late-arriving games
RANK_RECHECK_SECONDS = 7 * 24 * 3600  # how long a player's looked-up rank is trusted
UNREADABLE_LIMIT = 3         # rejected player IDs in a row before the old ones are forgotten


def log(message):
    print(message, flush=True)


def stop_run(error):
    """Errors that will not fix themselves by trying the next request."""
    return error.status in (401, 403, 429)


def find_players(riot):
    """(puuid, tier) from Diamond and up, plus lower ranks if those have too few players."""
    players = [(puuid, tier) for tier in APEX_TIERS for puuid in riot.ladder(tier)]
    for tier in LOWER_TIERS:
        if tier not in store.HIGH_TIERS and len(players) >= MIN_PLAYERS:
            break
        log(f"{len(players)} players so far; also sampling {tier}.")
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


def players_to_ask(riot, players, shuffle, stamp):
    """Who to ask about, best first: Diamond and up before everyone else, and within each, players
    never asked, then the longest ago.

    `players` is the remembered pool: the ladders are added to it each run, and so are the
    opponents seen in every game fetched. Someone asked within the last few hours is skipped, as
    they have played little since.
    """
    region = getattr(riot, "region", None)
    ladder = find_players(riot)
    for puuid, tier in ladder:
        known = players.setdefault(puuid, {"q": 0, "f": stamp})
        known.update(t=tier, r=region, v=stamp)  # the ladder knows the rank best
    if not any(v.get("r") == region for v in players.values()):
        notes = "; ".join(getattr(riot, "ladder_notes", []))
        raise RiotError(f"the ladders returned no players ({notes})")
    pool = [p for p, v in players.items()
            if v.get("r") == region and stamp - v.get("q", 0) >= RECHECK_SECONDS]
    shuffle(pool)
    # Stable sort: never asked (0) first within each group.
    pool.sort(key=lambda p: (players[p].get("t") not in store.HIGH_TIERS, players[p].get("q", 0)))
    return pool


def verified_tier(riot, known, puuid, stamp):
    """A remembered player's real rank, looked up once a week.

    Opponents are first filed under the rank of the game they turned up in, which is only a
    guess. Anyone who is unranked or below the ranks we sample (platinum and up) is set aside.
    """
    if stamp - known.get("v", 0) < RANK_RECHECK_SECONDS:
        return known.get("t")
    try:
        entry = riot.ranked_entry(puuid)
    except RiotError as error:
        if error.status != 404:
            raise
        entry = None
    tier = (entry or {}).get("tier", "").lower()
    known.update(t=tier if tier in TIERS else "low", v=stamp)
    return known["t"]


def forget_old_players(players, region, stamp):
    """Drop a region's players not seen during this crawl. Returns how many.

    Riot's player IDs only work with keys from the account that fetched them, so after moving to
    another account's key the remembered ones are rejected. The ladders just read, and games
    fetched with this key, give working ones.
    """
    old = [p for p, v in players.items()
           if v.get("r") == region and stamp not in (v.get("v"), v.get("q"), v.get("f"))]
    for puuid in old:
        del players[puuid]
    return len(old)


def region_report(region, players, due, tried, ranked, out_of_time, requests):
    """One line on how a region's crawl went. Counts only: the logs are public."""
    high = sum(1 for v in players.values() if v.get("t") in store.HIGH_TIERS)
    used = ", ".join(f"{count} {kind}" for kind, count in sorted(requests.items())) or "none"
    return (f"{region}: {ranked} new ranked matches. {len(players)} players known, {high} of them Diamond+; "
            f"{due} due, {tried} tried, {'ran out of time' if out_of_time else 'ran out of players'}. "
            f"Requests: {used}.")


def crawl(riot, records, deadline, clock=time.monotonic, now=time.time, shuffle=random.shuffle,
          rejected=None, players=None):
    """Add unseen matches to records until the time budget runs out.

    With a `players` pool, each player is asked only for games since they were last asked, and
    the opponents in every game fetched join the pool: the sample grows by itself instead of
    asking the same ladder players again.
    """
    stamp = now()
    if players is None:
        ladder = find_players(riot)
        shuffle(ladder)
        order = [(puuid, tier, None) for puuid, tier in ladder]
    else:
        order = [(p, players[p].get("t"), players[p]) for p in players_to_ask(riot, players, shuffle, stamp)]
    if not order and players is None:
        notes = "; ".join(getattr(riot, "ladder_notes", []))
        raise RiotError(f"the ladders returned no players ({notes})")
    region = getattr(riot, "region", None)
    due, tried, ranked, out_of_time = len(order), 0, 0, False
    added = failures = unreadable = 0
    for puuid, tier, known in order:
        if clock() >= deadline:
            out_of_time = True
            break
        tried += 1
        if known is not None and puuid not in players:
            continue  # forgotten since the list was made
        try:
            if known is not None:
                guess, tier = tier, verified_tier(riot, known, puuid, stamp)
                if tier not in TIERS:
                    failures = 0
                    continue
                if guess in store.HIGH_TIERS and tier not in store.HIGH_TIERS:
                    order.append((puuid, tier, known))  # not as high as thought: ask after the rest
                    failures = 0
                    continue
            since = stamp - LOOKBACK_SECONDS
            if known and known.get("q"):
                since = max(since, known["q"] - OVERLAP_SECONDS)
            finished = True
            for match_id in riot.match_ids(puuid, since):
                if clock() >= deadline:
                    finished, out_of_time = False, True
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
                    ranked += "boards" in records[match_id]
                    if players is not None:
                        for other in match.get("metadata", {}).get("participants", []):
                            players.setdefault(other, {"t": tier, "r": region, "q": 0, "f": stamp})
            if known is not None and finished:
                known["q"] = stamp
            failures = unreadable = 0
        except RiotError as error:
            failures += 1
            unreadable = unreadable + 1 if error.status == 400 and known is not None else 0
            if unreadable == UNREADABLE_LIMIT:
                dropped = forget_old_players(players, region, stamp)
                log(f"Riot rejected remembered player IDs in {region}; forgot {dropped} old ones.")
                failures = unreadable = 0
            if stop_run(error) or failures >= 10:
                raise
    if players is not None:
        log(region_report(region, players, due, tried, ranked, out_of_time, getattr(riot, "requests", {})))
    return added


GLOBAL = "global"
HIGH_SLICE = "diamondplus"  # every rank in store.HIGH_TIERS together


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
        trait_levels = traits.levels([b for r in in_patch for b in r["boards"]])
        written = traits.known_traits(set_number)
        champion_traits = traits.champion_traits([b for r in in_patch for b in r["boards"]], written)
        changed = sorted(c for c, listed in written.items()
                         if sorted(listed) != champion_traits.get(c, []))
        if changed:
            log(f"::warning::Patch {patch} games disagree with the trait list for: {', '.join(changed)}")
        where = {r["id"]: store.region_of(r["id"]) or home for r in in_patch}
        present = sorted({w for w in where.values() if w}, key=lambda w: (w != home, w))
        groups = [(GLOBAL, in_patch)]
        if len(present) > 1:
            groups += [(w, [r for r in in_patch if where[r["id"]] == w]) for w in present]
        for region, members in groups:
            for rank in ("all", HIGH_SLICE, *TIERS):
                wanted = store.HIGH_TIERS if rank == HIGH_SLICE else (rank,)
                chosen = [r for r in members if rank == "all" or r["rank"] in wanted]
                if chosen:
                    # With only Diamond+ games held, "all" is the same list: work it out once.
                    same = rank == HIGH_SLICE and len(chosen) == len(members)
                    slices[patch, region, rank] = slices[patch, region, "all"] if same else {
                        **aggregate.summarize(chosen),
                        "championTraits": champion_traits,
                        "traitLevels": trait_levels}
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


def account_name(env, riot_ids, riot_id):
    """Which account this is, for logs that must not show the Riot ID."""
    for key in ("RIOT_ID", "FRIEND_RIOT_ID"):
        if env.get(key, "").strip().lower() == riot_id.lower():
            return f"the {key} secret"
    return f"account {riot_ids.index(riot_id) + 1} (entered when joining the site)"


def each_account(env, riot_ids, task, action):
    """Run action(riot_id) for every account, so one bad ID doesn't stop the others."""
    results = []
    for riot_id in riot_ids:
        try:
            results.append(action(riot_id))
        except Exception as error:  # our own accounts must not stop the public stats
            # Only the type: messages from these libraries can contain private values.
            detail = str(error) if isinstance(error, RiotError) else type(error).__name__
            log(f"::warning::{task} failed for {account_name(env, riot_ids, riot_id)}: {detail}")
    return results


def record_games(riot, env, riot_ids):
    secret = env.get("FIREBASE_SERVICE_ACCOUNT", "").strip()
    if not riot_ids or not secret:
        return
    try:
        exists, create = mygames.firestore_store(secret)
    except Exception as error:  # our games must not stop the public stats
        log(f"::warning::Saving our games failed: {type(error).__name__}")
        return
    added = each_account(env, riot_ids, "Saving games",
                         lambda one: mygames.record(riot, [one], exists, create))
    log(f"Saved {sum(added)} new game(s) for {len(added)} of {len(riot_ids)} account(s).")


def record_lp(riot, env, riot_ids):
    secret = env.get("FIREBASE_SERVICE_ACCOUNT", "").strip()
    if not riot_ids or not secret:
        log("LP not recorded: RIOT_ID or FIREBASE_SERVICE_ACCOUNT is not set.")
        return
    try:
        write = lp.firestore_writer(secret)
    except Exception as error:  # LP must not stop the public stats
        log(f"::warning::LP recording failed: {type(error).__name__}")
        return
    ranked = each_account(env, riot_ids, "LP recording", lambda one: lp.record(riot, [one], write))
    log(f"LP recorded for {sum(ranked)} of {len(riot_ids)} account(s).")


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


def crawl_regions(clients, records, minutes, rejected, players=None):
    """Crawl every region at once, each for the whole time: Riot limits requests per region.

    A region that fails doesn't stop the others, unless the error would hit them all too. Each
    region works on its own part of the player pool, so no two threads walk the same dictionary;
    `records` is shared, but match IDs differ between regions and it is only read by ID.
    """
    before = len(records)
    deadline = time.monotonic() + minutes * 60
    stop = threading.Event()
    pools = [None] * len(clients)
    if players is not None:
        pools = [{p: v for p, v in players.items() if v.get("r") == client.region}
                 for client in clients]

    def clock():
        return float("inf") if stop.is_set() else time.monotonic()  # "out of time" once stopped

    def one(client, pool):
        try:
            return crawl(client, records, deadline, clock=clock, rejected=rejected, players=pool)
        except RiotError as error:
            if stop_run(error):
                stop.set()
            raise
        except BaseException:
            stop.set()
            raise

    with concurrent.futures.ThreadPoolExecutor(len(clients)) as executor:
        futures = [executor.submit(one, client, pool) for client, pool in zip(clients, pools)]

    if players is not None:
        sampled = {client.region for client in clients}
        for puuid in [p for p, v in players.items() if v.get("r") in sampled]:
            del players[puuid]  # so that players a region forgot stay forgotten
        for pool in pools:
            players.update(pool)

    added = failed = 0
    fatal = last = None
    for client, future in zip(clients, futures):
        error = future.exception()
        if error is None:
            added += future.result()
        elif not isinstance(error, RiotError) or stop_run(error) or len(clients) == 1:
            fatal = fatal or error
        else:
            log(f"::warning::Collecting from {client.region} failed: {error}")
            failed, last = failed + 1, error
    if fatal:
        raise fatal
    if failed == len(clients) and len(records) == before:
        raise RiotError(f"every region failed, the last with: {last}", last.status)
    return added


def fetch(env, minutes, riot, cache, players_cache):
    """Record our own games, then add new matches to the cache."""
    records = store.load(cache)
    players = store.load_players(players_cache) if players_cache else None
    clients = [riot] if riot is not None else make_clients(env)
    home_client = clients[0]
    riot_ids = our_riot_ids(env, joined_riot_ids(env))
    record_lp(home_client, env, riot_ids)
    record_games(home_client, env, riot_ids)
    rejected = []
    known_matches = set(records)
    try:
        if players is not None:
            fresh = sum(1 for v in players.values() if not v.get("q"))
            log(f"Players remembered: {len(players)}, {fresh} not asked about yet.")
        added = crawl_regions(clients, records, minutes, rejected, players)
        log(f"Fetched {added} new matches, {added - len(rejected)} of them ranked"
            f" ({len(clients)} region{'s' if len(clients) != 1 else ''}).")
    finally:
        if players is not None:
            store.save_players(players_cache, store.prune_players(players))
        if rejected:
            log(f"Not counted: {rejection_report(rejected)}")
        ranks = collections.Counter(r["rank"] for match_id, r in records.items()
                                    if match_id not in known_matches and "rank" in r)
        log("New ranked matches by rank: "
            + (", ".join(f"{tier} {ranks[tier]}" for tier in TIERS if ranks[tier]) or "none"))
        records = store.prune(records)
        store.save(cache, records)  # keep what was fetched, even on failure
    if rejected and not any(r.get("boards") for r in records.values()):
        raise RiotError(f"no ranked matches; not counted: {rejection_report(rejected)}")


def build(home, cache, output, build_gamedata):
    """Turn the cached matches into the files the site reads."""
    set_number, slices = build_slices(store.load(cache), home)
    publish(output, set_number, slices, stamp_now(), home)
    log(f"Published {len(slices)} stat slices for set {set_number}.")
    try:
        newest = next(iter(slices.values()))  # slices start with the newest patch
        write_json(output / "gamedata.json", fill_traits(build_gamedata(set_number), newest))
    except (OSError, ValueError, KeyError) as error:
        # Game data files can lag a new set; stats are still good without them.
        log(f"::warning::Game data not updated: {error}")


def update_boards(output, problem=ROOT / "data" / "boards-problem.txt", refresh=boards.refresh):
    """Where champions stand, from other sites. The workflow opens an issue if this leaves a
    problem file."""
    failed = refresh(output / "boards.json")
    for reason in failed:
        log(f"::warning::Boards not updated, {reason}")
    problem.unlink(missing_ok=True)
    if failed:
        problem.parent.mkdir(parents=True, exist_ok=True)
        problem.write_text("\n".join(failed), encoding="utf-8")


def fill_traits(game, stats):
    """Early in a set the game data lists no champion traits or trait levels. Take them from the
    games until it does."""
    names = {key: t.get("name") for key, t in game.get("traits", {}).items()}
    for key, champion in game.get("champions", {}).items():
        if not champion.get("traits"):
            champion["traits"] = [names[t] for t in stats["championTraits"].get(key, []) if names.get(t)]
    for key, trait in game.get("traits", {}).items():
        if not trait.get("breakpoints"):
            trait["breakpoints"] = stats["traitLevels"].get(key, [])
    return game


def stamp_now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


def run(env, minutes, riot=None, cache=CACHE, output=OUTPUT, build_gamedata=gamedata.build,
        players_cache=None, stage="all", read_boards=None):
    """stage "fetch" only collects matches and "build" only turns them into stats, so the
    workflow can save the matches in between: building can outlast the job's time limit."""
    error_text = None
    try:
        if stage != "build":
            fetch(env, minutes, riot, cache, players_cache)
            if stage == "fetch":
                return 0  # the build writes the status
        home = getattr(riot, "region", None) if riot is not None else next(iter(regions_of(env)), None)
        build(home, cache, output, build_gamedata)
        if read_boards:
            read_boards(output)
    except RiotError as error:
        error_text = str(error)
        log(f"Collection failed: {error_text}")
    # Stats files are untouched on failure, so the site keeps the last good data.
    write_json(output / "status.json", {"ok": error_text is None, "attempted": stamp_now(), "error": error_text})
    return 0 if error_text is None else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--minutes", type=float, default=40, help="time budget for fetching")
    parser.add_argument("--stage", choices=("all", "fetch", "build"), default="all")
    arguments = parser.parse_args()
    return run(os.environ, arguments.minutes, players_cache=PLAYERS, stage=arguments.stage,
               read_boards=update_boards)


if __name__ == "__main__":
    sys.exit(main())
