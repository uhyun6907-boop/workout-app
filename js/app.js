'use strict';
const DBNAME = 'workout-app-db';
let _db;
function idb() {
  if (_db) return Promise.resolve(_db);
  return new Promise((res, rej) => {
    const r = indexedDB.open(DBNAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { _db = r.result; res(_db); };
    r.onerror = () => rej(r.error);
  });
}
async function dbGetAll(keys) { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('kv'), store = t.objectStore('kv'); const qs = keys.map(k => store.get(k)); t.oncomplete = () => res(qs.map(q => q.result)); t.onerror = () => rej(t.error); }); }
async function dbSet(k, v) { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); }
const KEYS = ['workouts', 'templates', 'customEx', 'bw', 'settings', 'active', 'sdsync'];
const defaultSettings = () => ({ unit: 'kg', goal: 6, rest: 120, bwSrc: 'pm', name: '나', big3Goal: 0, exUnit: {}, dash: ['Squat (Barbell)', 'Bench Press (Barbell)', 'Deadlift (Barbell)', 'Sumo Deadlift (Barbell)', 'Overhead Press (Barbell)'] });
const S = { workouts: [], templates: [], customEx: [], bw: [], settings: defaultSettings(), active: null, sdsync: { token: '', last: 0, count: 0, err: '' } };
const saveTimers = {};
function save(k, now) {
  clearTimeout(saveTimers[k]);
  const f = () => dbSet(k, S[k]).catch(e => toast('저장 실패: ' + e.message));
  if (k === 'workouts') scheduleBackup();
  if (now) return f();
  saveTimers[k] = setTimeout(f, 300);
}
const BIG3_GOAL_BEFORE_SETTING = 400;
const hasDerivedKey = o => Object.keys(o).some(k => k.startsWith('_'));
function withoutDerived(o) { return Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_'))); }
function normalizeLoaded() {
  S.settings = { ...defaultSettings(), big3Goal: BIG3_GOAL_BEFORE_SETTING, ...S.settings };
  const hadDerived = S.workouts.some(w => hasDerivedKey(w) || w.exercises.some(hasDerivedKey));
  if (hadDerived) S.workouts = S.workouts.map(w => ({ ...withoutDerived(w), exercises: w.exercises.map(withoutDerived) }));
  return hadDerived;
}
function normalizeActive() {
  const A = S.active;
  for (const ex of A.exercises) for (const s of ex.sets) if (s.done && !s.rest) s.rest = restSec(ex, s);
  if (A.restTimer && A.restTimer.end <= Date.now()) A.restTimer = null;
}
async function loadAll() {
  const vals = await dbGetAll(KEYS);
  KEYS.forEach((k, i) => { if (vals[i] !== undefined) S[k] = vals[i]; });
  if (normalizeLoaded()) await save('workouts', true);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const setText = (el, s) => { if (el.textContent !== s) el.textContent = s; };
const debounce = (fn, ms) => { let t = 0; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const SEARCH_DEBOUNCE_MS = 80;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LB = StrongCSV.LB;
const WD = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const { pad, slotOfHour } = SD;
function pd(s) { const m = /(\d+)-(\d+)-(\d+)T?(\d+)?:?(\d+)?:?(\d+)?/.exec(s); return new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)); }
function isoLocal(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }
function dayKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fmtDateK(d, withYear) { return `${WD[d.getDay()]}, ${withYear ? d.getFullYear() + '년 ' : ''}${d.getMonth() + 1}월 ${d.getDate()}일`; }
function fmtShort(d) { return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`; }
function ago(d) {
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const t1 = new Date(d); t1.setHours(0, 0, 0, 0);
  const days = Math.round((t0 - t1) / 864e5);
  if (days <= 0) return '오늘'; if (days === 1) return '어제'; if (days < 30) return days + '일 전';
  return fmtShort(d);
}
const fmtDur = StrongCSV.fmtDurationK;
function fmtClock(sec) { sec = Math.max(0, Math.floor(sec)); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`; }
function unitOf(ex) { return (ex && S.settings.exUnit[ex]) || S.settings.unit; }
function toU(kg, ex) { return unitOf(ex) === 'lb' ? kg / LB : kg; }
function fromU(v, ex) { return unitOf(ex) === 'lb' ? v * LB : v; }
function nfmt(x) { x = Math.round(x * 100) / 100; return Number.isInteger(x) ? String(x) : String(+x.toFixed(2)); }
function fmtW(kg, ex) { return nfmt(toU(kg, ex)) + ' ' + unitOf(ex); }
const KO_INT = new Intl.NumberFormat('ko-KR'), KO_1DP = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });
function fmtVol(kg) { const u = S.settings.unit; const v = u === 'lb' ? kg / LB : kg; return KO_INT.format(Math.round(v)) + ' ' + u; }
function fmtRm(kg, ex) { return Math.round(toU(kg, ex) * 2) / 2 + ' ' + unitOf(ex); }
function e1rm(w, r) { if (!(w > 0) || !(r > 0)) return 0; return r === 1 ? w : w * (1 + r / 30); }
function setLabel(s, ex) {
  if (s.dist || s.sec) { const p = []; if (s.dist) p.push(s.dist + ' km'); if (s.sec) p.push(fmtClock(s.sec)); if (s.w) p.unshift(fmtW(s.w, ex)); return p.join(' · '); }
  if (!s.w) return `${nfmt(s.r)} 렙`;
  return `${fmtW(s.w, ex)} × ${nfmt(s.r)}`;
}
function toast(msg, ms = 2200) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._t); t._t = setTimeout(() => t.hidden = true, ms); }
function download(name, text, type) {
  const blob = new Blob([text], { type }); const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const ICON = {
  clock: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 10.6 3.6 2.1-.9 1.6L11 13.6V6h2z"/></svg>',
  weight: '<svg viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 1 2.8 4H18l3 13H3L6 7h3.2A3 3 0 0 1 12 3zm0 2a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/></svg>',
  trophy: '<svg viewBox="0 0 24 24"><path d="M7 3h10v2h4v3a5 5 0 0 1-4.6 5A5 5 0 0 1 13 15.9V18h4v3H7v-3h4v-2.1A5 5 0 0 1 7.6 13 5 5 0 0 1 3 8V5h4zm-2 4v1a3 3 0 0 0 2 2.8V7zm14 0h-2v3.8A3 3 0 0 0 19 8z"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><path d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.4 2.7a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.4 7.4 0 0 0 1.7 1L11 21h4l.4-2.7a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>',
  search: '<svg viewBox="0 0 24 24" width="20" fill="#8E8E93"><path d="M15.5 14h-.8l-.3-.3A6.5 6.5 0 1 0 14 15.5l.3.3v.8l5 5 1.5-1.5zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z"/></svg>',
  person: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4.2"/><path d="M3.5 21c.6-4.6 4-7 8.5-7s7.9 2.4 8.5 7z"/></svg>',
};

let D = { byStart: [], exHist: {}, exMap: {}, best: {}, stats: new Map(), memo: new Map() };
function cached(key, compute) { if (!D.memo.has(key)) D.memo.set(key, compute()); return D.memo.get(key); }
function exInfo(name) {
  return D.exMap[name] || { name, body: EXDB.guessBody(name), cat: EXDB.guessCategory(name, EXDB.guessBody(name)) };
}
function derive() {
  const asc = [...S.workouts].sort((a, b) => a.start < b.start ? -1 : 1);
  const exHist = {};
  const best = {};
  const stats = new Map();
  for (const w of asc) {
    const st = { date: pd(w.start), vol: 0, prs: 0, exs: [] };
    for (const ex of w.exercises) {
      const b = best[ex.name] || (best[ex.name] = { rm: 0, w: 0, vol: 0, reps: 0, seen: false });
      let sRm = 0, sW = 0, sVol = 0, sReps = 0, bestSet = null, bestScore = -1;
      for (const s of ex.sets) {
        const v = (s.w || 0) * (s.r || 0); st.vol += v;
        const rm = e1rm(s.w, s.r);
        if (rm > sRm) sRm = rm; if ((s.w || 0) > sW) sW = s.w || 0; if (v > sVol) sVol = v; if ((s.r || 0) > sReps) sReps = s.r || 0;
        const score = rm || (s.w ? s.w : 0) * 1000 + (s.r || 0) + (s.dist || 0) * 10 + (s.sec || 0) / 100;
        if (score > bestScore && s.type !== 'W') { bestScore = score; bestSet = s; }
      }
      if (!bestSet && ex.sets.length) bestSet = ex.sets[0];
      let p = 0;
      if (b.seen) {
        if (sRm > b.rm + 1e-9) p++;
        if (sW > b.w + 1e-9) p++;
        if (sVol > b.vol + 1e-9) p++;
        if (!sRm && sReps > b.reps) p++;
      }
      st.exs.push({ best: bestSet, pr: p }); st.prs += p;
      if (ex.sets.length) {
        b.seen = true; b.rm = Math.max(b.rm, sRm); b.w = Math.max(b.w, sW); b.vol = Math.max(b.vol, sVol); b.reps = Math.max(b.reps, sReps);
      }
      (exHist[ex.name] || (exHist[ex.name] = [])).push({ w, ex, date: st.date, rm: sRm, maxW: sW, vol: sVol, reps: sReps });
    }
    stats.set(w, st);
  }
  const exMap = {};
  for (const e of EXDB.SEED_LIST) exMap[e.name] = { ...e };
  for (const e of S.customEx) exMap[e.name] = { ...e, custom: true };
  for (const n in exHist) if (!exMap[n]) { const body = EXDB.guessBody(n); exMap[n] = { name: n, body, cat: EXDB.guessCategory(n, body), imported: true }; }
  D = { byStart: asc.slice().reverse(), exHist, exMap, best, stats, memo: new Map() };
}
function lastPerformance(name) {
  const h = D.exHist[name];
  return h ? h[h.length - 1] : null;
}

(function chartScrubTip() {
  const NS = 'http://www.w3.org/2000/svg';
  let cur = null, hideT = 0, touch = null;
  const el = (n, a) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); return e; };
  function clear() { clearTimeout(hideT); if (cur) { const g = cur.querySelector('g.tip'); if (g) g.remove(); } cur = null; }
  function show(svg, clientX) {
    let pts; try { pts = JSON.parse(svg.dataset.tip || '[]'); } catch (e) { return; }
    if (!pts.length) return;
    clearTimeout(hideT);
    if (cur && cur !== svg) clear();
    cur = svg;
    const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal, sx = (clientX - r.left) * vb.width / r.width;
    let best = pts[0]; for (const p of pts) if (Math.abs(p[0] - sx) < Math.abs(best[0] - sx)) best = p;
    const [x, y, text] = best, [, T, , B] = svg.dataset.b.split(',').map(Number);
    let g = svg.querySelector('g.tip'); if (g) g.remove();
    g = el('g', { class: 'tip', 'pointer-events': 'none' });
    g.append(el('line', { x1: x, x2: x, y1: T - 4, y2: B, stroke: '#1C1C1E', 'stroke-width': 1, 'stroke-dasharray': '3 3', opacity: .45 }));
    g.append(el('circle', { cx: x, cy: y, r: 5.5, fill: 'var(--purple)', stroke: '#fff', 'stroke-width': 2 }));
    const t = el('text', { class: 'tip-t', y: 0, 'text-anchor': 'middle' }); t.textContent = text; g.append(t);
    svg.append(g);
    let w = 0; try { w = t.getComputedTextLength(); } catch (e) {} if (!w) w = text.length * 6.6;
    const bw = w + 16, bh = 22;
    let bx = Math.max(0, Math.min(vb.width - bw, x - bw / 2));
    let by = y - bh - 10; if (by < -6) by = Math.min(y + 10, B - bh);
    const rect = el('rect', { x: bx, y: by, width: bw, height: bh, rx: 7, fill: '#1C1C1E' });
    g.insertBefore(rect, t); t.setAttribute('x', bx + bw / 2); t.setAttribute('y', by + 15);
  }
  const chartOf = e => e.target && e.target.closest && e.target.closest('svg.chart[data-tip]');
  document.addEventListener('touchstart', e => {
    const svg = chartOf(e);
    if (!svg) { if (cur) clear(); return; }
    const p = e.touches[0]; touch = { svg, x: p.clientX, y: p.clientY, mode: '' };
    show(svg, p.clientX);
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!touch) return;
    const p = e.touches[0], dx = Math.abs(p.clientX - touch.x), dy = Math.abs(p.clientY - touch.y);
    if (!touch.mode && (dx > 6 || dy > 6)) touch.mode = dx > dy ? 'scrub' : 'scroll';
    if (touch.mode === 'scroll') { clear(); touch = null; return; }
    if (e.cancelable) e.preventDefault(); // horizontal scrub only: keep the page still
    show(touch.svg, p.clientX);
  }, { passive: false });
  const end = () => { if (!touch) return; touch = null; clearTimeout(hideT); hideT = setTimeout(clear, 2500); };
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', end, { passive: true });
  document.addEventListener('mousemove', e => {
    if (touch) return; const svg = chartOf(e);
    if (svg) show(svg, e.clientX); else if (cur) clear();
  });
})();
const numFmt = v => KO_1DP.format(Math.round(v * 10) / 10);
const tipAttr = (pts, b) => ` data-tip="${esc(JSON.stringify(pts))}" data-b="${b.join(',')}"`;
function barChart(vals, labels, goal, tips) {
  const W = 340, H = 170, L = 6, R = 34, T = 10, B = 24;
  const max = Math.max(goal + 2, ...vals, 4);
  const top = Math.ceil(max / 2) * 2;
  const cw = (W - L - R) / vals.length, bw = Math.min(26, cw * 0.62);
  const y = v => T + (H - T - B) * (1 - v / top);
  const tp = vals.map((v, i) => [+(L + cw * i + cw / 2).toFixed(1), +y(v).toFixed(1), (tips && tips[i]) || `${labels[i]} · ${v}`]);
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}"${tipAttr(tp, [L, T, W - R, H - B])}>`;
  for (let i = 0; i <= 4; i++) { const v = top * i / 4; s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#EEE"/>`; }
  s += `<text x="${W - R + 6}" y="${y(top) + 4}">${top}</text><text x="${W - R + 6}" y="${y(0) + 4}">0</text>`;
  vals.forEach((v, i) => {
    const x = L + cw * i + (cw - bw) / 2;
    const col = v >= goal ? 'var(--purple)' : 'var(--purple-l)';
    if (v > 0) s += `<rect x="${x}" y="${y(v)}" width="${bw}" height="${y(0) - y(v)}" rx="4" fill="${col}"/>`;
    s += `<text class="lbl" x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${labels[i]}</text>`;
  });
  s += `<line x1="${L}" x2="${W - R}" y1="${y(goal)}" y2="${y(goal)}" stroke="var(--purple)" stroke-width="1" opacity=".6"/><text x="${W - R + 6}" y="${y(goal) + 4}" style="fill:var(--purple);font-weight:700">${goal}</text>`;
  return s + '</svg>';
}
function lineChart(pts, opts = {}) {
  const W = 340, H = 170, L = 6, R = 50, T = 12, B = 24;
  if (!pts.length) return `<div class="empty small">데이터가 아직 없어요</div>`;
  const xs = pts.map(p => +p.x), ys = pts.map(p => p.y);
  let x0 = Math.min(...xs), x1 = Math.max(...xs); if (opts.from && opts.from < x0) x0 = opts.from; if (x1 === x0) { x0 -= 864e5 * 7; x1 += 864e5 * 7; }
  if (opts.ref != null) ys.push(opts.ref);
  if (opts.target != null) ys.push(opts.target);
  let y0 = Math.min(...ys), y1 = Math.max(...ys); const padY = Math.max((y1 - y0) * 0.12, 1); y0 = Math.max(0, y0 - padY); y1 = y1 + padY;
  const X = x => L + (W - L - R) * (x - x0) / (x1 - x0), Y = v => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
  const u = opts.unit || '';
  const tp = pts.map(p => [+X(+p.x).toFixed(1), +Y(p.y).toFixed(1), `${dayKey(new Date(+p.x))} · ${numFmt(opts.round ? Math.round(p.y / opts.round) * opts.round : p.y)}${u === '렙' ? '렙' : u ? ' ' + u : ''}`]);
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}"${tipAttr(tp, [L, T, W - R, H - B])}>`;
  for (let i = 0; i <= 3; i++) { const yy = T + (H - T - B) * i / 3; s += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="#F0F0F0"/>`; }
  const span = x1 - x0, nl = 4;
  for (let i = 0; i <= nl; i++) {
    const t = new Date(x0 + span * i / nl);
    const lab = span > 864e5 * 400 ? `${String(t.getFullYear()).slice(2)}.${t.getMonth() + 1}` : `${t.getMonth() + 1}월`;
    s += `<text x="${X(+t)}" y="${H - 6}" text-anchor="middle">${lab}</text>`;
  }
  s += `<text x="${W - R + 6}" y="${T + 4}">${Math.round(y1)} ${u}</text><text x="${W - R + 6}" y="${H - B}">${Math.round(y0)} ${u}</text>`;
  if (opts.ref != null) s += `<line x1="${L}" x2="${W - R}" y1="${Y(opts.ref)}" y2="${Y(opts.ref)}" stroke="var(--purple)" stroke-dasharray="4 4" opacity=".45"/><text x="${W - R + 6}" y="${Y(opts.ref) + 4}" style="fill:var(--purple)">${opts.round ? nfmt(Math.round(opts.ref / opts.round) * opts.round) : Math.round(opts.ref)}</text>`;
  if (opts.target != null) s += `<line x1="${L}" x2="${W - R}" y1="${Y(opts.target)}" y2="${Y(opts.target)}" stroke="var(--blue)" stroke-dasharray="5 4" stroke-width="1.4" opacity=".75"/><text x="${W - R + 6}" y="${Y(opts.target) + 4}" style="fill:var(--blue);font-weight:700">${opts.round ? nfmt(Math.round(opts.target / opts.round) * opts.round) : Math.round(opts.target)}</text>`;
  const d = pts.map((p, i) => (i ? 'L' : 'M') + X(+p.x).toFixed(1) + ',' + Y(p.y).toFixed(1)).join('');
  s += `<path d="${d}" fill="none" stroke="var(--purple-l)" stroke-width="2.2" stroke-linejoin="round"/>`;
  if (pts.length <= 80) pts.forEach(p => s += `<circle cx="${X(+p.x)}" cy="${Y(p.y)}" r="3.2" fill="#fff" stroke="var(--purple-l)" stroke-width="1.8"/>`);
  const lp = pts[pts.length - 1];
  s += `<circle cx="${X(+lp.x)}" cy="${Y(lp.y)}" r="4" fill="var(--purple)"/>`;
  return s + '</svg>';
}
const RANGES = [['3M', 92], ['1Y', 366], ['ALL', 0]];
const chartRange = {};
function rangeBtns(key) {
  const cur = chartRange[key] || '1Y';
  return `<div class="range">${RANGES.map(([k]) => `<button data-range="${esc(key)}" data-v="${k}" class="${cur === k ? 'on' : ''}">${k === 'ALL' ? '전체' : k === '1Y' ? '1년' : '3개월'}</button>`).join('')}</div>`;
}
function rangeFrom(key) { const r = RANGES.find(x => x[0] === (chartRange[key] || '1Y')); return r[1] ? Date.now() - r[1] * 864e5 : 0; }
function dailyRm(name, from = 0) { return from ? dailyRmSince(name, from) : cached('dailyRm|' + name, () => dailyRmSince(name, 0)); }
function dailyRmSince(name, from) {
  const h = D.exHist[name] || []; const byDay = new Map();
  for (const e of h) {
    if (!e.rm || +e.date < (from || 0)) continue;
    const k = dayKey(e.date); const cur = byDay.get(k);
    if (!cur || e.rm > cur.rm) byDay.set(k, { rm: e.rm, date: e.date });
  }
  return [...byDay.values()].sort((a, b) => a.date - b.date);
}
function prPoints(name, from) { return dailyRm(name, from).map(d => ({ x: d.date, y: toU(d.rm, name) })); }

let TAB = 'profile';
function go(tab) {
  TAB = tab;
  histLimit = HIST_FIRST;
  $$('#tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  render();
  $('#view').scrollTop = 0;
}
function render() {
  const v = $('#view');
  ({ profile: renderProfile, history: renderHistory, start: renderStart, exercises: renderExercises, settings: renderSettings })[TAB](v);
  updateBanner();
}

function weekStart(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); const dow = (x.getDay() + 6) % 7; x.setDate(x.getDate() - dow); return x; }
function renderProfile(v) {
  const n = S.workouts.length;
  const ws0 = weekStart(new Date());
  const weeks = []; for (let i = 7; i >= 0; i--) { const d = new Date(ws0); d.setDate(d.getDate() - 7 * i); weeks.push(d); }
  const daySets = weeks.map(() => new Set());
  for (const w of S.workouts) { const d = D.stats.get(w).date; const idx = Math.round((weekStart(d) - weeks[0]) / (7 * 864e5)); if (idx >= 0 && idx < 8) daySets[idx].add(dayKey(d)); }
  const counts = daySets.map(x => x.size);
  const labels = weeks.map(d => `${d.getMonth() + 1}.${d.getDate()}.`);
  const bwFrom = rangeFrom('bw');
  const { daily: bwDaily, last: lastBw, skipped: bwSkipped } = bwSeries();
  const bwPts = bwDaily.filter(e => +pd(e.date) >= bwFrom).map(e => ({ x: pd(e.date), y: toU(e.kg) }));
  v.innerHTML = `
  <div class="topbar"><div class="l"><button class="icon-btn" data-act="settings">${ICON.gear}</button></div><div class="r"></div></div>
  <h1 class="big">프로필</h1>
  <div class="profile-head"><div class="avatar">${ICON.person}</div><div><div class="bold" style="font-size:20px">${esc(S.settings.name)}</div><div class="muted" style="font-size:17px;font-weight:600">${n.toLocaleString('ko-KR')} 워크아웃</div></div></div>
  ${big3Card()}
  ${big3ChartCard()}
  <div class="section-h"><span>대시보드</span></div>
  <div class="card">
    <div class="between"><div><h3>주당 워크아웃</h3><div class="sub">최근 8주 · 운동한 날 수 · 목표 주 ${S.settings.goal}일</div></div>
      <button class="pill" data-act="goal">◎ 목표</button></div>
    <div style="margin-top:10px">${barChart(counts, labels, S.settings.goal, weeks.map((d, i) => `${dayKey(d)} 주 · ${counts[i]}일 운동`))}</div>
  </div>
  <div class="card">
    <div class="between"><div><h3>체중</h3><div class="sub">${lastBw ? '최근 ' + fmtW(lastBw.kg) + ' · ' + fmtShort(pd(lastBw.date)) + ' ' + lastBw.date.slice(11, 16) : '기록 없음 · ＋ 버튼으로 직접 기록'}</div></div>
      <div class="row"><button class="pill" data-act="bw-list">목록</button><button class="pill" data-act="bw-add">＋</button></div></div>
    <div style="margin-top:10px">${lineChart(bwPts, { unit: S.settings.unit })}</div>${rangeBtns('bw')}<div class="muted tiny" style="margin-top:6px">${S.settings.bwSrc === 'pm' ? `오후 기록만 · 하루 중 가장 늦은 오후 값${bwSkipped ? ` · 오후 기록 없는 ${bwSkipped.toLocaleString('ko-KR')}일 제외` : ''}` : '하루 첫(아침) 기록 기준'}${S.sdsync.token ? ' · 심플다이어트 연동됨' : ''}</div>
  </div>
  ${(() => { const targets = big3Targets(); return S.settings.dash.map(name => {
    const from = rangeFrom(name);
    const pts = prPoints(name, from);
    const all = dailyRm(name, 0);
    const b = D.best[name];
    const lastD = all[all.length - 1];
    const recent = all.filter(d => +d.date >= Date.now() - 92 * 864e5);
    const cur = recent.length ? recent.reduce((a, d) => d.rm > a.rm ? d : a) : lastD;
    const bestD = all.length ? all.reduce((a, d) => d.rm > a.rm ? d : a) : null;
    const goal = targets && targets.byName[name];
    return `<div class="card"><div class="between" style="align-items:flex-start"><div><h3>${esc(name)}</h3><div class="sub">PR 진행 상황 (세션별 추정 1RM)${goal ? ` · <span style="color:var(--blue)">${nfmt(r05u(S.settings.big3Goal))} 목표 ${nfmt(r05u(goal, name))}</span>` : ''}</div></div>
      <button class="dots" data-act="ex-detail" data-name="${esc(name)}">•••</button></div>
      ${cur ? `<div style="margin-top:8px"><span class="muted small bold">현재 1RM 추정</span> <span style="font-size:26px;font-weight:800;color:var(--purple)">${fmtRm(cur.rm, name)}</span>
        <div class="muted tiny">${recent.length ? '최근 3개월 최고' : '마지막 기록'} · ${fmtShort(cur.date)}${bestD ? ` &nbsp;|&nbsp; 역대 최고 ${fmtRm(bestD.rm, name)} (${fmtShort(bestD.date)})` : ''}</div></div>` : ''}
      <div style="margin-top:6px">${lineChart(pts, { unit: unitOf(name), round: 0.5, from: from || undefined, ref: b && b.rm ? toU(b.rm, name) : null, target: goal ? toU(goal, name) : null })}</div>${rangeBtns(name)}</div>`;
  }).join(''); })()}
  <button class="btn light" data-act="dash-edit" style="margin-bottom:10px">＋ 차트 운동 추가</button>
  ${n === 0 ? `<div class="card empty">아직 기록이 없어요.<br>설정에서 Strong CSV를 가져오거나<br>워크아웃을 시작해보세요.<br><br><button class="btn" data-act="settings">CSV 가져오기</button></div>` : ''}`;
}

const SQUAT = 'Squat (Barbell)', BENCH = 'Bench Press (Barbell)', DEAD = 'Deadlift (Barbell)', SUMO = 'Sumo Deadlift (Barbell)';
const CUR_WINDOW = 92 * 864e5;
function liftBestAscending(name) {
  const days = dailyRm(name), hist = D.exHist[name] || [];
  let i = 0, best = 0, j = 0, lastLogged = null;
  return at => {
    for (; i < days.length && +days[i].date <= at; i++) if (days[i].rm > best) best = days[i].rm;
    let cur = 0;
    for (let k = i - 1; k >= 0 && +days[k].date >= at - CUR_WINDOW; k--) if (days[k].rm > cur) cur = days[k].rm;
    for (; j < hist.length && +hist[j].date <= at; j++) if (hist[j].ex.sets.length) lastLogged = hist[j].date;
    return { cur, best, lastDay: lastLogged ? dayKey(lastLogged) : '' };
  };
}
function liftBest(name, at = Date.now()) { return liftBestAscending(name)(at); }
function pickDeadlift(dl, su) {
  if (su.lastDay !== dl.lastDay) return su.lastDay > dl.lastDay ? su : dl;
  return su.cur > dl.cur ? su : dl;
}
function deadliftAt() { return pickDeadlift({ name: DEAD, label: '데드', ...liftBest(DEAD) }, { name: SUMO, label: '데드(스모)', ...liftBest(SUMO) }); }
function r05u(kg, ex) { return Math.round(toU(kg, ex) * 2) / 2; }
/** Scale three positive numbers so they sum to exactly `total`, each on a 0.5 grid. */
function scaleThreeTo(total, a, b, c) {
  const sum = a + b + c;
  if (!(sum > 0)) return null;
  const raw = [a, b, c].map(x => (x / sum) * total);
  const out = raw.map(x => Math.round(x * 2) / 2);
  let diff = Math.round((total - (out[0] + out[1] + out[2])) * 2);
  const order = [0, 1, 2].sort((i, j) => out[j] - out[i]);
  for (let n = 0; diff !== 0 && n < 30; n++) {
    const i = order[n % 3];
    if (diff > 0) { out[i] = Math.round((out[i] + 0.5) * 2) / 2; diff--; }
    else if (out[i] >= 0.5) { out[i] = Math.round((out[i] - 0.5) * 2) / 2; diff++; }
  }
  return out;
}
function big3Targets() {
  const goal = S.settings.big3Goal;
  if (!(goal > 0)) return null;
  const sq = liftBest(SQUAT), bp = liftBest(BENCH), dead = deadliftAt();
  const parts = scaleThreeTo(goal, sq.cur, bp.cur, dead.cur);
  if (!parts) return null;
  return {
    squat: parts[0], bench: parts[1], dead: parts[2],
    deadName: dead.name, deadIsSumo: dead.name === SUMO, deadLabel: dead.label,
    raw: { squat: sq.cur, bench: bp.cur, dead: dead.cur },
    byName: { [SQUAT]: parts[0], [BENCH]: parts[1], [dead.name]: parts[2] },
  };
}
function big3Series() { return cached('big3Series|' + S.settings.unit, big3SeriesScan); }
function big3SeriesScan() {
  const lifts = [SQUAT, BENCH, DEAD, SUMO];
  const [sq, bp, dl, su] = lifts.map(liftBestAscending);
  const days = [...new Set(lifts.flatMap(n => dailyRm(n).map(d => dayKey(d.date))))].sort();
  const out = [];
  for (const k of days) {
    const t = +pd(k + 'T23:59:59');
    const cur = [sq(t).cur, bp(t).cur, pickDeadlift(dl(t), su(t)).cur];
    if (cur.some(v => !v)) continue;
    out.push({ x: pd(k + 'T12:00:00'), y: cur.reduce((a, v) => a + r05u(v), 0) });
  }
  return out;
}
function big3ChartCard() {
  const all = big3Series(); if (!all.length) return '';
  const from = rangeFrom('big3');
  const pts = all.filter(p => +p.x >= from);
  const last = all[all.length - 1];
  const goal = S.settings.big3Goal > 0 ? r05u(S.settings.big3Goal) : null;
  return `<div class="card"><div class="between" style="align-items:flex-start"><div><h3>3대</h3><div class="sub">3대 합계 진행 (각 리프트 최근 3개월 최고 추정 1RM)${goal ? ` · <span style="color:var(--blue)">목표 ${nfmt(goal)}</span>` : ''}</div></div></div>
    <div style="margin-top:8px"><span class="muted small bold">현재 3대 합계</span> <span style="font-size:26px;font-weight:800;color:var(--purple)">${nfmt(last.y)} ${S.settings.unit}</span></div>
    <div style="margin-top:6px">${lineChart(pts.length ? pts : all.slice(-1), { unit: S.settings.unit, round: 0.5, from: from || undefined, target: goal })}</div>${rangeBtns('big3')}</div>`;
}
function big3Card() {
  const u = S.settings.unit;
  const sq = liftBest(SQUAT), bp = liftBest(BENCH), dead = deadliftAt();
  if (!sq.best && !bp.best && !dead.best) return '';
  const part = (lab, v) => `<span>${lab} <b>${v ? nfmt(r05u(v)) : '–'}</b></span>`;
  const tot = (a, b, c) => nfmt(r05u(a) + r05u(b) + r05u(c));
  const t = big3Targets();
  const goalRow = t ? `<div style="margin-top:12px;padding-top:10px;border-top:1px solid #DDD3F3">
      <div class="between" style="align-items:baseline"><div class="muted small bold">${nfmt(r05u(S.settings.big3Goal))} ${esc(u)} 목표 <span class="tiny">(내 3대 비율)</span></div>
        <span class="muted tiny">합 ${nfmt(r05u(t.squat + t.bench + t.dead))}</span></div>
      <div style="display:flex;gap:10px;margin-top:6px;font-size:14px;font-weight:700;color:#333;flex-wrap:wrap">
        <span>스쿼트 <b style="color:var(--blue)">${nfmt(r05u(t.squat))}</b></span>
        <span>벤치 <b style="color:var(--blue)">${nfmt(r05u(t.bench))}</b></span>
        <span>${esc(t.deadLabel)} <b style="color:var(--blue)">${nfmt(r05u(t.dead))}</b></span>
      </div>
      <div class="muted tiny" style="margin-top:4px">차트 파란 점선 = 이 목표 · 기기 기록으로 매번 다시 계산</div>
    </div>` : '';
  return `<div class="card" style="background:linear-gradient(135deg,#F4ECFE,#EAF4FE);border-color:#E3D6FA">
    <div class="between"><h3>3대 (추정 1RM 합계)</h3><span class="muted tiny">스쿼트+벤치+데드</span></div>
    <div style="display:flex;gap:12px;margin-top:10px">
      <div style="flex:1"><div class="muted small bold">현재 <span class="tiny">(최근 3개월)</span></div>
        <div style="font-size:34px;font-weight:800;color:var(--purple);line-height:1.15">${tot(sq.cur, bp.cur, dead.cur)}<span style="font-size:16px"> ${u}</span></div>
        <div class="muted tiny" style="display:flex;flex-direction:column;gap:1px;margin-top:4px">${part('스쿼트', sq.cur)}${part('벤치', bp.cur)}${part(dead.label, dead.cur)}</div></div>
      <div style="flex:1;border-left:1px solid #DDD3F3;padding-left:12px"><div class="muted small bold">역대 최고</div>
        <div style="font-size:34px;font-weight:800;color:#333;line-height:1.15">${tot(sq.best, bp.best, dead.best)}<span style="font-size:16px"> ${u}</span></div>
        <div class="muted tiny" style="display:flex;flex-direction:column;gap:1px;margin-top:4px">${part('스쿼트', sq.best)}${part('벤치', bp.best)}${part(dead.label, dead.best)}</div></div>
    </div>${goalRow}</div>`;
}

const HIST_FIRST = 40, HIST_PAGE = 60;
let histMode = 'list', calMonth = null, calSel = null, histLimit = HIST_FIRST;
function workoutCard(w, offscreen) {
  const st = D.stats.get(w), d = st.date;
  return `<div class="card${offscreen ? ' offscreen' : ''}" data-act="w-detail" data-id="${w.id}">
    <div class="between"><h3 style="font-size:17px">${esc(w.name)}</h3><button class="dots" data-act="w-menu" data-id="${w.id}">•••</button></div>
    <div class="sub" style="font-weight:600;color:#555">${fmtDateK(d, d.getFullYear() !== new Date().getFullYear())}</div>
    <div class="stat-row"><span>${ICON.clock}${fmtDur(w.duration)}</span><span>${ICON.weight}${fmtVol(st.vol)}</span><span>${ICON.trophy}${st.prs} PR</span></div>
    <div class="ex-grid"><div class="h">운동</div><div class="h">최고 세트</div>
    ${w.exercises.map((e, i) => `<div>${e.sets.length} × ${esc(e.name)}</div><div>${st.exs[i].best ? esc(setLabel(st.exs[i].best, e.name)) : ''}${st.exs[i].pr ? ' <span class="pr-badge">🏆</span>' : ''}</div>`).join('')}</div>
  </div>`;
}
function renderHistory(v) {
  const list = D.byStart;
  let html = `<div class="topbar"><div class="l"></div><div class="r"><div class="seg"><button data-act="hmode" data-v="list" class="${histMode === 'list' ? 'on' : ''}">목록</button><button data-act="hmode" data-v="cal" class="${histMode === 'cal' ? 'on' : ''}">캘린더</button></div></div></div><h1 class="big">이력</h1>`;
  if (!list.length) { v.innerHTML = html + `<div class="empty">워크아웃 기록이 없어요.</div>`; return; }
  if (histMode === 'cal') { v.innerHTML = html + calendarHtml(); return; }
  v.innerHTML = html + historyCards(list, 0, histLimit);
  loadMoreOnScroll(v);
}
function monthOf(w) { const d = D.stats.get(w).date; return `${d.getFullYear()}년 ${d.getMonth() + 1}월`; }
function historyCards(list, from, to) {
  let html = '', lastM = from ? monthOf(list[from - 1]) : '';
  for (const w of list.slice(from, to)) {
    const m = monthOf(w);
    if (m !== lastM) { html += `<div class="month-h">${m}</div>`; lastM = m; }
    html += workoutCard(w, from > 0);
  }
  if (to < list.length) html += `<div id="more" class="empty small">불러오는 중…</div>`;
  return html;
}
function loadMoreOnScroll(v) {
  const more = $('#more', v); if (!more) return;
  const io = new IntersectionObserver(es => {
    if (!es[0].isIntersecting || !more.isConnected) return;
    io.disconnect(); more.remove();
    const from = histLimit; histLimit += HIST_PAGE;
    v.insertAdjacentHTML('beforeend', historyCards(D.byStart, from, histLimit));
    loadMoreOnScroll(v);
  }, { root: v, rootMargin: '600px' });
  io.observe(more);
}
function calendarHtml() {
  const now = new Date();
  if (!calMonth) calMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  const days = new Date(y, m + 1, 0).getDate(), first = new Date(y, m, 1).getDay();
  const byDay = {};
  for (const w of S.workouts) { const k = dayKey(D.stats.get(w).date); (byDay[k] || (byDay[k] = [])).push(w); }
  let monthCount = 0;
  let cells = ['일', '월', '화', '수', '목', '금', '토'].map(x => `<div class="dow">${x}</div>`).join('');
  for (let i = 0; i < first; i++) cells += '<div></div>';
  for (let d = 1; d <= days; d++) {
    const k = `${y}-${pad(m + 1)}-${pad(d)}`; const has = byDay[k]; if (has) monthCount += has.length;
    cells += `<div class="d ${has ? 'w' : ''} ${k === dayKey(now) ? 'today' : ''} ${k === calSel ? 'sel' : ''}" data-act="cal-day" data-k="${k}"><span>${d}</span></div>`;
  }
  const sel = calSel && byDay[calSel] ? byDay[calSel].sort((a, b) => a.start < b.start ? -1 : 1) : [];
  return `<div class="card"><div class="between" style="margin-bottom:10px"><button class="pill" data-act="cal-nav" data-v="-1">‹</button><div class="bold">${y}년 ${m + 1}월 <span class="muted small">· ${monthCount}회</span></div><button class="pill" data-act="cal-nav" data-v="1">›</button></div>
  <div class="cal">${cells}</div></div>
  ${calSel ? (sel.length ? sel.map(workoutCard).join('') : `<div class="empty small">${calSel} 기록 없음</div>`) : `<div class="empty small">날짜를 눌러 워크아웃을 확인하세요</div>`}`;
}
function workoutDetail(id) {
  const w = S.workouts.find(x => x.id === id); if (!w) return;
  const st = D.stats.get(w), d = st.date;
  openModal(`<div class="modal-h"><button class="xbtn" data-close>✕</button><h2>${esc(w.name)}</h2><button class="dots" data-act="w-menu" data-id="${w.id}">•••</button></div>
  <div class="muted small bold">${fmtDateK(d, true)} · ${pad(d.getHours())}:${pad(d.getMinutes())}</div>
  <div class="stat-row"><span>${ICON.clock}${fmtDur(w.duration)}</span><span>${ICON.weight}${fmtVol(st.vol)}</span><span>${ICON.trophy}${st.prs} PR</span></div>
  ${w.note ? `<div class="card small" style="background:#fafafa">${esc(w.note)}</div>` : ''}
  ${w.exercises.map((e, ei) => `<div style="margin:14px 0 4px"><button class="bold" style="color:var(--blue)" data-act="ex-detail" data-name="${esc(e.name)}">${esc(e.name)}</button>${st.exs[ei].pr ? '<span class="chip pr">🏆 PR</span>' : ''}${e.note ? `<div class="muted small">${esc(e.note)}</div>` : ''}</div>
    ${e.sets.map((s, i) => `<div class="hist-set"><span class="i">${s.type !== 'n' ? `<span class="stype ${s.type}">${s.type}</span>` : i + 1}</span><span>${esc(setLabel(s, e.name))}</span>${s.rpe ? `<span class="muted small">RPE ${s.rpe}</span>` : ''}<span class="muted small" style="margin-left:auto">${e1rm(s.w, s.r) ? '1RM ' + nfmt(Math.round(toU(e1rm(s.w, s.r), e.name))) : ''}</span></div>`).join('')}`).join('')}
  <div style="height:14px"></div><button class="btn" data-act="w-repeat" data-id="${w.id}">이 워크아웃 다시 하기</button>`, { bottom: true });
}
function workoutMenu(id) {
  openModal(`<div class="modal-h"><span></span><h2>워크아웃</h2><button class="xbtn" data-close>✕</button></div>
   <button class="menu-item" data-act="w-repeat" data-id="${id}">다시 하기</button>
   <button class="menu-item" data-act="w-totpl" data-id="${id}">템플릿으로 저장</button>
   <button class="menu-item" data-act="w-edit" data-id="${id}">편집</button>
   <button class="menu-item danger" data-act="w-del" data-id="${id}">삭제</button>`, { bottom: true });
}


function tplLast(t) {
  let last = t.lastUsed ? pd(t.lastUsed) : null;
  for (const w of D.byStart) { if (w.name === t.name) { const d = D.stats.get(w).date; if (!last || d > last) last = d; break; } }
  return last;
}
function renderStart(v) {
  const tpls = S.templates;
  v.innerHTML = `<div class="topbar"><div class="l"></div><div class="r"></div></div>
  <h1 class="big">워크아웃 시작</h1>
  ${nextCard()}
  <div class="bold" style="margin-bottom:8px">빠른 시작</div>
  <button class="btn" data-act="start-empty">비어 있는 워크아웃 시작</button>
  <div class="section-h" style="font-size:26px;font-weight:800"><span>템플릿</span><span class="row"><button class="pill" data-act="tpl-new">＋ 템플릿</button><button class="dots" data-act="tpl-menu">•••</button></span></div>
  <div class="bold" style="margin-bottom:10px">내 템플릿 (${tpls.length})</div>
  ${tpls.length ? `<div class="tpl-grid">${tpls.map(t => { const l = tplLast(t); return `<div class="tpl" data-act="tpl-open" data-id="${t.id}">
     <div class="between" style="width:100%;align-items:flex-start"><h4>${esc(t.name)}</h4><button class="dots" data-act="tpl-edit" data-id="${t.id}">•••</button></div>
     <div class="ex">${esc(t.exercises.map(e => e.name).join(', '))}</div>
     <div class="last">${l ? '🕘 ' + ago(l) : ''}</div></div>`; }).join('')}</div>`
    : `<div class="empty small">템플릿이 없어요.<br>＋ 템플릿으로 만들거나, ••• 메뉴에서 기존 기록으로 자동 생성할 수 있어요.</div>`}`;
}
let nextDoc = null;
async function loadNext() {
  if (!S.sdsync.token) return;
  nextDoc = await SD.fetchNext(S.sdsync.token);
  if (TAB === 'start') render();
}
function nextSplit(doc) {
  const { order, plans } = doc;
  const matches = (w, x) => w.name === x || w.name === plans[x].name || w.exercises.some(e => plans[x].match.includes(e.name));
  let split = doc.next;
  for (const w of D.byStart.filter(w => +D.stats.get(w).date > doc.updated).reverse()) {
    if (matches(w, split)) split = order[(order.indexOf(split) + 1) % order.length];
  }
  return split;
}
function planSetsSummary(e) {
  const warmups = e.sets.filter(s => s.type === 'W').length;
  const groups = [];
  for (const s of e.sets) {
    if (s.type === 'W') continue;
    const g = groups[groups.length - 1];
    if (g && g.w === s.w && g.r === s.r) g.n++; else groups.push({ w: s.w, r: s.r, n: 1 });
  }
  const label = g => (g.w ? `${nfmt(toU(g.w, e.name))}${unitOf(e.name)}×${nfmt(g.r)}` : `${nfmt(g.r)}렙`) + (g.n > 1 ? ` ×${g.n}` : '');
  return [warmups ? `워밍업 ${warmups}` : '', groups.map(label).join(', ')].filter(Boolean).join(' · ');
}
function nextCard() {
  if (!S.sdsync.token || !nextDoc) return '';
  const plan = nextDoc.plans[nextSplit(nextDoc)];
  return `<div class="card next-card"><h3>다음 워크아웃 시작 · ${esc(plan.name)}</h3>
    ${plan.note ? `<div class="next-note">${esc(plan.note)}</div>` : ''}
    ${plan.exercises.map(e => `<div class="next-ex"><b>${esc(e.name)}</b> <span class="muted">· ${esc(planSetsSummary(e))}</span></div>`).join('')}
    <button class="btn" data-act="next-start">시작</button></div>`;
}
function tplOpen(id) {
  const t = S.templates.find(x => x.id === id); if (!t) return;
  const l = tplLast(t);
  openModal(`<div class="modal-h"><button class="xbtn" data-close>✕</button><h2>${esc(t.name)}</h2><button style="color:var(--blue);font-weight:600" data-act="tpl-edit" data-id="${t.id}">편집</button></div>
  <div class="muted bold small">마지막 수행: ${l ? ago(l) : '없음'}</div>
  ${t.exercises.map(e => `<div class="ex-item" style="border:0"><div class="ex-thumb">${esc(e.name[0])}</div><div><div class="n">${e.sets.length} × ${esc(e.name)}</div><div class="b">${esc(exInfo(e.name).body)}</div></div></div>`).join('')}
  <div style="height:10px"></div><button class="btn" data-act="tpl-start" data-id="${t.id}">워크아웃 시작</button>`);
}
function tplEditor(id, seed) {
  const t = id ? JSON.parse(JSON.stringify(S.templates.find(x => x.id === id))) : (seed || { id: uid(), name: '', exercises: [] });
  const el = openModal(`<div class="tpl-editor"><div class="modal-h"><button class="xbtn" data-close>✕</button><h2>${id ? '템플릿 편집' : '새 템플릿'}</h2><button style="color:var(--blue);font-weight:700" class="tsave">저장</button></div>
   <div class="field"><label>이름</label><input class="tname" value="${esc(t.name)}" placeholder="예: Squat"></div>
   <div class="tpl-list"></div><div style="height:10px"></div><button class="btn light tadd">＋ 운동 추가</button>
   ${id ? '<div style="height:10px"></div><button class="btn red tdel">템플릿 삭제</button>' : ''}</div>`, { bottom: true });
  const draw = () => {
    el.querySelector('.tpl-list').innerHTML = t.exercises.map((e, i) => `<div class="list-row"><div style="min-width:0"><div class="bold">${esc(e.name)}</div><div class="muted small">${e.sets.map(s => s.w ? setLabel(s, e.name) : (s.r ? s.r + '렙' : '-')).join(', ')}</div></div>
      <div class="row"><button class="pill gray" data-i="${i}" data-op="minus">−</button><b>${e.sets.length}</b><button class="pill gray" data-i="${i}" data-op="plus">＋</button><button class="del" data-i="${i}" data-op="del">✕</button></div></div>`).join('') || '<div class="empty small">운동을 추가하세요</div>';
  };
  draw();
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-op]');
    if (b) { const ex = t.exercises[+b.dataset.i]; if (b.dataset.op === 'plus') ex.sets.push({ ...(ex.sets[ex.sets.length - 1] || { w: 0, r: 0, type: 'n' }) }); else if (b.dataset.op === 'minus') { if (ex.sets.length > 1) ex.sets.pop(); } else t.exercises.splice(+b.dataset.i, 1); draw(); }
    if (e.target.closest('.tadd')) pickExercise(names => { for (const n of names) { const lp = lastPerformance(n); t.exercises.push({ name: n, rest: lp && lp.ex.rest, sets: lp ? lp.ex.sets.map(s => ({ w: s.w, r: s.r, type: s.type })) : [{ w: 0, r: 0, type: 'n' }, { w: 0, r: 0, type: 'n' }, { w: 0, r: 0, type: 'n' }] }); } draw(); });
    if (e.target.closest('.tsave')) {
      t.name = $('.tname', el).value.trim() || (t.exercises[0] ? t.exercises[0].name : '템플릿');
      const i = S.templates.findIndex(x => x.id === t.id); if (i >= 0) S.templates[i] = t; else S.templates.push(t);
      save('templates'); closeAllModals(); render(); toast('템플릿 저장됨');
    }
    if (e.target.closest('.tdel') && confirm('이 템플릿을 삭제할까요?')) { S.templates = S.templates.filter(x => x.id !== t.id); save('templates'); closeAllModals(); render(); }
  });
}
function tplExercises(w) { return w.exercises.map(e => ({ name: e.name, rest: e.rest, sets: e.sets.map(s => ({ w: s.w, r: s.r, type: s.type })) })); }
function templatesFromHistory() {
  const seen = new Set(S.templates.map(t => t.name)); let n = 0;
  for (const w of D.byStart) {
    if (seen.has(w.name)) continue; seen.add(w.name);
    S.templates.push({ id: uid(), name: w.name, exercises: tplExercises(w) }); n++;
  }
  save('templates'); return n;
}

function startWorkout(from, prefill) {
  if (S.active) { if (!confirm('진행 중인 워크아웃이 있어요. 취소하고 새로 시작할까요?')) { openActive(); return; } }
  const exs = from ? from.exercises.map(e => ({ name: e.name, rest: e.rest, sets: e.sets.map(s => ({ w: prefill ? s.w : '', r: prefill ? s.r : '', pw: s.w || 0, pr: s.r || 0, type: s.type || 'n', done: false, ...(s.rest > 0 ? { rest: s.rest } : {}) })) })) : [];
  const h = new Date().getHours();
  const defName = h < 5 ? '심야 워크아웃' : h < 9 ? '이른 아침 워크아웃' : h < 12 ? '오전 워크아웃' : h < 18 ? '오후 워크아웃' : '저녁 워크아웃';
  S.active = { id: 'w' + uid(), name: from ? from.name : defName, startTs: Date.now(), exercises: exs, note: '', tplId: from && from.id && S.templates.some(t => t.id === from.id) ? from.id : null, restTimer: null };
  save('active', true); closeAllModals(); openActive();
}
function openActive() {
  if (!S.active) return;
  closeAllModals();
  if ($('#activeSheet')) return;
  const el = document.createElement('div'); el.className = 'full'; el.id = 'activeSheet';
  const A = S.active;
  el.innerHTML = `<div class="fhead"><div class="sheet-handle" aria-hidden="true"><i></i></div><div class="fhead-row"><div class="bold" id="awClock" style="font-variant-numeric:tabular-nums">${fmtClock((Date.now() - A.startTs) / 1000)}</div><div class="aw-prog"><div class="aw-bar"><i></i></div><span class="aw-prog-t"></span></div><button class="pill" style="background:var(--green);color:#fff" data-a="finish">완료</button></div></div>
  <div class="fbody">
    <div class="aw-title-row"><input class="aw-name" value="${esc(A.name)}" style="font-size:24px;font-weight:800;border:0;outline:none;padding:6px 0"></div>
    <textarea class="aw-note" placeholder="워크아웃 노트" rows="1" style="width:100%;border:0;outline:none;resize:none;color:var(--sub);font-size:15px">${esc(A.note || '')}</textarea>
    <div class="aw-list"></div>
    <div class="rest-quick"><span class="rq-label">휴식</span>${[[60,'1분'],[90,'1:30'],[120,'2분'],[150,'2:30'],[180,'3분']].map(([t,l]) => `<button type="button" data-a="rest-now" data-rn="${t}">${l}</button>`).join('')}</div>
    <div style="height:18px"></div><button class="btn light" data-a="addex">운동 추가</button>
    <div style="height:10px"></div><button class="btn red" data-a="cancel">워크아웃 취소</button>
    <div style="height:20px"></div>
  </div>
  <div class="timer-bar" id="timerBar" hidden><button class="pill gray" data-a="rt-minus">−15</button><div class="prog" data-a="rt-set" title="탭해서 시간 설정"><i></i><b><span class="rt-left"></span> <span style="font-weight:600;font-size:11px;opacity:.7">✎</span></b></div><button class="pill gray" data-a="rt-plus">+15</button><button class="pill" data-a="rt-skip">건너뛰기</button></div>`;
  $('#sheets').appendChild(el);
  bindTapGuard(el);
  bindPadFields(el);
  el.addEventListener('click', activeClick);
  el.addEventListener('input', activeInput);
  el.addEventListener('focusout', e => { if (e.target.matches('.aw-name, .aw-note')) setTimeout(() => window.scrollTo(0, 0), 50); });
  bindSheetDrag(el);
  bindSetSwipe(el);
  drawActive();
  updateBanner();
  holdWakeLock();
}
function nextOpenSet() { return S.active.exercises.flatMap((e, ei) => e.sets.map((s, si) => ({ s, ei, si }))).find(x => !x.s.done); }
function resumeActive() {
  openActive();
  const next = nextOpenSet();
  const row = next && $(`#activeSheet .swipe-row[data-ei="${next.ei}"][data-si="${next.si}"]`);
  if (!row) return;
  const body = row.closest('.fbody'), r = row.getBoundingClientRect(), b = body.getBoundingClientRect();
  body.scrollTop += r.top - b.top - (b.height - r.height) / 2;
}
function clearTransitionWhenSettled(el, fallbackMs) {
  const token = (el._settleToken || 0) + 1, transition = el.style.transition;
  el._settleToken = token;
  const done = () => {
    el.removeEventListener('transitionend', onEnd); clearTimeout(timer);
    if (el._settleToken === token && el.style.transition === transition) el.style.transition = '';
  };
  const onEnd = e => { if (e.target === el) done(); };
  const timer = setTimeout(done, fallbackMs);
  el.addEventListener('transitionend', onEnd);
}
const SHEET_EASE = 'transform .28s cubic-bezier(.2,.85,.25,1), opacity .28s cubic-bezier(.2,.85,.25,1)';
function clearSheetMotion(el) {
  el._settleToken = (el._settleToken || 0) + 1;
  el.style.transition = ''; el.style.transform = ''; el.style.opacity = '';
}
function settleSheetAtRest(el) {
  el.style.transition = SHEET_EASE;
  el.style.transform = ''; el.style.opacity = '';
  const token = el._settleToken = (el._settleToken || 0) + 1;
  const done = () => {
    el.removeEventListener('transitionend', onEnd); clearTimeout(timer);
    if (el._settleToken === token) clearSheetMotion(el);
  };
  const onEnd = e => { if (e.target === el && e.propertyName === 'transform') done(); };
  const timer = setTimeout(done, 340);
  el.addEventListener('transitionend', onEnd);
}
function bindSheetDrag(el) {
  let drag = null;
  const pt = e => e.touches ? e.touches[0] : e;
  const canStart = (target) => {
    if (numPad) return false;
    if (!target || target.closest('input, textarea, select, button, a, .rest-quick, label, .swipe-row, #numpad, #rpePop')) return false;
    if (target.closest('.fhead, .sheet-handle')) return 'head';
    const body = el.querySelector('.fbody');
    if (body && body.contains(target) && body.scrollTop <= 1) return 'body';
    return false;
  };
  const start = e => {
    if (drag || (e.touches && e.touches.length > 1)) return;
    const t = pt(e);
    if (t.clientX < 20) return; // ignore iOS left-edge back gesture
    const kind = canStart(e.target); if (!kind) return;
    drag = { y0: t.clientY, x0: t.clientX, dy: 0, t0: Date.now(), mode: kind === 'head' ? 'armed' : 'pending' };
    if (e.pointerId != null && el.setPointerCapture) try { el.setPointerCapture(e.pointerId); } catch (err) {}
  };
  const move = e => {
    if (!drag) return;
    if (e.touches && e.touches.length > 1) { cancel(); return; }
    const t = pt(e), dy = t.clientY - drag.y0, dx = t.clientX - drag.x0;
    if (drag.mode === 'pending' || drag.mode === 'armed') {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) + 2) { cancel(); return; } // horizontal: leave chips alone
      if (dy < -10) { cancel(); return; } // upward: normal scroll / ignore
      if (dy > 8) {
        drag.mode = 'drag';
        const body = el.querySelector('.fbody'); if (body) body.style.overflow = 'hidden';
        el.classList.add('dragging');
        el._settleToken = (el._settleToken || 0) + 1;
        el.style.transition = 'none';
      } else return;
    }
    if (drag.mode !== 'drag') return;
    if (e.cancelable) e.preventDefault();
    drag.dy = Math.max(0, dy);
    el.style.transform = `translateY(${drag.dy}px)`;
    el.style.opacity = String(Math.max(0.35, 1 - drag.dy / (window.innerHeight * 0.9)));
  };
  const finish = () => {
    if (!drag) return;
    const dy = drag.dy, dt = Math.max(1, Date.now() - drag.t0), vel = dy / dt;
    const H = window.innerHeight;
    const dismiss = dy > H * 0.25 || (dy > 80 && vel > 0.55);
    const body = el.querySelector('.fbody'); if (body) body.style.overflow = '';
    el.classList.remove('dragging');
    if (dismiss) {
      el.style.transition = SHEET_EASE;
      el.style.transform = `translateY(${H}px)`; el.style.opacity = '0';
      const gone = () => { el.removeEventListener('transitionend', gone); closeActive(); render(); };
      el.addEventListener('transitionend', gone); setTimeout(gone, 320);
    } else settleSheetAtRest(el);
    drag = null;
  };
  const cancel = () => {
    if (!drag) return;
    const body = el.querySelector('.fbody'); if (body) body.style.overflow = '';
    el.classList.remove('dragging');
    if (drag.mode === 'drag') clearSheetMotion(el);
    drag = null;
  };
  el.addEventListener('touchstart', start, { passive: true });
  el.addEventListener('touchmove', move, { passive: false });
  el.addEventListener('touchend', finish, { passive: true });
  el.addEventListener('touchcancel', cancel, { passive: true });
  el.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') return; start(e); });
  el.addEventListener('pointermove', e => { if (e.pointerType === 'touch') return; move(e); });
  el.addEventListener('pointerup', e => { if (e.pointerType === 'touch') return; finish(); });
  el.addEventListener('pointercancel', e => { if (e.pointerType === 'touch') return; cancel(); });
  onTouchInterrupted(el, cancel);
}
function bindSetSwipe(root) {
  if (root._setSwipeBound) return; root._setSwipeBound = true;
  let drag = null, openEl = null;
  const DELETE_REVEAL_PX = 84, COPY_MAX_PX = 110, COPY_TRIGGER_PX = 60;
  const front = el => el && el.querySelector('.swipe-front');
  const closeOpen = () => {
    if (!openEl) return;
    const f = front(openEl); if (f) { f.style.transition = 'transform .22s cubic-bezier(.2,.85,.25,1)'; f.style.transform = ''; clearTransitionWhenSettled(f, 260); }
    openEl.classList.remove('open'); openEl = null;
  };
  const pt = e => (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || e;
  const lockSwipe = () => {
    if (!drag || drag.mode === 'swipe') return;
    drag.mode = 'swipe';
    const f = front(drag.row); if (f) f.style.transition = 'none';
    drag.row.classList.add('swiping');
    // iOS: blur focused input so it stops cancelling the gesture
    try { if (document.activeElement && drag.row.contains(document.activeElement)) document.activeElement.blur(); } catch (err) {}
  };
  const onStart = e => {
    if (numPad) return;
    if (e.touches && e.touches.length > 1) return;
    const t = pt(e);
    if (t && t.clientX < 20) return; // ignore iOS left-edge back swipe
    const row = e.target.closest && e.target.closest('.swipe-row');
    if (!row || e.target.closest('.swipe-del')) {
      if (!e.target.closest('.swipe-row.open') && !e.target.closest('.swipe-del')) closeOpen();
      return;
    }
    if (openEl && openEl !== row) closeOpen();
    drag = {
      row, ei: +row.dataset.ei, si: +row.dataset.si, x0: t.clientX, y0: t.clientY, dx: 0, rawDx: 0, mode: 'pending', t0: Date.now(),
      base: openEl === row ? -DELETE_REVEAL_PX : 0, canCopy: openEl !== row && !row.dataset.ws
    };
  };
  const onMove = e => {
    if (!drag) return;
    if (e.touches && e.touches.length > 1) { settle(true); return; }
    const t = pt(e); if (!t) return;
    const dx = t.clientX - drag.x0, dy = t.clientY - drag.y0;
    if (drag.mode === 'pending') {
      // vertical wins → let the list/sheet scroll
      if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) { drag = null; return; }
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) lockSwipe();
      else return;
    }
    if (drag.mode !== 'swipe') return;
    if (e.cancelable) e.preventDefault();
    drag.rawDx = drag.canCopy ? dx : Math.min(0, drag.base + dx);
    drag.dx = Math.min(COPY_MAX_PX, Math.max(-DELETE_REVEAL_PX * 1.35, drag.rawDx));
    drag.row.classList.toggle('copying', drag.dx > 0);
    const f = front(drag.row); if (f) f.style.transform = `translateX(${drag.dx}px)`;
  };
  const settle = (cancelled) => {
    if (!drag) return;
    const { row, ei, si, dx, rawDx, t0, mode } = drag; drag = null;
    row.classList.remove('swiping', 'copying');
    const f = front(row); if (!f) return;
    if (mode !== 'swipe') return;
    if (!cancelled && dx >= COPY_TRIGGER_PX) {
      f.style.transition = ''; f.style.transform = '';
      copySet(ei, si);
      return;
    }
    const dt = Math.max(1, Date.now() - t0), vel = Math.abs(rawDx) / dt;
    f.style.transition = 'transform .22s cubic-bezier(.2,.85,.25,1)';
    const rowW = row.getBoundingClientRect().width;
    if (!cancelled && (rawDx < -rowW * 0.5 || (rawDx < -DELETE_REVEAL_PX * 1.15 && vel > 0.55))) {
      f.style.transform = `translateX(${-rowW}px)`;
      setTimeout(() => {
        if (!row.isConnected) return;
        if (row.dataset.ws) row.querySelector('.swipe-del')?.click();
        else deleteSet(ei, si);
      }, 180);
      openEl = null;
    } else if (!cancelled && dx < -DELETE_REVEAL_PX * 0.35) {
      f.style.transform = `translateX(${-DELETE_REVEAL_PX}px)`;
      row.classList.add('open'); openEl = row;
    } else if (row.classList.contains('open')) {
      f.style.transform = `translateX(${-DELETE_REVEAL_PX}px)`;
    } else {
      f.style.transform = '';
      clearTransitionWhenSettled(f, 260);
      if (openEl === row) openEl = null;
    }
  };
  const onEnd = () => settle(false);
  const onCancel = () => settle(true);
  // capture + non-passive move so iOS Safari can't swallow the horizontal gesture
  root.addEventListener('touchstart', onStart, { passive: true, capture: true });
  root.addEventListener('touchmove', onMove, { passive: false, capture: true });
  root.addEventListener('touchend', onEnd, { passive: true, capture: true });
  root.addEventListener('touchcancel', onCancel, { passive: true, capture: true });
  root.addEventListener('pointercancel', onCancel, { passive: true, capture: true });
  onTouchInterrupted(root, onCancel);
  root.addEventListener('click', e => {
    if (e.target.closest('.swipe-del')) return;
    if (openEl && !e.target.closest('.swipe-row.open')) closeOpen();
  }, true);
}
function deleteSet(ei, si) {
  const A = S.active; if (!A || !A.exercises[ei]) return;
  const ex = A.exercises[ei]; if (!ex.sets[si]) return;
  const snap = { ei, si, set: { ...ex.sets[si] }, name: ex.name };
  const rt = A.restTimer, stoppedRest = stopRestForSet(ei, si) ? rt : null;
  if (!stoppedRest && rt && rt.ei === ei && rt.si > si) rt.si--;
  ex.sets.splice(si, 1);
  save('active'); drawExercise(ei);
  toastAction('세트 삭제됨', '실행 취소', () => {
    const ex2 = S.active && S.active.exercises[snap.ei];
    if (!ex2 || ex2.name !== snap.name) return toast('실행 취소할 수 없어요');
    const at = Math.min(snap.si, ex2.sets.length), rt2 = S.active.restTimer;
    ex2.sets.splice(at, 0, snap.set);
    if (rt2 && rt2.ei === snap.ei && rt2.si >= at) rt2.si++;
    if (!rt2 && stoppedRest && stoppedRest.end > Date.now()) S.active.restTimer = { ...stoppedRest, ei: snap.ei, si: at };
    if (numPad && numPad.ei === snap.ei && numPad.si >= at) numPad.si++;
    save('active'); drawExercise(snap.ei); toast('삭제 취소됨');
  }, 4000);
}
function copySet(ei, si) {
  const A = S.active, ex = A.exercises[ei], src = ex.sets[si];
  const copy = { w: src.w, r: src.r, type: src.type, done: false };
  for (const k of ['rest', 'pw', 'pr', 'rpe']) if (src[k] != null) copy[k] = src[k];
  ex.sets.splice(si + 1, 0, copy);
  const rt = A.restTimer;
  if (rt && rt.ei === ei && rt.si > si) rt.si++;
  if (numPad && numPad.ei === ei && numPad.si > si) numPad.si++;
  save('active'); drawExercise(ei); toast('세트 복사됨');
}
function normalIndex(sets, si) { let n = 0; for (let i = 0; i <= si; i++) if (sets[i].type !== 'W') n++; return n; }
function drawActive() {
  const list = $('#activeSheet .aw-list'); if (!list) return; const A = S.active;
  list.innerHTML = `${A.exercises.length ? '' : '<div class="empty small">아래 “운동 추가”를 눌러 시작하세요</div>'}
    ${A.exercises.map(exerciseHtml).join('')}`;
  afterActiveDraw();
}
function drawExercise(ei) {
  const list = $('#activeSheet .aw-list'); if (!list) return;
  list.children[ei].outerHTML = exerciseHtml(S.active.exercises[ei], ei);
  afterActiveDraw();
}
function afterActiveDraw() {
  const next = nextOpenSet();
  for (const r of $$('#activeSheet .swipe-row.next')) r.classList.remove('next');
  if (next) $(`#activeSheet .swipe-row[data-ei="${next.ei}"][data-si="${next.si}"]`).classList.add('next');
  drawTimer();
  if (numPad) highlightPadField();
  updateActiveProgress();
}
function updateActiveProgress() {
  const head = $('#activeSheet .aw-prog'); if (!head) return;
  const sets = S.active.exercises.flatMap(e => e.sets), done = sets.filter(s => s.done);
  const vol = done.reduce((a, s) => a + (+s.w || 0) * (+s.r || 0), 0);
  head.querySelector('.aw-bar i').style.width = (sets.length ? done.length / sets.length * 100 : 0) + '%';
  setText(head.querySelector('.aw-prog-t'), `${done.length}/${sets.length} 세트 · ${fmtVol(vol)}`);
}
function livePrKind(ex, si) {
  const s = ex.sets[si], b = D.best[ex.name];
  if (!s.done || s.type === 'W' || !(s.w > 0) || !(s.r > 0) || !b || !b.seen) return '';
  const isRecord = (valueOf, hist) => {
    const v = valueOf(s);
    if (!(v > hist + 1e-9)) return false;
    return ex.sets.every((o, i) => i === si || !o.done || o.type === 'W' || (i < si ? v > valueOf(o) + 1e-9 : v >= valueOf(o) - 1e-9));
  };
  if (isRecord(o => e1rm(+o.w, +o.r), b.rm)) return 'rm';
  if (isRecord(o => +o.w || 0, b.w)) return 'w';
  return '';
}
const PR_BADGE = '<span class="pr-badge">PR</span>';
function syncPrBadges(ei) {
  const ex = S.active.exercises[ei];
  for (const row of $$(`#activeSheet .swipe-row[data-ei="${ei}"]`)) {
    const btn = row.querySelector('.check'), badge = btn.querySelector('.pr-badge'), on = !!livePrKind(ex, +row.dataset.si);
    if (on && !badge) btn.insertAdjacentHTML('beforeend', PR_BADGE);
    else if (!on && badge) badge.remove();
  }
}
function exerciseHtml(e, ei) {
  const lp = lastPerformance(e.name); const u = unitOf(e.name);
  return `<div class="aw-ex"><div class="between"><button class="name" data-a="exinfo" data-ei="${ei}" style="text-align:left">${esc(e.name)}</button><button class="dots" data-a="exmenu" data-ei="${ei}">•••</button></div>
      <div class="sets-head"><span>세트</span><span>이전</span><span>${u}</span><span>렙</span><span>✓</span></div>
      ${e.sets.map((s, si) => {
    const p = lp && lp.ex.sets[si];
    const ph = p ? p : (s.pw || s.pr ? { w: s.pw, r: s.pr } : null);
    return `<div class="swipe-row" data-ei="${ei}" data-si="${si}"><div class="swipe-copy" aria-hidden="true">복사</div><div class="swipe-actions"><button type="button" class="swipe-del" data-a="delset">삭제</button></div>
        <div class="swipe-front ${s.done ? 'done' : ''}"><div class="swipe-cols">
          <button class="stype ${s.type}" data-a="stype">${s.type === 'n' ? normalIndex(e.sets, si) : s.type}</button>
          <div class="prev">${p ? `<button type="button" class="prev-btn" data-a="useprev">${esc(p.w ? nfmt(toU(p.w, e.name)) + ' × ' + nfmt(p.r) : nfmt(p.r) + '렙')}</button>` : '—'}</div>
          <input readonly inputmode="none" autocomplete="off" data-f="w" data-pad="w" value="${s.w === '' ? '' : nfmt(toU(s.w, e.name))}" placeholder="${ph && ph.w ? nfmt(toU(ph.w, e.name)) : ''}">
          <input readonly inputmode="none" autocomplete="off" data-f="r" data-pad="r" value="${s.r === '' ? '' : nfmt(s.r)}" placeholder="${ph && ph.r ? nfmt(ph.r) : ''}">
          <button class="check" data-a="check" ${s.rpe ? `title="RPE ${s.rpe}"` : ''}>${ICON.check}${s.rpe ? `<span class="rpe-dot">${s.rpe}</span>` : ''}${livePrKind(e, si) ? PR_BADGE : ''}</button>
        </div></div></div>
        <div class="rest-row ${s.done ? 'past' : ''}" data-rei="${ei}" data-rsi="${si}"><div class="rest-line"><i></i><button type="button" class="rest-time" data-a="restedit">${fmtClock(restSec(e, s))}</button></div></div>`;
  }).join('')}
      <button class="btn gray" style="padding:8px;font-size:15px;margin-top:4px" data-a="addset" data-ei="${ei}">＋ 세트 추가</button></div>`;
}
function bindTapGuard(root) {
  const STATE_CHANGING = new Set(['check', 'addset', 'stype', 'delset']);
  const rowKey = el => {
    const r = el && el.closest && el.closest('.swipe-row, .rest-row');
    return !r ? '' : r.classList.contains('rest-row') ? `r${r.dataset.rei}:${r.dataset.rsi}` : `s${r.dataset.ei}:${r.dataset.si}`;
  };
  let down = null, last = null;
  root.addEventListener('pointerdown', e => { down = { key: rowKey(e.target), t: e.timeStamp }; }, true);
  root.addEventListener('pointercancel', () => { down = null; }, true);
  root.addEventListener('click', e => {
    const pressed = down; down = null;
    const c = e.target.closest && e.target.closest('[data-a], input[data-pad]'); if (!c) return;
    const key = rowKey(c), a = c.dataset.a || 'pad';
    const landedOnOtherRow = pressed && e.timeStamp - pressed.t < 1000 && pressed.key !== key;
    const repeated = last && last.a === a && last.key === key && e.timeStamp - last.t < 300;
    if (landedOnOtherRow || repeated) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (STATE_CHANGING.has(a)) last = { a, key, t: e.timeStamp };
  }, true);
}
function activeInput(e) {
  const A = S.active;
  if (e.target.classList.contains('aw-name')) { A.name = e.target.value; save('active'); }
  if (e.target.classList.contains('aw-note')) { A.note = e.target.value; save('active'); }
}
function activeClick(e) {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const A = S.active; const a = b.dataset.a;
  const tr = b.closest('[data-ei][data-si]');
  const rr = b.closest('[data-rei][data-rsi]');
  const ex = tr ? A.exercises[+tr.dataset.ei] : rr ? A.exercises[+rr.dataset.rei] : (b.dataset.ei != null ? A.exercises[+b.dataset.ei] : null);
  const si = tr ? +tr.dataset.si : rr ? +rr.dataset.rsi : -1;
  if (a === 'restedit') { openNumpad({ mode: 'time', ei: +rr.dataset.rei, si }); return; }
  if (a === 'check') {
    closeNumpad();
    const s = ex.sets[si];
    const ei = +tr.dataset.ei;
    if (!s.done) {
      const lp = lastPerformance(ex.name); const p = lp && lp.ex.sets[si];
      if (s.w === '') s.w = s.pw || s.pr ? (s.pw || 0) : (p ? p.w : 0);
      if (s.r === '') s.r = s.pw || s.pr ? (s.pr || 0) : (p ? p.r : 0);
      s.done = true;
      s.rest = restSec(ex, s);
      const allDone = A.exercises.every(x => x.sets.every(z => z.done));
      if (!allDone) startRest(s.rest, ei, si); else A.restTimer = null;
      const pr = livePrKind(ex, si);
      if (pr) toast(`🏆 PR! ${pr === 'rm' ? '1RM ' + fmtRm(e1rm(+s.w, +s.r), ex.name) : fmtW(+s.w, ex.name)}`);
    } else {
      s.done = false;
      stopRestForSet(ei, si);
    }
    save('active');
    tr.querySelector('.swipe-front').classList.toggle('done', s.done);
    tr.querySelector('input[data-f="w"]').value = s.w === '' ? '' : nfmt(toU(s.w, ex.name));
    tr.querySelector('input[data-f="r"]').value = s.r === '' ? '' : nfmt(s.r);
    $(`#activeSheet .rest-row[data-rei="${ei}"][data-rsi="${si}"]`).classList.toggle('past', s.done);
    syncPrBadges(ei);
    afterActiveDraw(); return;
  }
  if (a === 'stype') { const order = ['n', 'W', 'D', 'F']; const s = ex.sets[si]; s.type = order[(order.indexOf(s.type) + 1) % 4]; save('active'); drawExercise(+tr.dataset.ei); return; }
  if (a === 'delset') { deleteSet(+tr.dataset.ei, si); return; }
  if (a === 'addset') { const last = ex.sets[ex.sets.length - 1]; ex.sets.push({ w: '', r: '', type: 'n', done: false, pw: last ? (last.w === '' ? last.pw : last.w) : 0, pr: last ? (last.r === '' ? last.pr : last.r) : 0 }); save('active'); drawExercise(+b.dataset.ei); return; }
  if (a === 'addex') { pickExercise(names => { for (const n of names) { const lp = lastPerformance(n); const sets = lp ? lp.ex.sets.map(s => ({ w: '', r: '', type: s.type, done: false })) : [{ w: '', r: '', type: 'n', done: false }]; A.exercises.push({ name: n, sets, rest: lastRestOf(n) || undefined }); } save('active'); drawActive(); }); return; }
  if (a === 'exinfo') { exDetail(ex.name, true); return; }
  if (a === 'rt-set') { closeNumpad(); if (!A.restTimer) return; const left = Math.max(30, Math.round((A.restTimer.end - Date.now()) / 15000) * 15); pickRest('남은 휴식 시간 설정', left, t => { const rt = S.active && S.active.restTimer; if (rt) { rt.end = Date.now() + t * 1000; rt.total = t; save('active'); drawTimer(); } }); return; }
  if (a === 'exmenu') {
    const ei = +b.dataset.ei;
    const m = openModal(`<div class="modal-h"><span></span><h2>${esc(ex.name)}</h2><button class="xbtn" data-close>✕</button></div>
     <button class="menu-item" data-m="up">위로 이동</button><button class="menu-item" data-m="down">아래로 이동</button>
     <button class="menu-item" data-m="replace">종목 교체</button><button class="menu-item danger" data-m="remove">운동 삭제</button>`, { bottom: true, nested: true });
    m.addEventListener('click', ev => {
      const k = ev.target.closest('[data-m]'); if (!k) return; const op = k.dataset.m;
      const rt = A.restTimer, restEx = rt && A.exercises[rt.ei];
      if (op === 'up' && ei > 0) [A.exercises[ei - 1], A.exercises[ei]] = [A.exercises[ei], A.exercises[ei - 1]];
      if (op === 'down' && ei < A.exercises.length - 1) [A.exercises[ei + 1], A.exercises[ei]] = [A.exercises[ei], A.exercises[ei + 1]];
      if (op === 'remove') A.exercises.splice(ei, 1);
      if (op === 'replace') { closeTopModal(); pickExercise(([name]) => swapExercise(ex, name), true); return; }
      if (restEx) { const i = A.exercises.indexOf(restEx); if (i >= 0) rt.ei = i; else { delete rt.ei; delete rt.si; } }
      save('active'); closeTopModal(); drawActive();
    });
    return;
  }
  if (a === 'cancel') { if (confirm('워크아웃을 취소할까요? 기록이 저장되지 않아요.')) { S.active = null; save('active', true); closeActive(); render(); } return; }
  if (a === 'finish') { finishWorkout(); return; }
  if (a === 'useprev') {
    const s = ex.sets[si]; const lp = lastPerformance(ex.name); const p = lp && lp.ex.sets[si];
    if (!p) return;
    s.w = p.w || 0; s.r = p.r || 0; // confirm gray placeholders as real values; do not auto-check
    save('active');
    const row = b.closest('.swipe-front, [data-ei][data-si]');
    const iw = row && row.querySelector('[data-f=w]'), ir = row && row.querySelector('[data-f=r]');
    if (iw) iw.value = nfmt(toU(s.w, ex.name));
    if (ir) ir.value = nfmt(s.r);
    syncPrBadges(+tr.dataset.ei); updateActiveProgress();
    b.classList.add('flash'); setTimeout(() => b.classList.remove('flash'), 220);
    return;
  }
  if (a === 'rest-now') { const t = +b.dataset.rn; startRest(t); drawTimer(); updateBanner(); toast(`휴식 ${fmtClock(t)}`); return; }
  const rt = A.restTimer;
  if (a === 'rt-minus') { if (rt) { rt.end -= 15000; rt.total = Math.max(1, rt.total - 15); save('active'); } drawTimer(); return; }
  if (a === 'rt-plus') { if (rt) { rt.end += 15000; rt.total += 15; save('active'); } drawTimer(); return; }
  if (a === 'rt-skip') { A.restTimer = null; save('active'); drawTimer(); updateBanner(); return; }
}
function swapExercise(ex, name) {
  if (ex.name === name) return;
  ex.name = name;
  const lp = lastPerformance(name);
  ex.sets.forEach((s, i) => {
    const p = lp && lp.ex.sets[i];
    if (p) { s.pw = p.w || 0; s.pr = p.r || 0; } else { delete s.pw; delete s.pr; }
  });
  save('active'); drawActive();
}
function lastRestOf(name) { const h = D.exHist[name] || []; for (let i = h.length - 1; i >= 0; i--) if (h[i].ex.rest > 0) return h[i].ex.rest; return 0; }
function restSec(ex, s) { return s.rest || ex.rest || lastRestOf(ex.name) || (S.settings.exRest || {})[ex.name] || S.settings.rest; }
function pickRest(title, cur, cb) {
  const opts = []; for (let t = 30; t <= 300; t += 15) opts.push(t);
  const m = openModal(`<div class="modal-h"><button class="xbtn" data-close>✕</button><h2 style="font-size:16px">${esc(title)}</h2><span style="width:34px"></span></div>
    <div class="rest-grid">${opts.map(t => `<button class="${t === cur ? 'on' : ''}" data-rt="${t}">${fmtClock(t)}</button>`).join('')}</div>`, { bottom: true, nested: true });
  m.addEventListener('click', e => { const b = e.target.closest('[data-rt]'); if (!b) return; closeTopModal(); cb(+b.dataset.rt); });
}
// keypad digits -> seconds: last two digits = seconds ("200"=2:00, "130"=1:30, "45"=0:45, "1000"=10:00, "90"=1:30)
function digitsToSec(d) { d = String(d || '').replace(/\D/g, '').slice(-4); if (!d) return 0; const n = +d; return Math.floor(n / 100) * 60 + (n % 100); }
function applyRest(ei, si, t, all) {
  const A = S.active, ex = A.exercises[ei], rt = A.restTimer;
  if (rt && rt.ei === ei && rt.si === si) { rt.end = Date.now() + t * 1000; rt.total = t; }
  if (ex.sets[si].done && !all) { ex.sets[si].rest = t; save('active'); toast(`휴식 ${fmtClock(t)} · 이 세트 기록만 수정`); return; }
  ex.sets.forEach((z, i) => { if (!z.done && (all || i >= si)) z.rest = t; });
  ex.rest = t; S.settings.exRest = { ...(S.settings.exRest || {}), [ex.name]: t }; save('settings'); save('active');
  if (!all) toastAction(`휴식 ${fmtClock(t)} · 이 세트와 이후 세트, 다음 워크아웃에 적용`, '모든 세트', () => { applyRest(ei, si, t, true); drawActive(); toast('모든 세트에 적용됨'); });
}
function toastAction(msg, label, fn, ms = 4500) {
  const t = $('#toast'); t.innerHTML = ''; t.append(document.createTextNode(msg + ' '));
  const b = document.createElement('button'); b.textContent = label; b.style.cssText = 'color:#7CC4FF;font-weight:700;margin-left:6px;pointer-events:auto';
  b.addEventListener('click', ev => { ev.stopPropagation(); t.hidden = true; fn(); }); t.append(b);
  t.hidden = false; clearTimeout(t._t); t._t = setTimeout(() => t.hidden = true, ms);
}

