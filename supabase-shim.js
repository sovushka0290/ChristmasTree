/* Подключение сайта «Ёлка желаний» к Supabase.
   Сайт обращается к window.claude.use('db' | 'user' | 'downloads'): здесь эти функции сделаны на Supabase. */
(function () {
  var URL_ = window.SUPABASE_URL || '', KEY = window.SUPABASE_KEY || '';
  var configured = /^https:\/\/.+\.supabase\.co\/?$/.test(URL_) && KEY && KEY.indexOf('ВСТАВЬТЕ') < 0;
  var LANG = function () { try { return localStorage.getItem('elka-lang') || 'kz'; } catch (_) { return 'kz'; } };
  var T = function (ru, kz) { return LANG() === 'kz' ? kz : ru; };

  if (!configured || !window.supabase) {
    window.claude = { use: async function () { return null; } };
    document.addEventListener('DOMContentLoaded', function () {
      var d = document.createElement('div');
      d.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:99;background:#d63638;color:#fff;padding:10px 16px;font:600 14px sans-serif;text-align:center';
      d.textContent = 'Сайт ещё не подключён к базе: заполните supabase-config.js (см. README).';
      document.body.appendChild(d);
    });
    return;
  }

  var sb = window.supabase.createClient(URL_.replace(/\/$/, ''), KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });

  /* ---------- вход ---------- */
  var readyP = (async function () {
    try {
      var s = (await sb.auth.getSession()).data.session;
      if (!s) { var r = await sb.auth.signInAnonymously(); s = r.data && r.data.session; }
      return s ? s.user : null;
    } catch (_) { return null; }
  })();
  sb.auth.onAuthStateChange(function (ev, s) { if (s && !isAnon(s.user)) renderAcc(s.user); });
  var isAnon = function (u) { return !u || !!u.is_anonymous; };

  /* ---------- база: документы как в Firestore ---------- */
  var split = function (p) { var a = String(p).split('/'); return { col: a[0], id: a[1] }; };
  var clean = function (o) { return JSON.parse(JSON.stringify(o === undefined ? {} : o)); };
  var snapDoc = function (row) { var d = row ? row.data : undefined; return { exists: !!row, data: function () { return d; } }; };
  var snapCol = function (rows) { return { docs: (rows || []).map(function (r) { return { id: r.id, data: function () { return r.data; } }; }) }; };
  async function chk(q) { var r = await q; if (r.error) throw r.error; return r.data; }

  var chans = {};
  function watch(col, fire) {
    var c = chans[col];
    if (!c) {
      c = chans[col] = { fns: [] };
      sb.channel('docs-' + col).on('postgres_changes', { event: '*', schema: 'public', table: 'docs', filter: 'col=eq.' + col },
        function () { clearTimeout(c.t); c.t = setTimeout(function () { c.fns.forEach(function (f) { f(); }); }, 120); }).subscribe();
    }
    c.fns.push(fire);
  }
  function doc(path) {
    var k = split(path);
    return {
      get: async function () { var rows = await chk(sb.from('docs').select('data').eq('path', path).limit(1)); return snapDoc(rows[0]); },
      set: async function (v) { await chk(sb.from('docs').upsert({ path: path, col: k.col, id: k.id, data: clean(v), updated_at: new Date().toISOString() })); },
      update: async function (v) { await chk(sb.rpc('doc_update', { p: path, patch: clean(v) })); },
      delete: async function () { await chk(sb.from('docs').delete().eq('path', path)); },
      onSnapshot: function (cb, err) {
        var load = async function () { try { var rows = await chk(sb.from('docs').select('data').eq('path', path).limit(1)); cb(snapDoc(rows[0])); } catch (e) { err && err(e); } };
        load(); watch(k.col, load);
      }
    };
  }
  function collection(col) {
    return {
      doc: function (id) { return doc(col + '/' + id); },
      onSnapshot: function (cb, err) {
        var load = async function () {
          try {
            var all = [], from = 0;
            for (;;) { var rows = await chk(sb.from('docs').select('id,data').eq('col', col).range(from, from + 999)); all = all.concat(rows); if (rows.length < 1000) break; from += 1000; }
            cb(snapCol(all));
          } catch (e) { err && err(e); }
        };
        load(); watch(col, load);
      }
    };
  }
  sb.channel('docs-del').on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'docs' }, function (pl) {
    var c = chans[split((pl.old || {}).path || '').col]; if (c) { clearTimeout(c.t); c.t = setTimeout(function () { c.fns.forEach(function (f) { f(); }); }, 120); }
  }).subscribe();
  var db = { doc: doc, collection: collection };

  /* ---------- первый вход администратора: начальные данные ---------- */
  var SEED = {
    'partners/zebra': { addr: 'Актобе', code: 'zebra', created: 1, hidden: false, kind: 'tree', logoFile: 'zebra-dark.png', logoId: null, name: 'Зебра кофе', person: '', ph: '' },
    'coorgs/zello': { name: 'Zello Poisk Актобе 04', about: 'Городское сообщество Zello Poisk Актобе 04. Помогает рассказать об акции жителям Актобе и найти партнёров.', aboutKz: 'Zello Poisk Ақтөбе 04 қалалық қауымдастығы. Акция туралы ақтөбеліктерге жеткізуге және серіктестер табуға көмектеседі.', link: '', logo: null, logoFile: 'zello.png', hidden: false, order: 1, created: Date.now(), code: 'zl04ak', inv: 'zk7q2m9x4h1p' }
  };
  async function seedIfEmpty() {
    try {
      if ((await doc('settings/main').get()).exists) return;
      await doc('settings/main').set({ closed: false, days: 5, deadline: '30 декабря', limit: 'до 100 000 ₸', maxPer: 2, phone: '+77066539927', url: location.origin + '/' });
      for (var p in SEED) await doc(p).set(SEED[p]);
    } catch (_) {}
  }
  var isAdminP = readyP.then(async function (u) {
    if (!u || u.is_anonymous) return false;
    try { var r = await sb.from('admins').select('uid').eq('uid', u.id).limit(1); if (r.data && r.data.length) { seedIfEmpty(); return true; } } catch (_) {}
    return false;
  });

  window.claude = {
    use: async function (name) {
      if (name === 'db') { await readyP; return db; }
      if (name === 'user') return { id: async function () { var u = await readyP; return u ? u.id : null; }, canEdit: function () { return isAdminP; } };
      if (name === 'downloads') return {
        save: async function (o) {
          var href = String(o.data || '');
          if (href.indexOf('data:') !== 0) href = URL.createObjectURL(new Blob([href], { type: /\.csv$/.test(o.filename) ? 'text/csv;charset=utf-8' : 'text/html;charset=utf-8' }));
          var a = document.createElement('a'); a.href = href; a.download = o.filename || 'file'; document.body.appendChild(a); a.click(); a.remove();
        }
      };
      return null;
    }
  };

  /* ---------- кнопка «Войти через Google» ---------- */
  var inApp = /Instagram|FBAN|FBAV|Line\/|; wv\)|WhatsApp|Telegram/i.test(navigator.userAgent);
  function alertBox(msg) {
    var ov = document.getElementById('ov'), m = document.getElementById('modal');
    if (ov && m) { m.innerHTML = '<p style="font-size:16px;line-height:1.5"></p><p><button class="btn" data-close>OK</button></p>'; m.firstChild.textContent = msg; ov.classList.add('on'); }
    else window.alert(msg);
  }
  async function login() {
    if (googleOff) { alertBox(T('Вход через Google скоро заработает. Пока можно пользоваться сайтом без него.', 'Google арқылы кіру жақында іске қосылады. Әзірге сайтты онсыз пайдалана беріңіз.')); return; }
    if (inApp) {
      alertBox(T('Вход через Google не работает внутри Instagram, WhatsApp и Telegram. Нажмите «⋯» вверху и выберите «Открыть в браузере» (Chrome или Safari).',
                 'Google арқылы кіру Instagram, WhatsApp және Telegram ішінде жұмыс істемейді. Жоғарыдағы «⋯» белгісін басып, «Браузерде ашу» (Chrome немесе Safari) таңдаңыз.'));
      return;
    }
    var back = location.origin + location.pathname + location.hash;
    var u = null; try { u = (await sb.auth.getUser()).data.user; } catch (_) {}
    var r = u && u.is_anonymous ? await sb.auth.linkIdentity({ provider: 'google', options: { redirectTo: back } }) : { error: true };
    if (r.error) await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: back } });
  }
  async function logout() { await sb.auth.signOut(); location.reload(); }

  var css = document.createElement('style');
  css.textContent = '.gacc{display:inline-flex;align-items:center;gap:6px;border:1px solid rgba(0,0,0,.15);background:#fff;color:#1b1f4b;border-radius:999px;padding:6px 12px;font:600 13px Montserrat,system-ui,sans-serif;cursor:pointer;white-space:nowrap}.gacc img{width:18px;height:18px;border-radius:50%}.gpop{position:fixed;right:12px;top:64px;z-index:40;background:#fff;color:#1b1f4b;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.25);padding:14px 16px;max-width:300px;font:14px Montserrat,system-ui,sans-serif}.gpop code{font-size:11px;word-break:break-all;background:#f3f4f8;padding:2px 4px;border-radius:4px}';
  document.head.appendChild(css);
  var G = '<svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
  var googleOff = false;
  function renderAcc(u) {
    var go = function () {
      if (googleOff && isAnon(u)) { var x = document.getElementById('gacc'); if (x) x.remove(); return; }
      var cab = document.getElementById('cab-link'); if (!cab) return;
      var b = document.getElementById('gacc');
      if (!b) { b = document.createElement('button'); b.id = 'gacc'; b.type = 'button'; b.className = 'gacc'; b.setAttribute('data-nt', ''); cab.parentNode.insertBefore(b, cab); }
      if (isAnon(u)) {
        b.innerHTML = G + '<span>' + T('Войти через Google', 'Google арқылы кіру') + '</span>';
        b.title = T('Чтобы кабинет был доступен с любого телефона', 'Кабинет кез келген телефоннан ашылуы үшін');
        b.onclick = login;
      } else {
        var md = u.user_metadata || {};
        b.innerHTML = (md.avatar_url ? '<img src="' + md.avatar_url + '" alt="">' : G) + '<span></span>';
        b.lastChild.textContent = String(md.full_name || md.name || u.email || 'Google').split(' ')[0];
        b.onclick = function () {
          var p = document.getElementById('gpop'); if (p) { p.remove(); return; }
          p = document.createElement('div'); p.id = 'gpop'; p.className = 'gpop';
          p.innerHTML = '<div style="font-weight:700"></div><div style="color:#5a6b6b;margin:2px 0 10px"></div><div style="font-size:12px;color:#5a6b6b">' + T('Ваш ID (нужен фонду, чтобы дать права администратора):', 'Сіздің ID (әкімші құқығын беру үшін қорға керек):') + '</div><code></code><p style="margin:12px 0 0"><button class="btn ghost" type="button" style="font-size:13px;min-height:34px">' + T('Выйти', 'Шығу') + '</button></p>';
          p.children[0].textContent = md.full_name || ''; p.children[1].textContent = u.email || ''; p.querySelector('code').textContent = u.id;
          p.querySelector('button').onclick = logout;
          document.body.appendChild(p);
        };
      }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
  }

  /* ---------- вход администратора по e-mail и паролю ---------- */
  function adminLogin() {
    var ov = document.getElementById('ov'), m = document.getElementById('modal'); if (!ov || !m) return;
    m.innerHTML = '<span class="tag">' + T('Для фонда', 'Қор үшін') + '</span><h2 style="font-size:22px;margin-top:12px">' + T('Вход для администратора', 'Әкімші ретінде кіру') + '</h2>' +
      '<form id="f-adm"><label for="ad-em">E-mail</label><input id="ad-em" type="email" required autocomplete="username"><label for="ad-pw">' + T('Пароль (не меньше 8 символов)', 'Құпиясөз (кемінде 8 таңба)') + '</label><input id="ad-pw" type="password" minlength="8" required autocomplete="current-password">' +
      '<p class="err" id="ad-err"></p><p class="row"><button class="btn" type="submit">' + T('Войти', 'Кіру') + '</button><button class="btn ghost" type="button" id="ad-new">' + T('Создать аккаунт', 'Аккаунт ашу') + '</button></p></form>' +
      '<p class="small muted" style="margin-top:10px">' + T('Права администратора даёт фонд. Ваш ID:', 'Әкімші құқығын қор береді. Сіздің ID:') + ' <code id="ad-id" style="font-size:11px;word-break:break-all"></code></p><p><button class="btn ghost" data-close>' + T('Закрыть', 'Жабу') + '</button></p>';
    ov.classList.add('on');
    sb.auth.getUser().then(function (r) { var u = r.data.user; var c = document.getElementById('ad-id'); if (c && u) c.textContent = u.id; });
    var err = function (t) { var e = document.getElementById('ad-err'); if (e) e.textContent = t; };
    document.getElementById('f-adm').onsubmit = async function (e) {
      e.preventDefault();
      var r = await sb.auth.signInWithPassword({ email: document.getElementById('ad-em').value.trim(), password: document.getElementById('ad-pw').value });
      if (r.error) return err(T('Неверный e-mail или пароль, или аккаунт ещё не подтверждён фондом.', 'E-mail не құпиясөз қате немесе аккаунтты қор әлі растамаған.'));
      location.hash = '#admin'; location.reload();
    };
    document.getElementById('ad-new').onclick = async function () {
      var em = document.getElementById('ad-em').value.trim(), pw = document.getElementById('ad-pw').value;
      if (!em || pw.length < 8) return err(T('Введите e-mail и пароль не короче 8 символов.', 'E-mail мен кемінде 8 таңбалы құпиясөз енгізіңіз.'));
      var u = (await sb.auth.getUser()).data.user;
      var r = u && u.is_anonymous ? await sb.auth.updateUser({ email: em, password: pw }) : await sb.auth.signUp({ email: em, password: pw });
      if (r.error) return err(T('Не получилось: ', 'Болмады: ') + r.error.message);
      err('');
      m.querySelector('form').outerHTML = '<div class="thanks" style="text-align:left">' + T('Аккаунт создан. Сообщите фонду (или Claude) ваш e-mail — после подтверждения войдите здесь с этим e-mail и паролем.', 'Аккаунт ашылды. E-mail-ыңызды қорға (немесе Claude-қа) хабарлаңыз — растағаннан кейін осы жерден кіріңіз.') + '</div>';
    };
  }
  window.elkaAdminLogin = adminLogin;
  function footLink() {
    var w = document.querySelector('#foot .wrap'); if (!w || document.getElementById('adm-link')) return;
    var a = document.createElement('a'); a.href = '#'; a.id = 'adm-link'; a.setAttribute('data-nt', ''); a.textContent = T('Вход', 'Кіру');
    a.onclick = function (e) { e.preventDefault(); adminLogin(); }; w.appendChild(document.createTextNode(' ')); w.appendChild(a);
    isAdminP.then(function (ok) { if (ok) { a.textContent = T('Панель фонда', 'Қор панелі'); a.href = '#admin'; a.onclick = null; } });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', footLink); else footLink();
  window.elkaLogin = login;
  // Кнопка Google видна, только если вход через Google включён в Supabase
  var googleP = fetch(URL_.replace(/\/$/, '') + '/auth/v1/settings', { headers: { apikey: KEY } })
    .then(function (r) { return r.json(); }).then(function (j) { return !!(j && j.external && j.external.google); }).catch(function () { return true; });
  Promise.all([readyP, googleP]).then(function (a) { if (a[1]) renderAcc(a[0]); else { googleOff = true; renderAcc(a[0]); } });
})();
