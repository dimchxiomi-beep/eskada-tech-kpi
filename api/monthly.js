/**
 * Звіт з дашборда на пошту.
 * - Розсилка (адреси й розклад) зберігається на сайті: kpi/mail.json у Vercel Blob. Змінюють її відповідальні в панелі «Дані».
 * - Ручне надсилання: POST з токеном входу, адресати на вибір (лише пошти домену компанії).
 * - Автонадсилання: Vercel Cron щодня викликає GET з Authorization: Bearer CRON_SECRET,
 *   а код вирішує за розкладом: щомісяця (1–3 числа, за минулий місяць), щотижня (понеділок) або вимкнено.
 * Пошта: через Apps Script реєстру (REGISTER_URL + REGISTER_KEY, лист з пошти власника скрипта)
 * або через Resend (RESEND_API_KEY, MAIL_FROM), якщо він налаштований.
 */
import { verify, body, adminEmails } from './_lib/auth.js';
import { loadData, loadMark, saveMark } from './_lib/store.js';
import { withQuality, monthKey } from './_lib/quality.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v) => (v === null || v === undefined ? '—' : String(v).replace('.', ','));
const has = (v) => v !== null && v !== undefined;
const SCHEDULES = ['monthly', 'weekly', 'off'];

/** Дата за київським часом (як локальний Date). */
const kyivNow = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Kyiv' }));

