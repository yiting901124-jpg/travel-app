import * as store from './store.js';

/* ---------- 小工具 ---------- */
const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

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
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 2500);
}
async function safely(promise) {
  try { await promise; } catch (e) { console.error(e); toast('儲存失敗：' + (e.code || e.message)); }
}

/* ---------- 本機記住的東西：加入過的旅程、我是誰 ---------- */
const local = {
  trips() { return JSON.parse(localStorage.getItem('joinedTrips') || '[]'); },
  remember(id, name, start, end) {
    const list = local.trips().filter(t => t.id !== id);
    list.unshift({ id, name, start, end });
    localStorage.setItem('joinedTrips', JSON.stringify(list));
  },
  forget(id) { localStorage.setItem('joinedTrips', JSON.stringify(local.trips().filter(t => t.id !== id))); },
  me(id) { return localStorage.getItem('me:' + id) || ''; },
  setMe(id, name) { localStorage.setItem('me:' + id, name); },
};

/* ---------- 狀態 ---------- */
const state = { id: null, data: null, tab: 'plan', day: null, packView: 'shared', unwatch: null, pendingRender: false };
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

/* ---------- 對話框 ---------- */
function openDialog({ title, body, onOk, onDelete, okText = '儲存', cancel = true }) {
  const dlg = $('#dialog');
  $('#dialogTitle').textContent = title;
  $('#dialogBody').innerHTML = body;
  $('#dialogOk').textContent = okText;
  $('#dialogCancel').hidden = !cancel;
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

/* ---------- 首頁 ---------- */
function showHome() {
  if (state.unwatch) state.unwatch();
  Object.assign(state, { id: null, data: null, unwatch: null });
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  $('#title').textContent = '旅行手帳';
  $('#backBtn').hidden = $('#settingsBtn').hidden = $('#shareBtn').hidden = $('#tabs').hidden = true;
  const trips = local.trips();
  $('#view').innerHTML = `
    <section class="home">
      ${trips.length ? '' : '<p class="empty">還沒有旅程。建立一趟新旅行，或打開旅伴傳給你的分享連結。</p>'}
      <ul class="trip-list">
        ${trips.map(t => `
          <li><button class="trip-card" data-id="${esc(t.id)}">
            <strong>${esc(t.name)}</strong>
            <span>${esc(t.start)} ～ ${esc(t.end)}</span>
          </button></li>`).join('')}
      </ul>
      <div class="row"><button class="primary" id="newTrip">＋ 新旅程</button></div>
    </section>`;
  $('#view').querySelectorAll('.trip-card').forEach(b => b.onclick = () => go(b.dataset.id));
  $('#newTrip').onclick = newTrip;
}

function go(id) { location.hash = 't=' + id; }

function newTrip() {
  openDialog({
    title: '新旅程',
    okText: '建立',
    body: tripFields({ name: '', start: today(), end: today(), currency: 'TWD' }) + `
      <label>你的名字<input name="me" required placeholder="旅伴會看到這個名字" /></label>`,
    onOk: async fd => {
      const t = readTripFields(fd);
      const name = fd.get('me').trim();
      t.members = [name];
      let order = 0;
      const items = Object.entries(DEFAULT_PACKING).flatMap(([category, names]) =>
        names.map(n => ({ kind: 'pack', name: n, category, done: false, who: '', created: Date.now() + order++ })));
      try {
        const id = await store.createTrip(t, items);
        local.setMe(id, name);
        local.remember(id, t.name, t.start, t.end);
        go(id);
      } catch (e) { console.error(e); toast('建立失敗：' + (e.code || e.message)); }
    },
  });
}

function tripFields(t) {
  return `
    <label>旅程名稱<input name="name" required value="${esc(t.name)}" placeholder="例如：東京五日遊" /></label>
    <div class="grid2">
      <label>出發日<input type="date" name="start" required value="${esc(t.start)}" /></label>
      <label>回程日<input type="date" name="end" required value="${esc(t.end)}" /></label>
    </div>
    <label>記帳幣別<input name="currency" value="${esc(t.currency)}" placeholder="TWD、JPY…" /></label>`;
}
function readTripFields(fd) {
  const start = fd.get('start');
  const end = fd.get('end') < start ? start : fd.get('end');
  return { name: fd.get('name').trim(), start, end, currency: fd.get('currency').trim() };
}

/* ---------- 打開旅程 ---------- */
async function openTrip(id) {
  if (state.id === id) return;
  if (state.unwatch) state.unwatch();
  Object.assign(state, { id, data: null, tab: 'plan', day: null });
  $('#view').innerHTML = '<p class="empty">載入中…</p>';
  $('#backBtn').hidden = false;
  state.unwatch = store.watchTrip(id, data => {
    if (state.id !== id) return;
    if (!data.info) {
      local.forget(id);
      $('#view').innerHTML = '<section><p class="empty">找不到這趟旅程，可能已被刪除，或連結不完整。</p></section>';
      return;
    }
    const first = !state.data;
    state.data = data;
    local.remember(id, data.info.name, data.info.start, data.info.end);
    if (first) {
      const days = dateList(data.info.start, data.info.end);
      state.day = days.includes(today()) ? today() : days[0];
    }
    scheduleRender();
    if (!data.info.members.includes(me())) askWhoAmI();
  }, err => {
    console.error(err);
    $('#view').innerHTML = `<section><p class="empty">無法讀取旅程（${esc(err.code || err.message)}）</p></section>`;
  });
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
      local.setMe(state.id, name);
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
  $('#backBtn').hidden = $('#settingsBtn').hidden = $('#shareBtn').hidden = $('#tabs').hidden = false;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  const y = window.scrollY;
  ({ plan: renderPlan, money: renderMoney, pack: renderPack, diary: renderDiary })[state.tab]();
  window.scrollTo(0, y);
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

/* ---------- 旅程設定與分享 ---------- */
function editTrip() {
  const t = info();
  openDialog({
    title: '旅程設定',
    body: tripFields(t) + `
      <label>旅伴（每行一位）<textarea name="members" rows="4">${esc(t.members.join('\n'))}</textarea></label>
      <p class="hint">你目前是「${esc(me())}」。<button type="button" id="switchMe" class="link">換人</button></p>`,
    onDelete: async () => {
      await safely(store.deleteTrip(state.id));
      local.forget(state.id);
      showHome();
    },
    onOk: async fd => {
      const data = readTripFields(fd);
      data.members = [...new Set(fd.get('members').split('\n').map(s => s.trim()).filter(Boolean))];
      if (!data.members.length) data.members = t.members;
      await safely(store.updateTrip(state.id, data));
    },
  });
  $('#switchMe').onclick = () => { $('#dialog').close('cancel'); local.setMe(state.id, ''); askWhoAmI(); };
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
function renderPlan() {
  const items = itemsOf('plan').filter(i => i.day === state.day)
    .sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  $('#view').innerHTML = `
    ${dayStrip()}
    <section>
      ${items.length ? '' : '<p class="empty">這天還沒有行程</p>'}
      <ol class="timeline">
        ${items.map(it => `
          <li data-id="${it.id}">
            <time>${esc(it.time) || '—'}</time>
            <div>
              <strong>${esc(it.title)}</strong>
              ${it.place ? `<a class="place" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(it.place)}">📍 ${esc(it.place)}</a>` : ''}
              ${it.note ? `<p>${esc(it.note)}</p>` : ''}
            </div>
          </li>`).join('')}
      </ol>
      <button class="primary fab" id="addPlan">＋ 新增行程</button>
    </section>`;
  bindDayStrip();
  $('#addPlan').onclick = () => editPlan({ kind: 'plan', created: Date.now(), day: state.day, time: '', title: '', place: '', note: '' }, true);
  document.querySelectorAll('.timeline li').forEach(li => li.onclick = e => {
    if (e.target.closest('a')) return;
    editPlan(state.data.items.find(x => x.id === li.dataset.id), false);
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
      <label>地點（會連到 Google 地圖）<input name="place" value="${esc(item.place)}" /></label>
      <label>備註<textarea name="note" rows="3">${esc(item.note)}</textarea></label>`,
    onDelete: isNew ? null : () => safely(store.removeItem(state.id, item.id)),
    onOk: async fd => {
      const day = fd.get('day');
      state.day = day;
      await safely(store.putItem(state.id, {
        ...item, day, time: fd.get('time'), title: fd.get('title').trim(),
        place: fd.get('place').trim(), note: fd.get('note').trim(),
      }));
    },
  });
}

/* ---------- 共同記帳 ---------- */
const CATS = ['餐飲', '交通', '住宿', '門票', '購物', '其他'];

function balances(members, expenses) {
  const bal = Object.fromEntries(members.map(m => [m, 0]));
  for (const e of expenses) {
    const split = e.split.filter(m => m in bal);
    if (!split.length || !(e.payer in bal)) continue;
    bal[e.payer] += e.amount;
    split.forEach(m => { bal[m] -= e.amount / split.length; });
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
  const total = expenses.reduce((s, e) => s + e.amount, 0);
  const bal = balances(t.members, expenses);
  const transfers = settle(bal);
  const byCat = {};
  expenses.forEach(e => { byCat[e.category] = (byCat[e.category] || 0) + e.amount; });
  const list = expenses.slice().sort((a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0));

  $('#view').innerHTML = `
    <section>
      <div class="card members">
        <div class="members-head"><strong>旅伴 ${t.members.length} 人</strong>
          <button class="link" id="inviteBtn">傳邀請連結</button></div>
        <div class="chips">${t.members.map(m => `<span class="chip">${esc(m)}${m === me() ? '（我）' : ''}</span>`).join('')}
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
        <li><span>${esc(m)}${m === me() ? '（我）' : ''}</span><span class="${bal[m] >= 0 ? 'pos' : 'neg'}">${bal[m] >= 0 ? '+' : '−'}${money(Math.abs(bal[m]), '')}</span></li>`).join('')}
      </ul>

      <h3>怎麼結清</h3>
      ${transfers.length ? `<ul class="transfers">${transfers.map(x =>
        `<li><b>${esc(x.from)}</b> 付給 <b>${esc(x.to)}</b> <span>${money(x.amount, t.currency)}</span></li>`).join('')}</ul>`
        : '<p class="empty small">目前大家都打平了 🎉</p>'}

      <h3>明細</h3>
      ${list.length ? '' : '<p class="empty small">還沒有花費</p>'}
      <ul class="expenses">${list.map(e => `
        <li data-id="${e.id}">
          <span class="badge cat-${CATS.indexOf(e.category)}">${esc(e.category)}</span>
          <div><strong>${esc(e.title)}</strong>
            <small>${fmtDay(e.date)} · ${esc(e.payer)} 先付 · ${e.split.length === t.members.length ? '全員分' : esc(e.split.join('、')) + ' 分'}</small></div>
          <span class="amt">${money(e.amount, '')}</span>
        </li>`).join('')}
      </ul>
      <button class="primary fab" id="addExp">＋ 記一筆</button>
    </section>`;
  $('#addExp').onclick = () => editExpense({
    kind: 'expense', created: Date.now(), date: dateList(t.start, t.end).includes(today()) ? today() : t.start,
    title: '', amount: '', payer: t.members.includes(me()) ? me() : t.members[0], split: [...t.members], category: '餐飲',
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
  openDialog({
    title: isNew ? '記一筆' : '編輯花費',
    body: `
      <label>項目<input name="title" required value="${esc(e.title)}" placeholder="例如：午餐拉麵" /></label>
      <div class="grid2">
        <label>金額（${esc(t.currency)}）<input name="amount" type="number" inputmode="decimal" step="any" min="0" required value="${esc(e.amount)}" /></label>
        <label>日期<input name="date" type="date" required value="${esc(e.date)}" /></label>
      </div>
      <div class="grid2">
        <label>誰先付<select name="payer">${t.members.map(m =>
          `<option ${m === e.payer ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
        <label>分類<select name="category">${CATS.map(c =>
          `<option ${c === e.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      </div>
      <fieldset><legend>誰要分攤（平均分）</legend>
        ${t.members.map(m => `<label class="check"><input type="checkbox" name="split" value="${esc(m)}" ${e.split.includes(m) ? 'checked' : ''} />${esc(m)}</label>`).join('')}
      </fieldset>`,
    onDelete: isNew ? null : () => safely(store.removeItem(state.id, e.id)),
    onOk: async fd => {
      const split = fd.getAll('split');
      await safely(store.putItem(state.id, {
        ...e, title: fd.get('title').trim(), amount: Number(fd.get('amount')) || 0, date: fd.get('date'),
        payer: fd.get('payer'), category: fd.get('category'), split: split.length ? split : [...t.members],
      }));
    },
  });
}

/* ---------- 行李清單 ---------- */
// 共用清單：owner 是空的；我的清單：owner 是自己的名字（每位旅伴各一份）
const packOwner = () => (state.packView === 'mine' ? me() : '');
const packList = () => itemsOf('pack').filter(p => (p.owner || '') === packOwner());

function renderPack() {
  const mine = state.packView === 'mine';
  const packing = packList();
  const cats = [...new Set(packing.map(p => p.category))];
  const done = packing.filter(p => p.done).length;
  const pct = packing.length ? Math.round(done / packing.length * 100) : 0;
  $('#view').innerHTML = `
    <section>
      <div class="segmented">
        <button data-view="shared" class="${mine ? '' : 'active'}">共用清單</button>
        <button data-view="mine" class="${mine ? 'active' : ''}">我的清單</button>
      </div>
      <p class="hint">${mine
        ? `只有「${esc(me())}」會看到這份清單，其他旅伴各有自己的。`
        : '全部旅伴一起看同一份，適合充電器、藥品等共用物品，可指定誰負責帶。'}</p>
      ${mine && !packing.length ? `
        <div class="card empty-pack">
          <p>你的清單還是空的。</p>
          <button class="primary" id="useTemplate">帶入常用物品</button>
        </div>` : `
      <div class="card progress">
        <div><strong>${done} / ${packing.length}</strong> 已打包</div>
        <div class="bar"><span style="width:${pct}%"></span></div>
      </div>`}
      ${cats.map(c => `
        <h3>${esc(c)}</h3>
        <ul class="pack">${packing.filter(p => p.category === c).map(p => `
          <li class="${p.done ? 'done' : ''}">
            <label><input type="checkbox" data-id="${p.id}" ${p.done ? 'checked' : ''} /><span>${esc(p.name)}</span>
            ${p.who && !mine ? `<small class="who">${esc(p.who)}</small>` : ''}</label>
            <button class="icon-btn small" data-edit="${p.id}" aria-label="編輯">✎</button>
          </li>`).join('')}
        </ul>`).join('')}
      <div class="row">
        <button class="primary fab" id="addPack">＋ 新增物品</button>
        ${done ? '<button id="resetPack">全部取消勾選</button>' : ''}
      </div>
    </section>`;
  document.querySelectorAll('.pack input[type=checkbox]').forEach(cb =>
    cb.onchange = () => safely(store.patchItem(state.id, cb.dataset.id, { done: cb.checked })));
  document.querySelectorAll('.pack [data-edit]').forEach(b =>
    b.onclick = () => editPack(packing.find(p => p.id === b.dataset.edit), false));
  $('#addPack').onclick = () => editPack({ kind: 'pack', name: '', category: cats[0] || '其他', done: false, who: '', owner: packOwner(), created: Date.now() }, true);
  document.querySelectorAll('.segmented button').forEach(b => b.onclick = () => { state.packView = b.dataset.view; render(); });
  const tpl = $('#useTemplate');
  if (tpl) tpl.onclick = async () => {
    tpl.disabled = true;
    const owner = me();
    for (const [category, names] of Object.entries(DEFAULT_PACKING)) {
      for (const name of names) await safely(store.putItem(state.id, { kind: 'pack', name, category, done: false, who: '', owner, created: Date.now() }));
    }
  };
  const reset = $('#resetPack');
  if (reset) reset.onclick = () => packing.filter(p => p.done).forEach(p => safely(store.patchItem(state.id, p.id, { done: false })));
}

function editPack(p, isNew) {
  const cats = [...new Set(itemsOf('pack').map(x => x.category))];
  const personal = !!p.owner;
  openDialog({
    title: isNew ? '新增物品' : '編輯物品',
    body: `
      <label>物品<input name="name" required value="${esc(p.name)}" /></label>
      <label>分類<input name="category" list="catList" required value="${esc(p.category)}" />
        <datalist id="catList">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
      ${personal ? '' : `<label>誰負責帶<select name="who"><option value="">—</option>${info().members.map(m =>
        `<option ${m === p.who ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>`}`,
    onDelete: isNew ? null : () => safely(store.removeItem(state.id, p.id)),
    onOk: fd => safely(store.putItem(state.id, {
      ...p, name: fd.get('name').trim(), category: fd.get('category').trim(), who: fd.get('who') || '',
    })),
  });
}

/* ---------- 每日照片與日記（每位旅伴各寫各的，不會互相蓋掉） ---------- */
function renderDiary() {
  const entries = state.data.diary[state.day]?.entries || {};
  const mine = entries[me()]?.text || '';
  const others = Object.entries(entries).filter(([who, e]) => who !== me() && e.text);
  const photos = state.data.photos.filter(p => p.day === state.day).sort((a, b) => a.created - b.created);
  $('#view').innerHTML = `
    ${dayStrip()}
    <section>
      ${others.map(([who, e]) => `
        <div class="card diary-other"><small>${esc(who)}</small><p>${esc(e.text)}</p></div>`).join('')}
      <label class="diary-label">${esc(me())} 的日記
        <textarea id="diaryText" class="diary-text" rows="7" placeholder="今天發生了什麼事？">${esc(mine)}</textarea></label>
      <p class="hint" id="saved">自動儲存，旅伴會即時看到</p>
      <div class="photos">
        ${photos.map(p => `
          <figure>
            <img src="${p.src}" alt="" loading="lazy" />
            <button class="icon-btn small del" data-del="${p.id}" aria-label="刪除照片">✕</button>
            <input class="caption" data-cap="${p.id}" value="${esc(p.caption)}" placeholder="寫點說明…" />
            <small class="by">${esc(p.by)}</small>
          </figure>`).join('')}
        <label class="add-photo">＋<br />加照片<input type="file" id="photoInput" accept="image/*" multiple hidden /></label>
      </div>
    </section>`;
  bindDayStrip();

  const day = state.day;
  let timer;
  const saveText = async value => {
    await safely(store.setDiary(state.id, day, { entries: { [me()]: { text: value, at: Date.now() } } }));
    const s = $('#saved'); if (s) s.textContent = '已儲存';
  };
  $('#diaryText').oninput = e => {
    $('#saved').textContent = '儲存中…';
    clearTimeout(timer);
    const v = e.target.value;
    timer = setTimeout(() => saveText(v), 600);
  };
  $('#diaryText').onblur = e => { clearTimeout(timer); if (e.target.value !== mine) saveText(e.target.value); };
  document.querySelectorAll('.caption').forEach(inp =>
    inp.onchange = () => safely(store.patchPhoto(state.id, inp.dataset.cap, { caption: inp.value })));
  document.querySelectorAll('.photos img').forEach(img => img.onclick = () => {
    $('#lightbox img').src = img.src; $('#lightbox').hidden = false;
  });
  document.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
    if (confirm('刪除這張照片？')) safely(store.removePhoto(state.id, b.dataset.del));
  });
  $('#photoInput').onchange = async e => {
    const files = [...e.target.files];
    toast(`上傳 ${files.length} 張照片中…`);
    for (const f of files) {
      try {
        await store.addPhoto(state.id, { day, src: await shrink(f), caption: '', by: me(), created: Date.now() });
      } catch (err) { console.error(err); toast('照片上傳失敗：' + (err.code || err.message)); }
    }
  };
}

// 照片縮小後直接存進資料庫（每張要小於 1MB），免費方案就能用
async function shrink(file) {
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i); i.onerror = reject;
    i.src = URL.createObjectURL(file);
  });
  let max = 1400, quality = 0.8, out;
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

/* ---------- 啟動 ---------- */
$('#backBtn').onclick = showHome;
$('#settingsBtn').onclick = editTrip;
$('#shareBtn').onclick = share;
$('#lightbox').onclick = () => { $('#lightbox').hidden = true; };
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => { state.tab = b.dataset.tab; render(); window.scrollTo(0, 0); });

function route() {
  const m = location.hash.match(/t=([a-z0-9]+)/);
  if (m) openTrip(m[1]); else if (state.id) showHome();
}

(async () => {
  if (!store.configured && !location.search.includes('emulator')) {
    $('#view').innerHTML = `<section><p class="empty">還沒設定雲端資料庫。<br />請依照 README 把 Firebase 設定貼進 <code>firebase-config.js</code>。</p></section>`;
    return;
  }
  try {
    await store.init();
  } catch (e) {
    console.error(e);
    $('#view').innerHTML = `<section><p class="empty">連不上雲端資料庫：${esc(e.message)}</p></section>`;
    return;
  }
  window.addEventListener('hashchange', route);
  if (/t=/.test(location.hash)) route(); else showHome();
})();
