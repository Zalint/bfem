/* Comptes : connexion, création de compte, validation par l'admin, profils (élève, prof, admin),
   classes et synchronisation de la progression.
   Ce fichier ne fait rien si le site est hébergé sans service (hébergement statique) : l'application reste alors 100 % locale. */
(function () {
  'use strict';

  var U = window.BFEM_UI;
  if (!U) return;
  var el = U.el, icon = U.icon, $ = U.$, toast = U.toast, S = U.S, save = U.save;

  var ROLE_LABEL = { student: 'Élève', teacher: 'Professeur', admin: 'Administrateur' };
  var A = {
    backend: false,          // un service de comptes répond sur ce site
    accounts: false,         // et sa base de données est disponible
    private: true,           // le site entier est réservé aux comptes validés
    offline: false,          // session connue, mais le service n'est pas joignable
    user: null,              // { username, role, status, mustChange }
    variants: { enabled: false, allowed: false, used: 0, limit: null, defaultLimit: 10, total: 0 },
    pending: 0               // comptes à valider (admin)
  };

  /* ---------- Appels au service ---------- */
  function api(method, path, body, timeoutMs) {
    var opts = { method: method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    var timer = null;
    if (timeoutMs) {
      var ctl = new AbortController();
      opts.signal = ctl.signal;
      timer = setTimeout(function () { ctl.abort(); }, timeoutMs);
    }
    return fetch(path, opts).then(function (r) {
      clearTimeout(timer);
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var err = new Error(j.error || 'Le service ne répond pas pour le moment.'); err.status = r.status; err.data = j; throw err; }
        return j;
      });
    }, function (err) {
      clearTimeout(timer);
      if (err && err.name === 'AbortError') { var slow = new Error('La création a pris trop de temps. Réessayez.'); slow.status = 504; throw slow; }
      throw err;
    });
  }
  var offlineError = function (err) { return err instanceof TypeError; };
  var errText = function (err) { return offlineError(err) ? 'Le service est injoignable. Vérifiez votre connexion.' : err.message; };

  function applyMe(me) {
    A.backend = true;
    A.accounts = Boolean(me.accounts);
    A.private = me.private !== false;
    A.offline = false;
    A.user = me.user || null;
    A.variants = Object.assign({ enabled: false, allowed: false, used: 0, limit: null, defaultLimit: 10, total: 0 }, me.variants || {});
    A.pending = me.pendingCount || 0;
    S.acct = A.user && A.user.status === 'approved' ? A.user : null;     // dernière session connue, pour le mode hors connexion
    save();
  }
  function refreshMe() {
    return api('GET', '/api/me').then(function (me) { applyMe(me); return me; });
  }

  /* ---------- Démarrage : que faut-il afficher ? ---------- */
  function init() {
    return fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) {
      if (!r.ok) return { none: true };
      return r.json().then(function (me) { return { me: me }; }, function () { return { none: true }; });
    }, function () { return { offline: true }; }).then(function (res) {
      if (res.me && typeof res.me.accounts === 'boolean') { applyMe(res.me); return decide(); }
      if (res.offline && S.acct) {          // hors connexion : on garde la dernière session connue
        A.backend = true; A.accounts = true; A.private = true; A.offline = true; A.user = S.acct;
        A.variants = Object.assign({}, A.variants, { enabled: false, allowed: false });
        return decide();
      }
      A.backend = false;
      return 'local';                       // hébergement statique : tout reste sur l'appareil
    });
  }

  function decide() {
    if (!A.accounts) return 'ready';
    var u = A.user;
    if (!u) {
      if (!A.private) return 'ready';
      showAuth('login');
      return 'auth';
    }
    if (u.mustChange && !A.offline) { showMustChange(); return 'change'; }
    if (u.status === 'pending') { showPending(); return 'pending'; }
    if (u.status !== 'approved') { A.user = null; showAuth('login'); return 'auth'; }
    return 'ready';
  }

  /** Après une connexion ou une validation : charge les exercices (ou revient à l'écran en cours). */
  function enter() {
    var state = decide();
    if (state !== 'ready') return;
    document.body.classList.remove('gate');
    if (U.started()) { U.route(); onStarted(); return; }
    U.startApp().catch(function () { U.failScreen('Le service ne répond pas pour le moment.'); });
  }

  /* ---------- Écrans plein cadre : connexion, attente, mot de passe ---------- */
  function gate(card) {
    document.body.classList.add('gate');
    U.closeSheet();
    U.main.replaceChildren(el('div', { class: 'authwrap' }, card));
    window.scrollTo(0, 0);
  }

  function pwField(label, props) {
    var input = el('input', Object.assign({ type: 'password', required: true, 'aria-label': label }, props));
    var eye = el('button', { class: 'eye', type: 'button', 'aria-label': 'Afficher le mot de passe', html: icon('eye'), onclick: function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      eye.innerHTML = icon(show ? 'eyeoff' : 'eye');
      eye.setAttribute('aria-label', show ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
    } });
    return { input: input, node: el('label', { class: 'fld' }, el('span', null, label), el('span', { class: 'pw' }, input, eye)) };
  }
  function textField(label, props, hint) {
    var input = el('input', Object.assign({ type: 'text', required: true }, props));
    return { input: input, node: el('label', { class: 'fld' }, el('span', null, label), input, hint ? el('small', null, hint) : null) };
  }
  function submitting(btn, label, on) { btn.disabled = on; btn.textContent = on ? 'Un instant…' : label; }

  function showAuth(mode) {
    var register = mode === 'register';
    var err = el('p', { class: 'ferr', role: 'alert', hidden: true });
    var user = textField('Identifiant', { autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', maxlength: '30' },
      register ? 'De 3 à 30 caractères : lettres, chiffres, point, tiret.' : null);
    var pw = pwField('Mot de passe', { autocomplete: register ? 'new-password' : 'current-password', maxlength: '128', minlength: register ? '8' : null });
    var role = 'student';
    var roleBox = null;
    if (register) {
      var pick = function (value, title, text) {
        var b = el('button', { type: 'button', class: 'rolecard', 'aria-pressed': String(role === value), onclick: function () {
          role = value;
          roleBox.querySelectorAll('.rolecard').forEach(function (n) { n.setAttribute('aria-pressed', String(n.dataset.role === role)); });
        }, 'data-role': value }, el('b', null, title), el('small', null, text));
        return b;
      };
      roleBox = el('div', { class: 'roles', role: 'group', 'aria-label': 'Je suis' },
        pick('student', 'Élève', 'Je révise avec les annales.'),
        pick('teacher', 'Professeur', 'Je suis mes élèves et je crée des variantes.'));
    }
    var label = register ? 'Créer mon compte' : 'Se connecter';
    var btn = el('button', { class: 'btn primary', type: 'submit' }, label);
    var form = el('form', { class: 'form', novalidate: true },
      user.node, pw.node,
      register ? el('small', { class: 'fhint' }, 'Le mot de passe a au moins 8 caractères. Il ne peut pas être récupéré par e-mail : en cas d\'oubli, l\'administrateur en donne un nouveau.') : null,
      register ? el('div', { class: 'fld' }, el('span', null, 'Je suis'), roleBox) : null,
      err, btn);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      err.hidden = true;
      if (!user.input.value.trim() || !pw.input.value) { err.textContent = 'Saisissez votre identifiant et votre mot de passe.'; err.hidden = false; return; }
      submitting(btn, label, true);
      api('POST', register ? '/api/register' : '/api/login', { username: user.input.value, password: pw.input.value, role: register ? role : undefined })
        .then(function () { return refreshMe(); })
        .then(function () { return A.user && A.user.status === 'approved' ? mergeLogin() : null; })
        .then(function () { enter(); })
        .catch(function (e) { err.textContent = errText(e); err.hidden = false; submitting(btn, label, false); });
    });
    var tabs = el('div', { class: 'seg' },
      el('button', { type: 'button', 'aria-pressed': String(!register), onclick: function () { showAuth('login'); } }, 'Se connecter'),
      el('button', { type: 'button', 'aria-pressed': String(register), onclick: function () { showAuth('register'); } }, 'Créer un compte'));
    var back = U.started() ? el('button', { class: 'linkbtn', type: 'button', onclick: function () { document.body.classList.remove('gate'); U.route(); } }, 'Retour à l\'application') : null;
    gate(el('div', { class: 'authcard' },
      el('div', { class: 'logo big', 'aria-hidden': 'true' }, 'BFEM'),
      el('h1', null, 'Annales BFEM'),
      el('p', { class: 'muted' }, 'Accès réservé aux élèves et aux professeurs. L\'administrateur valide chaque nouveau compte.'),
      tabs, form, back));
  }

  function showPending() {
    var card = el('div', { class: 'authcard' });
    var status = el('p', { class: 'muted', role: 'status', 'aria-live': 'polite' }, 'Cette page se met à jour toute seule.');
    var check = function (manual) {
      if (!card.isConnected) return clearInterval(timer);
      refreshMe().then(function () {
        if (A.user && A.user.status === 'approved') { clearInterval(timer); mergeLogin().then(enter, enter); }
        else if (!A.user) { clearInterval(timer); decide(); }
        else if (manual) status.textContent = 'Pas encore validé. Réessayez dans un moment.';
      }).catch(function () { if (manual) status.textContent = 'Le service est injoignable. Vérifiez votre connexion.'; });
    };
    var timer = setInterval(check, 20000);
    card.append(
      el('div', { class: 'hourglass', html: icon('hourglass') }),
      el('h1', null, 'Compte en attente de validation'),
      el('p', null, 'Votre compte « ' + A.user.username + ' » (' + ROLE_LABEL[A.user.role].toLowerCase() + ') est créé. L\'administrateur doit le valider avant que vous puissiez voir les exercices.'),
      status,
      el('button', { class: 'btn primary', type: 'button', onclick: function () { check(true); } }, 'Vérifier maintenant'),
      el('button', { class: 'btn', type: 'button', onclick: function () { logout(); } }, 'Se déconnecter'));
    gate(card);
  }

  function showMustChange() {
    var err = el('p', { class: 'ferr', role: 'alert', hidden: true });
    var cur = pwField('Mot de passe temporaire', { autocomplete: 'current-password', maxlength: '128' });
    var next = pwField('Nouveau mot de passe', { autocomplete: 'new-password', maxlength: '128', minlength: '8' });
    var btn = el('button', { class: 'btn primary', type: 'submit' }, 'Enregistrer');
    var form = el('form', { class: 'form', novalidate: true }, cur.node, next.node,
      el('small', { class: 'fhint' }, 'Au moins 8 caractères.'), err, btn);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      err.hidden = true;
      submitting(btn, 'Enregistrer', true);
      api('POST', '/api/password', { current: cur.input.value, next: next.input.value })
        .then(refreshMe).then(function () { toast('Mot de passe modifié'); enter(); })
        .catch(function (e) { err.textContent = errText(e); err.hidden = false; submitting(btn, 'Enregistrer', false); });
    });
    gate(el('div', { class: 'authcard' },
      el('h1', null, 'Choisissez un nouveau mot de passe'),
      el('p', { class: 'muted' }, 'L\'administrateur vous a donné un mot de passe temporaire. Choisissez le vôtre pour continuer.'),
      form,
      el('button', { class: 'linkbtn', type: 'button', onclick: function () { logout(); } }, 'Se déconnecter')));
  }

  /* ---------- Déconnexion et effacement local ---------- */
  function wipeLocal() {
    S.done = {}; S.fav = {}; S.queue = {}; S.acct = null; save();
    try { localStorage.removeItem('bfem:variants:v1'); } catch (_) { /* ignoré */ }
    // les exercices enregistrés pour le mode hors connexion appartiennent au compte : on les retire de l'appareil
    if (window.caches) {
      return caches.keys().then(function (keys) {
        return Promise.all(keys.filter(function (k) { return /^bfem-/.test(k); }).map(function (k) { return caches.delete(k); }));
      }).catch(function () { /* ignoré */ });
    }
    return Promise.resolve();
  }
  function logout() {
    return flush().catch(function () { /* on se déconnecte quand même */ })
      .then(function () { return api('POST', '/api/logout').catch(function () { /* hors connexion : le cookie expirera */ }); })
      .then(wipeLocal)
      .then(function () { location.hash = ''; location.reload(); });
  }
  function sessionLost() {
    A.user = null; S.acct = null; save();
    toast('Votre session a expiré. Reconnectez-vous.', 4000);
    if (A.private) showAuth('login');
  }

  /* ---------- Synchronisation de la progression ---------- */
  var flushing = false, flushTimer = null;
  var synced = function () { return Boolean(A.backend && A.accounts && A.user && A.user.status === 'approved'); };

  function onProgress(id) {
    if (!synced() || A.offline) return;
    S.queue = S.queue || {};
    S.queue[id] = { done: Boolean(S.done[id]), fav: Boolean(S.fav[id]) };
    save();
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 500);
  }

  function flush() {
    var ids = Object.keys(S.queue || {});
    if (!ids.length) return Promise.resolve(true);
    if (flushing || !synced() || !navigator.onLine) return Promise.resolve(false);
    flushing = true;
    var batch = ids.slice(0, 400).map(function (id) { return { id: id, done: S.queue[id].done, fav: S.queue[id].fav }; });
    return api('PUT', '/api/progress', { items: batch }).then(function () {
      batch.forEach(function (it) {
        var q = S.queue[it.id];
        if (q && q.done === it.done && q.fav === it.fav) delete S.queue[it.id];   // modifié entre-temps : on le renverra
      });
      save();
      flushing = false;
      return Object.keys(S.queue).length ? flush() : true;
    }).catch(function (err) {
      flushing = false;
      if (err.status === 401 || err.status === 403) sessionLost();
      return false;
    });
  }

  /** Lit la progression du compte. merge = vrai juste après une connexion : on garde aussi ce qui est déjà sur l'appareil. */
  function pull(merge) {
    return api('GET', '/api/progress').then(function (res) {
      var srv = { done: {}, fav: {} };
      res.items.forEach(function (it) { if (it.done) srv.done[it.id] = 1; if (it.fav) srv.fav[it.id] = 1; });
      S.queue = S.queue || {};
      var nd = {}, nf = {};
      if (merge) {
        var ids = {};
        [S.done, S.fav, srv.done, srv.fav].forEach(function (o) { Object.keys(o).forEach(function (id) { ids[id] = 1; }); });
        Object.keys(ids).forEach(function (id) {
          var d = Boolean(S.done[id] || srv.done[id]), f = Boolean(S.fav[id] || srv.fav[id]);
          if (d) nd[id] = 1;
          if (f) nf[id] = 1;
          if (d !== Boolean(srv.done[id]) || f !== Boolean(srv.fav[id])) S.queue[id] = { done: d, fav: f };   // à envoyer au compte
        });
      } else {
        Object.keys(srv.done).forEach(function (id) { nd[id] = 1; });
        Object.keys(srv.fav).forEach(function (id) { nf[id] = 1; });
        Object.keys(S.queue).forEach(function (id) {       // les modifications pas encore envoyées gagnent
          if (S.queue[id].done) nd[id] = 1; else delete nd[id];
          if (S.queue[id].fav) nf[id] = 1; else delete nf[id];
        });
      }
      S.done = nd; S.fav = nf; save();
      U.refresh();
      return flush();
    });
  }
  var mergeLogin = function () { return pull(true).catch(function () { /* la progression locale reste utilisable */ }); };

  /** Appelé par l'application une fois les exercices chargés. */
  function onStarted() {
    if (!synced() || A.offline) return;
    flush().then(function () { return pull(false); }).catch(function () { /* hors connexion : on garde la copie locale */ });
  }
  window.addEventListener('online', function () { if (synced() && !A.offline) flush(); });

  function onReset() {
    S.queue = {}; save();
    if (synced() && !A.offline) api('DELETE', '/api/progress').catch(function () { toast('La progression du compte n\'a pas pu être effacée. Réessayez.', 4000); });
  }

  /* ---------- Section « Mon compte » de la feuille de réglages ---------- */
  function copyText(text) {
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { toast('Copié'); }, function () { toast(text, 6000); });
    else toast(text, 6000);
  }
  function relTime(iso) {
    if (!iso) return 'jamais';
    var days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
    if (days <= 0) return "aujourd'hui";
    if (days === 1) return 'hier';
    if (days < 14) return 'il y a ' + days + ' jours';
    if (days < 60) return 'il y a ' + Math.floor(days / 7) + ' semaines';
    return 'il y a ' + Math.floor(days / 30) + ' mois';
  }
  var initial = function (name) { return String(name || '?').charAt(0).toUpperCase(); };
  var plural = function (n, one, many) { return n + ' ' + (n > 1 ? many : one); };

  /** Dessine la section, puis la remet à jour une fois avec les chiffres du serveur (quota du jour, comptes à valider). */
  var lastMeAt = 0;
  function renderSheet(box) {
    paintSheet(box);
    if (A.user && !A.offline && Date.now() - lastMeAt > 5000) {
      lastMeAt = Date.now();
      refreshMe().then(function () { if (box.isConnected) paintSheet(box); }, function () { /* hors connexion : on garde ce qui est affiché */ });
    }
  }

  function paintSheet(box) {
    var section = box.parentNode;
    section.hidden = !(A.backend && A.accounts);
    box.replaceChildren();
    if (section.hidden) return;
    var u = A.user;

    if (!u) {
      box.append(
        el('p', null, 'Créez un compte pour retrouver vos exercices faits et vos favoris sur tous vos appareils.'),
        el('div', { class: 'btnrow' },
          el('button', { class: 'btn primary', type: 'button', onclick: function () { U.closeSheet().then(function () { showAuth('login'); }); } }, 'Se connecter'),
          el('button', { class: 'btn', type: 'button', onclick: function () { U.closeSheet().then(function () { showAuth('register'); }); } }, 'Créer un compte')));
      return;
    }

    var queued = Object.keys(S.queue || {}).length;
    var line = A.offline ? 'Hors connexion : vos modifications seront envoyées au retour du réseau.'
      : queued ? plural(queued, 'modification sera envoyée', 'modifications seront envoyées') + ' à votre compte.'
      : 'Votre progression est enregistrée dans votre compte.';
    box.append(
      el('div', { class: 'whoami' },
        el('span', { class: 'avatar' }, initial(u.username)),
        el('div', null, el('b', null, u.username), el('span', { class: 'badge' }, ROLE_LABEL[u.role] || u.role))),
      el('p', { class: 'muted', style: 'margin-top:8px' }, line));

    var links = el('div', { class: 'btnrow col' });
    var go = function (hash) { return function (ev) { ev.preventDefault(); U.closeSheet().then(function () { U.go(hash); }); }; };
    if (u.role === 'teacher' || u.role === 'admin') {
      links.append(el('a', { class: 'btn', href: '#/classes', onclick: go('#/classes') }, el('span', { html: icon('users') }), 'Mes classes'));
      if (A.variants.allowed) {
        links.append(el('a', { class: 'btn', href: '#/variants', onclick: go('#/variants') }, el('span', { html: icon('sparkle') }), 'Mes variantes',
          A.variants.total ? el('span', { class: 'count neutral' }, String(A.variants.total)) : null));
      }
    }
    if (u.role === 'admin') {
      links.append(el('a', { class: 'btn', href: '#/admin', onclick: go('#/admin') }, el('span', { html: icon('shield') }), 'Administration',
        A.pending ? el('span', { class: 'count' }, String(A.pending)) : null));
    }
    if (links.children.length) box.append(links);
    if (A.variants.allowed) box.append(el('p', { class: 'muted vquota', style: 'margin-top:10px' }, quotaText()));

    if (u.role === 'student' && !A.offline) box.append(studentClasses());

    // changer le mot de passe, se déconnecter, supprimer le compte
    var actions = el('div', { class: 'btnrow col acct-actions' });
    var pwForm = null;
    actions.append(
      el('button', { class: 'btn', type: 'button', onclick: function () {
        if (pwForm) { pwForm.remove(); pwForm = null; return; }
        pwForm = passwordForm(function () { pwForm.remove(); pwForm = null; });
        actions.after(pwForm);
      } }, 'Changer le mot de passe'),
      el('button', { class: 'btn', type: 'button', onclick: function () { logout(); } }, el('span', { html: icon('logout') }), 'Se déconnecter'),
      el('button', { class: 'btn danger', type: 'button', onclick: function () { deleteForm(box); } }, 'Supprimer mon compte'));
    box.append(actions);
  }

  function passwordForm(done) {
    var err = el('p', { class: 'ferr', role: 'alert', hidden: true });
    var cur = pwField('Mot de passe actuel', { autocomplete: 'current-password', maxlength: '128' });
    var next = pwField('Nouveau mot de passe', { autocomplete: 'new-password', maxlength: '128', minlength: '8' });
    var btn = el('button', { class: 'btn primary', type: 'submit' }, 'Enregistrer');
    var form = el('form', { class: 'form inline', novalidate: true }, cur.node, next.node, err, btn);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      err.hidden = true;
      submitting(btn, 'Enregistrer', true);
      api('POST', '/api/password', { current: cur.input.value, next: next.input.value })
        .then(function () { toast('Mot de passe modifié'); done(); })
        .catch(function (e) { err.textContent = errText(e); err.hidden = false; submitting(btn, 'Enregistrer', false); });
    });
    return form;
  }

  function deleteForm(box) {
    if (box.querySelector('.delform')) return;
    var err = el('p', { class: 'ferr', role: 'alert', hidden: true });
    var pw = pwField('Votre mot de passe', { autocomplete: 'current-password', maxlength: '128' });
    var btn = el('button', { class: 'btn danger', type: 'submit' }, 'Supprimer définitivement');
    var form = el('form', { class: 'form inline delform', novalidate: true },
      el('p', null, 'Le compte, la progression et les appartenances aux classes seront supprimés. Cette action est définitive.'), pw.node, err, btn);
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      err.hidden = true;
      submitting(btn, 'Supprimer définitivement', true);
      api('DELETE', '/api/account', { password: pw.input.value })
        .then(wipeLocal).then(function () { location.hash = ''; location.reload(); })
        .catch(function (e) { err.textContent = errText(e); err.hidden = false; submitting(btn, 'Supprimer définitivement', false); });
    });
    box.append(form);
    pw.input.focus();
  }

  function studentClasses() {
    var wrap = el('div', { class: 'myclass' }, el('h4', null, 'Ma classe'));
    var list = el('div', { class: 'cl-list' });
    var err = el('p', { class: 'ferr', role: 'alert', hidden: true });
    var code = el('input', { type: 'text', placeholder: 'Code à 6 caractères', maxlength: '8', autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Code de la classe' });
    var btn = el('button', { class: 'btn', type: 'submit' }, 'Rejoindre');
    var form = el('form', { class: 'joinform' }, code, btn);
    var load = function () {
      api('GET', '/api/classes').then(function (res) {
        list.replaceChildren();
        if (!res.joined.length) list.append(el('p', { class: 'muted' }, 'Vous n\'êtes dans aucune classe. Demandez le code à votre professeur.'));
        res.joined.forEach(function (c) {
          list.append(el('div', { class: 'cl-row' },
            el('div', null, el('b', null, c.name), el('small', null, 'Professeur : ' + c.teacher)),
            el('button', { class: 'btn small', type: 'button', onclick: function () {
              if (!confirm('Quitter la classe « ' + c.name + ' » ?')) return;
              api('DELETE', '/api/classes/' + c.id + '/membership').then(load).catch(function (e) { toast(errText(e), 4000); });
            } }, 'Quitter')));
        });
      }).catch(function () { list.replaceChildren(el('p', { class: 'muted' }, 'Les classes ne sont pas disponibles pour le moment.')); });
    };
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      err.hidden = true;
      submitting(btn, 'Rejoindre', true);
      api('POST', '/api/classes/join', { code: code.value })
        .then(function (res) { code.value = ''; toast('Vous avez rejoint « ' + res.class.name + ' »'); load(); })
        .catch(function (e) { err.textContent = errText(e); err.hidden = false; })
        .then(function () { submitting(btn, 'Rejoindre', false); });
    });
    wrap.append(list, form, err, el('small', { class: 'muted' }, 'Votre professeur voit les exercices que vous avez faits, pas vos favoris. Vous pouvez quitter la classe à tout moment.'));
    load();
    return wrap;
  }

  /* ---------- Pages : administration et classes ---------- */
  function canOpenPage(page) {
    var u = A.user;
    if (!u || u.status !== 'approved' || A.offline) return false;
    if (page === 'admin') return u.role === 'admin';
    if (page === 'classes') return u.role === 'teacher' || u.role === 'admin';
    if (page === 'variants') return A.variants.allowed;
    return false;
  }
  function pageTitle(r) {
    if (r.page === 'admin') return 'Administration';
    if (r.page === 'variants') return r.args[0] ? 'Variante' : 'Mes variantes';
    return r.args[0] ? 'Suivi de la classe' : 'Mes classes';
  }

  function pageShell(title, subtitle, parent, nav) {
    var back = el('a', { class: 'icon-btn', href: parent, 'aria-label': 'Retour', html: icon('back'), onclick: function (ev) {
      if (nav.prevBase === parent) { ev.preventDefault(); history.back(); }
    } });
    var body = el('div', { class: 'wrap pagebody' });
    U.main.replaceChildren(el('div', { class: 'screen' },
      el('header', { class: 'hero compact' }, el('div', { class: 'wrap' }, el('div', { class: 'barrow' }, back,
        el('div', { class: 'bt' }, el('h1', null, title), subtitle ? el('div', { class: 'stats' }, subtitle) : null),
        el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mon compte et réglages', html: icon('user'), onclick: U.openSheet })))),
      body));
    return body;
  }
  function loading(body) { body.replaceChildren(el('div', { class: 'vloading', role: 'status', style: 'margin-top:18px' }, el('span', { class: 'spin', 'aria-hidden': 'true' }), el('div', null, 'Chargement…'))); }
  function failed(body, err, retry) {
    body.replaceChildren(el('div', { class: 'verr', role: 'alert', style: 'margin-top:18px' }, el('p', null, errText(err)),
      el('button', { class: 'btn', type: 'button', onclick: retry }, 'Réessayer')));
  }

  function renderPage(r, nav) {
    var parent = '#/' + (S.last || 'math');
    if (r.page === 'admin') return renderAdmin(parent, nav);
    if (r.page === 'variants') return r.args[0] ? renderVariantDetail(Number(r.args[0]), nav) : renderVariants(parent, nav);
    if (r.args[0]) return renderClass(Number(r.args[0]), nav);
    return renderClasses(parent, nav);
  }

  /* ---- Administration ---- */
  function renderAdmin(parent, nav) {
    var body = pageShell('Administration', 'Validez les accès et gérez les comptes', parent, nav);
    var state = { users: [], filter: 'pending' };
    var tempBox = {};   // identifiant -> mot de passe temporaire à afficher

    function load() {
      loading(body);
      api('GET', '/api/admin/users').then(function (res) { state.users = res.users; state.defaultLimit = res.defaultLimit; paint(); }, function (e) { failed(body, e, load); });
    }
    function act(promise, ok) {
      return promise.then(function (res) { if (ok) toast(ok); return res; }, function (e) { toast(errText(e), 4500); throw e; });
    }
    var count = function (status) { return state.users.filter(function (x) { return x.status === status; }).length; };

    function paint() {
      A.pending = count('pending');
      var filters = [['pending', 'À valider', count('pending')], ['approved', 'Validés', count('approved')], ['rejected', 'Refusés', count('rejected')], ['all', 'Tous', state.users.length]];
      var chips = el('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrer les comptes' }, filters.map(function (f) {
        return el('button', { class: 'chip', type: 'button', 'aria-pressed': String(state.filter === f[0]), onclick: function () { state.filter = f[0]; paint(); } },
          f[1], el('span', { class: 'n' }, String(f[2])));
      }));
      var shown = state.users.filter(function (x) { return state.filter === 'all' || x.status === state.filter; });
      var list = el('div', { class: 'cards', style: 'margin-top:14px' });
      if (!shown.length) list.append(el('div', { class: 'empty' }, el('b', null, state.filter === 'pending' ? 'Aucun compte en attente' : 'Aucun compte'), el('span', null, 'Les nouveaux comptes apparaîtront ici.')));
      shown.forEach(function (x) { list.append(userCard(x)); });
      body.replaceChildren(el('div', { class: 'filters' }, chips), list);
    }

    /** « Variantes : 3 aujourd'hui sur 10 · 25 au total » */
    function variantStat(x) {
      var limit = x.role === 'admin' ? null : (x.variantLimit === null ? state.defaultLimit : x.variantLimit);
      return 'Variantes : ' + x.variantsToday + ' aujourd\'hui' + (limit === null ? ' (sans limite)' : ' sur ' + limit + (x.variantLimit === null ? ' (limite par défaut)' : '')) + ' · ' + x.variantsTotal + ' en historique';
    }

    function userCard(x) {
      var created = new Date(x.createdAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
      var statusBadge = x.status === 'pending' ? el('span', { class: 'badge warn' }, 'En attente') : x.status === 'rejected' ? el('span', { class: 'badge bad' }, 'Refusé') : null;
      var card = el('article', { class: 'ucard' },
        el('div', { class: 'uhead' },
          el('span', { class: 'avatar' }, initial(x.username)),
          el('div', { class: 'ubody' },
            el('div', { class: 'uname' }, el('b', null, x.username), x.self ? el('span', { class: 'badge' }, 'Vous') : null, statusBadge),
            el('small', null, ROLE_LABEL[x.role] + ' · inscrit le ' + created + ' · connecté ' + relTime(x.lastLoginAt)),
            x.role !== 'student' && x.status === 'approved' ? el('small', { class: 'vstat' }, variantStat(x)) : null)));
      if (x.self) return card;
      var row = el('div', { class: 'uact' });
      var reload = function () { return load(); };
      var base = '/api/admin/users/' + x.id;
      if (x.status !== 'approved') {
        row.append(el('button', { class: 'btn primary small', type: 'button', onclick: function () { act(api('POST', base + '/approve'), 'Compte validé').then(reload); } }, 'Valider'));
      }
      if (x.status === 'pending') {
        row.append(el('button', { class: 'btn small', type: 'button', onclick: function () {
          if (confirm('Refuser l\'accès de « ' + x.username + ' » ?')) act(api('POST', base + '/reject'), 'Accès refusé').then(reload);
        } }, 'Refuser'));
      }
      if (x.status === 'approved') {
        var sel = el('select', { class: 'yearsel small', 'aria-label': 'Profil de ' + x.username }, ['student', 'teacher', 'admin'].map(function (role) {
          return el('option', { value: role }, ROLE_LABEL[role]);
        }));
        sel.value = x.role;
        sel.addEventListener('change', function () {
          if (!confirm('Changer le profil de « ' + x.username + ' » en « ' + ROLE_LABEL[sel.value].toLowerCase() + ' » ?')) { sel.value = x.role; return; }
          act(api('POST', base + '/role', { role: sel.value }), 'Profil modifié').then(reload, function () { sel.value = x.role; });
        });
        row.append(sel);
        if (x.role === 'teacher') {
          // limite de variantes par jour : « Défaut » ou une valeur choisie par l'admin (les valeurs hors liste sont ajoutées)
          var steps = [5, 10, 15, 20, 30, 50, 100];
          if (x.variantLimit !== null && steps.indexOf(x.variantLimit) < 0 && x.variantLimit !== 0) steps.push(x.variantLimit);
          steps.sort(function (a, b) { return a - b; });
          var lim = el('select', { class: 'yearsel small', 'aria-label': 'Variantes par jour pour ' + x.username },
            el('option', { value: 'default' }, 'Limite par défaut (' + state.defaultLimit + ')'),
            steps.map(function (n) { return el('option', { value: String(n) }, n + ' variantes par jour'); }),
            el('option', { value: '0' }, 'Variantes désactivées'));
          lim.value = x.variantLimit === null ? 'default' : String(x.variantLimit);
          lim.addEventListener('change', function () {
            var next = lim.value === 'default' ? null : Number(lim.value);
            act(api('POST', base + '/variant-limit', { limit: next }), 'Limite modifiée').then(reload, function () { lim.value = x.variantLimit === null ? 'default' : String(x.variantLimit); });
          });
          row.append(lim);
        }
        row.append(
          el('button', { class: 'btn small', type: 'button', onclick: function () {
            if (!confirm('Créer un mot de passe temporaire pour « ' + x.username + ' » ? Ses appareils seront déconnectés.')) return;
            act(api('POST', base + '/reset-password')).then(function (res) { tempBox[x.id] = res.password; paint(); });
          } }, 'Nouveau mot de passe'),
          el('button', { class: 'btn small', type: 'button', onclick: function () {
            if (confirm('Retirer l\'accès de « ' + x.username + ' » ?')) act(api('POST', base + '/reject'), 'Accès retiré').then(reload);
          } }, 'Retirer l\'accès'));
      }
      row.append(el('button', { class: 'btn small danger', type: 'button', onclick: function () {
        if (confirm('Supprimer définitivement le compte « ' + x.username + ' » et sa progression ?')) act(api('DELETE', base), 'Compte supprimé').then(reload);
      } }, 'Supprimer'));
      card.append(row);
      if (tempBox[x.id]) {
        card.append(el('div', { class: 'tempbox' },
          el('p', null, 'Mot de passe temporaire de « ' + x.username + ' », à lui communiquer. Il ne sera plus affiché.'),
          el('div', { class: 'tempcode' }, el('code', null, tempBox[x.id]),
            el('button', { class: 'btn small', type: 'button', onclick: function () { copyText(tempBox[x.id]); } }, el('span', { html: icon('copy') }), 'Copier'))));
      }
      return card;
    }
    load();
  }

  /* ---- Classes d'un professeur ---- */
  function renderClasses(parent, nav) {
    var body = pageShell('Mes classes', 'Suivez les exercices faits par vos élèves', parent, nav);
    var err = el('p', { class: 'ferr', role: 'alert', hidden: true });
    function load() {
      loading(body);
      api('GET', '/api/classes').then(function (res) { paint(res.owned); }, function (e) { failed(body, e, load); });
    }
    function paint(owned) {
      var input = el('input', { type: 'text', placeholder: 'Nom de la classe, par exemple 3e A', maxlength: '40', 'aria-label': 'Nom de la nouvelle classe', required: true });
      var btn = el('button', { class: 'btn primary', type: 'submit' }, 'Créer');
      var form = el('form', { class: 'joinform', style: 'margin-top:16px' }, input, btn);
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        err.hidden = true;
        submitting(btn, 'Créer', true);
        api('POST', '/api/classes', { name: input.value })
          .then(function (res) { toast('Classe créée'); U.go('#/classes/' + res.class.id); })
          .catch(function (e) { err.textContent = errText(e); err.hidden = false; submitting(btn, 'Créer', false); });
      });
      var list = el('div', { class: 'cards', style: 'margin-top:16px' });
      if (!owned.length) list.append(el('div', { class: 'empty' }, el('b', null, 'Aucune classe pour le moment'),
        el('span', null, 'Créez une classe, puis donnez son code à vos élèves. Ils le saisissent dans « Mon compte », section « Ma classe ».')));
      owned.forEach(function (c) {
        list.append(el('a', { class: 'ccard', href: '#/classes/' + c.id },
          el('div', null, el('b', null, c.name), el('small', null, plural(c.students, 'élève', 'élèves'))),
          el('span', { class: 'ccode', 'aria-label': 'Code ' + c.code.split('').join(' ') }, c.code),
          el('span', { class: 'chev', html: icon('chev') })));
      });
      body.replaceChildren(form, err, list);
    }
    load();
  }

  /* ---- Suivi d'une classe ---- */
  function renderClass(id, nav) {
    var body = pageShell('Suivi de la classe', null, '#/classes', nav);
    function load() {
      loading(body);
      api('GET', '/api/classes/' + id).then(paint, function (e) { failed(body, e, load); });
    }

    function paint(res) {
      var data = U.data(), total = 0;
      Object.keys(data).forEach(function (k) { total += data[k].exercises.length; });
      document.querySelector('.hero.compact h1').textContent = res.class.name;
      var statsEl = document.querySelector('.hero.compact .bt');
      var oldStats = statsEl.querySelector('.stats');
      if (oldStats) oldStats.remove();
      statsEl.append(el('div', { class: 'stats' }, plural(res.students.length, 'élève', 'élèves')));

      var codeBox = el('div', { class: 'codebox' },
        el('div', null, el('small', null, 'Code à donner à vos élèves'), el('div', { class: 'bigcode' }, res.class.code)),
        el('button', { class: 'btn small', type: 'button', onclick: function () { copyText(res.class.code); } }, el('span', { html: icon('copy') }), 'Copier'));

      var list = el('div', { class: 'cards', style: 'margin-top:14px' });
      if (!res.students.length) list.append(el('div', { class: 'empty' }, el('b', null, 'Aucun élève dans cette classe'),
        el('span', null, 'Les élèves rejoignent la classe avec le code ci-dessus, dans « Mon compte », section « Ma classe ».')));
      res.students.forEach(function (s) {
        var doneSet = {};
        s.done.forEach(function (x) { doneSet[x] = 1; });
        var pct = total ? Math.round(100 * s.done.length / total) : 0;
        var details = el('div', { class: 'sdetails', hidden: true });
        var toggle = el('button', { class: 'shead', type: 'button', 'aria-expanded': 'false', onclick: function () {
          var open = details.hidden;
          details.hidden = !open;
          toggle.setAttribute('aria-expanded', String(open));
          if (open && !details.firstChild) details.append(studentBreakdown(data, doneSet));
        } },
          el('span', { class: 'avatar' }, initial(s.username)),
          el('span', { class: 'sinfo' },
            el('b', null, s.username),
            el('small', null, plural(s.done.length, 'exercice fait', 'exercices faits') + ' sur ' + total + ' · actif ' + relTime(s.lastActivity)),
            el('span', { class: 'mini', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(s.done.length), 'aria-label': 'Progression de ' + s.username }, el('i', { style: 'width:' + pct + '%' }))),
          el('span', { class: 'chev', html: icon('chev') }));
        list.append(el('article', { class: 'scard' }, toggle, details,
          el('div', { class: 'sfoot', hidden: true })));
        var foot = list.lastChild.querySelector('.sfoot');
        foot.append(el('button', { class: 'btn small danger', type: 'button', onclick: function () {
          if (!confirm('Retirer « ' + s.username + ' » de la classe ?')) return;
          api('DELETE', '/api/classes/' + id + '/students/' + s.id).then(function () { toast('Élève retiré'); load(); }, function (e) { toast(errText(e), 4000); });
        } }, 'Retirer de la classe'));
        toggle.addEventListener('click', function () { foot.hidden = details.hidden; });
      });

      var del = el('button', { class: 'btn danger', type: 'button', style: 'margin-top:22px', onclick: function () {
        if (!confirm('Supprimer la classe « ' + res.class.name + ' » ? Les élèves ne sont pas supprimés.')) return;
        api('DELETE', '/api/classes/' + id).then(function () { toast('Classe supprimée'); U.go('#/classes'); }, function (e) { toast(errText(e), 4000); });
      } }, 'Supprimer la classe');
      body.replaceChildren(codeBox, list, del);
    }
    load();
  }

  /** Détail d'un élève : exercices faits par matière, puis par chapitre. */
  function studentBreakdown(data, doneSet) {
    var out = el('div', { class: 'bd' });
    U.SUBS.forEach(function (sub) {
      var d = data[sub.id];
      var done = d.exercises.filter(function (e) { return doneSet[e.id]; }).length;
      var section = el('div', { class: 'bd-sub' }, el('div', { class: 'bd-title' }, el('b', null, d.name), el('span', null, done + ' / ' + d.exercises.length)));
      d.chapters.forEach(function (ch) {
        var items = d.exercises.filter(function (e) { return e.tags.indexOf(ch.id) >= 0; });
        if (!items.length) return;
        var n = items.filter(function (e) { return doneSet[e.id]; }).length;
        section.append(el('div', { class: 'bd-row' + (n === items.length ? ' full' : '') },
          el('span', { class: 'code' }, U.code(ch.id)), el('span', { class: 'bd-name' }, ch.title), el('span', { class: 'bd-n' }, n + '/' + items.length)));
      });
      out.append(section);
    });
    return out;
  }

  /* ---------- Variantes d'exercices : création, historique, PDF ----------
     Les variantes sont créées et enregistrées par le service (réservé aux profs et à l'admin).
     Chaque compte a une limite par jour (10 par défaut) que l'administrateur peut changer. */
  var VLEVELS = [
    { id: 'easier', label: 'Plus facile', short: 'facile' },
    { id: 'similar', label: 'Similaire', short: 'similaire' },
    { id: 'harder', label: 'Plus difficile', short: 'difficile' }
  ];
  var vLevel = function (id) { return VLEVELS.filter(function (l) { return l.id === id; })[0] || VLEVELS[1]; };
  var canVariants = function () { return Boolean(A.backend && A.variants && A.variants.allowed && !A.offline); };
  var limitReached = function () { return A.variants.limit !== null && A.variants.used >= A.variants.limit; };

  function quotaText() {
    var v = A.variants;
    if (v.limit === null) return 'Aucune limite de variantes pour votre compte.';
    if (v.limit === 0) return 'La création de variantes est désactivée pour votre compte. Contactez l\'administrateur.';
    var base = v.used + ' variante' + (v.used > 1 ? 's' : '') + ' créée' + (v.used > 1 ? 's' : '') + ' aujourd\'hui, sur ' + v.limit + ' autorisée' + (v.limit > 1 ? 's' : '') + '. ';
    return base + (v.used >= v.limit ? 'Limite atteinte : contactez l\'administrateur pour en créer davantage.' : 'Besoin de plus ? Contactez l\'administrateur.');
  }
  function updateQuota(q) {
    if (!q) return;
    A.variants.used = q.used;
    A.variants.limit = q.limit;
  }
  function exerciseOf(id) {
    var d = U.data();
    return d && d.pc ? d.pc.exercises.filter(function (e) { return e.id === id; })[0] : null;
  }
  function exerciseLabel(id) {
    var e = exerciseOf(id);
    return e ? 'BFEM ' + e.year + ' · ' + e.label + (e.session ? ' (' + e.session + ')' : '') : id;
  }
  var dateText = function (iso) { return new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };

  /** Télécharge le PDF d'une variante enregistrée. */
  function downloadPdf(v, btn) {
    var label = btn.lastChild.textContent;
    btn.disabled = true;
    btn.lastChild.textContent = 'Préparation du PDF…';
    var e = exerciseOf(v.exerciseId);
    var name = 'variante-pc-' + (e ? e.year + '-' + U.norm(e.label).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : v.exerciseId) + '-' + vLevel(v.level).short + '.pdf';
    fetch('/api/variants/' + v.id + '/pdf', { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (j) { throw new Error(j.error || "Le PDF n'a pas pu être créé."); });
      return r.blob();
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      var a = el('a', { href: url, download: name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      toast('PDF téléchargé');
    }).catch(function (err) {
      toast(offlineError(err) ? 'Le service est injoignable. Vérifiez votre connexion.' : err.message, 4500);
    }).then(function () {
      btn.disabled = false;
      btn.lastChild.textContent = label;
    });
  }

  /** Carte d'une variante : énoncé, corrigé, PDF, suppression. opts : { onAgain, onDeleted, showSource }. */
  function variantCard(v, opts) {
    var L = vLevel(v.level);
    var sol = el('div', { class: 'vsol', hidden: true },
      el('p', { class: 'vwarn' }, 'Corrigé écrit par une IA : vérifiez-le avec votre professeur.'),
      el('div', { class: 'vtext' }, v.solution));
    var solBtn = el('button', { class: 'btn', type: 'button', 'aria-expanded': 'false', onclick: function () {
      var open = sol.hidden;
      sol.hidden = !open;
      solBtn.setAttribute('aria-expanded', String(open));
      solBtn.textContent = open ? 'Masquer le corrigé' : 'Afficher le corrigé';
    } }, 'Afficher le corrigé');
    var pdfBtn = el('button', { class: 'btn primary', type: 'button', onclick: function () { downloadPdf(v, pdfBtn); } },
      el('span', { html: icon('download') }), 'Télécharger en PDF');
    var actions = el('div', { class: 'vact' }, pdfBtn, solBtn, sol);
    if (opts && opts.onAgain) {
      var again = el('button', { class: 'btn', type: 'button', disabled: limitReached(), onclick: function () { opts.onAgain(v.level); } },
        el('span', { html: icon('refresh') }), 'Créer une autre version');
      actions.append(again);
    }
    actions.append(el('button', { class: 'btn danger', type: 'button', onclick: function () {
      if (!confirm('Supprimer cette variante de votre historique ? Elle comptera toujours dans la limite du jour.')) return;
      api('DELETE', '/api/variants/' + v.id).then(function () {
        A.variants.total = Math.max(0, (A.variants.total || 1) - 1);
        toast('Variante supprimée');
        if (opts && opts.onDeleted) opts.onDeleted(v);
      }, function (e) { toast(errText(e), 4500); });
    } }, 'Supprimer'));
    return el('article', { class: 'vcard' },
      el('div', { class: 'vtop' }, el('span', { class: 'badge' }, 'Variante ' + L.short), el('span', { class: 'vdate' }, dateText(v.createdAt))),
      el('h4', null, v.title),
      v.points ? el('p', { class: 'vpts' }, v.points) : null,
      opts && opts.showSource ? el('p', { class: 'vsrc' }, 'D\'après ', el('a', { href: sourceHash(v.exerciseId) }, exerciseLabel(v.exerciseId))) : null,
      el('div', { class: 'vtext' }, v.statement),
      actions,
      el('p', { class: 'vnote' }, 'Variante créée par une IA et enregistrée dans votre historique.'));
  }
  function sourceHash(exerciseId) {
    var e = exerciseOf(exerciseId);
    return e ? '#/pc/y/' + e.year + '/e/' + exerciseId : '#/pc';
  }

  /** Section « Variante » sous l'énoncé d'un exercice de physique-chimie (null si non autorisé). */
  function variantSection(e) {
    if (!canVariants()) return null;
    var sec = el('section', { class: 'variant', id: 'v-variant', 'aria-labelledby': 'var-h' },
      el('h3', { id: 'var-h' }, 'Variante de cet exercice'),
      el('p', { class: 'vhint' }, 'Créez un nouvel exercice sur le même thème, avec son corrigé. Chaque variante est enregistrée dans votre historique.'));
    var row = el('div', { class: 'lvs', role: 'group', 'aria-label': 'Niveau de la variante' });
    var quota = el('p', { class: 'vquota' });
    var out = el('div', { class: 'vout', 'aria-live': 'polite' });
    var hist = el('div', { class: 'vhist' });
    sec.append(row, quota, out, hist);
    var st = { busy: false, saved: [] };

    var paintQuota = function () { quota.textContent = quotaText(); quota.classList.toggle('warn', limitReached()); };
    function paintRow() {
      row.replaceChildren.apply(row, VLEVELS.map(function (L) {
        return el('button', { class: 'lv', type: 'button', disabled: st.busy || limitReached(), onclick: function () { create(L.id); } }, L.label);
      }));
    }
    function paintHist() {
      hist.replaceChildren();
      if (!st.saved.length) return;
      hist.append(el('h4', null, 'Vos variantes de cet exercice'));
      st.saved.forEach(function (v) {
        hist.append(el('button', { class: 'hrow', type: 'button', onclick: function () { show(v); out.scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
          el('span', { class: 'badge' }, vLevel(v.level).short), el('span', { class: 'ht' }, v.title), el('small', null, dateText(v.createdAt))));
      });
      hist.append(el('a', { class: 'linkbtn', href: '#/variants' }, 'Voir tout l\'historique'));
    }
    function show(v) {
      out.replaceChildren(variantCard(v, {
        onAgain: create,
        onDeleted: function (gone) {
          st.saved = st.saved.filter(function (x) { return x.id !== gone.id; });
          out.replaceChildren();
          paintHist();
        }
      }));
    }
    function showError(msg) {
      out.replaceChildren(el('div', { class: 'verr', role: 'alert' }, el('p', null, msg)));
    }
    function create(level) {
      if (st.busy) return;
      if (!navigator.onLine) { showError('Pas de connexion. Pour créer une variante, il faut internet.'); return; }
      st.busy = true;
      paintRow();
      var sub = el('span', { class: 'sub' }, 'Cela prend en général 10 à 30 secondes.');
      var box = el('div', { class: 'vloading', role: 'status' }, el('span', { class: 'spin', 'aria-hidden': 'true' }),
        el('div', null, el('b', null, 'Création de la variante « ' + vLevel(level).label.toLowerCase() + ' »'), sub));
      out.replaceChildren(box);
      setTimeout(function () { if (box.isConnected) sub.textContent = "C'est un peu plus long que d'habitude, le service a pu s'endormir."; }, 25000);
      api('POST', '/api/variant', { id: e.id, level: level }, 100000).then(function (res) {
        updateQuota(res.quota);
        A.variants.total = (A.variants.total || 0) + 1;
        st.saved.unshift(res.variant);
        st.busy = false;
        paintQuota(); paintRow(); paintHist();
        if (sec.isConnected) show(res.variant); else toast('Variante prête, dans votre historique.', 4000);
      }, function (err) {
        st.busy = false;
        if (err.data && err.data.quota) updateQuota(err.data.quota);
        if (err.status === 401) { sessionLost(); return; }
        paintQuota(); paintRow();
        if (sec.isConnected) showError(errText(err));
      });
    }

    paintQuota(); paintRow();
    api('GET', '/api/variants?exercise=' + encodeURIComponent(e.id)).then(function (res) { st.saved = res.variants; paintHist(); }, function () { /* l'historique se chargera plus tard */ });
    return sec;
  }

  /* ---- Page « Mes variantes » : historique complet ---- */
  function renderVariants(parent, nav) {
    var body = pageShell('Mes variantes', 'Toutes vos variantes enregistrées', parent, nav);
    function load() {
      loading(body);
      api('GET', '/api/variants').then(function (res) { paint(res.variants); }, function (e) { failed(body, e, load); });
    }
    function paint(list) {
      A.variants.total = list.length;
      var kids = [el('p', { class: 'muted vquota' + (limitReached() ? ' warn' : ''), style: 'margin-top:16px' }, quotaText())];
      if (!list.length) {
        kids.push(el('div', { class: 'empty' }, el('b', null, 'Aucune variante pour le moment'),
          el('span', null, 'Ouvrez un exercice de physique-chimie et choisissez « Plus facile », « Similaire » ou « Plus difficile ».'),
          el('div', null, el('a', { class: 'btn', href: '#/pc' }, 'Aller à la physique-chimie'))));
      } else {
        var cards = el('div', { class: 'cards', style: 'margin-top:12px' });
        list.forEach(function (v) {
          cards.append(el('a', { class: 'ccard vlink', href: '#/variants/' + v.id },
            el('div', null,
              el('small', null, exerciseLabel(v.exerciseId) + ' · ' + dateText(v.createdAt)),
              el('b', null, v.title),
              el('span', { class: 'badge' }, 'Variante ' + vLevel(v.level).short)),
            el('span', { class: 'chev', html: icon('chev') })));
        });
        kids.push(cards);
      }
      body.replaceChildren.apply(body, kids);
    }
    load();
  }

  function renderVariantDetail(id, nav) {
    var body = pageShell('Variante', null, '#/variants', nav);
    function load() {
      loading(body);
      api('GET', '/api/variants/' + id).then(function (res) {
        body.replaceChildren(el('div', { style: 'margin-top:16px' }, variantCard(res.variant, {
          showSource: true,
          onDeleted: function () { U.go('#/variants'); }
        })));
      }, function (e) { failed(body, e, load); });
    }
    load();
  }

  /* ---------- Interface publique pour app.js ---------- */
  window.BFEM_ACCOUNT = {
    init: init,
    renderSheet: renderSheet,
    renderPage: renderPage,
    pageTitle: pageTitle,
    canOpenPage: canOpenPage,
    canVariants: canVariants,
    variantSection: variantSection,
    isSynced: synced,
    onProgress: onProgress,
    onReset: onReset,
    onStarted: onStarted
  };
})();
