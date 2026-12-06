// Our own comp guides, shared through the "plans" collection: both of us can read every guide,
// and each can change only their own (see firestore.rules).
const KIND = "comp-guide";
let backend = null;

export function connectGuides(connection) {
  backend = connection;
}

export function disconnectGuides() {
  backend = null;
}

export const myId = () => backend?.user.uid ?? null;

export async function listGuides() {
  if (!backend) return [];
  const { db, store } = backend;
  const found = await store.getDocs(
    store.query(store.collection(db, "plans"), store.where("kind", "==", KIND)));
  return found.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
}

// Our own games and rank, written by the collector. Only the two of us can read them.
const times = (doc) => {
  const at = doc.at?.toMillis?.() ?? Date.parse(doc.at);
  return Number.isFinite(at) ? at : 0;
};

// The Riot ID the signed-in person owns, from their allowlist document. Each of us sees only our own.
async function myRiotId() {
  const { db, store, user } = backend;
  const found = await store.getDoc(store.doc(db, "allowlist", user.email.toLowerCase()));
  return found.exists() ? found.data().riotId ?? null : null;
}

export async function listMyGames() {
  if (!backend) return [];
  const { db, store } = backend;
  const riotId = await myRiotId();
  if (!riotId) return [];
  const found = await store.getDocs(store.query(store.collection(db, "matches"),
    store.where("riotId", "==", riotId), store.limit(600)));
  // Older saves used other document names for the same game, so keep one per match.
  const seen = new Set();
  return found.docs.map((doc) => ({ ...doc.data(), id: doc.id })).sort((a, b) => b.time - a.time)
    .filter((g) => !seen.has(g.matchId) && seen.add(g.matchId));
}

export async function listLpHistory() {
  if (!backend) return [];
  const { db, store } = backend;
  const riotId = await myRiotId();
  if (!riotId) return [];
  const found = await store.getDocs(store.query(store.collection(db, "lpHistory"),
    store.where("riotId", "==", riotId), store.limit(2000)));
  return found.docs.map((doc) => ({ ...doc.data(), at: times(doc.data()) })).sort((a, b) => a.at - b.at);
}

export async function saveGuide(id, guide) {
  const { db, store, user } = backend;
  await store.setDoc(store.doc(db, "plans", id), {
    ...guide,
    kind: KIND,
    ownerUid: user.uid,
    ownerName: user.displayName ?? "",
    updatedAt: store.serverTimestamp(),
  });
}