let numPad = null;
function ensureNumpad() {
  if ($('#numpad')) return;
  const padEl = document.createElement('div'); padEl.id = 'numpad'; padEl.setAttribute('aria-hidden', 'true');
  padEl.innerHTML = `<div class="np-handle"><i></i></div>
    <div class="np-grid">
      <button type="button" class="np-k" data-k="1">1</button><button type="button" class="np-k" data-k="2">2</button><button type="button" class="np-k" data-k="3">3</button>
      <button type="button" class="np-k np-hide" data-k="hide" aria-label="닫기">⌄</button>
      <button type="button" class="np-k" data-k="4">4</button><button type="button" class="np-k" data-k="5">5</button><button type="button" class="np-k" data-k="6">6</button>
      <button type="button" class="np-k np-rpe" data-k="rpe">RPE</button>
      <button type="button" class="np-k" data-k="7">7</button><button type="button" class="np-k" data-k="8">8</button><button type="button" class="np-k" data-k="9">9</button>
      <div class="np-step"><button type="button" data-k="dec">−</button><button type="button" data-k="inc">＋</button></div>
      <button type="button" class="np-k" data-k="dot">.</button><button type="button" class="np-k" data-k="0">0</button><button type="button" class="np-k np-back" data-k="bs">⌫</button>
      <button type="button" class="np-k np-next" data-k="next">다음</button>
    </div>`;
  const rpe = document.createElement('div'); rpe.id = 'rpePop';
  rpe.innerHTML = `<div class="rh"><span>RPE</span><button type="button" data-rpe="x" style="border:0;background:transparent;color:#aaa;font-size:18px">✕</button></div>
    <div class="rg">${[6,6.5,7,7.5,8,8.5,9,9.5,10].map(v => `<button type="button" data-rpe="${v}">${v}</button>`).join('')}</div>
    <button type="button" class="rc" data-rpe="clear">지우기</button>`;
  document.body.append(padEl, rpe);
  const stop = e => { e.stopPropagation(); };
  padEl.addEventListener('touchstart', stop, { passive: true });
  padEl.addEventListener('touchmove', e => { e.preventDefault(); e.stopPropagation(); }, { passive: false });
  rpe.addEventListener('touchstart', stop, { passive: true });
  let dy0 = null;
  padEl.addEventListener('touchstart', e => {
    if (e.target.closest('.np-k, .np-step, button')) { dy0 = null; return; }
    dy0 = e.touches[0].clientY;
  }, { passive: true });
  padEl.addEventListener('touchmove', e => {
    if (dy0 == null) return;
    const dy = e.touches[0].clientY - dy0;
    if (dy > 10) padEl.style.transform = `translateY(${Math.min(dy, 220)}px)`;
  }, { passive: true });
  padEl.addEventListener('touchend', e => {
    if (dy0 == null) return;
    const dy = (e.changedTouches[0].clientY - dy0);
    padEl.style.transform = '';
    dy0 = null;
    if (dy > 70) closeNumpad();
  }, { passive: true });
  onTouchInterrupted(padEl, () => { dy0 = null; padEl.style.transform = ''; });
  padEl.addEventListener('click', onNumpadClick);
  rpe.addEventListener('click', onRpeClick);
  document.addEventListener('click', e => {
    if (!numPad || e.target.closest('#numpad, #rpePop, #toast, #activeSheet :is(input[data-pad], .rest-time, .check, .timer-bar)')) return;
    e.preventDefault(); e.stopPropagation();
    closeNumpad();
  }, true);
  let listTouch = null;
  document.addEventListener('touchstart', e => {
    listTouch = numPad && e.touches.length === 1 && e.target.closest('#activeSheet .fbody') ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', e => {
    if (!listTouch || !numPad) return;
    const dx = e.touches[0].clientX - listTouch.x, dy = e.touches[0].clientY - listTouch.y;
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { listTouch = null; closeNumpad(); }
  }, { passive: true, capture: true });
  document.addEventListener('wheel', e => { if (numPad && e.target.closest('#activeSheet .fbody')) closeNumpad(); }, { passive: true });
}
function bindPadFields(root) {
  root.addEventListener('focusin', e => {
    const inp = e.target.closest && e.target.closest('input[data-pad]');
    if (inp) { e.preventDefault(); try { inp.blur(); } catch (err) {} }
  }, true);
  root.addEventListener('pointerdown', e => {
    if (e.target.closest && e.target.closest('input[data-pad]')) e.preventDefault();
  }, true);
  root.addEventListener('click', e => {
    const inp = e.target.closest && e.target.closest('input[data-pad]'); if (!inp) return;
    e.preventDefault(); e.stopPropagation();
    try { inp.blur(); } catch (err) {}
    const row = inp.closest('[data-ei][data-si]');
    openNumpad({ mode: inp.dataset.pad, ei: +row.dataset.ei, si: +row.dataset.si });
  }, true);
}
function openNumpad(opts) {
  ensureNumpad();
  const { mode, ei, si } = opts;
  const A = S.active; if (!A || !A.exercises[ei] || !A.exercises[ei].sets[si]) return;
  commitPad();
  const s = A.exercises[ei].sets[si];
  let text = '';
  if (mode === 'w') text = s.w === '' ? '' : nfmt(toU(s.w, A.exercises[ei].name));
  else if (mode === 'r') text = s.r === '' ? '' : nfmt(s.r);
  numPad = { mode, ei, si, fresh: true, text };
  const np = $('#numpad'); np.classList.add('on'); np.setAttribute('aria-hidden', 'false');
  $('#rpePop').classList.remove('on');
  const sheet = $('#activeSheet'); if (sheet) { sheet.classList.add('pad-open'); sheet.style.setProperty('--padh', np.offsetHeight + 'px'); }
  const dot = np.querySelector('[data-k=dot]');
  if (mode === 'w') { dot.textContent = '.'; dot.classList.remove('np-empty'); }
  else { dot.textContent = ''; dot.classList.add('np-empty'); }
  np.querySelector('[data-k=rpe]').style.visibility = mode === 'time' ? 'hidden' : 'visible';
  highlightPadField();
  drawTimer();
  scrollPadIntoView();
  syncPadDisplay();
}
function closeNumpad() {
  if (!numPad) return;
  commitPad();
  numPad = null;
  const sheet = $('#activeSheet'); if (sheet) releasePadRoom(sheet);
  const np = $('#numpad'); np.classList.remove('on'); np.setAttribute('aria-hidden', 'true'); np.style.transform = '';
  drawTimer();
  $('#rpePop').classList.remove('on');
  $$('.pad-focus').forEach(el => el.classList.remove('pad-focus'));
}
function releasePadRoom(sheet) {
  const body = $('.fbody', sheet);
  const roomNeeded = () => Math.ceil(body.scrollTop + body.clientHeight - (body.scrollHeight - parseFloat(getComputedStyle(body).paddingBottom)));
  const need = roomNeeded();
  sheet.classList.remove('pad-open');
  const base = parseFloat(getComputedStyle(body).paddingBottom);
  if (need <= base) return;
  body.style.paddingBottom = need + 'px';
  body.onscroll = () => {
    const n = sheet.classList.contains('pad-open') ? 0 : roomNeeded();
    if (n > base) { body.style.paddingBottom = n + 'px'; return; }
    body.style.paddingBottom = ''; body.onscroll = null;
  };
}
function highlightPadField() {
  $$('.pad-focus').forEach(el => el.classList.remove('pad-focus'));
  if (!numPad) return;
  let el = null;
  if (numPad.mode === 'time') el = $(`#activeSheet .rest-row[data-rei="${numPad.ei}"][data-rsi="${numPad.si}"] .rest-time`);
  else el = $(`#activeSheet .swipe-row[data-ei="${numPad.ei}"][data-si="${numPad.si}"] input[data-pad="${numPad.mode}"]`);
  if (el) el.classList.add('pad-focus');
}
function scrollPadIntoView() {
  const body = $('#activeSheet .fbody'); if (!body || !numPad) return;
  const el = numPad.mode === 'time'
    ? $(`#activeSheet .rest-row[data-rei="${numPad.ei}"][data-rsi="${numPad.si}"]`)
    : $(`#activeSheet .swipe-row[data-ei="${numPad.ei}"][data-si="${numPad.si}"]`);
  if (!el) return;
  const br = body.getBoundingClientRect(), er = el.getBoundingClientRect();
  const tb = $('#timerBar');
  const keypadH = ($('#numpad')?.offsetHeight || 280) + (tb && !tb.hidden ? tb.offsetHeight : 0) + 24;
  const limit = window.innerHeight - keypadH;
  if (er.bottom > limit - 8) body.scrollTop += (er.bottom - limit + 16);
  else if (er.top < br.top + 8) body.scrollTop -= (br.top + 8 - er.top);
}
function syncPadDisplay() {
  if (!numPad) return;
  const A = S.active, ex = A.exercises[numPad.ei], s = ex.sets[numPad.si];
  if (numPad.mode === 'time') {
    const btn = $(`#activeSheet .rest-row[data-rei="${numPad.ei}"][data-rsi="${numPad.si}"] .rest-time`);
    if (btn) btn.textContent = numPad.text ? fmtClock(Math.min(3600, digitsToSec(numPad.text))) : fmtClock(restSec(ex, s));
    return;
  }
  const inp = $(`#activeSheet .swipe-row[data-ei="${numPad.ei}"][data-si="${numPad.si}"] input[data-pad="${numPad.mode}"]`);
  if (inp) inp.value = numPad.text;
}
function commitPad() {
  if (!numPad || !S.active) return;
  const A = S.active, ex = A.exercises[numPad.ei], s = ex.sets[numPad.si];
  if (!ex || !s) return;
  if (numPad.mode === 'w') {
    const raw = numPad.text.replace(',', '.');
    const val = raw === '' || raw === '.' ? '' : parseFloat(raw);
    s.w = val === '' || isNaN(val) ? '' : fromU(val, ex.name);
  } else if (numPad.mode === 'r') {
    const val = numPad.text === '' ? '' : parseFloat(numPad.text);
    s.r = val === '' || isNaN(val) ? '' : val;
  } else if (numPad.mode === 'time' && numPad.text) {
    const t = Math.min(3600, digitsToSec(numPad.text));
    if (t >= 5) applyRest(numPad.ei, numPad.si, t, false);
  }
  if (numPad.mode !== 'time') { syncPrBadges(numPad.ei); updateActiveProgress(); }
  save('active');
}
function onNumpadClick(e) {
  const b = e.target.closest('[data-k]'); if (!b || !numPad) return;
  e.preventDefault(); e.stopPropagation();
  const k = b.dataset.k;
  if (k === 'hide') { closeNumpad(); return; }
  if (k === 'next') { padNext(); return; }
  if (k === 'rpe') { openRpePop(); return; }
  if (k === 'inc' || k === 'dec') { padStep(k === 'inc' ? 1 : -1); return; }
  if (k === 'bs') {
    if (numPad.fresh) { numPad.text = ''; numPad.fresh = false; }
    else numPad.text = numPad.text.slice(0, -1);
    syncPadDisplay(); commitPad(); return;
  }
  if (k === 'dot') {
    if (numPad.mode !== 'w') return;
    if (numPad.fresh) { numPad.text = '0.'; numPad.fresh = false; }
    else if (!numPad.text.includes('.')) numPad.text += '.';
    syncPadDisplay(); return;
  }
  if (numPad.fresh) { numPad.text = k; numPad.fresh = false; }
  else {
    if (numPad.mode === 'time') { if (numPad.text.length >= 4) return; numPad.text += k; }
    else {
      if (numPad.text.replace('.', '').length >= 6) return;
      numPad.text += k;
    }
  }
  syncPadDisplay();
  if (numPad.mode !== 'time') commitPad();
}
function padStep(dir) {
  if (!numPad || numPad.mode === 'time') return;
  if (numPad.mode === 'w') {
    const cur = numPad.text === '' || numPad.text === '.' ? 0 : parseFloat(numPad.text) || 0;
    const next = Math.max(0, Math.round((cur + dir * 2.5) * 100) / 100);
    numPad.text = nfmt(next); numPad.fresh = true;
  } else {
    const cur = numPad.text === '' ? 0 : parseFloat(numPad.text) || 0;
    const next = Math.max(0, Math.round(cur + dir * 1));
    numPad.text = nfmt(next); numPad.fresh = true;
  }
  syncPadDisplay(); commitPad();
}
function padNext() {
  if (!numPad) return;
  commitPad();
  if (numPad.mode === 'time') { closeNumpad(); return; }
  const A = S.active;
  if (numPad.mode === 'w') {
    openNumpad({ mode: 'r', ei: numPad.ei, si: numPad.si });
    return;
  }
  let ei = numPad.ei, si = numPad.si + 1;
  while (ei < A.exercises.length) {
    const ex = A.exercises[ei];
    if (si < ex.sets.length) { openNumpad({ mode: 'w', ei, si }); return; }
    ei++; si = 0;
  }
  closeNumpad();
  drawActive();
}
function openRpePop() {
  if (!numPad || numPad.mode === 'time') return;
  const rp = $('#rpePop');
  const s = S.active.exercises[numPad.ei].sets[numPad.si];
  rp.querySelectorAll('[data-rpe]').forEach(b => {
    if (b.dataset.rpe === 'x' || b.dataset.rpe === 'clear') return;
    b.classList.toggle('on', String(s.rpe) === b.dataset.rpe);
  });
  rp.classList.add('on');
}
function onRpeClick(e) {
  const b = e.target.closest('[data-rpe]'); if (!b || !numPad) return;
  e.preventDefault();
  const v = b.dataset.rpe;
  if (v === 'x') { $('#rpePop').classList.remove('on'); return; }
  const s = S.active.exercises[numPad.ei].sets[numPad.si];
  if (v === 'clear') delete s.rpe;
  else s.rpe = parseFloat(v);
  save('active');
  $('#rpePop').classList.remove('on');
  drawActive();
}
function closeActive() {
  closeNumpad();
  const el = $('#activeSheet'); if (el) el.remove(); updateBanner();
  releaseWakeLock();
}
const wake = { wanted: false, pending: false, lock: null };
function holdWakeLock() {
  wake.wanted = true;
  if (wake.lock || wake.pending || !('wakeLock' in navigator)) return;
  wake.pending = true;
  Promise.resolve().then(() => navigator.wakeLock.request('screen')).then(lock => {
    wake.pending = false;
    if (!wake.wanted) { lock.release().catch(() => {}); return; }
    wake.lock = lock;
    lock.addEventListener('release', () => { if (wake.lock === lock) wake.lock = null; });
  }, () => { wake.pending = false; });
}
function releaseWakeLock() {
  wake.wanted = false;
  const lock = wake.lock; wake.lock = null;
  if (lock) lock.release().catch(() => {});
}

