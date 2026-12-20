import * as store from './store.js';
import { ico, ROUGH_DEFS, rxIcon, RX_WORD } from './icons.js';

/* ---------- 小工具 ---------- */
const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

const addDays = (day, n) => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function dateList(start, end) {
  const out = [];
  if (!start) return out;
  const d = new Date(start + 'T00:00:00Z');
  const last = new Date((end || start) + 'T00:00:00Z');
  while (d <= last && out.length < 120) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}
function fmtDay(iso) {
  const d = new Date(iso + 'T00:00:00');
  return `${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）`;
}
function money(n, cur) {
  const v = Math.round(n * 100) / 100;
  return `${cur || ''} ${v.toLocaleString('zh-TW', { maximumFractionDigits: 2 })}`.trim();
}
function today() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}
function toast(msg, ms = 2500) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, ms);
}
async function safely(promise) {
  try { await promise; } catch (e) { console.error(e); toast('儲存失敗：' + (e.code || e.message)); }
}

/* ---------- 本機記住的東西：加入過的旅程、我是誰 ---------- */
const local = {
  trips() { return JSON.parse(localStorage.getItem('joinedTrips') || '[]'); },
  rename(id, data) {
    localStorage.setItem('joinedTrips', JSON.stringify(local.trips().map(t => t.id === id ? { ...t, ...data } : t)));
    syncProfile();
  },
  remember(id, name, start, end) {
    const old = local.trips();
    const list = old.filter(t => t.id !== id);
    list.unshift({ id, name, start, end });
    localStorage.setItem('joinedTrips', JSON.stringify(list));
    if (JSON.stringify(old) !== JSON.stringify(list)) syncProfile();
  },
  forget(id) { localStorage.setItem('joinedTrips', JSON.stringify(local.trips().filter(t => t.id !== id))); syncProfile(); },
  trash() { return JSON.parse(localStorage.getItem('tripTrash') || '[]'); },
  toTrash(t) {
    localStorage.setItem('tripTrash', JSON.stringify([{ ...t, removed: Date.now() }, ...local.trash().filter(x => x.id !== t.id)]));
    local.forget(t.id);
  },
  restore(id) {
    const t = local.trash().find(x => x.id === id); if (!t) return;
    localStorage.setItem('tripTrash', JSON.stringify(local.trash().filter(x => x.id !== id)));
    local.remember(t.id, t.name, t.start, t.end);
  },
  dropTrash(id) { localStorage.setItem('tripTrash', JSON.stringify(local.trash().filter(x => x.id !== id))); syncProfile(); },
  me(id) { return localStorage.getItem('me:' + id) || ''; },
  setMe(id, name) { localStorage.setItem('me:' + id, name); syncProfile(); },
  names() {
    return Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith('me:')).map(k => [k.slice(3), localStorage.getItem(k)]));
  },
  clear() {
    Object.keys(localStorage).filter(k => k.startsWith('me:') || k.startsWith('lastCur:') || k === 'joinedTrips' || k === 'avatar' || k === 'avatarSmall').forEach(k => localStorage.removeItem(k));
  },
};

// 有登入 Google 時，把旅程列表和名字存到帳號（稍微延遲，合併連續的修改）
let syncTimer;
function syncProfile() {
  if (!store.account()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => store.saveProfile({ trips: local.trips(), names: local.names(), trash: local.trash() }).catch(e => console.warn('profile sync', e)), 800);
}

// 登入後：把帳號裡的資料和這支手機的資料合併
async function pullProfile(given) {
  const prof = given || await store.loadProfile();
  if (!prof) return;
  if (prof.avatar !== undefined && prof.avatar !== myAvatar()) { localStorage.removeItem('avatarSmall'); if (prof.avatar) localStorage.setItem('avatar', prof.avatar); else localStorage.removeItem('avatar'); }
  const trash = [...local.trash(), ...(prof.trash || []).filter(t => !local.trash().some(m => m.id === t.id) && !local.trips().some(m => m.id === t.id))];
  localStorage.setItem('tripTrash', JSON.stringify(trash));
  const mine = local.trips();
  const merged = [...mine, ...(prof.trips || []).filter(t => !mine.some(m => m.id === t.id) && !trash.some(x => x.id === t.id))];
  localStorage.setItem('joinedTrips', JSON.stringify(merged));
  for (const [id, name] of Object.entries(prof.names || {})) if (!local.me(id) && name) localStorage.setItem('me:' + id, name);
  if (!given) await store.saveProfile({ trips: local.trips(), names: local.names(), trash: local.trash() });
}
let unwatchProfile = () => {};
function startProfileWatch() {
  unwatchProfile();
  unwatchProfile = store.watchProfile(prof => {
    const before = JSON.stringify(local.trips());
    pullProfile(prof);
    if (state.page === 'home' && JSON.stringify(local.trips()) !== before) showHome();
  });
}

async function signIn() {
  try {
    await store.googleSignIn();
    await pullProfile();
    startProfileWatch();
    toast('已登入，換手機用同一個 Google 帳號登入就能找回旅程');
  } catch (e) {
    console.error(e);
    if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return;
    const msg = e.code === 'auth/operation-not-allowed' ? 'Firebase 還沒開啟 Google 登入'
      : e.code === 'auth/unauthorized-domain' ? '這個網址還沒加進 Firebase 的授權網域'
      : e.code === 'auth/popup-blocked' ? '瀏覽器擋住了登入視窗，請允許彈出視窗後再試'
      : (e.code || e.message);
    toast('登入失敗：' + msg);
  }
  if (state.page === 'home') showHome();
}

async function signOutGoogle() {
  if (!confirm('登出後，這支手機上的旅程列表會清掉（旅程本身不會刪除，重新登入就會回來）。確定要登出嗎？')) return;
  unwatchProfile(); unwatchProfile = () => {};
  await store.googleSignOut();
  local.clear();
  showHome();
}

/* ---------- 狀態 ---------- */
const state = { page: '', id: null, data: null, tab: 'plan', day: null, prepList: 'todo', diaryView: 'today', diaryScope: 'shared', bookTab: 'move', planView: 'list', mapStop: null, readonly: false, unwatch: null, pendingRender: false };
const info = () => state.data.info;
const me = () => local.me(state.id);
const itemsOf = kind => state.data.items.filter(i => i.kind === kind).sort((a, b) => (a.created || 0) - (b.created || 0));

const DEFAULT_PACKING = {
  '證件': ['護照', '機票 / 車票', '信用卡', '現金', '旅遊保險'],
  '電子用品': ['手機充電器', '行動電源', '轉接頭', '耳機'],
  '衣物': ['換洗衣物', '睡衣', '外套', '好走的鞋'],
  '盥洗': ['牙刷牙膏', '洗面乳', '保養品', '毛巾'],
  '藥品': ['常備藥', 'OK 繃'],
};

// 行前待辦：出發前要「做」的事（不是要帶的東西）
const DEFAULT_TODO = {
  '證件與保險': ['確認護照效期（6 個月以上）', '辦旅遊平安險', '填 Visit Japan Web'],
  '錢與網路': ['換外幣', '開通信用卡海外刷卡', '買網卡 / eSIM'],
  '交通與住宿': ['線上報到 / 選位', '確認住宿訂單', '買交通票券'],
  '出門前': ['確認天氣', '倒垃圾、關電源', '告訴家人行程'],
};
const listOf = it => it.list === 'todo' ? 'todo' : 'pack';
const seedItems = (template, list, owner = '') => {
  let order = 0;
  return Object.entries(template).flatMap(([category, names]) =>
    names.map(name => ({ kind: 'pack', list, name, category, done: false, who: '', ...(owner ? { owner } : {}), created: Date.now() + order++ })));
};

/* ---------- 對話框 ---------- */
function openDialog({ title, body, onOk, onDelete, okText = '儲存', cancel = true }) {
  const dlg = $('#dialog');
  $('#dialogTitle').textContent = title;
  $('#dialogBody').innerHTML = body;
  $('#dialogOk').textContent = okText;
  $('#dialogCancel').hidden = $('#dialogClose').hidden = !cancel;
  $('#dialogClose').onclick = () => dlg.close('cancel');
  const del = $('#dialogDelete');
  del.hidden = !onDelete;
  del.onclick = async () => {
    if (confirm('確定要刪除嗎？')) { dlg.close('cancel'); await onDelete(); }
  };
  dlg.onclose = async () => {
    if (dlg.returnValue === 'ok' && onOk) await onOk(new FormData($('#dialogForm')));
  };
  dlg.oncancel = e => { if (!cancel) e.preventDefault(); };
  dlg.returnValue = '';
  dlg.showModal();
  const first = $('#dialogBody').querySelector('input:not([type=radio]), textarea, select');
  if (first) first.focus();
}

/* ---------- 介面配色（每台裝置自己選） ---------- */
const THEMES = [
  { key: 'forest', name: '森林綠', color: '#5E8C61', sun: '#E9A94B', bg: '#F7F3E8' },
  { key: 'coral', name: '珊瑚奶茶', color: '#CB8771', sun: '#D6AE5E', bg: '#F6F1EE' },
];
const currentTheme = () => { try { return localStorage.getItem('theme') || 'forest'; } catch { return 'forest'; } };
function setTheme(key) {
  const t = THEMES.find(x => x.key === key) || THEMES[0];
  try { localStorage.setItem('theme', t.key); } catch {}
  if (t.key === 'forest') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t.key;
  const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.content = t.color;
}
const themePicker = () => `<div class="theme-pick">${THEMES.map(t => `
  <button type="button" data-theme-key="${t.key}" class="${t.key === currentTheme() ? 'on' : ''}">
    <span class="sw" style="background:${t.color}"><i style="background:${t.sun}"></i></span>${t.name}</button>`).join('')}</div>`;
function bindThemePicker(root) {
  root.querySelectorAll('[data-theme-key]').forEach(b => b.onclick = () => {
    setTheme(b.dataset.themeKey);
    root.querySelectorAll('[data-theme-key]').forEach(x => x.classList.toggle('on', x === b));
  });
}

/* ---------- 左側選單：帳號＋介面配色 ---------- */
const myAvatar = () => { try { return localStorage.getItem('avatar') || ''; } catch { return ''; } };
// 頭貼：有自己上傳的照片就用照片，不然顯示名字的第一個字
function avatarHtml(acct, cls = '') {
  const pic = myAvatar();
  if (pic) return `<span class="avatar ${cls}"><img src="${esc(pic)}" alt="" /></span>`;
  const ch = acct ? Array.from((acct.name || acct.email || '?').trim())[0].toUpperCase() : '';
  return `<span class="avatar ${cls}">${ch ? `<b>${esc(ch)}</b>` : ico('person')}</span>`;
}
function openDrawer() { renderDrawer(); $('#drawer').classList.add('open'); $('#drawerMask').hidden = false; }
function closeDrawer() { const d = $('#drawer'); if (d) d.classList.remove('open'); const m = $('#drawerMask'); if (m) m.hidden = true; }
function renderDrawer() {
  const acct = store.account();
  const pic = myAvatar();
  $('#drawerBody').innerHTML = `
    <div class="drawer-acct">
      ${acct ? `
        <button type="button" class="avatar-edit" id="avatarBtn" aria-label="更換頭貼">${avatarHtml(acct, 'big')}<i class="cam">${ico('camera')}</i></button>
        <strong>${esc(acct.name || 'Google 帳號')}</strong>
        <small>${esc(acct.email)}</small>
        <small class="sync">旅程會同步到這個帳號</small>
        <div class="avatar-acts">
          <button type="button" class="link" id="avatarUp">${pic ? '換一張頭貼' : '上傳頭貼'}</button>
          ${pic ? '<button type="button" class="link" id="avatarReset">改回名字</button>' : ''}
        </div>
        <button type="button" class="drawer-out" id="signOutBtn">登出</button>`
      : `
        ${avatarHtml(null, 'big')}
        <strong>尚未登入</strong>
        <small>登入 Google 後，換手機也能找回你的旅程</small>
        <button type="button" class="primary" id="signInBtn">用 Google 登入</button>`}
    </div>
    <div class="drawer-sec"><h3>介面配色</h3>${themePicker()}<p class="hint">只影響這台裝置</p></div>
    <input type="file" accept="image/*" id="avatarFile" hidden />`;
  const body = $('#drawerBody');
  bindThemePicker(body);
  const si = $('#signInBtn'); if (si) si.onclick = () => { closeDrawer(); signIn(); };
  const so = $('#signOutBtn'); if (so) so.onclick = () => { closeDrawer(); signOutGoogle(); };
  const file = $('#avatarFile');
  [$('#avatarBtn'), $('#avatarUp')].forEach(b => b && (b.onclick = () => file.click()));
  file.onchange = async () => {
    const f = file.files[0]; if (!f) return;
    try { await saveAvatar(await squareAvatar(f)); toast('頭貼換好了'); }
    catch (e) { console.error(e); toast('頭貼上傳失敗：' + (e.code || e.message)); }
  };
  const rs = $('#avatarReset'); if (rs) rs.onclick = async () => { await saveAvatar(''); toast('已改回名字頭貼'); };
}
async function saveAvatar(dataUrl) {
  if (dataUrl) localStorage.setItem('avatar', dataUrl); else localStorage.removeItem('avatar');
  localStorage.removeItem('avatarSmall');
  renderDrawer();
  await store.saveProfile({ avatar: dataUrl });
  // 換頭貼後，每一趟旅程裡的頭貼也跟著換（旅伴在留言、記帳看到的）
  const small = await smallAvatar();
  await Promise.all(local.trips().filter(t => local.me(t.id)).map(t =>
    store.updateTrip(t.id, { [`avatars.${whoKey(local.me(t.id))}`]: small }).catch(e => console.warn('avatar sync', e))));
}
// 旅程裡用的小頭貼（96px，給旅伴看的，不讓旅程資料變太大）
async function smallAvatar() {
  const big = myAvatar(); if (!big) return '';
  const cached = localStorage.getItem('avatarSmall'); if (cached) return cached;
  const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = big; });
  const c = document.createElement('canvas'); c.width = c.height = 96;
  c.getContext('2d').drawImage(img, 0, 0, 96, 96);
  const out = c.toDataURL('image/jpeg', 0.8);
  try { localStorage.setItem('avatarSmall', out); } catch {}
  return out;
}
// 打開旅程時：旅程裡我的頭貼跟帳號不一樣就更新（例如在別台手機換過）
async function syncTripAvatar(id) {
  const name = local.me(id); if (!name || state.readonly) return;
  const small = await smallAvatar().catch(() => '');
  const k = whoKey(name);
  if ((state.data?.info?.avatars?.[k] || '') === small) return;
  if (!small && !state.data?.info?.avatars?.[k]) return;
  await store.updateTrip(id, { [`avatars.${k}`]: small }).catch(e => console.warn('avatar sync', e));
}
// 裁成正方形、縮成 256px，存進帳號資料（很小，免費方案也沒問題）
async function squareAvatar(file) {
  const img = await new Promise((resolve, reject) => {
    const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = URL.createObjectURL(file);
  });
  const side = Math.min(img.width, img.height), size = 256;
  const c = document.createElement('canvas'); c.width = c.height = size;
  c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
  URL.revokeObjectURL(img.src);
  return c.toDataURL('image/jpeg', 0.82);
}

/* ---------- 首頁「旅行日記」：整合所有旅程的日記日曆 ---------- */
let pendingOpen = null;
let journalScope = 'shared';
let journalCache = null;
async function showJournal() {
  if (state.unwatch) state.unwatch();
  Object.assign(state, { page: 'journal', id: null, data: null, unwatch: null });
  $('#title').textContent = '旅行日記';
  $('#settingsBtn').hidden = $('#shareBtn').hidden = $('#tabs').hidden = true;
  $('#backBtn').hidden = false; $('#menuBtn').hidden = true; closeDrawer();
  const trips = local.trips();
  if (!journalCache) $('#view').innerHTML = '<p class="empty">整理日記中…</p>';
  else renderJournal(trips, journalCache);
  try {
    journalCache = await store.loadJournal(trips.map(t => t.id));
    if (state.page === 'journal') renderJournal(trips, journalCache);
  } catch (e) { console.error(e); $('#view').innerHTML = `<section><p class="empty">讀不到日記（${esc(e.code || e.message)}）</p></section>`; }
}
function renderJournal(trips, data) {
  const mine = journalScope === 'mine';
  // 每趟旅程、每一天：片段＋日記文字
  const days = [];
  for (const t of trips.slice().sort((a, b) => (b.start || '').localeCompare(a.start || ''))) {
    const d = data.find(x => x.id === t.id); if (!d) continue;
    const clips = mine ? d.privClips : d.photos;
    const tripDays = dateList(t.start, t.end);
    for (const day of tripDays) {
      const cs = clips.filter(c => c.day === day).sort((a, b) => clipTime(a).localeCompare(clipTime(b)));
      const texts = mine ? [d.privNotes[day]?.text].filter(Boolean)
        : Object.entries(d.diary[day]?.entries || {}).filter(([, e]) => e.text).sort(([a], [b]) => (b === local.me(t.id)) - (a === local.me(t.id))).map(([w, e]) => `${w}：${e.text}`);
      if (!cs.length && !texts.length) continue;
      days.push({ trip: t, day, n: tripDays.indexOf(day) + 1, clips: cs, texts, cover: cs.map(clipCover).find(Boolean) || '' });
    }
  }
  const byDate = {};
  for (const x of days) (byDate[x.day] ||= []).push(x);
  const months = [...new Set(days.map(x => x.day.slice(0, 7)))].sort().reverse();
  const tripCount = new Set(days.map(x => x.trip.id)).size;
  const clipCount = days.reduce((s, x) => s + x.clips.length, 0);
  $('#view').innerHTML = `
    <section class="moments journal">
      <div class="diary-head"><div class="segmented">
        <button data-js="shared" class="${mine ? '' : 'active'}">${ico('person')} 共編日記</button>
        <button data-js="mine" class="${mine ? 'active' : ''}">${ico('book')} 我的日記</button>
      </div></div>
      ${days.length ? `<p class="j-sum"><b>${tripCount}</b> 趟旅程・<b>${days.length}</b> 天・<b>${clipCount}</b> 個片段</p>` : ''}
      ${months.map(m => {
        const [y, mo] = m.split('-').map(Number);
        const first = new Date(y, mo - 1, 1).getDay();
        const count = new Date(y, mo, 0).getDate();
        return `
        <h2 class="cal-title">${y} 年 ${mo} 月</h2>
        <div class="cal">${'日一二三四五六'.split('').map(w => `<div class="w">${w}</div>`).join('')}
          ${'<div></div>'.repeat(first)}
          ${Array.from({ length: count }, (_, i) => {
            const d = `${m}-${String(i + 1).padStart(2, '0')}`;
            const hit = byDate[d] || [];
            const cover = hit.map(x => x.cover).find(Boolean);
            const n = hit.reduce((s, x) => s + x.clips.length, 0);
            return `<div class="d ${hit.length ? 'trip' : ''} ${cover ? 'has' : ''}" ${hit.length ? `data-jgo="${esc(hit[0].trip.id)}|${d}"` : ''}>
              ${cover ? `<img src="${cover}" alt="" loading="lazy" />` : ''}<span>${i + 1}</span>${n ? `<span class="n">${n}</span>` : hit.length ? `<span class="n">${ico('edit')}</span>` : ''}</div>`;
          }).join('')}
        </div>`;
      }).join('')}
      <div class="recap-list">
        ${days.length ? [...new Set(days.map(x => x.trip.id))].map(id => {
          const list = days.filter(x => x.trip.id === id); const t = list[0].trip;
          return `<h4 class="trip-group">${esc(t.name)}<small>${esc(t.start)} ～ ${esc(t.end)}</small></h4>
          ${list.map(x => `<div class="row-card" data-jgo="${esc(id)}|${x.day}">${x.cover ? `<img src="${x.cover}" alt="" />` : '<span class="ph-empty"></span>'}
            <div><b>Day ${x.n}・${fmtDay(x.day)}</b><small>${[x.clips.length ? `${x.clips.length} 個片段` : '', x.texts[0] ? esc(x.texts[0].slice(0, 40)) : ''].filter(Boolean).join('・')}</small></div>
            <span class="j-go">›</span></div>`).join('')}`;
        }).join('') : `<p class="empty">${mine ? '我的日記還是空的。' : '還沒有日記。'}到旅程的「日記」記錄此刻，就會出現在這裡。</p>`}
      </div>
    </section>`;
  document.querySelectorAll('[data-js]').forEach(b => b.onclick = () => { journalScope = b.dataset.js; renderJournal(trips, data); });
  document.querySelectorAll('[data-jgo]').forEach(el => el.onclick = () => {
    const [id, day] = el.dataset.jgo.split('|');
    pendingOpen = { id, day, scope: journalScope };
    go(id);
  });
}

/* ---------- 首頁 ---------- */
function showHome() {
  if (state.unwatch) state.unwatch();
  Object.assign(state, { page: 'home', id: null, data: null, unwatch: null });
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  $('#title').textContent = '旅行手帳';
  $('#backBtn').hidden = $('#settingsBtn').hidden = $('#shareBtn').hidden = $('#tabs').hidden = true;
  $('#menuBtn').hidden = false;
  // 分「準備啟程」（還沒結束）和「已完結」；兩區都依出發日排，日期越近的越下面
  const now = today();
  const trips = local.trips().slice().sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  const upcoming = trips.filter(t => (t.end || t.start || now) >= now);
  const done = trips.filter(t => (t.end || t.start || now) < now);
  const tripRow = t => `
          <li class="trip-row"><button class="trip-swipe-del" data-del="${esc(t.id)}">${ico('trash')}<span>移到垃圾桶</span></button>
            <button class="trip-card" data-id="${esc(t.id)}">
            <strong>${esc(t.name)}</strong>
            <span>${esc(t.start)} ～ ${esc(t.end)}</span>
            <i class="trip-edit" role="button" aria-label="編輯名稱" data-edit="${esc(t.id)}">${ico('edit')}</i>
          </button></li>`;
  const tripGroup = (label, list) => list.length ? `<h4 class="trip-group">${label}<small>${list.length}</small></h4>
      <ul class="trip-list">${list.map(tripRow).join('')}</ul>` : '';
  $('#view').innerHTML = `
    <section class="home">
      ${trips.length ? '' : '<p class="empty">還沒有旅程。建立一趟新旅行，或打開旅伴傳給你的分享連結。</p>'}
      ${trips.length || local.trash().length ? `<div class="list-head"><h3>我的旅程</h3>
        <button id="tripTrashBtn" class="trash-mini" aria-label="垃圾桶">${ico('trash')}${local.trash().length ? `<b>${local.trash().length}</b>` : ''}</button></div>` : ''}
      ${tripGroup('準備啟程', upcoming)}
      ${tripGroup('已完結', done)}
      ${trips.length ? '<p class="hint swipe-hint">旅程卡往左滑可以移到垃圾桶</p>' : ''}
      <div class="row"><button class="primary" id="newTrip">＋ 新旅程</button></div>
      ${trips.length ? `<button class="journal-card" id="journalBtn">
        <span class="j-ico">${ico('calendar')}</span>
        <span><b>旅行日記</b><small>每一趟旅程的日記和片段，都整理在這本日曆裡</small></span>
        <span class="j-go">›</span>
      </button>` : ''}
    </section>`;
  $('#view').querySelectorAll('.trip-card').forEach(b => b.onclick = () => go(b.dataset.id));
  bindSwipe($('#view'), id => {
    const t = trips.find(x => x.id === id); if (!t) return;
    local.toTrash(t); showHome(); toast(`已把「${t.name}」移到垃圾桶`);
  });
  $('#view').querySelectorAll('[data-edit]').forEach(el => el.onclick = e => {
    e.stopPropagation(); const t = trips.find(x => x.id === el.dataset.edit); if (t) renameTrip(t);
  });
  const tb = $('#tripTrashBtn'); if (tb) tb.onclick = showTripTrash;
  $('#newTrip').onclick = newTrip;
  const jb = $('#journalBtn'); if (jb) jb.onclick = () => pushPage('#journal');
  renderDrawer();
}

