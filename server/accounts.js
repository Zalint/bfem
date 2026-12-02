'use strict';
/* Comptes (identifiant + mot de passe), profils (élève, prof, admin), sessions par cookie,
   validation des accès par l'admin et synchronisation de la progression.

   - Mot de passe : scrypt (module crypto de Node), sel aléatoire par utilisateur.
   - Session : jeton aléatoire dans un cookie HttpOnly ; seule son empreinte SHA-256 est en base.
   - Un nouveau compte est « pending » : il ne voit rien tant que l'admin ne l'a pas validé.
   - Pas d'e-mail : un mot de passe oublié se réinitialise via l'admin. */

const crypto = require('crypto');
const { promisify } = require('util');
const express = require('express');
const db = require('./db');
const { ALL_IDS } = require('./data');
const { createLimiter, waitText } = require('./limits');

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'bfem_sid';
const SESSION_DAYS = 60;
const MAX_SESSIONS_PER_USER = 10;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const ROLES = ['student', 'teacher', 'admin'];

const loginByIp = createLimiter([{ windowMs: 15 * 60000, max: 20 }]);          // essais, par adresse
const loginFailsByUser = createLimiter([{ windowMs: 15 * 60000, max: 8 }]);    // essais ratés, par identifiant
const registerByIp = createLimiter([{ windowMs: 3600000, max: 8 }]);
const passwordFails = createLimiter([{ windowMs: 15 * 60000, max: 6 }]);

/** Le site entier est réservé aux comptes validés, sauf si SITE_PRIVATE=0. */
const isPrivate = () => process.env.SITE_PRIVATE !== '0';

/* ---------- Mots de passe ---------- */
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}
async function verifyPassword(password, stored) {
  const [alg, N, r, p, saltB64, keyB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const key = Buffer.from(keyB64, 'base64');
  const test = await scrypt(password, Buffer.from(saltB64, 'base64'), key.length, { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem });
  return crypto.timingSafeEqual(test, key);
}
let dummyHash = null;   // dépense le même temps quand l'identifiant n'existe pas

/* ---------- Entrées ---------- */
function cleanUsername(raw) {
  const name = String(raw == null ? '' : raw).normalize('NFKC').trim();
  if (!/^[\p{L}\p{N}._-]{3,30}$/u.test(name)) return null;
  return { name, key: name.toLowerCase() };
}
function checkPassword(raw, usernameKey) {
  const pw = typeof raw === 'string' ? raw : '';
  if (pw.length < 8) return 'Le mot de passe doit avoir au moins 8 caractères.';
  if (pw.length > 128) return 'Le mot de passe est trop long (128 caractères au maximum).';
  if (usernameKey && pw.toLowerCase() === usernameKey) return 'Le mot de passe doit être différent de l\'identifiant.';
  return null;
}
const USERNAME_HELP = 'L\'identifiant doit avoir 3 à 30 caractères : lettres, chiffres, point, tiret ou tiret bas.';
const pwField = (value) => (typeof value === 'string' ? value.slice(0, 128) : '');

/* ---------- Sessions ---------- */
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}
function writeCookie(req, res, value, maxAgeSeconds) {
  const parts = [COOKIE + '=' + value, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=' + maxAgeSeconds];
  if (req.secure) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

// Petit cache pour ne pas interroger la base à chaque image : 20 secondes au plus.
const cache = new Map();
const CACHE_MS = 20000;
const forgetUser = (userId) => { for (const [k, v] of cache) if (v.user && v.user.id === userId) cache.delete(k); };
const forgetAll = () => cache.clear();

async function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
    [hashToken(token), userId, new Date(Date.now() + SESSION_DAYS * 86400000)]);
  await db.query(
    `DELETE FROM sessions WHERE user_id = $1 AND token_hash NOT IN
       (SELECT token_hash FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${MAX_SESSIONS_PER_USER})`, [userId]);
  writeCookie(req, res, token, SESSION_DAYS * 86400);
}
async function endSession(req, res) {
  const token = readCookie(req, COOKIE);
  if (token) { cache.delete(hashToken(token)); if (db.ready()) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]); }
  writeCookie(req, res, '', 0);
}

