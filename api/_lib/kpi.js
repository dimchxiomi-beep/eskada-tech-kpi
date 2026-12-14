/**
 * Розбір вивантаження задач з 1С і розрахунок показників.
 * Перенесено з Apps Script без змін у логіці.
 *
 * Розкладка аркуша (колонки з 0):
 *   рядок виконавця:  1 = прізвище
 *   рядок задачі:     1 = "текст, дата постановки, дата виконання", 3 = постановник,
 *                     8 = виконана, 9 = категорія, 11 = план, 12 = факт
 * Незакрита задача має дату виконання 01.01.0001 — вона відкидається.
 *
 * Дати з 1С — київський час. Тут вони лежать як «наївні» дати в UTC:
 * усі порівняння й дні тижня рахуються в UTC, і так вони збігаються з київськими.
 */

export const CONFIG = {
  EXCLUDE: ['Максімова Катерина'],
  WORK_START_H: 8,
  CUTOFF_H: 17,
  SLA_HOURS: 24,
  HOURS_PER_DAY: 7,
  STARS: { silver: 160, gold: 300 }, // хв плану на одне замовлення
  THRESHOLDS: {
    vyrobitok: { cut: 0.85, target: 1.0 },
    sla: { cut: 0.55, target: 0.85 }
  }
};

const MONTHS = ['січень', 'лютий', 'березень', 'квітень', 'травень', 'червень',
  'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень'];
const DT_RE = /(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2}):(\d{2})/g;
const DAY = 86400000;

const D = (y, m, d, h = 0, mi = 0, s = 0) => new Date(Date.UTC(y, m, d, h, mi, s));
const dow = (d) => d.getUTCDay();
const isWeekend = (d) => dow(d) === 0 || dow(d) === 6;
const sod = (d, h = 0) => D(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h);
const addDays = (d, n, h = 0) => D(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n, h);
const p2 = (n) => String(n).padStart(2, '0');
const ddmm = (d) => p2(d.getUTCDate()) + '.' + p2(d.getUTCMonth() + 1);
const ddmmyyyy = (d) => ddmm(d) + '.' + d.getUTCFullYear();
const hm = (d) => p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes());
const ymd = (d) => d.toISOString().slice(0, 10);
const r1 = (x) => Math.round(x * 10) / 10;
const pct = (a, b) => (b ? Math.round(a / b * 100) : 0);
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
function num(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  const n = parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isNaN(n) ? null : n;
}
function median(a) {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function parseDt(s) {
  DT_RE.lastIndex = 0;
  const m = DT_RE.exec(s);
  if (!m || +m[3] < 2000) return null;
  return D(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]);
}
function allDts(s) {
  const out = []; let m;
  DT_RE.lastIndex = 0;
  while ((m = DT_RE.exec(s)) !== null) out.push({ raw: m[0], idx: m.index });
  return out;
}

// ---------- вчасність ----------
function nextWorkdayStart(d) {
  let n = addDays(d, 1, CONFIG.WORK_START_H);
  while (isWeekend(n)) n = addDays(n, 1, CONFIG.WORK_START_H);
  return n;
}
function slaStart(c) {
  if (isWeekend(c) || c.getUTCHours() >= CONFIG.CUTOFF_H) return nextWorkdayStart(c);
  if (c.getUTCHours() < CONFIG.WORK_START_H) return sod(c, CONFIG.WORK_START_H);
  return new Date(c.getTime());
}
function slaDeadline(start) {
  let rem = CONFIG.SLA_HOURS * 3600000, t = new Date(start.getTime());
  for (let i = 0; i < 400; i++) {
    if (isWeekend(t)) { t = addDays(t, 1); continue; }
    const eod = addDays(t, 1), avail = eod - t;
    if (rem <= avail) return new Date(t.getTime() + rem);
    rem -= avail; t = eod;
  }
  return null;
}
function slaHours(created, fin) {
  const s = slaStart(created);
  if (!fin || fin <= s) return 0;
  let t = new Date(s.getTime()), tot = 0;
  for (let i = 0; i < 400 && t < fin; i++) {
    if (isWeekend(t)) { t = addDays(t, 1); continue; }
    let eod = addDays(t, 1);
    if (eod > fin) eod = new Date(fin.getTime());
    tot += eod - t; t = eod;
  }
  return Math.round(tot / 36000) / 100;
}
/** Робочі дні від from (включно) до to (виключно). */
function busDays(from, to) {
  let n = 0, d = sod(from);
  while (d < to) { if (!isWeekend(d)) n++; d = addDays(d, 1); }
  return n;
}
function stepScore(v, t) { return v < t.cut ? 0 : v >= t.target ? 100 : 50; }
function vyrScore(fact, norm) {
  const t = CONFIG.THRESHOLDS.vyrobitok;
  if (fact < t.cut * norm) return 0;
  return fact >= norm ? Math.round(fact / norm * 1000) / 10 : 50;
}

