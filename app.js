/* Дашборд техвідділу. Вхід через Google, дані — з /api/data. */
(function () {
  'use strict';

  var CLIENT_ID = '';
  var state = { data: null, doneWho: '', workWho: '' };
  var COLORS = ['#6366F1', '#F59E0B', '#10B981', '#8B5CF6', '#0EA5E9', '#EC4899'];

  // ---------- дрібні помічники ----------
  var $ = function (id) { return document.getElementById(id); };
  var nf = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 });
  function fmt(v) {
    if (v === null || v === undefined || v === '') return '—';
    return typeof v === 'number' ? nf.format(v) : String(v);
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function slaClass(v) { return v >= 85 ? 'ok' : v >= 55 ? 'warn' : 'bad'; }
  function vyrClass(v) { return v >= 100 ? 'ok' : v >= 85 ? 'warn' : 'bad'; }
  function qClass(v) { return v >= 99 ? 'ok' : v >= 96 ? 'warn' : 'bad'; }

  // ---------- вхід ----------
  function showError(msg) { $('gateErr').textContent = msg || ''; }

  function onCredential(resp) {
    showError('');
    fetch('/api/data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: resp.credential })
    }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, j: j }; });
    }).then(function (res) {
      if (!res.ok) { showError(res.j.error || 'Не вдалося увійти'); return; }
      try { sessionStorage.setItem('kpi_cred', resp.credential); } catch (e) { /* приватне вікно */ }
      start(res.j);
    }).catch(function (e) { showError('Мережа недоступна: ' + e.message); });
  }

  function initGsi() {
    if (!CLIENT_ID) {
      fetch('/api/config').then(function (r) { return r.json(); }).then(function (c) {
        CLIENT_ID = c.clientId || '';
        if (!CLIENT_ID) { showError('Вхід не налаштований: у Vercel бракує GOOGLE_CLIENT_ID.'); return; }
        initGsi();
      }).catch(function () { showError('Не вдалося прочитати налаштування входу.'); });
      return;
    }
    if (!window.google || !google.accounts || !google.accounts.id) { setTimeout(initGsi, 150); return; }
    google.accounts.id.initialize({ client_id: CLIENT_ID, callback: onCredential, auto_select: true });
    google.accounts.id.renderButton($('gsi'), {
      theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', locale: 'uk'
    });
    google.accounts.id.prompt();
  }

  function signOut() {
    try { sessionStorage.removeItem('kpi_cred'); } catch (e) {}
    if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
    location.reload();
  }

  // спроба тихо відновити сесію
  function resume() {
    var c = null;
    try { c = sessionStorage.getItem('kpi_cred'); } catch (e) {}
    if (!c) return false;
    fetch('/api/data', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: c })
    }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j) start(j); else initGsi(); })
      .catch(function () { initGsi(); });
    return true;
  }

  // ---------- завантаження вивантаження ----------
  function cred() { try { return sessionStorage.getItem('kpi_cred'); } catch (e) { return null; } }

  function upload(file) {
    var st = $('upState');
    if (!file) return;
    if (!/\.(xls|xlsx)$/i.test(file.name)) { st.textContent = 'Потрібен файл .xls або .xlsx'; return; }
    st.textContent = 'Рахую…';
    var fr = new FileReader();
    fr.onload = function () {
      var b64 = String(fr.result).split(',')[1] || '';
      fetch('/api/upload', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: cred(), name: file.name, file: b64 })
      }).then(function (r) {
        return r.json().then(function (j) { return { ok: r.ok, j: j }; });
      }).then(function (res) {
        if (!res.ok) { st.textContent = res.j.error || 'Не вдалося завантажити'; return; }
        st.textContent = 'Оновлено';
        state.data = res.j.data; render();
      }).catch(function (e) { st.textContent = 'Мережа недоступна: ' + e.message; });
    };
    fr.readAsDataURL(file);
  }

  function drawErrs(d) {
    $('errs').hidden = !state.canUpload || d.qualitySource === 'register';
    if (state.canUpload && d.qualityNote) $('upState').textContent = d.qualityNote;
    if ($('errs').hidden) return;
    var box = $('errsRows'); box.replaceChildren();
    d.people.forEach(function (p) {
      var l = el('label', '', p.name + ' (' + p.closed + ')');
      var i = document.createElement('input');
      i.type = 'number'; i.min = '0'; i.max = String(p.closed); i.step = '1';
      i.value = p.errors ? String(p.errors) : '0'; i.dataset.name = p.name;
      l.appendChild(i); box.appendChild(l);
    });
  }

  function saveErrors() {
    var st = $('errsState'), errors = {};
    $('errsRows').querySelectorAll('input').forEach(function (i) { errors[i.dataset.name] = Number(i.value) || 0; });
    st.textContent = 'Зберігаю…';
    fetch('/api/errors', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: cred(), errors: errors })
    }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok, j: j }; });
    }).then(function (res) {
      if (!res.ok) { st.textContent = res.j.error || 'Не вдалося зберегти'; return; }
      state.data = res.j.data; render(); $('errsState').textContent = 'Збережено';
    }).catch(function (e) { st.textContent = 'Мережа недоступна: ' + e.message; });
  }

  // ---------- розсилка звіту ----------
  var mail = { list: [], schedule: 'monthly', loaded: false, off: {} };

  function mailPost(payload) {
    payload.credential = cred();
    return fetch('/api/monthly', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); });
  }

  function drawMail() {
    var box = $('mailList'); box.replaceChildren();
    if (!mail.list.length) box.appendChild(el('p', 'errs-h', 'Список порожній. Додайте адресу.'));
    mail.list.forEach(function (e, i) {
      var row = el('label', 'mail-row');
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !mail.off[e]; cb.value = e;
      cb.onchange = function () { mail.off[e] = !this.checked; };
      row.appendChild(cb); row.appendChild(el('span', '', e));
      var x = el('button', 'x', '×'); x.type = 'button'; x.title = 'Прибрати з розсилки';
      x.onclick = function (ev) { ev.preventDefault(); ev.stopPropagation(); mail.list.splice(i, 1); drawMail(); $('mailState').textContent = 'Не збережено'; };
      row.appendChild(x); box.appendChild(row);
    });
    $('mailSch').value = mail.schedule;
  }

  function initMail() {
    var st = $('mailState');
    $('mail').addEventListener('toggle', function () {
      if (!this.open || mail.loaded) return;
      st.textContent = 'Завантажую…';
      mailPost({ action: 'settings' }).then(function (res) {
        if (!res.ok) { st.textContent = res.j.error || 'Не вдалося завантажити'; return; }
        mail.list = res.j.settings.recipients.slice(); mail.schedule = res.j.settings.schedule; mail.loaded = true;
        st.textContent = ''; drawMail();
      }).catch(function (e) { st.textContent = 'Мережа недоступна: ' + e.message; });
    });
    function add() {
      var v = $('mailNew').value.trim().toLowerCase();
      if (!v) return;
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { st.textContent = 'Це не схоже на пошту'; return; }
      if (mail.list.indexOf(v) < 0) mail.list.push(v);
      $('mailNew').value = ''; drawMail(); st.textContent = 'Не збережено';
    }
    $('mailAdd').onclick = add;
    $('mailNew').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); add(); } };
    $('mailSch').onchange = function () { mail.schedule = this.value; st.textContent = 'Не збережено'; };
    $('mailSave').onclick = function () {
      st.textContent = 'Зберігаю…';
      mailPost({ action: 'saveSettings', recipients: mail.list, schedule: mail.schedule }).then(function (res) {
        if (!res.ok) { st.textContent = res.j.error || 'Не вдалося зберегти'; return; }
        mail.list = res.j.settings.recipients.slice(); drawMail(); st.textContent = 'Розсилку збережено';
      }).catch(function (e) { st.textContent = 'Мережа недоступна: ' + e.message; });
    };
    $('mailSend').onclick = function () {
      var to = []; $('mailList').querySelectorAll('input:checked').forEach(function (c) { to.push(c.value); });
      if (!to.length) { st.textContent = 'Позначте, кому надіслати'; return; }
      st.textContent = 'Надсилаю…';
      mailPost({ to: to }).then(function (res) {
        st.textContent = res.ok ? 'Звіт надіслано: ' + res.j.to.join(', ') : (res.j.error || 'Не вдалося надіслати');
      }).catch(function (e) { st.textContent = 'Мережа недоступна: ' + e.message; });
    };
  }

  // ---------- малювання ----------
  function start(payload) {
    state.data = payload.data;
    $('gate').hidden = true;
    $('app').hidden = false;
    var u = payload.user || {};
    $('uname').textContent = u.name || u.email || '';
    if (u.picture) { $('ava').src = u.picture; $('ava').hidden = false; }
    $('up').hidden = !payload.canUpload;
    if (payload.storeError) $('upState').textContent = payload.storeError;
    state.storeError = payload.storeError || '';
    $('upFile').onchange = function () { upload(this.files[0]); this.value = ''; };
    $('errsSave').onclick = saveErrors;
    initMail();
    state.canUpload = !!payload.canUpload;
    render();
    initTabs();
  }

  function render() {
    var d = state.data;
    $('empty').hidden = !!d;
    $('tabsBox').hidden = !d;
    if (!d) {
      $('meta').textContent = state.storeError || 'Даних ще немає';
      return;
    }
    var p = d.period;
    $('meta').textContent = p.month + ', дані до ' + p.to +
      ' · пройшло ' + p.wdDone + ' з ' + p.wdMonth + ' робочих днів · норма ' + fmt(p.norm) + ' год на людину';
    $('upd').textContent = d.generatedAt ? 'Дані завантажено ' + d.generatedAt + ' (Київ)' +
      (d.uploadedBy ? ' · ' + String(d.uploadedBy).split('@')[0] : '') : '';
    $('upd').hidden = !d.generatedAt;
    $('src').textContent = 'Оновлено ' + d.generatedAt + ' · файл: ' + (d.sourceFile || '—') +
      (d.uploadedBy ? ' · завантажив ' + d.uploadedBy : '');

    drawTiles(d); drawCards(d); drawWeeks(d);
    fillWho($('workWho'), d, 'workWho');
    drawDonePills(d); drawDone(); drawWork();
    drawErrs(d);
    $('tab-daily').hidden = !d.daily;
    if (d.daily) drawDaily(d);
  }

  function tile(label, value, cls, note) {
    var t = el('div', 'tile');
    t.appendChild(el('span', 'tile-l', label));
    t.appendChild(el('strong', 'big' + (cls ? ' ' + cls : ''), value));
    if (note) t.appendChild(el('span', 'tile-n', note));
    return t;
  }

  function drawTiles(d) {
    var box = $('tiles'); box.replaceChildren();
    box.appendChild(tile('Вчасність команди', fmt(d.team.sla) + '%', slaClass(d.team.sla), 'поріг 55% → ціль 85%'));
    box.appendChild(tile('Виробіток команди', fmt(d.team.pct) + '%', vyrClass(d.team.pct)));
    if (d.team.quality !== null && d.team.quality !== undefined) {
      box.appendChild(tile('Якість команди', fmt(d.team.quality) + '%', qClass(d.team.quality), 'без помилок · поріг 96% → ціль 98%'));
    }
    box.appendChild(tile('Закрито за місяць', fmt(d.team.closed), '', fmt(d.team.hours) + ' планових годин'));
    var openH = Math.round(d.people.reduce(function (a, p) { return a + (p.openHours || 0); }, 0) * 10) / 10;
    box.appendChild(tile('Зараз у роботі', fmt(d.team.openN) + ' · ' + fmt(openH) + ' год', '', 'незакритих задач і їх планових годин на кінець періоду'));
  }

  function drawCards(d) {
    var box = $('cards'); box.replaceChildren();
    var MAX = 130;
    d.people.forEach(function (p) {
      var c = el('div', 'card');

      var top = el('div', 'card-top');
      var nm = el('div', 'nm', p.name);
      if (p.stars && (p.stars.gold || p.stars.silver)) {
        var st = el('div', 'stars');
        if (p.stars.gold) { var g = el('span', 'star gold', '★ ' + p.stars.gold); g.title = 'Замовлень від 300 хв: ' + p.stars.gold; st.appendChild(g); }
        if (p.stars.silver) { var sv = el('span', 'star silver', '★ ' + p.stars.silver); sv.title = 'Замовлень від 160 до 299 хв: ' + p.stars.silver; st.appendChild(sv); }
        nm.appendChild(st);
      }
      top.appendChild(nm);
      top.appendChild(el('div', 'pc ' + vyrClass(p.pct), fmt(p.pct) + '%'));
      c.appendChild(top);

      var scale = el('div', 'scale'), ticks = el('div', 'ticks');
      [85, 100].forEach(function (at) {
        var line = el('div', 'tickline'); line.style.left = (at / MAX * 100) + '%'; scale.appendChild(line);
        var lab = el('div', 'tick', at + '%'); lab.dataset.at = String(at);
        lab.style.left = (at / MAX * 100) + '%'; ticks.appendChild(lab);
      });
      var fill = el('div', 'fill');
      fill.style.width = Math.max(0, Math.min(100, p.pct / MAX * 100)) + '%';
      fill.style.background = 'var(--' + vyrClass(p.pct) + ')';
      scale.appendChild(fill);
      c.appendChild(scale); c.appendChild(ticks);

      var rows = el('div', 'rows');
      function line(label, value, cls) {
        var r = el('div', 'row');
        r.appendChild(el('span', '', label));
        r.appendChild(el('span', cls || '', value));
        rows.appendChild(r);
      }
      if (p.quality !== null && p.quality !== undefined) line('Якість', fmt(p.quality) + '%' + (p.errors ? ' · ' + p.errors + ' з помилкою' : '') + (p.errorsPending ? ' · ' + p.errorsPending + ' на розгляді' : ''), qClass(p.quality));
      line('Закрито', fmt(p.closed) + ' задач · ' + fmt(p.hours) + ' год');
      line('Темп', fmt(p.pace) + ' год/день');
      if (p.paceNeed >= 7) line('Треба до норми', fmt(p.paceNeed) + ' год/день');
      line('У роботі', fmt(p.openN) + ' задач · ' + fmt(p.openHours) + ' год');
      c.appendChild(rows);
      box.appendChild(c);
    });
  }

  function drawWeeks(d) {
    var box = $('weeks'); box.replaceChildren();
    if (!d.weeks.length) { box.appendChild(el('p', 'empty', 'Немає закритих задач')); return; }
    var W = Math.max(280, box.clientWidth - 32), H = 210, m = { t: 22, r: 10, b: 34, l: 40 };
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Вчасність закритих задач по тижнях у відсотках, з порогом 55 відсотків');
    function mk(t, a) { var n = document.createElementNS(NS, t); for (var k in a) n.setAttribute(k, a[k]); return n; }
    function txt(x, y, s, anchor, fill, size) {
      var n = mk('text', { x: x, y: y, 'text-anchor': anchor || 'middle', fill: fill || 'var(--muted)',
        'font-size': size || 11, 'font-family': 'var(--sans)' });
      n.textContent = s; return n;
    }
    var y = function (v) { return H - m.b - (v / 100) * (H - m.b - m.t); };
    [0, 25, 50, 75, 100].forEach(function (v) {
      svg.appendChild(mk('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: 'var(--grid)' }));
      svg.appendChild(txt(m.l - 7, y(v) + 4, v + '%', 'end'));
    });
    svg.appendChild(mk('line', { x1: m.l, x2: W - m.r, y1: y(55), y2: y(55),
      stroke: 'var(--muted)', 'stroke-dasharray': '3 3' }));
    svg.appendChild(txt(W - m.r, y(55) - 5, 'поріг 55%', 'end'));

    var n = d.weeks.length, band = (W - m.l - m.r) / n, bw = Math.min(90, band * 0.56);
    d.weeks.forEach(function (w, i) {
      var cx = m.l + band * (i + 0.5);
      svg.appendChild(mk('rect', { x: cx - bw / 2, y: y(w.sla), width: bw,
        height: Math.max(1, y(0) - y(w.sla)), rx: 3, fill: 'var(--' + slaClass(w.sla) + ')' }));
      svg.appendChild(txt(cx, y(w.sla) - 6, fmt(w.sla) + '%', 'middle', 'var(--fg)', 11));
      svg.appendChild(txt(cx, H - m.b + 15, w.label));
      svg.appendChild(txt(cx, H - m.b + 28, w.n + ' зад.'));
    });
    box.appendChild(svg);
  }

  function fillRows(tb, rows, cols, emptyText) {
    tb.replaceChildren();
    if (!rows.length) {
      var tr = el('tr'), td = el('td', 'empty', emptyText);
      td.colSpan = cols.length; tr.appendChild(td); tb.appendChild(tr); return;
    }
    rows.forEach(function (r) {
      var tr = el('tr');
      cols.forEach(function (c) { tr.appendChild(el('td', c[1] || '', fmt(r[c[0]]))); });
      tb.appendChild(tr);
    });
  }

  function fillWho(sel, d, key) {
    sel.replaceChildren();
    var all = el('option', '', 'Усі'); all.value = ''; sel.appendChild(all);
    d.people.forEach(function (p) {
      var o = el('option', '', p.name); o.value = p.name; sel.appendChild(o);
    });
    sel.value = state[key] || '';
    sel.onchange = function () { state[key] = sel.value; drawWork(); };
  }

  function pick(rows, who) { return who ? rows.filter(function (r) { return r.ex === who; }) : rows; }

  // ---------- виконано по днях ----------
  function names(d) { return d.people.map(function (p) { return p.name; }); }
  function short(n) { return String(n).split(' ')[0]; }

  function drawDonePills(d) {
    var box = $('doneWho'); box.replaceChildren();
    var opts = [['', 'Відділ']].concat(names(d).map(function (n) { return [n, short(n)]; }));
    opts.forEach(function (o, i) {
      var b = el('button', 'pill'); b.type = 'button';
      if (i > 0) { var sw = el('i'); sw.style.background = COLORS[(i - 1) % COLORS.length]; b.appendChild(sw); }
      b.appendChild(document.createTextNode(o[1]));
      b.setAttribute('aria-pressed', state.doneWho === o[0] ? 'true' : 'false');
      b.onclick = function () { state.doneWho = o[0]; drawDonePills(d); drawDone(); };
      box.appendChild(b);
    });
  }

  function drawDone() {
    var d = state.data, chart = $('doneChart'), ax = $('doneAx'), leg = $('doneLeg');
    chart.replaceChildren(); ax.replaceChildren(); leg.replaceChildren();
    var days = d.days || [];
    var all = names(d), who = state.doneWho ? [state.doneWho] : all;
    var col = function (n) { return COLORS[all.indexOf(n) % COLORS.length]; };
    var hp = (d.period && d.period.hoursPerDay) || 7, norm = hp * who.length;

    var tot = days.map(function (x) {
      var h = 0, n = 0;
      who.forEach(function (w) { var b = x.by[w]; if (b) { h += b.h; n += b.n; } });
      return { h: h, n: n };
    });
    var H = tot.reduce(function (s, t) { return s + t.h; }, 0);
    var N = tot.reduce(function (s, t) { return s + t.n; }, 0);
    var weH = days.reduce(function (s, x, i) { return s + (x.dow % 6 ? 0 : tot[i].h); }, 0);
    var wdDone = (d.period && d.period.wdDone) || 1;

    var tb = $('doneTiles'); tb.replaceChildren();
    tb.appendChild(tile('Виконано', fmt(H) + ' год', '', fmt(N) + ' задач'));
    tb.appendChild(tile('В середньому', fmt((H - weH) / wdDone) + ' год', '', 'за робочий день, норма ' + fmt(norm)));
    tb.appendChild(tile('Задач за день', fmt(N / wdDone), '', 'у середньому за робочий день'));
    if (weH > 0) tb.appendChild(tile('У вихідні', fmt(weH) + ' год', 'warn', 'закрито в суботу й неділю'));

    if (!days.length) { chart.appendChild(el('p', 'empty', 'Немає даних по днях')); return; }
    var max = Math.max.apply(null, tot.map(function (t) { return t.h; }).concat([norm])) * 1.15;
    var cols = 'repeat(' + days.length + ',minmax(0,1fr))';
    chart.style.gridTemplateColumns = cols; ax.style.gridTemplateColumns = cols;
    var wd = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

    days.forEach(function (x, i) {
      var c = el('div', 'dcol' + (x.dow % 6 ? '' : ' we'));
      who.forEach(function (w) {
        var b = x.by[w]; if (!b || !b.h) return;
        var s = el('div', 'dseg');
        s.style.height = (b.h / max * 100) + '%'; s.style.background = col(w);
        s.title = w + ': ' + fmt(b.h) + ' год, ' + b.n + ' задач';
        c.appendChild(s);
      });
      if (tot[i].h > 0) {
        var v = el('div', 'dv', fmt(tot[i].h));
        v.style.bottom = 'calc(' + (tot[i].h / max * 100) + '% + 2px)';
        c.appendChild(v);
      }
      chart.appendChild(c);
      var a = el('div');
      a.appendChild(el('span', '', x.date.slice(0, 2)));
      a.appendChild(el('small', '', ' ' + wd[x.dow]));
      a.appendChild(el('b', '', tot[i].n ? String(tot[i].n) : '·'));
      ax.appendChild(a);
    });
    var nl = el('div', 'dnorm'); nl.style.bottom = (norm / max * 100) + '%';
    nl.appendChild(el('span', '', 'норма ' + fmt(norm) + ' год'));
    chart.appendChild(nl);
    who.forEach(function (w) {
      var s = el('span'), i = el('i'); i.style.background = col(w);
      s.appendChild(i); s.appendChild(document.createTextNode(w)); leg.appendChild(s);
    });
  }

  function drawWork() {
    var d = state.data, rows = pick(d.open, state.workWho);
    fillRows($('workT').tBodies[0], rows,
      [['i', 'n'], ['ex'], ['task', 't'], ['resp'], ['created'], ['days', 'n'], ['plan', 'n']],
      'Задач у роботі немає');
    $('workCount').textContent = '· показано ' + rows.length + ' з ' + d.open.length;
  }

  // ---------- щоденний зріз ----------
  var AGE = [['до 1', 'var(--ok)'], ['до 2', '#84CC16'], ['до 3', 'var(--warn)'], ['більше 3', 'var(--bad)']];

  function drawDaily(d) {
    var y = d.daily, all = names(d);
    var col = function (n) { var i = all.indexOf(n); return COLORS[(i < 0 ? all.length : i) % COLORS.length]; };
    var sum = function (k) { return y.people.reduce(function (s, p) { return s + p[k]; }, 0); };
    $('dlySub').textContent = 'Стан на ' + d.period.to + ' · «закрито» й «прийшло» рахуються з ' + y.ref + ' до моменту вивантаження';

    var tb = $('dlyTiles'); tb.replaceChildren();
    tb.appendChild(tile('У черзі', fmt(sum('n')) + ' задач', '', fmt(sum('h')) + ' планових годин'));
    tb.appendChild(tile('Закрито', fmt(sum('closedN')), 'ok', fmt(sum('closedH')) + ' год'));
    tb.appendChild(tile('Прийшло', fmt(sum('newN')), '', fmt(sum('newH')) + ' год'));
    var old = y.people.reduce(function (s, p) { return s + p.b[3]; }, 0);
    tb.appendChild(tile('Старші 3 роб. днів', fmt(old), old ? 'bad' : 'ok', 'задач у черзі'));

    var ab = $('dlyAge'); ab.replaceChildren();
    y.people.forEach(function (p) {
      var r = el('div', 'arow');
      r.appendChild(el('div', 'nm', p.name));
      var bar = el('div', 'abar');
      p.b.forEach(function (v, i) {
        if (!v) return;
        var s = el('div', '', String(v));
        s.style.width = (v / Math.max(1, p.n) * 100) + '%'; s.style.background = AGE[i][1];
        s.title = AGE[i][0] + ': ' + v + ' задач, ' + fmt(p.bh[i]) + ' год';
        bar.appendChild(s);
      });
      r.appendChild(bar);
      var net = p.newN - p.closedN;
      var nn = el('div', 'anum');
      nn.appendChild(el('b', '', p.n + ' зад. · ' + fmt(p.h) + ' год'));
      nn.appendChild(document.createTextNode('  закрито ' + p.closedN + ', прийшло ' + p.newN + ' (' + (net > 0 ? '+' : '') + net + ')'));
      r.appendChild(nn);
      ab.appendChild(r);
    });
    var al = $('dlyAgeLeg'); al.replaceChildren();
    AGE.forEach(function (a) { var s = el('span'), i = el('i'); i.style.background = a[1]; s.appendChild(i); s.appendChild(document.createTextNode(a[0])); al.appendChild(s); });

    var ch = $('dlyChart'), ax = $('dlyAx'), lg = $('dlyLeg');
    ch.replaceChildren(); ax.replaceChildren(); lg.replaceChildren();
    var who = Object.keys(y.trend.reduce(function (o, t) { Object.keys(t.by).forEach(function (k) { o[k] = 1; }); return o; }, {})).sort();
    var tot = y.trend.map(function (t) { return who.reduce(function (s, w) { return s + (t.by[w] ? t.by[w].h : 0); }, 0); });
    var max = Math.max.apply(null, tot.concat([1])) * 1.15, cols = 'repeat(' + y.trend.length + ',minmax(0,1fr))';
    ch.style.gridTemplateColumns = cols; ax.style.gridTemplateColumns = cols;
    var wd = ['нд', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
    y.trend.forEach(function (t, i) {
      var c = el('div', 'dcol' + (t.dow % 6 ? '' : ' we'));
      who.forEach(function (w) {
        var b = t.by[w]; if (!b || !b.h) return;
        var s = el('div', 'dseg'); s.style.height = (b.h / max * 100) + '%'; s.style.background = col(w);
        s.title = w + ': ' + b.n + ' задач, ' + fmt(b.h) + ' год'; c.appendChild(s);
      });
      var v = el('div', 'dv', fmt(Math.round(tot[i]))); v.style.bottom = 'calc(' + (tot[i] / max * 100) + '% + 2px)'; c.appendChild(v);
      c.title = t.date + ': закрито ' + t.closedN + ' (' + fmt(t.closedH) + ' год), прийшло ' + t.newN + ' (' + fmt(t.newH) + ' год)';
      ch.appendChild(c);
      var a = el('div'); a.appendChild(el('span', '', t.date.slice(0, 2))); a.appendChild(el('small', '', ' ' + wd[t.dow]));
      a.appendChild(el('b', '', '−' + t.closedN + ' +' + t.newN)); ax.appendChild(a);
    });
    who.forEach(function (w) { var s = el('span'), i = el('i'); i.style.background = col(w); s.appendChild(i); s.appendChild(document.createTextNode(w)); lg.appendChild(s); });
    lg.appendChild(el('span', '', 'Під датою: закрито / прийшло задач'));

    $('stuckT').textContent = 'Не рухається: старші 3 робочих днів · ' + y.stuck.length;
    fillRows($('dlyStuck').tBodies[0], y.stuck, [['ex'], ['task', 't'], ['resp'], ['created'], ['age', 'n'], ['plan', 'n']], 'Таких задач немає');
    $('closedT').textContent = 'Закрито з ' + y.ref + ' · ' + y.closed.length;
    fillRows($('dlyClosed').tBodies[0], y.closed, [['ex'], ['task', 't'], ['resp'], ['created'], ['fin'], ['age', 'n'], ['plan', 'n']], 'Нічого не закрито');
  }

  // ---------- вкладки ----------
  function initTabs() {
    var tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'));
    function show(id, push) {
      var found = false;
      tabs.forEach(function (t) {
        var name = t.id.replace(/^tab-/, '');
        var on = name === id && !t.hidden;
        if (on) found = true;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        var sec = $(name);
        if (sec) sec.hidden = !on;
      });
      if (found && push && location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
      if (found && id === 'month' && state.data) drawWeeks(state.data);
      return found;
    }
    tabs.forEach(function (t) {
      t.onclick = function () { show(t.id.replace(/^tab-/, ''), true); };
    });
    var h = (location.hash || '').replace(/^#/, '');
    if (!show(h, false)) show('month', false);
    window.addEventListener('hashchange', function () {
      if (!show((location.hash || '').replace(/^#/, ''), false)) show('month', false);
    });
    var rt;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () { if (state.data && !$('month').hidden) drawWeeks(state.data); }, 150);
    });
  }

  $('out').onclick = signOut;
  if (!resume()) initGsi();
})();
