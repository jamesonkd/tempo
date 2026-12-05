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
5. Firestore > Data: create a collection `allowlist`. Add one document per person, with the
   **document ID set to their Google email in lowercase** and any field, such as `ok: true`.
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

## Phase 1 is done when
- [ ] Sign-in works for both accounts, and a third account is refused
- [ ] The **Test match fetch** workflow passes

## Tests

    python -m unittest discover -s tests -v