// ---------- розбір ----------
export function parseRows(rows) {
  const tasks = []; let ex = null, period = null;
  const excl = new Set(CONFIG.EXCLUDE);
  for (const r of rows) {
    const c1 = str(r[0]), c2 = str(r[1]), c4 = str(r[3]);
    if (!period && c1.indexOf('Период:') === 0) {
      const m = c1.match(/Период:\s*(\d{2}\.\d{2}\.\d{4})\s*-\s*(\d{2}\.\d{2}\.\d{4})/);
      if (m) period = { from: parseDt(m[1] + ' 00:00:00'), to: parseDt(m[2] + ' 00:00:00') };
    }
    if (c2 && !c4) {
      if (c2 !== 'Исполнитель' && !c2.startsWith('Задача, Дата') && num(c2) === null) ex = c2;
      continue;
    }
    if (!c2 || !c4 || c4 === 'Ответственный' || !ex || excl.has(ex)) continue;
    const ds = allDts(c2);
    if (ds.length < 2) continue;
    const created = parseDt(ds[ds.length - 2].raw), fin = parseDt(ds[ds.length - 1].raw);
    if (!created) continue;
    tasks.push({
      ex, created, fin,
      task: c2.slice(0, ds[ds.length - 2].idx).replace(/[\s,]+$/, ''),
      resp: c4,
      done: str(r[8]) === 'Так',
      cat: str(r[9]),
      plan: num(r[11]) || 0
    });
  }
  if (!period) throw new Error('У файлі немає рядка «Период:». Схоже, це не вивантаження задачника.');
  const head = rows.slice(0, 4).map((r) => str(r[0])).join(' ');
  if (/Виконана\s+Дорівнює\s+"Ні"/.test(head) || (tasks.length && !tasks.some((t) => t.done))) {
    throw new Error('Це вивантаження лише відкритих задач (відбір «Виконана = Ні»), у ньому немає закритих задач, тож показники місяця порахувати не можна. ' +
      'Вивантажте з 1С усі задачі (Виконана: і Так, і Ні) з полем «Дата исполнения», кінець періоду — кінець місяця. Попередні дані на сайті не змінено.');
  }
  if (!rows.some((r) => /Дата исполнения/.test(str(r[1])))) {
    throw new Error('У вивантаженні немає поля «Дата исполнения». Додайте його у звіт 1С і вивантажте ще раз.');
  }
  return { tasks, period };
}