function go(id) { pushPage('#t=' + id); }

function newTrip() {
  openDialog({
    title: '新旅程',
    okText: '建立',
    body: tripFields({ name: '', start: '', end: '', currency: 'TWD' }) + `
      <label>你的名字<input name="me" required placeholder="旅伴會看到這個名字" /></label>`,
    onOk: async fd => {
      const t = readTripFields(fd);
      const name = fd.get('me').trim();
      t.members = [name];
      const items = [...seedItems(DEFAULT_TODO, 'todo', name), ...seedItems(DEFAULT_PACKING, 'pack', name)];
      try {
        const id = await store.createTrip(t, items);
        local.setMe(id, name);
        local.remember(id, t.name, t.start, t.end);
        go(id);
      } catch (e) { console.error(e); toast('建立失敗：' + (e.code || e.message)); }
    },
  });
  bindRangePicker($('#dialogBody'));
}

/* 日曆區間選擇（像訂機票）：點第一下是出發日，第二下是回程日 */
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function rangePicker(start, end) {
  return `<div class="range-pick" data-month="${(start || today()).slice(0, 7)}">
    <div class="rp-sum"></div>
    <div class="rp-head"><button type="button" class="rp-nav" data-rp="-1" aria-label="上個月">‹</button><strong></strong><button type="button" class="rp-nav" data-rp="1" aria-label="下個月">›</button></div>
    <div class="rp-grid"></div>
    <input name="start" class="rp-val" required value="${esc(start || '')}" tabindex="-1" aria-label="出發日" />
    <input name="end" class="rp-val" required value="${esc(end || '')}" tabindex="-1" aria-label="回程日" />
  </div>`;
}
function bindRangePicker(root) {
  const el = root.querySelector('.range-pick'); if (!el) return;
  const sIn = el.querySelector('[name=start]'), eIn = el.querySelector('[name=end]');
  const md = v => { const d = new Date(v + 'T00:00'); return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`; };
  let picking = 'start';
  const draw = () => {
    const [y, m] = el.dataset.month.split('-').map(Number);
    el.querySelector('.rp-head strong').textContent = `${y} 年 ${m} 月`;
    const first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate();
    const s = sIn.value, e = eIn.value, now = today();
    let html = WD.map(w => `<span class="rp-wd">${w}</span>`).join('') + '<span></span>'.repeat(first.getDay());
    for (let d = 1; d <= days; d++) {
      const v = ymd(new Date(y, m - 1, d));
      const cls = [v === s && 'start', v === e && 'end', s && e && v > s && v < e && 'in', v === now && 'today', v < now && 'past'].filter(Boolean).join(' ');
      html += `<button type="button" class="rp-day ${cls}" data-d="${v}">${d}</button>`;
    }
    el.querySelector('.rp-grid').innerHTML = html;
    const n = s && e ? Math.round((new Date(e) - new Date(s)) / 864e5) + 1 : 0;
    el.querySelector('.rp-sum').innerHTML = s
      ? `<b>${md(s)}</b><i>→</i><b>${e ? md(e) : '點回程日'}</b>${n ? `<small>${n} 天 ${n - 1} 夜</small>` : ''}`
      : '<span>在日曆上點出發日，再點回程日</span>';
    el.querySelectorAll('.rp-day').forEach(b => b.onclick = () => {
      const v = b.dataset.d;
      if (picking === 'start' || v < sIn.value) { sIn.value = v; eIn.value = ''; picking = 'end'; }
      else { eIn.value = v; picking = 'start'; }
      draw();
    });
  };
  el.querySelectorAll('[data-rp]').forEach(b => b.onclick = () => {
    const [y, m] = el.dataset.month.split('-').map(Number);
    el.dataset.month = ymd(new Date(y, m - 1 + Number(b.dataset.rp), 1)).slice(0, 7); draw();
  });
  draw();
}

function tripFields(t) {
  return `
    <label>旅程名稱<input name="name" required value="${esc(t.name)}" placeholder="例如：東京五日遊" /></label>
    ${rangePicker(t.start, t.end)}
    <label>主要幣別（分帳、結清用這個幣別算）<select name="currency">${CURRENCIES.map(c =>
      `<option ${c === (t.currency || 'TWD').toUpperCase() ? 'selected' : ''}>${c}</option>`).join('')}</select></label>`;
}
/* 首頁直接改旅程名稱與日期（全團同步） */
function renameTrip(t) {
  openDialog({
    title: '編輯旅程',
    okText: '儲存',
    body: `
      <label>旅程名稱<input name="name" required maxlength="40" value="${esc(t.name)}" /></label>
      ${rangePicker(t.start, t.end)}
      <p class="hint">旅伴打開這趟旅程時也會看到新的名稱和日期。</p>`,
    onOk: async fd => {
      const start = fd.get('start'), end = fd.get('end') < start ? start : fd.get('end');
      const data = { name: fd.get('name').trim() || t.name, start, end };
      local.rename(t.id, data); showHome();
      await safely(store.updateTrip(t.id, data));
      toast('已更新');
    },
  });
  bindRangePicker($('#dialogBody'));
}

function readTripFields(fd) {
  const start = fd.get('start');
  const end = fd.get('end') < start ? start : fd.get('end');
  return { name: fd.get('name').trim(), start, end, currency: fd.get('currency').trim().toUpperCase() };
}

/* ---------- 打開旅程 ---------- */
async function openTrip(id, readonly = false) {
  if (state.id === id && state.readonly === readonly) return;
  if (state.unwatch) state.unwatch();
  // 等第一筆資料（通常從手機快取，很快）再滑進來，避免先滑進「載入中…」再閃一下；最多等 300ms
  let ready; const loaded = new Promise(r => { ready = r; });
  Object.assign(state, { page: 'trip', id, data: null, tab: readonly ? 'recap' : 'plan', day: null, readonly });
  $('#view').innerHTML = '<p class="empty">載入中…</p>';
  $('#backBtn').hidden = false; $('#menuBtn').hidden = true; closeDrawer();
  state.unwatch = store.watchTrip(id, data => {
    if (state.id !== id) return;
    if (!data.info) {
      local.forget(id);
      $('#view').innerHTML = '<section><p class="empty">找不到這趟旅程，可能已被刪除，或連結不完整。</p></section>';
      return;
    }
    const first = !state.data;
    state.data = data;
    if (!readonly) local.remember(id, data.info.name, data.info.start, data.info.end);
    if (first) {
      const days = dateList(data.info.start, data.info.end);
      state.day = days.includes(today()) ? today() : days[0];
      // 從首頁「旅行日記」點進來：直接開那一天的日記
      if (pendingOpen && pendingOpen.id === id) {
        if (days.includes(pendingOpen.day)) state.day = pendingOpen.day;
        Object.assign(state, { tab: 'diary', diaryView: 'today', diaryScope: pendingOpen.scope });
      }
      pendingOpen = null;
      syncTripAvatar(id);
    }
    scheduleRender();
    ready();
    if (!readonly && !data.info.members.includes(me())) askWhoAmI();
  }, err => {
    console.error(err);
    $('#view').innerHTML = `<section><p class="empty">無法讀取旅程（${esc(err.code || err.message)}）</p></section>`;
    ready();
  });
  return Promise.race([loaded, new Promise(r => setTimeout(r, 300))]);
}

function askWhoAmI() {
  if ($('#dialog').open) return;
  const members = info().members;
  openDialog({
    title: `加入「${info().name}」`,
    okText: '開始使用',
    cancel: false,
    body: `
      <p class="hint">你是哪一位旅伴？記帳和日記會用這個名字。</p>
      ${members.map((m, i) => `<label class="check"><input type="radio" name="pick" value="${esc(m)}" ${i === 0 ? '' : ''} />${esc(m)}</label>`).join('')}
      <label>不在名單上？輸入你的名字<input name="newName" placeholder="新旅伴名字" /></label>`,
    onOk: async fd => {
      const name = (fd.get('newName') || '').trim() || fd.get('pick');
      if (!name) return askWhoAmI();
      local.setMe(state.id, name); syncTripAvatar(state.id);
      if (!members.includes(name)) await safely(store.addMember(state.id, name));
      scheduleRender();
    },
  });
}

// 有人正在輸入時先不要重畫，避免游標跳掉
function scheduleRender() {
  const a = document.activeElement;
  if (a && $('#view').contains(a) && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'checkbox' && a.type !== 'file'))) {
    state.pendingRender = true;
    return;
  }
  state.pendingRender = false;
  render();
}
document.addEventListener('focusout', () => setTimeout(() => { if (state.pendingRender) scheduleRender(); }, 0));

function render() {
  if (!state.data) return;
  const t = info();
  $('#title').textContent = t.name;
  $('#backBtn').hidden = state.readonly; $('#menuBtn').hidden = true; closeDrawer();
  $('#settingsBtn').hidden = $('#shareBtn').hidden = $('#tabs').hidden = state.readonly;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  const y = window.scrollY;
  ({ plan: renderPlan, money: renderMoney, pack: renderPack, book: renderBookings, diary: renderDiary, recap: renderRecap })[state.tab]();
  window.scrollTo(0, y);
  refreshThread();
}

function dayStrip() {
  const days = dateList(info().start, info().end);
  if (!days.includes(state.day)) state.day = days[0];
  return `<div class="day-strip">${days.map((d, i) => `
    <button data-day="${d}" class="${d === state.day ? 'active' : ''}">
      <small>Day ${i + 1}</small>${fmtDay(d)}
    </button>`).join('')}</div>`;
}
function bindDayStrip() {
  document.querySelectorAll('.day-strip button').forEach(b => b.onclick = () => { state.day = b.dataset.day; render(); });
  const active = document.querySelector('.day-strip .active');
  if (active) active.parentElement.scrollLeft = active.offsetLeft - active.parentElement.clientWidth / 2 + active.clientWidth / 2;
}

/* 旅程卡左滑露出「移到垃圾桶」 */
function bindSwipe(root, onDelete) {
  const OPEN = 104;
  root.querySelectorAll('.trip-row').forEach(row => {
    const card = row.querySelector('.trip-card');
    let x0 = 0, y0 = 0, dx = 0, base = 0, drag = false, decided = false, horiz = false;
    const set = (v, anim) => { card.style.transition = anim ? 'transform .2s' : 'none'; card.style.transform = `translateX(${v}px)`; };
    const closeOthers = () => root.querySelectorAll('.trip-row.open').forEach(r => { if (r !== row) { r.classList.remove('open'); r.querySelector('.trip-card').style.transform = ''; } });
    card.addEventListener('pointerdown', e => { drag = true; decided = false; horiz = false; x0 = e.clientX; y0 = e.clientY; dx = 0; base = row.classList.contains('open') ? -OPEN : 0; });
    card.addEventListener('pointermove', e => {
      if (!drag) return;
      const mx = e.clientX - x0, my = e.clientY - y0;
      if (!decided && (Math.abs(mx) > 8 || Math.abs(my) > 8)) { decided = true; horiz = Math.abs(mx) > Math.abs(my); if (horiz) { card.setPointerCapture(e.pointerId); closeOthers(); } }
      if (!horiz) return;
      dx = mx; set(Math.min(0, Math.max(-OPEN - 30, base + dx)));
    });
    const end = () => {
      if (!drag) return; drag = false;
      if (!horiz) return;
      const open = base + dx < -OPEN / 2;
      row.classList.toggle('open', open); set(open ? -OPEN : 0, true);
      card.dataset.swiped = '1'; setTimeout(() => { delete card.dataset.swiped; }, 50);
    };
    card.addEventListener('pointerup', end); card.addEventListener('pointercancel', end);
    card.addEventListener('click', e => {
      if (card.dataset.swiped || row.classList.contains('open')) { e.stopImmediatePropagation(); e.preventDefault(); if (!card.dataset.swiped) { row.classList.remove('open'); set(0, true); } }
    }, true);
    row.querySelector('.trip-swipe-del').onclick = () => onDelete(row.querySelector('.trip-swipe-del').dataset.del);
  });
}

/* 垃圾桶的「刪除」：按一下變成紅色「確定刪除？」，3 秒內再按一次才真的刪 */
function bindTwoTap(btn, run) {
  let timer = null;
  btn.onclick = async () => {
    if (!btn.classList.contains('arm')) {
      btn.classList.add('arm'); btn.textContent = '確定刪除？';
      timer = setTimeout(() => { btn.classList.remove('arm'); btn.textContent = '刪除'; }, 3000);
      return;
    }
    clearTimeout(timer); btn.disabled = true;
    await run();
  };
}

/* 首頁垃圾桶：被移除的旅程（資料都還在，可以還原） */
function showTripTrash() {
  const list = local.trash();
  openDialog({
    title: '垃圾桶',
    okText: '關閉',
    body: list.length ? `<p class="hint" style="margin:0">按「還原」會回到你的旅程列表。按「刪除」只會從你的帳號拿掉，旅伴那邊的旅程不受影響。</p>
      <ul class="trash-list">${list.map(t => `<li><div><strong>${esc(t.name)}</strong><small>${esc(t.start)} ～ ${esc(t.end)}・${new Date(t.removed).getMonth() + 1}/${new Date(t.removed).getDate()} 移除</small></div>
        <span class="trash-acts"><button type="button" class="del" data-drop="${esc(t.id)}">刪除</button><button type="button" data-restore="${esc(t.id)}">還原</button></span></li>`).join('')}</ul>` : '<p class="empty">垃圾桶是空的</p>',
  });
  $('#dialogCancel').hidden = true;
  document.querySelectorAll('#dialogBody [data-restore]').forEach(b => b.onclick = () => {
    local.restore(b.dataset.restore); $('#dialog').close('cancel'); showHome(); toast('已還原');
  });
  document.querySelectorAll('#dialogBody [data-drop]').forEach(b => bindTwoTap(b, () => {
    local.dropTrash(b.dataset.drop); b.closest('li').remove(); showHome(); toast('已刪除');
    if (!document.querySelector('#dialogBody .trash-list li')) $('#dialogBody').innerHTML = '<p class="empty">垃圾桶是空的</p>';
  }));
}

/* 旅程內的垃圾桶：刪掉的行程、記帳、清單、訂位、片段 */
const TRASH_KIND = { plan: '行程', expense: '記帳', pack: '準備清單', booking: '訂位', poll: '投票' };
function showItemTrash() {
  const items = (state.data.trashItems || []).map(x => ({ src: 'item', id: x.id, at: x.deleted, kind: TRASH_KIND[x.kind] || '項目',
    name: x.title || x.name || x.question || x.flightNo || [x.from, x.to].filter(Boolean).join(' → ') || '（未命名）', sub: [x.day || x.date, x.amount ? money(x.amount, x.currency || '') : ''].filter(Boolean).join('・') }));
  const photos = (state.data.trashPhotos || []).map(x => ({ src: 'photo', id: x.id, at: x.deleted, kind: x.type === 'video' ? '影片' : '照片',
    name: x.caption || (x.type === 'video' ? '影片片段' : '照片'), sub: [x.day, x.by].filter(Boolean).join('・'), thumb: x.type === 'video' ? x.poster : x.src }));
  const all = [...items, ...photos].sort((a, b) => b.at - a.at);
  openDialog({
    title: '這趟旅程的垃圾桶',
    okText: '關閉',
    body: all.length ? `<p class="hint" style="margin:0">刪掉的東西會先放在這裡，全部旅伴都看得到。按「還原」放回原處；按「刪除」會永久刪掉，所有人都救不回來。</p>
      <ul class="trash-list">${all.map(x => `<li>${x.thumb ? `<img src="${x.thumb}" alt="" />` : `<span class="tk">${x.kind}</span>`}
        <div><strong>${esc(x.name)}</strong><small>${x.thumb ? x.kind + '・' : ''}${esc(x.sub)}${x.sub ? '・' : ''}${new Date(x.at).getMonth() + 1}/${new Date(x.at).getDate()} 刪除</small></div>
        <span class="trash-acts"><button type="button" class="del" data-p="${x.src}:${x.id}">刪除</button><button type="button" data-r="${x.src}:${x.id}">還原</button></span></li>`).join('')}</ul>` : '<p class="empty">垃圾桶是空的</p>',
  });
  $('#dialogCancel').hidden = true;
  document.querySelectorAll('#dialogBody [data-r]').forEach(b => b.onclick = async () => {
    const [src, id] = b.dataset.r.split(':');
    b.disabled = true;
    await safely(src === 'item' ? store.restoreItem(state.id, id) : store.restorePhoto(state.id, id));
    b.closest('li').remove(); toast('已還原');
  });
  document.querySelectorAll('#dialogBody [data-p]').forEach(b => bindTwoTap(b, async () => {
    const [src, id] = b.dataset.p.split(':');
    await safely(src === 'item' ? store.purgeItem(state.id, id) : store.purgePhoto(state.id, id));
    b.closest('li').remove(); toast('已永久刪除');
    if (!document.querySelector('#dialogBody .trash-list li')) $('#dialogBody').innerHTML = '<p class="empty">垃圾桶是空的</p>';
  }));
}

/* ---------- 旅程設定與分享 ---------- */
function editTrip() {
  const t = info();
  openDialog({
    title: '旅程設定',
    body: tripFields(t) + `
      <label>旅伴（每行一位）<textarea name="members" rows="4">${esc(t.members.join('\n'))}</textarea></label>
      <p class="hint">你目前是「${esc(me())}」。<button type="button" id="switchMe" class="link">換人</button></p>
      <label>介面配色（只影響這台裝置）</label>${themePicker()}
      <button type="button" id="itemTrashBtn" class="trash-entry">${ico('trash')}<span>這趟旅程的垃圾桶</span><em>${(state.data.trashItems || []).length + (state.data.trashPhotos || []).length} 項 ›</em></button>`,
    onDelete: async () => {
      local.toTrash({ id: state.id, name: t.name, start: t.start, end: t.end });
      navigate('back', showHome); toast(`已把「${t.name}」移到垃圾桶，可以從首頁的垃圾桶還原`);
    },
    onOk: async fd => {
      const data = readTripFields(fd);
      data.members = [...new Set(fd.get('members').split('\n').map(s => s.trim()).filter(Boolean))];
      if (!data.members.length) data.members = t.members;
      await safely(store.updateTrip(state.id, data));
    },
  });
  $('#switchMe').onclick = () => { $('#dialog').close('cancel'); local.setMe(state.id, ''); askWhoAmI(); };
  bindThemePicker($('#dialogBody'));
  bindRangePicker($('#dialogBody'));
  $('#itemTrashBtn').onclick = () => { $('#dialog').close('cancel'); showItemTrash(); };
  $('#dialogDelete').textContent = '移到垃圾桶';
}

async function share() {
  const url = location.origin + location.pathname + location.search + '#t=' + state.id;
  const text = `一起編輯「${info().name}」的行程、記帳和日記：`;
  if (navigator.share) {
    try { await navigator.share({ title: info().name, text, url }); return; } catch { /* 使用者取消就改用複製 */ }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('已複製分享連結，傳給旅伴就能一起編輯');
  } catch {
    prompt('複製這個連結傳給旅伴：', url);
  }
}

/* ---------- 每日行程 ---------- */
// 行程的 Google 地圖：有貼連結就用連結，沒有就用地點名稱搜尋
const isUrl = v => /^https?:\/\//i.test(v || '');
function gmapOpen(it) {
  if (isUrl(it.mapUrl)) return it.mapUrl;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(it.place)}`;
}
function gmapEmbed(it) {
  const at = (it.mapUrl || '').match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || (it.mapUrl || '').match(/[?&](?:q|query|ll)=(-?\d+\.\d+),(-?\d+\.\d+)/);
  const q = at ? `${at[1]},${at[2]}` : it.place;
  return `https://www.google.com/maps?q=${encodeURIComponent(q)}&z=15&hl=zh-TW&output=embed`;
}
function gmapRoute(stops) {
  const names = stops.map(s => s.place);
  if (names.length === 1) return gmapOpen(stops[0]);
  const u = new URL('https://www.google.com/maps/dir/');
  u.searchParams.set('api', '1');
  u.searchParams.set('origin', names[0]);
  u.searchParams.set('destination', names[names.length - 1]);
  if (names.length > 2) u.searchParams.set('waypoints', names.slice(1, -1).slice(0, 9).join('|'));
  return u.toString();
}

function renderPlan() {
  const items = itemsOf('plan').filter(i => i.day === state.day)
    .sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  const mapMode = state.planView === 'map';
  const stops = items.filter(x => x.place);
  const polls = itemsOf('poll').filter(p => p.day === state.day);
  $('#view').innerHTML = `
    ${dayStrip()}
    <section>
      <div class="segmented">
        <button data-pv="list" class="${mapMode ? '' : 'active'}">清單</button>
        <button data-pv="map" class="${mapMode ? 'active' : ''}">${ico('map')} 地圖</button>
      </div>
      ${mapMode ? (() => {
        if (!stops.length) return '<p class="hint">行程填上「地點」就會出現在 Google 地圖上</p>';
        const cur = stops.find(x => x.id === state.mapStop) || stops[0];
        state.mapStop = cur.id;
        return `
          <div class="gmap"><iframe src="${esc(gmapEmbed(cur))}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" title="Google 地圖"></iframe></div>
          <p class="hint">點下面的行程切換地圖上的地點。位置不對的話，編輯行程貼上 Google 地圖的分享連結。</p>
          <div class="row map-actions">
            <a class="btn primary" target="_blank" rel="noopener" href="${esc(gmapRoute(stops))}">${ico('map')} 在 Google 地圖開啟今天路線</a>
            <a class="btn" target="_blank" rel="noopener" href="${esc(gmapOpen(cur))}">開啟「${esc(cur.title)}」</a>
          </div>`;
      })() : ''}
      ${!mapMode && polls.length ? `<div class="polls">${polls.map(pollCard).join('')}</div>` : ''}
      ${items.length ? '' : '<p class="empty">這天還沒有行程</p>'}
      <ol class="timeline ${mapMode ? 'numbered' : ''}">
        ${items.map(it => `
          <li data-id="${it.id}">
            <time>${esc(it.time) || '—'}</time>
            ${mapMode ? `<span class="num ${it.id === state.mapStop ? 'on' : ''}">${stops.indexOf(it) + 1 || ''}</span>` : ''}
            <div>
              <strong>${esc(it.title)}</strong>${it.stay ? `<small class="stay">停留 ${fmtMin(it.stay)}</small>` : ''}
              ${it.place ? `<a class="place" target="_blank" rel="noopener" href="${esc(gmapOpen(it))}">${ico('pin')} ${esc(it.place)}${isUrl(it.mapUrl) ? ' ' + ico('link') : ''}</a>` : ''}
              ${it.note ? `<p>${esc(it.note)}</p>` : ''}
              ${mapMode ? '' : socialRow('plan', it.id, it.day)}
            </div>
          </li>
          ${it.leg && it.place && items.slice(items.indexOf(it) + 1).find(x => x.place) ? `
          <li class="leg"><a target="_blank" rel="noopener" href="${esc(directionsUrl(it, items.slice(items.indexOf(it) + 1).find(x => x.place), it.leg.mode))}">${ico(LEG_ICON[it.leg.mode] || 'train')} ${esc(it.leg.how || '')}${it.leg.how ? '' : `約 ${fmtMin(it.leg.minutes)}`} ›</a></li>` : ''}`).join('')}
      </ol>
      <div class="plan-actions">
        <button class="primary" id="addPlan">＋ 新增行程</button>
        <button class="tool" id="newPoll" title="發起投票">${ico('vote')}<span>投票</span></button>
        ${items.filter(x => x.place).length ? `<button class="tool" id="schedule" title="排時間＋交通">${ico('clock')}<span>排時間</span></button>` : ''}
        <button class="tool" id="importPlan" title="從檔案 / 圖片匯入">${ico('sparkle')}<span>匯入</span></button>
        <button class="tool" id="exportMyMaps" title="存到 Google 我的地圖">${ico('map')}<span>我的地圖</span></button>
      </div>
      ${mapMode ? '' : dayWall(state.day)}
    </section>`;
  bindPolls($('#view'));
  bindSocialRows($('#view'));
  bindDayWall(state.day);
  $('#newPoll').onclick = newPollDialog;
  bindDayStrip();
  document.querySelectorAll('[data-pv]').forEach(b => b.onclick = () => { state.planView = b.dataset.pv; render(); });
  $('#importPlan').onclick = importPlanDialog;
  $('#exportMyMaps').onclick = myMapsDialog;
  if ($('#schedule')) $('#schedule').onclick = () => scheduleDialog(items);
  $('#addPlan').onclick = () => editPlan({ kind: 'plan', created: Date.now(), day: state.day, time: '', title: '', place: '', note: '' }, true);
  document.querySelectorAll('.timeline li[data-id]').forEach(li => li.onclick = e => {
    if (e.target.closest('a')) return;
    const it = state.data.items.find(x => x.id === li.dataset.id);
    if (mapMode && it.place && state.mapStop !== it.id) { state.mapStop = it.id; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    editPlan(it, false);
  });
}

function editPlan(item, isNew) {
  const t = info();
  openDialog({
    title: isNew ? '新增行程' : '編輯行程',
    body: `
      <div class="grid2">
        <label>時間<input type="time" name="time" value="${esc(item.time)}" /></label>
        <label>日期<select name="day">${dateList(t.start, t.end).map(d =>
          `<option value="${d}" ${d === item.day ? 'selected' : ''}>${fmtDay(d)}</option>`).join('')}</select></label>
      </div>
      <label>做什麼<input name="title" required value="${esc(item.title)}" placeholder="例如：淺草寺" /></label>
      <label>地點（用這個名稱在 Google 地圖搜尋）<input name="place" value="${esc(item.place)}" /></label>
      <label>Google 地圖連結（選填，搜尋結果不對時貼上）<input name="mapUrl" type="url" value="${esc(item.mapUrl || '')}" placeholder="在 Google 地圖按「分享」→ 複製連結" /></label>
      <label>備註<textarea name="note" rows="3">${esc(item.note)}</textarea></label>`,
    onDelete: isNew ? null : () => safely(store.removeItem(state.id, item.id)),
    onOk: async fd => {
      const day = fd.get('day');
      state.day = day;
      await safely(store.putItem(state.id, {
        ...item, day, time: fd.get('time'), title: fd.get('title').trim(),
        place: fd.get('place').trim() || (isUrl(fd.get('mapUrl')) ? fd.get('title').trim() : ''),
        mapUrl: (fd.get('mapUrl') || '').trim(), note: fd.get('note').trim(),
      }));
    },
  });
}

/* ---------- 旅伴留言牆：在行程、照片、每一天下面按表情、留言 ---------- */
const REACTS = ['❤️', '😂', '😍', '👍', '🤤', '😮', '😡'];
// 表情畫成手繪貼紙（資料裡還是存 emoji）
const rx = e => rxIcon(e);
// 每個人只改自己那一格（reacts.<key>、votes.<key>），旅伴同時按也不會互相蓋掉
const whoKey = name => 'm' + Array.from(new TextEncoder().encode(name || '?'), b => b.toString(16).padStart(2, '0')).join('');
const targetOf = (on, id, day) => on === 'plan' ? state.data.items.find(x => x.id === id)
  : on === 'photo' ? state.data.photos.find(x => x.id === id) : state.data.diary[day];
function reactCounts(obj) {
  const out = {};
  for (const r of Object.values(obj?.reacts || {})) for (const e of (r && r.e) || []) (out[e] ||= []).push(r.who);
  return REACTS.filter(e => out[e]).map(e => [e, out[e]]);
}
const myReacts = obj => obj?.reacts?.[whoKey(me())]?.e || [];
const commentsOf = (on, id) => itemsOf('comment').filter(c => c.on === on && (c.target || '') === (id || ''));
const commentsOfDay = day => itemsOf('comment').filter(c => c.day === day);

function toggleReact(on, id, day, emoji) {
  const obj = targetOf(on, id, day);
  const mine = myReacts(obj);
  const val = { who: me(), e: mine.includes(emoji) ? mine.filter(x => x !== emoji) : [...mine, emoji] };
  const k = whoKey(me());
  if (on === 'plan') return safely(store.patchItem(state.id, id, { [`reacts.${k}`]: val }));
  if (on === 'photo') return safely(store.patchPhoto(state.id, id, { [`reacts.${k}`]: val }));
  return safely(store.setDiary(state.id, day, { reacts: { [k]: val } }));
}
function addComment(on, id, day, text) {
  text = text.trim();
  if (!text) return;
  return safely(store.putItem(state.id, { kind: 'comment', on, target: id || '', day, who: me(), text, created: Date.now() }));
}
const commentWhere = c => {
  if (c.on === 'plan') { const it = state.data.items.find(x => x.id === c.target); return it ? `在「${it.title}」` : ''; }
  if (c.on === 'photo') { const p = state.data.photos.find(x => x.id === c.target); return p ? `在照片${p.caption ? `「${p.caption}」` : ''}` : ''; }
  return '';
};
const stamp = ms => { const d = new Date(ms); return `${d.getMonth() + 1}/${d.getDate()} ${nowTime(d)}`; };
// 旅伴頭貼：有上傳照片（存在旅程的 avatars.<whoKey>）就用照片，不然是名字第一個字
const avatar = (name, cls = '') => {
  const i = Math.max(0, info().members.indexOf(name));
  const pic = info().avatars?.[whoKey(name)];
  return pic ? `<span class="av ${cls}"><img src="${esc(pic)}" alt="" /></span>`
    : `<span class="av av${i % 4} ${cls}">${esc([...(name || '?')][0])}</span>`;
};

// 行程卡、照片縮圖下方的小小一列：表情數＋留言數
function socialRow(on, id, day) {
  const counts = reactCounts(targetOf(on, id, day));
  const n = commentsOf(on, id).length;
  const mine = myReacts(targetOf(on, id, day));
  return `<div class="social ${counts.length || n ? '' : 'quiet'}" data-thread="${on}|${id || ''}|${day || ''}">
    ${counts.map(([e, ws]) => `<span class="rx ${mine.includes(e) ? 'mine' : ''}">${rx(e)}<b>${ws.length}</b></span>`).join('')}
    <span class="rx talk">${ico('chat')}${n ? `<b>${n}</b>` : (counts.length ? '' : '<b>留言</b>')}</span>
  </div>`;
}

function commentList(list, { where = false } = {}) {
  if (!list.length) return '<p class="hint c-empty">還沒有人留言，當第一個吧！</p>';
  return `<ul class="comments">${list.map(c => `
    <li>${avatar(c.who)}<div><p class="c-meta"><strong>${esc(c.who)}</strong>${where && commentWhere(c) ? `<em>${esc(commentWhere(c))}</em>` : ''}<small>${stamp(c.created)}</small></p>
      <p class="c-text">${esc(c.text)}</p></div>
      ${!state.readonly && c.who === me() ? `<button type="button" class="c-del" data-cdel="${c.id}" aria-label="刪除留言">×</button>` : ''}</li>`).join('')}</ul>`;
}

// 表情列：點一下加、再點一下取消
function reactBar(on, id, day) {
  const obj = targetOf(on, id, day);
  const counts = Object.fromEntries(reactCounts(obj));
  const mine = myReacts(obj);
  const who = reactCounts(obj).map(([e, ws]) => `${rx(e)} ${ws.map(esc).join('、')}`).join('　');
  return `<div class="rx-bar">${REACTS.map(e => `<button type="button" class="rx-pick ${mine.includes(e) ? 'mine' : ''}" data-rx="${e}" aria-label="${RX_WORD[e]}">${rx(e)}${counts[e] ? `<b>${counts[e].length}</b>` : ''}</button>`).join('')}</div>
    ${who ? `<p class="rx-who">${who}</p>` : ''}`;
}

function bindSocial(root, on, id, day) {
  root.querySelectorAll('[data-rx]').forEach(b => b.onclick = () => toggleReact(on, id, day, b.dataset.rx));
  // 自己的留言才能刪：按 × 變成「刪除？」，再按一次才刪
  root.querySelectorAll('[data-cdel]').forEach(b => b.onclick = () => {
    if (!b.classList.contains('arm')) { b.classList.add('arm'); b.textContent = '刪除？'; setTimeout(() => { b.classList.remove('arm'); b.textContent = '×'; }, 3000); return; }
    b.disabled = true; safely(store.purgeItem(state.id, b.dataset.cdel));
  });
}
function bindCommentInput(root, on, id, day) {
  const input = root.querySelector('.c-input input');
  const send = async () => { const v = input.value; if (!v.trim()) return; input.value = ''; await addComment(on, id, day, v); };
  root.querySelector('.c-input button').onclick = send;
  input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send(); } };
}
const commentInput = (ph = '說點什麼…') => `<div class="c-input">${avatar(me())}<input maxlength="200" placeholder="${ph}" enterkeyhint="send" /><button type="button" class="primary">送出</button></div>`;