/** Middleware : pose req.user ({ id, username, role, status, mustChange }) ou null. Ne plante jamais si la base est absente. */
async function loadUser(req, res, next) {
  req.user = null;
  const token = readCookie(req, COOKIE);
  if (token && db.ready()) {
    const key = hashToken(token);
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) { req.user = hit.user; return next(); }
    try {
      const { rows } = await db.query(
        `SELECT u.id, u.username, u.role, u.status, u.must_change, u.variant_limit, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = $1 AND s.expires_at > now()`, [key]);
      if (rows[0]) {
        req.user = { id: rows[0].id, username: rows[0].username, role: rows[0].role, status: rows[0].status, mustChange: rows[0].must_change, variantLimit: rows[0].variant_limit };
        cache.set(key, { user: req.user, until: Date.now() + CACHE_MS });
        const left = new Date(rows[0].expires_at).getTime() - Date.now();
        if (left < (SESSION_DAYS / 2) * 86400000) {      // session glissante : prolongée à mi-vie
          await db.query('UPDATE sessions SET expires_at = $2 WHERE token_hash = $1', [key, new Date(Date.now() + SESSION_DAYS * 86400000)]);
          writeCookie(req, res, token, SESSION_DAYS * 86400);
        }
      }
    } catch (err) { console.error('session :', err.message); }
  }
  next();
}