function prevMonthKey() {
  const k = kyivNow();
  const d = new Date(k.getFullYear(), k.getMonth() - 1, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

/** Ключ ISO-тижня, наприклад 2026-W51. */
function weekKey(dt) {
  const d = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const y = d.getUTCFullYear();
  const w = Math.ceil(((d - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
  return y + '-W' + String(w).padStart(2, '0');
}

// ---------- налаштування розсилки ----------
function companyDomain() {
  return String(process.env.ALLOWED_DOMAIN || 'eskada-m.com').toLowerCase().trim();
}

/** Чистить список адрес: лише коректні пошти домену компанії, без повторів. */
function cleanList(list) {
  const dom = '@' + companyDomain();
  const out = [], bad = [];
  (Array.isArray(list) ? list : String(list || '').split(/[,;\s]+/)).forEach((s) => {
    const e = String(s || '').toLowerCase().trim();
    if (!e) return;
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e.endsWith(dom)) { if (!out.includes(e)) out.push(e); }
    else bad.push(e);
  });
  return { out, bad };
}

async function loadSettings() {
  const s = (await loadMark('mail')) || {};
  return {
    recipients: Array.isArray(s.recipients) && s.recipients.length ? s.recipients : adminEmails(),
    schedule: SCHEDULES.includes(s.schedule) ? s.schedule : 'monthly',
    updatedBy: s.updatedBy || '',
    updatedAt: s.updatedAt || ''
  };
}

// ---------- вигляд листа ----------
const C = { ok: '#059669', warn: '#D97706', bad: '#E11D48', ink: '#0F172A', muted: '#6B7280', line: '#E2E4E9', bg: '#F4F5F7', accent: '#6366F1' };
const slaC = (v) => (v >= 85 ? C.ok : v >= 55 ? C.warn : C.bad);
const vyrC = (v) => (v >= 100 ? C.ok : v >= 85 ? C.warn : C.bad);
const qC = (v) => (v >= 99 ? C.ok : v >= 96 ? C.warn : C.bad);

function tile(label, value, color, note) {
  return `<td style="padding:4px;width:25%;vertical-align:top">
<div style="background:#fff;border:1px solid ${C.line};border-radius:10px;padding:12px">
<div style="font-size:11px;font-weight:700;color:${C.muted}">${label}</div>
<div style="font-size:24px;font-weight:800;color:${color || C.ink};margin-top:4px">${value}</div>
${note ? `<div style="font-size:11px;color:${C.muted};margin-top:2px">${note}</div>` : ''}
</div></td>`;
}

function html(d, site) {
  const p = d.period, t = d.team;
  const normNow = Math.round(p.norm * p.wdDone / p.wdMonth * 10) / 10;
  const td = (c, opt = {}) => `<td style="padding:8px 10px;border-bottom:1px solid ${C.line};text-align:${opt.left ? 'left' : 'right'};${opt.color ? 'color:' + opt.color + ';font-weight:700;' : ''}white-space:nowrap">${c}</td>`;
  const th = (c, left) => `<th style="padding:8px 10px;border-bottom:2px solid ${C.line};text-align:${left ? 'left' : 'right'};font-size:11px;color:${C.muted};font-weight:700;white-space:nowrap">${c}</th>`;
  const people = d.people.map((x) => {
    const st = x.stars && (x.stars.gold || x.stars.silver)
      ? (x.stars.gold ? '<span style="color:#B45309">★' + x.stars.gold + '</span> ' : '') + (x.stars.silver ? '<span style="color:#64748B">★' + x.stars.silver + '</span>' : '')
      : '';
    return '<tr>' + td(esc(x.name) + (st ? ' <span style="font-size:12px">' + st + '</span>' : ''), { left: true }) +
      td(fmt(x.hours) + ' год') +
      td(has(x.pct) ? fmt(Math.round(x.pct)) + '%' : '—', { color: has(x.pct) ? vyrC(x.pct) : '' }) +
      td(has(x.quality) ? fmt(x.quality) + '%' : '—', { color: has(x.quality) ? qC(x.quality) : '' }) +
      td(String(x.closed)) + '</tr>';
  }).join('');
  const quality = has(t.quality)
    ? tile('Якість команди', fmt(t.quality) + '%', qC(t.quality), 'поріг 96% → ціль 98%')
    : tile('Якість команди', '—', C.muted, 'не внесено');
  return `<div style="background:${C.bg};padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;color:${C.ink}">
<div style="max-width:680px;margin:0 auto">
<div style="background:#fff;border:1px solid ${C.line};border-radius:12px;padding:16px 18px;margin-bottom:8px">
<div style="font-size:20px;font-weight:800">Дашборд техвідділу · ${esc(p.month)}</div>
<div style="font-size:12px;color:${C.muted};margin-top:4px">Дані до ${esc(p.to)} · пройшло ${p.wdDone} з ${p.wdMonth} робочих днів · норма ${fmt(p.norm)} год на людину</div>
</div>
<table role="presentation" style="width:100%;border-collapse:collapse;margin-bottom:4px"><tr>
${tile('Вчасність команди', fmt(t.sla) + '%', slaC(t.sla), 'поріг 55% → ціль 85%')}
${tile('Виробіток команди', fmt(t.hours) + ' год', vyrC(t.pct), 'норма на сьогодні ' + fmt(normNow) + ' год на людину')}
${quality}
${tile('Закрито задач', String(t.closed), C.ink, 'у роботі ' + t.openN)}
</tr></table>
<div style="background:#fff;border:1px solid ${C.line};border-radius:12px;padding:8px 8px 4px;margin-top:4px">
<div style="font-size:15px;font-weight:800;padding:6px 10px">По людях</div>
<table style="width:100%;border-collapse:collapse;font-size:13px">
<tr>${th('Працівник', true)}${th('Виробіток')}${th('% від норми')}${th('Якість')}${th('Закрито задач')}</tr>
${people}
</table>
<div style="font-size:11px;color:${C.muted};padding:8px 10px">Виробіток: години закритих задач за плановим часом. % від норми: години проти норми на сьогодні (зелений від 100%, жовтий від 85%, червоний нижче).<br>★ жовта: замовлення від 300 хв · ★ сіра: від 160 до 299 хв</div>
</div>
<div style="text-align:center;margin:16px 0 4px">
<a href="${site}" style="display:inline-block;background:${C.accent};color:#fff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:8px">Відкрити дашборд</a>
</div>
</div></div>`;
}

/** Надсилає звіт і повертає, кому він реально пішов. */
async function send(d, to) {
  const site = 'https://' + (process.env.VERCEL_PROJECT_PRODUCTION_URL || 'eskada-tech-kpi.vercel.app');
  const subject = 'Дашборд техвідділу: ' + d.period.month + ', дані до ' + d.period.to;
  const content = html(d, site);
  const key = process.env.RESEND_API_KEY;
  if (key) {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.MAIL_FROM || 'Дашборд техвідділу <onboarding@resend.dev>',
        to, subject, html: content
      })
    });
    if (!r.ok) throw new Error('Resend: ' + r.status + ' ' + (await r.text()).slice(0, 300));
    return to;
  }
  if (process.env.REGISTER_URL) return sendViaScript(to, subject, content);
  throw new Error('Не налаштовано пошту: бракує REGISTER_URL або RESEND_API_KEY у Vercel');
}

