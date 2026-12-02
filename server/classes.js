'use strict';
/* Classes : un prof (ou l'admin) crée une classe et reçoit un code ; les élèves rejoignent avec ce code.
   Le prof voit alors les exercices faits par ses élèves (jamais leurs favoris). */

const crypto = require('crypto');
const express = require('express');
const db = require('./db');
const A = require('./accounts');
const { createLimiter, waitText } = require('./limits');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';     // sans I, O, 0, 1 pour éviter les confusions
const newCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
const joinTries = createLimiter([{ windowMs: 15 * 60000, max: 12 }]);
const MAX_CLASSES = 20;
const isTeacher = (user) => user.role === 'teacher' || user.role === 'admin';

function createRouter() {
  const router = express.Router();
  const json = express.json({ limit: '1kb' });
  router.use(A.needDb, A.needApproved);

  router.get('/', async (req, res) => {
    const owned = isTeacher(req.user)
      ? (await db.query(
        `SELECT c.id, c.name, c.code, (SELECT count(*)::int FROM class_members m WHERE m.class_id = c.id) AS students
           FROM classes c WHERE c.teacher_id = $1 ORDER BY c.created_at DESC`, [req.user.id])).rows
      : [];
    const joined = (await db.query(
      `SELECT c.id, c.name, u.username AS teacher FROM class_members m
         JOIN classes c ON c.id = m.class_id JOIN users u ON u.id = c.teacher_id
        WHERE m.student_id = $1 ORDER BY m.joined_at`, [req.user.id])).rows;
    res.set('Cache-Control', 'no-store');
    res.json({ owned, joined });
  });

  router.post('/', A.sameOrigin, A.needRole('teacher', 'admin'), json, async (req, res) => {
    const name = String((req.body && req.body.name) || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 40) return res.status(400).json({ error: 'Le nom de la classe doit avoir 2 à 40 caractères.' });
    const count = Number((await db.query('SELECT count(*)::int AS n FROM classes WHERE teacher_id = $1', [req.user.id])).rows[0].n);
    if (count >= MAX_CLASSES) return res.status(409).json({ error: 'Vous avez atteint le maximum de ' + MAX_CLASSES + ' classes.' });
    for (let i = 0; i < 6; i++) {
      const { rows } = await db.query(
        'INSERT INTO classes (teacher_id, name, code) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING RETURNING id, name, code',
        [req.user.id, name, newCode()]);
      if (rows[0]) return res.status(201).json({ class: { ...rows[0], students: 0 } });
    }
    res.status(500).json({ error: 'Le code de classe n\'a pas pu être créé. Réessayez.' });
  });

  router.post('/join', A.sameOrigin, A.needRole('student'), json, async (req, res) => {
    const state = joinTries.take(req.user.id);
    if (!state.ok) return res.status(429).json({ error: 'Trop d\'essais. ' + waitText(state.waitMin) });
    const code = String((req.body && req.body.code) || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) return res.status(400).json({ error: 'Le code de classe a 6 caractères.' });
    const found = (await db.query(
      'SELECT c.id, c.name, u.username AS teacher FROM classes c JOIN users u ON u.id = c.teacher_id WHERE c.code = $1', [code])).rows[0];
    if (!found) return res.status(404).json({ error: 'Aucune classe avec ce code. Vérifiez-le auprès de votre professeur.' });
    await db.query('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [found.id, req.user.id]);
    res.json({ class: found });
  });

  const classId = (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Classe inconnue.' });
    req.classId = id;
    next();
  };
  /** Charge la classe et vérifie qu'elle appartient à l'utilisateur connecté. */
  const owned = async (req, res, next) => {
    const { rows } = await db.query('SELECT id, name, code FROM classes WHERE id = $1 AND teacher_id = $2', [req.classId, req.user.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Classe introuvable.' });
    req.cls = rows[0];
    next();
  };

  router.get('/:id', classId, owned, async (req, res) => {
    const members = (await db.query(
      `SELECT u.id, u.username FROM class_members m JOIN users u ON u.id = m.student_id
        WHERE m.class_id = $1 ORDER BY lower(u.username)`, [req.classId])).rows;
    const progress = (await db.query(
      `SELECT p.user_id, p.exercise_id, p.updated_at FROM progress p
        WHERE p.done AND p.user_id IN (SELECT student_id FROM class_members WHERE class_id = $1)`, [req.classId])).rows;
    const byUser = new Map(members.map((m) => [m.id, { id: m.id, username: m.username, done: [], lastActivity: null }]));
    for (const row of progress) {
      const s = byUser.get(row.user_id);
      if (!s) continue;
      s.done.push(row.exercise_id);
      const t = new Date(row.updated_at).toISOString();
      if (!s.lastActivity || t > s.lastActivity) s.lastActivity = t;
    }
    res.set('Cache-Control', 'no-store');
    res.json({ class: req.cls, students: [...byUser.values()] });
  });

  router.delete('/:id', A.sameOrigin, classId, owned, async (req, res) => {
    await db.query('DELETE FROM classes WHERE id = $1', [req.classId]);
    res.json({ ok: true });
  });

  router.delete('/:id/students/:studentId', A.sameOrigin, classId, owned, async (req, res) => {
    await db.query('DELETE FROM class_members WHERE class_id = $1 AND student_id = $2', [req.classId, Number(req.params.studentId) || 0]);
    res.json({ ok: true });
  });

  router.delete('/:id/membership', A.sameOrigin, classId, async (req, res) => {
    await db.query('DELETE FROM class_members WHERE class_id = $1 AND student_id = $2', [req.classId, req.user.id]);
    res.json({ ok: true });
  });

  return router;
}

module.exports = { createRouter };