/** Protège contre les requêtes envoyées depuis un autre site : l'origine doit être ce site. */
function sameOrigin(req, res, next) {
  const origin = req.get('origin');
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch (_) { /* origine invalide */ }
    const extra = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (host !== req.get('host') && !extra.includes(origin)) return res.status(403).json({ error: 'Origine non autorisée.' });
  }
  next();
}
const needDb = (req, res, next) => (db.ready() ? next() : res.status(503).json({ error: 'Les comptes ne sont pas disponibles pour le moment.' }));
const needUser = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Connectez-vous pour continuer.' }));
const needApproved = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Connectez-vous pour continuer.' });
  if (req.user.status !== 'approved') return res.status(403).json({ error: 'Votre compte n\'est pas encore validé par l\'administrateur.', pending: req.user.status === 'pending' });
  next();
};
const needRole = (...roles) => (req, res, next) => (req.user && roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Action réservée.' }));

/** Protège les exercices (images et données) : réservés aux comptes validés quand le site est privé. */
function requireSite(req, res, next) {
  if (!isPrivate()) return next();
  if (!db.ready()) return res.status(503).type('text').send('Service momentanément indisponible.');
  if (req.user && req.user.status === 'approved') return next();
  res.status(req.user ? 403 : 401).type('text').send('Accès réservé aux comptes validés.');
}

const publicUser = (u) => ({ username: u.username, role: u.role, status: u.status, mustChange: Boolean(u.mustChange) });

/** Crée le compte admin au démarrage si ADMIN_USERNAME et ADMIN_PASSWORD sont définis (sans toucher à un compte existant). */
async function ensureAdmin() {
  const name = cleanUsername(process.env.ADMIN_USERNAME || 'admin');
  const password = process.env.ADMIN_PASSWORD;
  if (!password || !name) return;
  const bad = checkPassword(password, name.key);
  if (bad) { console.error('ADMIN_PASSWORD refusé : ' + bad); return; }
  const { rows } = await db.query('SELECT id, role, status FROM users WHERE username_key = $1', [name.key]);
  if (rows[0]) {
    if (rows[0].role !== 'admin' || rows[0].status !== 'approved') {
      console.error('Le compte « ' + name.name + ' » existe déjà sans être admin validé : rien n\'a été modifié.');
    }
    return;
  }
  await db.query('INSERT INTO users (username, username_key, pw_hash, role, status) VALUES ($1, $2, $3, \'admin\', \'approved\')',
    [name.name, name.key, await hashPassword(password)]);
  console.log('compte admin créé : ' + name.name);
}

/* ---------- Routes ---------- */
function createRouter({ variantsInfo }) {
  const router = express.Router();
  const json = express.json({ limit: '4kb' });
  const bigJson = express.json({ limit: '40kb' });

  router.get('/me', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const out = { accounts: db.ready(), private: isPrivate(), user: req.user ? publicUser(req.user) : null, variants: await variantsInfo(req.user) };
    if (req.user && req.user.role === 'admin' && req.user.status === 'approved') {
      try { out.pendingCount = Number((await db.query('SELECT count(*)::int AS n FROM users WHERE status = \'pending\'')).rows[0].n); } catch (_) { /* ignoré */ }
    }
    res.json(out);
  });

  router.post('/register', sameOrigin, needDb, json, async (req, res) => {
    const wait = registerByIp.take(req.ip);
    if (!wait.ok) return res.status(429).json({ error: 'Trop de créations de compte depuis cette connexion. ' + waitText(wait.waitMin) });
    const name = cleanUsername(req.body && req.body.username);
    if (!name) return res.status(400).json({ error: USERNAME_HELP, field: 'username' });
    const bad = checkPassword(req.body.password, name.key);
    if (bad) return res.status(400).json({ error: bad, field: 'password' });
    const role = req.body.role === 'teacher' ? 'teacher' : 'student';    // l'admin ne se crée pas depuis le site

    const { rows } = await db.query(
      `INSERT INTO users (username, username_key, pw_hash, role, status, last_login_at) VALUES ($1, $2, $3, $4, 'pending', now())
         ON CONFLICT (username_key) DO NOTHING RETURNING id`,
      [name.name, name.key, await hashPassword(req.body.password), role]);
    if (!rows[0]) return res.status(409).json({ error: 'Cet identifiant est déjà pris. Choisissez-en un autre.', field: 'username' });
    await startSession(req, res, rows[0].id);
    res.status(201).json({ user: { username: name.name, role, status: 'pending', mustChange: false } });
  });

  router.post('/login', sameOrigin, needDb, json, async (req, res) => {
    const ipState = loginByIp.take(req.ip);
    if (!ipState.ok) return res.status(429).json({ error: 'Trop d\'essais depuis cette connexion. ' + waitText(ipState.waitMin) });
    const name = cleanUsername(req.body && req.body.username);
    const password = pwField(req.body && req.body.password);
    const failed = () => res.status(401).json({ error: 'Identifiant ou mot de passe incorrect.' });
    if (!name || !password) return failed();
    const userState = loginFailsByUser.peek(name.key);
    if (!userState.ok) return res.status(429).json({ error: 'Trop d\'essais pour cet identifiant. ' + waitText(userState.waitMin) });

    const { rows } = await db.query('SELECT id, username, pw_hash, role, status, must_change FROM users WHERE username_key = $1', [name.key]);
    if (!dummyHash) dummyHash = await hashPassword('mot de passe factice');
    const ok = await verifyPassword(password, rows[0] ? rows[0].pw_hash : dummyHash);
    if (!rows[0] || !ok) { loginFailsByUser.hit(name.key); return failed(); }
    if (rows[0].status === 'rejected') return res.status(403).json({ error: 'Votre accès a été refusé. Contactez l\'administrateur.' });

    loginFailsByUser.reset(name.key);
    await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [rows[0].id]);
    await startSession(req, res, rows[0].id);
    res.json({ user: publicUser({ username: rows[0].username, role: rows[0].role, status: rows[0].status, mustChange: rows[0].must_change }) });
  });

  router.post('/logout', sameOrigin, async (req, res) => {
    await endSession(req, res);
    res.json({ ok: true });
  });

  router.post('/password', sameOrigin, needDb, needUser, json, async (req, res) => {
    const state = passwordFails.peek(req.user.id);
    if (!state.ok) return res.status(429).json({ error: 'Trop d\'essais. ' + waitText(state.waitMin) });
    const { rows } = await db.query('SELECT pw_hash, username_key FROM users WHERE id = $1', [req.user.id]);
    if (!rows[0] || !(await verifyPassword(pwField(req.body && req.body.current), rows[0].pw_hash))) {
      passwordFails.hit(req.user.id);
      return res.status(401).json({ error: 'Le mot de passe actuel est incorrect.', field: 'current' });
    }
    const bad = checkPassword(req.body.next, rows[0].username_key);
    if (bad) return res.status(400).json({ error: bad, field: 'next' });
    await db.query('UPDATE users SET pw_hash = $2, must_change = false WHERE id = $1', [req.user.id, await hashPassword(req.body.next)]);
    // les autres appareils doivent se reconnecter ; celui-ci garde sa session
    const token = readCookie(req, COOKIE);
    await db.query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [req.user.id, hashToken(token)]);
    forgetUser(req.user.id);
    res.json({ ok: true });
  });

  router.delete('/account', sameOrigin, needDb, needUser, json, async (req, res) => {
    const { rows } = await db.query('SELECT pw_hash, role FROM users WHERE id = $1', [req.user.id]);
    const password = pwField(req.body && req.body.password);
    if (!rows[0] || !password || !(await verifyPassword(password, rows[0].pw_hash))) {
      return res.status(401).json({ error: 'Mot de passe incorrect.', field: 'password' });
    }
    if (rows[0].role === 'admin') {
      const others = Number((await db.query('SELECT count(*)::int AS n FROM users WHERE role = \'admin\' AND status = \'approved\' AND id <> $1', [req.user.id])).rows[0].n);
      if (!others) return res.status(409).json({ error: 'Vous êtes le dernier administrateur : le compte ne peut pas être supprimé.' });
    }
    await db.query('DELETE FROM users WHERE id = $1', [req.user.id]);   // sessions, progression et classes suivent (ON DELETE CASCADE)
    forgetUser(req.user.id);
    writeCookie(req, res, '', 0);
    res.json({ ok: true });
  });

  /* ---- Progression : exercices faits et favoris (comptes validés) ---- */
  router.get('/progress', needDb, needApproved, async (req, res) => {
    const { rows } = await db.query('SELECT exercise_id, done, fav FROM progress WHERE user_id = $1 AND (done OR fav)', [req.user.id]);
    res.set('Cache-Control', 'no-store');
    res.json({ items: rows.map((r) => ({ id: r.exercise_id, done: r.done, fav: r.fav })) });
  });

  router.put('/progress', sameOrigin, needDb, needApproved, bigJson, async (req, res) => {
    const items = req.body && req.body.items;
    if (!Array.isArray(items) || items.length > 500) return res.status(400).json({ error: 'Requête invalide.' });
    const keep = new Map();
    for (const it of items) {
      if (!it || typeof it.id !== 'string' || !ALL_IDS.has(it.id)) return res.status(400).json({ error: 'Exercice inconnu.' });
      keep.set(it.id, { done: it.done === true, fav: it.fav === true });
    }
    const upIds = [], upDone = [], upFav = [], delIds = [];
    for (const [id, v] of keep) {
      if (v.done || v.fav) { upIds.push(id); upDone.push(v.done); upFav.push(v.fav); } else delIds.push(id);
    }
    if (upIds.length) {
      await db.query(
        `INSERT INTO progress (user_id, exercise_id, done, fav, updated_at)
           SELECT $1, x.id, x.done, x.fav, now() FROM unnest($2::text[], $3::boolean[], $4::boolean[]) AS x(id, done, fav)
         ON CONFLICT (user_id, exercise_id) DO UPDATE SET done = EXCLUDED.done, fav = EXCLUDED.fav, updated_at = now()`,
        [req.user.id, upIds, upDone, upFav]);
    }
    if (delIds.length) await db.query('DELETE FROM progress WHERE user_id = $1 AND exercise_id = ANY($2::text[])', [req.user.id, delIds]);
    res.json({ ok: true, saved: keep.size });
  });

  router.delete('/progress', sameOrigin, needDb, needApproved, async (req, res) => {
    await db.query('DELETE FROM progress WHERE user_id = $1', [req.user.id]);
    res.json({ ok: true });
  });

  return router;
}

/** Supprime les sessions expirées (au démarrage puis toutes les heures). */
function startCleanup() {
  const run = () => { if (db.ready()) db.query('DELETE FROM sessions WHERE expires_at < now()').catch(() => {}); };
  run();
  setInterval(run, 3600000).unref();
}

module.exports = {
  ROLES, isPrivate, loadUser, createRouter, sameOrigin, needDb, needUser, needApproved, needRole, requireSite,
  hashPassword, verifyPassword, checkPassword, ensureAdmin, startCleanup, forgetUser, forgetAll
};
