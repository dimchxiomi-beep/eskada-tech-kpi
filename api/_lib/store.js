/** Збережені показники лежать у приватному сховищі Vercel Blob одним файлом. */
import { put, get } from '@vercel/blob';

const PATH = 'kpi/data.json';

export async function loadData() {
  const r = await get(PATH, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return null;
  return JSON.parse(await new Response(r.stream).text());
}

export async function saveData(data) {
  await put(PATH, JSON.stringify(data), {
    access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json'
  });
}
