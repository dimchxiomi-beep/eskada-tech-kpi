/** Якість = частка закритих задач без помилок. Помилки вписують відповідальні на сайті. */
import { loadErrors } from './store.js';

const r1 = (x) => Math.round(x * 10) / 10;

/** Ключ місяця yyyy-mm з дати «dd.mm.yyyy» кінця періоду. */
export function monthKey(data) {
  const m = /(\d{2})\.(\d{2})\.(\d{4})/.exec((data && data.period && data.period.to) || '');
  return m ? m[3] + '-' + m[2] : null;
}

export function applyErrors(data, errors) {
  if (!data) return data;
  data.qualityMonth = monthKey(data);
  if (!errors) { data.team.quality = null; data.people.forEach((p) => { p.quality = null; p.errors = null; }); return data; }
  let sum = 0;
  data.people.forEach((p) => {
    const e = Math.max(0, Math.min(p.closed, Number(errors[p.name]) || 0));
    sum += e; p.errors = e;
    p.quality = p.closed ? r1((1 - e / p.closed) * 100) : null;
  });
  data.team.quality = data.team.closed ? r1((1 - sum / data.team.closed) * 100) : null;
  return data;
}

export async function withQuality(data) {
  const k = monthKey(data);
  return applyErrors(data, k ? await loadErrors(k) : null);
}