// ---------- розрахунок ----------
export function computeAll(rows, sourceFile, uploadedBy) {
  const { tasks, period } = parseRows(rows);
  const to = period.to;
  const mStart = D(to.getUTCFullYear(), to.getUTCMonth(), 1);
  const mEnd = D(to.getUTCFullYear(), to.getUTCMonth() + 1, 1);
  const wdMonth = busDays(mStart, mEnd);
  const wdDone = Math.max(1, busDays(mStart, addDays(to, 1)));
  const norm = wdMonth * CONFIG.HOURS_PER_DAY;
  const daysLeft = wdMonth - wdDone;

  const closed = [], open = [];
  for (const t of tasks) {
    if (t.done && t.fin) {
      if (t.fin < mStart) continue;
      t.ok = !!(t.fin <= slaDeadline(slaStart(t.created)));
      t.slah = slaHours(t.created, t.fin);
      closed.push(t);
    } else if (!t.done) {
      t.age = busDays(t.created, to) + 1;
      open.push(t);
    }
  }

  const byEx = {}, openByEx = {};
  closed.forEach((t) => {
    const e = byEx[t.ex] || (byEx[t.ex] = { closed: 0, ok: 0, plan: 0, gold: 0, silver: 0 });
    e.closed++; e.plan += t.plan; if (t.ok) e.ok++;
    if (t.plan >= CONFIG.STARS.gold) e.gold++; else if (t.plan >= CONFIG.STARS.silver) e.silver++;
  });
  open.forEach((t) => {
    const e = openByEx[t.ex] || (openByEx[t.ex] = { n: 0, plan: 0 });
    e.n++; e.plan += t.plan;
  });

  const people = Object.keys(byEx).map((name) => {
    const e = byEx[name], hours = e.plan / 60, proj = hours / wdDone * wdMonth;
    const o = openByEx[name] || { n: 0, plan: 0 };
    return {
      name, closed: e.closed, hours: r1(hours), proj: r1(proj), pct: pct(proj, norm),
      vyrScore: vyrScore(proj, norm), sla: r1(e.ok / e.closed * 100),
      pace: Math.round(hours / wdDone * 100) / 100,
      paceNeed: daysLeft > 0 ? Math.round(Math.max(0, norm - hours) / daysLeft * 100) / 100 : 0,
      quality: null, openN: o.n, openHours: r1(o.plan / 60),
      stars: { gold: e.gold, silver: e.silver }
    };
  }).sort((a, b) => b.pct - a.pct);

  const wk = {};
  closed.forEach((t) => {
    const mon = addDays(t.fin, -((dow(t.fin) + 6) % 7)), k = ymd(mon);
    const e = wk[k] || (wk[k] = { n: 0, ok: 0, min: t.fin, max: t.fin });
    e.n++; if (t.ok) e.ok++;
    if (t.fin < e.min) e.min = t.fin;
    if (t.fin > e.max) e.max = t.fin;
  });
  const weeks = Object.keys(wk).sort().map((k) => {
    const e = wk[k];
    return { label: ddmm(e.min) + '–' + ddmm(e.max), n: e.n, sla: r1(e.ok / e.n * 100) };
  });

  const days = [], idx = {};
  for (let d = mStart; d <= to; d = addDays(d, 1)) {
    idx[ymd(d)] = days.length;
    days.push({ date: ddmm(d), dow: dow(d), by: {} });
  }
  closed.forEach((t) => {
    const i = idx[ymd(t.fin)];
    if (i === undefined) return;
    const b = days[i].by[t.ex] || (days[i].by[t.ex] = { n: 0, h: 0 });
    b.n++; b.h += t.plan / 60;
  });
  days.forEach((x) => Object.keys(x.by).forEach((k) => { x.by[k].h = r1(x.by[k].h); }));

  const teamOk = closed.filter((t) => t.ok).length;
  const teamSla = closed.length ? teamOk / closed.length * 100 : 0;
  const teamH = closed.reduce((s, t) => s + t.plan, 0) / 60;
  const teamProj = teamH / wdDone * wdMonth;
  const fund = norm * people.length;
  const now = new Intl.DateTimeFormat('uk-UA', {
    timeZone: 'Europe/Kiev', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
  }).format(new Date()).replace(',', '');

  return {
    generatedAt: now,
    sourceFile, uploadedBy,
    period: {
      from: ddmmyyyy(period.from), to: ddmmyyyy(to),
      month: MONTHS[to.getUTCMonth()] + ' ' + to.getUTCFullYear(),
      wdMonth, wdDone, norm, hoursPerDay: CONFIG.HOURS_PER_DAY
    },
    thresholds: CONFIG.THRESHOLDS,
    team: {
      sla: r1(teamSla), slaScore: stepScore(teamSla / 100, CONFIG.THRESHOLDS.sla),
      closed: closed.length, openN: open.length, hours: r1(teamH), proj: r1(teamProj),
      fund, pct: pct(teamProj, fund), quality: null
    },
    people, weeks, days,
    daily: buildDaily(tasks, period),
    open: open.sort((a, b) => b.age - a.age).map((t, i) => ({
      i: i + 1, ex: t.ex, task: t.task.slice(0, 110), resp: t.resp,
      created: ddmmyyyy(t.created), days: t.age, plan: Math.round(t.plan)
    }))
  };
}

