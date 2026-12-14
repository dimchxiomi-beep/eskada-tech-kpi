// Реєстр помилок → дашборд техвідділу.
// Вставити в таблиці Ірини: Розширення → Apps Script. Розгорнути як вебзастосунок:
// «Виконувати від імені: я», «Хто має доступ: усі». Адресу …/exec і пароль KEY додати у Vercel
// як REGISTER_URL і REGISTER_KEY. Без правильного пароля скрипт нічого не віддає.
const KEY = 'ВПИШИ_СВІЙ_ПАРОЛЬ';

function doGet(e) {
  if (!e || !e.parameter || e.parameter.key !== KEY) return out({ error: 'forbidden' });
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName('Реєстр помилок');
  if (!sh) return out({ error: 'немає аркуша «Реєстр помилок»' });
  const tz = ss.getSpreadsheetTimeZone();
  const n = Math.max(sh.getLastRow() - 1, 1);
  const values = sh.getRange(2, 1, n, 6).getValues().map(function (r) {
    return r.map(function (v) { return v instanceof Date ? Utilities.formatDate(v, tz, 'dd.MM.yyyy') : v; });
  });
  return out({ values: values });
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// Звіт з дашборда на пошту: лист іде з пошти власника скрипта, лише на адреси зі списку MAIL_TO.
const MAIL_TO = ['d.voitenko@eskada-m.com', 'i.khutorianets@eskada-m.com'];

function doPost(e) {
  var b = {};
  try { b = JSON.parse(e.postData.contents); } catch (err) { return out({ error: 'bad request' }); }
  if (b.key !== KEY) return out({ error: 'forbidden' });
  var to = (b.to || []).map(function (s) { return String(s).toLowerCase().trim(); })
    .filter(function (s) { return MAIL_TO.indexOf(s) >= 0; });
  if (!to.length) return out({ error: 'немає дозволених адрес' });
  MailApp.sendEmail({ to: to.join(','), subject: String(b.subject || 'Дашборд техвідділу'), htmlBody: String(b.html || ''), name: 'Дашборд техвідділу' });
  return out({ ok: true, to: to });
}
