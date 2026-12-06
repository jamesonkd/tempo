"""Record our two accounts' LP in Firestore (private; see firestore.rules)."""
import datetime
import hashlib
import json


def entry_document(riot_id, entry):
    """Document ID and body. The ID changes only when the standing does."""
    body = {
        "riotId": riot_id,
        "tier": entry.get("tier"),
        "division": entry.get("rank"),
        "lp": entry.get("leaguePoints"),
        "wins": entry.get("wins"),
        "losses": entry.get("losses"),
    }
    key = json.dumps(body, sort_keys=True).lower().encode()
    return hashlib.sha256(key).hexdigest()[:24], body


def connect(service_account_json):
    """A Firestore client for the service account."""
    # Imported here so everything else runs on the standard library alone.
    from google.cloud import firestore
    from google.oauth2 import service_account

    info = json.loads(service_account_json)
    credentials = service_account.Credentials.from_service_account_info(info)
    return firestore.Client(project=info["project_id"], credentials=credentials)


def firestore_writer(service_account_json):
    from google.api_core.exceptions import AlreadyExists

    database = connect(service_account_json)

    def create(document_id, body):
        try:
            database.collection("lpHistory").document(document_id).create(body)
        except AlreadyExists:
            pass  # standing unchanged; keep the time it was first seen

    return create


def record(riot, riot_ids, create, now=None):
    """Write each account's current standing. Returns how many were ranked."""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    ranked = 0
    for riot_id in riot_ids:
        entry = riot.ranked_entry(riot.puuid(riot_id))
        if entry:
            document_id, body = entry_document(riot_id, entry)
            create(document_id, {**body, "at": now})
            ranked += 1
    return ranked