// 對話框裡的留言區（行程、照片共用）；旅伴留言時即時更新
let liveThread = null;
const threadInner = (on, id, day) => `${reactBar(on, id, day)}${commentList(commentsOf(on, id))}`;
function threadBlock(on, id, day) {
  liveThread = { on, id, day };
  return `<div class="thread"><div id="threadLive">${threadInner(on, id, day)}</div>${commentInput()}</div>`;
}
function bindThread() {
  const box = $('#dialogBody .thread');
  if (!box || !liveThread) return;
  const { on, id, day } = liveThread;
  bindSocial(box, on, id, day);
  bindCommentInput(box, on, id, day);
}
function refreshThread() {
  const live = $('#threadLive');
  if (!live || !liveThread || !$('#dialog').open) return;
  const { on, id, day } = liveThread;
  live.innerHTML = threadInner(on, id, day);
  bindSocial(live, on, id, day);
}
function threadDialog(on, id, day) {
  const obj = targetOf(on, id, day);
  if (on === 'photo') return clipDialog(obj);
  openDialog({ title: on === 'plan' ? `${obj?.time ? obj.time + '・' : ''}${obj?.title || ''}` : fmtDay(day), body: threadBlock(on, id, day), okText: '完成' });
  $('#dialogCancel').hidden = true;
  bindThread();
}
function bindSocialRows(root = document) {
  root.querySelectorAll('[data-thread]').forEach(el => el.onclick = e => {
    e.stopPropagation();
    const [on, id, day] = el.dataset.thread.split('|');
    if (state.readonly) return;
    threadDialog(on, id, day);
  });
}

// 每天行程最下面的「旅伴留言牆」：當天所有留言（含行程、照片下的）都在這裡
function dayWall(day) {
  const list = commentsOfDay(day);
  return `<div class="wall card" id="wall">
    <div class="wall-head">${ico('chat')}<strong>旅伴留言牆</strong><small>${list.length ? `${list.length} 則留言` : '今天過得如何？'}</small></div>
    ${reactBar('day', '', day)}
    ${commentList(list, { where: true })}
    ${state.readonly ? '' : commentInput('留言給旅伴…')}
  </div>`;
}
function bindDayWall(day) {
  const w = $('#wall');
  if (!w) return;
  bindSocial(w, 'day', '', day);
  if (!state.readonly) bindCommentInput(w, 'day', '', day);
}

/* ---------- 投票：午餐吃哪家、下一站去哪，結果直接加進行程 ---------- */
const POLL_IDEAS = ['午餐吃哪家？', '晚餐吃哪家？', '下一站去哪？', '幾點出門？'];
function pollStats(p) {
  const votes = Object.values(p.votes || {}).filter(v => v && v.opt);
  const by = Object.fromEntries((p.options || []).map(o => [o.id, votes.filter(v => v.opt === o.id).map(v => v.who)]));
  const max = Math.max(0, ...Object.values(by).map(w => w.length));
  const sorted = [...(p.options || [])].sort((a, b) => by[b.id].length - by[a.id].length);
  return { votes, by, max, sorted, voters: votes.map(v => v.who) };
}
function pollCard(p) {
  const { votes, by, max, voters } = pollStats(p);
  const myOpt = p.votes?.[whoKey(me())]?.opt || '';
  const waiting = info().members.filter(m => !voters.includes(m));
  const won = (p.options || []).find(o => o.id === p.closed);
  const ro = state.readonly || !!p.closed;
  return `<div class="poll card" data-poll="${p.id}">
    <div class="poll-head"><span class="poll-tag">${ico('vote')} 投票</span><strong>${esc(p.question)}</strong>
      ${state.readonly ? '' : `<button type="button" class="icon-btn small" data-poll-edit aria-label="編輯投票">${ico('edit')}</button>`}</div>
    <ul class="poll-opts">${(p.options || []).map(o => {
      const ws = by[o.id];
      const pct = votes.length ? Math.round(ws.length / votes.length * 100) : 0;
      return `<li><button type="button" class="poll-opt ${o.id === myOpt ? 'mine' : ''} ${o.id === p.closed ? 'won' : ''} ${ws.length && ws.length === max ? 'top' : ''}" data-opt="${o.id}" ${ro ? 'disabled' : ''}>
        <span class="bar" style="width:${pct}%"></span>
        <span class="lbl">${o.id === myOpt ? '<i class="tick">✓</i>' : ''}${esc(o.title)}</span>
        <span class="n">${ws.length} 票</span></button>
        ${ws.length ? `<small class="voters">${ws.map(esc).join('、')}</small>` : ''}</li>`;
    }).join('')}</ul>
    ${won ? `<p class="poll-done">${ico('calendar')} 已把「${esc(won.title)}」加進行程</p>` : `
      <p class="poll-foot">${esc(p.by)} 發起・${votes.length} 人投了${waiting.length && votes.length ? `・還沒投：${waiting.map(esc).join('、')}` : ''}</p>
      ${state.readonly ? '' : `<div class="poll-actions">
        <button type="button" class="chip add" data-poll-add>＋ 加選項</button>
        ${votes.length ? `<button type="button" class="primary" data-poll-plan>${ico('calendar')} 加進行程</button>` : ''}
      </div>`}`}
  </div>`;
}
function bindPolls(root) {
  root.querySelectorAll('[data-poll]').forEach(card => {
    const p = () => state.data.items.find(x => x.id === card.dataset.poll);
    card.querySelectorAll('[data-opt]').forEach(b => b.onclick = () => {
      const k = whoKey(me());
      const cur = p().votes?.[k]?.opt;
      safely(store.patchItem(state.id, p().id, { [`votes.${k}`]: { who: me(), opt: cur === b.dataset.opt ? '' : b.dataset.opt } }));
    });
    const on = (sel, fn) => { const el = card.querySelector(sel); if (el) el.onclick = () => fn(p()); };
    on('[data-poll-add]', addPollOptionDialog);
    on('[data-poll-plan]', pollToPlanDialog);
    on('[data-poll-edit]', editPollDialog);
  });
}

function newPollDialog() {
  const t = info();
  openDialog({
    title: '發起投票',
    body: `
      <label>要投什麼？<input name="question" required maxlength="40" placeholder="例如：午餐吃哪家？" /></label>
      <div class="chips idea-chips">${POLL_IDEAS.map(q => `<button type="button" class="chip" data-idea="${esc(q)}">${esc(q)}</button>`).join('')}</div>
      <fieldset class="opt-fields"><legend>選項</legend>
        ${[1, 2, 3].map(n => `<input name="opt" maxlength="40" placeholder="選項 ${n}${n === 1 ? '，例如：一蘭拉麵' : ''}" />`).join('')}
      </fieldset>
      <button type="button" class="chip add" id="moreOpt">＋ 再加一個選項</button>
      <label>哪一天<select name="day">${dateList(t.start, t.end).map(d => `<option value="${d}" ${d === state.day ? 'selected' : ''}>${fmtDay(d)}</option>`).join('')}</select></label>
      <p class="hint">投完票按「加進行程」，選項會直接變成那天的行程，並用名稱在 Google 地圖搜尋地點。</p>`,
    okText: '發起',
    onOk: async fd => {
      const options = fd.getAll('opt').map(s => s.trim()).filter(Boolean).map(title => ({ id: store.newId().slice(0, 8), title }));
      const question = (fd.get('question') || '').trim();
      if (!question || options.length < 2) { toast('至少要有題目和兩個選項'); return; }
      state.day = fd.get('day');
      await safely(store.putItem(state.id, { kind: 'poll', day: state.day, question, options, votes: {}, by: me(), closed: '', created: Date.now() }));
      toast('已發起投票，旅伴打開就能投');
    },
  });
  document.querySelectorAll('[data-idea]').forEach(b => b.onclick = () => { $('#dialogBody [name=question]').value = b.dataset.idea; });
  $('#moreOpt').onclick = () => {
    const fs = $('#dialogBody .opt-fields');
    const n = fs.querySelectorAll('input').length + 1;
    if (n > 8) return;
    fs.insertAdjacentHTML('beforeend', `<input name="opt" maxlength="40" placeholder="選項 ${n}" />`);
    fs.lastElementChild.focus();
  };
}
function addPollOptionDialog(p) {
  openDialog({
    title: `加選項：${p.question}`,
    body: '<label>選項<input name="title" required maxlength="40" /></label>',
    okText: '加入',
    onOk: fd => { const title = (fd.get('title') || '').trim(); if (title) return safely(store.addPollOption(state.id, p.id, { id: store.newId().slice(0, 8), title })); },
  });
}
function pollToPlanDialog(p) {
  const t = info();
  const { by, sorted } = pollStats(p);
  openDialog({
    title: '把投票結果加進行程',
    body: `
      <p class="hint">${esc(p.question)}</p>
      <div class="pick-list">${sorted.map((o, i) => `<label class="pick"><input type="radio" name="opt" value="${o.id}" ${i === 0 ? 'checked' : ''} /><span>${esc(o.title)}</span><small>${by[o.id].length} 票</small></label>`).join('')}</div>
      <div class="grid2">
        <label>時間<input type="time" name="time" /></label>
        <label>日期<select name="day">${dateList(t.start, t.end).map(d => `<option value="${d}" ${d === p.day ? 'selected' : ''}>${fmtDay(d)}</option>`).join('')}</select></label>
      </div>`,
    okText: '加進行程',
    onOk: async fd => {
      const o = p.options.find(x => x.id === fd.get('opt'));
      if (!o) return;
      state.day = fd.get('day');
      await safely(store.putItem(state.id, { kind: 'plan', created: Date.now(), day: state.day, time: fd.get('time') || '', title: o.title, place: o.title, note: `投票決定：${p.question}（${by[o.id].length} 票）`, mapUrl: '' }));
      await safely(store.patchItem(state.id, p.id, { closed: o.id }));
      toast(`已把「${o.title}」加進行程`);
    },
  });
}
function editPollDialog(p) {
  openDialog({
    title: '編輯投票',
    body: `
      <label>題目<input name="question" required maxlength="40" value="${esc(p.question)}" /></label>
      ${p.closed ? '<label class="pick"><input type="checkbox" name="reopen" /><span>重新開放投票</span></label>' : ''}
      <p class="hint">刪除的投票會先放進「這趟旅程的垃圾桶」，可以還原。</p>`,
    onDelete: () => safely(store.removeItem(state.id, p.id)),
    onOk: fd => safely(store.patchItem(state.id, p.id, { question: (fd.get('question') || '').trim() || p.question, ...(fd.get('reopen') ? { closed: '' } : {}) })),
  });
}

/* ---------- 共同記帳 ---------- */
const CATS = ['餐飲', '交通', '住宿', '門票', '購物', '其他'];
const CURRENCIES = ['TWD', 'JPY', 'KRW', 'USD', 'EUR', 'HKD', 'CNY', 'THB', 'SGD', 'MYR', 'VND', 'PHP', 'IDR', 'GBP', 'AUD', 'CAD', 'NZD', 'CHF', 'MOP'];
const baseCur = () => (info().currency || 'TWD').toUpperCase();
// 換算成主要幣別的金額（外幣用記帳當下的匯率）
const inBase = e => e.amount * (e.rate || 1);

