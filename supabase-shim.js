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
          var fn = o.filename || 'file', d = String(o.data || ''), blob;
          if (d.indexOf('data:') === 0) { var r = await fetch(d); blob = await r.blob(); }
          else blob = new Blob([d], { type: /\.csv$/.test(fn) ? 'text/csv;charset=utf-8' : 'text/html;charset=utf-8' });
          var url = URL.createObjectURL(blob);
          var ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
          var inApp2 = /Instagram|FBAN|FBAV|Line\/|; wv\)|WhatsApp|Telegram/i.test(navigator.userAgent);
          if (!ios && !inApp2 && !/Android/i.test(navigator.userAgent)) { var a = document.createElement('a'); a.href = url; a.download = fn; document.body.appendChild(a); a.click(); a.remove(); return; }
          // телефон: файл сохраняется по нажатию пользователя
          var ov = document.getElementById('ov'), m = document.getElementById('modal'); if (!ov || !m) { location.href = url; return; }
          var isImg = /^image\//.test(blob.type), file = null; try { file = new File([blob], fn, { type: blob.type }); } catch (_) {}
          var canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
          m.innerHTML = '<span class="tag">' + T('Файл готов', 'Файл дайын') + '</span><h2 style="font-size:22px;margin-top:12px">' + T('Сохраните файл', 'Файлды сақтаңыз') + '</h2>' +
            (isImg ? '<img src="' + url + '" alt="" style="display:block;max-width:100%;max-height:46vh;margin:10px auto;border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.2)">' : '<p class="muted" style="word-break:break-all">' + fn + '</p>') +
            '<p class="small muted">' + (canShare ? T('Нажмите «Сохранить» и выберите «Сохранить в Файлы»' + (isImg ? ' или «Сохранить изображение»' : '') + '.', '«Сақтау» батырмасын басып, «Файлдарға сақтау»' + (isImg ? ' немесе «Суретті сақтау»' : '') + ' таңдаңыз.') : (isImg ? T('Нажмите на картинку и удерживайте → «Сохранить в Фото». Или нажмите «Открыть».', 'Суретті басып тұрыңыз → «Фотоға сақтау». Немесе «Ашу» батырмасын басыңыз.') : T('Нажмите «Открыть», затем «Поделиться» → «Сохранить в Файлы».', '«Ашу» батырмасын басып, «Бөлісу» → «Файлдарға сақтау» таңдаңыз.'))) +
            (inApp2 ? '<p class="small" style="color:#b26200">' + T('Если не сохраняется — откройте сайт в Safari или Chrome (меню ⋯ → «Открыть в браузере»).', 'Сақталмаса — сайтты Safari немесе Chrome-да ашыңыз (⋯ мәзірі → «Браузерде ашу»).') + '</p>' : '') +
            '<p class="row">' + (canShare ? '<button class="btn gold" type="button" id="dl-share">' + T('Сохранить', 'Сақтау') + '</button>' : '') + '<a class="btn' + (canShare ? ' ghost' : ' gold') + '" id="dl-open" href="' + url + '" target="_blank" rel="noopener" download="' + fn + '">' + T('Открыть', 'Ашу') + '</a><button class="btn ghost" type="button" data-close>' + T('Закрыть', 'Жабу') + '</button></p>';
          ov.classList.add('on');
          var sb2 = document.getElementById('dl-share');
          if (sb2) sb2.onclick = async function () { try { await navigator.share({ files: [file], title: fn }); } catch (_) {} };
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

  /* ---------- сброс и смена пароля / e-mail ---------- */
  function modalOpen(html) { var ov = document.getElementById('ov'), m = document.getElementById('modal'); if (!ov || !m) return null; m.innerHTML = html; ov.classList.add('on'); return m; }
  var EMRE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  function forgotForm(em) {
    var m = modalOpen('<span class="tag">' + T('Восстановление пароля', 'Құпиясөзді қалпына келтіру') + '</span><h2 style="font-size:22px;margin-top:12px">' + T('Забыли пароль?', 'Құпиясөзді ұмыттыңыз ба?') + '</h2><p class="small">' + T('Введите e-mail от кабинета. Мы пришлём письмо со ссылкой — откройте его и задайте новый пароль.', 'Кабинеттің e-mail-ын енгізіңіз. Сілтемесі бар хат жібереміз — оны ашып, жаңа құпиясөз қойыңыз.') + '</p><form id="f-fg"><label for="fg-em">E-mail</label><input id="fg-em" type="email" required autocapitalize="off" value="' + escH(em || '') + '"><p class="err" id="fg-err"></p><p class="row"><button class="btn" type="submit">' + T('Прислать ссылку', 'Сілтеме жіберу') + '</button><a href="#" id="fg-back" class="small" style="align-self:center">' + T('Назад ко входу', 'Кіруге оралу') + '</a></p></form>');
    if (!m) return;
    document.getElementById('fg-back').onclick = function (e) { e.preventDefault(); adminLogin(); };
    document.getElementById('f-fg').onsubmit = async function (e) {
      e.preventDefault(); var b = e.target.querySelector('.btn'); b.disabled = true;
      var v = document.getElementById('fg-em').value.replace(/\s+/g, '').toLowerCase(), er = document.getElementById('fg-err');
      if (!EMRE.test(v)) { er.textContent = T('Проверьте e-mail.', 'E-mail-ды тексеріңіз.'); b.disabled = false; return; }
      var r = await sb.auth.resetPasswordForEmail(v, { redirectTo: location.origin + '/' });
      if (r.error) { er.textContent = /rate|seconds/i.test(r.error.message) ? T('Письмо уже отправлялось. Подождите минуту и попробуйте снова.', 'Хат жіберілген. Бір минут күтіп, қайталаңыз.') : T('Не получилось отправить письмо. Позвоните в фонд.', 'Хат жіберілмеді. Қорға хабарласыңыз.'); b.disabled = false; return; }
      e.target.outerHTML = '<div class="thanks" style="text-align:left">' + T('Если такой e-mail есть, письмо уже в пути. Проверьте почту, в том числе папку «Спам», и откройте ссылку из письма на этом же телефоне.', 'Мұндай e-mail болса, хат жолда. Поштаны, «Спам» қалтасын да тексеріп, хаттағы сілтемені осы телефонда ашыңыз.') + '</div>';
    };
  }
  function newPwForm(title) {
    var m = modalOpen('<span class="tag">' + T('Новый пароль', 'Жаңа құпиясөз') + '</span><h2 style="font-size:22px;margin-top:12px">' + (title || T('Задайте новый пароль', 'Жаңа құпиясөз қойыңыз')) + '</h2><form id="f-np"><label for="np-pw">' + T('Новый пароль (не меньше 8 символов)', 'Жаңа құпиясөз (кемінде 8 таңба)') + '</label><input id="np-pw" type="text" minlength="8" required autocomplete="new-password" autocapitalize="off"><p class="err" id="np-err"></p><p class="row"><button class="btn" type="submit">' + T('Сохранить пароль', 'Құпиясөзді сақтау') + '</button></p></form>');
    if (!m) return;
    document.getElementById('f-np').onsubmit = async function (e) {
      e.preventDefault(); var b = e.target.querySelector('.btn'); b.disabled = true; var pw = document.getElementById('np-pw').value;
      var r = await sb.auth.updateUser({ password: pw });
      if (r.error) { document.getElementById('np-err').textContent = /different|same/i.test(r.error.message) ? T('Этот пароль уже стоит. Придумайте другой.', 'Бұл құпиясөз қазірдің өзінде тұр. Басқасын ойлаңыз.') : T('Не получилось: ', 'Болмады: ') + r.error.message; b.disabled = false; return; }
      e.target.outerHTML = '<div class="thanks" style="text-align:left">' + T('Пароль сохранён. Теперь входите с ним.', 'Құпиясөз сақталды. Енді осымен кіріңіз.') + '</div><p class="row"><a class="btn" href="#kabinet" onclick="location.hash=\'#kabinet\';location.reload()">' + T('В кабинет', 'Кабинетке') + '</a></p>';
    };
  }
  function newEmailForm(cur) {
    var m = modalOpen('<span class="tag">E-mail</span><h2 style="font-size:22px;margin-top:12px">' + T('Сменить e-mail', 'E-mail ауыстыру') + '</h2><p class="small">' + T('Сейчас: ', 'Қазір: ') + '<b>' + escH(cur || '') + '</b></p><form id="f-ne"><label for="ne-em">' + T('Новый e-mail', 'Жаңа e-mail') + '</label><input id="ne-em" type="email" required autocapitalize="off"><p class="err" id="ne-err"></p><p class="row"><button class="btn" type="submit">' + T('Сохранить', 'Сақтау') + '</button></p></form>');
    if (!m) return;
    document.getElementById('f-ne').onsubmit = async function (e) {
      e.preventDefault(); var b = e.target.querySelector('.btn'); b.disabled = true; var v = document.getElementById('ne-em').value.replace(/\s+/g, '').toLowerCase(), er = document.getElementById('ne-err');
      if (!EMRE.test(v)) { er.textContent = T('Проверьте e-mail.', 'E-mail-ды тексеріңіз.'); b.disabled = false; return; }
      var r = await sb.rpc('self_change_email', { em: v });
      if (r.error) { er.textContent = /taken/.test(r.error.message) ? T('Этот e-mail уже занят другим кабинетом.', 'Бұл e-mail басқа кабинетке тіркелген.') : T('Не получилось: ', 'Болмады: ') + r.error.message; b.disabled = false; return; }
      window.elkaEmail = v; document.querySelectorAll('[data-acc-em]').forEach(function (x) { x.textContent = ' как ' + v; });
      e.target.outerHTML = '<div class="thanks" style="text-align:left">' + T('Готово. Теперь входите с e-mail ', 'Дайын. Енді мына e-mail-мен кіріңіз: ') + '<b>' + escH(v) + '</b>' + T(' и прежним паролем.', ' (құпиясөз сол).') + '</div>';
    };
  }
  window.elkaChangePw = function () { newPwForm(T('Сменить пароль', 'Құпиясөзді ауыстыру')); };
  window.elkaChangeEmail = function () { newEmailForm(window.elkaEmail || ''); };
  window.elkaForgot = forgotForm;
  var recov = /type=recovery/.test(location.hash);
  sb.auth.onAuthStateChange(function (ev) { if (ev === 'PASSWORD_RECOVERY') { recov = false; setTimeout(function () { newPwForm(); }, 300); } });
  if (recov) readyP.then(function () { if (recov) setTimeout(function () { newPwForm(); }, 900); });

  /* ---------- вход администратора по e-mail и паролю ---------- */
  function adminLogin() {
    var ov = document.getElementById('ov'), m = document.getElementById('modal'); if (!ov || !m) return;
    m.innerHTML = '<span class="tag">' + T('Единый вход для всех', 'Барлығына ортақ кіру') + '</span><h2 style="font-size:22px;margin-top:12px">' + T('Вход в личный кабинет', 'Жеке кабинетке кіру') + '</h2>' +
      '<p class="small" style="margin:4px 0 6px">' + T('Дарители, бизнес-партнёры, опека и детдома, СМИ, курьеры-волонтёры, организаторы и фонд — все входят здесь.', 'Сыйлық берушілер, бизнес-серіктестер, қорғаншылық пен балалар үйлері, БАҚ, курьер-еріктілер, ұйымдастырушылар және қор — бәрі осында кіреді.') + '</p>' +
      '<ul class="small" style="margin:0 0 8px;padding-left:18px"><li>' + T('<b>Регистрировались сами</b> и сохранили вход — введите свой e-mail и пароль.', '<b>Өзіңіз тіркелдіңіз</b> және кіруді сақтадыңыз — e-mail мен құпиясөзіңізді енгізіңіз.') + '</li><li>' + T('<b>Фонд выдал вам логин и пароль</b> — введите их.', '<b>Қор сізге логин мен құпиясөз берді</b> — соларды енгізіңіз.') + '</li></ul>' +
      '<form id="f-adm"><label for="ad-em">E-mail</label><input id="ad-em" type="email" required autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false"><label for="ad-pw">' + T('Пароль (не меньше 8 символов)', 'Құпиясөз (кемінде 8 таңба)') + '</label><input id="ad-pw" type="password" minlength="8" required autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false"><label class="chk" style="margin-top:6px"><input type="checkbox" onchange="document.getElementById(\'ad-pw\').type=this.checked?\'text\':\'password\'"><span>' + T('Показать пароль', 'Құпиясөзді көрсету') + '</span></label>' +
      '<p class="err" id="ad-err"></p><p class="row"><button class="btn" type="submit">' + T('Войти', 'Кіру') + '</button><a href="#" id="ad-forgot" class="small" style="align-self:center">' + T('Забыли пароль?', 'Құпиясөзді ұмыттыңыз ба?') + '</a></p></form>' +
      '<div class="box" style="margin:12px 0 0;padding:12px 14px;background:var(--soft)"><b>' + T('Впервые здесь?', 'Мұнда алғаш рет пе?') + '</b><br><span class="small">' + T('Выберите, кто вы, и пройдите короткую регистрацию.', 'Кім екеніңізді таңдап, қысқа тіркеуден өтіңіз.') + '</span><p class="row" style="margin:8px 0 0"><a class="btn gold" href="#kabinet" id="ad-reg">' + T('Зарегистрироваться', 'Тіркелу') + '</a></p></div>' +
      '<p class="small" style="margin-top:10px"><a href="#" id="ad-new" style="color:var(--mute)">' + T('Создать аккаунт фонда', 'Қордың аккаунтын жасау') + '</a></p>' +
      '<p class="small muted" style="margin-top:10px">' + T('Войдите с e-mail и паролем, которые вы задали в своём кабинете. Нет пароля? Откройте кабинет на том устройстве, где регистрировались, и задайте его там. Забыли пароль — нажмите «Забыли пароль?», и на e-mail придёт ссылка для нового пароля.', 'Кабинетте берген e-mail мен құпиясөзбен кіріңіз. Құпиясөз жоқ па? Тіркелген құрылғыда кабинетті ашып, сонда құпиясөз қойыңыз. Құпиясөзді ұмытсаңыз — қорға хабарласыңыз.') + '</p><p class="small muted">ID: <code id="ad-id" style="font-size:11px;word-break:break-all"></code></p><p><button class="btn ghost" data-close>' + T('Закрыть', 'Жабу') + '</button></p>';
    ov.classList.add('on');
    var rg = document.getElementById('ad-reg'); if (rg) rg.onclick = async function (e) {
      var cu = (await sb.auth.getUser()).data.user;
      if (cu && !cu.is_anonymous) { e.preventDefault(); if (!confirm(T('Вы сейчас в другом аккаунте. Выйти из него и зарегистрироваться заново?', 'Сіз қазір басқа аккаунттасыз. Одан шығып, қайта тіркелесіз бе?'))) return; await window.elkaNewAccount('#kabinet'); return; }
      ov.classList.remove('on'); };
    sb.auth.getUser().then(function (r) { var u = r.data.user; var c = document.getElementById('ad-id'); if (c && u) c.textContent = u.id; });
    var err = function (t) { var e = document.getElementById('ad-err'); if (e) e.textContent = t; };
    document.getElementById('f-adm').onsubmit = async function (e) {
      e.preventDefault();
      var em0 = document.getElementById('ad-em').value.replace(/\s+/g, '').toLowerCase(), pw0 = document.getElementById('ad-pw').value; var r = await sb.auth.signInWithPassword({ email: em0, password: pw0 }); if (r.error && pw0.trim() !== pw0) r = await sb.auth.signInWithPassword({ email: em0, password: pw0.trim() });
      if (r.error) return err(/rate|too many/i.test(r.error.message) ? T('Слишком много попыток. Подождите 5 минут и попробуйте снова.', 'Әрекет тым көп. 5 минут күтіп, қайталаңыз.') : T('Неверный e-mail или пароль. Проверьте: пароль вводится с учётом больших и маленьких букв; нажмите «показать», чтобы увидеть, что вы ввели. Если пароль недавно меняли — спросите новый у фонда.', 'E-mail не құпиясөз қате. Құпиясөзде бас және кіші әріптер ескеріледі; «көрсету» басып, тексеріңіз. Құпиясөз жақында өзгерген болса — қордан жаңасын сұраңыз.'));
      var adm = false; try { var q = await sb.from('admins').select('uid').eq('uid', r.data.user.id).limit(1); adm = !!(q.data && q.data.length); } catch (_) {}
      location.hash = adm ? '#admin' : '#kabinet'; location.reload();
    };
    document.getElementById('ad-forgot').onclick = function (ev) { ev.preventDefault(); forgotForm(document.getElementById('ad-em').value.trim()); };
    document.getElementById('ad-new').onclick = async function (ev) { if (ev) ev.preventDefault();
      var em = document.getElementById('ad-em').value.trim(), pw = document.getElementById('ad-pw').value;
      if (!em || pw.length < 8) return err(T('Введите e-mail и пароль не короче 8 символов.', 'E-mail мен кемінде 8 таңбалы құпиясөз енгізіңіз.'));
      var u = (await sb.auth.getUser()).data.user;
      var r = u && u.is_anonymous ? await sb.auth.updateUser({ email: em, password: pw }) : await sb.auth.signUp({ email: em, password: pw });
      if (r.error) return err(T('Не получилось: ', 'Болмады: ') + r.error.message);
      err('');
      m.querySelector('form').outerHTML = '<div class="thanks" style="text-align:left">' + T('Аккаунт создан. Сообщите фонду (или Claude) ваш e-mail — после подтверждения войдите здесь с этим e-mail и паролем.', 'Аккаунт ашылды. E-mail-ыңызды қорға (немесе Claude-қа) хабарлаңыз — растағаннан кейін осы жерден кіріңіз.') + '</div>';
    };
  }

  /* ---------- сохранить вход: e-mail и пароль для анонимного кабинета ---------- */
  var SAVEV = { kabinet: 1, opeka: 1, partneram: 1, kurier: 1, soorg: 1, 'info-partner': 1 };
  async function hasCab(u) {
    try { var r = await sb.from('docs').select('path').eq('id', u.id).in('col', ['orgs', 'partnerApps', 'partners', 'couriers', 'donors', 'mediaApps']).limit(1); return !!(r.data && r.data.length); } catch (_) { return false; }
  }
  function escH(x) { return String(x || '').replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  async function saveBox() {
    var old = document.getElementById('save-acc'); if (old) old.remove();
    var v = (location.hash || '').replace('#', '').split('?')[0]; if (!SAVEV[v]) return;
    var u = await readyP; if (!u) return;
    var sec = document.getElementById('v-' + v); if (!sec) return;
    if (!u.is_anonymous) {
      var d0 = document.createElement('div'); d0.id = 'save-acc'; d0.className = 'narrow'; d0.setAttribute('data-nt', '');
      d0.innerHTML = '<p class="small muted" style="margin:0 0 10px">' + T('Вы вошли как', 'Сіз кірдіңіз:') + ' <b>' + escH(u.email) + '</b></p><p class="row" style="margin:0 0 14px"><button type="button" class="btn ghost" id="sa-out" style="min-height:38px;padding:6px 14px;font-size:14px">' + T('Выйти', 'Шығу') + '</button><button type="button" class="btn ghost" id="sa-sw" style="min-height:38px;padding:6px 14px;font-size:14px">' + T('Войти в другой аккаунт', 'Басқа аккаунтқа кіру') + '</button><button type="button" class="btn ghost" id="sa-pw" style="min-height:38px;padding:6px 14px;font-size:14px">' + T('Сменить пароль', 'Құпиясөзді ауыстыру') + '</button><button type="button" class="btn ghost" id="sa-em" style="min-height:38px;padding:6px 14px;font-size:14px">' + T('Сменить e-mail', 'E-mail ауыстыру') + '</button></p>';
      sec.insertBefore(d0, sec.firstChild);
      document.getElementById('sa-out').onclick = function (e) { e.preventDefault(); logout(); };
      document.getElementById('sa-sw').onclick = function (e) { e.preventDefault(); window.elkaSwitchAccount(); };
      document.getElementById('sa-pw').onclick = function (e) { e.preventDefault(); window.elkaChangePw(); };
      document.getElementById('sa-em').onclick = function (e) { e.preventDefault(); window.elkaChangeEmail(); };
      return;
    }
    if (!(await hasCab(u))) {
      if (document.getElementById('save-acc')) return;
      var dl = document.createElement('div'); dl.id = 'save-acc'; dl.className = 'narrow'; dl.setAttribute('data-nt', '');
      dl.innerHTML = '<div class="box" style="border:2px solid #2a9d8f;margin-bottom:16px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between"><div><b>' + T('Уже есть аккаунт? Войдите', 'Аккаунтыңыз бар ма? Кіріңіз') + '</b><br><span class="small muted">' + T('Для всех: дарители, бизнес-партнёры, опека и детдома, СМИ, курьеры, организаторы. Если вы регистрировались и сохранили вход или фонд выдал вам логин и пароль.', 'Барлығына: сыйлық берушілер, бизнес-серіктестер, қорғаншылық пен балалар үйлері, БАҚ, курьерлер, ұйымдастырушылар. Тіркеліп, кіруді сақтасаңыз немесе қор логин мен құпиясөз берсе.') + '</span></div><button class="btn" type="button" id="sa-login">' + T('Войти', 'Кіру') + '</button></div>';
      sec.insertBefore(dl, sec.firstChild);
      document.getElementById('sa-login').onclick = function () { adminLogin(); };
      return;
    }
    if (document.getElementById('save-acc')) return;
    var d = document.createElement('div'); d.id = 'save-acc'; d.className = 'narrow'; d.setAttribute('data-nt', '');
    d.innerHTML = '<div class="box" style="border:2px solid #f2b632;margin-bottom:16px"><b>' + T('Сохраните вход в кабинет', 'Кабинетке кіруді сақтаңыз') + '</b><p class="small" style="margin:4px 0 8px">' +
      T('Сейчас кабинет открывается только на этом устройстве и в этом браузере. Задайте e-mail и пароль — и входите с любого телефона или компьютера через «Войти» вверху сайта.', 'Қазір кабинет тек осы құрылғыда және осы браузерде ашылады. E-mail мен құпиясөз қойыңыз — сонда сайттың жоғарғы жағындағы «Кіру» арқылы кез келген телефоннан немесе компьютерден кіресіз.') + '</p>' +
      '<form id="f-sa"><label for="sa-em">E-mail</label><input id="sa-em" type="email" required autocomplete="username"><label for="sa-pw">' + T('Пароль (не меньше 8 символов)', 'Құпиясөз (кемінде 8 таңба)') + '</label><input id="sa-pw" type="password" minlength="8" required autocomplete="new-password"><p class="err" id="sa-err"></p><button class="btn">' + T('Сохранить вход', 'Кіруді сақтау') + '</button></form></div>';
    sec.insertBefore(d, sec.firstChild);
    document.getElementById('f-sa').onsubmit = async function (e) {
      e.preventDefault(); var b = e.target.querySelector('.btn'); b.disabled = true;
      var em = document.getElementById('sa-em').value.trim(), pw = document.getElementById('sa-pw').value;
      var r = await sb.rpc('self_set_login', { em: em, pw: pw });
      if (!r.error) { r = { data: { user: { email: String(r.data || em) } }, error: null }; em = r.data.user.email; }
      else if (/email taken/i.test(r.error.message)) r = { error: { message: 'already registered' } };
      else if (/short password|bad email/i.test(r.error.message)) r = { error: { message: /short/.test(r.error.message) ? T('Пароль не короче 8 символов.', 'Құпиясөз кемінде 8 таңба.') : T('Проверьте e-mail.', 'E-mail-ды тексеріңіз.') } };
      else r = await sb.auth.updateUser({ email: em, password: pw });
      var er = document.getElementById('sa-err');
      if (r.error && /rate limit|too many|security purposes/i.test(r.error.message)) { b.disabled = false;
        var ph = '77066539927'; try { var sd = (await sb.from('docs').select('data').eq('col', 'settings').eq('id', 'main').limit(1)).data; var p0 = sd && sd[0] && sd[0].data && sd[0].data.phone; if (p0) { var dd = String(p0).replace(/\D/g, ''); if (dd.length === 11 && dd[0] === '8') dd = '7' + dd.slice(1); if (dd.length >= 11) ph = dd; } } catch (_) {}
        var msg = T('Здравствуйте! Прошу выдать вход в кабинет «Ёлки желаний». Мой e-mail: ', 'Сәлеметсіз бе! «Тілектер шыршасы» кабинетіне кіру беруіңізді сұраймын. E-mail: ') + em + ' · ID: ' + u.id;
        er.innerHTML = T('Сейчас слишком много попыток сохранить вход — сервер временно ограничил отправку писем. Ваш кабинет при этом работает на этом телефоне. Чтобы входить и с других устройств, попросите фонд выдать вход — это займёт минуту:', 'Қазір кіруді сақтау әрекеттері тым көп — сервер хат жіберуді уақытша шектеді. Кабинетіңіз осы телефонда жұмыс істеп тұр. Басқа құрылғылардан кіру үшін қордан кіру беруін сұраңыз:') + '<br><a class="btn" style="margin-top:8px;background:#25d366;color:#fff" target="_blank" rel="noopener" href="https://wa.me/' + ph + '?text=' + encodeURIComponent(msg) + '">' + T('Написать фонду в WhatsApp', 'Қорға WhatsApp-та жазу') + '</a>';
        return; }
      if (r.error) { b.disabled = false; er.textContent = /already|registered|exists/i.test(r.error.message) ? T('Этот e-mail уже занят. Укажите другой или войдите через «Войти» вверху сайта.', 'Бұл e-mail бос емес. Басқасын көрсетіңіз немесе жоғарыдағы «Кіру» арқылы кіріңіз.') : T('Не получилось: ', 'Болмады: ') + r.error.message; return; }
      var ok = r.data && r.data.user && String(r.data.user.email).toLowerCase() === em.toLowerCase();
      d.innerHTML = '<div class="box" style="border:2px solid #2a9d8f;margin-bottom:16px"><b>' + (ok ? T('Готово! Вход сохранён.', 'Дайын! Кіру сақталды.') : T('Почти готово', 'Аз қалды')) + '</b><p class="small" style="margin:4px 0 0">' +
        (ok ? T('Теперь на любом устройстве нажмите «Войти» вверху сайта и введите', 'Енді кез келген құрылғыда сайттың жоғарғы жағындағы «Кіру» батырмасын басып, енгізіңіз:') + ' <b>' + escH(em) + '</b> ' + T('и пароль.', 'және құпиясөз.')
          : T('Фонд подтвердит ваш e-mail, после этого входите через «Войти» вверху сайта.', 'Қор e-mail-ыңызды растайды, содан кейін жоғарыдағы «Кіру» арқылы кіріңіз.')) + '</p></div>';
    };
  }
  var saT; function saveSoon() { clearTimeout(saT); saT = setTimeout(saveBox, 400); }
  (function hookLang() { var tries = 0; var t = setInterval(function () { if (window.setLang && !window.setLang.__shim) { var orig = window.setLang; window.setLang = function (l) { var r = orig.apply(this, arguments); var g = document.getElementById('gacc'); try { readyP.then(function (u) { if (u) renderAcc(u); }); } catch (_) {} saveSoon(); return r; }; window.setLang.__shim = 1; clearInterval(t); } else if (++tries > 100) clearInterval(t); }, 100); })();
  window.addEventListener('hashchange', saveSoon);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', saveSoon); else saveSoon();
  window.elkaSetLogin = async function (uid, em, pw) { var r = await sb.rpc('admin_set_login', { target: uid, em: em, pw: pw }); if (r.error) throw new Error(r.error.message); return r.data; };
  window.elkaSetBranches = async function (br) { var r = await sb.rpc('self_set_branches', { br: br }); if (r.error) throw new Error(r.error.message); return true; };
  window.elkaFindLogin = async function (em) { var r = await sb.rpc('admin_find_login', { em: em }); if (r.error) throw new Error(r.error.message); return r.data; };
  window.elkaCreateLogin = async function (em, pw) { var r = await sb.rpc('admin_create_login', { em: em, pw: pw }); if (r.error) throw new Error(r.error.message); return r.data; };
  window.elkaLogout = logout;
  window.elkaSwitchAccount = async function () { try { sessionStorage.setItem('elka-open-login', '1'); } catch (_) {} try { await sb.auth.signOut(); } catch (_) {} location.hash = ''; location.reload(); };
  readyP.then(function (u) { if (u && !u.is_anonymous) window.elkaEmail = u.email || ''; document.querySelectorAll('[data-acc-em]').forEach(function (x) { if (window.elkaEmail) x.textContent = ' как ' + window.elkaEmail; }); }).catch(function () {});
  try { if (sessionStorage.getItem('elka-open-login')) { sessionStorage.removeItem('elka-open-login'); setTimeout(function () { adminLogin(); }, 900); } } catch (_) {}
  window.elkaNewAccount = async function (hash) { try { await sb.auth.signOut(); } catch (_) {} location.hash = hash || ''; location.reload(); };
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
