/**
 * Якість = частка закритих задач без помилок: 1 − помилки ÷ закриті задачі.
 * Помилки беруться з реєстру помилок у Google Таблиці (див. register.js).
 * Якщо реєстр не підключений або недоступний — з помилок, вписаних відповідальними на сайті.
 */
import { loadErrors } from './store.js';
import { registerEnabled, readRegister, normName } from './register.js';

const r1 = (x) => Math.round(x * 10) / 10;

/** Ключ місяця yyyy-mm з дати «dd.mm.yyyy» кінця періоду. */
export function monthKey(data) {
  const m = /(\d{2})\.(\d{2})\.(\d{4})/.exec((data && data.period && data.period.to) || '');
  return m ? m[3] + '-' + m[2] : null;
}

/** errors: { імʼя: кількість } або { імʼя: { confirmed, pending } }. */
export function applyErrors(data, errors) {
  if (!data) return data;
  data.qualityMonth = monthKey(data);
  errors = errors || {};   // не внесено = помилок немає
  const byNorm = {};
  Object.keys(errors).forEach((k) => { byNorm[normName(k)] = errors[k]; });
  let sum = 0;
  data.people.forEach((p) => {
    const v = byNorm[normName(p.name)];
    const n = v && typeof v === 'object' ? v.confirmed : v;
    const e = Math.max(0, Math.min(p.closed, Number(n) || 0));
    sum += e; p.errors = e;
    p.errorsPending = v && typeof v === 'object' ? v.pending || 0 : 0;
    p.quality = p.closed ? r1((1 - e / p.closed) * 100) : null;
  });
  data.team.quality = data.team.closed ? r1((1 - sum / data.team.closed) * 100) : null;
  return data;
}

export async function withQuality(data) {
  const k = monthKey(data);
  if (!data || !k) return applyErrors(data, null);
  if (registerEnabled()) {
    try {
      const reg = await readRegister(k);
      data.qualitySource = 'register';
      return applyErrors(data, reg);
    } catch (e) {
      data.qualityNote = 'Реєстр помилок недоступний, якість з помилок, вписаних на сайті: ' + e.message;
    }
  }
  data.qualitySource = 'manual';
  return applyErrors(data, await loadErrors(k));
}
