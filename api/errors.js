/** Відповідальні вписують кількість замовлень з помилками за місяць. */
import { verify, body } from './_lib/auth.js';
import { loadData, saveErrors } from './_lib/store.js';
import { applyErrors, monthKey } from './_lib/quality.js';
import { registerEnabled } from './_lib/register.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Підтримується тільки POST' });
  const b = body(req);
  const a = await verify(b.credential);
  if (a.error) return res.status(a.status).json({ error: a.error });
  if (!a.canUpload) return res.status(403).json({ error: 'Вписувати помилки можуть лише відповідальні за дашборд.' });
  if (registerEnabled()) return res.status(409).json({ error: 'Помилки беруться з реєстру помилок у таблиці Ірини. Вносьте їх туди.' });
  try {
    const data = await loadData();
    if (!data) return res.status(400).json({ error: 'Спершу завантажте вивантаження з 1С' });
    const errors = {};
    data.people.forEach((p) => {
      const v = Math.floor(Number((b.errors || {})[p.name]));
      errors[p.name] = Number.isFinite(v) && v > 0 ? v : 0;
    });
    await saveErrors(monthKey(data), errors);
    return res.status(200).json({ user: a.user, canUpload: true, data: applyErrors(data, errors) });
  } catch (e) {
    return res.status(500).json({ error: 'Не вдалося зберегти: ' + e.message });
  }
}
