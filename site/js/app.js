import { firebaseConfig } from "./firebase-config.js";
import { startSite, hideSite } from "./site.js";
import { gatherSignIn } from "./signin.js";
import { claimKey, connectGuides, disconnectGuides, ensureClaim } from "./guides.js";

const SDK = "https://www.gstatic.com/firebasejs/10.12.2";
const $ = (id) => document.getElementById(id);

function showStatus(message) {
  $("status").textContent = message;
  $("status").hidden = !message;
}

function showSignedOut() {
  $("welcome").hidden = false;
  document.body.dataset.welcome = "";
  $("who").textContent = "";
  $("avatar").hidden = true;
  $("sign-in").hidden = false;
  $("sign-out").hidden = true;
  hideSite();
  $("join").hidden = true;
  disconnectGuides();
}

async function start() {
  if (Object.values(firebaseConfig).some((value) => !value)) {
    showStatus("Firebase isn't set up yet. Add your project config to js/firebase-config.js.");
    return;
  }

  const [{ initializeApp }, auth, store] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-firestore.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const session = auth.getAuth(app);
  const db = store.getFirestore(app);

  // Set by the button, so the animation plays for signing in and not on every visit.
  let signingIn = false;
  let reveal = null;  // ends the sign-in animation once there is something to show

  $("sign-in").addEventListener("click", async () => {
    signingIn = true;
    try {
      await auth.signInWithPopup(session, new auth.GoogleAuthProvider());
    } catch (error) {
      signingIn = false;
      showStatus(`Sign-in failed (${error.code ?? error.message}).`);
    }
  });
  $("welcome-sign-in").addEventListener("click", () => $("sign-in").click());
  $("sign-out").addEventListener("click", () => auth.signOut(session));

  auth.onAuthStateChanged(session, async (user) => {
    if (!user) {
      reveal?.(false);
      reveal = null;
      showSignedOut();
      showStatus("");
      return;
    }
    const leaveWelcome = () => {
      $("welcome").hidden = true;
      delete document.body.dataset.welcome;
    };
    if (signingIn) {
      signingIn = false;
      reveal = gatherSignIn($("welcome"), leaveWelcome);  // plays once the loading below is done
    } else {
      leaveWelcome();
    }
    $("sign-in").hidden = true;
    $("sign-out").hidden = false;
    hideSite();
    $("who").textContent = user.displayName ?? "";
    $("avatar").hidden = !user.photoURL;
    if (user.photoURL) $("avatar").src = user.photoURL;
    showStatus("Checking access…");
    $("join").hidden = true;
    await enter(user);
    reveal?.();
    reveal = null;
  });

  async function enter(user) {
    try {
      // The rules allow this write only for allowlisted accounts, so it doubles as the access check.
      await store.setDoc(store.doc(db, "members", user.uid), {
        name: user.displayName ?? "",
        lastSeen: store.serverTimestamp(),
      });
      showStatus("");
      connectGuides({ db, store, user });
      await ensureClaim().catch((failure) => console.warn("Riot ID claim not made:", failure.code ?? failure.message));
      await startSite();
    } catch (error) {
      if (error.code === "permission-denied") {
        showStatus("");
        showJoin(user);
      } else {
        showStatus(`Couldn't reach the database (${error.code ?? error.message}).`);
      }
    }
  }

  // Not on the list yet: join with the invite code and a Riot ID. The rules check the code.
  function showJoin(user) {
    const form = $("join");
    form.hidden = false;
    form.onsubmit = async (event) => {
      event.preventDefault();
      const error = $("join-error");
      error.hidden = true;
      try {
        const riotId = $("join-riot").value.trim();
        if (riotId.includes("/")) throw Object.assign(new Error("slash"), { code: "permission-denied" });
        // One write: the Riot ID is claimed for this account and the account joins. If someone
        // already holds the ID, the claim is refused and so is the whole join.
        const batch = store.writeBatch(db);
        batch.set(store.doc(db, "claims", claimKey(riotId)), { uid: user.uid, riotId, shared: true });
        batch.set(store.doc(db, "allowlist", user.email.toLowerCase()),
          { riotId, invite: $("join-code").value.trim() });
        await batch.commit();
      } catch (failure) {
        error.textContent = failure.code === "permission-denied"
          ? "That didn't work. Check the invite code, that the Riot ID looks like Name#TAG, and that nobody else has linked it already."
          : `Couldn't reach the database (${failure.code ?? failure.message}).`;
        error.hidden = false;
        return;
      }
      $("join-code").value = "";
      form.hidden = true;
      showStatus("Checking access…");
      await enter(user);
    };
  }
}

start().catch((error) => showStatus(`Tempo couldn't start (${error.message}).`));
