// 雲端資料層：所有旅伴透過 Firestore 即時同步同一份旅程。
import {
  initializeApp, getAuth, signInAnonymously, onAuthStateChanged, connectAuthEmulator,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator,
  doc, collection, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, writeBatch, arrayUnion, getDocs,
} from './vendor/firebase.js';
import { firebaseConfig } from './firebase-config.js';

export const configured = firebaseConfig.apiKey && firebaseConfig.apiKey !== 'REPLACE_ME';
const useEmulator = new URLSearchParams(location.search).has('emulator');

let db, auth;

export async function init() {
  const config = useEmulator ? { apiKey: 'demo', projectId: 'demo-travel', authDomain: 'localhost' } : firebaseConfig;
  const app = initializeApp(config);
  auth = getAuth(app);
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
  if (useEmulator) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  await new Promise(resolve => {
    const stop = onAuthStateChanged(auth, user => {
      if (user) { stop(); resolve(); }
    });
    signInAnonymously(auth).catch(err => { console.error(err); resolve(); });
  });
}

export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(15));
  return Array.from(bytes, b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
}

const tripRef = id => doc(db, 'trips', id);
const sub = (id, name) => collection(db, 'trips', id, name);

export async function tripExists(id) {
  try { return (await getDoc(tripRef(id))).exists(); } catch { return false; }
}

export async function createTrip(info, items) {
  const id = newId();
  const batch = writeBatch(db);
  batch.set(tripRef(id), { ...info, created: Date.now() });
  for (const it of items) batch.set(doc(sub(id, 'items'), newId()), it);
  await batch.commit();
  return id;
}

export const updateTrip = (id, data) => updateDoc(tripRef(id), data);
export const addMember = (id, name) => updateDoc(tripRef(id), { members: arrayUnion(name) });

export async function deleteTrip(id) {
  for (const name of ['items', 'diary', 'photos']) {
    const snap = await getDocs(sub(id, name));
    const batch = writeBatch(db);
    snap.forEach(d => batch.delete(d.ref));
    await batch.commit();
  }
  await deleteDoc(tripRef(id));
}

export const putItem = (tripId, item) => {
  const { id, ...data } = item;
  return setDoc(doc(sub(tripId, 'items'), id || newId()), data);
};
export const removeItem = (tripId, id) => deleteDoc(doc(sub(tripId, 'items'), id));
export const patchItem = (tripId, id, data) => updateDoc(doc(sub(tripId, 'items'), id), data);

export const setDiary = (tripId, day, data) => setDoc(doc(sub(tripId, 'diary'), day), data, { merge: true });

export const addPhoto = (tripId, photo) => setDoc(doc(sub(tripId, 'photos'), newId()), photo);
export const patchPhoto = (tripId, id, data) => updateDoc(doc(sub(tripId, 'photos'), id), data);
export const removePhoto = (tripId, id) => deleteDoc(doc(sub(tripId, 'photos'), id));

// 訂閱整個旅程；任何旅伴改了東西，onChange 都會拿到最新的完整資料
export function watchTrip(id, onChange, onError) {
  const data = { id, info: null, items: [], diary: {}, photos: [] };
  const ready = { info: false, items: false, diary: false, photos: false };
  const emit = key => { ready[key] = true; if (Object.values(ready).every(Boolean)) onChange(data); };
  const list = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }));
  const unsubs = [
    onSnapshot(tripRef(id), s => { data.info = s.exists() ? s.data() : null; emit('info'); }, onError),
    onSnapshot(sub(id, 'items'), s => { data.items = list(s); emit('items'); }, onError),
    onSnapshot(sub(id, 'diary'), s => {
      data.diary = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); emit('diary');
    }, onError),
    onSnapshot(sub(id, 'photos'), s => { data.photos = list(s); emit('photos'); }, onError),
  ];
  return () => unsubs.forEach(u => u());
}
