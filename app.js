'use strict';

/* ---------- 小工具 ---------- */
const $ = sel => document.querySelector(sel);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

function dateList(start, end) {
  const out = [];
  if (!start) return out;
  const d = new Date(start + 'T00:00:00');
  const last = new Date((end || start) + 'T00:00:00');
  while (d <= last && out.length < 120) {
    out.push(d.toISOString().slice(0, 10));
    d.setDate(d.getDate() + 1);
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

/* ---------- 狀態 ---------- */
const state = { trip: null, tab: 'plan', day: null };

async function save() {
  await DB.put(state.trip);
}

function blankTrip() {
  return {
    id: uid(), name: '', start: today(), end: today(), currency: 'TWD',
    members: [], plans: {}, expenses: [], packing: defaultPacking(), diary: {},
  };
}

function defaultPacking() {
  const groups = {
    '證件': ['護照', '機票 / 車票', '信用卡', '現金', '旅遊保險'],
    '電子用品': ['手機充電器', '行動電源', '轉接頭', '耳機'],
    '衣物': ['換洗衣物', '睡衣', '外套', '好走的鞋'],
    '盥洗': ['牙刷牙膏', '洗面乳', '保養品', '毛巾'],
    '藥品': ['常備藥', 'OK 繃'],
  };
  return Object.entries(groups).flatMap(([cat, items]) =>
    items.map(name => ({ id: uid(), name, category: cat, done: false, who: '' })));
}

/* ---------- 對話框 ---------- */
function openDialog({ title, body, onOk, onDelete, okText = '儲存' }) {
  const dlg = $('#dialog');
  $('#dialogTitle').textContent = title;
  $('#dialogBody').innerHTML = body;
  $('#dialogOk').textContent = okText;
  const del = $('#dialogDelete');
  del.hidden = !onDelete;
  del.onclick = async () => {
    if (confirm('確定要刪除嗎？')) { dlg.close('cancel'); await onDelete(); }
  };
  dlg.onclose = async () => {
    if (dlg.returnValue === 'ok' && onOk) await onOk(new FormData($('#dialogForm')));
  };
  dlg.returnValue = '';
  dlg.showModal();
  const first = $('#dialogBody').querySelector('input, textarea, select');
  if (first) first.focus();
}

/* ---------- 畫面切換 ---------- */
async function showHome() {
  state.trip = null;
  $('#title').textContent = '旅行手帳';
  $('#backBtn').hidden = true;
  $('#settingsBtn').hidden = true;
  $('#tabs').hidden = true;
  const trips = (await DB.all()).sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  $('#view').innerHTML = `
    <section class="home">
      ${trips.length ? '' : '<p class="empty">還沒有旅程，建立第一趟旅行吧！</p>'}
      <ul class="trip-list">
        ${trips.map(t => `
          <li><button class="trip-card" data-id="${t.id}">
            <strong>${esc(t.name)}</strong>
            <span>${esc(t.start)} ～ ${esc(t.end)}</span>
            <span>${t.members.length} 位旅伴</span>
          </button></li>`).join('')}
      </ul>
      <div class="row">
        <button class="primary" id="newTrip">＋ 新旅程</button>
        <label class="btn">匯入旅程檔<input type="file" id="importFile" accept=".json,application/json" hidden /></label>
      </div>
    </section>`;
  $('#view').querySelectorAll('.trip-card').forEach(b => b.onclick = () => openTrip(b.dataset.id));
  $('#newTrip').onclick = () => editTrip(blankTrip(), true);
  $('#importFile').onchange = e => importTrip(e.target.files[0]);
}

async function openTrip(id) {
  state.trip = await DB.get(id);
  const days = dateList(state.trip.start, state.trip.end);
  state.day = days.includes(today()) ? today() : days[0];
  location.hash = id;
  render();
}

function render() {
  const t = state.trip;
  $('#title').textContent = t.name;
  $('#backBtn').hidden = false;
  $('#settingsBtn').hidden = false;
  $('#tabs').hidden = false;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  ({ plan: renderPlan, money: renderMoney, pack: renderPack, diary: renderDiary })[state.tab]();
}

function dayStrip() {
  const days = dateList(state.trip.start, state.trip.end);
  if (!days.includes(state.day)) state.day = days[0];
  return `<div class="day-strip">${days.map((d, i) => `
    <button data-day="${d}" class="${d === state.day ? 'active' : ''}">
      <small>Day ${i + 1}</small>${fmtDay(d)}
    </button>`).join('')}</div>`;
}
function bindDayStrip() {
  document.querySelectorAll('.day-strip button').forEach(b => b.onclick = () => { state.day = b.dataset.day; render(); });
  const active = document.querySelector('.day-strip .active');
  if (active) active.scrollIntoView({ inline: 'center', block: 'nearest' });
}

/* ---------- 旅程設定 ---------- */
function editTrip(trip, isNew) {
  openDialog({
    title: isNew ? '新旅程' : '旅程設定',
    body: `
      <label>旅程名稱<input name="name" required value="${esc(trip.name)}" placeholder="例如：東京五日遊" /></label>
      <div class="grid2">
        <label>出發日<input type="date" name="start" required value="${esc(trip.start)}" /></label>
        <label>回程日<input type="date" name="end" required value="${esc(trip.end)}" /></label>
      </div>
      <label>記帳幣別<input name="currency" value="${esc(trip.currency)}" placeholder="TWD、JPY…" /></label>
      <label>旅伴（每行一位，包含自己）<textarea name="members" rows="4" placeholder="小明&#10;小華">${esc(trip.members.join('\n'))}</textarea></label>
      ${isNew ? '' : `<p><button type="button" id="exportBtn">匯出旅程檔（分享給旅伴）</button></p>`}`,
    onDelete: isNew ? null : async () => { await DB.remove(trip.id); location.hash = ''; showHome(); },
    onOk: async fd => {
      trip.name = fd.get('name').trim();
      trip.start = fd.get('start');
      trip.end = fd.get('end') < trip.start ? trip.start : fd.get('end');
      trip.currency = fd.get('currency').trim();
      trip.members = [...new Set(fd.get('members').split('\n').map(s => s.trim()).filter(Boolean))];
      await DB.put(trip);
      if (isNew) openTrip(trip.id); else { state.trip = trip; render(); }
    },
  });
  const ex = $('#exportBtn');
  if (ex) ex.onclick = () => exportTrip(trip);
}

function exportTrip(trip) {
  const blob = new Blob([JSON.stringify(trip)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${trip.name || 'trip'}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importTrip(file) {
  if (!file) return;
  try {
    const trip = JSON.parse(await file.text());
    if (!trip.id || !Array.isArray(trip.members)) throw new Error('格式不符');
    const existing = await DB.get(trip.id);
    if (existing && !confirm(`「${trip.name}」已存在，要用匯入的檔案覆蓋嗎？`)) return;
    await DB.put(trip);
    openTrip(trip.id);
  } catch (e) {
    alert('無法匯入：' + e.message);
  }
}

/* ---------- 每日行程 ---------- */
function renderPlan() {
  const t = state.trip;
  const items = (t.plans[state.day] || []).slice().sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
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
  $('#addPlan').onclick = () => editPlan({ id: uid(), time: '', title: '', place: '', note: '' }, true);
  document.querySelectorAll('.timeline li').forEach(li =>
    li.onclick = () => editPlan(t.plans[state.day].find(x => x.id === li.dataset.id), false));
}

function editPlan(item, isNew) {
  const t = state.trip;
  openDialog({
    title: `${fmtDay(state.day)} 行程`,
    body: `
      <div class="grid2">
        <label>時間<input type="time" name="time" value="${esc(item.time)}" /></label>
        <label>日期<select name="day">${dateList(t.start, t.end).map(d =>
          `<option value="${d}" ${d === state.day ? 'selected' : ''}>${fmtDay(d)}</option>`).join('')}</select></label>
      </div>
      <label>做什麼<input name="title" required value="${esc(item.title)}" placeholder="例如：淺草寺" /></label>
      <label>地點（會連到 Google 地圖）<input name="place" value="${esc(item.place)}" /></label>
      <label>備註<textarea name="note" rows="3">${esc(item.note)}</textarea></label>`,
    onDelete: isNew ? null : async () => {
      t.plans[state.day] = t.plans[state.day].filter(x => x.id !== item.id);
      await save(); render();
    },
    onOk: async fd => {
      Object.assign(item, { time: fd.get('time'), title: fd.get('title').trim(), place: fd.get('place').trim(), note: fd.get('note').trim() });
      const day = fd.get('day');
      if (!isNew) t.plans[state.day] = t.plans[state.day].filter(x => x.id !== item.id);
      (t.plans[day] ||= []).push(item);
      state.day = day;
      await save(); render();
    },
  });
}

/* ---------- 共同記帳 ---------- */
const CATS = ['餐飲', '交通', '住宿', '門票', '購物', '其他'];

function balances(t) {
  const bal = Object.fromEntries(t.members.map(m => [m, 0]));
  for (const e of t.expenses) {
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
  const t = state.trip;
  if (!t.members.length) {
    $('#view').innerHTML = `<section><p class="empty">先在設定裡加入旅伴，才能開始記帳。</p>
      <button class="primary" id="goSettings">加入旅伴</button></section>`;
    $('#goSettings').onclick = () => editTrip(t, false);
    return;
  }
  const total = t.expenses.reduce((s, e) => s + e.amount, 0);
  const bal = balances(t);
  const transfers = settle(bal);
  const byCat = {};
  t.expenses.forEach(e => { byCat[e.category] = (byCat[e.category] || 0) + e.amount; });
  const list = t.expenses.slice().sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);

  $('#view').innerHTML = `
    <section>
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
        <li><span>${esc(m)}</span><span class="${bal[m] >= 0 ? 'pos' : 'neg'}">${bal[m] >= 0 ? '+' : '−'}${money(Math.abs(bal[m]), '')}</span></li>`).join('')}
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
    id: uid(), created: Date.now(), date: dateList(t.start, t.end).includes(today()) ? today() : t.start,
    title: '', amount: '', payer: t.members[0], split: [...t.members], category: '餐飲',
  }, true);
  document.querySelectorAll('.expenses li').forEach(li =>
    li.onclick = () => editExpense(t.expenses.find(x => x.id === li.dataset.id), false));
}

function editExpense(e, isNew) {
  const t = state.trip;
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
    onDelete: isNew ? null : async () => {
      t.expenses = t.expenses.filter(x => x.id !== e.id);
      await save(); render();
    },
    onOk: async fd => {
      const split = fd.getAll('split');
      Object.assign(e, {
        title: fd.get('title').trim(), amount: Number(fd.get('amount')) || 0, date: fd.get('date'),
        payer: fd.get('payer'), category: fd.get('category'), split: split.length ? split : [...t.members],
      });
      if (isNew) t.expenses.push(e);
      await save(); render();
    },
  });
}

