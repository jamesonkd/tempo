# Tempo

A Teamfight Tactics companion for two people: a website and a static Windows overlay.

Scope: planning before games and review after them. No live in-game coaching and no augment
win rates or placement rankings (Riot's TFT policy).

## Setup (phase 1)

### 1. Firebase
1. At <https://console.firebase.google.com>, create a project on the free Spark plan.
2. Authentication > Sign-in method: enable **Google**.
3. Firestore Database: create a database in **production mode**.
4. Firestore > Rules: paste the contents of `firestore.rules` and publish.
5. Firestore > Data: create a collection `config` with one document `invite` and a field `code`
   (string) holding an invite code you make up. The site can't read it. Anyone you give the code
   to can sign in with Google, enter it with their Riot ID, and add themselves to the allowlist.
   Change the code to stop new people joining.
   Create a collection `allowlist` for yourself. Add one document per person, with the
   **document ID set to their Google email in lowercase** and a field `riotId` (string) holding
   that person's Riot ID exactly as given to the collector, such as `Name#TAG`. My games shows each
   person their own games and rank, plus those of members who chose to share theirs.
   Each account's Riot ID is also claimed in a `claims` document named after the ID in lower case, so
   two accounts can't hold the same ID. People who join through the form get both written together;
   an ID you add by hand gets its claim the first time that account signs in.
6. Project settings > Your apps: add a Web app, then copy `apiKey`, `authDomain`, `projectId`
   and `appId` into `site/js/firebase-config.js`.

### 2. Check sign-in locally
Run from this folder, then open <http://localhost:5173>:

    python -m http.server 5173 --bind 127.0.0.1 --directory site

### 3. GitHub
1. Create a repository. GitHub Pages on a free account needs it to be public.
2. Settings > Secrets and variables > Actions, add:
   - `RIOT_API_KEY`: from <https://developer.riotgames.com>. A development key expires after
     24 hours; register a personal key for ongoing use.
   - `RIOT_ID`: `Name#TAG`
   - `RIOT_REGION`: `americas`, `europe`, `asia` or `sea`
3. Settings > Pages: set the source to **GitHub Actions**.
4. Commit and push this folder.
5. Firebase > Authentication > Settings > Authorized domains: add `<username>.github.io`.
6. Actions > **Test match fetch** > Run workflow.

The Firebase service credential is not needed until the phase 2 collector.

## Board positions and guests

Comp boards copy TFT Academy's board for the same comp; MetaTFT's most played hexes fill in the
champions and comps theirs lacks. The collector refreshes `boards.json` about once a day and opens
a "Board update failed" issue if a source cannot be read. A board saved in a guide still wins.

The faint "guest" link on the welcome screen shows the public stats without signing in.

## Phase 1 is done when
- [ ] Sign-in works for both accounts, and a third account is refused
- [ ] The **Test match fetch** workflow passes

## Phase 2: the collector

The **Collect stats** workflow records our LP, fetches recent matches for up to 40 minutes, asking
Diamond and higher players first (Emerald and Platinum once those are used up). The site opens on
the Diamond+ view, and when the match cache is full, Platinum games are dropped first, then Emerald.
It and publishes comp and tier stats to the `data` branch, which is then deployed
with the site. Game names and costs come from Community Dragon. A failed run keeps the last good
stats and the site shows a warning.

1. Actions > **Collect stats** > Run workflow. A development key works for manual runs.
2. LP recording (optional until set): in Firebase, Project settings > Service accounts >
   **Generate new private key**. Paste the whole file into the secret
   `FIREBASE_SERVICE_ACCOUNT`, then delete the downloaded file. Never commit it.
3. Optional secret `FRIEND_RIOT_ID` (`Name#TAG`), with your friend's OK.
4. Scheduled runs (each collect starts the next, which waits 5 minutes, or an hour after a failure; the schedule is a backup): once the personal key is in `RIOT_API_KEY`, add the repository
   **variable** `COLLECT_ENABLED` with value `true`. GitHub pauses schedules in public
   repositories after 60 days without activity.

Optional variable `RIOT_PLATFORM` (default `na1`, `euw1`, `kr` or `sg2`, from the region).

The collector remembers the players it has seen (`data/players.json.gz`, in the private Actions cache,
never published): the ladders, plus the opponents in every game it fetches. Each run asks about players
never checked first, then those checked longest ago, and only for games since the last check, so
repeat runs find new games instead of the same ones. It holds at most 30,000 players.

Optional variable `RIOT_REGIONS`, such as `americas,europe,asia`: the collector then samples each of
those regions at the same time, each for the whole run (`RIOT_REGION` stays your home region, used for
your own games and rank). Stats are published for each region and for all of them together, and the
site gets a Region filter. The same list can be typed into the `regions` box when running Collect
stats by hand. Without it only your own region is sampled. Patch day arrives at different hours in
each region, so `RELEASE_HOUR_UTC` in `tools/store.py` has a time per region (approximate).

Phase 2 is done when stats refresh on schedule and show patch and time.

## Tests

    python -m unittest discover -s tests -v

## Phase 3: the site

Best comps, comp pages, tier lists, item builds and the set guide read the published JSON.

- **Item builds and emblems:** worked out from final boards in our own matches, shown by champion
  and by item. Recommended items on comp pages leave out artifacts and radiant items.
- **Augment comps:** TFT Academy's comps built around one augment that our own list lacks, in the
  comp list after the ranked ones (`site/js/augcomps.js`). Match data has no augments, so they show no numbers.
- **Augment suggestions:** the ones TFT Academy's guide recommends for the comp, read along with the
  boards (`tools/boards.py`). Without a guide, three per tier picked by what each augment's text
  mentions (`site/js/augments.js`). The tier is read from the color of its picture (`site/js/tiers.js`). No
  augment results are calculated or shown.
- **My games:** the collector saves each of our own recent games, and our rank, in Firestore
  (`tools/mygames.py`, `tools/lp.py`; private, never in this repository). The page shows match
  history, a rank graph, placement over time and comps played. It needs `RIOT_ID`,
  `FIREBASE_SERVICE_ACCOUNT` and optionally `FRIEND_RIOT_ID`. Every member can look at the other
  members' games from the player picker unless that person turns off "Let other members see my games".
- **Play view:** one comp on a clean screen for a tablet or second monitor (`site/js/play.js`).
- **Champion traits:** until the game data lists them, `tools/traits.py` solves for them from final
  boards, and leaves a trait out when the boards don't clearly explain it.
- **Difficulty:** a rough rule from champion costs, level needed and emblems (`site/js/data.js`).
- **New patches:** Set 19 matches don't say which patch they were played on. Add each new patch and
  its date to `PATCH_DATES` in `tools/store.py`.
- **New sets:** until Community Dragon has the set, names and pictures come from Riot's Data Dragon.
  Champion traits and descriptions are missing during that time.
- **Logo:** `python tools/make_logo.py` (needs Pillow) redraws the files in `site/img`.
