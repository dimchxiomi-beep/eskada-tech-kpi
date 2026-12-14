/**
 * Реєстр помилок техвідділу — аркуш «Реєстр помилок» у таблиці Ірини Хуторянець.
 * Колонки: A Дата листа · B № замовлення · C Техменеджер · D Тип помилки · E Причина · F Статус.
 * У якість іде лише статус «Підтверджено». «Спірне» і порожній статус — на розгляді, «Знято» — не рахується.
 *
 * Доступ, варіант 1 (простіший): Apps Script у таблиці Ірини (apps-script/register.gs), розгорнутий як вебзастосунок.
 *   REGISTER_URL       — адреса вебзастосунку (…/exec)
 *   REGISTER_KEY       — пароль, той самий, що в рядку KEY скрипта
 * Доступ, варіант 2: сервісний акаунт Google з правом перегляду таблиці.
 *   GOOGLE_SA_KEY      — JSON-ключ сервісного акаунта (як є або в base64)
 *   QUALITY_SHEET_ID   — id таблиці (необовʼязково, за замовчуванням таблиця Ірини)
 *   QUALITY_TAB        — назва аркуша (необовʼязково, за замовчуванням «Реєстр помилок»)
 * Без REGISTER_URL і GOOGLE_SA_KEY реєстр вимкнений, і якість рахується з помилок, вписаних на сайті.
 */
import { importPKCS8, SignJWT } from 'jose';

const DEFAULT_SHEET = '1TVRnMiSGZlEi8CwtdHQWLoTatvVv3BD0xX8PH1_P02k';
const DEFAULT_TAB = 'Реєстр помилок';

export const registerEnabled = () => !!(process.env.REGISTER_URL || process.env.GOOGLE_SA_KEY);

function saKey() {
  let raw = String(process.env.GOOGLE_SA_KEY || '').trim();
  if (!raw.startsWith('{')) raw = Buffer.from(raw, 'base64').toString('utf8');
  const k = JSON.parse(raw);
  if (!k.client_email || !k.private_key) throw new Error('GOOGLE_SA_KEY без client_email або private_key');
  return k;
}

let cached = null;   // { token, exp }
async function accessToken() {
  if (cached && cached.exp > Date.now() + 60000) return cached.token;
  const k = saKey();
  const key = await importPKCS8(k.private_key.replace(/\\n/g, '\n'), 'RS256');
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/spreadsheets.readonly' })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(k.client_email).setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt(now).setExpirationTime(now + 3600).sign(key);
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('Google не видав доступ: ' + (j.error_description || j.error || r.status));
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.token;
}

/** Імʼя для порівняння: без регістру, зайвих пробілів і різниці в апострофах. */
export const normName = (s) => String(s || '').toLowerCase().replace(/[ʼ'’`]/g, "'").replace(/\s+/g, ' ').trim();

/** Ключ місяця yyyy-mm з дати таблиці: серійне число Google, ISO-дата зі скрипта або текст «dd.mm.yyyy». */
export function rowMonth(v) {
  if (typeof v === 'number' && isFinite(v)) {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
  }
  const t = String(v || '');
  const iso = /^\d{4}-\d{2}-\d{2}T/.test(t) ? new Date(t) : null;
  if (iso && !isNaN(iso)) {
    const d = new Date(iso.getTime() + 12 * 3600000);   // північ за Києвом = 22:00 UTC попереднього дня
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
  }
  const m = /(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(t);
  return m ? m[3] + '-' + m[2].padStart(2, '0') : null;
}

/** Рядки реєстру → { імʼя: { confirmed, pending } } за місяць. */
export function countRows(rows, month) {
  const out = {};
  (rows || []).forEach((r) => {
    if (!r || rowMonth(r[0]) !== month) return;
    const who = normName(r[2]);
    if (!who) return;
    const st = normName(r[5]);
    const e = out[who] || (out[who] = { confirmed: 0, pending: 0 });
    if (st === 'підтверджено') e.confirmed++;
    else if (st !== 'знято') e.pending++;
  });
  return out;
}

async function readViaScript(month) {
  const u = new URL(String(process.env.REGISTER_URL).trim());
  if (process.env.REGISTER_KEY) u.searchParams.set('key', String(process.env.REGISTER_KEY).trim());
  const r = await fetch(u.toString(), { redirect: 'follow' });
  const text = await r.text();
  let j = null;
  try { j = JSON.parse(text); } catch (e) { /* не JSON */ }
  if (!r.ok || !j) throw new Error('скрипт реєстру не відповів (перевірте, що вебзастосунок розгорнуто з доступом «Усі»): ' + r.status);
  if (j.error) throw new Error(j.error === 'forbidden'
    ? 'скрипт реєстру не прийняв пароль (REGISTER_KEY має збігатися з KEY у скрипті)'
    : 'скрипт реєстру: ' + j.error);
  return countRows(j.values, month);
}

export async function readRegister(month) {
  if (process.env.REGISTER_URL) return readViaScript(month);
  const id = process.env.QUALITY_SHEET_ID || DEFAULT_SHEET;
  const tab = process.env.QUALITY_TAB || DEFAULT_TAB;
  const range = encodeURIComponent("'" + tab + "'!A2:F");
  const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + id + '/values/' + range +
    '?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER';
  const r = await fetch(url, { headers: { Authorization: 'Bearer ' + (await accessToken()) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = (j.error && j.error.message) || String(r.status);
    throw new Error(r.status === 403 || r.status === 404
      ? 'немає доступу до таблиці з реєстром (поділіться нею з сервісним акаунтом): ' + msg
      : msg);
  }
  return countRows(j.values, month);
}
