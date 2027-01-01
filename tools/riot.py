"""Rate-limited access to the Riot endpoints the collector uses."""
import collections
import time
import urllib.parse

from fetch_test_match import RiotError, http_get

# Personal key limits: (requests, seconds).
LIMITS = ((20, 1), (100, 120))
DEFAULT_PLATFORM = {"americas": "na1", "europe": "euw1", "asia": "kr", "sea": "sg2"}


class RateLimiter:
    def __init__(self, limits=LIMITS, clock=time.monotonic, sleep=time.sleep):
        self.limits, self.clock, self.sleep = limits, clock, sleep
        self.sent = collections.deque()

    def wait(self):
        while True:
            now = self.clock()
            longest = max(window for _, window in self.limits)
            while self.sent and now - self.sent[0] >= longest:
                self.sent.popleft()
            delay = 0
            for count, window in self.limits:
                recent = [t for t in self.sent if now - t < window]
                if len(recent) >= count:
                    delay = max(delay, window - (now - recent[-count]))
            if delay <= 0:
                self.sent.append(now)
                return
            # A little margin: Riot's window edges don't line up exactly with ours.
            self.sleep(delay + 0.05)


class Riot:
    def __init__(self, api_key, region, platform=None, get=None, limiter=None, sleep=time.sleep):
        if region not in DEFAULT_PLATFORM:
            raise RiotError(f"RIOT_REGION must be one of: {', '.join(DEFAULT_PLATFORM)}")
        self.region = region
        self.platform = (platform or DEFAULT_PLATFORM[region]).lower()
        self._get = get or (lambda url: http_get(url, api_key))
        self.limiter = limiter or RateLimiter()
        self.sleep = sleep
        self.ladder_notes = []
        self.requests = collections.Counter()  # by kind, for the log

    def _call(self, host, path):
        for attempt in range(3):
            self.limiter.wait()
            try:
                return self._get(f"https://{host}.api.riotgames.com{path}")
            except RiotError as error:
                if (error.status or 0) < 500 or attempt == 2:
                    raise
                self.sleep(2 ** attempt)

    def ladder(self, tier):
        """PUUIDs on the challenger, grandmaster or master ladder."""
        data = self._call(self.platform, f"/tft/league/v1/{tier}?queue=RANKED_TFT")
        entries = data.get("entries", [])
        players = [entry["puuid"] for entry in entries if entry.get("puuid")]
        # Counts and field names only, never values: this can end up in public logs.
        note = f"{self.platform} {tier}: {len(entries)} entries, {len(players)} with puuid"
        if entries and not players:
            note += f", fields {sorted(entries[0])}"
        self.ladder_notes.append(note)
        return players

    def entries(self, tier, division):
        """PUUIDs from the first page of a division below Master."""
        data = self._call(
            self.platform, f"/tft/league/v1/entries/{tier.upper()}/{division}?queue=RANKED_TFT&page=1"
        )
        players = [entry["puuid"] for entry in data if entry.get("puuid")]
        self.ladder_notes.append(
            f"{self.platform} {tier} {division}: {len(data)} entries, {len(players)} with puuid"
        )
        return players

    def match_ids(self, puuid, start_time, count=20):
        self.requests["game lists"] += 1
        return self._call(
            self.region,
            f"/tft/match/v1/matches/by-puuid/{puuid}/ids?startTime={int(start_time)}&count={count}",
        )

    def match(self, match_id):
        self.requests["games"] += 1
        return self._call(self.region, f"/tft/match/v1/matches/{match_id}")

    def puuid(self, riot_id):
        name, separator, tag = riot_id.rpartition("#")
        if not separator or not name or not tag:
            raise RiotError("a Riot ID must look like Name#TAG")
        host = "asia" if self.region == "sea" else self.region
        quote = urllib.parse.quote
        return self._call(
            host, f"/riot/account/v1/accounts/by-riot-id/{quote(name, safe='')}/{quote(tag, safe='')}"
        )["puuid"]

    def ranked_entry(self, puuid):
        """The account's ranked TFT entry, or None if unranked."""
        self.requests["ranks"] += 1
        entries = self._call(self.platform, f"/tft/league/v1/by-puuid/{puuid}")
        return next((e for e in entries if e.get("queueType") == "RANKED_TFT"), None)
