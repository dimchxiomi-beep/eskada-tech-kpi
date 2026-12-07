/** Віддає показники тим, хто увійшов робочим акаунтом Google. */
import { verify, body } from './_lib/auth.js';
import { loadData } from './_lib/store.js';
import { withQuality } from './_lib/quality.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Підтримується тільки POST' });
  const a = await verify(body(req).credential);
  if (a.error) return res.status(a.status).json({ error: a.error });
  let data = null, storeError = '';
  try { data = await withQuality(await loadData()); } catch (e) {
    storeError = /credentials|token/i.test(e.message)
      ? 'Сховище Vercel Blob не підключене до проєкту. Vercel → Storage → Blob → Connect Project, потім Redeploy.'
      : 'Сховище даних недоступне: ' + e.message;
  }
  if (data && !a.canUpload) delete data.daily;   // щоденний зріз — лише відповідальним
  return res.status(200).json({ user: a.user, canUpload: a.canUpload, data, storeError });
}