// ---------- щоденний зріз (бачать лише відповідальні) ----------
/** Вік у робочих днях: день постановки не рахується, сьогоднішній рахується. */
const ageWd = (created, day) => busDays(addDays(created, 1), addDays(day, 1));
const bucket = (a) => (a <= 1 ? 0 : a <= 2 ? 1 : a <= 3 ? 2 : 3);

function buildDaily(tasks, period) {
  const to = period.to;
  const todayKyiv = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kiev' }).format(new Date());
  // День, за який рахуємо «закрито / прийшло»: останній повний робочий день
  let ref = to;
  if (ymd(to) === todayKyiv) { ref = addDays(to, -1); while (isWeekend(ref)) ref = addDays(ref, -1); }
  // Вікно «закрито / прийшло»: від початку останнього повного робочого дня до моменту вивантаження
  const prevEnd = ref, refEnd = addDays(to, 1);

  const open = tasks.filter((t) => !t.done);
  const names = [...new Set(tasks.map((t) => t.ex))].sort();
  const people = names.map((ex) => {
    const o = open.filter((t) => t.ex === ex);
    const b = [0, 0, 0, 0], bh = [0, 0, 0, 0];
    o.forEach((t) => { const k = bucket(ageWd(t.created, to)); b[k]++; bh[k] += t.plan / 60; });
    const closedRef = tasks.filter((t) => t.ex === ex && t.done && t.fin && t.fin >= prevEnd && t.fin < refEnd);
    const newRef = tasks.filter((t) => t.ex === ex && t.created >= prevEnd && t.created < refEnd);
    return {
      name: ex, n: o.length, h: r1(o.reduce((s, t) => s + t.plan, 0) / 60), b, bh: bh.map(r1),
      closedN: closedRef.length, closedH: r1(closedRef.reduce((s, t) => s + t.plan, 0) / 60),
      newN: newRef.length, newH: r1(newRef.reduce((s, t) => s + t.plan, 0) / 60)
    };
  }).filter((p) => p.n || p.closedN || p.newN);

  // Черга на кінець кожного дня за останні 14 днів (відновлена з дат постановки й виконання)
  const trend = [];
  for (let d = addDays(to, -13); d <= to; d = addDays(d, 1)) {
    if (d < period.from) continue;
    const end = addDays(d, 1), by = {};
    tasks.forEach((t) => {
      if (t.created >= end) return;
      if (t.done && t.fin && t.fin < end) return;
      if (t.done && !t.fin) return;
      const e = by[t.ex] || (by[t.ex] = { n: 0, h: 0 });
      e.n++; e.h += t.plan / 60;
    });
    Object.keys(by).forEach((k) => { by[k].h = r1(by[k].h); });
    const cl = tasks.filter((t) => t.done && t.fin && t.fin >= d && t.fin < end);
    const nw = tasks.filter((t) => t.created >= d && t.created < end);
    trend.push({ date: ddmm(d), dow: dow(d), by, closedH: r1(cl.reduce((s, t) => s + t.plan, 0) / 60),
      newH: r1(nw.reduce((s, t) => s + t.plan, 0) / 60), closedN: cl.length, newN: nw.length });
  }

  const row = (t, extra) => Object.assign({ ex: t.ex, task: t.task.slice(0, 110), resp: t.resp,
    created: ddmm(t.created) + ' ' + hm(t.created), plan: Math.round(t.plan) }, extra);
  return {
    ref: ddmmyyyy(ref),
    people,
    trend,
    stuck: open.map((t) => ({ t, a: ageWd(t.created, to) })).filter((x) => x.a > 3)
      .sort((x, y) => y.a - x.a).map((x) => row(x.t, { age: x.a })),
    closed: tasks.filter((t) => t.done && t.fin && t.fin >= prevEnd && t.fin < refEnd)
      .sort((a, b) => a.fin - b.fin)
      .map((t) => row(t, { fin: ddmm(t.fin) + ' ' + hm(t.fin), age: ageWd(t.created, t.fin) }))
  };
}