function startRest(sec, ei, si) {
  S.active.restTimer = { end: Date.now() + sec * 1000, total: sec, ei, si };
  save('active');
}
function stopRestForSet(ei, si) {
  const rt = S.active.restTimer;
  if (!rt || rt.ei !== ei || rt.si !== si) return false;
  S.active.restTimer = null;
  return true;
}
function endRest() {
  S.active.restTimer = null;
  save('active');
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  toast('휴식 끝! 다음 세트 💪');
}
function drawRestRows() {
  const A = S.active, rt = A.restTimer;
  for (const r of $$('#activeSheet .rest-row')) {
    const ei = +r.dataset.rei, si = +r.dataset.rsi, ex = A.exercises[ei];
    const running = !!rt && rt.ei === ei && rt.si === si;
    const left = running ? Math.max(0, (rt.end - Date.now()) / 1000) : 0;
    r.classList.toggle('running', running);
    r.querySelector('i').style.width = running ? Math.min(100, left / rt.total * 100) + '%' : '0';
    const editing = numPad && numPad.mode === 'time' && numPad.ei === ei && numPad.si === si;
    if (!editing) setText(r.querySelector('.rest-time'), fmtClock(running ? Math.ceil(left) : restSec(ex, ex.sets[si])));
  }
}
function drawTimer() {
  const tb = $('#timerBar'); if (!tb) return;
  drawRestRows();
  const restTimer = S.active.restTimer;
  tb.hidden = !restTimer; if (!restTimer) return;
  const left = (restTimer.end - Date.now()) / 1000;
  tb.querySelector('.prog i').style.width = Math.max(0, Math.min(100, left / restTimer.total * 100)) + '%';
  setText(tb.querySelector('.rt-left'), '휴식 ' + fmtClock(Math.ceil(left)));
}
function tick() {
  if (!S.active || document.hidden) return;
  const c = $('#awClock'); if (c) setText(c, fmtClock((Date.now() - S.active.startTs) / 1000));
  const rt = S.active.restTimer;
  if (rt) {
    if (Date.now() >= rt.end) endRest();
    drawTimer();
  }
  updateBanner();
}
function updateBanner() {
  const b = $('#activeBanner');
  const show = S.active && !$('#activeSheet');
  if (!show) { if (!b.hidden) { b.hidden = true; $('#view').style.bottom = ''; } return; }
  b.innerHTML = `<span>🏋️ ${esc(S.active.name)}</span><span class="t">${S.active.restTimer ? '휴식 ' + fmtClock(Math.ceil((S.active.restTimer.end - Date.now()) / 1000)) : fmtClock((Date.now() - S.active.startTs) / 1000)}</span>`;
  if (b.hidden) { b.hidden = false; $('#view').style.bottom = `calc(var(--tabh) + 46px)`; }
}
function workoutToSave(A) {
  const anyDone = A.exercises.some(e => e.sets.some(s => s.done));
  const w = { id: A.id, name: (A.name || '워크아웃').trim(), start: isoLocal(new Date(A.startTs)), duration: Math.round((Date.now() - A.startTs) / 1000), note: A.note || '', exercises: [] };
  for (const e of A.exercises) {
    const sets = e.sets.filter(s => anyDone ? s.done : (s.w !== '' || s.r !== '')).map(s => { const o = { w: +s.w || 0, r: +s.r || 0, type: s.type || 'n' }; if (s.rpe) o.rpe = s.rpe; return o; });
    if (sets.length) w.exercises.push({ name: e.name, sets, rest: e.rest });
  }
  return w;
}
function finishWorkout() {
  const A = S.active, sets = A.exercises.flatMap(e => e.sets), done = sets.filter(s => s.done).length;
  const w = workoutToSave(A), vol = w.exercises.reduce((a, e) => a + e.sets.reduce((b, s) => b + s.w * s.r, 0), 0);
  const warn = !done ? '완료 체크된 세트가 없어요. 입력한 세트를 모두 저장해요' : done < sets.length ? `체크 안 된 세트 ${sets.length - done}개는 제외돼요` : '';
  const m = openModal(`<div class="finish-confirm"><h2>워크아웃을 완료할까요?</h2>
    <div class="fc-sets">완료 세트 ${done}/${sets.length}</div>
    ${warn ? `<div class="fc-warn">${warn}</div>` : ''}
    <div class="stat-row"><span>${ICON.clock}${fmtDur(w.duration)}</span><span>${ICON.weight}${fmtVol(vol)}</span></div>
    <div class="fc-btns"><button class="btn gray" data-close>계속 운동</button><button class="btn green" data-fin="save">완료하고 저장</button></div></div>`, { nested: true });
  m.querySelector('[data-fin=save]').addEventListener('click', () => { closeTopModal(); saveFinishedWorkout(); });
}
function saveFinishedWorkout() {
  const A = S.active, w = workoutToSave(A);
  if (!w.exercises.length) { toast('저장할 세트가 없어요'); return; }
  S.workouts.push(w);
  if (A.tplId) { const t = S.templates.find(x => x.id === A.tplId); if (t) { t.lastUsed = w.start; save('templates'); } }
  S.active = null;
  save('workouts', true); save('active', true);
  derive(); closeActive(); loadNext();
  const st = D.stats.get(w);
  const prEx = w.exercises.map((e, i) => ({ name: e.name, ...st.exs[i] })).filter(e => e.pr);
  go('history');
  openModal(`<div style="text-align:center;padding:10px 0"><div style="font-size:46px">🎉</div><h2 style="margin:6px 0">수고했어요!</h2>
   <div class="muted">${S.workouts.length.toLocaleString('ko-KR')}번째 워크아웃 완료</div>
   <div class="stat-row" style="justify-content:center"><span>${ICON.clock}${fmtDur(w.duration)}</span><span>${ICON.weight}${fmtVol(st.vol)}</span><span>${ICON.trophy}${st.prs} PR</span></div>
   ${prEx.length ? `<div class="card" style="text-align:left">${prEx.map(e => `<div>🏆 <b>${esc(e.name)}</b> <span class="muted small">${esc(setLabel(e.best, e.name))}</span></div>`).join('')}</div>` : ''}
   <button class="btn" data-close>확인</button></div>`);
}

