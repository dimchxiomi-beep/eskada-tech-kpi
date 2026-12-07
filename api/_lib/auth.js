/** Перевірка входу Google: підпис токена, домен і список тих, хто може завантажувати дані. */
import { createRemoteJWKSet, jwtVerify } from 'jose';

const JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const list = (v) => String(v || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);

/** Хто завантажує дані й отримує звіт місяця. Можна перевизначити змінною ADMIN_EMAILS у Vercel. */
export function adminEmails() {
  return list(process.env.ADMIN_EMAILS || 'd.voitenko@eskada-m.com,i.khutorianets@eskada-m.com');
}

export async function verify(credential) {
  const { GOOGLE_CLIENT_ID } = process.env;
  if (!GOOGLE_CLIENT_ID) return { status: 500, error: 'Сервер не налаштований: бракує GOOGLE_CLIENT_ID' };
  if (!credential) return { status: 400, error: 'Немає токена входу' };
  let payload;
  try {
    ({ payload } = await jwtVerify(credential, JWKS, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: GOOGLE_CLIENT_ID
    }));
  } catch {
    return { status: 401, error: 'Вхід не підтверджено. Спробуйте увійти ще раз.' };
  }
  const email = String(payload.email || '').toLowerCase();
  const hd = String(payload.hd || '').toLowerCase();
  const domain = String(process.env.ALLOWED_DOMAIN || '').toLowerCase().trim();
  const extra = list(process.env.ALLOWED_EMAILS);
  const okDomain = payload.email_verified && (extra.includes(email) || (domain && (hd === domain || email.endsWith('@' + domain))));
  if (!okDomain) return { status: 403, error: 'Доступ лише для робочих акаунтів Ескади. Увійдіть поштою на домені компанії.' };
  const admins = adminEmails();
  return {
    user: { email: payload.email, name: payload.name || payload.email, picture: payload.picture || '' },
    canUpload: admins.includes(email)
  };
}

export function body(req) {
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
  return b || {};
}