// 匯率：1 單位外幣 = ? 主要幣別。先用旅程裡存過的，沒有就上網抓
async function fetchRate(from, to) {
  if (from === to) return 1;
  const res = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`);
  const data = await res.json();
  const r = data?.rates?.[to];
  if (!r) throw new Error('查不到匯率');
  return r;
}

function balances(members, expenses) {
  const bal = Object.fromEntries(members.map(m => [m, 0]));
  for (const e of expenses) {
    const split = e.split.filter(m => m in bal);
    if (!split.length || !(e.payer in bal)) continue;
    const v = inBase(e);
    bal[e.payer] += v;
    split.forEach(m => { bal[m] -= v / split.length; });
  }
  return bal;
}

// 用最少的轉帳次數結清
function settle(bal) {
  const debt = [], cred = [];
  for (const [m, v] of Object.entries(bal)) {
    if (v < -0.005) debt.push([m, -v]);
    else if (v > 0.005) cred.push([m, v]);
  }
  debt.sort((a, b) => b[1] - a[1]);
  cred.sort((a, b) => b[1] - a[1]);
  const out = [];
  let i = 0, j = 0;
  while (i < debt.length && j < cred.length) {
    const x = Math.min(debt[i][1], cred[j][1]);
    out.push({ from: debt[i][0], to: cred[j][0], amount: x });
    debt[i][1] -= x; cred[j][1] -= x;
    if (debt[i][1] < 0.005) i++;
    if (cred[j][1] < 0.005) j++;
  }
  return out;
}

function renderMoney() {
  const t = info();
  const expenses = itemsOf('expense');
  const total = expenses.reduce((s, e) => s + inBase(e), 0);
  const bal = balances(t.members, expenses);
  const transfers = settle(bal);
  const byCat = {};
  expenses.forEach(e => { byCat[e.category] = (byCat[e.category] || 0) + inBase(e); });
  const list = expenses.slice().sort((a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0));

  $('#view').innerHTML = `
    <section>
      <div class="card members">
        <div class="members-head"><strong>旅伴 ${t.members.length} 人</strong>
          <button class="link" id="inviteBtn">傳邀請連結</button></div>
        <div class="chips">${t.members.map(m => `<span class="chip has-av">${avatar(m, 'xs')}${esc(m)}${m === me() ? '（我）' : ''}</span>`).join('')}
          <button class="chip add" id="addMemberBtn">＋ 新增旅伴</button></div>
        ${t.members.length < 2 ? '<p class="hint">先新增旅伴，記帳時才能選擇誰一起分攤。旅伴也可以打開邀請連結自己加入。</p>' : ''}
      </div>
      <div class="card total">
        <small>總花費</small><strong>${money(total, t.currency)}</strong>
        <small>平均每人 ${money(total / t.members.length, t.currency)}</small>
      </div>
      ${total ? `<div class="cat-bar">${CATS.filter(c => byCat[c]).map(c =>
        `<span class="cat-${CATS.indexOf(c)}" style="flex:${byCat[c]}" title="${c} ${money(byCat[c], t.currency)}"></span>`).join('')}</div>
        <p class="legend">${CATS.filter(c => byCat[c]).map(c =>
        `<span><i class="cat-${CATS.indexOf(c)}"></i>${c} ${money(byCat[c], '')}</span>`).join('')}</p>` : ''}

      <h3>每人收支</h3>
      <ul class="balances">${t.members.map(m => `
        <li><span class="bal-who">${avatar(m, 'sm')}${esc(m)}${m === me() ? '（我）' : ''}</span><span class="${bal[m] >= 0 ? 'pos' : 'neg'}">${bal[m] >= 0 ? '+' : '−'}${money(Math.abs(bal[m]), '')}</span></li>`).join('')}
      </ul>

      <h3>怎麼結清</h3>
      ${transfers.length ? `<ul class="transfers">${transfers.map(x =>
        `<li>${avatar(x.from, 'sm')}<b>${esc(x.from)}</b> 付給 ${avatar(x.to, 'sm')}<b>${esc(x.to)}</b> <span>${money(x.amount, t.currency)}</span></li>`).join('')}</ul>`
        : '<p class="empty small">目前大家都打平了 ' + ico('party') + '</p>'}

      <h3>明細</h3>
      ${list.length ? '' : '<p class="empty small">還沒有花費</p>'}
      <ul class="expenses">${list.map(e => `
        <li data-id="${e.id}">
          <span class="badge cat-${CATS.indexOf(e.category)}">${esc(e.category)}</span>
          <div><strong>${esc(e.title)}</strong>
            <small>${fmtDay(e.date)} · ${avatar(e.payer, 'xs')}${esc(e.payer)} 先付 · ${e.split.length === t.members.length ? '全員分' : esc(e.split.join('、')) + ' 分'}</small></div>
          <span class="amt">${e.currency && e.currency !== baseCur()
            ? `${money(e.amount, e.currency)}<small>≈ ${money(inBase(e), baseCur())}</small>`
            : money(e.amount, '')}</span>
        </li>`).join('')}
      </ul>
      <button class="primary fab" id="addExp">＋ 記一筆</button>
    </section>`;
  $('#addExp').onclick = () => editExpense({
    kind: 'expense', created: Date.now(), date: dateList(t.start, t.end).includes(today()) ? today() : t.start,
    title: '', amount: '', payer: t.members.includes(me()) ? me() : t.members[0], split: [...t.members], category: '餐飲',
    currency: localStorage.getItem('lastCur:' + state.id) || baseCur(), rate: null,
  }, true);
  $('#inviteBtn').onclick = share;
  $('#addMemberBtn').onclick = addMembersDialog;
  document.querySelectorAll('.expenses li').forEach(li =>
    li.onclick = () => editExpense(state.data.items.find(x => x.id === li.dataset.id), false));
}

function addMembersDialog() {
  openDialog({
    title: '新增旅伴',
    okText: '加入',
    body: `<label>名字（一次加多位可用逗號或換行分開）<textarea name="names" rows="3" required placeholder="小華, 阿美"></textarea></label>`,
    onOk: async fd => {
      const names = fd.get('names').split(/[,，、\n]/).map(s => s.trim()).filter(n => n && !info().members.includes(n));
      for (const n of [...new Set(names)]) await safely(store.addMember(state.id, n));
      if (names.length) toast(`已加入 ${names.join('、')}`);
    },
  });
}

function editExpense(e, isNew) {
  const t = info();
  const base = baseCur();
  const cur = e.currency || base;
  const rates = t.rates || {};
  openDialog({
    title: isNew ? '記一筆' : '編輯花費',
    body: `
      <label>項目<input name="title" required value="${esc(e.title)}" placeholder="例如：午餐拉麵" /></label>
      <div class="grid2">
        <label>金額<input name="amount" type="number" inputmode="decimal" step="any" min="0" required value="${esc(e.amount)}" /></label>
        <label>幣別<select name="currency">${[...new Set([base, cur, ...CURRENCIES])].map(c =>
          `<option ${c === cur ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      </div>
      <div class="rate-row" id="rateRow">
        <label>匯率：1 <span id="rateFrom">${cur}</span> = ? ${base}
          <input name="rate" type="number" inputmode="decimal" step="any" min="0" value="${esc(e.rate ?? rates[cur] ?? '')}" /></label>
        <button type="button" id="fetchRate">抓最新匯率</button>
        <p class="hint" id="converted"></p>
      </div>
      <div class="grid2">
        <label>誰先付<select name="payer">${t.members.map(m =>
          `<option ${m === e.payer ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
        <label>分類<select name="category">${CATS.map(c =>
          `<option ${c === e.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      </div>
      <label>日期<input name="date" type="date" required value="${esc(e.date)}" /></label>
      <fieldset><legend>誰要分攤（平均分）</legend>
        ${t.members.map(m => `<label class="check"><input type="checkbox" name="split" value="${esc(m)}" ${e.split.includes(m) ? 'checked' : ''} />${esc(m)}</label>`).join('')}
      </fieldset>`,
    onDelete: isNew ? null : () => safely(store.removeItem(state.id, e.id)),
    onOk: async fd => {
      const split = fd.getAll('split');
      const currency = fd.get('currency');
      let rate = currency === base ? 1 : Number(fd.get('rate'));
      if (currency !== base && !rate) {
        try { rate = await fetchRate(currency, base); } catch { rate = 1; toast(`沒有 ${currency} 匯率，先用 1 計算，之後可再編輯`); }
      }
      localStorage.setItem('lastCur:' + state.id, currency);
      if (currency !== base && rate !== rates[currency]) safely(store.updateTrip(state.id, { [`rates.${currency}`]: rate }));
      await safely(store.putItem(state.id, {
        ...e, title: fd.get('title').trim(), amount: Number(fd.get('amount')) || 0, date: fd.get('date'),
        currency, rate, payer: fd.get('payer'), category: fd.get('category'), split: split.length ? split : [...t.members],
      }));
    },
  });

  const form = $('#dialogForm');
  const update = () => {
    const c = form.currency.value;
    $('#rateRow').hidden = c === base;
    $('#rateFrom').textContent = c;
    const amt = Number(form.amount.value), r = Number(form.rate.value);
    $('#converted').textContent = amt && r ? `≈ ${money(amt * r, base)}` : '';
  };
  const getRate = async () => {
    const c = form.currency.value;
    if (c === base) return;
    $('#converted').textContent = '查詢匯率中…';
    try {
      form.rate.value = Math.round(await fetchRate(c, base) * 1e6) / 1e6;
    } catch {
      $('#converted').textContent = '查不到匯率，請手動輸入';
      return;
    }
    update();
  };
  form.currency.onchange = () => {
    const c = form.currency.value;
    form.rate.value = rates[c] ?? '';
    update();
    if (c !== base && !form.rate.value) getRate();
  };
  form.amount.oninput = form.rate.oninput = update;
  $('#fetchRate').onclick = getRate;
  update();
  if (cur !== base && !form.rate.value) getRate();
}

/* ---------- 行李清單 ---------- */
// 共用清單：owner 是空的；我的清單：owner 是自己的名字（每位旅伴各一份）
const packOwner = () => me();
const packList = () => itemsOf('pack').filter(p => (p.owner || '') === packOwner());

function renderPack() {
  const all = packList();
  const LISTS = [
    { key: 'todo', title: '行前待辦', icon: 'calendar', addText: '新增待辦', empty: '出發前要辦的事，例如換外幣、買網卡', tpl: DEFAULT_TODO },
    { key: 'pack', title: '行李準備', icon: 'pack', addText: '新增物品', empty: '要帶的東西，例如護照、充電器', tpl: DEFAULT_PACKING },
  ];
  const l = LISTS.find(x => x.key === state.prepList) || LISTS[0];
  const stat = arr => ({ done: arr.filter(p => p.done).length, total: arr.length });
  const items = all.filter(p => listOf(p) === l.key);
  const st = stat(items);
  const pct = st.total ? Math.round(st.done / st.total * 100) : 0;
  const cheer = !st.total ? '先加入要準備的項目吧' : pct === 100 ? `${l.title}全部完成，太棒了！` : pct >= 70 ? '快好了，再加把勁' : pct >= 30 ? '準備進行中' : '慢慢來，一項一項打勾';
  const cats = [...new Set(items.map(p => p.category || '其他'))];
  const oldShared = itemsOf('pack').filter(p => !p.owner && listOf(p) === l.key);
  $('#view').innerHTML = `
    <section>
      <div class="segmented prep-tabs">${LISTS.map(x => { const s2 = stat(all.filter(p => listOf(p) === x.key)); return `
        <button data-list="${x.key}" class="${x.key === l.key ? 'active' : ''}">${ico(x.icon)} ${x.title} <small>${s2.done}/${s2.total}</small></button>`; }).join('')}
      </div>
      <p class="hint">這是「${esc(me())}」自己的清單，其他旅伴各有自己的。</p>
      <div class="card progress prep-progress">
        <div class="prep-head"><div><small>${l.title}進度</small><strong>${pct}%</strong></div>
          <span class="prep-count">${st.done} / ${st.total} 項完成</span></div>
        <div class="bar"><span style="width:${pct}%"></span></div>
        <p class="prep-cheer">${cheer}</p>
      </div>
      <div class="prep-list">
        ${items.length ? cats.map(c => `
          <h3>${esc(c)}</h3>
          <ul class="pack">${items.filter(p => (p.category || '其他') === c).map(p => `
            <li class="${p.done ? 'done' : ''}">
              <label><input type="checkbox" data-id="${p.id}" ${p.done ? 'checked' : ''} /><span>${esc(p.name)}</span></label>
              <button class="icon-btn small" data-edit="${p.id}" aria-label="編輯">${ico('edit')}</button>
              <button class="icon-btn small" data-remove="${p.id}" aria-label="移除">${ico('close')}</button>
            </li>`).join('')}
          </ul>`).join('') : `
          <div class="card empty-pack"><p>${l.empty}</p>
            <div class="row">
              <button data-tpl="${l.key}">帶入常用項目</button>
              ${oldShared.length ? `<button data-copy="${l.key}">沿用之前的清單（${oldShared.length} 項）</button>` : ''}
            </div></div>`}
        <form class="quick-add" data-list="${l.key}">
          <input name="name" placeholder="${l.addText}…" autocomplete="off" />
          <button class="primary" aria-label="${l.addText}">＋</button>
        </form>
      </div>
      ${st.done ? '<div class="row"><button id="resetPack">全部取消勾選</button></div>' : ''}
    </section>`;
  document.querySelectorAll('.prep-tabs button').forEach(b => b.onclick = () => { state.prepList = b.dataset.list; render(); });
  document.querySelectorAll('.pack input[type=checkbox]').forEach(cb =>
    cb.onchange = () => safely(store.patchItem(state.id, cb.dataset.id, { done: cb.checked })));
  document.querySelectorAll('.pack [data-edit]').forEach(b =>
    b.onclick = () => editPack(all.find(p => p.id === b.dataset.edit), false));
  document.querySelectorAll('.pack [data-remove]').forEach(b => b.onclick = () => {
    const it = all.find(p => p.id === b.dataset.remove);
    safely(store.removeItem(state.id, it.id));
    toast(`已移除「${it.name}」`);
  });
  document.querySelectorAll('.quick-add').forEach(f => f.onsubmit = e => {
    e.preventDefault();
    const input = f.elements.namedItem('name'); const name = input.value.trim();
    if (!name) { editPack({ kind: 'pack', list: f.dataset.list, name: '', category: '其他', done: false, who: '', owner: packOwner(), created: Date.now() }, true); return; }
    safely(store.putItem(state.id, { kind: 'pack', list: f.dataset.list, name, category: '其他', done: false, who: '', owner: packOwner(), created: Date.now() }));
    input.value = '';
  });
  document.querySelectorAll('[data-tpl]').forEach(btn => btn.onclick = async () => {
    btn.disabled = true;
    for (const it of seedItems(l.tpl, l.key, packOwner())) await safely(store.putItem(state.id, it));
  });
  document.querySelectorAll('[data-copy]').forEach(btn => btn.onclick = async () => {
    btn.disabled = true;
    const now = Date.now();
    for (const [i, p] of oldShared.entries()) await safely(store.putItem(state.id, { kind: 'pack', list: l.key, name: p.name, category: p.category || '其他', done: !!p.done, who: '', owner: packOwner(), created: now + i }));
  });
  const reset = $('#resetPack');
  if (reset) reset.onclick = () => items.filter(p => p.done).forEach(p => safely(store.patchItem(state.id, p.id, { done: false })));
}

function editPack(p, isNew) {
  const cats = [...new Set(itemsOf('pack').filter(x => listOf(x) === listOf(p)).map(x => x.category))];
  const personal = !!p.owner;
  const todo = listOf(p) === 'todo';
  openDialog({
    title: isNew ? (todo ? '新增待辦' : '新增物品') : (todo ? '編輯待辦' : '編輯物品'),
    body: `
      <label>類型<select name="list"><option value="todo" ${todo ? 'selected' : ''}>行前待辦</option><option value="pack" ${todo ? '' : 'selected'}>行李準備</option></select></label>
      <label>${todo ? '要做的事' : '物品'}<input name="name" required value="${esc(p.name)}" /></label>
      <label>分類<input name="category" list="catList" required value="${esc(p.category)}" />
        <datalist id="catList">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
      ${personal ? '' : `<label>誰負責<select name="who"><option value="">—</option>${info().members.map(m =>
        `<option ${m === p.who ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>`}`,
    onDelete: isNew ? null : () => safely(store.removeItem(state.id, p.id)),
    onOk: fd => safely(store.putItem(state.id, {
      ...p, list: fd.get('list'), name: fd.get('name').trim(), category: fd.get('category').trim(), who: fd.get('who') || '',
    })),
  });
}

/* ---------- 日記：每天的片段（照片、3 秒影片，隔天看分格回顧） ---------- */
const CLIP_SECONDS = 3;
const MEMBER_COLORS = ['#5E8C61', '#E9A94B', '#C1453B', '#4F7F9C', '#8A6BB0', '#D07A4A', '#3E9C8F', '#B0577F'];
const memberColor = name => MEMBER_COLORS[Math.max(0, info().members.indexOf(name)) % MEMBER_COLORS.length];
const nowTime = (d = new Date()) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const clipTime = c => c.time || nowTime(new Date(c.created || Date.now()));
const scopeClips = () => state.diaryScope === 'mine' ? state.data.privClips.map(c => ({ ...c, private: true })) : state.data.photos.filter(p => !p.private);
const findClip = id => scopeClips().find(c => c.id === id);
const clipsOf = day => scopeClips().filter(p => p.day === day).sort((a, b) => clipTime(a).localeCompare(clipTime(b)) || (a.created || 0) - (b.created || 0));
const clipCover = c => (c.type === 'video' ? c.poster : c.src) || '';
const HOUR_NAME = h => (h < 5 ? '深夜' : h < 11 ? '早上' : h < 14 ? '中午' : h < 17 ? '下午' : h < 19 ? '傍晚' : '晚上');

function clipThumb(c, { cap = true } = {}) {
  const media = c.type === 'video'
    ? (c.poster ? `<img src="${c.poster}" alt="" loading="lazy" />` : `<video src="${c.src}" muted playsinline preload="metadata"></video>`)
    : `<img src="${c.src}" alt="" loading="lazy" />`;
  return `<div class="clip" data-clip="${c.id}">${media}
    <span class="t">${esc(clipTime(c))}</span>${c.type === 'video' ? `<span class="vid">${CLIP_SECONDS} 秒</span>` : ''}
    ${cap && c.caption ? `<span class="cap">${esc(c.caption)}</span>` : ''}${c.private ? '' : clipBadge(c)}</div>`;
}

function clipBadge(c) {
  const r = reactCounts(c).reduce((s, [, ws]) => s + ws.length, 0);
  const n = commentsOf('photo', c.id).length;
  if (!r && !n) return '';
  return `<span class="soc">${r ? `${rxIcon('❤️')}${r}` : ''}${r && n ? ' ' : ''}${n ? `${ico('chat')}${n}` : ''}</span>`;
}

// 依小時分組；每組最多 4 格，給回顧播放用
function clipSteps(clips) {
  const steps = [];
  for (const c of clips) {
    const h = clipTime(c).slice(0, 2);
    const last = steps[steps.length - 1];
    if (last && last.hour === h && last.clips.length < 4) last.clips.push(c);
    else steps.push({ hour: h, clips: [c] });
  }
  return steps;
}

// 日記頁頂端：「共編／我的」切換（日曆已搬到首頁的「旅行日記」）
const diaryHead = () => `
  <div class="diary-head">
    <div class="segmented">
      <button data-scope="shared" class="${state.diaryScope === 'mine' ? '' : 'active'}">${ico('person')} 共編日記</button>
      <button data-scope="mine" class="${state.diaryScope === 'mine' ? 'active' : ''}">${ico('book')} 我的日記</button>
    </div>
  </div>
  ${state.diaryScope === 'mine' && state.data.privError ? `<p class="card warn">私人空間暫時無法使用（${esc(state.data.privError)}）。資料庫規則可能還沒更新。</p>` : ''}`;
const bindScopeTabs = () => document.querySelectorAll('[data-scope]').forEach(b => b.onclick = () => { state.diaryScope = b.dataset.scope; render(); });

function renderDiary() {
  const days = dateList(info().start, info().end);
  const clips = clipsOf(state.day);
  const who = [...new Set(clips.map(c => c.by))];
  const hours = [...new Set(clips.map(c => clipTime(c).slice(0, 2)))];
  const entries = state.data.diary[state.day]?.entries || {};
  const personal = state.diaryScope === 'mine';
  const mine = (personal ? state.data.privNotes[state.day]?.text : entries[me()]?.text) || '';
  const others = personal ? [] : Object.entries(entries).filter(([w, e]) => w !== me() && e.text);
  $('#view').innerHTML = `
    ${dayStrip()}
    <section class="moments">
      ${diaryHead()}
      ${clips.length ? `
      <div class="daycard">
        <b>${clips.length}</b>
        <span>個片段<br>${who.length} 位旅伴</span>
        <button id="playDay">${ico('clock')} 播放</button>
        <button class="cap" id="capture">${ico('camera')} 記錄</button>
      </div>` : `
      <button class="cap-card" id="capture">
        <span class="cap-ico">${ico('camera')}</span>
        <span><b>記錄此刻</b><small>拍照或錄 ${CLIP_SECONDS} 秒影片，大家的片段會依時間排好，之後能播成回顧影片</small></span>
      </button>`}
      ${who.length ? `<div class="who-row">${who.map(w => `<span><b style="background:${memberColor(w)}">${esc(w.slice(0, 1))}</b>${esc(w)} ${clips.filter(c => c.by === w).length}</span>`).join('')}</div>` : ''}
      ${hours.map(h => `
        <div class="hour"><time>${h}:00</time><div class="clips">
          ${clips.filter(c => clipTime(c).slice(0, 2) === h).map(c => `
            <div>${clipThumb(c)}<div class="by"><b style="background:${memberColor(c.by)}"></b>${esc(c.by)}</div></div>`).join('')}
        </div></div>`).join('')}
      <div class="diary-box">
        <h3>${ico('edit')} ${personal ? '我的私人日記' : '今天的日記'}</h3>
        ${others.map(([w, e]) => `<div class="card diary-other"><small>${esc(w)}</small><p>${esc(e.text)}</p></div>`).join('')}
        ${others.length ? `<small class="diary-label">${esc(me())} 的日記</small>` : ''}
        <textarea id="diaryText" class="diary-text" rows="4" placeholder="${personal ? '只寫給自己看的心情…' : '今天發生了什麼事？'}">${esc(mine)}</textarea>
        <p class="hint" id="saved">${personal ? '自動儲存，只有你看得到，不會出現在旅程回顧' : '自動儲存，旅伴會即時看到'}</p>
      </div>
      <button class="recap-btn" id="openRecap">${ico('book')} 看整趟旅程回顧</button>
    </section>`;
  bindDayStrip();
  bindScopeTabs();
  if ($('#playDay')) $('#playDay').onclick = () => openPlayer(state.day);
  $('#capture').onclick = captureMenu;
  $('#openRecap').onclick = () => { state.tab = 'recap'; render(); window.scrollTo(0, 0); };
  document.querySelectorAll('.moments [data-clip]').forEach(el => el.onclick = () => clipDialog(findClip(el.dataset.clip)));

  const day = state.day;
  let timer;
  const saveText = async value => {
    if (personal) await safely(store.setPrivateNote(state.id, day, { text: value, at: Date.now() }));
    else await safely(store.setDiary(state.id, day, { entries: { [me()]: { text: value, at: Date.now() } } }));
    const s = $('#saved'); if (s) s.textContent = '已儲存';
  };
  $('#diaryText').oninput = e => {
    $('#saved').textContent = '儲存中…';
    clearTimeout(timer);
    const v = e.target.value;
    timer = setTimeout(() => saveText(v), 600);
  };
  $('#diaryText').onblur = e => { clearTimeout(timer); if (e.target.value !== mine) saveText(e.target.value); };
}

/* ----- 拍攝與上傳 ----- */
// 片段要存到哪裡：shared 共編日記、mine 我的日記、both 兩邊都存（記住上次的選擇）
const SAVE_TO = [['shared', '共編日記'], ['mine', '我的日記'], ['both', '兩邊都存']];
const saveTo = () => localStorage.getItem('clipSaveTo') || (state.diaryScope === 'mine' ? 'mine' : 'shared');
const saveToPicker = () => `<div class="save-to"><span>存到</span><div class="segmented">${SAVE_TO.map(([k, l]) =>
  `<button type="button" data-st="${k}" class="${saveTo() === k ? 'active' : ''}">${l}</button>`).join('')}</div></div>`;
function bindSaveTo(root) {
  root.querySelectorAll('[data-st]').forEach(b => b.onclick = () => {
    localStorage.setItem('clipSaveTo', b.dataset.st);
    root.querySelectorAll('[data-st]').forEach(x => x.classList.toggle('active', x === b));
  });
}

function captureMenu() {
  openDialog({
    title: '記錄此刻',
    okText: '關閉',
    cancel: false,
    body: `
      <div class="cap-menu">
        <button type="button" id="cmPhoto">${ico('camera')}<span>拍照</span></button>
        <button type="button" id="cmVideo">${ico('clock')}<span>錄 ${CLIP_SECONDS} 秒影片</span></button>
        <button type="button" id="cmPick">${ico('book')}<span>從相簿選</span></button>
      </div>
      ${saveToPicker()}
      <p class="hint">影片會自動剪成 ${CLIP_SECONDS} 秒並壓縮，方便大家一起看。</p>
      <input type="file" id="cmPhotoIn" accept="image/*" capture="environment" hidden />
      <input type="file" id="cmPickIn" accept="image/*,video/*" multiple hidden />`,
  });
  const close = () => $('#dialog').close('cancel');
  bindSaveTo($('#dialogBody'));
  $('#cmPhoto').onclick = () => $('#cmPhotoIn').click();
  $('#cmPick').onclick = () => $('#cmPickIn').click();
  $('#cmVideo').onclick = () => { close(); recordClip(); };
  $('#cmPhotoIn').onchange = e => { const f = e.target.files[0]; close(); if (f) prepareFiles([f], true); };
  $('#cmPickIn').onchange = e => { const fs = [...e.target.files]; close(); if (fs.length) prepareFiles(fs, false); };
}

async function prepareFiles(files, fromCamera) {
  const ready = [];
  for (const [i, f] of files.entries()) {
    showBusy(files.length > 1 ? `處理中 ${i + 1} / ${files.length}…` : '處理中…');
    try {
      const time = fromCamera ? nowTime() : nowTime(new Date(f.lastModified || Date.now()));
      if (f.type.startsWith('video/')) ready.push({ ...(await squeezeVideo(f)), time });
      else ready.push({ type: 'photo', src: await shrink(f, 1280), time });
    } catch (err) { console.error(err); toast('這個檔案無法使用：' + (err.message || err)); }
  }
  hideBusy();
  if (ready.length === 1) captionDialog(ready[0]);
  else for (const c of ready) await saveClip({ ...c, toast: false });
  if (ready.length > 1) toast(`已加入 ${ready.length} 個片段`);
}

function captionDialog(clip) {
  openDialog({
    title: '加一句話',
    okText: '儲存片段',
    body: `
      <div class="cap-preview">${clip.type === 'video' ? `<video src="${clip.src}" autoplay muted loop playsinline></video>` : `<img src="${clip.src}" alt="" />`}</div>
      <label>說明（可不填）<input name="caption" maxlength="40" placeholder="例如：天守閣好壯觀" /></label>
      <label>時間<input type="time" name="time" value="${esc(clip.time)}" /></label>
      ${saveToPicker()}`,
    onOk: fd => saveClip({ ...clip, caption: (fd.get('caption') || '').trim(), time: fd.get('time') || clip.time }),
  });
  bindSaveTo($('#dialogBody'));
}

async function saveClip(c) {
  const doc = { day: state.day, type: c.type, src: c.src, caption: c.caption || '', time: c.time, by: me(), created: Date.now() };
  if (c.poster) doc.poster = c.poster;
  if (doc.src.length + (doc.poster || '').length > 1_000_000) { toast('檔案太大，請換一個比較短或比較小的'); return; }
  const to = saveTo();
  try {
    if (to !== 'mine') await store.addPhoto(state.id, doc);
    if (to !== 'shared') await store.addPrivateClip(state.id, { ...doc });
  } catch (err) { console.error(err); toast('上傳失敗：' + (err.code || err.message)); return; }
  if (c.toast !== false) toast(to === 'both' ? '已存到共編日記和我的日記' : to === 'mine' ? '已存到我的日記' : '已存到共編日記', 1800);
}

const blobToDataUrl = blob => new Promise((resolve, reject) => {
  const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob);
});
function pickVideoMime() {
  const list = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp8', 'video/webm'];
  return list.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
}
function frameToJpeg(source, w, h, max = 360) {
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.7);
}
function recordStream(stream, ms, bitrate = 900_000) {
  return new Promise((resolve, reject) => {
    const mimeType = pickVideoMime();
    const rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: bitrate, audioBitsPerSecond: 48_000 });
    const chunks = [];
    rec.ondataavailable = e => e.data.size && chunks.push(e.data);
    rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || mimeType || 'video/webm' }));
    rec.onerror = e => reject(e.error || e);
    rec.start(250);
    setTimeout(() => rec.state !== 'inactive' && rec.stop(), ms);
  });
}

// 相簿裡的影片：取前 3 秒、縮小重新錄一次，檔案才會夠小
async function squeezeVideo(file) {
  if (!window.MediaRecorder) throw new Error('這台裝置不支援影片處理');
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  Object.assign(v, { src: url, muted: true, playsInline: true });
  v.setAttribute('playsinline', '');
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('讀不到影片')); });
  const s = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(v.videoWidth * s / 2) * 2; c.height = Math.round(v.videoHeight * s / 2) * 2;
  const g = c.getContext('2d');
  v.currentTime = 0.1;
  await new Promise(res => { v.onseeked = res; setTimeout(res, 1500); });
  const poster = frameToJpeg(v, v.videoWidth, v.videoHeight);
  let on = true;
  const draw = () => { if (!on) return; g.drawImage(v, 0, 0, c.width, c.height); requestAnimationFrame(draw); };
  await v.play(); draw();
  const blob = await recordStream(c.captureStream(30), CLIP_SECONDS * 1000, 700_000);
  on = false; v.pause(); URL.revokeObjectURL(url);
  return { type: 'video', src: await blobToDataUrl(blob), poster };
}

// 開指定方向的鏡頭。facingMode 只寫字串時手機常常當成建議、直接開前鏡頭，
// 所以先用 exact 要求；不行再退回，最後再從裝置清單用名稱找後鏡頭。
async function openCamera(facing) {
  const md = navigator.mediaDevices;
  const size = { width: { ideal: 720 }, height: { ideal: 1280 } };
  const tries = [
    { video: { facingMode: { exact: facing }, ...size }, audio: true },
    { video: { facingMode: { exact: facing } }, audio: false },
    { video: { facingMode: facing }, audio: true },
    { video: { facingMode: facing }, audio: false },
  ];
  let stream, lastErr;
  for (const c of tries) {
    try { stream = await md.getUserMedia(c); break; } catch (err) { lastErr = err; }
  }
  if (!stream) throw lastErr;
  const got = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
  if (got && got !== facing) {
    // 開錯邊：照名稱找對的鏡頭（有權限之後 label 才拿得到）
    const want = facing === 'environment' ? /back|rear|environment|後/i : /front|user|face|前/i;
    const cam = (await md.enumerateDevices()).find(d => d.kind === 'videoinput' && want.test(d.label));
    if (cam) {
      const audio = stream.getAudioTracks().length > 0;
      stream.getTracks().forEach(t => t.stop());
      stream = await md.getUserMedia({ video: { deviceId: { exact: cam.deviceId }, ...size }, audio })
        .catch(() => md.getUserMedia({ video: { deviceId: { exact: cam.deviceId } }, audio: false }));
    }
  }
  return stream;
}

// 用相機直接錄 3 秒
async function recordClip() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { toast('這個瀏覽器不能直接錄影，請改用「從相簿選」'); return; }
  let facing = 'environment', stream;
  const ov = document.createElement('div');
  ov.className = 'recorder';
  ov.innerHTML = `<video playsinline muted autoplay></video>
    <div class="rec-top"><button type="button" class="rec-close">${ico('close')}</button><span>${CLIP_SECONDS} 秒</span><button type="button" class="rec-flip">翻轉</button></div>
    <div class="rec-bottom"><button type="button" class="rec-btn"><i></i></button><p>按一下開始錄 ${CLIP_SECONDS} 秒</p></div>`;
  document.body.append(ov);
  const video = ov.querySelector('video');
  const stop = () => stream && stream.getTracks().forEach(t => t.stop());
  const open = async () => {
    stop();
    try {
      stream = await openCamera(facing);
      video.srcObject = stream;
      // 前鏡頭像照鏡子一樣顯示（只影響預覽，錄下來的影片不變）
      ov.classList.toggle('selfie', facing === 'user');
    } catch (err) { console.error(err); toast('無法開啟相機：' + (err.message || err.name)); ov.remove(); }
  };
  const quit = () => { stop(); ov.remove(); };
  ov.querySelector('.rec-close').onclick = quit;
  ov.querySelector('.rec-flip').onclick = () => { facing = facing === 'environment' ? 'user' : 'environment'; open(); };
  ov.querySelector('.rec-btn').onclick = async e => {
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true; ov.classList.add('recording');
    ov.querySelector('p').textContent = '錄影中…';
    const time = nowTime();
    const poster = frameToJpeg(video, video.videoWidth || 720, video.videoHeight || 1280);
    try {
      const blob = await recordStream(stream, CLIP_SECONDS * 1000);
      const src = await blobToDataUrl(blob);
      quit();
      captionDialog({ type: 'video', src, poster, time });
    } catch (err) { console.error(err); toast('錄影失敗：' + (err.message || err)); quit(); }
  };
  await open();
}

/* ----- 片段詳細 ----- */
function clipDialog(c) {
  if (!c) return;
  openDialog({
    title: `${clipTime(c)}・${c.by}`,
    body: `
      <div class="cap-preview big">${c.type === 'video' ? `<video src="${c.src}" autoplay loop playsinline controls></video>` : `<img src="${c.src}" alt="" />`}</div>
      <label>說明<input name="caption" maxlength="40" value="${esc(c.caption || '')}" /></label>
      <label>時間<input type="time" name="time" value="${esc(clipTime(c))}" /></label>
      ${c.private ? '' : threadBlock('photo', c.id, c.day)}`,
    onDelete: () => safely((c.private ? store.removePrivateClip : store.removePhoto)(state.id, c.id)),
    onOk: fd => safely((c.private ? store.patchPrivateClip : store.patchPhoto)(state.id, c.id, { caption: (fd.get('caption') || '').trim(), time: fd.get('time') || clipTime(c) })),
  });
  if (!c.private) bindThread();
}

/* ----- 回顧播放：同一時段的片段放在同一個畫面 ----- */
function openPlayer(day) {
  const days = dateList(info().start, info().end);
  const steps = clipSteps(clipsOf(day));
  if (!steps.length) return;
  let i = 0, timer;
  const ov = document.createElement('div');
  ov.className = 'player';
  document.body.append(ov);
  document.body.style.overflow = 'hidden';
  const close = () => { clearTimeout(timer); ov.remove(); document.body.style.overflow = ''; };
  const show = () => {
    clearTimeout(timer);
    const st = steps[i];
    ov.innerHTML = `
      <div class="bars">${steps.map((_, k) => `<i class="${k < i ? 'on' : k === i ? 'run' : ''}"><b></b></i>`).join('')}</div>
      <header><div><b>Day ${days.indexOf(day) + 1}・${fmtDay(day)}</b><small>${esc(info().name)}・${new Set(clipsOf(day).map(c => c.by)).size} 位旅伴</small></div>
        <button type="button" class="pl-close">${ico('close')}</button></header>
      <div class="split n${st.clips.length}">${st.clips.map(c => `
        <div class="cell">${c.type === 'video' ? `<video src="${c.src}" autoplay muted loop playsinline></video>` : `<img src="${c.src}" alt="" />`}
          <span class="t">${esc(clipTime(c))}</span><span class="nm" style="background:${memberColor(c.by)}">${esc(c.by)}</span></div>`).join('')}</div>
      <div class="caps">${st.clips.filter(c => c.caption).map(c => `<p>${st.clips.length > 1 ? `<b style="background:${memberColor(c.by)}"></b>` : ''}${esc(c.caption)}</p>`).join('')}</div>
      <div class="tap prev"></div><div class="tap next"></div>
      <footer><button type="button" class="pl-share">${ico('share')} 分享</button><button type="button" class="p pl-save">${ico('camera')} 存成影片</button></footer>`;
    ov.style.setProperty('--dur', `${CLIP_SECONDS}s`);
    ov.querySelector('.pl-close').onclick = close;
    ov.querySelector('.prev').onclick = () => { i = Math.max(0, i - 1); show(); };
    ov.querySelector('.next').onclick = next;
    ov.querySelector('.pl-share').onclick = shareDayLink;
    ov.querySelector('.pl-save').onclick = () => { clearTimeout(timer); exportDayVideo(day, steps).finally(() => show()); };
    timer = setTimeout(next, CLIP_SECONDS * 1000);
  };
  const next = () => { if (i < steps.length - 1) { i++; show(); } else close(); };
  show();
}

async function shareDayLink() {
  const url = location.origin + location.pathname + location.search + '#r=' + state.id;
  if (navigator.share) { try { await navigator.share({ title: info().name + ' 回顧', url }); return; } catch { /* 改用複製 */ } }
  try { await navigator.clipboard.writeText(url); toast('已複製回顧連結'); } catch { prompt('回顧連結：', url); }
}

// 把整天的分格回顧畫進畫布，再錄成一支直式影片
async function exportDayVideo(day, steps) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { toast('這個瀏覽器不能存成影片'); return; }
  const days = dateList(info().start, info().end);
  const W = 720, H = 1280;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const load = c => new Promise(res => {
    if (c.type === 'video') {
      const v = document.createElement('video');
      Object.assign(v, { src: c.src, muted: true, loop: true, playsInline: true });
      v.setAttribute('playsinline', '');
      v.onloadeddata = () => res(v); v.onerror = () => res(null);
    } else { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = c.src; }
  });
  showBusy('製作影片中…');
  busyCancelled = false;
  const media = await Promise.all(steps.map(st => Promise.all(st.clips.map(load))));
  const font = '"PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif';
  const capFont = `"LXGW WenKai TC",${font}`;
  try { await document.fonts.load(`40px "LXGW WenKai TC"`, steps.flatMap(st => st.clips.map(c => c.caption || '')).join('') || '字'); } catch { /* 沒網路就用系統字 */ }
  const cover = (el, x, y, w, h) => {
    const sw = el.videoWidth || el.naturalWidth, sh = el.videoHeight || el.naturalHeight;
    if (!sw || !sh) return;
    const s = Math.max(w / sw, h / sh), dw = sw * s, dh = sh * s;
    g.save(); g.beginPath(); g.roundRect(x, y, w, h, 18); g.clip();
    g.drawImage(el, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh); g.restore();
  };
  const pill = (text, x, y, bg, fg = '#fff') => {
    g.font = `700 24px ${font}`;
    const w = g.measureText(text).width + 24;
    g.fillStyle = bg; g.beginPath(); g.roundRect(x, y, w, 38, 19); g.fill();
    g.fillStyle = fg; g.fillText(text, x + 12, y + 28);
    return w;
  };
  let k = 0, t0 = 0;
  const draw = now => {
    if (!t0) t0 = now;
    const el = (now - t0) / 1000;
    k = Math.min(steps.length - 1, Math.floor(el / CLIP_SECONDS));
    const st = steps[k], ms = media[k];
    g.fillStyle = '#1c201c'; g.fillRect(0, 0, W, H);
    steps.forEach((_, j) => { g.fillStyle = j < k ? '#fff' : 'rgba(255,255,255,.3)'; g.fillRect(24 + j * ((W - 48) / steps.length), 24, (W - 48) / steps.length - 6, 5); });
    { g.fillStyle = '#fff'; g.fillRect(24 + k * ((W - 48) / steps.length), 24, ((W - 48) / steps.length - 6) * ((el % CLIP_SECONDS) / CLIP_SECONDS), 5); }
    g.fillStyle = '#fff'; g.font = `800 34px ${font}`; g.fillText(`Day ${days.indexOf(day) + 1}・${fmtDay(day)}`, 28, 86);
    g.font = `400 22px ${font}`; g.globalAlpha = .75; g.fillText(info().name, 28, 120); g.globalAlpha = 1;
    const top = 150, bottom = H - 190, gap = 8, n = st.clips.length;
    const cols = n === 1 ? 1 : 2, rows = n <= 2 ? (n === 1 ? 1 : 2) : 2;
    const cw = cols === 1 ? W - 16 : (W - 16 - gap) / 2, ch = (bottom - top - (rows - 1) * gap) / rows;
    st.clips.forEach((c, j) => {
      const col = n === 2 ? 0 : j % cols, row = n === 2 ? j : Math.floor(j / cols);
      const x = 8 + col * (cw + gap), y = top + row * (ch + gap);
      const w = n === 2 ? W - 16 : (n === 3 && j === 2 ? W - 16 : cw);
      if (ms[j]) cover(ms[j], x, y, w, ch);
      pill(clipTime(c), x + 12, y + 12, 'rgba(255,255,255,.9)', '#2F3A2F');
      g.font = `700 24px ${font}`; const nw = g.measureText(c.by).width + 24;
      pill(c.by, x + w - nw - 12, y + 12, memberColor(c.by));
    });
    // 照片下方：每個片段的說明文字（手寫感字體），多張時前面加拍攝者顏色點
    const caps = st.clips.filter(c => c.caption);
    g.textAlign = 'center'; g.font = `400 40px ${capFont}`;
    caps.forEach((c, k) => {
      const y = H - 95 - (caps.length - 1) * 27 + k * 54;
      const tw = Math.min(g.measureText(c.caption).width, W - 100);
      if (n > 1) { g.fillStyle = memberColor(c.by); g.beginPath(); g.arc(W / 2 - tw / 2 - 18, y - 13, 7, 0, Math.PI * 2); g.fill(); }
      g.fillStyle = '#fff'; g.fillText(c.caption, W / 2 + (n > 1 ? 8 : 0), y, W - 100);
    });
    g.textAlign = 'left';
    if (raf !== null) raf = requestAnimationFrame(draw);
  };
  let raf = 0;
  media.flat().forEach(m => m instanceof HTMLVideoElement && m.play().catch(() => {}));
  raf = requestAnimationFrame(draw);
  try {
    const blob = await recordStream(cv.captureStream(30), steps.length * CLIP_SECONDS * 1000 + 300, 2_500_000);
    raf = null;
    media.flat().forEach(m => m instanceof HTMLVideoElement && m.pause());
    hideBusy();
    if (busyCancelled) return;
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
    const file = new File([blob], `day${days.indexOf(day) + 1}-recap.${ext}`, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: `${info().name} Day ${days.indexOf(day) + 1}` }); return; } catch { /* 改用下載 */ }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('影片已下載');
  } catch (err) { raf = null; hideBusy(); console.error(err); toast('存成影片失敗：' + (err.message || err)); }
}

// 整趟旅程做成 Reels 直式短影片（9:16、無配樂）：片頭 → 依日期時間播每個片段 → 片尾
function reelDialog() {
  const all = state.data.photos.filter(p => !p.private && (p.src || p.poster));
  if (!all.length) { toast('還沒有照片或影片，先到日記記錄一些片段吧'); return; }
  openDialog({
    title: '奇幻旅程',
    okText: '開始製作',
    body: `
      <p class="hint" style="margin:0">把全團的照片和影片依天、依小時分格快切，做成一支 9:16 直式短影片，做好可以直接分享到 IG。</p>
      <label>影片長度<select name="len">
        <option value="15">約 15 秒</option>
        <option value="30" selected>約 30 秒</option>
        <option value="60">約 60 秒</option>
      </select></label>
      <label class="check"><input type="checkbox" name="caps" checked /> 顯示照片說明文字</label>
      <p class="card warn" style="margin:0">♪ 影片沒有配樂。想要音樂可以自己用剪輯 App 加，或上傳到 IG Reels 時直接選喜歡的音樂。</p>
      <p class="hint" style="margin:0">共 ${all.length} 個片段。製作時會即時錄製，請保持畫面開著。</p>`,
    onOk: fd => exportTripReel({ seconds: +fd.get('len') || 30, captions: !!fd.get('caps') }),
  });
}

const MUSIC_TIP = '影片沒有配樂，上傳 IG 時可以選喜歡的音樂，或自己用剪輯 App 加。';
async function exportTripReel({ seconds = 30, captions = true } = {}) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { toast('這個瀏覽器不能存成影片'); return; }
  const t = info();
  const days = dateList(t.start, t.end);
  const shared = state.data.photos.filter(p => !p.private && (p.src || p.poster))
    .sort((a, b) => (a.day || '').localeCompare(b.day || '') || clipTime(a).localeCompare(clipTime(b)) || (a.created || 0) - (b.created || 0));
  // 依「天 → 小時」分格，同一小時最多 4 格拼在一起，像即時紀錄的快切
  let steps = [];
  for (const d of [...new Set(shared.map(c => c.day))]) clipSteps(shared.filter(c => c.day === d)).forEach(st => steps.push({ ...st, day: d }));
  const INTRO = 1.4, OUTRO = 1.6, DAYCARD = 0.7;
  const fit = () => {
    const dayCards = new Set(steps.map(s => s.day)).size * DAYCARD;
    return Math.max(3, seconds - INTRO - OUTRO - dayCards);
  };
  const maxSteps = Math.max(1, Math.floor(fit() / 0.9));
  if (steps.length > maxSteps) steps = Array.from({ length: maxSteps }, (_, i) => steps[Math.round(i * (steps.length - 1) / (maxSteps - 1 || 1))]);
  const per = Math.min(2.2, Math.max(0.9, fit() / steps.length));
  // 時間軸：片頭 → (每天開頭一張日卡) → 各格 → 片尾
  const timeline = [{ kind: 'intro', dur: INTRO }];
  steps.forEach((st, i) => {
    if (i === 0 || steps[i - 1].day !== st.day) timeline.push({ kind: 'day', day: st.day, dur: DAYCARD });
    timeline.push({ kind: 'step', st, idx: i, dur: per });
  });
  timeline.push({ kind: 'outro', dur: OUTRO });
  let acc = 0; timeline.forEach(s => { s.at = acc; acc += s.dur; });
  const total = acc;

  const W = 720, H = 1280, GAP = 6;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const font = '"SF Pro Display","PingFang TC","Noto Sans TC","Helvetica Neue",sans-serif';
  const load = c => new Promise(res => {
    if (c.type === 'video' && c.src) {
      const v = document.createElement('video');
      Object.assign(v, { src: c.src, muted: true, loop: true, playsInline: true, preload: 'auto' });
      v.setAttribute('playsinline', '');
      v.onloadeddata = () => res(v); v.onerror = () => res(null);
    } else { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = c.type === 'video' ? c.poster : c.src; }
  });
  showBusy('製作奇幻旅程影片中…');
  busyCancelled = false;
  const media = await Promise.all(steps.map(st => Promise.all(st.clips.map(load))));
  const DOW = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const dayLabel = d => { const x = new Date(d + 'T00:00:00'); return `${x.getMonth() + 1}.${x.getDate()} ${DOW[x.getDay()]}`; };
  const txt = (s, x, y, size, weight, align = 'left', alpha = 1, spacing = 0) => {
    g.font = `${weight} ${size}px ${font}`; g.textAlign = align; g.globalAlpha = alpha; g.fillStyle = '#fff';
    if ('letterSpacing' in g) g.letterSpacing = `${spacing}px`;
    g.fillText(s, x, y);
    if ('letterSpacing' in g) g.letterSpacing = '0px';
    g.globalAlpha = 1; g.textAlign = 'left';
  };
  const cover = (el, x, y, w, h, zoom = 1) => {
    if (!el) { g.fillStyle = '#222'; g.fillRect(x, y, w, h); return; }
    const sw = el.videoWidth || el.naturalWidth, sh = el.videoHeight || el.naturalHeight;
    if (!sw || !sh) return;
    const s = Math.max(w / sw, h / sh) * zoom, dw = sw * s, dh = sh * s;
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
    g.drawImage(el, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh); g.restore();
  };
  // 分格版型：1 整版、2 上下、3 上一下二、4 田字
  const cells = n => {
    const h2 = (H - GAP) / 2, w2 = (W - GAP) / 2;
    if (n === 1) return [[0, 0, W, H]];
    if (n === 2) return [[0, 0, W, h2], [0, h2 + GAP, W, h2]];
    if (n === 3) return [[0, 0, W, h2], [0, h2 + GAP, w2, h2], [w2 + GAP, h2 + GAP, w2, h2]];
    return [[0, 0, w2, h2], [w2 + GAP, 0, w2, h2], [0, h2 + GAP, w2, h2], [w2 + GAP, h2 + GAP, w2, h2]];
  };
  const ease = x => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
  const bars = el => {
    const n = steps.length, bw = (W - 48 - (n - 1) * 4) / n;
    const doneSteps = timeline.filter(s => s.kind === 'step' && s.at + s.dur <= el).length;
    const cur = timeline.find(s => s.kind === 'step' && el >= s.at && el < s.at + s.dur);
    for (let i = 0; i < n; i++) {
      const x = 24 + i * (bw + 4);
      g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(x, 22, bw, 3);
      const f = i < doneSteps ? 1 : cur && cur.idx === i ? (el - cur.at) / cur.dur : 0;
      if (f > 0) { g.fillStyle = '#fff'; g.fillRect(x, 22, bw * f, 3); }
    }
  };
  let playing = -1, t0 = 0, raf = 0;
  const draw = now => {
    if (!t0) t0 = now;
    const el = (now - t0) / 1000;
    const seg = timeline.find(s => el >= s.at && el < s.at + s.dur) || timeline[timeline.length - 1];
    const lt = el - seg.at;
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    if (seg.kind === 'intro') {
      const a = ease(lt / 0.4);
      txt('TRAVEL LOG', 56, H / 2 - 92, 24, 600, 'left', a * .6, 6);
      txt(t.name, 56, H / 2 - 20 + (1 - a) * 20, 76, 800, 'left', a);
      txt(`${t.start.replace(/-/g, '.')} — ${t.end.slice(5).replace('-', '.')}`, 56, H / 2 + 40, 28, 500, 'left', a * .75, 2);
      g.fillStyle = '#E5484D'; g.globalAlpha = (Math.floor(el * 2) % 2) ? .35 : 1;
      g.beginPath(); g.arc(W - 70, 80, 10, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
      txt('REC', W - 52, 89, 24, 700, 'left', .9, 2);
    } else if (seg.kind === 'day') {
      const a = ease(lt / 0.25);
      const no = days.indexOf(seg.day) + 1;
      txt(`DAY ${no || ''}`, W / 2, H / 2 + 10, 120, 800, 'center', a, 4);
      txt(dayLabel(seg.day), W / 2, H / 2 + 66, 30, 500, 'center', a * .7, 6);
    } else if (seg.kind === 'step') {
      const { st, idx } = seg, ms = media[idx];
      if (playing !== idx) {
        (media[playing] || []).forEach(m => m instanceof HTMLVideoElement && m.pause());
        ms.forEach(m => { if (m instanceof HTMLVideoElement) { m.currentTime = 0; m.play().catch(() => {}); } });
        playing = idx;
      }
      const cs = cells(st.clips.length);
      st.clips.forEach((c, j) => {
        const [x, y, w, h] = cs[j];
        // 每格依序快速彈入，照片慢慢推近
        const pop = ease((lt - j * 0.07) / 0.22);
        if (pop <= 0) return;
        const m = ms[j];
        const zoom = (m instanceof HTMLVideoElement ? 1 : 1 + 0.05 * (lt / seg.dur)) * (1.06 - 0.06 * pop);
        g.globalAlpha = pop; cover(m, x, y, w, h, zoom); g.globalAlpha = 1;
        // 小標：拍的人
        txt(c.by || '', x + 18, y + h - 20, 22, 600, 'left', .9 * pop);
        if (captions && c.caption && st.clips.length <= 2) txt(c.caption, x + 18, y + h - 52, 30, 700, 'left', pop);
      });
      // 上方漸層＋進度條＋日期，左下角大時間
      const grd = g.createLinearGradient(0, 0, 0, 170); grd.addColorStop(0, 'rgba(0,0,0,.5)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd; g.fillRect(0, 0, W, 170);
      bars(el);
      txt(`DAY ${days.indexOf(st.day) + 1}  ·  ${dayLabel(st.day)}`, 24, 64, 22, 600, 'left', .9, 3);
      const clock = clipTime(st.clips[0]) || `${st.hour}:00`;
      g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 16;
      txt(clock, W - 28, H - (st.clips.length >= 2 ? H / 2 + 24 : 60), 96, 800, 'right', 1, -2);
      g.shadowBlur = 0;
    } else {
      (media[playing] || []).forEach(m => m instanceof HTMLVideoElement && m.pause());
      const a = ease(lt / 0.4);
      txt(t.name, W / 2, H / 2 - 10, 60, 800, 'center', a);
      txt(`${days.length} DAYS · ${shared.length} MOMENTS`, W / 2, H / 2 + 44, 24, 600, 'center', a * .65, 5);
      txt('旅行手帳', W / 2, H - 90, 22, 500, 'center', a * .5, 4);
    }
    if (raf !== null) raf = requestAnimationFrame(draw);
  };
  raf = requestAnimationFrame(draw);
  try {
    const blob = await recordStream(cv.captureStream(30), total * 1000 + 300, 3_500_000);
    raf = null;
    media.flat().forEach(m => m instanceof HTMLVideoElement && m.pause());
    hideBusy();
    if (busyCancelled) return;
    const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
    const file = new File([blob], `reels-${t.start || "trip"}.${ext}`, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: `${t.name} 奇幻旅程` }); toast(MUSIC_TIP, 6000); return; } catch { /* 改用下載 */ }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('奇幻旅程影片已下載。' + MUSIC_TIP, 6000);
  } catch (err) { raf = null; hideBusy(); console.error(err); toast('製作影片失敗：' + (err.message || err)); }
}

// 照片縮小後直接存進資料庫（每張要小於 1MB），免費方案就能用
async function shrink(file, maxSide = 1400) {
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i); i.onerror = reject;
    i.src = URL.createObjectURL(file);
  });
  let max = maxSide, quality = 0.8, out;
  do {
    const s = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    out = c.toDataURL('image/jpeg', quality);
    max *= 0.8; quality = Math.max(0.5, quality - 0.1);
  } while (out.length > 700_000 && max > 300);
  URL.revokeObjectURL(img.src);
  return out;
}

/* ---------- 排時間＋交通 ---------- */
const LEG_ICON = { transit: 'train', driving: 'car', walking: 'walk' };
const fmtMin = m => (m >= 60 ? `${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}` : `${m} 分`);
const toMin = t => { const [h, m] = (t || '').split(':').map(Number); return h * 60 + (m || 0); };
const toTime = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function directionsUrl(a, b, mode = 'transit') {
  const u = new URL('https://www.google.com/maps/dir/');
  u.searchParams.set('api', '1');
  u.searchParams.set('origin', a.place);
  u.searchParams.set('destination', b.place);
  u.searchParams.set('travelmode', mode);
  return u.toString();
}
const STAY_HOURS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const STAY_MINS = Array.from({ length: 12 }, (_, i) => i * 5);

function scheduleDialog(items) {
  const list = items.slice();
  const firstTime = list.find(i => i.time)?.time || '09:00';
  openDialog({
    title: `${fmtDay(state.day)} 排時間`,
    okText: '估算交通並排時間',
    body: `
      <p class="hint">每個地方想待多久？已經填過的會沿用。接著 AI 會估算景點之間的交通，幫你排出每一站的時間，套用前可以先看。</p>
      <div class="grid2">
        <label>出發時間<input type="time" name="startAt" value="${esc(firstTime)}" required /></label>
        <label>交通方式<select name="mode">
          <option value="transit">大眾運輸</option><option value="driving">開車</option><option value="walking">步行</option>
        </select></label>
      </div>
      <div class="stay-list">${list.map((it, i) => `
        <label class="stay-row"><span><b>${i + 1}.</b> ${esc(it.title)}${it.place ? '' : '<small>（沒填地點，不估交通）</small>'}</span>
          <span class="stay-hm">${(() => { const v = it.stay ?? 60, h = Math.min(10, Math.floor(v / 60)), m = v % 60;
            const mm = STAY_MINS.includes(m) ? STAY_MINS : [...STAY_MINS, m].sort((a, b) => a - b);
            return `<select name="stayh-${it.id}" aria-label="小時">${STAY_HOURS.map(x => `<option value="${x}" ${x === h ? 'selected' : ''}>${x}</option>`).join('')}</select><i>小時</i>
            <select name="staym-${it.id}" aria-label="分鐘">${mm.map(x => `<option value="${x}" ${x === m ? 'selected' : ''}>${x}</option>`).join('')}</select><i>分</i>`; })()}</span>
        </label>`).join('')}
      </div>
      <label class="check"><input type="checkbox" name="keepFixed" checked />保留已經寫好的時間（例如班機、訂位）</label>`,
    onOk: async fd => {
      const mode = fd.get('mode');
      const stays = Object.fromEntries(list.map(it => [it.id, (Number(fd.get('stayh-' + it.id)) || 0) * 60 + (Number(fd.get('staym-' + it.id)) || 0)]));
      const keepFixed = !!fd.get('keepFixed');
      const placed = list.filter(i => i.place);
      busyCancelled = false;
      showBusy('準備中…');
      let legs = [];
      try {
        if (placed.length > 1) {
          legs = await store.aiTravelLegs({
            stops: placed.map(i => i.place), mode, area: info().destName || info().name,
            onStep: m => { if (!busyCancelled) showBusy(m); },
          });
        }
        if (busyCancelled) return;
      } catch (e) {
        console.error(e);
        if (busyCancelled) return;
        hideBusy();
        return showAiError(e);
      }
      hideBusy();
      // 依序排：上一站結束＋交通時間 = 下一站開始；有固定時間的就以固定時間為準
      let t = toMin(fd.get('startAt'));
      const plan = list.map((it, i) => {
        if (keepFixed && it.time && i > 0) t = Math.max(t, toMin(it.time));
        if (keepFixed && it.time && i === 0) t = toMin(it.time);
        const start = t;
        t += stays[it.id];
        const pi = placed.indexOf(it);
        const leg = pi >= 0 && pi < placed.length - 1 && legs[pi] ? { minutes: Math.max(1, Math.round(legs[pi].minutes)), how: legs[pi].how, mode } : null;
        if (leg) t += leg.minutes;
        return { it, time: toTime(start), stay: stays[it.id], leg };
      });
      previewSchedule(plan);
    },
  });
}

function previewSchedule(plan) {
  openDialog({
    title: '排好了，看一下',
    okText: '套用',
    body: `
      <p class="hint">交通時間是 AI 估的，點路線可以在 Google 地圖看實際班次。</p>
      <ol class="sched">${plan.map((p, i) => `
        <li><b>${p.time}</b> ${esc(p.it.title)} <small>停留 ${fmtMin(p.stay)}</small></li>
        ${p.leg ? `<li class="leg"><a target="_blank" rel="noopener" href="${esc(directionsUrl(p.it, plan.slice(i + 1).find(x => x.it.place).it, p.leg.mode))}">${ico(LEG_ICON[p.leg.mode] || 'train')} ${esc(p.leg.how || '')}（約 ${fmtMin(p.leg.minutes)}）›</a></li>` : ''}`).join('')}
      </ol>`,
    onOk: async () => {
      await Promise.all(plan.map(p => safely(store.patchItem(state.id, p.it.id, { time: p.time, stay: p.stay, leg: p.leg }))));
      toast('已套用時間和交通');
    },
  });
}

/* ---------- 匯出到 Google 我的地圖 ---------- */
// 我的地圖可以匯入 CSV，並自己用「地點」欄位找位置，所以不需要座標
function myMapsCsv() {
  const days = dateList(info().start, info().end);
  const stops = itemsOf('plan').filter(i => i.place)
    .sort((a, b) => a.day.localeCompare(b.day) || (a.time || '99').localeCompare(b.time || '99'));
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['名稱', '地點', '天數', '日期', '時間', '備註', 'Google 地圖連結']];
  for (const it of stops) {
    const at = (it.mapUrl || '').match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    rows.push([it.title, at ? `${at[1]},${at[2]}` : it.place, `Day ${days.indexOf(it.day) + 1}`, it.day, it.time, it.note, isUrl(it.mapUrl) ? it.mapUrl : '']);
  }
  return { csv: '\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n'), count: stops.length };
}

function myMapsDialog() {
  const { count } = myMapsCsv();
  openDialog({
    title: '存到 Google 我的地圖',
    okText: '關閉',
    body: count ? `
      <p>會把這趟旅行 <b>${count} 個有填地點的行程</b>做成一張你自己的 Google 地圖，手機的 Google 地圖 App 也看得到。</p>
      <button type="button" class="primary" id="dlCsv">① 下載景點檔（CSV）</button>
      <ol class="steps">
        <li>② 打開 <a href="https://www.google.com/maps/d/" target="_blank" rel="noopener">Google 我的地圖</a>，按「建立新地圖」，名稱改成「${esc(info().name)}」。</li>
        <li>③ 在「未命名的圖層」下按「匯入」，選剛剛下載的檔案。</li>
        <li>④ 問「選擇放置地標的欄位」時勾 <b>地點</b>；問「地標標題」時選 <b>名稱</b>，按完成。</li>
        <li>⑤ 想用顏色分每一天：按圖層的「統一樣式」→「依據資料欄位設定樣式」選 <b>天數</b>。</li>
      </ol>
      <p class="hint">之後在手機 Google 地圖 →「你的地圖」或「已儲存」→「地圖」就能看到。行程有更新時重新匯出、匯入一次即可。</p>`
      : '<p>還沒有填「地點」的行程。先在行程裡填上地點再匯出。</p>',
  });
  const dl = $('#dlCsv');
  if (dl) dl.onclick = () => {
    const blob = new Blob([myMapsCsv().csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `trip-places-${info().start}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('已下載，接著到 Google 我的地圖匯入');
  };
}

/* ---------- AI 匯入行程 ---------- */
const fileToBase64 = file => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1]);
  r.onerror = reject;
  r.readAsDataURL(file);
});

function importPlanDialog() {
  openDialog({
    title: '自動產生行程',
    okText: '開始整理',
    body: `
      <p class="hint">上傳行程表的截圖、照片、PDF 或文字檔，或直接貼上整趟旅行的行程文字，AI 會自動分配到每一天。匯入前可以先檢查。</p>
      <fieldset><legend>這些內容是</legend>
        <label class="check"><input type="radio" name="scope" value="all" checked />整趟旅程（自動分到各天）</label>
        <label class="check"><input type="radio" name="scope" value="day" />只有 ${fmtDay(state.day)} 這一天</label>
      </fieldset>
      <label>選擇檔案（可多選）<input type="file" name="files" multiple accept="image/*,application/pdf,.txt,.md,.csv,text/plain" /></label>
      <label>或貼上文字<textarea name="text" rows="8" placeholder="例如：&#10;Day1&#10;06:25 到中部機場&#10;晚上 大須商店街&#10;Day2&#10;09:00 名古屋城…"></textarea></label>`,
    onOk: async fd => {
      const picked = fd.getAll('files').filter(f => f && f.size);
      const onlyDay = fd.get('scope') === 'day' ? state.day : '';
      let text = (fd.get('text') || '').trim();
      if (!picked.length && !text) return toast('請選擇檔案或貼上文字');
      const files = [];
      try {
        for (const f of picked) {
          if (f.type.startsWith('image/')) files.push({ mimeType: 'image/jpeg', data: (await shrink(f, 2000)).split(',')[1] });
          else if (f.type === 'application/pdf') files.push({ mimeType: 'application/pdf', data: await fileToBase64(f) });
          else text += '\n\n' + await f.text();
        }
      } catch (e) { console.error(e); return toast('讀取檔案失敗：' + e.message); }
      busyCancelled = false;
      showBusy('準備中…');
      let items;
      try {
        items = await store.aiItinerary({ text, files, start: info().start, end: info().end, onlyDay, onStep: m => { if (!busyCancelled) showBusy(m); } });
        if (busyCancelled) return;
      } catch (e) {
        console.error(e);
        if (busyCancelled) return;
        hideBusy();
        return showAiError(e, text ? () => {
          const local = parseItineraryText(text, onlyDay);
          if (!local.length) return toast('沒有找到行程內容');
          previewImport(local);
        } : null);
      }
      hideBusy();
      if (!items.length) return toast('沒有找到行程內容，換個檔案或貼文字試試');
      previewImport(items);
    },
  });
}

// 不用 AI 的簡單整理：認得「Day 2」「第二天」「1/27」這類分段，和每行開頭的時間
const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function cnToNum(t) {
  if (/^\d+$/.test(t)) return Number(t);
  if (t === '十') return 10;
  if (t[0] === '十') return 10 + (CN_NUM[t[1]] || 0);
  if (t.length === 1) return CN_NUM[t] || 0;
  if (t[1] === '十') return (CN_NUM[t[0]] || 0) * 10 + (CN_NUM[t[2]] || 0);
  return 0;
}
function parseItineraryText(text, onlyDay = '') {
  const days = dateList(info().start, info().end);
  const year = info().start.slice(0, 4);
  // 先把被截斷的行接回去（括號沒關的、下一行是括號結尾的）
  const raw = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const lines = [];
  for (const l of raw) {
    const prev = lines[lines.length - 1];
    const open = prev ? (prev.match(/[（(]/g) || []).length - (prev.match(/[）)]/g) || []).length : 0;
    if (prev && open > 0) lines[lines.length - 1] = prev + l; else lines.push(l);
  }
  const out = [];
  let day = onlyDay || days[0];
  for (let line of lines) {
    const header = line.match(/^(?:day|d)\s*(\d{1,2})\b[\s:：.\-、]*/i)
      || line.match(/^第\s*([一二三四五六七八九十\d]{1,3})\s*[天日][\s:：.\-、]*/)
      || line.match(/^(\d{1,2})\s*[\/月]\s*(\d{1,2})\s*日?(?:\s*[（(][^）)]*[）)])?[\s:：.\-、]*/);
    if (header && !onlyDay) {
      if (header.length === 3 && header[2]) {
        const d = `${year}-${String(header[1]).padStart(2, '0')}-${String(header[2]).padStart(2, '0')}`;
        if (days.includes(d)) day = d;
      } else {
        const n = cnToNum(header[1]);
        if (n >= 1 && days[n - 1]) day = days[n - 1];
      }
      line = line.slice(header[0].length).trim();
      if (!line) continue;
    }
    line = line.replace(/^[\s☀🌛🌙🌞☀️⭐️•・\-*＊]+/u, '').trim();
    const tm = line.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
    const time = tm ? `${tm[1].padStart(2, '0')}:${tm[2]}` : '';
    let title = line.replace(/^(\d{1,2}\s*[:：]\s*\d{2}[、,，\s]*)+/, '').replace(/^(早上|上午|中午|下午|傍晚|晚上)[：:]\s*/, '').trim();
    const period = (line.match(/^(?:[☀🌛🌙\s]*)?(早上|上午|中午|下午|傍晚|晚上)/) || [])[1];
    if (!title) continue;
    out.push({ day, time, title: title.slice(0, 60), place: '', note: [period, title.length > 60 ? title : ''].filter(Boolean).join('，') });
  }
  return out;
}

