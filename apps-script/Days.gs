/**
 * Виконано по днях: скільки планових годин і задач закрила кожна людина в кожен день місяця.
 * Використовується вкладкою «Виконано».
 */
function buildDays_(closed, from, to) {
  var days = [], idx = {};
  for (var d = new Date(from); d <= to; d.setDate(d.getDate() + 1)) {
    idx[fdt_(d, 'yyyy-MM-dd')] = days.length;
    days.push({ date: fdt_(d, 'dd.MM'), dow: d.getDay(), by: {} });
  }
  closed.forEach(function (t) {
    var i = idx[fdt_(t.fin, 'yyyy-MM-dd')];
    if (i === undefined) return;
    var b = days[i].by[t.ex] || (days[i].by[t.ex] = { n: 0, h: 0 });
    b.n++; b.h += t.plan / 60;
  });
  days.forEach(function (x) {
    Object.keys(x.by).forEach(function (k) { x.by[k].h = r1_(x.by[k].h); });
  });
  return days;
}
