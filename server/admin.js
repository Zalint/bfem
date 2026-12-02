'use strict';
/* Administration : l'admin valide ou refuse les comptes, change les profils,
   réinitialise un mot de passe oublié et supprime des comptes. */

const crypto = require('crypto');
const express = require('express');
const db = require('./db');
const A = require('./accounts');
const { DEFAULT_PER_DAY } = require('./variants');

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const tempPassword = () => Array.from({ length: 10 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');

function createRouter() {
  const router = express.Router();
  const json = express.json({ limit: '1kb' });
  router.use(A.needDb, A.needApproved, A.needRole('admin'));

  router.get('/users', async (req, res) => {
    const { rows } = await db.query(
      `SELECT u.id, u.username, u.role, u.status, u.created_at, u.last_login_at, u.variant_limit,
              (SELECT count(*)::int FROM variants v WHERE v.user_id = u.id AND v.created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')) AS variants_today,
              (SELECT count(*)::int FROM variants v WHERE v.user_id = u.id AND v.deleted_at IS NULL) AS variants_total
         FROM users u ORDER BY (u.status = 'pending') DESC, u.created_at DESC LIMIT 500`);
    res.set('Cache-Control', 'no-store');
    res.json({
      defaultLimit: DEFAULT_PER_DAY,
      users: rows.map((u) => ({
        id: u.id, username: u.username, role: u.role, status: u.status, self: u.id === req.user.id,
        createdAt: u.created_at, lastLoginAt: u.last_login_at,
        variantLimit: u.variant_limit, variantsToday: Number(u.variants_today), variantsTotal: Number(u.variants_total)
      }))
    });
  });

  /** Charge l'utilisateur visé par :id ; refuse les actions sur soi-même quand allowSelf est faux. */
  const target = (allowSelf) => async (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Utilisateur inconnu.' });
    const { rows } = await db.query('SELECT id, username, role, status FROM users WHERE id = $1', [id]);
    if (!rows[0]) return res.status(404).json({ error: 'Utilisateur inconnu.' });
    if (!allowSelf && id === req.user.id) return res.status(409).json({ error: 'Vous ne pouvez pas faire cela sur votre propre compte.' });
    req.target = rows[0];
    next();
  };

  router.post('/users/:id/approve', A.sameOrigin, target(true), async (req, res) => {
    await db.query('UPDATE users SET status = \'approved\' WHERE id = $1', [req.target.id]);
    A.forgetUser(req.target.id);
    res.json({ ok: true });
  });

  router.post('/users/:id/reject', A.sameOrigin, target(false), async (req, res) => {
    await db.query('UPDATE users SET status = \'rejected\' WHERE id = $1', [req.target.id]);
    await db.query('DELETE FROM sessions WHERE user_id = $1', [req.target.id]);
    A.forgetUser(req.target.id);
    res.json({ ok: true });
  });

  router.post('/users/:id/role', A.sameOrigin, json, target(false), async (req, res) => {
    const role = req.body && req.body.role;
    if (!A.ROLES.includes(role)) return res.status(400).json({ error: 'Profil inconnu.' });
    await db.query('UPDATE users SET role = $2 WHERE id = $1', [req.target.id, role]);
    A.forgetUser(req.target.id);
    res.json({ ok: true });
  });

  /** Limite de variantes par jour pour un compte : un entier de 0 à 500, ou null pour revenir à la limite par défaut. */
  router.post('/users/:id/variant-limit', A.sameOrigin, json, target(true), async (req, res) => {
    const raw = req.body && req.body.limit;
    const limit = raw === null ? null : Number(raw);
    if (limit !== null && !(Number.isInteger(limit) && limit >= 0 && limit <= 500)) {
      return res.status(400).json({ error: 'La limite doit être un nombre entier de 0 à 500.' });
    }
    await db.query('UPDATE users SET variant_limit = $2 WHERE id = $1', [req.target.id, limit]);
    A.forgetUser(req.target.id);
    res.json({ ok: true, limit });
  });

  router.post('/users/:id/reset-password', A.sameOrigin, target(false), async (req, res) => {
    const password = tempPassword();
    await db.query('UPDATE users SET pw_hash = $2, must_change = true WHERE id = $1', [req.target.id, await A.hashPassword(password)]);
    await db.query('DELETE FROM sessions WHERE user_id = $1', [req.target.id]);
    A.forgetUser(req.target.id);
    res.json({ password });     // affiché une seule fois à l'admin ; l'utilisateur devra le changer à sa prochaine connexion
  });

  router.delete('/users/:id', A.sameOrigin, target(false), async (req, res) => {
    await db.query('DELETE FROM users WHERE id = $1', [req.target.id]);
    A.forgetUser(req.target.id);
    res.json({ ok: true });
  });

  return router;
}

module.exports = { createRouter };