// 把錯誤翻成看得懂的話，並附上原始訊息方便回報
function showAiError(e, fallback) {
  const raw = String(e?.message || e);
  const detail = raw.replace(/^.*?Error fetching from \S+:\s*/, '').replace(/\s*\(AI\/[\w-]+\)\s*$/, '');
  const reason =
    /App Check/i.test(raw) ? '網站驗證（App Check）沒有通過'
    : /429|overloaded|quota/i.test(raw) ? 'AI 目前太忙，請過一分鐘再試'
    : /abort|timeout|逾時/i.test(raw) ? 'AI 回應太慢，請再試一次'
    : /load failed|failed to fetch|network/i.test(raw) ? '連不上 AI 伺服器，請確認網路（或關掉 VPN、廣告阻擋）後再試'
    : /api-not-enabled|PERMISSION_DENIED|403/.test(raw) ? 'Firebase 的 AI 功能沒有開啟'
    : /JSON|Unexpected token/i.test(raw) ? 'AI 回傳的格式有問題，請再試一次'
    : '發生未預期的錯誤';
  openDialog({
    title: '整理失敗',
    okText: fallback ? '改用簡單整理（不用 AI）' : '知道了',
    cancel: !!fallback,
    body: `<p>${esc(reason)}</p>
      ${fallback ? '<p class="hint">也可以改用簡單整理：依照「Day 1」「第二天」「1/27」這類標題分天，每行當一個行程。</p>' : ''}
      <p class="hint">錯誤細節（回報問題時可截圖）：<br><code class="err">${esc(detail.slice(0, 400))}</code></p>`,
    onOk: fallback ? () => fallback() : null,
  });
}

