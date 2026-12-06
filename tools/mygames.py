"""Record our own games in Firestore (private; see firestore.rules).

The public stats never carry these: they hold names and results that belong to the two of us.
"""
import hashlib
import time

import lp
import store

LOOKBACK_DAYS = 60
PER_ACCOUNT = 50  # most recent games asked for on each run


def game_body(match, puuid, riot_id):
    """One account's result in a match, or None if they aren't in it."""
    info = match["info"]
    mine = next((p for p in info.get("participants", []) if p.get("puuid") == puuid), None)
    if mine is None:
        return None
    return {
        "riotId": riot_id,
        "matchId": match["metadata"]["match_id"],
        "time": info.get("game_datetime", 0),
        "queue": store.queue_of(info),
        "set": info.get("tft_set_number"),
        "patch": store.match_patch(info),
        "placement": mine["placement"],
        "level": mine.get("level", 0),
        "gold": mine.get("gold_left", 0),
        "lastRound": mine.get("last_round", 0),
        "duration": round(mine.get("time_eliminated", info.get("game_length", 0)) or 0),
        "augments": mine.get("augments", []),
        "units": [
            {"id": u["character_id"], "stars": u.get("tier", 1), "items": u.get("itemNames", [])}
            for u in mine.get("units", [])
        ],
        "traits": [
            {"id": t["name"], "tier": t["tier_current"], "count": t.get("num_units", 0),
             "style": t.get("style"), "total": t.get("tier_total")}
            for t in mine.get("traits", [])
            if t.get("tier_current", 0) > 0
        ],
    }


def allowlist_riot_ids(service_account_json):
    """Riot IDs that people typed in when they joined (allowlist/<email>.riotId)."""
    found = lp.connect(service_account_json).collection("allowlist").stream()
    return [text.strip() for text in (doc.to_dict().get("riotId") for doc in found)
            if isinstance(text, str) and text.strip()]


def firestore_store(service_account_json):
    """(exists, create) for the matches collection."""
    from google.api_core.exceptions import AlreadyExists

    collection = lp.connect(service_account_json).collection("matches")

    def exists(document_id):
        return collection.document(document_id).get().exists

    def create(document_id, body):
        try:
            collection.document(document_id).create(body)
        except AlreadyExists:
            pass

    return exists, create


def record(riot, riot_ids, exists, create, now=time.time):
    """Save each account's recent games that aren't saved yet. Returns how many were added."""
    added = 0
    since = now() - LOOKBACK_DAYS * 24 * 3600
    for riot_id in riot_ids:
        puuid = riot.puuid(riot_id)
        for match_id in riot.match_ids(puuid, since, PER_ACCOUNT):
            # Two of us can be in one match, so the account is part of the name. A hash keeps the
            # Riot ID itself out of document names and does not shift when others join.
            document_id = f"{match_id}_{hashlib.sha256(riot_id.lower().encode()).hexdigest()[:8]}"
            if exists(document_id):
                continue
            body = game_body(riot.match(match_id), puuid, riot_id)
            if body:
                create(document_id, body)
                added += 1
    return added
