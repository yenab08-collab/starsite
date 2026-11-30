'use strict';
/* ═══════════════════════════════════════════════════════════
   우리 둘의 일기장 — 커플 교환일기 웹앱
   저장: MantleDB (무료·무인증 JSON 저장소) + AES-GCM 암호화
   ═══════════════════════════════════════════════════════════ */

const API = 'https://mantledb.sh/v2';
const ROOM_ALPHA = 'abcdefghijkmnpqrstuvwxyz23456789';

const QUESTIONS = [
  '오늘 나한테 제일 고마웠던 순간은?',
  '요즘 가장 자주 떠오르는 생각은 뭐야?',
  '오늘 하루 중 다시 겪고 싶은 순간은?',
  '내가 제일 좋아하는 우리의 습관은?',
  '지금 내 옆에 있다면 제일 먼저 뭐라고 말할래?',
  '요즘 나를 웃게 하는 건 뭐야?',
  '오늘 나는 어떤 기분이었어? 한 단어로 말하면?',
  '우리가 꼭 같이 해보고 싶은 건?',
  '오늘 너에게 비밀로 하고 싶었던 일이 있어?',
  '최근에 내가 좋아졌다고 느낀 점은?',
  '어릴 적 내가 상상한 미래의 모습과 지금은 어때?',
  '요즘 나에게 필요한 위로는 뭐라고 생각해?',
  '우리 둘의 셀카 중 제일 좋아하는 건?',
  '오늘 하루를 이모지 3개로 표현하면?',
  '내가 요즘 고민하는 것 중 하나는?',
  '우리가 처음 만난 날 기억나? 어떤 느낌이었어?',
  '올해 꼭 이루고 싶은 작은 목표는?',
  '내가 말했으면 하는 칭찬 한마디?',
  '요즘 자주 듣는 노래는?',
  '오늘 먹은 것 중에 제일 맛있던 건?',
  '내가 힘들 때 어떻게 해주면 좋아?',
  '우리가 함께 가보고 싶은 여행지는?',
  '오늘 너를 떠올린 순간은 언제야?',
  '내 성격 중 귀엽다고 생각하는 부분은?',
  '오늘 하루 스스로에게 칭찬해 주고 싶은 건?',
  '우리 사이에서 고치고 싶은 습관 하나?',
  '요즘 가장 설레는 일은?',
  '내가 요즘 자주 하는 말은 뭐야?',
  '다음 데이트에서 꼭 하고 싶은 것은?',
  '오늘 하루를 한 문장으로 마무리하면?'
];

const MOODS = ['😊','🥰','😍','😆','😌','🥳','😴','😢','🥲','😡','🤒','😑'];

/* ─────────── 유틸 ─────────── */
const $ = (s, r = document) => r.querySelector(s);
const pad2 = n => String(n).padStart(2, '0');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const WEEK = ['일','월','화','수','목','금','토'];
const dateStr = d => `${d.getFullYear()}-${pad2(d.getMonth()+1)}-${pad2(d.getDate())}`;
const todayStr = () => dateStr(new Date());
const uid = (n = 10) => {
  const buf = crypto.getRandomValues(new Uint8Array(n));
  let s = '';
  for (let i = 0; i < n; i++) s += ROOM_ALPHA[buf[i] % ROOM_ALPHA.length];
  return s;
};
const fmtDot = ds => { const [y,m,d] = ds.split('-'); return `${m}.${d}`; };
const fmtDow = ds => { const d = new Date(ds + 'T00:00:00'); return `(${WEEK[d.getDay()]})`; };
const fmtFull = ds => { const [y,m,d] = ds.split('-'); return `${y}.${m}.${d} ${WEEK[new Date(ds+'T00:00:00').getDay()]}요일`; };

/* ─────────── 저장 키 ─────────── */
const K = {
  room: 'cd.room',
  pin: 'cd.pin',
  role: 'cd.role',
  data: code => 'cd.data.' + code,
};

/* ─────────── 상태 ─────────── */
const S = {
  room: '',
  base: '',
  shards: [],
  counts: {},
  role: 'A',
  settings: { title: '우리 둘의 일기장', nameA: '나', nameB: '오빠', startDate: todayStr(), updatedAt: 0 },
  diaries: {},
  shardOf: {},
  buckets: [],
  known: {},
  pending: [],
  online: null,
  lastSync: 0,
  locked: true,
};

let KEY = null;
let view = { name: 'home', params: {} };
let calMonth = new Date();
let DRAFT = null;
let pinBuf = '';
let PIN = '0000';
let pendingJoin = null;
let needRolePick = false;
let joinedByLink = false;

/* ─────────── 토스트 / 시트 ─────────── */
let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}
function sheet(html) {
  $('#sheet').innerHTML = html;
  $('#sheetWrap').hidden = false;
}
function closeSheet() { $('#sheetWrap').hidden = true; $('#sheet').innerHTML = ''; }

/* ─────────── 암호화 ─────────── */
function b64(bytes) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}
function unb64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function deriveKey(code) {
  const enc = new TextEncoder();
  const km = await crypto.subtle.importKey('raw', enc.encode('couple-diary|v1|' + code), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: enc.encode('orange-mint-sunset-v1'), iterations: 120000, hash: 'SHA-256' },
    km, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}
async function seal(obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(obj));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, KEY, data));
  const all = new Uint8Array(iv.length + ct.length);
  all.set(iv, 0); all.set(ct, iv.length);
  return { u: obj.updatedAt || Date.now(), e: b64(all) };
}
async function openBox(box) {
  if (!box || !box.e) return null;
  try {
    const all = unb64(box.e);
    const iv = all.subarray(0, 12);
    const ct = all.subarray(12);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, KEY, ct);
    return JSON.parse(new TextDecoder().decode(pt));
  } catch (e) {
    console.warn('decrypt failed', e);
    return null;
  }
}