let busyCancelled = false;
function showBusy(msg) {
  let el = $('#busy');
  if (!el) { el = document.createElement('div'); el.id = 'busy'; document.body.append(el); }
  el.innerHTML = `<div><span class="spinner"></span><p>${esc(msg)}</p><button type="button" id="busyCancel">取消</button></div>`;
  $('#busyCancel').onclick = () => { busyCancelled = true; hideBusy(); };
  el.hidden = false;
}
function hideBusy() { const el = $('#busy'); if (el) el.hidden = true; }

function previewImport(items) {
  const days = dateList(info().start, info().end);
  const sorted = items.slice().sort((a, b) => (a.day || '').localeCompare(b.day || '') || (a.time || '99').localeCompare(b.time || '99'));
  const groups = [...new Set(sorted.map(i => i.day || ''))];
  openDialog({
    title: `找到 ${items.length} 個行程`,
    okText: '加入行程',
    body: `
      <p class="hint">取消勾選不要的項目。加入後還是可以逐筆修改。</p>
      <div class="import-list">${groups.map(g => `
        <h4>${days.includes(g) ? `Day ${days.indexOf(g) + 1} · ${fmtDay(g)}` : `${esc(g) || '沒有日期'}（不在旅程日期內，預設不加入）`}</h4>
        ${sorted.map((it, i) => it.day === g || (!it.day && !g) ? `
          <label class="check import-item"><input type="checkbox" name="pick" value="${i}" ${days.includes(it.day) ? 'checked' : ''} />
            <span><b>${esc(it.time) || '—'}</b> ${esc(it.title)}${it.place ? `<small>${ico('pin')} ${esc(it.place)}</small>` : ''}${it.note ? `<small>${esc(it.note)}</small>` : ''}</span></label>` : '').join('')}`).join('')}
      </div>`,
    onOk: async fd => {
      const picks = fd.getAll('pick').map(Number);
      const now = Date.now();
      await Promise.all(picks.map((i, n) => {
        const it = sorted[i];
        return safely(store.putItem(state.id, {
          kind: 'plan', created: now + n, day: days.includes(it.day) ? it.day : state.day,
          time: /^\d{1,2}:\d{2}$/.test(it.time || '') ? it.time.padStart(5, '0') : '',
          title: it.title.trim(), place: (it.place || '').trim(), note: (it.note || '').trim(),
        }));
      }));
      const first = sorted[picks[0]];
      if (first && days.includes(first.day)) state.day = first.day;
      toast(`已加入 ${picks.length} 個行程`);
      render();
    },
  });
}

