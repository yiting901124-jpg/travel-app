// 雲端資料層：所有旅伴透過 Firestore 即時同步同一份旅程。
import {
  initializeApp, getAuth, signInAnonymously, onAuthStateChanged, connectAuthEmulator,
  GoogleAuthProvider, linkWithPopup, signInWithPopup, signInWithCredential, signOut,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator,
  doc, collection, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, writeBatch, arrayUnion, getDocs,
  getAI, getGenerativeModel, GoogleAIBackend, Schema, initializeAppCheck, ReCaptchaEnterpriseProvider, getAppCheckToken,
} from './vendor/firebase.js';
import { firebaseConfig, recaptchaSiteKey } from './firebase-config.js';

export const configured = firebaseConfig.apiKey && firebaseConfig.apiKey !== 'REPLACE_ME';
const useEmulator = new URLSearchParams(location.search).has('emulator');

let db, auth, firebaseApp, appCheck;

export async function init() {
  const config = useEmulator ? { apiKey: 'demo', projectId: 'demo-travel', authDomain: 'localhost', appId: '1:0:web:0' } : firebaseConfig;
  const app = firebaseApp = initializeApp(config);
  // App Check：證明請求來自這個網站，避免 AI 額度被盜用。填了 reCAPTCHA 金鑰才啟用
  if (recaptchaSiteKey && !useEmulator) {
    try {
      appCheck = initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey), isTokenAutoRefreshEnabled: true });
    } catch (e) { console.warn('App Check', e); }
  }
  auth = getAuth(app);
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
  if (useEmulator) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  // 先等 Firebase 從裝置還原上次的登入（Google 帳號），沒有才匿名登入。
  // 之前每次開啟都直接匿名登入，會把已登入的 Google 帳號換掉。
  await auth.authStateReady();
  if (!auth.currentUser) {
    await signInAnonymously(auth).catch(err => console.error(err));
  }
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
  await deletePrivate(id).catch(e => console.warn('private cleanup', e));
}

export const putItem = (tripId, item) => {
  const { id, ...data } = item;
  return setDoc(doc(sub(tripId, 'items'), id || newId()), data);
};
// 刪除改成「移到垃圾桶」：只標記 deleted，旅伴都能從垃圾桶還原
export const removeItem = (tripId, id) => updateDoc(doc(sub(tripId, 'items'), id), { deleted: Date.now() });
export const restoreItem = (tripId, id) => updateDoc(doc(sub(tripId, 'items'), id), { deleted: 0 });
export const patchItem = (tripId, id, data) => updateDoc(doc(sub(tripId, 'items'), id), data);

// 投票加選項：用 arrayUnion，兩個人同時加也不會蓋掉對方
export const addPollOption = (tripId, pollId, option) => updateDoc(doc(sub(tripId, 'items'), pollId), { options: arrayUnion(option) });

export const setDiary = (tripId, day, data) => setDoc(doc(sub(tripId, 'diary'), day), data, { merge: true });

export const addPhoto = (tripId, photo) => setDoc(doc(sub(tripId, 'photos'), newId()), photo);
export const patchPhoto = (tripId, id, data) => updateDoc(doc(sub(tripId, 'photos'), id), data);
export const removePhoto = (tripId, id) => updateDoc(doc(sub(tripId, 'photos'), id), { deleted: Date.now() });
export const restorePhoto = (tripId, id) => updateDoc(doc(sub(tripId, 'photos'), id), { deleted: 0 });
// 只有在垃圾桶裡按「刪除」才會真的刪掉
export const purgeItem = (tripId, id) => deleteDoc(doc(sub(tripId, 'items'), id));
export const purgePhoto = (tripId, id) => deleteDoc(doc(sub(tripId, 'photos'), id));

// 「我的日記」：存在 users/{自己的uid}/trips/{旅程}/ 底下，資料庫規則只允許本人讀寫
const privCol = (tripId, name) => collection(db, 'users', auth.currentUser.uid, 'trips', tripId, name);
export const addPrivateClip = (tripId, clip) => setDoc(doc(privCol(tripId, 'clips'), newId()), clip);
export const patchPrivateClip = (tripId, id, data) => updateDoc(doc(privCol(tripId, 'clips'), id), data);
export const removePrivateClip = (tripId, id) => deleteDoc(doc(privCol(tripId, 'clips'), id));
export const setPrivateNote = (tripId, day, data) => setDoc(doc(privCol(tripId, 'notes'), day), data, { merge: true });
async function deletePrivate(tripId) {
  for (const name of ['clips', 'notes']) {
    const snap = await getDocs(privCol(tripId, name));
    const batch = writeBatch(db);
    snap.forEach(d => batch.delete(d.ref));
    await batch.commit();
  }
}

