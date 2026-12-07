/**
 * Звіт місяця на пошту відповідальним.
 * Vercel Cron викликає GET 1-го числа (vercel.json) з заголовком Authorization: Bearer CRON_SECRET.
 * Відповідальний може надіслати звіт вручну з сайту (POST з токеном входу).
 * Пошта йде через Resend: змінні RESEND_API_KEY і MAIL_FROM.
 */
import { verify, body, adminEmails } from './_lib/auth.js';
import { loadData, loadMark, saveMark } from './_lib/store.js';
import { withQuality, monthKey } from './_lib/quality.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (v) => (v === null || v === undefined ? '—' : String(v).replace('.', ','));

/** Ключ попереднього місяця за київським часом. */
function prevMonthKey() {
  const k = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Kyiv' }));
  const d = new Date(k.getFullYear(), k.getMonth() - 1, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}

function html(d, site) {
  const p = d.period, t = d.team;
  const row = (cells, th) => '<tr>' + cells.map((c, i) =>
    `<${th ? 'th' : 'td'} style="padding:6px 10px;border-bottom:1px solid #e5e5e5;text-align:${i ? 'right' : 'left'}">${c}</${th ? 'th' : 'td'}>`).join('') + '</tr>';
  const people = d.people.map((x) => row([
    esc(x.name), fmt(x.pct) + '%', fmt(x.sla) + '%', x.quality === null || x.quality === undefined ? '—' : fmt(x.quality) + '%',
    x.closed + ' · ' + fmt(x.hours) + ' год',
    (x.stars ? '★' + (x.stars.gold || 0) + ' / ☆' + (x.stars.silver || 0) : '')
  ])).join('');
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">
<h2 style="margin:0 0 4px">Дашборд техвідділу: ${esc(p.month)}</h2>
<p style="color:#666;margin:0 0 14px">Дані до ${esc(p.to)} · ${p.wdDone} з ${p.wdMonth} робочих днів · норма ${fmt(p.norm)} год на людину</p>
<table style="border-collapse:collapse;margin-bottom:16px">
${row(['Вчасність команди', fmt(t.sla) + '%'])}
${row(['Виробіток команди', fmt(t.pct) + '%'])}
${row(['Якість команди', t.quality === null || t.quality === undefined ? 'не внесено' : fmt(t.quality) + '%'])}
${row(['Закрито задач', t.closed + ' · ' + fmt(t.hours) + ' год'])}
${row(['У роботі на кінець', String(t.openN)])}
</table>
<table style="border-collapse:collapse">
${row(['Працівник', 'Виробіток', 'Вчасність', 'Якість', 'Закрито', 'Зірочки ★300 / ☆160'], true)}
${people}
</table>
<p style="margin-top:16px"><a href="${site}">Відкрити дашборд</a></p>
</div>`;
}

async function send(d, to) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('Не налаштовано пошту: бракує RESEND_API_KEY у Vercel');
  const site = 'https://' + (process.env.VERCEL_PROJECT_PRODUCTION_URL || 'eskada-tech-kpi.vercel.app');
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.MAIL_FROM || 'Дашборд техвідділу <onboarding@resend.dev>',
      to, subject: 'Дашборд техвідділу: підсумок, ' + d.period.month, html: html(d, site)
    })
  });
  if (!r.ok) throw new Error('Resend: ' + r.status + ' ' + (await r.text()).slice(0, 300));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const to = adminEmails();
  try {
    if (req.method === 'POST') {           // ручне надсилання з сайту
      const a = await verify(body(req).credential);
      if (a.error) return res.status(a.status).json({ error: a.error });
      if (!a.canUpload) return res.status(403).json({ error: 'Надсилати звіт можуть лише відповідальні.' });
      const d = await withQuality(await loadData());
      if (!d) return res.status(400).json({ error: 'Даних ще немає' });
      await send(d, to);
      return res.status(200).json({ ok: true, to });
    }
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.authorization !== 'Bearer ' + secret) return res.status(401).json({ error: 'Не авторизовано' });
    const d = await withQuality(await loadData());
    const want = prevMonthKey();
    if (!d || monthKey(d) !== want) return res.status(200).json({ skipped: 'немає даних за ' + want });
    if (await loadMark('sent-' + want)) return res.status(200).json({ skipped: 'вже надіслано' });
    await send(d, to);
    await saveMark('sent-' + want, { at: new Date().toISOString(), to });
    return res.status(200).json({ ok: true, month: want, to });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