let exQuery = '', exBody = '', exCat = '';
const byNameEnBase = new Intl.Collator('en', { sensitivity: 'base' }), byNameDefault = new Intl.Collator();
function allExercises() { return cached('allExercises', () => Object.values(D.exMap).sort((a, b) => byNameEnBase.compare(a.name, b.name))); }
function matchingEx(q, body, cat) { return allExercises().filter(e => (!q || e.name.toLowerCase().includes(q)) && (!body || e.body === body) && (!cat || e.cat === cat)); }
function filteredEx() { return matchingEx(exQuery.trim().toLowerCase(), exBody, exCat); }
function letterOf(n) { return /[A-Z]/i.test(n[0]) ? n[0].toUpperCase() : '#'; }
function exListHtml(list, pickMode) {
  let html = '', last = '';
  for (const e of list) {
    const L = letterOf(e.name);
    if (L !== last && !pickMode) { html += `<div class="letter-h" id="L-${L}">${L}</div>`; last = L; }
    const h = D.exHist[e.name]; const cnt = h ? h.length : 0;
    html += `<button class="ex-item" ${pickMode ? 'data-pick="1"' : 'data-act="ex-detail"'} data-name="${esc(e.name)}"><div class="ex-thumb">${esc(e.name[0])}</div><div style="min-width:0"><div class="n">${esc(e.name)}</div><div class="b">${esc(e.body)}</div></div><div class="c">${cnt ? cnt + '회' : ''}</div></button>`;
  }
  return html || '<div class="empty small">결과 없음</div>';
}
function filterHtml() {
  return `<div class="filters"><select class="f-body"><option value="">임의의 신체 부위</option>${EXDB.BODY_PARTS.map(b => `<option ${b === exBody ? 'selected' : ''}>${b}</option>`).join('')}</select>
  <select class="f-cat"><option value="">임의의 카테고리</option>${EXDB.CATEGORIES.map(b => `<option ${b === exCat ? 'selected' : ''}>${b}</option>`).join('')}</select></div>`;
}
function renderExercises(v) {
  const list = filteredEx();
  const letters = [...new Set(list.map(e => letterOf(e.name)))];
  v.innerHTML = `<div class="topbar"><div class="l"><button data-act="ex-new">신규</button></div><div class="r"><span class="muted small">${list.length}개</span></div></div>
  <h1 class="big">운동</h1>
  <div class="search">${ICON.search}<input class="ex-q" placeholder="검색" value="${esc(exQuery)}" autocomplete="off"></div>
  ${filterHtml()}
  <div class="ex-list">${exListHtml(list)}</div>
  <div class="az">${letters.map(l => `<a data-az="${l}">${l}</a>`).join('')}</div>`;
  const qi = $('.ex-q', v);
  qi.addEventListener('input', debounce(() => { exQuery = qi.value; $('.ex-list', v).innerHTML = exListHtml(filteredEx()); }, SEARCH_DEBOUNCE_MS));
  $('.f-body', v).addEventListener('change', e => { exBody = e.target.value; renderExercises(v); });
  $('.f-cat', v).addEventListener('change', e => { exCat = e.target.value; renderExercises(v); });
}
function exDetail(name, nested) {
  const info = exInfo(name); const h = (D.exHist[name] || []).slice().reverse(); const b = D.best[name];
  let tab = 'hist';
  const el = openModal(`<div class="modal-h"><button class="xbtn" data-close>✕</button><h2 style="font-size:16px">${esc(name)}</h2><button class="dots exd-menu">•••</button></div>
  <div class="muted small" style="text-align:center">${esc(info.body)} · ${esc(info.cat)} · ${h.length}회 수행</div>
  <div class="tabs2"><button data-t="hist" class="on">이력</button><button data-t="chart">차트</button><button data-t="rec">기록</button></div><div class="exd-body"></div>`, { bottom: true, nested });
  const body = $('.exd-body', el);
  const draw = () => {
    $$('.tabs2 button', el).forEach(x => x.classList.toggle('on', x.dataset.t === tab));
    if (tab === 'hist') {
      body.innerHTML = h.length ? h.slice(0, 150).map(x => `<div class="card" style="padding:12px"><div class="between"><b style="font-size:15px">${esc(x.w.name)}</b><span class="muted small">${fmtShort(x.date)}</span></div>
      ${x.ex.sets.map((s, i) => `<div class="hist-set"><span class="i">${s.type !== 'n' ? s.type : i + 1}</span><span>${esc(setLabel(s, name))}</span><span class="muted small" style="margin-left:auto">${e1rm(s.w, s.r) ? '1RM ' + nfmt(Math.round(toU(e1rm(s.w, s.r), name))) : ''}</span></div>`).join('')}</div>`).join('') + (h.length > 150 ? '<div class="muted small">최근 150회만 표시</div>' : '') : '<div class="empty small">아직 기록이 없어요</div>';
    } else if (tab === 'chart') {
      const key = 'exd:' + name; const from = rangeFrom(key);
      const asc = (D.exHist[name] || []).filter(x => +x.date >= from);
      const rmPts = prPoints(name, from);
      const wPts = asc.filter(x => x.maxW).map(x => ({ x: x.date, y: toU(x.maxW, name) }));
      const vPts = asc.filter(x => x.vol).map(x => ({ x: x.date, y: toU(x.ex.sets.reduce((a, s) => a + (s.w || 0) * (s.r || 0), 0), name) }));
      const rPts = asc.map(x => ({ x: x.date, y: x.reps }));
      body.innerHTML = rangeBtns(key) + (rmPts.length ? `<div class="bold" style="margin-top:12px">추정 1RM</div>${lineChart(rmPts, { unit: unitOf(name), round: 0.5 })}<div class="bold" style="margin-top:12px">최고 무게</div>${lineChart(wPts, { unit: unitOf(name) })}<div class="bold" style="margin-top:12px">총 볼륨</div>${lineChart(vPts, { unit: unitOf(name) })}` : `<div class="bold" style="margin-top:12px">최고 렙</div>${lineChart(rPts, { unit: '렙' })}`);
    } else {
      if (!b || !h.length) { body.innerHTML = '<div class="empty small">기록 없음</div>'; return; }
      const find = f => { let best = null; for (const x of h) if (!best || f(x) > f(best)) best = x; return best; };
      const bRm = find(x => x.rm), bW = find(x => x.maxW), bV = find(x => x.vol), bR = find(x => x.reps);
      const repMax = {};
      for (const x of h) for (const s of x.ex.sets) { if (!(s.r > 0) || !(s.w > 0) || s.r > 12) continue; if (!repMax[s.r] || s.w > repMax[s.r].w) repMax[s.r] = { w: s.w, d: x.date }; }
      body.innerHTML = `<div class="rec-grid">
        <div class="rec"><div class="k">추정 1RM</div><div class="v">${bRm.rm ? fmtRm(bRm.rm, name) : '-'}</div><div class="muted tiny">${bRm.rm ? fmtShort(bRm.date) : ''}</div></div>
        <div class="rec"><div class="k">최고 무게</div><div class="v">${bW.maxW ? fmtW(bW.maxW, name) : '-'}</div><div class="muted tiny">${bW.maxW ? fmtShort(bW.date) : ''}</div></div>
        <div class="rec"><div class="k">최고 세트 볼륨</div><div class="v">${bV.vol ? fmtW(bV.vol, name) : '-'}</div><div class="muted tiny">${bV.vol ? fmtShort(bV.date) : ''}</div></div>
        <div class="rec"><div class="k">최다 렙</div><div class="v">${bR.reps ? nfmt(bR.reps) + '렙' : '-'}</div><div class="muted tiny">${fmtShort(bR.date)}</div></div></div>
        ${Object.keys(repMax).length ? `<div class="bold" style="margin:14px 0 4px">렙별 최고 기록</div>${Object.keys(repMax).sort((a, b) => a - b).map(r => `<div class="list-row"><span>${r} 렙</span><span><b>${fmtW(repMax[r].w, name)}</b> <span class="muted small">${fmtShort(repMax[r].d)}</span></span></div>`).join('')}` : ''}`;
    }
  };
  el.addEventListener('click', e => {
    const t = e.target.closest('[data-t]'); if (t) { tab = t.dataset.t; draw(); }
    const r = e.target.closest('[data-range]'); if (r) { chartRange[r.dataset.range] = r.dataset.v; draw(); }
    if (e.target.closest('.exd-menu')) exMenu(name);
  });
  draw();
}
function exMenu(name) {
  const inDash = S.settings.dash.includes(name); const info = exInfo(name);
  const m = openModal(`<div class="modal-h"><span></span><h2 style="font-size:16px">${esc(name)}</h2><button class="xbtn" data-close>✕</button></div>
   <button class="menu-item" data-m="dash">${inDash ? '대시보드 차트에서 제거' : '대시보드 차트에 추가'}</button>
   <div class="list-row"><span>이 운동의 무게 단위</span><div class="seg"><button data-m="u-def" class="${!S.settings.exUnit[name] ? 'on' : ''}">기본</button><button data-m="u-kg" class="${S.settings.exUnit[name] === 'kg' ? 'on' : ''}">kg</button><button data-m="u-lb" class="${S.settings.exUnit[name] === 'lb' ? 'on' : ''}">lb</button></div></div>
   <div class="muted tiny" style="margin:4px 0 8px">Strong에서 lb로 기록한 운동은 CSV에 lb 숫자 그대로 들어있어요. 단위를 바꾸면 기존 숫자를 새 단위로 다시 해석할지 물어봐요.</div>
   ${info.custom ? '<button class="menu-item danger" data-m="del">사용자 운동 삭제</button>' : ''}`, { bottom: true, nested: true });
  m.addEventListener('click', e => {
    const k = e.target.closest('[data-m]'); if (!k) return; const op = k.dataset.m;
    if (op === 'dash') { if (inDash) S.settings.dash = S.settings.dash.filter(x => x !== name); else S.settings.dash.push(name); save('settings'); toast(inDash ? '제거됨' : '대시보드에 추가됨'); }
    if (op.startsWith('u-')) {
      const prev = unitOf(name); const nu = op === 'u-def' ? null : op.slice(2);
      if (nu) S.settings.exUnit[name] = nu; else delete S.settings.exUnit[name];
      const now = unitOf(name);
      if (prev !== now && D.exHist[name] && confirm(`기존 기록의 숫자를 ${now}로 다시 해석할까요?\n(예: 65 ${prev} → 65 ${now})\nStrong에서 ${now}로 기록했던 운동이면 '확인', 숫자를 환산해서 보려면 '취소'.`)) {
        const f = now === 'lb' ? LB : 1 / LB;
        for (const w of S.workouts) for (const ex of w.exercises) if (ex.name === name) for (const s of ex.sets) s.w = Math.round(s.w * f * 1000) / 1000;
        save('workouts', true);
      }
      save('settings'); derive();
    }
    if (op === 'del' && confirm('삭제할까요?')) { S.customEx = S.customEx.filter(x => x.name !== name); save('customEx'); derive(); }
    closeAllModals(); render();
  });
}
function newExercise(cb) {
  const m = openModal(`<div class="modal-h"><button class="xbtn" data-close>✕</button><h2>새 운동</h2><button class="nsave" style="color:var(--blue);font-weight:700">저장</button></div>
   <div class="field"><label>이름 (예: Hip Thrust (Barbell))</label><input class="nn"></div>
   <div class="field"><label>신체 부위</label><select class="nb">${EXDB.BODY_PARTS.map(b => `<option>${b}</option>`).join('')}</select></div>
   <div class="field"><label>카테고리</label><select class="nc">${EXDB.CATEGORIES.map(b => `<option>${b}</option>`).join('')}</select></div>`, { bottom: true, nested: true });
  $('.nsave', m).addEventListener('click', () => {
    const name = $('.nn', m).value.trim(); if (!name) return toast('이름을 입력하세요');
    if (D.exMap[name]) return toast('이미 있는 운동이에요');
    S.customEx.push({ name, body: $('.nb', m).value, cat: $('.nc', m).value }); save('customEx'); derive(); closeTopModal(); if (cb) cb(name); else render();
  });
}
function pickExercise(cb, single) {
  const sel = new Set();
  const m = openModal(`<div class="modal-h"><button class="xbtn" data-close>✕</button><h2>운동 추가</h2><button class="padd" style="color:var(--blue);font-weight:700">추가</button></div>
  <div class="search">${ICON.search}<input class="pq" placeholder="검색" autocomplete="off"></div>${filterHtml()}
  <button class="btn light pnew" style="padding:8px;margin-bottom:6px">＋ 새 운동 만들기</button>
  <div class="plist"></div>`, { bottom: true, nested: true });
  const draw = () => {
    const q = $('.pq', m).value.trim().toLowerCase(), b = $('.f-body', m).value, c = $('.f-cat', m).value;
    const list = matchingEx(q, b, c);
    if (!q) list.sort((x, y) => ((D.exHist[y.name] || []).length - (D.exHist[x.name] || []).length) || byNameDefault.compare(x.name, y.name));
    $('.plist', m).innerHTML = exListHtml(list.slice(0, 300), true);
    $$('.plist .ex-item', m).forEach(x => { if (sel.has(x.dataset.name)) x.style.background = 'var(--blue-l)'; });
  };
  const drawSoon = debounce(draw, SEARCH_DEBOUNCE_MS);
  m.addEventListener('input', e => { if (e.target.classList.contains('pq')) drawSoon(); });
  m.addEventListener('change', e => { if (e.target.tagName === 'SELECT') draw(); }); // not on search blur: re-render would swallow the tap
  m.addEventListener('click', e => {
    const it = e.target.closest('[data-pick]');
    if (it) { const n = it.dataset.name; if (single) { closeTopModal(); cb([n]); return; } sel.has(n) ? sel.delete(n) : sel.add(n); it.style.background = sel.has(n) ? 'var(--blue-l)' : ''; $('.padd', m).textContent = sel.size ? `추가 (${sel.size})` : '추가'; }
    if (e.target.closest('.padd')) { closeTopModal(); if (sel.size) cb([...sel]); }
    if (e.target.closest('.pnew')) newExercise(n => { sel.add(n); draw(); $('.padd', m).textContent = `추가 (${sel.size})`; });
  });
  draw();
}