// 首頁「旅行日記」：一次讀出每趟旅程的日記（共編＋我的），只讀一次不訂閱
export async function loadJournal(tripIds) {
  const list = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }));
  const byDay = snap => Object.fromEntries(snap.docs.map(d => [d.id, d.data()]));
  return Promise.all(tripIds.map(async id => {
    const [photos, diary, privClips, privNotes] = await Promise.all([
      getDocs(sub(id, 'photos')).then(list).catch(() => []),
      getDocs(sub(id, 'diary')).then(byDay).catch(() => ({})),
      getDocs(privCol(id, 'clips')).then(list).catch(() => []),
      getDocs(privCol(id, 'notes')).then(byDay).catch(() => ({})),
    ]);
    return { id, photos: photos.filter(p => !p.deleted && !p.private), diary, privClips, privNotes };
  }));
}

// 訂閱整個旅程；任何旅伴改了東西，onChange 都會拿到最新的完整資料
export function watchTrip(id, onChange, onError) {
  const data = { id, info: null, items: [], trashItems: [], diary: {}, photos: [], trashPhotos: [], privClips: [], privNotes: {}, privError: null };
  const ready = { info: false, items: false, diary: false, photos: false, privClips: false, privNotes: false };
  const emit = key => { ready[key] = true; if (Object.values(ready).every(Boolean)) onChange(data); };
  const list = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }));
  const unsubs = [
    onSnapshot(tripRef(id), s => { data.info = s.exists() ? s.data() : null; emit('info'); }, onError),
    onSnapshot(sub(id, 'items'), s => { const all = list(s); data.items = all.filter(x => !x.deleted); data.trashItems = all.filter(x => x.deleted); emit('items'); }, onError),
    onSnapshot(sub(id, 'diary'), s => {
      data.diary = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); emit('diary');
    }, onError),
    onSnapshot(sub(id, 'photos'), s => { const all = list(s); data.photos = all.filter(x => !x.deleted); data.trashPhotos = all.filter(x => x.deleted); emit('photos'); }, onError),
    // 私人資料讀不到（例如規則還沒更新）時不擋住整個旅程
    onSnapshot(privCol(id, 'clips'), s => { data.privClips = list(s); data.privError = null; emit('privClips'); },
      e => { console.warn('private clips', e); data.privError = e.code || e.message; emit('privClips'); }),
    onSnapshot(privCol(id, 'notes'), s => { data.privNotes = Object.fromEntries(s.docs.map(d => [d.id, d.data()])); emit('privNotes'); },
      e => { console.warn('private notes', e); data.privError = e.code || e.message; emit('privNotes'); }),
  ];
  return () => unsubs.forEach(u => u());
}

// ---------- AI 讀檔產生行程（Firebase AI Logic + Gemini，免費方案可用） ----------
// 依序嘗試，前一個忙線（429/503）就換下一個
export const AI_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'];

const itinerarySchema = Schema.object({
  properties: {
    items: Schema.array({
      items: Schema.object({
        properties: {
          day: Schema.string({ description: '日期，格式 YYYY-MM-DD' }),
          time: Schema.string({ description: '開始時間，24 小時制 HH:MM；不知道就留空字串' }),
          title: Schema.string({ description: '要做的事，簡短，例如「淺草寺」「午餐：一蘭拉麵」' }),
          place: Schema.string({ description: '可以在地圖上搜尋到的地點名稱，盡量包含城市；沒有就留空字串' }),
          note: Schema.string({ description: '補充資訊，例如交通方式、訂位、注意事項；沒有就留空字串' }),
        },
      }),
    }),
  },
});

const withTimeout = (promise, ms, msg) => Promise.race([
  promise, new Promise((_, reject) => setTimeout(() => reject(new Error(msg)), ms)),
]);

