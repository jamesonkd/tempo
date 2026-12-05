"""Fetch one recent TFT match to confirm the Riot API key and Riot ID work.

Environment: RIOT_API_KEY, RIOT_ID (Name#TAG), RIOT_REGION (americas, europe, asia or sea).
Output deliberately omits names, PUUIDs and match IDs: GitHub Action logs can be public.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

REGIONS = ("americas", "europe", "asia", "sea")
PLAYER_FIELDS = ("placement", "level", "gold_left", "units", "traits")


class RiotError(Exception):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


def http_get(url, api_key, opener=urllib.request.urlopen, sleep=time.sleep):
    """GET JSON from Riot, waiting and retrying when rate limited."""
    request = urllib.request.Request(
        url, headers={"X-Riot-Token": api_key, "User-Agent": "tempo-collector"}
    )
    for attempt in range(3):
        try:
            with opener(request, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code == 429 and attempt < 2:
                sleep(int(error.headers.get("Retry-After", 10)))
                continue
            hint = {
                401: "the API key is missing or wrong",
                403: "the API key is expired or lacks access",
                404: "not found; check RIOT_ID and RIOT_REGION",
                429: "still rate limited",
            }.get(error.code, "request failed")
            raise RiotError(f"HTTP {error.code}: {hint}", error.code) from None
        except urllib.error.URLError as error:
            raise RiotError(f"network error: {error.reason}") from None


def fetch_latest_match(riot_id, region, get):
    if region not in REGIONS:
        raise RiotError(f"RIOT_REGION must be one of: {', '.join(REGIONS)}")
    name, separator, tag = riot_id.rpartition("#")
    if not separator or not name or not tag:
        raise RiotError("RIOT_ID must look like Name#TAG")

    # The account endpoint has no 'sea' host; any of the other three can answer.
    account_region = "asia" if region == "sea" else region
    account = get(
        f"https://{account_region}.api.riotgames.com/riot/account/v1/accounts/by-riot-id/"
        f"{urllib.parse.quote(name, safe='')}/{urllib.parse.quote(tag, safe='')}"
    )
    base = f"https://{region}.api.riotgames.com/tft/match/v1/matches"
    ids = get(f"{base}/by-puuid/{account['puuid']}/ids?count=1")
    if not ids:
        raise RiotError("no TFT matches found for this account in this region")
    return get(f"{base}/{ids[0]}")


def summarize(match):
    info = match["info"]
    players = info["participants"]
    return {
        "game_version": info.get("game_version"),
        "set": info.get("tft_set_number"),
        "players": len(players),
        "missing_fields": sorted(f for f in PLAYER_FIELDS if any(f not in p for p in players)),
        # Reported because augment features depend on whether Riot sends this at all.
        "has_augment_data": any(p.get("augments") for p in players),
    }


def main():
    values = {k: os.environ.get(k, "").strip() for k in ("RIOT_API_KEY", "RIOT_ID", "RIOT_REGION")}
    missing = [k for k, v in values.items() if not v]
    if missing:
        print(f"Missing environment variables: {', '.join(missing)}", file=sys.stderr)
        return 1
    try:
        match = fetch_latest_match(
            values["RIOT_ID"],
            values["RIOT_REGION"].lower(),
            lambda url: http_get(url, values["RIOT_API_KEY"]),
        )
        summary = summarize(match)
    except RiotError as error:
        print(f"Test fetch failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(summary, indent=2))
    return 1 if summary["missing_fields"] else 0


if __name__ == "__main__":
    sys.exit(main())