function renderSettings(v) {
  const nW = S.workouts.length; const sets = S.workouts.reduce((a, w) => a + w.exercises.reduce((b, e) => b + e.sets.length, 0), 0);
  const first = D.byStart[D.byStart.length - 1], last = D.byStart[0];
  v.innerHTML = `<div class="topbar"><div class="l"></div><div class="r"></div></div><h1 class="big">설정</h1>
  <div class="card">
    <div class="list-row"><span>이름</span><input class="s-name" value="${esc(S.settings.name)}" style="border:0;text-align:right;outline:none;font-size:16px;width:50%"></div>
    <div class="list-row"><span>무게 단위</span><div class="seg"><button data-act="unit" data-v="kg" class="${S.settings.unit === 'kg' ? 'on' : ''}">kg</button><button data-act="unit" data-v="lb" class="${S.settings.unit === 'lb' ? 'on' : ''}">lb</button></div></div>
    <div class="list-row"><span>주간 목표 (운동한 날)</span><input class="s-goal" type="number" inputmode="numeric" value="${S.settings.goal}" style="width:70px;text-align:right;border:0;outline:none;font-size:16px"></div>
    <div class="list-row"><span>3대 합계 목표 (kg)<div class="muted tiny">비우면 목표선 없음</div></span><input class="s-big3" type="number" inputmode="decimal" min="0" step="0.5" placeholder="없음" value="${S.settings.big3Goal > 0 ? S.settings.big3Goal : ''}" style="width:70px;text-align:right;border:0;outline:none;font-size:16px"></div>
    <div class="list-row"><span>기본 휴식 시간<div class="muted tiny">세트 체크하면 자동 시작 · 운동별 시간은 워크아웃 중 세트 아래 휴식 시간을 탭해서</div></span><button class="rest-chip" data-act="rest-default">⏱ ${fmtClock(S.settings.rest)}</button></div>
  </div>
  <div class="section-h">데이터</div>
  <div class="card">
    <div class="muted small" style="margin-bottom:10px" id="dataSummary">워크아웃 ${nW.toLocaleString('ko-KR')}개 · 세트 ${sets.toLocaleString('ko-KR')}개${first ? ` · ${fmtShort(D.stats.get(first).date)} ~ ${fmtShort(D.stats.get(last).date)}` : ''}<br>데이터는 이 기기(브라우저)에만 저장돼요. 정기적으로 백업하세요.</div>
    <label class="btn" style="margin-bottom:8px">Strong CSV 가져오기<input type="file" accept=".csv,text/csv,text/plain" class="f-csv" hidden></label>
    <button class="btn light" data-act="exp-csv" style="margin-bottom:8px">CSV 내보내기 (Strong 형식)</button>
    <button class="btn light" data-act="exp-json" style="margin-bottom:8px">전체 백업 (JSON)</button>
    <label class="btn light" style="margin-bottom:8px">백업 복원 (JSON)<input type="file" accept=".json,application/json" class="f-json" hidden></label>
    <button class="btn light" data-act="tpl-auto" style="margin-bottom:8px">기록에서 템플릿 자동 생성</button>
    <button class="btn red" data-act="clear">모든 데이터 삭제</button>
  </div>
  <div class="section-h">체중 · 심플다이어트 연동 (선택)</div>
  <div class="card" id="sdCard">${sdCardHtml()}</div>
  <div class="section-h">앱</div>
  <div class="card"><button class="btn light" data-act="force-update">업데이트 확인 / 강제 새로고침</button>
    <div class="muted tiny" style="margin-top:6px">앱 파일 캐시만 지우고 최신 버전을 다시 받아요. 운동·체중 기록은 지워지지 않아요.</div></div>
  <div class="muted tiny" style="text-align:center;margin:10px 0 30px">운동기록 v${window.APP_VERSION} · 오프라인 사용 가능</div>`;
  $('.s-name', v).addEventListener('change', e => { S.settings.name = e.target.value.trim() || '나'; save('settings'); });
  $('.s-goal', v).addEventListener('change', e => { S.settings.goal = Math.max(1, parseInt(e.target.value) || 6); save('settings'); });
  $('.s-big3', v).addEventListener('change', e => { const g = Math.round(parseFloat(e.target.value) * 2) / 2; S.settings.big3Goal = g > 0 ? g : 0; e.target.value = S.settings.big3Goal || ''; save('settings'); });
  $('.f-csv', v).addEventListener('change', e => { importCsvFile(e.target.files[0]); e.target.value = ''; });
  $('.f-json', v).addEventListener('change', e => { importJsonFile(e.target.files[0]); e.target.value = ''; });
  bindSdCard(v);
}
async function importCsvText(text) {
  const res = StrongCSV.importStrong(text, { exUnit: S.settings.exUnit });
  const have = new Set(S.workouts.map(w => w.start + '|' + w.name));
  let added = 0, dup = 0;
  for (const w of res.workouts) { if (have.has(w.start + '|' + w.name)) { dup++; continue; } S.workouts.push(w); added++; }
  await save('workouts', true); derive();
  return { ...res, added, dup };
}
async function importCsvFile(file) {
  if (!file) return;
  toast('가져오는 중…', 10000);
  try {
    const res = await importCsvText(await file.text());
    const ws = res.workouts;
    $('#toast').hidden = true;
    openModal(`<div style="text-align:center"><div style="font-size:40px">✅</div><h2 style="margin:6px 0">가져오기 완료</h2>
    <div class="card" style="text-align:left;line-height:1.8">파일의 워크아웃: <b>${ws.length.toLocaleString('ko-KR')}</b>개<br>새로 추가: <b>${res.added.toLocaleString('ko-KR')}</b>개 ${res.dup ? `(중복 ${res.dup}개 건너뜀)` : ''}<br>세트 ${res.setRows.toLocaleString('ko-KR')}개 · 행 ${res.rows.toLocaleString('ko-KR')}개<br>기간: ${ws.length ? fmtShort(pd(ws[0].start)) + ' ~ ' + fmtShort(pd(ws[ws.length - 1].start)) : '-'}<br>운동 종류: ${new Set(ws.flatMap(w => w.exercises.map(e => e.name))).size}개</div>
    ${S.templates.length ? '' : '<button class="btn light" data-act="tpl-auto" style="margin-bottom:8px">워크아웃 이름별로 템플릿 만들기</button>'}
    <button class="btn" data-close>확인</button></div>`);
    render();
  } catch (e) { toast('가져오기 실패: ' + e.message, 4000); }
}
async function importJsonFile(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.workouts)) throw new Error('백업 파일이 아니에요');
    if (!confirm(`백업을 복원하면 현재 데이터가 바뀌어요. 워크아웃 ${data.workouts.length}개를 복원할까요?`)) return;
    const restored = KEYS.filter(k => k in data && k !== 'active' && k !== 'sdsync');
    for (const k of restored) S[k] = data[k];
    normalizeLoaded();
    for (const k of restored) await save(k, true);
    derive(); render(); toast('복원 완료');
  } catch (e) { toast('복원 실패: ' + e.message, 4000); }
}
function stamp() { const d = new Date(); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`; }
function editWorkout(id) {
  const w = S.workouts.find(x => x.id === id); if (!w) return;
  const c = structuredClone(w);
  const m = openModal(`<div class="modal-h"><button class="xbtn" data-close>✕</button><h2>워크아웃 편집</h2><button class="wes" style="color:var(--blue);font-weight:700">저장</button></div>
   <div class="field"><label>이름</label><input class="wen" value="${esc(c.name)}"></div>
   <div class="field"><label>시작 시간</label><input class="wed" type="datetime-local" step="1" value="${c.start}"></div>
   <div class="field"><label>시간 (분)</label><input class="wem" type="number" inputmode="numeric" value="${Math.round(c.duration / 60)}"></div>
   <div class="field"><label>노트</label><textarea class="weno" rows="2">${esc(c.note || '')}</textarea></div>
   <div class="we-list"></div>`, { bottom: true });
  const draw = () => {
    $('.we-list', m).innerHTML = c.exercises.map((e, ei) => `<div style="margin-top:12px"><div class="between"><b>${esc(e.name)}</b><button class="del" data-wx="${ei}">삭제</button></div>
     ${e.sets.map((s, si) => `<div class="swipe-row we-swipe" data-ws="${ei}:${si}"><div class="swipe-actions"><button type="button" class="swipe-del" data-ws="${ei}:${si}">삭제</button></div>
      <div class="swipe-front"><div class="row" style="margin:0;padding:4px 0;gap:6px"><span class="muted small" style="width:20px">${s.type !== 'n' ? s.type : si + 1}</span><input data-ei="${ei}" data-si="${si}" data-f="w" inputmode="decimal" value="${nfmt(toU(s.w, e.name))}" style="width:80px;border:1px solid var(--line);border-radius:8px;padding:6px;text-align:center"> ${unitOf(e.name)} × <input data-ei="${ei}" data-si="${si}" data-f="r" inputmode="numeric" value="${nfmt(s.r)}" style="width:60px;border:1px solid var(--line);border-radius:8px;padding:6px;text-align:center"></div></div></div>`).join('')}</div>`).join('');
    bindSetSwipe(m);
  };
  draw();
  m.addEventListener('input', e => { const i = e.target; if (i.dataset.f) { const ex = c.exercises[+i.dataset.ei], s = ex.sets[+i.dataset.si]; const v = parseFloat(i.value.replace(',', '.')) || 0; if (i.dataset.f === 'w') s.w = fromU(v, ex.name); else s.r = v; } });
  m.addEventListener('click', e => {
    const x = e.target.closest('[data-wx]'); if (x) { c.exercises.splice(+x.dataset.wx, 1); draw(); }
    const y = e.target.closest('.swipe-del[data-ws]'); if (y) { const [ei, si] = y.dataset.ws.split(':').map(Number); c.exercises[ei].sets.splice(si, 1); if (!c.exercises[ei].sets.length) c.exercises.splice(ei, 1); draw(); }
    if (e.target.closest('.wes')) {
      c.name = $('.wen', m).value.trim() || c.name; const dv = $('.wed', m).value; if (dv) c.start = dv.length === 16 ? dv + ':00' : dv;
      c.duration = (parseInt($('.wem', m).value) || 0) * 60; c.note = $('.weno', m).value;
      const i = S.workouts.findIndex(z => z.id === id); S.workouts[i] = c; save('workouts', true); derive(); closeAllModals(); render(); toast('저장됨');
    }
  });
}

function openModal(html, opts = {}) {
  if (!opts.nested) closeAllModals();
  const back = document.createElement('div'); back.className = 'sheet-back' + (opts.bottom ? ' bottom' : '');
  back.innerHTML = `<div class="modal">${html}</div>`;
  back.addEventListener('click', e => { if (e.target === back || e.target.closest('[data-close]')) back.remove(); });
  $('#sheets').appendChild(back);
  return back.firstChild;
}
function closeTopModal() { const all = $$('#sheets .sheet-back'); if (all.length) all[all.length - 1].remove(); }
function closeAllModals() { $$('#sheets .sheet-back').forEach(x => x.remove()); }

document.addEventListener('click', e => {
  const t = e.target.closest('[data-act],[data-range],[data-tab],[data-az]');
  if (!t) return;
  if (t.dataset.tab) { closeAllModals(); if ($('#activeSheet')) closeActive(); go(t.dataset.tab); return; }
  if (t.dataset.az) { const el = document.getElementById('L-' + t.dataset.az); if (el) $('#view').scrollTop = el.offsetTop - 70; return; }
  if (t.dataset.range && !t.closest('.modal')) { chartRange[t.dataset.range] = t.dataset.v; const st = $('#view').scrollTop; render(); $('#view').scrollTop = st; return; }
  const a = t.dataset.act; if (!a) return;
  const id = t.dataset.id;
  switch (a) {
    case 'settings': go('settings'); break;
    case 'bwsrc': S.settings.bwSrc = t.dataset.v === 'all' ? 'all' : 'pm'; save('settings'); render(); toast(S.settings.bwSrc === 'pm' ? '체중: 오후 기록만 사용' : '체중: 전체(하루 첫 기록) 사용'); break;
    case 'goal': { const g = prompt('주간 목표 (운동한 날 수)', S.settings.goal); if (g && +g > 0) { S.settings.goal = Math.round(+g); save('settings'); render(); } break; }
    case 'bw-add': {
      const lastBw = bwSeries().last;
      const m = openModal(`<div class="modal-h"><button class="xbtn" data-close>✕</button><h2>체중 기록</h2><button class="bws" style="color:var(--blue);font-weight:700">저장</button></div>
        <div class="field"><label>체중 (${S.settings.unit})</label><input class="bwv" inputmode="decimal" type="number" step="0.1" value="${lastBw ? nfmt(toU(lastBw.kg)) : ''}"></div>
        <div class="field"><label>날짜</label><input class="bwd" type="date" value="${dayKey(new Date())}"></div>`, { bottom: true });
      $('.bws', m).addEventListener('click', () => { const v = parseFloat($('.bwv', m).value); if (!(v > 0)) return toast('숫자를 입력하세요'); const date = manualBwDate($('.bwd', m).value || dayKey(new Date())); S.bw = S.bw.filter(x => x.date !== date); S.bw.push({ date, kg: fromU(v), src: 'manual' }); S.bw.sort((a, b) => a.date < b.date ? -1 : 1); save('bw'); closeAllModals(); render(); });
      break;
    }
    case 'bw-list': {
      const m = openModal(`<div class="modal-h"><button class="xbtn" data-close>✕</button><h2>체중 기록</h2><span></span></div>${S.bw.length ? `<div class="muted small">${S.bw.length.toLocaleString('ko-KR')}개 기록${S.bw.length > 400 ? ' · 최근 400개 표시' : ''}</div>` + S.bw.slice().sort((a, b) => a.date < b.date ? 1 : -1).slice(0, 400).map(x => `<div class="list-row"><span>${fmtShort(pd(x.date))} <span class="muted small">${x.date.slice(11, 16)}</span>${x.src === 'sd' ? '<span class="chip">심플다이어트</span>' : ''}</span><span><b>${fmtW(x.kg)}</b> <button class="del" data-bwdel="${x.date}">✕</button></span></div>`).join('') : '<div class="empty small">기록 없음</div>'}`, { bottom: true });
      m.addEventListener('click', ev => { const d = ev.target.closest('[data-bwdel]'); if (d && confirm('삭제할까요?')) { S.bw = S.bw.filter(x => x.date !== d.dataset.bwdel); save('bw'); closeAllModals(); render(); } });
      break;
    }
    case 'dash-edit': pickExercise(names => { for (const n of names) if (!S.settings.dash.includes(n)) S.settings.dash.push(n); save('settings'); render(); }); break;
    case 'ex-detail': exDetail(t.dataset.name, !!t.closest('.modal')); break;
    case 'ex-new': newExercise(); break;
    case 'hmode': histMode = t.dataset.v; render(); break;
    case 'cal-nav': calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + (+t.dataset.v), 1); render(); break;
    case 'cal-day': { calSel = calSel === t.dataset.k ? null : t.dataset.k; const st = $('#view').scrollTop; render(); $('#view').scrollTop = st; break; }
    case 'w-detail': workoutDetail(id); break;
    case 'w-menu': workoutMenu(id); break;
    case 'w-repeat': { const w = S.workouts.find(x => x.id === id); startWorkout(w); break; }
    case 'w-totpl': { const w = S.workouts.find(x => x.id === id); tplEditor(null, { id: uid(), name: w.name, exercises: tplExercises(w) }); break; }
    case 'w-del': if (confirm('이 워크아웃을 삭제할까요?')) { S.workouts = S.workouts.filter(x => x.id !== id); save('workouts', true); derive(); closeAllModals(); render(); toast('삭제됨'); } break;
    case 'w-edit': editWorkout(id); break;
    case 'start-empty': startWorkout(null); break;
    case 'next-start': startWorkout(nextDoc.plans[nextSplit(nextDoc)], true); break;
    case 'tpl-new': tplEditor(null); break;
    case 'tpl-open': tplOpen(id); break;
    case 'tpl-edit': tplEditor(id); break;
    case 'tpl-start': startWorkout(S.templates.find(x => x.id === id)); break;
    case 'tpl-menu': openModal(`<div class="modal-h"><span></span><h2>템플릿</h2><button class="xbtn" data-close>✕</button></div><button class="menu-item" data-act="tpl-auto">기록에서 자동 생성 (워크아웃 이름별 최근 기록)</button><button class="menu-item danger" data-act="tpl-clear">모든 템플릿 삭제</button>`, { bottom: true }); break;
    case 'tpl-auto': { const n = templatesFromHistory(); closeAllModals(); toast(n ? `템플릿 ${n}개 생성` : '새로 만들 템플릿이 없어요'); render(); break; }
    case 'tpl-clear': if (confirm('모든 템플릿을 삭제할까요?')) { S.templates = []; save('templates'); closeAllModals(); render(); } break;
    case 'force-update': toast('최신 버전 받는 중…', 5000); Promise.all(Object.keys(saveTimers).map(k => save(k, true))).finally(() => window.__hardReload('manual')); break;
    case 'rest-default': pickRest('기본 휴식 시간', S.settings.rest, t => { S.settings.rest = t; save('settings'); render(); toast(`기본 휴식 ${fmtClock(t)}`); }); break;
    case 'unit': S.settings.unit = t.dataset.v; save('settings'); render(); break;
    case 'exp-csv': download(`strong_export_${stamp()}.csv`, '\uFEFF' + StrongCSV.exportStrong(S.workouts, { exUnit: S.settings.exUnit }), 'text/csv'); break;
    case 'exp-json': download(`workout_backup_${stamp()}.json`, JSON.stringify({ app: 'workout-app', version: 1, exported: new Date().toISOString(), workouts: S.workouts, templates: S.templates, customEx: S.customEx, bw: S.bw, settings: S.settings }), 'application/json'); break;
    case 'clear': if (confirm('정말 모든 데이터를 삭제할까요? 되돌릴 수 없어요.') && confirm('한 번 더 확인: 모든 워크아웃·템플릿·체중 기록이 삭제됩니다.')) { S.workouts = []; S.templates = []; S.customEx = []; S.bw = []; S.active = null; S.sdsync = { token: '', last: 0, count: 0, err: '' }; S.settings = defaultSettings(); for (const k of KEYS) save(k, true); derive(); render(); toast('삭제됨'); } break;
  }
});

function bindBannerOpen(ban) {
  const OPEN_SWIPE_PX = 30;
  let y0 = null;
  ban.addEventListener('click', () => openActive());
  ban.addEventListener('touchstart', e => {
    y0 = !S.active || $('#activeSheet') || e.touches.length > 1 || e.touches[0].clientX < 20 ? null : e.touches[0].clientY;
  }, { passive: true });
  ban.addEventListener('touchmove', e => {
    if (y0 == null || y0 - e.touches[0].clientY < OPEN_SWIPE_PX) return;
    y0 = null;
    if (e.cancelable) e.preventDefault();
    openActive();
  }, { passive: false });
}

const touchInterruptHandlers = new Set();
let touchesDown = 0;
function onTouchInterrupted(el, cancel) { touchInterruptHandlers.add({ el, cancel }); }
function cancelInterruptedTouches() {
  touchesDown = 0;
  for (const h of touchInterruptHandlers) h.el.isConnected ? h.cancel() : touchInterruptHandlers.delete(h);
}
function realignViewport() {
  if (touchesDown) return;
  cancelInterruptedTouches();
  const sheet = $('#activeSheet');
  if (sheet && !sheet.style.transition && (sheet.style.transform || sheet.style.opacity)) { sheet.style.transform = ''; sheet.style.opacity = ''; }
  if (document.activeElement && document.activeElement.matches('input:not([readonly]), textarea')) return;
  if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
  const body = sheet && $('.fbody', sheet); if (!body) return;
  const max = body.scrollHeight - body.clientHeight; if (max <= 0) return;
  const top = Math.min(Math.max(body.scrollTop, 0), max);
  body.scrollTop = top < max ? top + 1 : top - 1;
  body.scrollTop = top;
}
function bindViewportRealign() {
  let frame = 0;
  const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; realignViewport(); }); };
  const countTouches = e => { touchesDown = e.touches.length; };
  for (const type of ['touchstart', 'touchend', 'touchcancel']) document.addEventListener(type, countTouches, { passive: true, capture: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelInterruptedTouches(); else schedule(); });
  window.addEventListener('pagehide', cancelInterruptedTouches);
  window.addEventListener('pageshow', schedule);
  window.addEventListener('focus', schedule);
  window.addEventListener('resize', schedule);
  if (window.visualViewport) { visualViewport.addEventListener('resize', schedule); visualViewport.addEventListener('scroll', schedule); }
}

(async function boot() {
  try { await loadAll(); } catch (e) { toast('저장소를 열 수 없어요: ' + e.message, 5000); }
  derive();
  go('profile');
  if (S.active) { normalizeActive(); resumeActive(); }
  bindBannerOpen($('#activeBanner'));
  bindViewportRealign();
  setInterval(tick, 500);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); if ($('#activeSheet')) holdWakeLock(); if (S.sdsync.token && Date.now() - (S.sdsync.tried || 0) > 60000) sdSync(false); } });
  window.addEventListener('online', () => { if (S.sdsync.token) sdSync(false); });
  if (S.sdsync.token) { sdSync(false); loadNext(); }
  scheduleBackup();
  try {
    const V = window.APP_VERSION, up = localStorage.getItem('wa-updated'), lastV = +(localStorage.getItem('wa-version') || 0);
    localStorage.removeItem('wa-updated'); localStorage.setItem('wa-version', String(V));
    const msg = up === 'manual' ? `최신 버전으로 새로고침됨 (v${V})` : (lastV && V > lastV) || (!lastV && S.workouts.length) || (up && up !== 'manual') ? `새 버전으로 업데이트됨 (v${V})` : '';
    if (msg) setTimeout(() => toast(msg, 3500), 400);
  } catch (e) {}
  window.__app = { sdSync, S, D: () => D, importCsvText, derive, render, go, startWorkout, openActive, big3Targets, scaleThreeTo, liftBest, big3Series };
})();

let sdBusy = false;
function bwSlot(e) { if (e.sk && / (오전|오후)$/.test(e.sk)) return e.sk.slice(-2); return slotOfHour(+e.date.slice(11, 13)); }
function manualBwDate(day) {
  const now = new Date(), pmOnly = S.settings.bwSrc === 'pm';
  const useClock = day === dayKey(now) && (!pmOnly || slotOfHour(now.getHours()) === '오후');
  return `${day}T${useClock ? `${pad(now.getHours())}:${pad(now.getMinutes())}:00` : pmOnly ? '12:00:00' : '07:00:00'}`;
}
function bwDayKey(e) { return e.sk && /^\d{4}-\d{2}-\d{2} /.test(e.sk) ? e.sk.slice(0, 10) : e.date.slice(0, 10); }
function bwSeries() {
  const sorted = S.bw.slice().sort((a, b) => a.date < b.date ? -1 : 1);
  const days = new Map();
  for (const e of sorted) { const k = bwDayKey(e); (days.get(k) || days.set(k, []).get(k)).push(e); }
  const daily = []; let skipped = 0;
  const late = e => { const h = +e.date.slice(11, 13); return (h < 4 ? h + 24 : h) * 60 + +e.date.slice(14, 16); };
  for (const [k, es] of [...days.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    if (S.settings.bwSrc === 'pm') {
      const pm = es.filter(e => bwSlot(e) === '오후');
      if (!pm.length) { skipped++; continue; }
      const e = pm.reduce((a, b) => late(b) >= late(a) ? b : a);
      daily.push({ ...e, date: k + e.date.slice(10) }); // plot on its Simple Diet day
    } else daily.push(es[0]);
  }
  const last = S.settings.bwSrc === 'pm' ? daily[daily.length - 1] : sorted[sorted.length - 1];
  return { daily, last, skipped };
}
function sdCardHtml() {
  const z = S.sdsync; const n = S.bw.filter(e => e.src === 'sd').length;
  const last = z.last ? new Date(z.last) : null;
  return `<div class="muted small" style="margin-bottom:10px">심플다이어트 체중 기록 ${n.toLocaleString('ko-KR')}개가 이 앱에 있어요.</div>
  <div class="bold" style="margin-bottom:6px">체중 차트에 쓸 기록</div>
  <div class="range" style="margin:0 0 6px"><button data-act="bwsrc" data-v="pm" class="${S.settings.bwSrc === 'pm' ? 'on' : ''}">오후만</button><button data-act="bwsrc" data-v="all" class="${S.settings.bwSrc !== 'pm' ? 'on' : ''}">전체</button></div>
  <div class="muted tiny" style="margin-bottom:12px;line-height:1.5">${S.settings.bwSrc === 'pm' ? '심플다이어트의 오후 기록만 써요 (하루에 여러 개면 가장 늦은 값). 오후 기록이 없는 날은 빠져요.' : '하루 첫(아침) 기록을 써요.'}</div>
  <label class="btn light" style="margin-bottom:12px">심플다이어트 CSV 가져오기<input type="file" accept=".csv,text/csv,text/plain" class="f-sdcsv" hidden></label>
  <div class="bold" style="margin-bottom:4px">심플다이어트 연동 (체중 읽기 · 운동 기록 백업)</div>
  <div class="muted tiny" style="line-height:1.5;margin-bottom:8px">선택 사항이에요. 심플다이어트 앱을 이미 쓰는 사람만 필요해요. 체중은 프로필 체중 카드의 ＋ 버튼으로 직접 기록하면 돼요.<br>연동하면 심플다이어트의 체중 기록(records.json)은 읽기만 하고, 운동 기록은 같은 저장소의 workouts.json 한 파일에만 백업해요. 토큰은 이 기기에만 저장되고 백업 파일에도 안 들어가요.</div>
  ${z.token ? `<div class="list-row"><span>상태</span><span class="small" style="text-align:right">${z.err ? `<span style="color:var(--red)">${esc(z.err)}</span>` : last ? `✅ ${fmtShort(last)} ${pad(last.getHours())}:${pad(last.getMinutes())} · ${(z.count || 0).toLocaleString('ko-KR')}개` : '아직 동기화 안 함'}</span></div>
    ${z.lastMsg ? `<div class="muted tiny" style="margin:-4px 0 8px;text-align:right">${esc(z.lastMsg)}</div>` : ''}
    <div class="muted tiny" style="margin:2px 0 8px;text-align:right">운동 기록 백업: ${z.bkErr ? `<span style="color:var(--red)">${esc(z.bkErr)}</span>` : z.bk ? `마지막 ${pad(new Date(z.bk).getHours())}:${pad(new Date(z.bk).getMinutes())}` : '아직 안 함'}</div>
    <button class="btn" data-sd="sync" style="margin-bottom:8px">${sdBusy ? '동기화 중…' : '지금 동기화'}</button>
    <button class="btn gray" data-sd="off">연동 해제 (토큰 삭제)</button>`
  : `<div class="field"><label>GitHub 토큰</label><div class="row"><input class="sd-token" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="github_pat_… 또는 ghp_…" style="flex:1"><button class="pill" data-sd="paste" style="padding:10px 12px;white-space:nowrap">붙여넣기</button></div></div>
    <div class="muted tiny" style="margin:-4px 0 8px">심플다이어트 설정 &gt; 동기화에서 “토큰 복사”를 누른 뒤 여기서 “붙여넣기”를 누르세요.</div>
    <button class="btn" data-sd="connect">연결하고 동기화</button>`}
  <button class="btn light" data-sd="local" style="margin-top:8px">같은 브라우저의 심플다이어트 데이터 읽기</button>
  <div class="muted tiny" style="margin-top:4px">Safari에서 두 앱을 모두 열어 쓸 때만 돼요. 홈 화면 앱끼리는 저장소가 분리돼 있어서 위의 연동을 쓰세요.</div>`;
}
function refreshSdCard() { const c = $('#sdCard'); if (c) { c.innerHTML = sdCardHtml(); bindSdCard(c); } }
function bindSdCard(root) {
  $('.f-sdcsv', root).addEventListener('change', async e => { const file = e.target.files[0]; e.target.value = ''; if (file) importSdCsv(await file.text()); });
  const card = root.id === 'sdCard' ? root : $('#sdCard', root);
  if (card && !card._b) {
    card._b = 1;
    card.addEventListener('click', async e => {
      const b = e.target.closest('[data-sd]'); if (!b) return;
      const op = b.dataset.sd;
      if (op === 'connect') { const t = $('.sd-token', card).value.trim(); if (!t) return toast('토큰을 붙여넣으세요'); sdConnect(t); }
      if (op === 'paste') {
        let t = '';
        try { if (navigator.clipboard && navigator.clipboard.readText) t = (await navigator.clipboard.readText() || '').trim(); } catch (err) { t = ''; }
        if (looksLikeToken(t)) { $('.sd-token', card).value = t; sdConnect(t); }
        else { const i = $('.sd-token', card); i.focus(); toast(t ? '클립보드 내용이 GitHub 토큰이 아니에요' : '클립보드를 읽지 못했어요. 칸을 길게 눌러 직접 붙여넣어 주세요', 3500); }
      }
      if (op === 'sync') sdSync(true);
      if (op === 'off' && confirm('연동을 해제할까요? 이미 가져온 체중 기록은 남아있어요.')) { S.sdsync = { token: '', last: 0, count: 0, err: '' }; save('sdsync', true); refreshSdCard(); }
      if (op === 'local') {
        const list = await SD.readSameOrigin();
        if (!list || !list.length) return toast('이 브라우저에서 심플다이어트 데이터를 찾지 못했어요', 3500);
        const r = mergeSdEntries(list); toast(`같은 브라우저에서 ${list.length}개 읽음 · 새로 ${r.added}개`, 3500); refreshSdCard();
      }
    });
  }
}
function looksLikeToken(t) { return /^(github_pat_|gh[pousr]_)[A-Za-z0-9_]{20,}$/.test(t); }
async function sdConnect(t) { S.sdsync = { ...S.sdsync, token: t, err: '' }; await save('sdsync', true); sdSync(true); scheduleBackup(); loadNext(); }
document.addEventListener('paste', e => {
  if (!e.target.classList || !e.target.classList.contains('sd-token')) return;
  const t = ((e.clipboardData && e.clipboardData.getData('text')) || '').trim();
  if (looksLikeToken(t)) { e.preventDefault(); e.target.value = t; sdConnect(t); }
});
function mergeSdEntries(list) {
  const byDate = new Map(S.bw.map((e, i) => [e.date, i]));
  let added = 0, updated = 0;
  for (const e of list) {
    const i = byDate.get(e.date);
    if (i == null) { S.bw.push(e); byDate.set(e.date, S.bw.length - 1); added++; }
    else if (S.bw[i].kg !== e.kg || S.bw[i].src !== 'sd') { S.bw[i] = e; updated++; }
  }
  S.bw.sort((a, b) => a.date < b.date ? -1 : 1);
  save('bw', true);
  if (TAB === 'profile') render();
  return { added, updated };
}
function importSdCsv(text) {
  try {
    const res = SD.parseCsv(text);
    const r = mergeSdEntries(res.entries);
    const es = res.entries, last = es[es.length - 1];
    openModal(`<div style="text-align:center"><div style="font-size:40px">⚖️</div><h2 style="margin:6px 0">체중 가져오기 완료</h2>
    <div class="card" style="text-align:left;line-height:1.8">파일 행: ${res.rows.toLocaleString('ko-KR')}개 (같은 시각 중복 ${res.rows - es.length - res.bad}개 정리)<br>체중 기록: <b>${es.length.toLocaleString('ko-KR')}</b>개 · 새로 ${r.added.toLocaleString('ko-KR')}개${r.updated ? ` · 갱신 ${r.updated}개` : ''}<br>기간: ${es.length ? fmtShort(pd(es[0].date)) + ' ~ ' + fmtShort(pd(last.date)) : '-'}<br>최근: ${last ? fmtW(last.kg) + ' (' + fmtShort(pd(last.date)) + ' ' + last.date.slice(11, 16) + ')' : '-'}</div>
    <button class="btn" data-close>확인</button></div>`);
    refreshSdCard();
  } catch (e) { toast('가져오기 실패: ' + e.message, 4000); }
}
function workoutsDoc() {
  const byStart = (a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0;
  const notes = o => o.note ? { notes: o.note } : {};
  const setOut = s => ({ w: s.w, r: s.r, done: true, ...(s.type && s.type !== 'n' ? { type: s.type } : {}), ...(s.rpe ? { rpe: s.rpe } : {}), ...(s.dist ? { dist: s.dist } : {}), ...(s.sec ? { sec: s.sec } : {}) });
  const workouts = S.workouts.slice().sort(byStart).map(w => ({ date: w.start.slice(0, 10), start: w.start.slice(11, 16), name: w.name, durationMin: Math.round((w.duration || 0) / 60), ...notes(w),
    exercises: w.exercises.map(e => ({ name: e.name, ...notes(e), sets: e.sets.map(setOut) })) }));
  const bodyweight = S.bw.map(e => ({ date: e.date.slice(0, 10), time: e.date.slice(11, 16), kg: e.kg })).sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : a.date + a.time > b.date + b.time ? 1 : 0));
  return { v: 1, updated: Date.now(), workouts, ...(bodyweight.length ? { bodyweight } : {}) };
}
let backupTimer = 0, backupBusy = false, backupAgain = false;
function scheduleBackup() { if (!S.sdsync.token) return; clearTimeout(backupTimer); backupTimer = setTimeout(backupWorkouts, 3000); }
async function backupWorkouts() {
  const token = S.sdsync.token; if (!token) return;
  if (backupBusy) { backupAgain = true; return; }
  backupBusy = true;
  try { await SD.pushWorkouts(token, workoutsDoc()); S.sdsync = { ...S.sdsync, bk: Date.now(), bkErr: '' }; }
  catch (e) { S.sdsync = { ...S.sdsync, bkErr: e.message }; }
  finally {
    backupBusy = false;
    if (S.sdsync.token) { save('sdsync', true); refreshSdCard(); }
    if (backupAgain) { backupAgain = false; backupWorkouts(); }
  }
}
async function sdSync(manual) {
  const z = S.sdsync; if (!z.token || sdBusy) return;
  sdBusy = true; z.tried = Date.now(); refreshSdCard();
  try {
    const recs = await SD.fetchRemote(z.token);
    const r = SD.applyRecords(S.bw, recs);
    S.bw = r.bw;
    await save('bw', true);
    S.sdsync = { ...S.sdsync, last: Date.now(), count: r.live, err: '', lastMsg: `새로 ${r.added} · 갱신 ${r.updated} · 삭제 ${r.removed}` };
    if (manual) toast(`동기화 완료 · 새로 ${r.added}개, 갱신 ${r.updated}개, 삭제 ${r.removed}개`, 3000);
    if (TAB === 'profile') render();
  } catch (e) {
    S.sdsync = { ...S.sdsync, err: e.message };
    if (manual) toast('동기화 실패: ' + e.message, 4000);
  } finally {
    sdBusy = false; save('sdsync', true); refreshSdCard();
  }
}
