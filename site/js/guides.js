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

// The Riot ID the signed-in person owns, from their allowlist document. It is theirs alone: its
// claim document (named after the ID) holds their uid, so nobody else can take it.
export const claimKey = (riotId) => riotId.trim().toLowerCase();

async function myRiotId() {
  const { db, store, user } = backend;
  const found = await store.getDoc(store.doc(db, "allowlist", user.email.toLowerCase()));
  return found.exists() ? found.data().riotId ?? null : null;
}

// People who joined before claims existed have an ID but no claim yet: make theirs.
export async function ensureClaim() {
  const { db, store, user } = backend;
  const riotId = await myRiotId();
  if (!riotId) return;
  const ref = store.doc(db, "claims", claimKey(riotId));
  if ((await store.getDoc(ref).catch(() => null))?.exists()) return;
  await store.setDoc(ref, { uid: user.uid, riotId, shared: true });
}

// Everyone whose games this account may look at: itself, plus members who share theirs.
export async function listPlayers() {
  if (!backend) return { me: null, shared: true, others: [] };
  const { db, store, user } = backend;
  const me = await myRiotId();
  const mine = me ? await store.getDoc(store.doc(db, "claims", claimKey(me))).catch(() => null) : null;
  // Until the newest rules are published this is refused: show just our own games then.
  const found = await store.getDocs(store.query(store.collection(db, "claims"), store.where("shared", "==", true)))
    .catch(() => ({ docs: [] }));
  return {
    me,
    shared: mine?.exists() ? mine.data().shared === true : true,
    others: found.docs.map((d) => d.data()).filter((c) => c.uid !== user.uid).map((c) => c.riotId),
  };
}

export async function setSharing(on) {
  const { db, store } = backend;
  const riotId = await myRiotId();
  if (riotId) await store.updateDoc(store.doc(db, "claims", claimKey(riotId)), { shared: on });
}

async function gamesOf(riotId) {
  const { db, store } = backend;
  const found = await store.getDocs(store.query(store.collection(db, "matches"),
    store.where("riotId", "==", riotId), store.limit(600)));
  return found.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
}

async function standingsOf(riotId) {
  const { db, store } = backend;
  const found = await store.getDocs(store.query(store.collection(db, "lpHistory"),
    store.where("riotId", "==", riotId), store.limit(2000)));
  return found.docs.map((doc) => ({ ...doc.data(), at: times(doc.data()) }));
}

export async function listMyGames(riotIds) {
  if (!backend) return [];
  const ids = riotIds ?? [await myRiotId()].filter(Boolean);
  const all = (await Promise.all(ids.map(gamesOf))).flat();
  // Older saves used other document names for the same game, so keep one per match and person.
  const seen = new Set();
  return all.sort((a, b) => b.time - a.time)
    .filter((g) => !seen.has(`${g.riotId}|${g.matchId}`) && seen.add(`${g.riotId}|${g.matchId}`));
}

export async function listLpHistory(riotIds) {
  if (!backend) return [];
  const ids = riotIds ?? [await myRiotId()].filter(Boolean);
  return (await Promise.all(ids.map(standingsOf))).flat().sort((a, b) => a.at - b.at);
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
