/* Annales BFEM : application statique, sans dépendance.
   Navigation par adresse (#/matière/chapitre/…), progression enregistrée sur l'appareil. */
(function () {
  'use strict';

  var DATA = null;           // chargé après la connexion : data/data.js est réservé aux comptes validés
  var META = { images: 0, bytes: 0 };
  var main = document.getElementById('main');

  /* ---------- Outils ---------- */
  var $ = function (id) { return document.getElementById(id); };
  var norm = function (s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); };
  var pl = function (n, w) { return n + ' ' + w + (n > 1 ? 's' : ''); };
  var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };

  var ICONS = {
    back: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6h.01"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    chev: '<path d="m9 6 6 6-6 6"/>',
    left: '<path d="m15 6-6 6 6 6"/>',
    right: '<path d="m9 6 6 6-6 6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
    share: '<path d="M12 15V3M7.5 7.5 12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    math: '<path d="M3 13l3-2 4 9 6-16h5"/>',
    flask: '<path d="M9 3h6M10 3v6.5L4.7 18.2A2 2 0 0 0 6.4 21h11.2a2 2 0 0 0 1.7-2.8L14 9.5V3M7.5 15h9"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M3 3l18 18M10.6 10.6a3 3 0 0 0 4.2 4.2M9.9 5.2A9.9 9.9 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.1 6.1A17 17 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 4.1-.9"/>',
    hourglass: '<path d="M6 2h12M6 22h12M7 2v4.5L12 12l-5 5.5V22M17 2v4.5L12 12l5 5.5V22"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6z"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 21a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M21.5 21a6.5 6.5 0 0 0-4-6"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    phone: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18.5h2"/>',
    sparkle: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="m19 15 .7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
    leaf: '<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10z"/><path d="M2 21c0-3 1.9-5.4 5.1-6C9.5 14.5 12 13 13 12"/>'
  };
  function icon(name, cls) {
    return '<svg class="ic ' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + '</svg>';
  }

  /* Petit constructeur de DOM : le texte passe toujours par textContent. */
  function el(tag, props) {
    var n = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v == null || v === false) return;
        if (k === 'class') n.className = v;
        else if (k === 'html') n.innerHTML = v;      // uniquement des icônes écrites dans ce fichier
        else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
        else n.setAttribute(k, v === true ? '' : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var kid = arguments[i];
      if (Array.isArray(kid)) kid.forEach(add); else add(kid);
    }
    function add(x) {
      if (x == null || x === false) return;
      n.append(x.nodeType ? x : document.createTextNode(x));
    }
    return n;
  }

  /* ---------- Données ---------- */
  var SUBS = [
    { id: 'math', short: 'Maths', icon: 'math', ph: 'Ex. Thalès, vecteurs, racine…' },
    { id: 'pc', short: 'Phys.-Chimie', icon: 'flask', ph: 'Ex. lentille, acide, force…' },
    { id: 'svt', short: 'SVT', icon: 'leaf', ph: 'Ex. immunité, rein, roches…' }
  ];
  var BYID = new Map();
  var imageUrls = [];        // remplie par prepareData()
  var byYearDesc = function (a, b) { return b.year - a.year || a.p - b.p; };
  var byPage = function (a, b) { return a.p - b.p; };

  var TOTAL = 0;
  function prepareData(data) {
  DATA = data;
  SUBS.forEach(function (s) {
    var d = DATA[s.id];
    d.id = s.id;
    d.chById = new Map(d.chapters.map(function (c) { return [c.id, c]; }));
    d.chCount = new Map();
    d.exercises.forEach(function (e) {
      e.sub = s.id;
      BYID.set(e.id, e);
      var titles = e.tags.map(function (t) { var c = d.chById.get(t); return c ? c.title : ''; }).join(' ');
      e.hayT = norm([e.label, e.year, e.session, e.note, titles].join(' '));
      e.hay = e.hayT + ' ' + norm(e.search);
      e.tags.forEach(function (t) { d.chCount.set(t, (d.chCount.get(t) || 0) + 1); });
    });
    d.sorted = d.exercises.slice().sort(byYearDesc);
    d.years = Array.from(new Set(d.exercises.map(function (e) { return e.year; }))).sort(function (a, b) { return b - a; });
  });
  TOTAL = BYID.size;
  imageUrls.length = 0;
  BYID.forEach(function (e) { e.images.forEach(function (im) { imageUrls.push(new URL(im.src, document.baseURI).href); }); });
  META = window.BFEM_META || META;
  }
  var code =function (id) { return (id === '0' || id === 'X') ? 'Σ' : id; };

  /* ---------- État enregistré ---------- */
  var KEY = 'bfem:v1';
  var S = { done: {}, fav: {}, zoom: 1, view: 'chap', last: 'math', hint: 0, theme: 'light' };
  try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (_) { /* navigation privée */ }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (_) { /* ignoré */ } }
  var doneIn = function (list) { return list.filter(function (e) { return S.done[e.id]; }).length; };

  /* ---------- Adresses ---------- */
  function parse(hash) {
    var p = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    var r = { sub: null, ctx: null, val: null, ex: null, page: null, args: [] };
    if (p[0] === 'admin' || p[0] === 'classes') { r.page = p.shift(); r.args = p; return r; }   // pages des comptes
    if (!p.length || !DATA[p[0]]) return r;
    var dec = function (s) { try { return decodeURIComponent(s); } catch (_) { return s; } };
    r.sub = p.shift();
    if (p[0] === 'c' || p[0] === 'y' || p[0] === 's') { r.ctx = p.shift(); r.val = dec(p.shift() || ''); }
    else if (p[0] === 'f') { r.ctx = p.shift(); }
    if (p[0] === 'e') { p.shift(); r.ex = dec(p.shift() || ''); }
    return r;
  }
  function build(o) {
    var parts = [o.sub];
    if (o.ctx) { parts.push(o.ctx); if (o.ctx !== 'f' && o.val !== '' && o.val != null) parts.push(encodeURIComponent(o.val)); }
    if (o.ex) { parts.push('e', encodeURIComponent(o.ex)); }
    return '#/' + parts.join('/');
  }
  function go(hash, replace) {
    if (replace) location.replace(hash); else location.hash = hash;
  }

  /* ---------- Listes ---------- */
  function listFor(sub, ctx, val) {
    var d = DATA[sub], all;
    if (ctx === 'c') {
      all = d.exercises.filter(function (e) { return e.tags.indexOf(val) >= 0; });
      var mainList = all.filter(function (e) { return e.tags[0] === val; }).sort(byYearDesc);
      var rest = all.filter(function (e) { return e.tags[0] !== val; }).sort(byYearDesc);
      return mainList.concat(rest);
    }
    if (ctx === 'y') return d.exercises.filter(function (e) { return String(e.year) === val; }).sort(byPage);
    if (ctx === 's') return searchIn(d, val);
    if (ctx === 'f') return d.sorted.filter(function (e) { return S.fav[e.id]; });
    return d.sorted;
  }
  function searchIn(d, q) {
    var toks = norm(q).split(/\s+/).filter(Boolean);
    if (!toks.length || norm(q).replace(/\s/g, '').length < 2) return [];
    var res = [];
    d.sorted.forEach(function (e) {
      if (!toks.every(function (t) { return e.hay.indexOf(t) >= 0; })) return;
      res.push({ e: e, s: toks.filter(function (t) { return e.hayT.indexOf(t) >= 0; }).length });
    });
    res.sort(function (a, b) { return b.s - a.s; });
    return res.map(function (x) { return x.e; });
  }

  /* ---------- Routeur ---------- */
  var cur = { key: null, type: null, sub: null, ctx: null, val: null, q: '' };
  var baseHash = null, prevBase = null, fresh = false, first = true;
  var scrollMem = new Map();
  var filt = { status: 'all', year: '' };
  try { history.scrollRestoration = 'manual'; } catch (_) { /* ignoré */ }

  document.addEventListener('click', function (ev) {
    var a = ev.target.closest && ev.target.closest('a[href^="#/"]');
    if (a) fresh = true;
  });

  /** Pages des comptes (administration, classes) : dessinées par account.js dans la zone principale. */
  function showPage(r) {
    var acc = window.BFEM_ACCOUNT;
    if (!acc || !acc.canOpenPage(r.page)) { history.replaceState(null, '', '#/' + (DATA[S.last] ? S.last : 'math')); return route(); }
    if (cur.key) scrollMem.set(cur.key, window.scrollY);
    prevBase = baseHash;
    cur = { key: 'page|' + location.hash, type: 'page', sub: S.last, ctx: null, val: null, q: '' };
    baseHash = location.hash;
    document.body.dataset.sub = S.last;
    renderTabs(null);
    closeViewer();
    acc.renderPage(r, { prevBase: prevBase });
    document.title = acc.pageTitle(r) + ' · Annales BFEM';
    window.scrollTo(0, 0);
    fresh = false;
    first = false;
  }

  function route() {
    var r = parse(location.hash);
    if (r.page) return showPage(r);
    if (!r.sub) { history.replaceState(null, '', build({ sub: DATA[S.last] ? S.last : 'math' })); r = parse(location.hash); }
    S.last = r.sub;
    document.body.dataset.sub = r.sub;
    renderTabs(r.sub);

    var type = (r.ctx === 'c' || r.ctx === 'y') ? 'list' : 'home';
    var q = r.ctx === 's' ? r.val : '';
    var key = type === 'list' ? 'list|' + r.sub + '|' + r.ctx + '|' + r.val : 'home|' + r.sub + '|' + q;
    var base = build({ sub: r.sub, ctx: r.ctx, val: r.val });
    var changed = key !== cur.key;

    if (changed) {
      if (cur.key) scrollMem.set(cur.key, window.scrollY);
      prevBase = baseHash;
      cur = { key: key, type: type, sub: r.sub, ctx: r.ctx, val: r.val, q: q };
      filt = { status: 'all', year: '' };
      if (r.ctx === 'f') S.view = 'fav';
      if (type === 'list') buildList(); else buildHome();
      window.scrollTo(0, fresh ? 0 : (scrollMem.get(key) || 0));
    } else if (type === 'home' && r.ctx === 'f' && S.view !== 'fav') {
      setView('fav');
    }
    baseHash = base;

    if (r.ex) {
      var e = BYID.get(r.ex);
      if (e && e.sub === r.sub) openViewer(e, r, changed);
      else go(base, true);
    } else {
      closeViewer();
    }
    fresh = false;
    first = false;
    save();
  }

  /* ---------- Barre des matières ---------- */
  function renderTabs(active) {
    var nav = $('tabbar');
    if (!nav.firstChild) {
      SUBS.forEach(function (s) {
        nav.append(el('a', { href: '#/' + s.id, 'data-sub': s.id },
          el('span', { class: 'pill', html: icon(s.icon) }), el('span', null, s.short)));
      });
    }
    nav.querySelectorAll('a').forEach(function (a) {
      if (a.dataset.sub === active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }

  /* ---------- Écran d'accueil d'une matière ---------- */
  function buildHome() {
    var d = DATA[cur.sub], s = SUBS.filter(function (x) { return x.id === cur.sub; })[0];
    var input = el('input', {
      id: 'q', type: 'search', placeholder: s.ph, value: cur.q, autocomplete: 'off', autocapitalize: 'off',
      spellcheck: 'false', enterkeyhint: 'search', 'aria-label': 'Rechercher un exercice en ' + d.name
    });
    var clear = el('button', { class: 'icon-btn s-clear', type: 'button', id: 'q-clear', 'aria-label': 'Effacer la recherche', html: icon('close'), hidden: !cur.q });
    var timer;
    input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { applyQuery(input.value); }, 160);
      clear.hidden = !input.value;
    });
    input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') input.blur(); });
    clear.addEventListener('click', function () { input.value = ''; clear.hidden = true; applyQuery(''); input.focus(); });

    var screen = el('div', { class: 'screen' },
      el('header', { class: 'hero' }, el('div', { class: 'wrap' },
        el('div', { class: 'brandrow' },
          el('span', { class: 'logo', 'aria-hidden': 'true' }, 'BFEM'),
          el('span', { class: 'name' }, 'Annales BFEM'),
          el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mon compte et réglages', html: icon('user'), onclick: openSheet })),
        el('h1', null, d.name),
        el('div', { class: 'stats', id: 'stats' }),
        el('div', { class: 'pbar', id: 'pbar', role: 'progressbar', 'aria-label': 'Exercices faits', 'aria-valuemin': '0' }, el('i')),
        el('div', { class: 'search' }, el('span', { class: 's-ic', html: icon('search') }), input, clear))),
      el('div', { class: 'wrap' },
        el('div', { class: 'seg', id: 'seg' }),
        el('div', { id: 'content' })));
    main.replaceChildren(screen);
    document.title = (cur.q ? 'Recherche · ' : '') + d.name + ' · Annales BFEM';
    renderHome();
  }

  function applyQuery(q) {
    cur.q = q;
    var h = q.trim() ? build({ sub: cur.sub, ctx: 's', val: q.trim() }) : build({ sub: cur.sub });
    history.replaceState(null, '', h);
    cur.key = 'home|' + cur.sub + '|' + (q.trim() ? q.trim() : '');
    cur.val = q.trim() || null; cur.ctx = q.trim() ? 's' : null;
    baseHash = h;
    renderHome();
  }

  function setView(v) {
    S.view = v; save();
    if (cur.type === 'home') renderHome();
  }

  function renderHome() {
    var d = DATA[cur.sub], c = $('content'), seg = $('seg');
    var q = (cur.q || '').trim();
    var favs = d.exercises.filter(function (e) { return S.fav[e.id]; });

    // stats et progression
    var done = doneIn(d.exercises), yrs = d.years;
    $('stats').textContent = pl(d.exercises.length, 'exercice') + ' · ' + yrs[yrs.length - 1] + ' à ' + yrs[0] + (done ? ' · ' + done + (done > 1 ? ' faits' : ' fait') : '');
    var pb = $('pbar');
    pb.setAttribute('aria-valuemax', String(d.exercises.length));
    pb.setAttribute('aria-valuenow', String(done));
    pb.firstChild.style.width = (100 * done / d.exercises.length) + '%';

    // onglets Chapitres / Années / Favoris
    seg.hidden = !!q;
    seg.replaceChildren.apply(seg, [
      ['chap', 'Chapitres'], ['year', 'Années'], ['fav', 'Favoris']
    ].map(function (t) {
      return el('button', { type: 'button', 'aria-pressed': String(S.view === t[0]), onclick: function () { setView(t[0]); } },
        t[1], t[0] === 'fav' && favs.length ? el('span', { class: 'n' }, String(favs.length)) : null);
    }));

    c.replaceChildren();
    if (q) {
      if (norm(q).replace(/\s/g, '').length < 2) { c.append(el('p', { class: 'resinfo' }, 'Tapez au moins deux lettres.')); return; }
      var res = searchIn(d, q);
      if (!res.length) {
        c.append(emptyBox('Aucun résultat', 'Essayez un autre mot, par exemple le nom d\'un chapitre ou d\'une notion.'));
        return;
      }
      c.append(el('p', { class: 'resinfo' }, pl(res.length, 'résultat') + ' pour « ' + q + ' »'));
      c.append(el('div', { class: 'cards' }, res.map(function (e) { return card(e, 's', q); })));
      return;
    }

    if (S.view === 'year') {
      c.append(el('div', { class: 'years' }, d.years.map(function (y) {
        var items = d.exercises.filter(function (e) { return e.year === y; });
        var nd = doneIn(items);
        return el('a', { class: 'year' + (nd === items.length ? ' all-done' : ''), href: build({ sub: cur.sub, ctx: 'y', val: String(y) }) },
          el('b', null, String(y)), el('small', null, nd === items.length ? 'Tout fait' : pl(items.length, 'exercice')));
      })));
    } else if (S.view === 'fav') {
      if (!favs.length) {
        c.append(emptyBox('Pas encore de favori', 'Dans un exercice, touchez « Favori » pour le retrouver ici en un geste.'));
      } else {
        c.append(el('div', { class: 'cards' }, d.sorted.filter(function (e) { return S.fav[e.id]; }).map(function (e) { return card(e, 'f', null); })));
      }
    } else {
      var rows = function (list) {
        return el('div', { class: 'rows' }, list.map(function (ch) { return chapterRow(d, ch); }));
      };
      c.append(rows(d.chapters.filter(function (x) { return !x.extra; })));
      var extra = d.chapters.filter(function (x) { return x.extra; });
      if (extra.length) {
        c.append(el('h2', { class: 'group-title' }, 'Compléments et synthèses'), rows(extra));
      }
    }
  }

  function chapterRow(d, ch) {
    var n = d.chCount.get(ch.id) || 0;
    var items = d.exercises.filter(function (e) { return e.tags.indexOf(ch.id) >= 0; });
    var nd = doneIn(items);
    var sub;
    if (!n) sub = el('small', null, 'Aucun exercice dans ce recueil');
    else if (nd === n) sub = el('small', { class: 'ok' }, pl(n, 'exercice') + ' · tout est fait');
    else sub = el('small', null, pl(n, 'exercice') + (nd ? ' · ' + nd + ' fait' + (nd > 1 ? 's' : '') : ''));
    var kids = [el('span', { class: 'code' }, code(ch.id)), el('span', { class: 'rt' }, el('b', null, ch.title), sub)];
    if (!n) return el('div', { class: 'row', 'aria-disabled': 'true' }, kids);
    kids.push(el('span', { class: 'chev', html: icon('chev') }));
    return el('a', { class: 'row', href: build({ sub: d.id, ctx: 'c', val: ch.id }) }, kids);
  }

  function emptyBox(title, text, action) {
    var b = el('div', { class: 'empty' }, el('b', null, title), el('span', null, text));
    if (action) b.append(el('div', null, action));
    return b;
  }

  /* ---------- Carte d'exercice ---------- */
  function card(e, ctx, val, chapter) {
    var d = DATA[e.sub];
    var tagIds = chapter ? e.tags.filter(function (t) { return t !== chapter; }) : e.tags;
    var tags = tagIds.slice(0, 2).map(function (t) {
      var c = d.chById.get(t);
      return el('span', { class: 'tag' + (t === e.tags[0] ? ' main' : '') }, c ? c.title : t);
    });
    if (tagIds.length > 2) tags.push(el('span', { class: 'tag' }, '+' + (tagIds.length - 2)));
    var linked = chapter && e.tags[0] !== chapter;
    return el('article', { class: 'card' + (S.done[e.id] ? ' is-done' : '') + (S.fav[e.id] ? ' is-fav' : ''), 'data-id': e.id },
      el('a', { class: 'card-main', href: build({ sub: e.sub, ctx: ctx, val: val, ex: e.id }) },
        el('div', { class: 'c-top' },
          el('span', { class: 'c-year' }, 'BFEM ' + e.year),
          e.session ? el('span', { class: 'badge' }, e.session) : null,
          linked ? el('span', { class: 'badge lnk' }, 'Autre chapitre principal') : null,
          el('span', { class: 'c-fav', html: icon('star'), role: 'img', 'aria-label': 'Favori' })),
        el('div', { class: 'c-title' }, e.label),
        e.note ? el('div', { class: 'c-note' }, e.note) : null,
        tags.length ? el('div', { class: 'c-tags' }, tags) : null),
      el('div', { class: 'chk-wrap' },
        el('button', {
          class: 'chk', type: 'button', html: icon('check'),
          'aria-pressed': String(!!S.done[e.id]),
          'aria-label': 'Fait : ' + e.label + ', BFEM ' + e.year,
          onclick: function () { toggleDone(e.id); }
        })));
  }

  /* ---------- Liste d'un chapitre ou d'une année ---------- */
  function buildList() {
    var d = DATA[cur.sub];
    var title = cur.ctx === 'c' ? (d.chById.get(cur.val) || {}).title || 'Chapitre' : 'BFEM ' + cur.val;
    var parent = build({ sub: cur.sub });
    var back = el('a', { class: 'icon-btn', href: parent, 'aria-label': 'Retour à ' + d.name, html: icon('back'), onclick: function (ev) {
      if (prevBase === parent) { ev.preventDefault(); history.back(); }
    } });
    var screen = el('div', { class: 'screen' },
      el('header', { class: 'hero compact' }, el('div', { class: 'wrap' },
        el('div', { class: 'barrow' }, back,
          el('div', { class: 'bt' }, el('h1', null, title), el('div', { class: 'stats', id: 'stats' })),
          el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mon compte et réglages', html: icon('user'), onclick: openSheet })),
        el('div', { class: 'pbar', id: 'pbar', role: 'progressbar', 'aria-label': 'Exercices faits', 'aria-valuemin': '0', style: 'margin:6px 0 0' }, el('i')))),
      el('div', { class: 'wrap' }, el('div', { class: 'filters', id: 'filters' }), el('div', { id: 'content' })));
    main.replaceChildren(screen);
    document.title = title + ' · ' + d.name + ' · Annales BFEM';
    renderList();
  }

  function renderList() {
    var d = DATA[cur.sub];
    var all = listFor(cur.sub, cur.ctx, cur.val);
    var c = $('content');

    var done = doneIn(all);
    $('stats').textContent = d.name + ' · ' + pl(all.length, 'exercice') + (done ? ' · ' + done + (done > 1 ? ' faits' : ' fait') : '');
    var pb = $('pbar');
    pb.setAttribute('aria-valuemax', String(all.length));
    pb.setAttribute('aria-valuenow', String(done));
    pb.firstChild.style.width = (all.length ? 100 * done / all.length : 0) + '%';

    // filtres : année (chapitres seulement) puis statut
    var byYear = filt.year ? all.filter(function (e) { return String(e.year) === filt.year; }) : all;
    var nTodo = byYear.filter(function (e) { return !S.done[e.id]; }).length;
    var nDone = byYear.length - nTodo;
    var f = $('filters');
    f.replaceChildren();
    if (cur.ctx === 'c') {
      var years = Array.from(new Set(all.map(function (e) { return e.year; }))).sort(function (a, b) { return b - a; });
      var sel = el('select', { class: 'yearsel', 'aria-label': 'Filtrer par année' },
        el('option', { value: '' }, 'Toutes les années'),
        years.map(function (y) { return el('option', { value: String(y) }, String(y)); }));
      sel.value = filt.year;
      sel.addEventListener('change', function () { filt.year = sel.value; renderList(); });
      f.append(sel);
    }
    var chips = el('div', { class: 'chips', role: 'group', 'aria-label': 'Filtrer par statut' });
    [['all', 'Tous', byYear.length], ['todo', 'À faire', nTodo], ['done', 'Faits', nDone]].forEach(function (t) {
      chips.append(el('button', { class: 'chip', type: 'button', 'aria-pressed': String(filt.status === t[0]), onclick: function () { filt.status = t[0]; renderList(); } },
        t[1], el('span', { class: 'n' }, String(t[2]))));
    });
    f.append(chips);

    var shown = byYear.filter(function (e) {
      return filt.status === 'all' || (filt.status === 'done') === !!S.done[e.id];
    });
    c.replaceChildren();
    if (!shown.length) {
      c.append(emptyBox('Rien à afficher', 'Aucun exercice ne correspond à ces filtres.',
        el('button', { class: 'btn', type: 'button', onclick: function () { filt = { status: 'all', year: '' }; renderList(); } }, 'Afficher tout')));
      return;
    }
    if (cur.ctx === 'c') {
      var principal = shown.filter(function (e) { return e.tags[0] === cur.val; });
      var linked = shown.filter(function (e) { return e.tags[0] !== cur.val; });
      var section = function (title, hint, list) {
        if (!list.length) return;
        c.append(el('h2', { class: 'group-title' }, title + ' (' + list.length + ')'));
        if (hint) c.append(el('p', { class: 'group-hint' }, hint));
        c.append(el('div', { class: 'cards' }, list.map(function (e) { return card(e, 'c', cur.val, cur.val); })));
      };
      if (principal.length && linked.length) {
        section('Exercices du chapitre', '', principal);
        section('Autres exercices qui touchent ce chapitre', 'Leur chapitre principal est un autre chapitre.', linked);
      } else {
        c.append(el('div', { class: 'cards', style: 'margin-top:14px' }, shown.map(function (e) { return card(e, 'c', cur.val, cur.val); })));
      }
    } else {
      c.append(el('div', { class: 'cards', style: 'margin-top:14px' }, shown.map(function (e) { return card(e, 'y', cur.val); })));
    }
  }

  /* ---------- Fait et favori ---------- */
  function refreshScreen() {
    if (cur.type === 'home') renderHome(); else if (cur.type === 'list') renderList();
    if (viewer.open) paintViewerState();
  }
  function notifySync(id) { if (window.BFEM_ACCOUNT) window.BFEM_ACCOUNT.onProgress(id); }
  function toggleDone(id) {
    if (S.done[id]) delete S.done[id]; else S.done[id] = 1;
    save(); notifySync(id); stateChanged(id);
    if (S.done[id]) toast('Exercice marqué comme fait');
  }
  function toggleFav(id) {
    if (S.fav[id]) delete S.fav[id]; else S.fav[id] = 1;
    save(); notifySync(id); stateChanged(id);
    toast(S.fav[id] ? 'Ajouté aux favoris' : 'Retiré des favoris');
  }
  function stateChanged(id) {
    var y = window.scrollY;
    document.querySelectorAll('[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]').forEach(function (n) {
      n.classList.toggle('is-done', !!S.done[id]);
      n.classList.toggle('is-fav', !!S.fav[id]);
      var b = n.querySelector('.chk');
      if (b) b.setAttribute('aria-pressed', String(!!S.done[id]));
    });
    refreshScreen();
    window.scrollTo(0, y);
    if (viewer.open && viewer.id === id) paintViewerState();
  }

  /* ---------- Visionneuse ---------- */
  var V = {
    root: $('viewer'), scroll: $('v-scroll'), pages: $('v-pages'), meta: $('v-meta'),
    title: $('v-title'), sub: $('v-sub'), zval: $('z-val')
  };
  var viewer = { open: false, id: null, list: [], idx: 0, fromBase: false, ctx: null, val: null };
  var zoom = 1, lastFocus = null;

  $('v-close').innerHTML = icon('close');
  $('v-share').innerHTML = icon('share');
  $('z-out').innerHTML = icon('minus');
  $('z-in').innerHTML = icon('plus');
  $('v-prev').innerHTML = icon('left') + '<span>Précédent</span>';
  $('v-next').innerHTML = icon('right') + '<span>Suivant</span>';
  $('v-var').innerHTML = icon('sparkle') + '<span>Variante</span>';
  $('v-var').addEventListener('click', function () {
    if (AV && AV.sec.isConnected) AV.sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('sheet-close').innerHTML = icon('close');
  $('v-tip-ic').innerHTML = icon('phone');
  $('v-tip-x').innerHTML = icon('close');
  $('v-tip-x').addEventListener('click', function () { S.tip = 1; save(); $('v-tip').hidden = true; });

  function openViewer(e, r, baseChanged) {
    var wasOpen = viewer.open;
    var list = listFor(r.sub, r.ctx, r.val);
    if (list.indexOf(e) < 0) list = DATA[r.sub].sorted;
    viewer.fromBase = wasOpen ? viewer.fromBase : (!first && !baseChanged);
    viewer.open = true; viewer.id = e.id; viewer.list = list; viewer.idx = list.indexOf(e);
    viewer.ctx = r.ctx; viewer.val = r.val;
    if (!wasOpen) {
      lastFocus = document.activeElement;
      V.root.hidden = false;
      document.body.classList.add('viewing');
    }
    var d = DATA[e.sub];
    V.title.textContent = 'BFEM ' + e.year + ' · ' + e.label + (e.session ? ' (' + e.session + ')' : '');
    V.sub.textContent = d.name + ' · ' + (viewer.idx + 1) + ' sur ' + list.length;
    document.title = V.title.textContent + ' · ' + d.name;

    // images
    V.pages.replaceChildren();
    e.images.forEach(function (im) { V.pages.append(pageEl(im, e)); });
    // renseignements sous l'image
    V.meta.replaceChildren();
    if (e.note) V.meta.append(el('p', { class: 'note' }, e.note));
    V.meta.append(el('div', { class: 'lbl' }, 'Chapitres concernés'));
    V.meta.append(el('div', { class: 'tags' }, e.tags.map(function (t) {
      var c = d.chById.get(t);
      return el('a', { class: 'tag' + (t === e.tags[0] ? ' main' : ''), href: build({ sub: e.sub, ctx: 'c', val: t }),
        onclick: function (ev) { ev.preventDefault(); viewer.fromBase = false; go(build({ sub: e.sub, ctx: 'c', val: t }), true); } }, c ? c.title : t);
    })));
    var withVariant = variantEnabled(e);
    $('v-var').hidden = !withVariant;
    $('v-foot').style.setProperty('--cols', withVariant ? '5' : '4');
    if (withVariant) V.meta.append(buildVariantSection(e)); else AV = null;
    V.meta.append(el('p', { class: 'src' }, 'Source : Le Funambule, Synthèse 2023, page ' + e.images.map(function (i) { return i.page; }).join(' et ') + ' du fascicule.'));

    setZoomValue(S.zoom || 1);
    V.scroll.scrollTo(0, 0);
    V.scroll.scrollLeft = 0;
    $('v-prev').disabled = viewer.idx <= 0;
    $('v-next').disabled = viewer.idx >= list.length - 1;
    paintViewerState();
    if (!wasOpen) $('v-close').focus({ preventScroll: true });

    // précharge l'exercice suivant
    var nx = list[viewer.idx + 1];
    if (nx && !(navigator.connection && navigator.connection.saveData)) {
      nx.images.forEach(function (im) { var p = new Image(); p.src = im.src; });
    }
    $('v-tip').hidden = !!S.tip;
  }

  function pageEl(im, e) {
    var wrap = el('div', { class: 'pg loading' });
    function load() {
      wrap.classList.add('loading');
      wrap.replaceChildren();
      var img = new Image();
      img.alt = 'Énoncé BFEM ' + e.year + ', ' + e.label + ' (page ' + im.page + ' du fascicule)';
      img.width = im.w; img.height = im.h; img.decoding = 'async';
      img.onload = function () { wrap.classList.remove('loading'); };
      img.onerror = function () {
        wrap.classList.remove('loading');
        wrap.replaceChildren(el('div', { class: 'pg-err' },
          el('p', null, 'L\'image ne s\'est pas chargée. Vérifiez votre connexion.'),
          el('button', { class: 'btn', type: 'button', onclick: load }, 'Réessayer')));
      };
      img.src = im.src;
      wrap.append(img);
    }
    load();
    return wrap;
  }

  function paintViewerState() {
    var id = viewer.id;
    var done = !!S.done[id], fav = !!S.fav[id];
    var bd = $('v-done'), bf = $('v-fav');
    bd.setAttribute('aria-pressed', String(done));
    bd.innerHTML = icon('check') + '<span>' + 'Fait</span>';
    bf.setAttribute('aria-pressed', String(fav));
    bf.innerHTML = icon('star') + '<span>' + (fav ? 'Favori' : 'Favori') + '</span>';
  }

  function closeViewer() {
    if (!viewer.open) return;
    viewer.open = false;
    V.root.hidden = true;
    document.body.classList.remove('viewing');
    var d = DATA[cur.sub];
    document.title = cur.type === 'list'
      ? ((d.chById.get(cur.val) || {}).title || 'BFEM ' + cur.val) + ' · ' + d.name + ' · Annales BFEM'
      : d.name + ' · Annales BFEM';
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
  }

  function leaveViewer() {
    if (viewer.fromBase) history.back(); else go(baseHash, true);
  }
  function step(dir) {
    var e = viewer.list[viewer.idx + dir];
    if (!e) return;
    go(build({ sub: e.sub, ctx: viewer.ctx, val: viewer.val, ex: e.id }), true);
  }

  $('v-close').addEventListener('click', leaveViewer);
  $('v-prev').addEventListener('click', function () { step(-1); });
  $('v-next').addEventListener('click', function () { step(1); });
  $('v-done').addEventListener('click', function () { toggleDone(viewer.id); });
  $('v-fav').addEventListener('click', function () { toggleFav(viewer.id); });
  $('v-share').addEventListener('click', function () {
    var e = BYID.get(viewer.id);
    var url = location.href.split('#')[0] + build({ sub: e.sub, ex: e.id });
    var title = 'BFEM ' + e.year + ' · ' + e.label + ' (' + DATA[e.sub].name + ')';
    if (navigator.share) {
      navigator.share({ title: title, text: title, url: url }).catch(function () { /* annulé */ });
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(function () { toast('Lien copié'); }, function () { toast(url, 6000); });
    } else {
      toast(url, 6000);
    }
  });

  /* zoom */
  function setZoomValue(z) {
    zoom = clamp(z, 1, 4);
    V.pages.style.setProperty('--z', zoom.toFixed(3));
    V.zval.textContent = Math.round(zoom * 100) + ' %';
  }
  function zoomAt(z, fx, fy) {
    z = clamp(z, 1, 4);
    if (Math.abs(z - zoom) < 0.001) return;
    var sc = V.scroll, ratio = z / zoom;
    if (fx == null) { fx = sc.clientWidth / 2; fy = sc.clientHeight / 2; }
    var px = sc.scrollLeft + fx, py = sc.scrollTop + fy;
    setZoomValue(z);
    sc.scrollLeft = px * ratio - fx;
    sc.scrollTop = py * ratio - fy;
  }
  function persistZoom() { S.zoom = zoom; save(); }
  $('z-in').addEventListener('click', function () { zoomAt(zoom * 1.3); persistZoom(); });
  $('z-out').addEventListener('click', function () { zoomAt(zoom / 1.3); persistZoom(); });
  V.zval.addEventListener('click', function () { zoomAt(1); persistZoom(); });

  // le bouton de zoom ne sert qu'à l'image : on le cache quand on lit la suite
  V.scroll.addEventListener('scroll', function () {
    document.querySelector('.zoom').classList.toggle('away', V.scroll.scrollTop > V.pages.offsetHeight - 60);
  }, { passive: true });

  // gestes : pincer, double toucher, balayer
  (function () {
    var sc = V.scroll, pin = null, sw = null, lastTap = { t: 0, x: 0, y: 0 };
    var dist = function (a, b) { return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); };
    sc.addEventListener('touchstart', function (ev) {
      if (ev.touches.length === 2) { pin = { d: dist(ev.touches[0], ev.touches[1]), z: zoom }; sw = null; }
      else if (ev.touches.length === 1) {
        var t = ev.touches[0];
        sw = { x: t.clientX, y: t.clientY, t: Date.now(), moved: false };
      }
    }, { passive: true });
    sc.addEventListener('touchmove', function (ev) {
      if (pin && ev.touches.length === 2) {
        ev.preventDefault();
        var a = ev.touches[0], b = ev.touches[1], r = sc.getBoundingClientRect();
        zoomAt(pin.z * dist(a, b) / pin.d, (a.clientX + b.clientX) / 2 - r.left, (a.clientY + b.clientY) / 2 - r.top);
      } else if (sw && ev.touches.length === 1) {
        var t = ev.touches[0];
        if (Math.abs(t.clientX - sw.x) > 10 || Math.abs(t.clientY - sw.y) > 10) sw.moved = true;
      }
    }, { passive: false });
    sc.addEventListener('touchend', function (ev) {
      if (pin) { if (ev.touches.length < 2) { pin = null; persistZoom(); } return; }
      if (!sw) return;
      var t = ev.changedTouches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y, dt = Date.now() - sw.t;
      if (!sw.moved && dt < 300) {
        var now = Date.now();
        if (now - lastTap.t < 320 && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 40 && !ev.target.closest('a,button')) {
          var r = sc.getBoundingClientRect();
          zoomAt(zoom < 1.5 ? 2.2 : 1, t.clientX - r.left, t.clientY - r.top);
          persistZoom();
          lastTap.t = 0;
        } else { lastTap = { t: now, x: t.clientX, y: t.clientY }; }
      } else if (zoom <= 1.05 && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2 && dt < 700) {
        step(dx < 0 ? 1 : -1);
      }
      sw = null;
    }, { passive: true });
    sc.addEventListener('touchcancel', function () { pin = null; sw = null; }, { passive: true });
    sc.addEventListener('wheel', function (ev) {
      if (!ev.ctrlKey) return;
      ev.preventDefault();
      var r = sc.getBoundingClientRect();
      zoomAt(zoom * (ev.deltaY < 0 ? 1.12 : 1 / 1.12), ev.clientX - r.left, ev.clientY - r.top);
      persistZoom();
    }, { passive: false });
    sc.addEventListener('dblclick', function (ev) {
      if (ev.target.closest('a,button')) return;
      var r = sc.getBoundingClientRect();
      zoomAt(zoom < 1.5 ? 2.2 : 1, ev.clientX - r.left, ev.clientY - r.top);
      persistZoom();
    });
  })();

  document.addEventListener('keydown', function (ev) {
    if (!viewer.open || $('sheet').open) return;
    if (ev.target.matches && ev.target.matches('input,select,textarea')) return;
    if (ev.key === 'Escape') leaveViewer();
    else if (ev.key === 'ArrowLeft') step(-1);
    else if (ev.key === 'ArrowRight') step(1);
    else if (ev.key === '+' || ev.key === '=') { zoomAt(zoom * 1.3); persistZoom(); }
    else if (ev.key === '-') { zoomAt(zoom / 1.3); persistZoom(); }
  });

  /* ---------- Variantes d'exercices (physique-chimie) ----------
     Le service (dossier server/) détient la clé OpenAI et crée la variante.
     Les variantes créées sont gardées 7 jours dans le stockage local de l'appareil
     (localStorage : plus de place qu'un cookie et rien n'est envoyé à chaque requête). */
  var VLEVELS = [
    { id: 'easier', label: 'Plus facile', short: 'facile' },
    { id: 'similar', label: 'Similaire', short: 'similaire' },
    { id: 'harder', label: 'Plus difficile', short: 'difficile' }
  ];
  var VKEY = 'bfem:variants:v1', VTTL = 7 * 24 * 3600 * 1000, VMAX = 40;
  var vbusy = {};      // identifiant d'exercice -> niveau en cours de création
  var AV = null;       // section de variante actuellement affichée : { id, sec, row, out, level }

  function vRead() {
    var o = {};
    try { o = JSON.parse(localStorage.getItem(VKEY) || '{}') || {}; } catch (_) { o = {}; }
    var now = Date.now();
    Object.keys(o).forEach(function (k) { if (!o[k] || !o[k].v || now - o[k].t > VTTL) delete o[k]; });
    return o;
  }
  function vWrite(o) {
    Object.keys(o).sort(function (a, b) { return o[b].t - o[a].t; }).slice(VMAX).forEach(function (k) { delete o[k]; });
    try { localStorage.setItem(VKEY, JSON.stringify(o)); } catch (_) { /* stockage plein ou bloqué */ }
  }
  function vGet(id, level) { return vRead()[id + '|' + level] || null; }
  function vPut(id, level, data) { var o = vRead(); o[id + '|' + level] = { t: Date.now(), v: data }; vWrite(o); }
  function vCount() { return Object.keys(vRead()).length; }
  vWrite(vRead());     // supprime tout de suite les variantes de plus de 7 jours

  var variantsAllowed = function () { return Boolean(window.BFEM_ACCOUNT && window.BFEM_ACCOUNT.canVariants()); };
  function variantEnabled(e) { return e.sub === 'pc' && variantsAllowed(); }
  function vLevel(id) { return VLEVELS.filter(function (l) { return l.id === id; })[0]; }

  function buildVariantSection(e) {
    var sec = el('section', { class: 'variant', id: 'v-variant', 'aria-labelledby': 'var-h' },
      el('h3', { id: 'var-h' }, 'Variante de cet exercice'),
      el('p', { class: 'vhint' }, 'Créez un nouvel exercice sur le même thème, avec son corrigé.'));
    var row = el('div', { class: 'lvs', role: 'group', 'aria-label': 'Niveau de la variante' });
    var out = el('div', { class: 'vout', 'aria-live': 'polite' });
    sec.append(row, out);
    AV = { id: e.id, sec: sec, row: row, out: out, level: null };
    paintLevels();
    if (vbusy[e.id]) showLoading(vbusy[e.id]);
    return sec;
  }

  function paintLevels() {
    if (!AV) return;
    var id = AV.id, busy = !!vbusy[id];
    AV.row.replaceChildren.apply(AV.row, VLEVELS.map(function (L) {
      return el('button', {
        class: 'lv' + (vGet(id, L.id) ? ' has' : ''), type: 'button', disabled: busy,
        'aria-pressed': String(AV.level === L.id),
        onclick: function () { chooseLevel(id, L.id); }
      }, L.label);
    }));
  }

  function chooseLevel(id, level) {
    if (!AV || AV.id !== id) return;
    AV.level = level;
    var saved = vGet(id, level);
    if (saved) showResult(level, saved); else generate(id, level);
  }

  function showLoading(level) {
    var L = vLevel(level), sub = el('span', { class: 'sub' }, 'Cela prend en général 10 à 30 secondes.');
    var box = el('div', { class: 'vloading', role: 'status' },
      el('span', { class: 'spin', 'aria-hidden': 'true' }),
      el('div', null, el('b', null, 'Création de la variante « ' + L.label.toLowerCase() + ' »'), sub));
    AV.out.replaceChildren(box);
    setTimeout(function () { if (box.isConnected) sub.textContent = "C'est un peu plus long que d'habitude, la première demande réveille le service."; }, 25000);
  }

  function showError(msg, id, level) {
    if (!AV || AV.id !== id) return;
    paintLevels();
    AV.out.replaceChildren(el('div', { class: 'verr', role: 'alert' }, el('p', null, msg),
      el('button', { class: 'btn', type: 'button', onclick: function () { generate(id, level); } }, 'Réessayer')));
  }

  function generate(id, level) {
    if (vbusy[id]) return;
    if (!navigator.onLine) { showError("Pas de connexion. Pour créer une variante, il faut internet.", id, level); return; }
    vbusy[id] = level;
    paintLevels();
    showLoading(level);
    var ctl = new AbortController();
    var timer = setTimeout(function () { ctl.abort(); }, 100000);
    fetch('/api/variant', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id, level: level }), signal: ctl.signal
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || 'Le service ne répond pas pour le moment.');
        return j;
      });
    }).then(function (j) {
      vPut(id, level, j);
      delete vbusy[id];
      clearTimeout(timer);
      if (AV && AV.id === id && AV.sec.isConnected) { AV.level = level; showResult(level, vGet(id, level)); }
      if (!(viewer.open && viewer.id === id)) toast('Variante prête. Rouvrez l\'exercice pour la voir.', 4000);
    }).catch(function (err) {
      delete vbusy[id];
      clearTimeout(timer);
      var msg = err.name === 'AbortError' ? 'La création a pris trop de temps. Réessayez.'
        : (err instanceof TypeError ? 'Le service est injoignable. Vérifiez votre connexion et réessayez.' : err.message);
      showError(msg, id, level);
    });
  }

  function showResult(level, rec) {
    if (!AV) return;
    var v = rec.v, L = vLevel(level), e = BYID.get(AV.id);
    paintLevels();
    var sol = el('div', { class: 'vsol', hidden: true },
      el('p', { class: 'vwarn' }, 'Corrigé écrit par une IA : vérifiez-le avec votre professeur.'),
      el('div', { class: 'vtext' }, v.solution));
    var solBtn = el('button', { class: 'btn', type: 'button', 'aria-expanded': 'false', onclick: function () {
      var open = sol.hidden;
      sol.hidden = !open;
      solBtn.setAttribute('aria-expanded', String(open));
      solBtn.textContent = open ? 'Masquer le corrigé' : 'Afficher le corrigé';
    } }, 'Afficher le corrigé');
    var pdfBtn = el('button', { class: 'btn primary', type: 'button', onclick: function () { downloadPdf(e, level, v, pdfBtn); } },
      el('span', { html: icon('download') }), 'Télécharger en PDF');
    var again = el('button', { class: 'btn', type: 'button', onclick: function () { generate(AV.id, level); } },
      el('span', { html: icon('refresh') }), 'Créer une autre version');
    var when = new Date(rec.t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    AV.out.replaceChildren(el('article', { class: 'vcard' },
      el('div', { class: 'vtop' }, el('span', { class: 'badge' }, 'Variante ' + L.short), el('span', { class: 'vdate' }, when)),
      el('h4', null, v.title),
      v.points ? el('p', { class: 'vpts' }, v.points) : null,
      el('div', { class: 'vtext' }, v.statement),
      el('div', { class: 'vact' }, pdfBtn, solBtn, sol, again),
      el('p', { class: 'vnote' }, 'Variante créée par une IA, conservée 7 jours sur ce téléphone.')));
  }

  function downloadPdf(e, level, v, btn) {
    var L = vLevel(level), label = btn.lastChild.textContent;
    btn.disabled = true;
    btn.lastChild.textContent = 'Préparation du PDF…';
    var slug = norm(e.label).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    fetch('/api/pdf', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: v.title, points: v.points, level: level, source: { year: e.year, label: e.label, session: e.session }, statement: v.statement, solution: v.solution })
    }).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (j) { throw new Error(j.error || "Le PDF n'a pas pu être créé."); });
      return r.blob();
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      var a = el('a', { href: url, download: 'variante-pc-' + e.year + '-' + slug + '-' + L.short + '.pdf' });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      toast('PDF téléchargé');
    }).catch(function (err) {
      toast(err instanceof TypeError ? 'Le service est injoignable. Vérifiez votre connexion.' : err.message, 4500);
    }).then(function () {
      btn.disabled = false;
      btn.lastChild.textContent = label;
    });
  }

  /* ---------- Message court ---------- */
  var toastTimer;
  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, ms || 2000);
  }

  /* ---------- Feuille d'informations : hors connexion, installation, progression ---------- */
  var sheet = $('sheet');
  var IMG_CACHE = 'bfem-img-v1';
  var canCache = 'caches' in window;
  var dl = { running: false, cancel: false };
  var installEvent = null;

  function openSheet() {
    refreshSheet();
    if (typeof sheet.showModal === 'function') sheet.showModal(); else sheet.setAttribute('open', '');
    document.body.classList.add('sheeting');
    history.pushState({ sheet: 1 }, '');
  }
  sheet.addEventListener('close', function () {
    document.body.classList.remove('sheeting');
    if (history.state && history.state.sheet) history.back();
  });
  window.addEventListener('popstate', function () { if (sheet.open) sheet.close(); });
  $('sheet-close').addEventListener('click', function () { sheet.close(); });
  sheet.addEventListener('click', function (ev) { if (ev.target === sheet) sheet.close(); });

  /* Apparence : Clair (par défaut), Sombre ou Auto (suit le téléphone) */
  var darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    var t = S.theme === 'auto' ? (darkQuery.matches ? 'dark' : 'light') : (S.theme === 'dark' ? 'dark' : 'light');
    document.documentElement.dataset.theme = t;
  }
  function paintTheme() {
    var seg = $('theme-seg');
    seg.replaceChildren.apply(seg, [['light', 'Clair'], ['dark', 'Sombre'], ['auto', 'Auto']].map(function (t) {
      return el('button', { type: 'button', 'aria-pressed': String((S.theme || 'light') === t[0]),
        onclick: function () { S.theme = t[0]; save(); applyTheme(); paintTheme(); } }, t[1]);
    }));
  }
  if (darkQuery.addEventListener) darkQuery.addEventListener('change', function () { if (S.theme === 'auto') applyTheme(); });
  applyTheme();

  function mo(bytes) { return Math.round(bytes / 1048576) + ' Mo'; }

  function refreshSheet() {
    paintTheme();
    if (window.BFEM_ACCOUNT) window.BFEM_ACCOUNT.renderSheet($('acct'));
    $('off-size').textContent = mo(META.bytes);
    $('sec-offline').hidden = !canCache;
    var done = doneIn(Array.from(BYID.values()));
    var favs = Object.keys(S.fav).length;
    $('prog-text').textContent = done + ' exercice' + (done > 1 ? 's' : '') + ' fait' + (done > 1 ? 's' : '') + ' sur ' + TOTAL + ' · ' + favs + ' favori' + (favs > 1 ? 's' : '');
    var nv = variantsAllowed() ? vCount() : 0;
    if (nv) $('prog-text').textContent += ' · ' + nv + ' variante' + (nv > 1 ? 's' : '') + ' enregistrée' + (nv > 1 ? 's' : '') + ' (7 jours)';
    $('prog-text').textContent += window.BFEM_ACCOUNT && window.BFEM_ACCOUNT.isSynced() ? '. Elles sont enregistrées dans votre compte.' : '. Ces informations restent sur ce téléphone.';
    $('var-clear').hidden = !nv;
    var standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    var ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    $('sec-install').hidden = standalone || !(installEvent || ios);
    $('install-btn').hidden = !installEvent;
    $('install-text').textContent = installEvent
      ? 'Ajoutez Annales BFEM à votre écran d\'accueil pour l\'ouvrir comme une application.'
      : 'Sur iPhone : touchez le bouton Partager de Safari, puis « Sur l\'écran d\'accueil ».';
    if (canCache) updateOffline();
  }

  function cachedCount() {
    return caches.open(IMG_CACHE).then(function (c) { return c.keys(); }).then(function (keys) {
      var set = new Set(keys.map(function (k) { return k.url; }));
      return imageUrls.filter(function (u) { return set.has(u); }).length;
    }).catch(function () { return 0; });
  }
  function paintOffline(n, running) {
    var total = imageUrls.length, pct = total ? Math.round(100 * n / total) : 0;
    var bar = $('off-bar'), btn = $('off-btn');
    bar.style.width = pct + '%';
    bar.parentNode.setAttribute('aria-valuenow', String(pct));
    if (running) {
      $('off-status').textContent = n + ' sur ' + total + ' énoncés enregistrés (' + pct + ' %). Gardez cette page ouverte.';
      btn.textContent = 'Annuler'; btn.disabled = false;
    } else if (n >= total) {
      $('off-status').textContent = 'Tout est enregistré sur ce téléphone. Vous pouvez réviser sans internet.';
      btn.textContent = 'Tout est téléchargé'; btn.disabled = true;
    } else {
      $('off-status').textContent = n ? n + ' sur ' + total + ' énoncés enregistrés. Les autres se chargent quand vous les ouvrez, avec internet.'
        : 'Aucun énoncé enregistré pour le moment.';
      btn.textContent = n ? 'Terminer le téléchargement' : 'Télécharger pour le mode hors connexion'; btn.disabled = false;
    }
  }
  function updateOffline() { return cachedCount().then(function (n) { paintOffline(n, dl.running); }); }

  $('off-btn').addEventListener('click', function () {
    if (dl.running) { dl.cancel = true; return; }
    if (!navigator.onLine) { toast('Pas de connexion pour le moment.'); return; }
    dl.running = true; dl.cancel = false;
    fetch('data/data.js').catch(function () { /* garde aussi les données pour le mode hors connexion */ });
    caches.open(IMG_CACHE).then(function (cache) {
      return cache.keys().then(function (keys) {
        var have = new Set(keys.map(function (k) { return k.url; }));
        var todo = imageUrls.filter(function (u) { return !have.has(u); });
        var n = imageUrls.length - todo.length, failed = 0, i = 0;
        paintOffline(n, true);
        function worker() {
          if (dl.cancel || i >= todo.length) return Promise.resolve();
          var url = todo[i++];
          return fetch(url).then(function (res) {
            if (!res.ok) throw new Error(res.status);
            return cache.put(url, res);
          }).then(function () { n++; }, function () { failed++; })
            .then(function () { paintOffline(n, true); return worker(); });
        }
        return Promise.all([worker(), worker(), worker(), worker()]).then(function () {
          dl.running = false;
          paintOffline(n, false);
          if (failed) toast(failed + ' image' + (failed > 1 ? 's' : '') + ' non téléchargée' + (failed > 1 ? 's' : '') + '. Réessayez avec une meilleure connexion.', 5000);
          else if (!dl.cancel) toast('Téléchargement terminé');
        });
      });
    }).catch(function () { dl.running = false; updateOffline(); toast('Le téléchargement a échoué.'); });
  });

  window.addEventListener('beforeinstallprompt', function (ev) { ev.preventDefault(); installEvent = ev; });
  $('install-btn').addEventListener('click', function () {
    if (!installEvent) return;
    installEvent.prompt();
    installEvent.userChoice.finally(function () { installEvent = null; refreshSheet(); });
  });
  window.addEventListener('appinstalled', function () { installEvent = null; });

  $('var-clear').addEventListener('click', function () {
    if (!confirm('Effacer les variantes enregistrées sur ce téléphone ?')) return;
    try { localStorage.removeItem(VKEY); } catch (_) { /* ignoré */ }
    refreshSheet();
    if (AV && AV.sec.isConnected) { AV.level = null; AV.out.replaceChildren(); paintLevels(); }
    toast('Variantes effacées');
  });

  $('reset-btn').addEventListener('click', function () {
    var withAccount = window.BFEM_ACCOUNT && window.BFEM_ACCOUNT.isSynced();
    if (!confirm(withAccount ? 'Effacer les exercices faits et les favoris, sur ce téléphone et dans votre compte ?' : 'Effacer les exercices faits et les favoris de ce téléphone ?')) return;
    S.done = {}; S.fav = {}; save();
    if (window.BFEM_ACCOUNT) window.BFEM_ACCOUNT.onReset();
    refreshSheet();
    refreshScreen();
    document.querySelectorAll('.card').forEach(function (n) {
      n.classList.remove('is-done', 'is-fav');
      var b = n.querySelector('.chk'); if (b) b.setAttribute('aria-pressed', 'false');
    });
    toast('Progression effacée');
  });

  /* ---------- Démarrage ----------
     1. account.js dit si le site a un service de comptes et si la personne est connectée et validée.
     2. Seulement alors, les données des exercices sont chargées (elles sont refusées aux autres). */
  var started = false;

  function loadData() {
    return new Promise(function (resolve, reject) {
      if (window.BFEM_DATA) return resolve(window.BFEM_DATA);
      var tag = document.createElement('script');
      tag.src = 'data/data.js';
      tag.onload = function () { if (window.BFEM_DATA) resolve(window.BFEM_DATA); else reject(new Error('données vides')); };
      tag.onerror = function () { reject(new Error('données indisponibles')); };
      document.head.append(tag);
    });
  }

  function startApp() {
    if (started) return Promise.resolve();
    return loadData().then(function (data) {
      prepareData(data);
      started = true;
      document.body.classList.remove('gate');
      route();
      if (window.BFEM_ACCOUNT) window.BFEM_ACCOUNT.onStarted();
    });
  }

  function failScreen(message) {
    document.body.classList.add('gate');
    main.replaceChildren(el('div', { class: 'wrap' }, el('div', { class: 'empty', style: 'margin-top:60px' },
      el('b', null, 'Impossible de charger les exercices'), el('span', null, message),
      el('div', null, el('button', { class: 'btn', type: 'button', onclick: function () { location.reload(); } }, 'Réessayer')))));
  }

  function boot() {
    var account = window.BFEM_ACCOUNT;
    (account ? account.init() : Promise.resolve('local')).then(function (state) {
      if (state === 'local' || state === 'ready') {
        return startApp().catch(function () { failScreen(navigator.onLine ? 'Le service ne répond pas pour le moment.' : 'Vous êtes hors connexion et les exercices ne sont pas encore enregistrés sur ce téléphone.'); });
      }
      // 'auth', 'pending' et 'change' : account.js dessine l'écran et rappelle startApp() après la validation
    });
  }

  window.BFEM_UI = {
    el: el, icon: icon, $: $, toast: toast, norm: norm, pl: pl,
    S: S, save: save, go: go, main: main,
    data: function () { return DATA; },
    started: function () { return started; },
    startApp: startApp, failScreen: failScreen, refresh: refreshScreen,
    openSheet: openSheet,
    // ferme la feuille de réglages et attend que l'historique soit revenu en arrière avant de continuer
    closeSheet: function () {
      return new Promise(function (resolve) {
        if (!sheet.open) return resolve();
        var done = function () { window.removeEventListener('popstate', done); resolve(); };
        window.addEventListener('popstate', done);
        sheet.close();
        setTimeout(done, 400);
      });
    },
    route: route, code: function (id) { return code(id); }, SUBS: SUBS
  };

  window.addEventListener('hashchange', function () { if (started) route(); });
  document.addEventListener('DOMContentLoaded', boot);
  if (document.readyState !== 'loading') boot();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* mode hors connexion indisponible */ });
    });
  }
})();