/* ---------- 訂位資訊卡 ---------- */
const BOOK_TYPES = { transport: ['train', '交通'], flight: ['plane', '機票'], hotel: ['hotel', '住宿'], food: ['food', '餐廳'], car: ['car', '租車'], train: ['train', '交通'], ticket: ['ticket', '門票 / 活動'], other: ['flag', '其他'] };
const BOOK_TABS = [['move', 'train', '交通'], ['hotel', 'hotel', '住宿'], ['food', 'food', '餐廳']];
const bookTab = t => (t === 'hotel' || t === 'food') ? t : 'move';
// 交通工具：每種有自己的圖示與欄位名稱
const MODES = {
  plane: { label: '飛機', icon: 'plane', co: '航空公司', no: '航班編號', from: '出發機場', to: '抵達機場', dep: '起飛', arr: '抵達', fromT: '出發航廈', toT: '抵達航廈', seat: '座位', bag: '行李', dur: '飛行' },
  hsr: { label: '高鐵 / 新幹線', icon: 'train', co: '', no: '車次', from: '出發站', to: '抵達站', dep: '發車', arr: '抵達', fromT: '', toT: '', seat: '車廂 / 座位', bag: '', dur: '車程' },
  train: { label: '火車 / 電車', icon: 'train', co: '', no: '車次', from: '出發站', to: '抵達站', dep: '發車', arr: '抵達', fromT: '', toT: '', seat: '車廂 / 座位', bag: '', dur: '車程' },
  bus: { label: '巴士 / 客運', icon: 'bus', co: '', no: '班次', from: '上車站', to: '下車站', dep: '發車', arr: '抵達', fromT: '', toT: '', seat: '座位', bag: '', dur: '車程' },
  taxi: { label: '計程車 / 接送', icon: 'car', co: '', no: '車號', from: '上車地點', to: '目的地', dep: '上車', arr: '預計抵達', fromT: '', toT: '', seat: '', bag: '', dur: '車程', fare: '費用' },
  rental: { label: '租車', icon: 'car', co: '租車公司', no: '車型', from: '取車地點', to: '還車地點', dep: '取車', arr: '還車', fromT: '', toT: '', seat: '', bag: '', dur: '', fare: '費用' },
  ferry: { label: '船 / 渡輪', icon: 'ship', co: '', no: '班次', from: '出發港', to: '抵達港', dep: '開船', arr: '抵達', fromT: '', toT: '', seat: '座位 / 艙等', bag: '', dur: '航程' },
  other: { label: '其他', icon: 'flag', co: '', no: '班次', from: '出發地', to: '抵達地', dep: '出發', arr: '抵達', fromT: '', toT: '', seat: '座位', bag: '', dur: '時間', fare: '費用' },
};
const isMove = b => ['transport', 'flight', 'train', 'car'].includes(b.type) || !BOOK_TYPES[b.type];
const modeOf = b => b.mode || ({ flight: 'plane', train: 'train', car: 'rental' }[b.type]) || 'plane';
const mapsSearch = q => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
const nightsOf = b => (b.date && b.endDate) ? Math.max(0, Math.round((new Date(b.endDate) - new Date(b.date)) / 864e5)) : 0;
const field = (label, v, full = false) => v ? `<div class="${full ? 'full' : ''}"><small>${label}</small><span>${esc(v)}</span></div>` : '';
const stub = (label, code) => code ? `<div class="stub"><span>${label} <code>${esc(code)}</code></span><button class="copy" data-copy="${esc(code)}">複製</button></div>` : '';
const linksRow = b => (b.address || b.phone) ? `<div class="links">
  ${b.address ? `<a target="_blank" rel="noopener" href="${esc(mapsSearch(b.address))}">${ico('pin')} 開啟地圖</a>` : ''}
  ${b.phone ? `<a href="tel:${esc(b.phone)}">${ico('phone')} ${esc(b.phone)}</a>` : ''}</div>` : '';

// 搭乘成員：沒指定（空陣列）= 全團
const ridersOf = b => (b.riders && b.riders.length ? b.riders : info().members);
const ridesMe = b => !isMove(b) || ridersOf(b).includes(me());
const ridersTag = b => {
  if (!b.riders || !b.riders.length || b.riders.length >= info().members.length) return '<div class="riders all">全團</div>';
  return `<div class="riders">${b.riders.map(n => `<span><b style="background:${memberColor(n)}">${esc(n.slice(0, 1))}</b>${esc(n)}</span>`).join('')}</div>`;
};

function moveCard(b) {
  const m = MODES[modeOf(b)] || MODES.other;
  const big = v => `<b class="${(v || '').length > 3 ? 'long' : ''}">${esc(v || '—')}</b>`;
  return `
  <article class="bk" data-id="${b.id}">
    <div class="bk-top"><span class="mode">${ico(m.icon)} ${m.label}</span>${b.leg ? `<span class="leg-tag">${esc(b.leg)}</span>` : ''} <small>${b.date ? fmtDay(b.date) : ''}</small></div>
    ${ridersTag(b)}
    <div class="route">
      <div class="end">${big(b.from)}<small>${esc(b.fromName || '')}</small></div>
      <div class="mid"><i></i>${b.duration ? `${m.dur || ''}約 ${esc(b.duration)}` : ''}</div>
      <div class="end r">${big(b.to)}<small>${esc(b.toName || '')}</small></div>
    </div>
    <div class="grid">
      ${m.co ? field(m.co, b.airline) : ''}${field(m.no, b.flightNo)}
      ${field(m.dep, b.time)}${field(m.arr, b.arrTime)}
      ${m.fromT ? field(m.fromT, b.fromTerminal) : ''}${m.toT ? field(m.toT, b.toTerminal) : ''}
      ${m.seat ? field(m.seat, b.seat) : ''}${m.bag ? field(m.bag, b.baggage) : ''}
      ${m.fare ? field(m.fare, b.fare) : ''}${field('電話', b.phone)}
      ${field('備註', b.note, true)}
    </div>
    ${stub('確認碼', b.code)}
  </article>`;
}

const md = d => fmtDay(d).split('（')[0];
const wk = d => '週' + ((fmtDay(d).match(/（(.)）/) || [])[1] || '');

function hotelCard(b) {
  const n = nightsOf(b);
  return `
  <article class="bk" data-id="${b.id}">
    <div class="bk-top">${esc(b.title)} <small>${n ? `${n} 晚` : ''}</small></div>
    <div class="hstay">
      <div class="d"><small>入住</small><b>${b.date ? md(b.date) : '—'}</b><em>${b.date ? wk(b.date) : ''} ${esc(b.time ? b.time + ' 後' : '')}</em></div>
      <div class="n">${n ? `<span>${n} 晚</span>` : ''}<i></i>${esc(b.room || '')}</div>
      <div class="d"><small>退房</small><b>${b.endDate ? md(b.endDate) : '—'}</b><em>${b.endDate ? wk(b.endDate) : ''} ${esc(b.outTime ? b.outTime + ' 前' : '')}</em></div>
    </div>
    <div class="grid">${field('地址', b.address, true)}${field('付款', b.pay)}${field('備註', b.note, true)}</div>
    ${linksRow(b)}
    ${stub('訂房編號', b.code)}
  </article>`;
}

function foodCard(b) {
  return `
  <article class="bk" data-id="${b.id}">
    <div class="rest">
      <div class="when"><small>${b.date ? fmtDay(b.date) : '日期未定'}</small><b>${esc(b.time || '—')}</b></div>
      <div><h3>${esc(b.title)}</h3><p>${[b.menu, b.people ? `${b.people} 位` : ''].filter(Boolean).map(esc).join('・')}</p></div>
    </div>
    ${b.note ? `<p class="bk-note">${esc(b.note)}</p>` : ''}
    ${linksRow(b)}
    ${stub('訂位編號', b.code)}
  </article>`;
}

function otherCard(b) {
  const [icon, label] = BOOK_TYPES[b.type] || BOOK_TYPES.other;
  return `
  <article class="bk" data-id="${b.id}">
    <div class="bk-top">${ico(icon)} ${esc(b.title)} <small>${label}${b.date ? ' · ' + fmtDay(b.date) : ''} ${esc(b.time || '')}</small></div>
    <div class="grid">${field('地址', b.address, true)}${field('備註', b.note, true)}</div>
    ${linksRow(b)}
    ${stub('確認碼', b.code)}
  </article>`;
}

function bookBanner(tab, list) {
  const now = today();
  const next = list.find(b => (b.date || '') >= now) || list[0];
  if (!list.length) return '';
  if (tab === 'move') {
    const f = list.filter(isMove).filter(ridesMe);
    const nf = f.find(b => (b.date || '') >= now) || f[0];
    if (!nf) return '';
    const m = MODES[modeOf(nf)] || MODES.other;
    const tip = modeOf(nf) === 'plane' ? '記得提早 2～3 小時到機場報到' : `${m.label}${nf.from ? `・${esc(nf.from)} 出發` : ''}`;
    return `<div class="banner"><b>${f.length}</b><span>筆${info().members.length > 1 ? '我的' : ''}交通・下一個：${nf.date ? fmtDay(nf.date) : ''} ${esc(nf.time || '')} ${esc(m.label)}<br>${tip}</span></div>`;
  }
  if (tab === 'hotel') {
    // 晚數：每筆住宿涵蓋的夜晚（沒填退房日算 1 晚），同一晚重複只算一次；飯店數：同名只算一間
    const key = b => (b.title || '').replace(/\s+/g, '').toLowerCase();
    const nightSet = new Set();
    for (const b of list) {
      if (!b.date) continue;
      const n = Math.max(1, nightsOf(b));
      for (let i = 0; i < n; i++) nightSet.add(addDays(b.date, i));
    }
    const hotels = new Set(list.map(key).filter(Boolean)).size || list.length;
    // 同一間飯店連續入住合併成一段
    const stays = [];
    for (const b of [...list].filter(b => b.date).sort((x, y) => x.date.localeCompare(y.date))) {
      const end = addDays(b.date, Math.max(1, nightsOf(b)));
      const last = stays[stays.length - 1];
      if (last && last.key === key(b) && last.end >= b.date) { if (end > last.end) last.end = end; }
      else stays.push({ key: key(b), title: b.title, start: b.date, end });
    }
    const md2 = d => fmtDay(d).replace(/（.*/, '');
    const nights = nightSet.size;
    return `<div class="banner"><b>${nights || list.length}</b><span>${nights ? '晚住宿' : '筆住宿'}・${hotels} 間飯店<br>${stays.slice(0, 2).map(st => `${md2(st.start)}–${md2(st.end)} ${esc(st.title)}`).join('，')}</span></div>`;
  }
  return `<div class="banner"><b>${list.length}</b><span>家餐廳已訂位<br>下一個：${next.date ? fmtDay(next.date) : ''} ${esc(next.time || '')} ${esc(next.title)}</span></div>`;
}

function renderBookings() {
  const tab = BOOK_TABS.some(t => t[0] === state.bookTab) ? state.bookTab : 'move';
  const all = itemsOf('booking').sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || (a.time || '').localeCompare(b.time || ''));
  const list = all.filter(b => bookTab(b.type) === tab);
  const multi = info().members.length > 1;
  const mineOnly = multi && state.moveMine;
  const moves = list.filter(isMove).filter(b => !mineOnly || ridesMe(b));
  const others = tab === 'move' ? list.filter(b => !isMove(b)) : [];
  const [, icon, label] = BOOK_TABS.find(t => t[0] === tab);
  const hints = { move: '機票、火車、高鐵、巴士、計程車都放這裡；新增時選交通工具，欄位會自動換。', hotel: '入住、退房時間和地址都在卡片上，點「開啟地圖」直接導航。', food: '依日期排好，訂位時間、人數和訂位編號一目了然。' };
  $('#view').innerHTML = `
    <div class="btabs">${BOOK_TABS.map(([k, i, l]) => `<button data-bt="${k}" class="${k === tab ? 'on' : ''}">${ico(i)}${l}</button>`).join('')}</div>
    ${bookBanner(tab, list)}
    <section class="bk-sec">
      <h2>${ico(icon)} ${label}</h2>
      <p class="sub">${hints[tab]}</p>
      ${tab === 'move' && multi ? `<div class="segmented move-scope">
        <button data-mm="all" class="${mineOnly ? '' : 'active'}">全部交通</button>
        <button data-mm="mine" class="${mineOnly ? 'active' : ''}">只看我的（${esc(me())}）</button>
      </div>` : ''}
      ${list.length ? '' : `<p class="empty">還沒有${label}資料</p>`}
      ${list.length && tab === 'move' && mineOnly && !moves.length ? '<p class="empty">還沒有你搭乘的交通</p>' : ''}
      <div class="bookings">
        ${tab === 'move' ? moves.map(moveCard).join('') : list.map(tab === 'hotel' ? hotelCard : foodCard).join('')}
        ${others.length ? `<h3>其他票券</h3>${others.map(otherCard).join('')}` : ''}
      </div>
      <div class="bk-actions">
        <button class="add" id="addBook">＋ 手動新增${label}</button>
        <button class="add scan" id="scanBook">${ico('camera')} 掃描截圖自動新增</button>
      </div>
      <input type="file" id="scanIn" accept="image/*,application/pdf" multiple hidden />
    </section>`;
  document.querySelectorAll('[data-bt]').forEach(b => b.onclick = () => { state.bookTab = b.dataset.bt; render(); });
  document.querySelectorAll('[data-mm]').forEach(b => b.onclick = () => { state.moveMine = b.dataset.mm === 'mine'; render(); });
  $('#scanBook').onclick = () => $('#scanIn').click();
  $('#scanIn').onchange = e => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) scanBookings(fs); };
  $('#addBook').onclick = () => editBooking({ kind: 'booking', type: tab === 'move' ? 'transport' : tab, mode: 'plane', title: '', date: info().start, time: '', endDate: '', code: '', address: '', phone: '', note: '', leg: tab === 'move' ? (list.length ? '回程' : '去程') : '', created: Date.now() }, true);
  document.querySelectorAll('.bookings .bk').forEach(c => c.onclick = e => {
    if (e.target.closest('a, button')) return;
    editBooking(all.find(x => x.id === c.dataset.id), false);
  });
  document.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('已複製'); } catch { prompt('確認碼：', b.dataset.copy); }
  });
}

const BOOK_FIELDS = {
  transport: ['mode', 'leg', 'airline', 'flightNo', 'from', 'fromName', 'to', 'toName', 'date', 'time', 'arrTime', 'duration', 'fromTerminal', 'toTerminal', 'seat', 'baggage', 'fare', 'phone', 'code', 'note'],
  hotel: ['title', 'date', 'time', 'endDate', 'outTime', 'room', 'pay', 'address', 'phone', 'code', 'note'],
  food: ['title', 'date', 'time', 'people', 'menu', 'address', 'phone', 'code', 'note'],
  other: ['title', 'date', 'time', 'endDate', 'address', 'phone', 'code', 'note'],
};