/** Пошта через той самий Apps Script, що віддає реєстр: лист іде з пошти власника скрипта, лише на адреси домену компанії. */
async function sendViaScript(to, subject, content) {
  const r = await fetch(process.env.REGISTER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'mail', key: process.env.REGISTER_KEY || '', to, subject, html: content }),
    redirect: 'follow'
  });
  const t = await r.text();
  let j;
  try { j = JSON.parse(t); } catch { throw new Error('Скрипт пошти не відповів (' + r.status + '). Можливо, у скрипті ще немає doPost.'); }
  if (j.error === 'forbidden') throw new Error('Скрипт пошти не прийняв пароль (REGISTER_KEY має збігатися з KEY у скрипті)');
  if (j.error) throw new Error('Скрипт пошти: ' + j.error);
  return j.to || to;
}

/** Що слати сьогодні за розкладом: { mark } або { skip }. */
function cronPlan(s, d) {
  const now = kyivNow();
  if (s.schedule === 'off') return { skip: 'автонадсилання вимкнено' };
  if (s.schedule === 'weekly') {
    if (now.getDay() !== 1) return { skip: 'щотижня: не понеділок' };
    if (!d) return { skip: 'даних немає' };
    return { mark: 'sent-' + weekKey(now) };
  }
  if (now.getDate() > 3) return { skip: 'щомісяця: не 1–3 число' };
  const want = prevMonthKey();
  if (!d || monthKey(d) !== want) return { skip: 'немає даних за ' + want };
  return { mark: 'sent-' + want };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'POST') {           // дії з сайту
      const b = body(req);
      const a = await verify(b.credential);
      if (a.error) return res.status(a.status).json({ error: a.error });
      if (!a.canUpload) return res.status(403).json({ error: 'Розсилкою керують лише відповідальні.' });

      if (b.action === 'settings') return res.status(200).json({ settings: await loadSettings(), domain: companyDomain() });

      if (b.action === 'saveSettings') {
        const { out, bad } = cleanList(b.recipients);
        if (bad.length) return res.status(400).json({ error: 'Можна лише робочі пошти @' + companyDomain() + '. Не підходить: ' + bad.join(', ') });
        if (!out.length) return res.status(400).json({ error: 'Додайте хоча б одну адресу' });
        const schedule = SCHEDULES.includes(b.schedule) ? b.schedule : 'monthly';
        const s = { recipients: out, schedule, updatedBy: a.user.email, updatedAt: new Date().toISOString() };
        await saveMark('mail', s);
        return res.status(200).json({ ok: true, settings: s });
      }

      // надіслати зараз вибраним (або всім зі списку)
      const s = await loadSettings();
      const { out, bad } = cleanList(Array.isArray(b.to) && b.to.length ? b.to : s.recipients);
      if (bad.length) return res.status(400).json({ error: 'Можна лише робочі пошти @' + companyDomain() + '. Не підходить: ' + bad.join(', ') });
      if (!out.length) return res.status(400).json({ error: 'Оберіть, кому надіслати' });
      const d = await withQuality(await loadData());
      if (!d) return res.status(400).json({ error: 'Даних ще немає' });
      const sent = await send(d, out);
      return res.status(200).json({ ok: true, to: sent });
    }

    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.authorization !== 'Bearer ' + secret) return res.status(401).json({ error: 'Не авторизовано' });
    const s = await loadSettings();
    const d = await withQuality(await loadData());
    const plan = cronPlan(s, d);
    if (plan.skip) return res.status(200).json({ skipped: plan.skip });
    if (await loadMark(plan.mark)) return res.status(200).json({ skipped: 'вже надіслано' });
    const sent = await send(d, s.recipients);
    await saveMark(plan.mark, { at: new Date().toISOString(), to: sent });
    return res.status(200).json({ ok: true, mark: plan.mark, to: sent });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
