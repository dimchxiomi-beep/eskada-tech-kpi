/** Збережені показники лежать у приватному сховищі Vercel Blob. */
import { put, get } from '@vercel/blob';

const PATH = 'kpi/data.json';

async function readJson(path) {
  const r = await get(path, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return null;
  return JSON.parse(await new Response(r.stream).text());
}

async function writeJson(path, obj) {
  await put(path, JSON.stringify(obj), {
    access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json'
  });
}

export const loadData = () => readJson(PATH);
export const saveData = (data) => writeJson(PATH, data);

/** Помилки за місяць: { "Прізвище Імʼя": кількість замовлень з помилками }. */
const errPath = (month) => 'kpi/errors-' + month + '.json';
export async function loadErrors(month) {
  try { return await readJson(errPath(month)); } catch (e) {
    if (/not.?found|404/i.test(e.message)) return null;
    throw e;
  }
}
export const saveErrors = (month, errors) => writeJson(errPath(month), errors);

/** Позначки (наприклад, що звіт місяця вже надіслано). */
export async function loadMark(name) {
  try { return await readJson('kpi/' + name + '.json'); } catch (e) { return null; }
}
export const saveMark = (name, obj) => writeJson('kpi/' + name + '.json', obj);