/* ---------- 行李清單 ---------- */
function renderPack() {
  const t = state.trip;
  const cats = [...new Set(t.packing.map(p => p.category))];
  const done = t.packing.filter(p => p.done).length;
  const pct = t.packing.length ? Math.round(done / t.packing.length * 100) : 0;
  $('#view').innerHTML = `
    <section>
      <div class="card progress">
        <div><strong>${done} / ${t.packing.length}</strong> 已打包</div>
        <div class="bar"><span style="width:${pct}%"></span></div>
      </div>
      ${cats.map(c => `
        <h3>${esc(c)}</h3>
        <ul class="pack">${t.packing.filter(p => p.category === c).map(p => `
          <li class="${p.done ? 'done' : ''}">
            <label><input type="checkbox" data-id="${p.id}" ${p.done ? 'checked' : ''} /><span>${esc(p.name)}</span>
            ${p.who ? `<small class="who">${esc(p.who)}</small>` : ''}</label>
            <button class="icon-btn small" data-edit="${p.id}" aria-label="編輯">✎</button>
          </li>`).join('')}
        </ul>`).join('')}
      <div class="row">
        <button class="primary fab" id="addPack">＋ 新增物品</button>
        ${done ? '<button id="resetPack">全部取消勾選</button>' : ''}
      </div>
    </section>`;
  document.querySelectorAll('.pack input[type=checkbox]').forEach(cb => cb.onchange = async () => {
    t.packing.find(p => p.id === cb.dataset.id).done = cb.checked;
    await save(); render();
  });
  document.querySelectorAll('.pack [data-edit]').forEach(b =>
    b.onclick = () => editPack(t.packing.find(p => p.id === b.dataset.edit), false));
  $('#addPack').onclick = () => editPack({ id: uid(), name: '', category: cats[0] || '其他', done: false, who: '' }, true);
  const reset = $('#resetPack');
  if (reset) reset.onclick = async () => { t.packing.forEach(p => { p.done = false; }); await save(); render(); };
}