export async function aiItinerary({ text, files, start, end, onlyDay = '', onStep = () => {} }) {
  await checkAppCheck(onStep);
  onStep('AI 正在讀取並整理行程，大約需要 10～30 秒…');
  const ai = getAI(firebaseApp, { backend: new GoogleAIBackend() });
  const prompt = `你是旅遊行程整理助手。請從使用者提供的文字、圖片或檔案中，整理出逐日的行程項目。
旅程日期是 ${start} 到 ${end}。
${onlyDay ? `- 這些內容全部都是 ${onlyDay} 這一天的行程，day 一律填 ${onlyDay}。` : `- 內容可能包含很多天。請找出每一天的分段（例如「Day 2」「第二天」「D3」「1/27」「1月28日」「週三」或明顯的段落分隔），把每個項目分到正確的日期。
- 「第 1 天」「Day 1」= ${start}，第 2 天是隔天，依此類推；寫月/日的就用那個日期（年份跟旅程相同）。
- 完全看不出是哪一天的項目，接在前一個項目的同一天。`}
- 每個景點、餐廳、交通、住宿入住都是一個項目，依時間先後排列。
- 只整理資料裡真的有的內容，不要自己編造景點或時間；不確定的欄位留空字串。
- 文字一律用繁體中文（地名可保留原文）。`;
  const parts = [prompt];
  if (text) parts.push('使用者貼上的內容：\n' + text);
  for (const f of files) parts.push({ type: 'inlineData', inlineData: { mimeType: f.mimeType, data: f.data } });
  const data = await generateJSON(ai, parts, itinerarySchema);
  return (data.items || []).filter(i => i.title);
}

async function generateJSON(ai, parts, schema) {
  let result, lastErr;
  for (const name of AI_MODELS) {
    const model = getGenerativeModel(ai, {
      model: name,
      generationConfig: { responseMimeType: 'application/json', responseSchema: schema },
    });
    try { result = await model.generateContent(parts, { timeout: 60000 }); break; } catch (e) {
      lastErr = e;
      if (e.code !== 'error' && !/\b(429|500|503)\b|overloaded|unavailable|not found for API version|404|abort|timeout|load failed|network/i.test(String(e.message))) throw e;
      console.warn(name, 'busy, trying next model', e.message);
    }
  }
  if (!result) throw lastErr;
  return JSON.parse(result.response.text());
}

async function checkAppCheck(onStep) {
  if (!appCheck) return;
  onStep('正在驗證網站身分…');
  const res = await withTimeout(getAppCheckToken(appCheck), 20000, 'App Check 驗證逾時（reCAPTCHA 沒有回應）');
  if (res.error) throw new Error('App Check 驗證失敗：' + (res.error.code || res.error.message));
}

// ---------- 掃描訂位截圖：機票、車票、住宿、餐廳確認信 ----------
const S = d => Schema.string({ description: d });
const bookingsSchema = Schema.object({
  properties: {
    bookings: Schema.array({
      items: Schema.object({
        properties: {
          kind: Schema.enumString({ enum: ['transport', 'hotel', 'food'], description: '交通、住宿或餐廳' }),
          mode: Schema.enumString({ enum: ['plane', 'hsr', 'train', 'bus', 'taxi', 'rental', 'ferry', 'other'], description: '交通工具；不是交通就填 other' }),
          leg: S('去程、回程、轉乘、當地移動其中之一；不是交通或看不出來就留空字串'),
          airline: S('航空公司 / 鐵路公司 / 客運公司 / 車行 / 租車公司'),
          flightNo: S('航班編號、車次或班次，例如 JX 832、のぞみ 21 號'),
          from: S('出發地：飛機填三碼 IATA 機場代號（例如 TPE），其他交通填站名或地點'),
          fromName: S('出發地的中文名稱，例如 台北桃園'),
          to: S('抵達地：飛機填三碼 IATA 機場代號，其他交通填站名或地點'),
          toName: S('抵達地的中文名稱'),
          date: S('日期 YYYY-MM-DD；住宿為入住日'),
          time: S('出發時間或訂位時間或入住時間，24 小時制 HH:MM'),
          arrTime: S('抵達時間 HH:MM'),
          duration: S('飛行或車程時間，例如「3 小時 05 分」'),
          fromTerminal: S('出發航廈或月台'),
          toTerminal: S('抵達航廈'),
          seat: S('座位、車廂'),
          baggage: S('託運行李額度'),
          fare: S('費用（含幣別）'),
          title: S('住宿或餐廳名稱；交通可留空字串'),
          endDate: S('退房日 YYYY-MM-DD'),
          outTime: S('退房時間 HH:MM'),
          room: S('房型、含不含早餐'),
          pay: S('付款狀態，例如已付清、現場付'),
          people: S('人數（數字）'),
          menu: S('餐點或套餐'),
          address: S('地址'),
          phone: S('電話'),
          code: S('確認碼、訂位代號、訂房編號'),
          note: S('其他重要資訊，例如乘客姓名、取消期限；沒有就留空字串'),
        },
      }),
    }),
  },
});

