/** Приймає вивантаження з 1С (.xls/.xlsx), рахує показники й зберігає їх. */
import * as XLSX from 'xlsx';
import { verify, body } from './_lib/auth.js';
import { computeAll } from './_lib/kpi.js';
import { saveData } from './_lib/store.js';
import { withQuality } from './_lib/quality.js';

export const config = { api: { bodyParser: { sizeLimit: '4mb' } } };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Підтримується тільки POST' });
  const b = body(req);
  const a = await verify(b.credential);
  if (a.error) return res.status(a.status).json({ error: a.error });
  if (!a.canUpload) return res.status(403).json({ error: 'Завантажувати дані можуть лише відповідальні за дашборд.' });
  if (!b.file) return res.status(400).json({ error: 'Файл не отримано' });

  let data;
  try {
    const wb = XLSX.read(Buffer.from(b.file, 'base64'), { type: 'buffer' });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
    data = computeAll(rows, String(b.name || 'вивантаження').slice(0, 120), a.user.email);
  } catch (e) {
    return res.status(422).json({ error: e.message || 'Не вдалося прочитати файл' });
  }
  try { await saveData(data); } catch (e) {
    return res.status(500).json({ error: 'Не вдалося зберегти: ' + e.message });
  }
  try { await withQuality(data); } catch (e) { /* якість не критична для завантаження */ }
  return res.status(200).json({ user: a.user, canUpload: true, data });
}