function editPack(p, isNew) {
  const t = state.trip;
  const cats = [...new Set(t.packing.map(x => x.category))];
  openDialog({
    title: isNew ? '新增物品' : '編輯物品',
    body: `
      <label>物品<input name="name" required value="${esc(p.name)}" /></label>
      <label>分類<input name="category" list="catList" required value="${esc(p.category)}" />
        <datalist id="catList">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
      <label>誰負責帶（共用物品可填）<select name="who"><option value="">—</option>${t.members.map(m =>
        `<option ${m === p.who ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>`,
    onDelete: isNew ? null : async () => {
      t.packing = t.packing.filter(x => x.id !== p.id);
      await save(); render();
    },
    onOk: async fd => {
      Object.assign(p, { name: fd.get('name').trim(), category: fd.get('category').trim(), who: fd.get('who') });
      if (isNew) t.packing.push(p);
      await save(); render();
    },
  });
}

/* ---------- 每日照片與日記 ---------- */
function renderDiary() {
  const t = state.trip;
  const entry = t.diary[state.day] ||= { text: '', photos: [] };
  $('#view').innerHTML = `
    ${dayStrip()}
    <section>
      <textarea id="diaryText" class="diary-text" rows="8" placeholder="今天發生了什麼事？">${esc(entry.text)}</textarea>
      <p class="hint" id="saved">自動儲存</p>
      <div class="photos">
        ${entry.photos.map((p, i) => `
          <figure>
            <img src="${p.src}" data-i="${i}" alt="" loading="lazy" />
            <button class="icon-btn small del" data-del="${i}" aria-label="刪除照片">✕</button>
            <input class="caption" data-cap="${i}" value="${esc(p.caption)}" placeholder="寫點說明…" />
          </figure>`).join('')}
        <label class="add-photo">＋<br />加照片<input type="file" id="photoInput" accept="image/*" multiple hidden /></label>
      </div>
    </section>`;
  bindDayStrip();

  let timer;
  $('#diaryText').oninput = e => {
    entry.text = e.target.value;
    $('#saved').textContent = '儲存中…';
    clearTimeout(timer);
    timer = setTimeout(async () => { await save(); $('#saved').textContent = '已儲存'; }, 500);
  };
  document.querySelectorAll('.caption').forEach(inp => inp.onchange = async () => {
    entry.photos[inp.dataset.cap].caption = inp.value; await save();
  });
  document.querySelectorAll('.photos img').forEach(img => img.onclick = () => {
    $('#lightbox img').src = img.src; $('#lightbox').hidden = false;
  });
  document.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('刪除這張照片？')) return;
    entry.photos.splice(Number(b.dataset.del), 1);
    await save(); render();
  });
  $('#photoInput').onchange = async e => {
    for (const f of e.target.files) entry.photos.push({ src: await shrink(f), caption: '' });
    await save(); render();
  };
}

// 把照片縮到長邊 1600px 再存，避免手機原圖塞爆空間
function shrink(file, max = 1600) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

/* ---------- 啟動 ---------- */
$('#backBtn').onclick = () => { location.hash = ''; showHome(); };
$('#settingsBtn').onclick = () => editTrip(state.trip, false);
$('#lightbox').onclick = () => { $('#lightbox').hidden = true; };
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => { state.tab = b.dataset.tab; render(); window.scrollTo(0, 0); });

(async () => {
  const id = location.hash.slice(1);
  if (id && await DB.get(id)) openTrip(id); else showHome();
})();