export async function aiBookings({ files, text = '', year, onStep = () => {} }) {
  await checkAppCheck(onStep);
  onStep('AI 正在讀取訂位資料，大約需要 10～30 秒…');
  const ai = getAI(firebaseApp, { backend: new GoogleAIBackend() });
  const prompt = `你是旅遊訂位整理助手。請從使用者提供的截圖、電子機票、車票或確認信中，找出所有訂位。
- 每一段航班或車程都是一筆（來回機票就是兩筆：去程、回程）；每間住宿、每間餐廳各一筆。
- 只填資料裡真的有的內容，不確定的欄位留空字串，不要編造。
- 年份看不出來時用 ${year}。
- 文字用繁體中文；人名、店名、站名可保留原文。`;
  const parts = [prompt];
  if (text) parts.push('使用者貼上的內容：\n' + text);
  for (const f of files) parts.push({ type: 'inlineData', inlineData: { mimeType: f.mimeType, data: f.data } });
  const data = await generateJSON(ai, parts, bookingsSchema);
  return (data.bookings || []).filter(b => b.kind);
}

// ---------- 估算景點之間的交通 ----------
const legsSchema = Schema.object({
  properties: {
    legs: Schema.array({
      items: Schema.object({
        properties: {
          minutes: Schema.integer({ description: '預估移動時間（分鐘，整數）' }),
          how: Schema.string({ description: '簡短的交通方式，例如「步行 8 分」「名鐵 犬山線 約 30 分＋步行 15 分」「開車 25 分」' }),
        },
      }),
    }),
  },
});

export async function aiTravelLegs({ stops, mode, area, onStep = () => {} }) {
  await checkAppCheck(onStep);
  onStep('AI 正在估算景點之間的交通時間…');
  const ai = getAI(firebaseApp, { backend: new GoogleAIBackend() });
  const modeText = { transit: '大眾運輸（電車、地鐵、公車）加步行，近的話直接步行', driving: '開車', walking: '步行' }[mode] || '大眾運輸';
  const prompt = `你是熟悉當地交通的旅遊規劃助手。旅行地區：${area || '請從地點推斷'}。
以下是同一天依序要去的地點，請估算「每一段」從前一個地點到下一個地點的移動時間，交通方式以「${modeText}」為主。
- 共有 ${stops.length} 個地點，所以 legs 要剛好 ${Math.max(stops.length - 1, 0)} 筆，第 1 筆是地點 1 → 地點 2，依此類推。
- 時間要包含步行到車站、等車與轉乘的合理時間，用一般旅客的角度估算，不確定就保守一點。
- how 用繁體中文簡短寫出搭什麼、大約多久。
地點：
${stops.map((s, i) => `${i + 1}. ${s}`).join('\n')}`;
  const data = await generateJSON(ai, [prompt], legsSchema);
  return (data.legs || []).slice(0, stops.length - 1);
}

// ---------- Google 登入：個人資料（旅程列表、我在每趟旅程的名字）跨裝置同步 ----------
export function account() {
  const u = auth.currentUser;
  if (!u || u.isAnonymous) return null;
  return { uid: u.uid, name: u.displayName || '', email: u.email || '', photo: u.photoURL || '' };
}

export async function googleSignIn() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const user = auth.currentUser;
  if (user && user.isAnonymous) {
    try {
      // 把目前的匿名身分升級成 Google 帳號，原本的資料都保留
      await linkWithPopup(user, provider);
      return account();
    } catch (e) {
      // 這個 Google 帳號以前在別的裝置登入過：直接切換過去
      if (e.code === 'auth/credential-already-in-use' || e.code === 'auth/email-already-in-use') {
        const cred = GoogleAuthProvider.credentialFromError(e);
        if (cred) { await signInWithCredential(auth, cred); return account(); }
      }
      throw e;
    }
  }
  await signInWithPopup(auth, provider);
  return account();
}

export async function googleSignOut() {
  await signOut(auth);
  await signInAnonymously(auth);
}

const profileRef = () => doc(db, 'users', auth.currentUser.uid);
export async function loadProfile() {
  if (!account()) return null;
  const snap = await getDoc(profileRef());
  return snap.exists() ? snap.data() : { trips: [], names: {} };
}
// 即時同步：另一台裝置（手機/電腦）新增旅程時，這裡馬上收到
export function watchProfile(cb) {
  if (!account()) return () => {};
  return onSnapshot(profileRef(), s => { if (s.exists()) cb(s.data()); }, e => console.warn('profile watch', e));
}
export async function saveProfile(data) {
  if (!account()) return;
  await setDoc(profileRef(), { ...data, updated: Date.now() }, { merge: true });
}
