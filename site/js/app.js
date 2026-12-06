import { firebaseConfig } from "./firebase-config.js";
import { startSite, hideSite } from "./site.js";
import { connectGuides, disconnectGuides } from "./guides.js";

const SDK = "https://www.gstatic.com/firebasejs/10.12.2";
const $ = (id) => document.getElementById(id);

function showStatus(message) {
  $("status").textContent = message;
  $("status").hidden = !message;
}

function showSignedOut() {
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

  $("sign-in").addEventListener("click", async () => {
    try {
      await auth.signInWithPopup(session, new auth.GoogleAuthProvider());
    } catch (error) {
      showStatus(`Sign-in failed (${error.code ?? error.message}).`);
    }
  });
  $("sign-out").addEventListener("click", () => auth.signOut(session));

  auth.onAuthStateChanged(session, async (user) => {
    if (!user) {
      showSignedOut();
      showStatus("Sign in to continue.");
      return;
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
        await store.setDoc(store.doc(db, "allowlist", user.email.toLowerCase()), {
          riotId: $("join-riot").value.trim(),
          invite: $("join-code").value.trim(),
        });
      } catch (failure) {
        error.textContent = failure.code === "permission-denied"
          ? "That didn't work. Check the invite code, and that the Riot ID looks like Name#TAG."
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