/* ─────────── 원격 API ─────────── */
async function apiPut(ns, path, obj) {
  const body = JSON.stringify(await seal(obj));
  const r = await fetch(`${API}/${ns}/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body, cache: 'no-store'
  });
  if (!r.ok) {
    let msg = 'HTTP ' + r.status;
    try { const j = await r.json(); if (j.error) msg = j.error; } catch (e) {}
    const err = new Error(msg); err.status = r.status; throw err;
  }
  return true;
}
async function apiGet(ns, path) {
  const r = await fetch(`${API}/${ns}/${path}`, { cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const box = await r.json();
  return await openBox(box);
}
async function apiList(ns) {
  const r = await fetch(`${API}/list/${ns}`, { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  return j.entries || [];
}

/* ─────────── 병합 ─────────── */
function normHearts(h) {
  const out = { A: { on: false, at: 0 }, B: { on: false, at: 0 } };
  if (h) for (const r of ['A', 'B']) if (h[r]) out[r] = { on: !!h[r].on, at: +h[r].at || 0 };
  return out;
}
function mergeDiary(a, b) {
  if (!a) return b ? { ...b, hearts: normHearts(b.hearts), comments: (b.comments || []).map(c => ({ ...c })) } : null;
  if (!b) return a;
  const newer = (a.updatedAt || 0) >= (b.updatedAt || 0) ? a : b;
  const older = newer === a ? b : a;
  const out = { ...older, ...newer };
  const h = {};
  for (const r of ['A', 'B']) {
    const x = normHearts(a.hearts)[r], y = normHearts(b.hearts)[r];
    h[r] = (x.at || 0) >= (y.at || 0) ? { ...x } : { ...y };
  }
  out.hearts = h;
  const m = new Map();
  for (const c of [...(a.comments || []), ...(b.comments || [])]) {
    const prev = m.get(c.id);
    if (!prev || (+c.at || 0) >= (+prev.at || 0)) m.set(c.id, { ...c });
  }
  out.comments = [...m.values()].sort((x, y) => (x.at || 0) - (y.at || 0));
  out.photo = newer.photo !== undefined ? newer.photo : older.photo;
  for (const f of ['title', 'body', 'mood', 'date', 'author', 'question']) out[f] = newer[f] !== undefined ? newer[f] : older[f];
  return out;
}
function applyState(o) {
  if (!o) return;
  if (o.settings && (+o.settings.updatedAt || 0) >= (+S.settings.updatedAt || 0)) { S.settings = { ...S.settings, ...o.settings }; fixSettings(); }
  const m = new Map(S.buckets.map(b => [b.id, b]));
  for (const b of (o.buckets || [])) {
    const prev = m.get(b.id);
    if (!prev || (+b.at || 0) >= (+prev.at || 0)) m.set(b.id, b);
  }
  S.buckets = [...m.values()].filter(b => !b.del).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  if (Array.isArray(o.shards)) S.shards = [...new Set([S.base, ...S.shards, ...o.shards])];
}
function mergeState(remote, local) {
  const out = { settings: local.settings, buckets: local.buckets, shards: [...new Set([...(remote?.shards||[]), ...local.shards])], updatedAt: Date.now() };
  if (remote && remote.settings && (+remote.settings.updatedAt || 0) > (+local.settings.updatedAt || 0)) out.settings = remote.settings;
  const m = new Map();
  for (const b of [...((remote && remote.buckets) || []), ...local.buckets]) {
    const prev = m.get(b.id);
    if (!prev || (+b.at || 0) >= (+prev.at || 0)) m.set(b.id, b);
  }
  out.buckets = [...m.values()];
  return out;
}

/* ─────────── 로컬 저장 ─────────── */
function saveLocal() {
  const plain = { settings: S.settings, diaries: S.diaries, shardOf: S.shardOf, buckets: S.buckets, shards: S.shards, counts: S.counts, lastSync: S.lastSync };
  try {
    localStorage.setItem(K.data(S.room), JSON.stringify(plain));
  } catch (e) {
    // 용량 초과 → 사진이 없는 오래된 일기부터 비우고 재시도
    const ids = Object.keys(S.diaries).sort((x, y) => (S.diaries[x].createdAt || 0) - (S.diaries[y].createdAt || 0));
    let n = 0;
    while (n < ids.length) {
      const id = ids[n++];
      if (S.diaries[id].photo) {
        S.diaries[id] = { ...S.diaries[id], photo: null };
        try { localStorage.setItem(K.data(S.room), JSON.stringify({ settings: S.settings, diaries: S.diaries, shardOf: S.shardOf, buckets: S.buckets, shards: S.shards, counts: S.counts, lastSync: S.lastSync })); return; } catch (e2) {}
      }
    }
  }
}
function loadLocal() {
  try {
    const raw = localStorage.getItem(K.data(S.room));
    if (!raw) return;
    const j = JSON.parse(raw);
    if (j.settings) S.settings = { ...S.settings, ...j.settings };
    if (j.diaries) S.diaries = j.diaries;
    if (j.shardOf) S.shardOf = j.shardOf;
    if (j.buckets) S.buckets = j.buckets;
    if (Array.isArray(j.shards) && j.shards.length) S.shards = [...new Set([S.base, ...j.shards])];
    if (j.counts) S.counts = j.counts;
    if (j.lastSync) S.lastSync = j.lastSync;
    fixSettings();
  } catch (e) { console.warn('local load failed', e); }
}

/* ─────────── 동기화 ─────────── */
let pulling = false;
function setConn(ok) {
  if (ok) { S.online = true; S.lastSync = Date.now(); }
  else S.online = false;
}
async function pull({ force = false } = {}) {
  if (pulling) return;
  pulling = true;
  try {
    const seen = new Set();
    const queue = [S.base, ...S.shards];
    let changed = false;
    while (queue.length) {
      const ns = queue.shift();
      if (!ns || seen.has(ns)) continue;
      seen.add(ns);
      let list;
      try { list = await apiList(ns); setConn(true); }
      catch (e) { setConn(false); break; }
      S.counts[ns] = list.length;
      for (const it of list) {
        if (it.path !== 'state' && !it.path.startsWith('d/')) continue;
        const key = ns + '|' + it.path;
        if (!force && S.known[key] === it.updated_at) continue;
        let obj = null;
        try { obj = await apiGet(ns, it.path); } catch (e) { continue; }
        S.known[key] = it.updated_at;
        if (!obj) continue;
        if (it.path === 'state') {
          const before = JSON.stringify(S.shards);
          applyState(obj);
          if (JSON.stringify(S.shards) !== before) { queue.push(...S.shards); changed = true; }
        } else {
          const id = it.path.slice(2);
          const prev = S.diaries[id];
          const merged = mergeDiary(prev, { ...obj, id });
          if (!prev || JSON.stringify(prev) !== JSON.stringify(merged)) changed = true;
          S.diaries[id] = merged;
          S.shardOf[id] = ns;
        }
      }
    }
    if (changed) { saveLocal(); render(); }
    if (S.online) await flushPending();
  } finally {
    pulling = false;
    updateSyncLine();
  }
}

function markPending(key) {
  if (!S.pending.includes(key)) S.pending.push(key);
}
async function flushPending() {
  if (!S.pending.length) return;
  const keys = [...S.pending];
  S.pending = [];
  for (const k of keys) {
    try {
      if (k === 'state') await pushState(true);
      else if (k.startsWith('d:')) await pushDiary(k.slice(2), true);
    } catch (e) { markPending(k); }
  }
}

async function pickShard() {
  const last = S.shards[S.shards.length - 1] || S.base;
  if ((S.counts[last] || 0) < 88) { S.counts[last] = (S.counts[last] || 0) + 1; return last; }
  const n = S.shards.length + 1;
  const ns = `${S.base}-${n}`;
  S.shards.push(ns); S.counts[ns] = 1;
  saveLocal();
  await pushState(true).catch(() => {});
  return ns;
}

async function pushDiary(id, quiet = false) {
  const d = S.diaries[id];
  if (!d) return;
  const ns = S.shardOf[id] || S.shards[S.shards.length - 1] || S.base;
  let merged = d;
  try {
    const remote = await apiGet(ns, 'd/' + id);
    if (remote) merged = mergeDiary(d, remote);
  } catch (e) { /* 오프라인이어도 그대로 시도 */ }
  merged.updatedAt = Math.max(merged.updatedAt || 0, Date.now());
  await apiPut(ns, 'd/' + id, merged);
  S.diaries[id] = merged;
  S.shardOf[id] = ns;
  setConn(true);
  saveLocal();
  if (!quiet) render();
}

function localStateObj() {
  return { settings: S.settings, buckets: S.buckets, shards: S.shards, updatedAt: Date.now() };
}
async function pushState(quiet = false) {
  let merged = localStateObj();
  try {
    const remote = await apiGet(S.base, 'state');
    if (remote) merged = mergeState(remote, merged);
  } catch (e) {}
  merged.updatedAt = Date.now();
  await apiPut(S.base, 'state', merged);
  applyState(merged);
  setConn(true);
  saveLocal();
  if (!quiet) render();
}

async function guarded(fn, label) {
  try { await fn(); }
  catch (e) {
    console.warn(label, e);
    S.online = false;
    if (view.name === 'settings') render();
    toast(e && e.status === 413 ? '사진이 너무 커서 저장이 안 됐어' : '연결이 잠깐 끊겼어 · 다시 시도할게');
  }
}

/* ─────────── 도우미 ─────────── */
function dday() {
  const s = new Date((S.settings.startDate || todayStr()) + 'T00:00:00');
  if (isNaN(s)) return 1;
  const t = new Date(); t.setHours(0, 0, 0, 0); s.setHours(0, 0, 0, 0);
  return Math.round((t - s) / 86400000) + 1;
}
function nameOf(role) { return role === 'A' ? (S.settings.nameA || '나') : (S.settings.nameB || '오빠'); }
function josa(word, withB, withoutB) {
  const s = String(word || '');
  if (!s) return withB;
  const c = s.charCodeAt(s.length - 1);
  if (c < 0xac00 || c > 0xd7a3) return withB;
  return ((c - 0xac00) % 28) ? withB : withoutB;
}
function fixSettings() {
  const v = S.settings.startDate;
  const ok = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(new Date(v + 'T00:00:00'));
  if (!ok) S.settings = { ...S.settings, startDate: todayStr() };
}
function todayQuestion() {
  const d = new Date();
  const doy = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000);
  return QUESTIONS[doy % QUESTIONS.length];
}
function diaryList() {
  return Object.values(S.diaries)
    .filter(d => !view.params.date || d.date === view.params.date)
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
}
function heartsOf(d) { return ['A', 'B'].filter(r => d.hearts && d.hearts[r] && d.hearts[r].on).length; }
function commentsOf(d) { return (d.comments || []).filter(c => !c.del); }
function myRole() { return S.role; }

/* ─────────── 사진 압축 ─────────── */
function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}
async function compressPhoto(file, budget = 40000) {
  const img = await loadImageFile(file);
  const dims = [760, 640, 520, 420, 340, 280];
  const quals = [0.62, 0.52, 0.44, 0.36];
  let best = null;
  for (const max of dims) {
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    for (const q of quals) {
      const url = c.toDataURL('image/jpeg', q);
      best = url;
      if (url.length <= budget) return url;
    }
  }
  return best;
}

/* ═══════════════ 화면 ═══════════════ */
function render() {
  if (!S.locked) {
    const c = $('#content');
    const act = document.activeElement;
    const actId = act && act.id ? act.id : null;
    const actVal = actId && 'value' in act ? act.value : null;
    const actSel = actId && act.selectionStart != null ? act.selectionStart : null;
    const tabs = ['home', 'calendar', 'bucket', 'settings'];
    const activeTab = tabs.includes(view.name) ? view.name : (view.params.tab || 'home');
    document.querySelectorAll('#tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === activeTab));
    $('#fab').classList.toggle('hide', !(view.name === 'home' || view.name === 'calendar'));
    if (view.name === 'home') c.innerHTML = viewHome();
    else if (view.name === 'write') c.innerHTML = viewWrite();
    else if (view.name === 'detail') c.innerHTML = viewDetail();
    else if (view.name === 'calendar') c.innerHTML = viewCalendar();
    else if (view.name === 'bucket') c.innerHTML = viewBucket();
    else if (view.name === 'settings') c.innerHTML = viewSettings();
    if (actId && actVal !== null) {
      const el = document.getElementById(actId);
      if (el && 'value' in el) {
        el.value = actVal;
        try { el.focus({ preventScroll: true }); } catch (e) {}
        if (actSel != null && el.setSelectionRange) { try { el.setSelectionRange(actSel, actSel); } catch (e) {} }
      }
    }
  }
  updateLock();
}
function go(name, params = {}) {
  view = { name, params };
  window.scrollTo({ top: 0 });
  render();
}

/* ── 홈 ── */
function viewHome() {
  const list = diaryList();
  const q = todayQuestion();
  const answered = Object.values(S.diaries).some(d => d.date === todayStr() && d.question === q);
  const todays = { A: null, B: null };
  Object.values(S.diaries).filter(d => d.date === todayStr())
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
    .forEach(d => { if (d.mood) todays[d.author] = d.mood; });

  const ava = (role) => todays[role]
    ? `<div class="avat ${role === 'B' ? 'b' : ''}">${esc(todays[role])}</div>`
    : `<div class="avat void ${role === 'B' ? 'b' : ''}">·</div>`;

  const cards = list.length ? list.map(d => {
    const preview = (d.body || '').replace(/\s+/g, ' ').trim();
    const photo = d.photo ? `<img class="thumb" src="${d.photo}" alt="">` : '';
    return `<article class="dcard" data-act="open" data-id="${d.id}">
      ${photo}
      <div class="top">
        <span class="tag ${d.author === 'B' ? 'b' : ''}">${esc(nameOf(d.author))}</span>
        <span class="date">${fmtDot(d.date)} ${fmtDow(d.date)}</span>
      </div>
      <span class="mood">${esc(d.mood || '')}</span>
      <h3>${esc(d.title || '(제목 없음)')}</h3>
      <p>${esc(preview || '내용을 적어보았어')}</p>
      <div class="meta"><span class="h">♥ 하트 ${heartsOf(d)}</span><span>💬 댓글 ${commentsOf(d).length}</span></div>
    </article>`;
  }).join('') : `<div class="empty"><span class="e">🌷</span><p>아직 일기가 없어.<br>첫 장을 같이 써볼까?</p></div>`;

  const filter = view.params.date
    ? `<div class="chipbar"><span class="chip">${fmtDot(view.params.date)} ${fmtDow(view.params.date)} 일기 ${list.length}개 <button data-act="clear-filter">✕</button></span></div>` : '';

  return `<div class="view">
    <header class="topbar">
      <h1>${esc(S.settings.title || '우리 둘의 일기장')}</h1>
      <span class="dbadge">♥ <b>D+${dday()}</b></span>
    </header>

    <section class="qcard">
      <span class="pill">오늘의 질문</span>
      <p>${esc(q)}</p>
      <button class="go" data-act="q-answer">${answered ? '오늘은 이미 답했어 · 다시 보기 ›' : '답변 남기기 ›'}</button>
    </section>

    <section class="card moodcard">
      <h3>오늘 우리 기분</h3>
      <div class="moodpair">
        <div class="who">${ava('A')}<span>${esc(nameOf('A'))}</span></div>
        <div class="who">${ava('B')}<span>${esc(nameOf('B'))}</span></div>
      </div>
    </section>

    ${filter}
    <div class="dlist">${cards}</div>
  </div>`;
}

/* ── 쓰기 ── */
function ensureDraft(params) {
  if (!DRAFT) {
    DRAFT = {
      id: null, date: todayStr(), mood: '😊', title: '', body: '',
      photo: null, question: params.question || ''
    };
  }
  return DRAFT;
}
function viewWrite() {
  const d = ensureDraft(view.params);
  const moodBtns = MOODS.map(m => `<button data-act="mood" data-mood="${m}" class="${d.mood === m ? 'on' : ''}">${m}</button>`).join('');
  return `<div class="view">
    <div class="subhead">
      <button class="back" data-act="back">‹ 목록으로</button>
      <button class="savebtn" data-act="save-diary">저장</button>
    </div>
    ${d.question ? `<div class="qnote">오늘의 질문 · ${esc(d.question)}</div>` : ''}
    <div class="field">
      <label>오늘 기분</label>
      <div class="moodpick">${moodBtns}</div>
    </div>
    <div class="field">
      <label>제목</label>
      <input type="text" id="wTitle" value="${esc(d.title)}" placeholder="오늘 하루를 한 줄로">
    </div>
    <div class="field">
      <label>내용</label>
      <textarea id="wBody" placeholder="오늘 있었던 일, 하고 싶은 말...">${esc(d.body)}</textarea>
    </div>
    <div class="field">
      <label>사진</label>
      ${d.photo
        ? `<div class="photo-preview"><img src="${d.photo}" alt=""><button class="rm" data-act="photo-rm">✕</button></div>`
        : `<label class="photo-add">📷 사진 한 장 함께 남기기
             <input type="file" id="photoInput" accept="image/*"></label>`}
    </div>
    <div class="field">
      <label>날짜</label>
      <input type="date" id="wDate" value="${d.date}">
    </div>
  </div>`;
}

/* ── 상세 ── */
function viewDetail() {
  const d = S.diaries[view.params.id];
  if (!d) return `<div class="view"><div class="subhead"><button class="back" data-act="back">‹ 목록으로</button></div><div class="empty"><p>일기를 찾을 수 없어.</p></div></div>`;
  const my = S.role;
  const mine = d.hearts && d.hearts[my] && d.hearts[my].on;
  const hc = heartsOf(d);
  const cmts = (d.comments || []).slice().sort((a, b) => (a.at || 0) - (b.at || 0)).map(c => c.del ? '' : `
      <div class="cmt ${c.author === 'A' ? 'a' : 'b'}">
        <div class="who">${esc(nameOf(c.author))}<span>${timeAgo(c.at)}</span></div>
        <div class="text">${esc(c.text)}</div>
        ${c.author === my ? `<button class="del" data-act="cmt-del" data-id="${d.id}" data-cid="${c.id}">삭제</button>` : ''}
      </div>`).join('');

  return `<div class="view">
    <div class="subhead">
      <button class="back" data-act="back">‹ 목록으로</button>
      <span class="tag ${d.author === 'B' ? 'b' : ''}">${esc(nameOf(d.author))}</span>
    </div>
    <article class="detail-card" style="position:relative">
      <span class="dmood">${esc(d.mood || '')}</span>
      <div class="date" style="font-size:11.5px;color:var(--muted);font-weight:600;margin-bottom:8px">${fmtFull(d.date)}</div>
      <h2>${esc(d.title || '(제목 없음)')}</h2>
      ${d.photo ? `<img class="photo" src="${d.photo}" alt="">` : ''}
      <div class="body">${esc(d.body || '')}</div>
      ${d.question ? `<div class="qnote" style="margin:14px 0 0">오늘의 질문 · ${esc(d.question)}</div>` : ''}
      <div class="heartrow">
        <button class="heartbtn ${mine ? 'on' : ''}" data-act="heart" data-id="${d.id}">♥ 하트 <b>${hc}</b></button>
      </div>
    </article>
    <div class="cmt-title">서로 남긴 댓글 <span style="color:var(--muted);font-weight:600">${commentsOf(d).length}</span></div>
    ${cmts || `<div class="empty" style="padding:18px"><p style="font-size:12.5px">첫 댓글을 남겨봐 💌</p></div>`}
    <div class="cmtform">
      <input type="text" id="cmtInput" placeholder="댓글을 입력해 줘..." autocomplete="off">
      <button data-act="cmt-add" data-id="${d.id}">전송</button>
    </div>
  </div>`;
}
function timeAgo(at) {
  const diff = Date.now() - at;
  if (diff < 60000) return '방금';
  if (diff < 3600000) return Math.floor(diff / 60000) + '분 전';
  if (diff < 86400000) return Math.floor(diff / 3600000) + '시간 전';
  return Math.floor(diff / 86400000) + '일 전';
}

/* ── 캘린더 ── */
function viewCalendar() {
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  const first = new Date(y, m, 1);
  const startPad = first.getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const byDate = {};
  Object.values(S.diaries).forEach(d => {
    if (!d.date || !d.mood) return;
    (byDate[d.date] = byDate[d.date] || []).push(d);
  });
  const cells = [];
  for (let i = 0; i < startPad; i++) cells.push(`<div class="cell out"></div>`);
  for (let day = 1; day <= days; day++) {
    const ds = `${y}-${pad2(m + 1)}-${pad2(day)}`;
    const items = (byDate[ds] || []).slice(0, 2);
    const moods = items.map(d => `<span class="s">${esc(d.mood)}</span>`).join('');
    const isToday = ds === todayStr();
    cells.push(`<div class="cell ${isToday ? 'today' : ''}" data-act="cell" data-date="${ds}">
      <span class="num">${day}</span><span class="mm">${moods}</span></div>`);
  }

  const rows = new Array(Math.ceil((startPad + days) / 7)).fill(0).map((_, wi) => {
    const slice = cells.slice(wi * 7, wi * 7 + 7);
    while (slice.length < 7) slice.push('<div class="cell out"></div>');
    return slice.join('');
  }).join('');

  const total = Object.keys(byDate).length;
  return `<div class="view">
    <header class="topbar"><h1>감정 캘린더</h1><span class="dbadge">♥ D+${dday()}</span></header>
    <div class="cal">
      <div class="calhead">
        <div class="m">${y}년 ${m + 1}월</div>
        <div class="navs">
          <button data-act="cal-prev">‹</button>
          <button data-act="cal-next">›</button>
        </div>
      </div>
      <div class="calgrid">
        ${['일','월','화','수','목','금','토'].map((w, i) => `<div class="calwd ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</div>`).join('')}
        ${rows}
      </div>
      <div class="moodlegend"><span>기록된 하루 ${total}일</span><span>날짜를 누르면 그날 일기가 열려</span></div>
    </div>
  </div>`;
}

/* ── 버킷 ── */
function viewBucket() {
  const rows = S.buckets.map(b => `<div class="brow ${b.done ? 'done' : ''}">
    <button class="box" data-act="bucket-toggle" data-id="${b.id}">${b.done ? '✓' : ''}</button>
    <div class="t">${esc(b.text)}</div>
    <button class="x" data-act="bucket-del" data-id="${b.id}">✕</button>
  </div>`).join('');
  const done = S.buckets.filter(b => b.done).length;
  return `<div class="view">
    <header class="topbar"><h1>우리 버킷리스트</h1><span class="dbadge">${done}/${S.buckets.length} 완료</span></header>
    <div class="buckethead">
      <h2>같이 하고 싶은 것들</h2>
      <button class="addbtn" data-act="bucket-add">+ 추가</button>
    </div>
    ${rows || `<div class="empty"><span class="e">🎁</span><p>우리가 같이 해보고 싶은 걸<br>하나씩 적어보자.</p></div>`}
  </div>`;
}

/* ── 설정 ── */
function viewSettings() {
  const st = S.settings;
  const conn = S.online === true ? `<span class="dot ok"></span>두 기기와 연결됨` : S.online === false ? `<span class="dot bad"></span>연결이 끊겼어 · 다시 시도 중` : `<span class="dot"></span>연결 확인 중...`;
  const last = S.lastSync ? new Date(S.lastSync) : null;
  const lastTxt = last ? `${pad2(last.getHours())}:${pad2(last.getMinutes())}` : '—';
  return `<div class="view">
    <header class="topbar"><h1>설정</h1><span class="dbadge">♥ D+${dday()}</span></header>

    <div class="sgroup">
      <h3>우리 일기장</h3>
      <div class="srow"><div class="lab">일기장 제목</div><input type="text" id="setTitle" value="${esc(st.title)}" maxlength="24"></div>
      <div class="srow"><div class="lab">내 애칭<small>${esc(nameOf(S.role))} 자리에 표시돼</small></div><input type="text" id="setMine" value="${esc(nameOf(S.role))}" maxlength="10"></div>
      <div class="srow"><div class="lab">상대 애칭<small>${esc(nameOf(otherOf(S.role)))} 자리에 표시돼</small></div><input type="text" id="setOther" value="${esc(nameOf(otherOf(S.role)))}" maxlength="10"></div>
      <div class="srow"><div class="lab">사귄 날짜<small>D-day 기준</small></div><input type="date" id="setStart" value="${esc(st.startDate)}"></div>
      <div class="srow"><div class="lab">내 역할<small>이 기기에서 내가 누구인지</small></div>
        <div class="roleSeg">
          <button class="${S.role === 'A' ? 'on' : ''}" data-act="role" data-role="A">${esc(nameOf('A'))}</button>
          <button class="${S.role === 'B' ? 'on' : ''}" data-act="role" data-role="B">${esc(nameOf('B'))}</button>
        </div>
      </div>
    </div>

    <div class="sgroup">
      <h3>보안</h3>
      <div class="srow"><div class="lab">4자리 비밀번호<small>이 기기에서 앱을 열 때</small></div><button class="act" data-act="pin-change">변경</button></div>
      <div class="srow"><div class="lab">공유 링크<small>상대 폰에서 이 링크로 열면 같은 일기장</small></div><button class="act" data-act="copy-link">복사</button></div>
    </div>

    <div class="sgroup">
      <h3>백업</h3>
      <div class="srow"><div class="lab">JSON으로 내보내기<small>사진 포함 전체 기록</small></div><button class="act" data-act="export">내보내기</button></div>
      <div class="srow"><div class="lab">JSON 불러오기<small>내보낸 파일로 복원</small></div>
        <div class="import-wrap"><button class="act" type="button">불러오기</button>
          <input type="file" id="importInput" accept="application/json,.json"></div>
      </div>
      <div class="srow"><div class="lab">이 기기에서 다시 받기<small>기기 사본을 지우고 원격에서 새로 불러와</small></div><button class="act" data-act="cache-refresh">새로고침</button></div>
    </div>

    <div class="sync" id="syncLine">${conn}</div>
    <div class="sync" id="syncTime" style="padding-top:0">마지막 동기화 ${lastTxt} · 방 코드 <b style="color:var(--ink-2)">${esc(S.room)}</b></div>
    <div class="note">일기는 두 사람 폰에서만 열리는 암호문으로 저장돼. 링크를 아는 사람이 있어도 내용은 읽을 수 없어.</div>
  </div>`;
}
function otherOf(r) { return r === 'A' ? 'B' : 'A'; }
function updateSyncLine() {
  const line = $('#syncLine');
  if (!line) return;
  const conn = S.online === true ? `<span class="dot ok"></span>두 기기와 연결됨` : S.online === false ? `<span class="dot bad"></span>연결이 끊겼어 · 다시 시도 중` : `<span class="dot"></span>연결 확인 중...`;
  line.innerHTML = conn;
  const t = $('#syncTime');
  if (t && S.lastSync) {
    const d = new Date(S.lastSync);
    t.innerHTML = `마지막 동기화 ${pad2(d.getHours())}:${pad2(d.getMinutes())} · 방 코드 <b style="color:var(--ink-2)">${esc(S.room)}</b>`;
  }
}

/* ═══════════════ 동작 ═══════════════ */
document.addEventListener('click', async (ev) => {
  const t = ev.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;

  if (act === 'open') { go('detail', { id: t.dataset.id }); return; }
  if (act === 'back') { DRAFT = null; go('home'); return; }
  if (act === 'q-answer') {
    const q = todayQuestion();
    const done = Object.values(S.diaries).filter(d => d.date === todayStr() && d.question === q)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
    DRAFT = null;
    if (done) go('detail', { id: done.id }); else go('write', { question: q });
    return;
  }
  if (act === 'clear-filter') { go('home'); return; }
  if (act === 'cell') { go('home', { date: t.dataset.date }); return; }
  if (act === 'cal-prev') { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); render(); return; }
  if (act === 'cal-next') { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); render(); return; }

  if (act === 'mood') {
    DRAFT = ensureDraft(view.params); DRAFT.mood = t.dataset.mood;
    document.querySelectorAll('.moodpick button').forEach(b => b.classList.toggle('on', b.dataset.mood === DRAFT.mood));
    return;
  }
  if (act === 'photo-add') {
    $('#photoInput')?.click();
    return;
  }
  if (act === 'photo-rm') { if (DRAFT) DRAFT.photo = null; render(); return; }
  if (act === 'save-diary') { await saveDiary(); return; }

  if (act === 'heart') {
    const d = S.diaries[t.dataset.id];
    if (!d) return;
    const r = S.role;
    d.hearts = normHearts(d.hearts);
    d.hearts[r] = { on: !d.hearts[r].on, at: Date.now() };
    d.updatedAt = Date.now();
    S.diaries[d.id] = d;
    saveLocal(); render();
    guarded(() => pushDiary(d.id, true), 'heart');
    return;
  }
  if (act === 'cmt-add') {
    const d = S.diaries[t.dataset.id];
    const inp = $('#cmtInput');
    const text = (inp && inp.value || '').trim();
    if (!d) return;
    if (!text) { toast('댓글을 적어줘'); return; }
    d.comments = d.comments || [];
    d.comments.push({ id: uid(8), author: S.role, text, at: Date.now() });
    d.updatedAt = Date.now();
    S.diaries[d.id] = d;
    saveLocal(); render();
    guarded(() => pushDiary(d.id, true), 'comment');
    return;
  }
  if (act === 'cmt-del') {
    const d = S.diaries[t.dataset.id];
    const c = d && (d.comments || []).find(x => x.id === t.dataset.cid);
    if (!c) return;
    c.del = true; c.at = Date.now();
    d.updatedAt = Date.now();
    saveLocal(); render();
    guarded(() => pushDiary(d.id, true), 'cmt-del');
    return;
  }

  if (act === 'bucket-add') { openBucketSheet(); return; }
  if (act === 'bucket-toggle') {
    const b = S.buckets.find(x => x.id === t.dataset.id);
    if (!b) return;
    b.done = !b.done; b.at = Date.now();
    saveLocal(); render();
    guarded(() => pushState(true), 'bucket');
    return;
  }
  if (act === 'bucket-del') {
    const b = S.buckets.find(x => x.id === t.dataset.id);
    if (!b) return;
    b.del = true; b.at = Date.now();
    S.buckets = S.buckets.filter(x => x.id !== b.id);
    saveLocal(); render();
    guarded(async () => {
      // 삭제 표시(tombstone)를 원격에 남겨야 다른 기기에서도 사라져
      const m = mergeState(await apiGet(S.base, 'state'), { settings: S.settings, buckets: [b], shards: S.shards, updatedAt: Date.now() });
      await apiPut(S.base, 'state', { ...m, updatedAt: Date.now() });
    }, 'bucket-del');
    return;
  }

  if (act === 'role') {
    S.role = t.dataset.role;
    localStorage.setItem(K.role, S.role);
    localStorage.setItem('cd.role.' + S.room, S.role);
    render();
    toast(`이 기기에서는 ${nameOf(S.role)}${josa(nameOf(S.role), '으로', '로')} 기록돼`);
    return;
  }
  if (act === 'role-pick') {
    S.role = t.dataset.role;
    localStorage.setItem(K.role, S.role);
    localStorage.setItem('cd.role.' + S.room, S.role);
    closeSheet(); render();
    toast(`${nameOf(S.role)}${josa(nameOf(S.role), '으로', '로')} 기록할게`);
    return;
  }
  if (act === 'cache-refresh') {
    sheet(`<h3>이 기기에서 다시 받기</h3><p>이 기기의 사본을 지우고 원격 일기장에서 다시 불러올게.<br>상대 기기 기록과 서버의 일기는 그대로 남아 있어.<br>아직 전송 안 된 변경이 있으면 사라질 수 있어.</p>
      <div class="row"><button class="no" data-act="sheet-close">취소</button><button class="ok" id="resetYes">다시 받기</button></div>`);
    setTimeout(() => { const b = $('#resetYes'); if (b) b.onclick = async () => {
      b.disabled = true; b.textContent = '받는 중...';
      try { await flushPending(); } catch (e) {}
      localStorage.removeItem(K.data(S.room));
      location.reload();
    }; }, 30);
    return;
  }
  if (act === 'pin-change') { openPinSheet(); return; }
  if (act === 'copy-link') { await copyShareLink(); return; }
  if (act === 'export') { exportJson(); return; }
  if (act === 'import') { $('#importInput')?.click(); return; }
  if (act === 'sheet-close') { closeSheet(); return; }
  if (act === 'reload') { location.reload(); return; }
  if (act === 'bucket-save') {
    const v = ($('#bText') && $('#bText').value || '').trim();
    if (!v) { toast('내용을 적어줘'); return; }
    S.buckets.push({ id: uid(8), text: v, done: false, createdAt: Date.now(), at: Date.now() });
    closeSheet(); saveLocal(); render();
    guarded(() => pushState(true), 'bucket-add');
    return;
  }
  if (act === 'pin-save') {
    const v = ($('#pinNew') && $('#pinNew').value || '').trim();
    if (!/^\d{4}$/.test(v)) { toast('숫자 4자리로 정해줘'); return; }
    PIN = v; localStorage.setItem(K.pin, v);
    closeSheet(); toast('비밀번호를 바꿨어');
    return;
  }
});

document.addEventListener('change', async (ev) => {
  const id = ev.target.id;
  if (id === 'importInput') {
    const f = ev.target.files && ev.target.files[0];
    if (f) await doImport(f);
    return;
  }
  if (id === 'photoInput') {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    toast('사진 다듬는 중...');
    try {
      const url = await compressPhoto(f, 38000);
      DRAFT = ensureDraft(view.params);
      DRAFT.photo = url;
      render();
      toast('사진 준비 완료');
    } catch (e) { toast('사진을 못 불러왔어'); }
    return;
  }
  if (id === 'wDate') { DRAFT = ensureDraft(view.params); DRAFT.date = ev.target.value || todayStr(); return; }
  if (id === 'wTitle') { DRAFT = ensureDraft(view.params); DRAFT.title = ev.target.value; return; }
  if (id === 'wBody') { DRAFT = ensureDraft(view.params); DRAFT.body = ev.target.value; return; }
  if (id === 'setTitle' || id === 'setMine' || id === 'setOther' || id === 'setStart') {
    if (id === 'setStart') {
      const v = ev.target.value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || isNaN(new Date(v + 'T00:00:00'))) {
        toast('날짜를 다시 골라줘');
        ev.target.value = S.settings.startDate;
        return;
      }
    }
    const st = { ...S.settings };
    if (id === 'setTitle') st.title = ev.target.value.trim() || '우리 둘의 일기장';
    if (id === 'setStart') st.startDate = ev.target.value || todayStr();
    if (id === 'setMine') { if (S.role === 'A') st.nameA = ev.target.value.trim() || '나'; else st.nameB = ev.target.value.trim() || '오빠'; }
    if (id === 'setOther') { if (S.role === 'A') st.nameB = ev.target.value.trim() || '오빠'; else st.nameA = ev.target.value.trim() || '나'; }
    st.updatedAt = Date.now();
    S.settings = st;
    saveLocal(); render();
    guarded(() => pushState(true), 'settings');
    return;
  }
});
document.addEventListener('input', (ev) => {
  const id = ev.target.id;
  if (id === 'wTitle') { DRAFT = ensureDraft(view.params); DRAFT.title = ev.target.value; return; }
  if (id === 'wBody') { DRAFT = ensureDraft(view.params); DRAFT.body = ev.target.value; return; }
  if (id === 'setTitle' || id === 'setMine' || id === 'setOther') {
    const st = { ...S.settings };
    const v = ev.target.value;
    if (id === 'setTitle') st.title = v.trim() || '우리 둘의 일기장';
    if (id === 'setMine') { if (S.role === 'A') st.nameA = v.trim() || '나'; else st.nameB = v.trim() || '오빠'; }
    if (id === 'setOther') { if (S.role === 'A') st.nameB = v.trim() || '오빠'; else st.nameA = v.trim() || '나'; }
    st.updatedAt = Date.now();
    S.settings = st;
    saveLocal();
    clearTimeout(settingsTimer);
    settingsTimer = setTimeout(() => guarded(() => pushState(true), 'settings'), 1000);
  }
});
let settingsTimer = null;

document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && ev.target.id === 'cmtInput') {
    ev.preventDefault();
    document.querySelector('[data-act="cmt-add"]')?.click();
  }
});

/* 탭바 · 글쓰기 버튼 */
$('#tabbar').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-tab]');
  if (!b) return;
  DRAFT = null;
  go(b.dataset.tab);
});
$('#fab').addEventListener('click', () => { DRAFT = null; go('write', {}); });

/* ── 저장 흐름 ── */
async function saveDiary() {
  const draft = ensureDraft(view.params);
  draft.title = (draft.title || '').trim();
  draft.body = (draft.body || '').trim();
  if (!draft.title && !draft.body) { toast('제목이나 내용을 적어줘'); return; }
  const id = uid(10);
  const d = {
    id, author: S.role, date: draft.date || todayStr(), mood: draft.mood || '😊',
    title: draft.title || '(제목 없음)', body: draft.body, photo: draft.photo || null,
    question: draft.question || '',
    hearts: { A: { on: false, at: 0 }, B: { on: false, at: 0 } },
    comments: [], createdAt: Date.now(), updatedAt: Date.now()
  };
  S.diaries[id] = d;
  S.shardOf[id] = await pickShard();
  S.known[S.shardOf[id] + '|d/' + id] = null;
  saveLocal();
  DRAFT = null;
  go('detail', { id });
  toast('일기 저장했어 💌');
  guarded(() => pushDiary(id, true), 'save');
}

/* ── 시트들 ── */
function openBucketSheet() {
  sheet(`<h3>버킷리스트 추가</h3><p>같이 하고 싶은 걸 적어봐</p>
    <div class="field"><input type="text" id="bText" placeholder="예) 겨울 바다 보러 당일치기 여행" maxlength="60"></div>
    <div class="row"><button class="no" data-act="sheet-close">취소</button><button class="ok" data-act="bucket-save">추가</button></div>`);
  setTimeout(() => $('#bText')?.focus(), 60);
}
function openPinSheet() {
  sheet(`<h3>비밀번호 변경</h3><p>이 기기에서 앱을 열 때 쓸 숫자 4자리</p>
    <div class="field"><input type="password" id="pinNew" inputmode="numeric" maxlength="4" placeholder="0000"></div>
    <div class="row"><button class="no" data-act="sheet-close">취소</button><button class="ok" data-act="pin-save">저장</button></div>`);
  setTimeout(() => $('#pinNew')?.focus(), 60);
}
function openRoleSheet() {
  const nA = nameOf('A'), nB = nameOf('B');
  sheet(`<h3>이 일기장에서 나는?</h3><p>내 일기가 어떤 이름으로 남을지 정해 줘.<br>나중에 설정에서 바꿀 수 있어.</p>
    <div class="row"><button class="no" data-act="role-pick" data-role="A">${esc(nA)}</button><button class="ok" data-act="role-pick" data-role="B">${esc(nB)}</button></div>`);
}

async function afterUnlock() {
  if (pendingJoin) { const r = pendingJoin; pendingJoin = null; openJoinSheet(r); return; }
  if (needRolePick) {
    needRolePick = false;
    const hasData = Object.keys(S.diaries).length > 0 || (+S.settings.updatedAt > 0);
    if (joinedByLink || hasData) { openRoleSheet(); return; }
    S.role = 'A';
    localStorage.setItem(K.role, 'A');
    localStorage.setItem('cd.role.' + S.room, 'A');
    render();
  }
}

function openJoinSheet(hashRoom) {  sheet(`<h3>공유 링크로 들어왔어</h3><p>이 링크의 일기장으로 이동할까?<br>지금 기기에 있던 일기는 그대로 남아 있어.</p>
    <div class="row"><button class="no" data-act="sheet-close">그냥 쓰기</button><button class="ok" id="joinYes">이동</button></div>`);
  setTimeout(() => { const b = $('#joinYes'); if (b) b.onclick = async () => { closeSheet(); await initRoom(hashRoom, true); }; }, 30);
}

async function copyShareLink() {
  const url = `${location.origin}${location.pathname}#r=${S.room}`;
  try {
    await navigator.clipboard.writeText(url);
    toast('공유 링크를 복사했어 · 상대에게 붙여넣기!');
  } catch (e) {
    sheet(`<h3>공유 링크</h3><p>길게 눌러 복사해 줘</p>
      <div class="field"><input type="text" value="${esc(url)}" readonly id="shareUrl"></div>
      <div class="row"><button class="ok" data-act="sheet-close">닫기</button></div>`);
    setTimeout(() => { const i = $('#shareUrl'); if (i) { i.focus(); i.select(); } }, 60);
  }
}
function exportJson() {
  const data = { app: 'couple-diary', version: 1, room: S.room, exportedAt: new Date().toISOString(), settings: S.settings, buckets: S.buckets, diaries: S.diaries };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  const d = new Date();
  a.href = URL.createObjectURL(blob);
  a.download = `couple-diary-${dateStr(d)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('백업 파일을 내려받았어');
}
function pickImport() {
  $('#importInput')?.click();
}
async function doImport(file) {
  try {
    const j = JSON.parse(await file.text());
    let n = 0;
    for (const d of Object.values(j.diaries || {})) {
      if (!d || !d.id) continue;
      const before = JSON.stringify(S.diaries[d.id] || null);
      S.diaries[d.id] = mergeDiary(S.diaries[d.id], d);
      if (!S.shardOf[d.id]) S.shardOf[d.id] = await pickShard();
      if (JSON.stringify(S.diaries[d.id]) !== before) n++;
    }
    if (j.settings) { S.settings = { ...S.settings, ...j.settings, updatedAt: Date.now() }; fixSettings(); }
    if (Array.isArray(j.buckets)) S.buckets = S.buckets.concat(j.buckets.filter(b => !S.buckets.some(x => x.id === b.id)));
    saveLocal(); render();
    toast(n ? `${n}개 일기를 불러왔어` : '이미 같은 기록이 다 있어');
    guarded(async () => {
      for (const d of Object.values(j.diaries || {})) { try { await pushDiary(d.id, true); } catch (e) {} }
      await pushState(true);
    }, 'import');
  } catch (e) { toast('파일을 읽을 수 없어'); }
}

/* ═══════════════ 잠금 ═══════════════ */
function updateLock() {
  const dots = document.querySelectorAll('#dots i');
  dots.forEach((d, i) => d.classList.toggle('on', i < pinBuf.length));
  $('#lockTitle').textContent = S.settings.title || '우리 둘의 일기장';
}
function pressKey(k) {
  if (k === 'del') { pinBuf = pinBuf.slice(0, -1); updateLock(); return; }
  if (k === 'empty') return;
  if (!/^\d$/.test(k)) return;
  if (pinBuf.length >= 4) return;
  pinBuf += k;
  updateLock();
  if (pinBuf.length === 4) setTimeout(checkPin, 130);
}
async function checkPin() {
  if (pinBuf === PIN) {
    S.locked = false;
    $('#lock').style.display = 'none';
    $('#shell').hidden = false;
    pinBuf = '';
    updateLock();
    render();
    await startupSync();
    await afterUnlock();
  } else {
    const dots = $('#dots');
    dots.classList.add('shake');
    setTimeout(() => { dots.classList.remove('shake'); pinBuf = ''; updateLock(); }, 400);
    if (navigator.vibrate) navigator.vibrate(60);
  }
}
$('#pad').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) pressKey(b.dataset.k);
});
// 물리 키보드로도 잠금 해제(데스크톱·태블릿)
document.addEventListener('keydown', (e) => {
  if (!S.locked) return;
  if (/^\d$/.test(e.key)) { pressKey(e.key); }
  else if (e.key === 'Backspace') { pressKey('del'); }
});

/* ═══════════════ 부팅 ═══════════════ */
async function initRoom(room, joined = false) {
  S.room = room;
  S.base = 'cd-' + room;
  S.shards = [S.base];
  S.counts = {};
  S.diaries = {}; S.shardOf = {}; S.buckets = []; S.known = {};
  S.settings = { title: '우리 둘의 일기장', nameA: '나', nameB: '오빠', startDate: todayStr(), updatedAt: 0 };
  localStorage.setItem(K.room, room);
  history.replaceState(null, '', '#r=' + room);
  const savedRole = localStorage.getItem('cd.role.' + room);
  S.role = savedRole || 'A';
  joinedByLink = joined;
  needRolePick = joined || !savedRole;
  KEY = await deriveKey(room);
  loadLocal();
  S.locked = true;
  pinBuf = '';
  updateLock();
  $('#shell').hidden = true;
  $('#lock').style.display = 'flex';
  render();
}
async function startupSync() {
  if (view.name === 'home') render();
  await pull({ force: Object.keys(S.diaries).length === 0 });
  render();
}
async function boot() {
  PIN = localStorage.getItem(K.pin) || '0000';
  const hash = new URLSearchParams(location.hash.replace(/^#/, '')).get('r');
  const stored = localStorage.getItem(K.room);
  const clean = (hash || '').replace(/[^a-z0-9]/g, '');
  if (clean && clean.length >= 8 && stored && stored !== clean) {
    // 다른 방 링크로 들어온 경우 → 기존 방을 유지한 채 잠금화면 표시, 선택은 시트에서
    await initRoom(stored);
    pendingJoin = clean;
  } else if (clean && clean.length >= 8) {
    // 공유 링크로 처음 들어온 기기(상대 폰)
    await initRoom(clean, true);
  } else {
    await initRoom(stored || uid(10));
  }
  updateLock();
}

/* 주기적 동기화 */
setInterval(() => {
  if (S.locked) return;
  if (document.visibilityState !== 'visible') return;
  pull().catch(() => {});
}, 15000);
document.addEventListener('visibilitychange', () => {
  if (!S.locked && document.visibilityState === 'visible') pull().catch(() => {});
});
window.addEventListener('online', () => pull().catch(() => {}));
window.addEventListener('focus', () => { if (!S.locked) pull().catch(() => {}); });

/* PWA */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  });
}

boot();