function bookingForm(b) {
  const v = k => esc(b[k] || '');
  const inp = (k, label, extra = '') => `<label>${label}<input name="${k}" value="${v(k)}" ${extra} /></label>`;
  if (isMove(b)) {
    const mode = modeOf(b);
    const row = (key, k, label, extra = '') => `<label data-f="${key}"><span>${label}</span><input name="${k}" value="${v(k)}" ${extra} /></label>`;
    return `
    <div class="grid2">
      <label>交通工具<select name="mode" id="modeSel">${Object.entries(MODES).map(([k, m]) => `<option value="${k}" ${k === mode ? 'selected' : ''}>${m.label}</option>`).join('')}</select></label>
      <label>行程<select name="leg">${['', '去程', '回程', '轉乘', '當地移動'].map(x => `<option value="${x}" ${x === (b.leg || '') ? 'selected' : ''}>${x || '—'}</option>`).join('')}</select></label>
    </div>
    <fieldset class="riders-pick"><legend>誰搭這班？（沒搭的取消勾選）</legend>${info().members.map(n => `
      <label class="check"><input type="checkbox" name="riders" value="${esc(n)}" ${!b.riders || !b.riders.length || b.riders.includes(n) ? 'checked' : ''} /> ${esc(n)}</label>`).join('')}
      <input name="newRiders" class="riders-new" placeholder="＋ 加旅伴（多位用空格隔開）" /></fieldset>
    <label>日期<input type="date" name="date" value="${v('date')}" /></label>
    <div class="grid2">${row('co', 'airline', '')}${row('no', 'flightNo', '', 'autocapitalize="characters"')}</div>
    <div class="grid2">${row('from', 'from', '')}${row('fromN', 'fromName', '補充說明', 'placeholder="可不填"')}</div>
    <div class="grid2">${row('to', 'to', '')}${row('toN', 'toName', '補充說明', 'placeholder="可不填"')}</div>
    <div class="grid2"><label data-f="dep"><span></span><input type="time" name="time" value="${v('time')}" /></label><label data-f="arr"><span></span><input type="time" name="arrTime" value="${v('arrTime')}" /></label></div>
    ${row('dur', 'duration', '', 'placeholder="例如 2 小時 10 分"')}
    <div class="grid2">${row('fromT', 'fromTerminal', '')}${row('toT', 'toTerminal', '')}</div>
    <div class="grid2">${row('seat', 'seat', '')}${row('bag', 'baggage', '')}</div>
    <div class="grid2">${row('fare', 'fare', '')}${row('phone', 'phone', '電話', 'type="tel"')}</div>
    ${inp('code', '確認碼 / 訂位代號', 'autocapitalize="characters"')}
    <label>備註<textarea name="note" rows="2">${v('note')}</textarea></label>`;
  }
  if (b.type === 'hotel') return `
    ${inp('title', '飯店名稱', 'required placeholder="名古屋站前飯店"')}
    <div class="grid2"><label>入住日<input type="date" name="date" value="${v('date')}" /></label><label>入住時間<input type="time" name="time" value="${v('time')}" /></label></div>
    <div class="grid2"><label>退房日<input type="date" name="endDate" value="${v('endDate')}" /></label><label>退房時間<input type="time" name="outTime" value="${v('outTime')}" /></label></div>
    <div class="grid2">${inp('room', '房型', 'placeholder="雙人房・含早餐"')}${inp('pay', '付款', 'placeholder="已付清 / 現場付"')}</div>
    ${inp('address', '地址')}${inp('phone', '電話', 'type="tel"')}
    ${inp('code', '訂房編號', 'autocapitalize="characters"')}
    <label>備註<textarea name="note" rows="2">${v('note')}</textarea></label>`;
  if (b.type === 'food') return `
    ${inp('title', '餐廳名稱', 'required placeholder="矢場豚排 矢場町本店"')}
    <div class="grid2"><label>日期<input type="date" name="date" value="${v('date')}" /></label><label>時間<input type="time" name="time" value="${v('time')}" /></label></div>
    <div class="grid2">${inp('people', '人數', 'inputmode="numeric" placeholder="4"')}${inp('menu', '想吃什麼', 'placeholder="味噌豬排"')}</div>
    ${inp('address', '地址')}${inp('phone', '電話', 'type="tel"')}
    ${inp('code', '訂位編號', 'autocapitalize="characters"')}
    <label>備註<textarea name="note" rows="2">${v('note')}</textarea></label>`;
  return `
    <label>類型<select name="type">${Object.entries(BOOK_TYPES).map(([k, [, l]]) => `<option value="${k}" ${k === b.type ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    ${inp('title', '名稱', 'required')}
    <div class="grid2"><label>日期<input type="date" name="date" value="${v('date')}" /></label><label>時間<input type="time" name="time" value="${v('time')}" /></label></div>
    <label>結束日（可不填）<input type="date" name="endDate" value="${v('endDate')}" /></label>
    ${inp('code', '確認碼')}${inp('address', '地址')}${inp('phone', '電話', 'type="tel"')}
    <label>備註<textarea name="note" rows="2">${v('note')}</textarea></label>`;
}

// ---------- 機場搜尋：輸入城市、機場名稱或代號，自動帶出三碼代號 ----------
let airportsPromise;
const loadAirports = () => (airportsPromise ||= fetch('airports.json').then(r => r.json()).catch(() => { airportsPromise = null; return []; }));
const norm = t => (t || '').toLowerCase().replace(/[臺]/g, '台').replace(/\s+/g, '');
function searchAirports(list, q) {
  const k = norm(q);
  if (!k) return [];
  const out = [];
  for (const a of list) {
    const [code, name, city, country, zh] = a;
    const c = code.toLowerCase(), n = norm(name), ci = norm(city), z = norm(zh), co = norm(country);
    let score = -1;
    if (c === k) score = 100;
    else if (z && z.startsWith(k)) score = 90;
    else if (z && z.includes(k)) score = 80;
    else if (ci.startsWith(k)) score = 70;
    else if (c.startsWith(k)) score = 65;
    else if (n.includes(k) || ci.includes(k)) score = 50;
    else if (co === k) score = 30;
    if (score >= 0) out.push([score + (zh ? 5 : 0), a]);
  }
  return out.sort((x, y) => y[0] - x[0]).slice(0, 8).map(x => x[1]);
}
const airportLabel = a => a[4] || [a[2], a[3]].filter(Boolean).join('・');

function attachAirportSearch(input, nameInput) {
  const wrap = input.closest('label');
  const box = document.createElement('div');
  box.className = 'ap-list'; box.hidden = true;
  wrap.append(box);
  let list = [];
  const isPlane = () => $('#modeSel')?.value === 'plane';
  const pick = a => {
    input.value = a[0];
    if (nameInput && (!nameInput.value || nameInput.dataset.auto)) { nameInput.value = airportLabel(a); nameInput.dataset.auto = '1'; }
    box.hidden = true; box.innerHTML = '';
  };
  input.addEventListener('input', async () => {
    if (!isPlane()) { box.hidden = true; return; }
    list = await loadAirports();
    const found = searchAirports(list, input.value);
    box.innerHTML = found.map((a, i) => `<button type="button" data-i="${i}"><b>${a[0]}</b><span>${esc(airportLabel(a))}<small>${esc(a[1])}${a[3] && a[4] ? '・' + esc(a[3]) : ''}</small></span></button>`).join('')
      || (input.value.trim() ? '<p>找不到，試試城市名稱或英文</p>' : '');
    box.hidden = !box.innerHTML;
    box.querySelectorAll('button').forEach(b => b.onmousedown = b.ontouchstart = e => { e.preventDefault(); pick(found[+b.dataset.i]); });
  });
  input.addEventListener('blur', () => setTimeout(async () => {
    box.hidden = true; box.innerHTML = '';
    if (!isPlane()) return;
    // 打了中文名稱沒有點選：自動換成最相符的代號
    const v = input.value.trim();
    if (v && !/^[A-Za-z]{3}$/.test(v)) { const f = searchAirports(await loadAirports(), v)[0]; if (f) pick(f); }
    else if (/^[A-Za-z]{3}$/.test(v)) { input.value = v.toUpperCase(); const f = (await loadAirports()).find(a => a[0] === input.value); if (f && nameInput && !nameInput.value) nameInput.value = airportLabel(f); }
  }, 150));
  if (nameInput) nameInput.addEventListener('input', () => delete nameInput.dataset.auto);
}

// ---------- 掃描訂位截圖 ----------
const KIND_TAB = { transport: 'move', hotel: 'hotel', food: 'food' };
async function scanBookings(picked) {
  const files = [];
  try {
    for (const f of picked) {
      if (f.type.startsWith('image/')) files.push({ mimeType: 'image/jpeg', data: (await shrink(f, 2000)).split(',')[1] });
      else if (f.type === 'application/pdf') files.push({ mimeType: 'application/pdf', data: await fileToBase64(f) });
    }
  } catch (e) { console.error(e); return toast('讀取檔案失敗：' + e.message); }
  busyCancelled = false;
  showBusy('準備中…');
  let found;
  try {
    found = await store.aiBookings({ files, year: info().start.slice(0, 4), onStep: m => { if (!busyCancelled) showBusy(m); } });
  } catch (e) {
    hideBusy();
    if (!busyCancelled) showAiError(e);
    return;
  }
  hideBusy();
  if (busyCancelled) return;
  if (!found.length) return toast('沒有在圖片裡找到訂位資料');
  const airports = found.some(b => b.mode === 'plane') ? await loadAirports() : [];
  for (const b of found) {
    if (b.mode === 'plane') for (const [k, n] of [['from', 'fromName'], ['to', 'toName']]) {
      const a = airports.find(x => x[0] === (b[k] || '').toUpperCase());
      if (a) { b[k] = a[0]; if (a[4]) b[n] = a[4]; }
    }
  }
  const desc = b => b.kind === 'transport'
    ? `${(MODES[b.mode] || MODES.other).label} ${[b.airline, b.flightNo].filter(Boolean).join(' ')}｜${b.from || '?'} → ${b.to || '?'}`
    : b.kind === 'hotel' ? `住宿｜${b.title}${b.endDate ? `（${b.date} ～ ${b.endDate}）` : ''}` : `餐廳｜${b.title}`;
  openDialog({
    title: `找到 ${found.length} 筆訂位`,
    okText: '加入訂位',
    body: `
      <p class="hint">取消勾選不要的項目，加入後還可以逐筆修改。</p>
      <div class="import-list">${found.map((b, i) => `
        <label class="check"><input type="checkbox" name="pick" value="${i}" checked />
          <span><b>${esc(b.date || '日期未定')} ${esc(b.time || '')}</b> ${esc(desc(b))}${b.code ? `<small>確認碼 ${esc(b.code)}</small>` : ''}</span></label>`).join('')}</div>`,
    onOk: async fd => {
      const picks = fd.getAll('pick').map(Number);
      for (const i of picks) {
        const b = found[i];
        const type = b.kind === 'transport' ? 'transport' : b.kind;
        const keep = BOOK_FIELDS[type] || BOOK_FIELDS.other;
        const item = { kind: 'booking', type, created: Date.now() + i };
        for (const k of keep) item[k] = String(b[k] ?? '').trim();
        if (type === 'transport') item.title = [item.airline, item.flightNo].filter(Boolean).join(' ') || `${item.from}→${item.to}`;
        await safely(store.putItem(state.id, item));
      }
      if (picks.length) { state.bookTab = KIND_TAB[found[picks[0]].kind] || 'move'; render(); toast(`已加入 ${picks.length} 筆訂位`); }
    },
  });
}

// 依交通工具切換欄位名稱，沒用到的欄位藏起來
function applyModeLabels() {
  const sel = $('#modeSel');
  if (!sel) return;
  const m = MODES[sel.value] || MODES.other;
  const names = { co: m.co, no: m.no, from: m.from, to: m.to, dep: m.dep + '時間', arr: m.arr + '時間', dur: m.dur ? `${m.dur}時間（可不填）` : '', fromT: m.fromT, toT: m.toT, seat: m.seat, bag: '', fare: m.fare || '', fromN: '', toN: '', phone: '' };
  document.querySelectorAll('#dialogBody [data-f]').forEach(l => {
    const key = l.dataset.f;
    if (!(key in names)) return;
    const text = names[key];
    l.hidden = !text;
    l.querySelector('span').textContent = text;
  });
  const fromIn = $('#dialogBody [name=from]'), toIn = $('#dialogBody [name=to]');
  const ph = sel.value === 'plane' ? ['搜尋城市或機場，例如 台北', '例如 名古屋 或 NGO'] : sel.value === 'taxi' ? ['飯店', '名古屋城'] : ['名古屋', '京都'];
  fromIn.placeholder = ph[0]; toIn.placeholder = ph[1];
}

function editBooking(b, isNew) {
  const kind = isMove(b) ? 'transport' : BOOK_FIELDS[b.type] ? b.type : 'other';
  const label = kind === 'transport' ? '交通' : (BOOK_TYPES[b.type] || BOOK_TYPES.other)[1];
  openDialog({
    title: `${isNew ? '新增' : '編輯'}${label}`,
    body: bookingForm(b),
    onDelete: isNew ? null : () => safely(store.removeItem(state.id, b.id)),
    onOk: fd => {
      const data = Object.fromEntries([...BOOK_FIELDS[kind], ...(kind === 'other' ? ['type'] : [])].map(k => [k, (fd.get(k) || '').trim()]));
      if (kind === 'transport') {
        if (data.mode === 'plane') { for (const k of ['from', 'to']) if (/^[a-z]{3}$/i.test(data[k])) data[k] = data[k].toUpperCase(); }
        data.type = 'transport';
        data.title = [data.airline, data.flightNo].filter(Boolean).join(' ') || `${data.from}→${data.to}`;
      }
      if (kind === 'transport') {
        const members = info().members;
        const added = [...new Set((fd.get('newRiders') || '').split(/[\s,，、]+/).map(x => x.trim()).filter(x => x && !members.includes(x)))];
        const all = [...members, ...added];
        const picked = [...fd.getAll('riders'), ...added];
        data.riders = !picked.length || picked.length >= all.length ? [] : picked;
        return (async () => {
          for (const n of added) await safely(store.addMember(state.id, n));
          return safely(store.putItem(state.id, { ...b, ...data }));
        })();
      }
      return safely(store.putItem(state.id, { ...b, ...data }));
    },
  });
  if (kind === 'transport') {
    applyModeLabels(); $('#modeSel').onchange = applyModeLabels;
    attachAirportSearch($('#dialogBody [name=from]'), $('#dialogBody [name=fromName]'));
    attachAirportSearch($('#dialogBody [name=to]'), $('#dialogBody [name=toName]'));
    $('#dialogBody [name=from]').autocomplete = $('#dialogBody [name=to]').autocomplete = 'off';
  }
}

/* ---------- 旅程回顧 ---------- */
function renderRecap() {
  const t = info();
  const days = dateList(t.start, t.end);
  const plans = itemsOf('plan');
  const photos = state.data.photos.filter(p => !p.private).sort((a, b) => a.created - b.created);
  const total = itemsOf('expense').reduce((s, e) => s + inBase(e), 0);
  // 封面：自己選的圖優先，否則用第一天（有照片的最早那天）最早的一張
  const firstClip = photos.filter(p => p.src || p.poster).sort((a, b) => (a.day || '').localeCompare(b.day || '') || clipTime(a).localeCompare(clipTime(b)) || (a.created || 0) - (b.created || 0))[0];
  const cover = t.cover || (firstClip && (firstClip.type === 'video' ? firstClip.poster : firstClip.src));
  $('#view').innerHTML = `
    <article class="recap">
      <header class="recap-hero" ${cover ? `style="background-image:linear-gradient(transparent 30%, rgba(0,0,0,.65)), url('${cover}')"` : ''}>
        ${state.readonly ? '' : `<div class="cover-actions no-print">
          <button type="button" id="coverPick">${ico('camera')} 更換封面</button>
          ${t.cover ? '<button type="button" id="coverReset">用第一張照片</button>' : ''}
          <input type="file" id="coverIn" accept="image/*" hidden />
        </div>`}
        <h2>${esc(t.name)}</h2>
        <p>${esc(t.start)} ～ ${esc(t.end)} · ${esc(t.members.join('、'))}</p>
      </header>
      <div class="recap-stats">
        <div><strong>${days.length}</strong><small>天</small></div>
        <div><strong>${plans.length}</strong><small>個行程</small></div>
        <div><strong>${photos.length}</strong><small>個片段</small></div>
        <div><strong>${money(total, '')}</strong><small>${esc(baseCur())} 總花費</small></div>
      </div>
      ${state.readonly ? '' : `<div class="row no-print">
        <button class="primary" id="shareRecap">分享回顧連結</button>
        <button id="reelRecap" class="reel-btn"><i class="rec-dot"></i>奇幻旅程</button>
        <button id="printRecap">列印 / 存成 PDF</button>
        <button id="closeRecap">返回日記</button>
      </div>`}
      ${days.map((d, i) => {
        const dp = plans.filter(p => p.day === d).sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
        const entries = Object.entries(state.data.diary[d]?.entries || {}).filter(([, e]) => e.text);
        const ph = photos.filter(p => p.day === d);
        const talk = commentsOfDay(d);
        const dayRx = reactCounts(state.data.diary[d]);
        const dayPolls = itemsOf('poll').filter(p => p.day === d && pollStats(p).votes.length);
        if (!dp.length && !entries.length && !ph.length && !talk.length && !dayPolls.length) return '';
        return `
        <section class="recap-day">
          <h3><span>Day ${i + 1}</span> ${fmtDay(d)}</h3>
          ${dp.length ? `<p class="recap-route">${dp.map(p => esc(p.title)).join(' → ')}</p>` : ''}
          ${entries.map(([who, e]) => `<blockquote><p>${esc(e.text)}</p><cite>— ${esc(who)}</cite></blockquote>`).join('')}
          ${ph.length ? `<div class="recap-photos">${ph.map(p => `<figure>${p.type === 'video' ? `<video src="${p.src}" ${p.poster ? `poster="${p.poster}"` : ''} muted loop playsinline controls preload="none"></video>` : `<img src="${p.src}" alt="" loading="lazy" />`}${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}${clipBadge(p)}</figure>`).join('')}</div>` : ''}
          ${dayPolls.map(p => { const { by, sorted } = pollStats(p); const w = p.options.find(o => o.id === p.closed) || sorted[0];
            return `<p class="recap-poll">${ico('vote')} ${esc(p.question)} <span>→</span> <strong>${esc(w.title)}</strong><small>${by[w.id].length} 票</small></p>`; }).join('')}
          ${talk.length || dayRx.length ? `<div class="recap-wall">
            <h4>${ico('chat')} 旅伴留言牆 ${dayRx.map(([e, ws]) => `<span class="rx">${rx(e)}<b>${ws.length}</b></span>`).join('')}</h4>
            ${talk.map(c => `<p class="rw">${avatar(c.who)}<span><strong>${esc(c.who)}</strong>${commentWhere(c) ? `<em>${esc(commentWhere(c))}</em>` : ''}<br />${esc(c.text)}</span></p>`).join('')}
          </div>` : ''}
        </section>`;
      }).join('')}
      ${state.readonly ? `<p class="hint center">用「旅行手帳」記錄的旅程</p>` : ''}
    </article>`;
  document.querySelectorAll('.recap-photos img').forEach(img => img.onclick = () => {
    $('#lightbox img').src = img.src; $('#lightbox').hidden = false;
  });
  if (state.readonly) return;
  $('#closeRecap').onclick = () => { state.tab = 'diary'; render(); };
  $('#coverPick').onclick = () => $('#coverIn').click();
  $('#coverIn').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    toast('封面上傳中…');
    try {
      let src = await shrink(f, 1200);
      if (src.length > 400_000) src = await shrink(f, 900);
      await store.updateTrip(state.id, { cover: src });
      toast('封面已更換，旅伴也會看到');
    } catch (err) { console.error(err); toast('更換失敗：' + (err.code || err.message)); }
  };
  if ($('#coverReset')) $('#coverReset').onclick = () => safely(store.updateTrip(state.id, { cover: '' })).then(() => toast('已改回第一張照片'));
  $('#printRecap').onclick = () => window.print();
  $('#reelRecap').onclick = reelDialog;
  $('#shareRecap').onclick = async () => {
    const url = location.origin + location.pathname + location.search + '#r=' + state.id;
    if (navigator.share) { try { await navigator.share({ title: t.name + ' 回顧', url }); return; } catch { /* 改用複製 */ } }
    try { await navigator.clipboard.writeText(url); toast('已複製回顧連結（對方只能看，不會進入編輯畫面）'); }
    catch { prompt('複製回顧連結：', url); }
  };
}

/* ---------- 啟動 ---------- */
$('#backBtn').onclick = goBack;
$('#menuBtn').onclick = openDrawer;
$('#drawerMask').onclick = closeDrawer;
$('#drawerClose').onclick = closeDrawer;
$('#settingsBtn').onclick = editTrip;
$('#shareBtn').onclick = share;
$('#lightbox').onclick = () => { $('#lightbox').hidden = true; };
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => {
  if (state.tab === b.dataset.tab) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  state.tab = b.dataset.tab; render(); window.scrollTo(0, 0); animateView('tab');
});

/* ---------- 頁面切換（像 LINE）：往下一層從右邊滑進來，返回時往右滑出去 ---------- */
// 頁面層級：首頁 → 旅行日記 → 旅程
const RANK = { home: 0, journal: 1, trip: 2 };
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
// iPhone 的 Safari 自己有左滑返回的動畫，那時候不要再多播一次
const iosBrowser = /iP(hone|ad|od)/.test(navigator.userAgent) && !standalone;
const pageScroll = {};

function animateView(kind) {
  if (reduceMotion.matches) return;
  const v = $('#view');
  v.classList.remove('nav-in-forward', 'nav-in-back', 'nav-in-tab');
  void v.offsetWidth;
  v.classList.add('nav-in-' + kind);
  v.addEventListener('animationend', () => v.classList.remove('nav-in-' + kind), { once: true });
}

function navigate(dir, update) {
  const from = state.page;
  if (from) pageScroll[from] = window.scrollY;
  const run = async () => {
    const r = update();
    window.scrollTo(0, dir === 'back' ? pageScroll[state.page] || 0 : 0);
    await r;
  };
  if (reduceMotion.matches || dir === 'none') return run();
  if (document.startViewTransition) {
    const html = document.documentElement;
    html.dataset.nav = dir;
    const vt = document.startViewTransition(run);
    vt.finished.finally(() => { if (html.dataset.nav === dir) delete html.dataset.nav; });
    return vt.updateCallbackDone;
  }
  // 舊一點的瀏覽器：只讓新頁面滑進來
  const p = run();
  animateView(dir);
  return p;
}

// 進到下一頁：記在瀏覽歷史裡，手機的「返回」手勢和左上角返回鍵就會回到同一個地方
function pushPage(hash) {
  if (location.hash === hash) return route();
  history.pushState({ inApp: 1 }, '', hash);
  route();
}
function goBack() {
  if (history.state && history.state.inApp) history.back();
  else navigate('back', showHome);
}

let swipedBack = false;
function route(e) {
  const m = location.hash.match(/([tr])=([a-z0-9]+)/);
  const to = m ? 'trip' : location.hash === '#journal' ? 'journal' : 'home';
  if (to === 'trip' && state.page === 'trip' && state.id === m[2]) return;
  if (to !== 'trip' && to === state.page) return;
  const show = to === 'trip' ? () => openTrip(m[2], m[1] === 'r') : to === 'journal' ? showJournal : showHome;
  if (swipedBack) { swipedBack = false; show(); animateView('back'); return; }
  if (!state.page || (e && iosBrowser)) return show();
  navigate(RANK[to] > RANK[state.page] ? 'forward' : RANK[to] < RANK[state.page] ? 'back' : 'tab', show);
}

// 加到主畫面的 iPhone 沒有瀏覽器的返回手勢：從螢幕左邊緣往右滑就返回
(function edgeSwipeBack() {
  if (!(navigator.standalone === true || (standalone && /iP(hone|ad|od)/.test(navigator.userAgent)))) return;
  const v = $('#view');
  let x0 = 0, y0 = 0, t0 = 0, dx = 0, on = false, horiz = null;
  addEventListener('touchstart', e => {
    const t = e.touches[0];
    on = e.touches.length === 1 && t.clientX < 24 && !$('#backBtn').hidden && !$('#dialog').open && !$('#drawer').classList.contains('open');
    if (!on) return;
    x0 = t.clientX; y0 = t.clientY; t0 = Date.now(); dx = 0; horiz = null;
  }, { passive: true });
  addEventListener('touchmove', e => {
    if (!on) return;
    const t = e.touches[0];
    const mx = t.clientX - x0, my = t.clientY - y0;
    if (horiz === null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) horiz = mx > Math.abs(my);
    if (!horiz) { if (horiz === false) on = false; return; }
    dx = Math.max(0, mx);
    v.style.transition = 'none';
    v.style.transform = `translateX(${dx}px)`;
    v.style.boxShadow = '-8px 0 24px rgba(0,0,0,.12)';
  }, { passive: true });
  const end = () => {
    if (!on) return; on = false;
    if (!horiz) return;
    const fast = dx / Math.max(1, Date.now() - t0) > 0.5;
    const go = dx > innerWidth * 0.33 || (fast && dx > 40);
    v.style.transition = 'transform .22s cubic-bezier(.2,.8,.2,1)';
    v.style.transform = go ? 'translateX(100%)' : '';
    setTimeout(() => {
      v.style.transition = v.style.transform = v.style.boxShadow = '';
      if (go) {
        // 舊頁面已經滑出去了，新頁面直接從左邊接上（不再播一次整頁動畫）
        if (history.state && history.state.inApp) { swipedBack = true; history.back(); }
        else { navigate('none', showHome); animateView('back'); }
      }
    }, 220);
  };
  addEventListener('touchend', end); addEventListener('touchcancel', end);
})();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
}

(async () => {
  if (!store.configured && !location.search.includes('emulator')) {
    $('#view').innerHTML = `<section><p class="empty">還沒設定雲端資料庫。<br />請依照 README 把 Firebase 設定貼進 <code>firebase-config.js</code>。</p></section>`;
    window.__booted = true;
    return;
  }
  // 開機不能卡在網路上：每一步最多等幾秒，等不到就先把畫面開出來，資料之後會自己同步
  const step = (name, p, ms) => { window.__bootStep = name; return Promise.race([p, new Promise(r => setTimeout(() => { console.warn('開機逾時', name); r(); }, ms))]); };
  try {
    await step('登入', store.init(), 6000);
  } catch (e) {
    console.error(e);
    $('#view').innerHTML = `<section><p class="empty">連不上雲端資料庫：${esc(e.message)}</p></section>`;
    window.__booted = true;
    return;
  }
  if (store.account()) { await step('帳號資料', pullProfile().catch(e => console.warn('profile', e)), 4000); startProfileWatch(); }
  window.__bootStep = '首頁';
  if (location.search.includes('emulator')) window.__test = { pullProfile, showHome, local, startProfileWatch };
  // popstate 也涵蓋網址 # 改變（手機返回鍵、返回手勢）
  window.addEventListener('popstate', route);
  route();
  window.__booted = true;
})();

document.body.insertAdjacentHTML('afterbegin', ROUGH_DEFS);
document.querySelectorAll('i[data-ico]').forEach(el => { el.outerHTML = ico(el.dataset.ico); });
