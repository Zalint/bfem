'use strict';
/* Variantes d'exercices de physique-chimie (OpenAI) : création, enregistrement automatique,
   historique par utilisateur, limite quotidienne et PDF.

   - Réservé aux professeurs et à l'administrateur (comptes validés).
   - Chaque variante créée est enregistrée dans Postgres : l'historique est consultable et téléchargeable en PDF.
     Une variante supprimée disparaît de l'historique mais compte toujours dans la limite du jour.
   - Limite par défaut : VARIANTS_PER_DAY (10) par jour et par utilisateur ; l'administrateur peut la modifier
     pour chaque compte. L'administrateur lui-même n'a pas de limite.
   - La clé OpenAI n'existe que dans la variable d'environnement OPENAI_API_KEY, sur le serveur. */

const fs = require('fs');
const path = require('path');
const express = require('express');
const PDFDocument = require('pdfkit');
const db = require('./db');
const A = require('./accounts');
const { ROOT, PC } = require('./data');
const { createLimiter, waitText } = require('./limits');

const MODEL = process.env.OPENAI_MODEL || 'gpt-5.5';
const OPENAI_URL = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const num = (name, def) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : def);
const DEFAULT_PER_DAY = num('VARIANTS_PER_DAY', 10);
const MAX_PARALLEL = num('MAX_PARALLEL', 6);
const GLOBAL_PER_DAY = num('GLOBAL_PER_DAY', 400);
const FONT_DIR = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');

// Limite par adresse IP : large, car une école partage souvent une seule connexion. La vraie limite est celle de chaque compte.
const byIp = createLimiter([{ windowMs: 15 * 60000, max: num('RATE_PER_15MIN', 30) }, { windowMs: 86400000, max: num('RATE_PER_DAY', 300) }]);
const pdfByUser = createLimiter([{ windowMs: 15 * 60000, max: 40 }]);
const day = { key: '', n: 0 };
const pendingByUser = new Map();     // créations en cours, pour ne pas dépasser la limite avec des demandes simultanées
let inFlight = 0;

const TODAY_UTC = "(date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')";

/* ---------- Niveaux et consignes ---------- */
const LEVELS = {
  easier: {
    label: 'plus facile',
    rules: 'PLUS FACILE. Même thème et mêmes notions, mais moins d\'étapes, des nombres simples (entiers ou décimaux courts), '
      + 'des questions plus guidées (découpe en sous-questions, donne les formules utiles ou des indications) et aucune notion annexe. '
      + 'Un élève moyen doit pouvoir réussir environ 80 % de l\'exercice.'
  },
  similar: {
    label: 'similaire',
    rules: 'SIMILAIRE. Même thème, mêmes compétences évaluées, même nombre de questions et même difficulté que l\'original, '
      + 'avec un autre contexte et d\'autres valeurs numériques.'
  },
  harder: {
    label: 'plus difficile',
    rules: 'PLUS DIFFICILE. Même thème, mais ajoute une étape de raisonnement ou une notion voisine du même chapitre, des questions moins guidées, '
      + 'une conversion d\'unités et une question de justification. Vise le niveau des questions les plus difficiles du BFEM, sans sortir du programme de 3e.'
  }
};

const SYSTEM_PROMPT = [
  'Tu es professeur de physique-chimie en classe de 3e au Sénégal et tu prépares des élèves au BFEM.',
  'On te donne un exercice d\'annale (image du sujet, accompagnée de son texte reconnu automatiquement, parfois approximatif).',
  'Tu écris une NOUVELLE variante de cet exercice, puis son corrigé.',
  '',
  'Règles de contenu :',
  '- Reste dans le programme de physique-chimie de 3e et dans le style des sujets du BFEM : en-tête « Exercice : X points », questions numérotées (1., 2., 1.1., 1.2.), barème réaliste.',
  '- Change le contexte, les noms et les valeurs numériques. Ne recopie pas l\'énoncé d\'origine. Un contexte sénégalais est bienvenu (villes, noms, situations du quotidien).',
  '- Vérifie que les données sont cohérentes et réalistes (ordres de grandeur, unités du système international) et que chaque question a une réponse calculable ou justifiable.',
  '- Écris en français, en texte brut : pas de LaTeX, pas de Markdown, pas de gras, pas de tableau Markdown.',
  '- Écris TOUJOURS les formules, indices et exposants avec des caractères Unicode : CO₂, C₄H₁₀, H₂SO₄, Fe³⁺, 10⁻³, m/s², mol·L⁻¹, Ω, λ, ρ, Δ, ×, ÷, ≈, →. N\'écris jamais CO2 ni C4H10 ni 10^-3. Écris les fractions sous la forme a/b.',
  '- Tu ne peux pas dessiner. Si l\'original contient une figure (circuit, lentille, schéma, graphique), décris la situation avec des mots ou une petite liste de valeurs, de sorte que l\'exercice se comprenne sans figure.',
  '- Le corrigé reprend chaque question avec la formule, le calcul, le résultat et l\'unité.',
  '',
  'Réponds uniquement avec l\'objet JSON demandé.'
].join('\n');

const SCHEMA = {
  name: 'variante',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'points', 'statement', 'solution'],
    properties: {
      title: { type: 'string', description: 'Titre court de l\'exercice, par exemple « Dilution d\'une solution acide »' },
      points: { type: 'string', description: 'Barème total, par exemple « 6 points »' },
      statement: { type: 'string', description: 'Énoncé complet, avec les questions numérotées, en texte brut' },
      solution: { type: 'string', description: 'Corrigé détaillé, question par question, en texte brut' }
    }
  }
};

/* ---------- Appel à OpenAI ---------- */
async function createVariant(ex, level) {
  const L = LEVELS[level];
  const img = ex.images && ex.images[0];
  const titles = ex.tags.map((t) => PC.chapters.get(t)).filter(Boolean).join(' ; ');
  const content = [{
    type: 'text',
    text: [
      'Exercice d\'origine : BFEM ' + ex.year + (ex.session ? ' (' + ex.session + ')' : '') + ', ' + ex.label + '.',
      'Chapitres : ' + titles + '.',
      ex.note ? 'Résumé : ' + ex.note : '',
      'Texte reconnu automatiquement (peut contenir des erreurs) : ' + String(ex.search || '').slice(0, 4000),
      '',
      'Niveau demandé : ' + L.rules
    ].filter(Boolean).join('\n')
  }];
  if (img) {
    const bytes = fs.readFileSync(path.join(ROOT, img.src));
    content.push({ type: 'image_url', image_url: { url: 'data:image/webp;base64,' + bytes.toString('base64'), detail: 'high' } });
  }

  const payload = {
    model: MODEL,
    messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content }],
    response_format: { type: 'json_schema', json_schema: SCHEMA },
    max_completion_tokens: 3500
  };
  if (/^(gpt-5|o\d)/.test(MODEL)) {
    // Les modèles à raisonnement comptent leur réflexion dans les jetons de sortie.
    payload.reasoning_effort = process.env.OPENAI_REASONING || 'low';
    payload.max_completion_tokens = 9000;
  }
  const res = await fetch(OPENAI_URL + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.OPENAI_API_KEY },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(85000)
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error('openai ' + res.status + ' ' + ((body.error && (body.error.code || body.error.type)) || ''));
    err.status = res.status;
    throw err;
  }
  const msg = body.choices && body.choices[0] && body.choices[0].message;
  if (!msg || msg.refusal || !msg.content) throw new Error('réponse vide ou refusée');
  const out = JSON.parse(msg.content);
  for (const k of ['title', 'points', 'statement', 'solution']) {
    if (typeof out[k] !== 'string' || !out[k].trim()) throw new Error('champ manquant : ' + k);
  }
  // Le titre et le barème sont affichés à part : on retire la ligne « Exercice : 4 points » du début.
  out.statement = out.statement.replace(/^\s*Exercice[^\n]{0,40}?\d+(?:[.,]\d+)?\s*points?\s*\n+/i, '');
  return { out, usage: body.usage || {} };
}

/* ---------- PDF ---------- */
function buildPdf(d) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4', bufferPages: true,
      margins: { top: 60, bottom: 64, left: 62, right: 62 },
      info: { Title: d.title, Author: 'Annales BFEM', Subject: 'Variante d\'exercice de physique-chimie' }
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.registerFont('Sans', path.join(FONT_DIR, 'DejaVuSans.ttf'));
    doc.registerFont('Bold', path.join(FONT_DIR, 'DejaVuSans-Bold.ttf'));

    const W = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const rule = () => {
      const y = doc.y + 4;
      doc.moveTo(doc.page.margins.left, y).lineTo(doc.page.margins.left + W, y).lineWidth(0.6).strokeColor('#b8c7cc').stroke();
      doc.y = y + 12;
    };

    doc.font('Sans').fontSize(9).fillColor('#5b7078').text('Annales BFEM · Physique-Chimie · Variante ' + LEVELS[d.level].label, { width: W });
    doc.moveDown(0.6);
    doc.font('Bold').fontSize(18).fillColor('#12282e').text(d.title, { width: W });
    if (d.points) doc.font('Bold').fontSize(11).fillColor('#9a3412').text(d.points, { width: W });
    doc.moveDown(0.2);
    const src = d.source ? 'D\'après le BFEM ' + d.source.year + (d.source.session ? ' (' + d.source.session + ')' : '') + ', ' + d.source.label : '';
    if (src) doc.font('Sans').fontSize(9.5).fillColor('#5b7078').text(src, { width: W });
    rule();
    doc.font('Sans').fontSize(11.5).fillColor('#12282e').text(d.statement, { width: W, lineGap: 4, paragraphGap: 4 });

    if (d.solution) {
      doc.addPage();
      doc.font('Bold').fontSize(16).fillColor('#12282e').text('Corrigé', { width: W });
      doc.font('Sans').fontSize(9.5).fillColor('#9a3412').text('Corrigé écrit par une IA : vérifiez-le avec votre professeur.', { width: W });
      rule();
      doc.font('Sans').fontSize(11.5).fillColor('#12282e').text(d.solution, { width: W, lineGap: 4, paragraphGap: 4 });
    }

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font('Sans').fontSize(8).fillColor('#7a8d93').text(
        'Variante créée par une IA, à vérifier avec votre professeur · page ' + (i + 1) + ' sur ' + range.count,
        doc.page.margins.left, doc.page.height - 40, { width: W, align: 'center', lineBreak: false }
      );
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });
}

/* ---------- Quota ---------- */
/** Limite quotidienne d'un utilisateur : null = aucune limite (administrateur). */
const limitFor = (user) => (user.role === 'admin' ? null : Number.isInteger(user.variantLimit) ? user.variantLimit : DEFAULT_PER_DAY);

async function usedToday(userId) {
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM variants WHERE user_id = $1 AND created_at >= ${TODAY_UTC}`, [userId]);
  return Number(rows[0].n);
}

const rowOut = (r, withText) => {
  const o = { id: r.id, exerciseId: r.exercise_id, level: r.level, title: r.title, points: r.points, createdAt: r.created_at };
  if (withText) { o.statement = r.statement; o.solution = r.solution; }
  return o;
};
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

/* ---------- Routes ---------- */
function createRouter() {
  const router = express.Router();
  const hasKey = () => Boolean(process.env.OPENAI_API_KEY);
  const isTeacher = (user) => Boolean(user && user.status === 'approved' && (user.role === 'teacher' || user.role === 'admin'));

  /** Ce que /api/me annonce : service actif, droit de l'utilisateur, quota du jour. */
  const info = async (user) => {
    const out = { enabled: hasKey() && db.ready(), allowed: false, used: 0, limit: null, defaultLimit: DEFAULT_PER_DAY, total: 0 };
    if (!out.enabled || !isTeacher(user)) return out;
    out.allowed = true;
    try {
      out.used = await usedToday(user.id);
      out.limit = limitFor(user);
      out.total = Number((await db.query('SELECT count(*)::int AS n FROM variants WHERE user_id = $1 AND deleted_at IS NULL', [user.id])).rows[0].n);
    } catch (_) { /* quota indisponible : le serveur refusera ou acceptera à la création */ }
    return out;
  };

  const readers = [A.needDb, A.needApproved, A.needRole('teacher', 'admin')];
  const creators = [A.sameOrigin, ...readers, (req, res, next) => (hasKey() ? next() : res.status(503).json({ error: 'Le service de variantes n\'est pas encore configuré.' }))];

  router.post('/variant', creators, express.json({ limit: '4kb' }), async (req, res) => {
    const body = req.body || {};
    const ex = PC.byId.get(String(body.id || ''));
    if (!ex) return res.status(400).json({ error: 'Exercice inconnu. Seuls les exercices de physique-chimie sont acceptés.' });
    if (!LEVELS[body.level]) return res.status(400).json({ error: 'Niveau inconnu.' });
    if (inFlight >= MAX_PARALLEL) return res.status(503).json({ error: 'Le service est très sollicité. Réessayez dans un instant.' });

    const today = new Date().toISOString().slice(0, 10);
    if (day.key !== today) { day.key = today; day.n = 0; }
    if (day.n >= GLOBAL_PER_DAY) return res.status(429).json({ error: 'Le service a atteint sa limite du jour. Réessayez demain.' });
    const ipState = byIp.peek(req.ip);
    if (!ipState.ok) return res.status(429).json({ error: 'Trop de demandes depuis cette connexion. ' + waitText(ipState.waitMin) });

    const limit = limitFor(req.user);
    const used = await usedToday(req.user.id);
    const pending = pendingByUser.get(req.user.id) || 0;
    if (limit !== null && used + pending >= limit) {
      return res.status(429).json({
        error: limit === 0
          ? 'La création de variantes est désactivée pour votre compte. Contactez l\'administrateur.'
          : 'Vous avez atteint votre limite de ' + limit + ' variante' + (limit > 1 ? 's' : '') + ' par jour. Contactez l\'administrateur si vous avez besoin de plus.',
        quota: { used, limit }, limitReached: true
      });
    }
    byIp.hit(req.ip);
    day.n += 1;
    pendingByUser.set(req.user.id, pending + 1);
    inFlight += 1;
    const t0 = Date.now();
    try {
      const { out, usage } = await createVariant(ex, body.level);
      const { rows } = await db.query(
        `INSERT INTO variants (user_id, exercise_id, level, title, points, statement, solution, model)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, exercise_id, level, title, points, statement, solution, created_at`,
        [req.user.id, ex.id, body.level, clip(out.title, 200), clip(out.points, 40), clip(out.statement, 9000), clip(out.solution, 9000), MODEL]);
      console.log('variante ok', ex.id, body.level, (Date.now() - t0) + ' ms', 'jetons', usage.prompt_tokens + '+' + usage.completion_tokens);
      res.status(201).json({ variant: rowOut(rows[0], true), quota: { used: used + 1, limit } });
    } catch (err) {
      console.error('variante échec', ex.id, body.level, err.message);
      if (err.status === 429) res.status(503).json({ error: 'Le quota du service de variantes est atteint. Réessayez plus tard.' });
      else if (err.name === 'TimeoutError') res.status(504).json({ error: 'La création a pris trop de temps. Réessayez.' });
      else res.status(502).json({ error: 'La variante n\'a pas pu être créée. Réessayez dans un instant.' });
    } finally {
      inFlight -= 1;
      const left = (pendingByUser.get(req.user.id) || 1) - 1;
      if (left > 0) pendingByUser.set(req.user.id, left); else pendingByUser.delete(req.user.id);
    }
  });

  /** Historique : toutes les variantes de l'utilisateur (sans le texte), ou celles d'un exercice (avec le texte). */
  router.get('/variants', readers, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.query.exercise !== undefined) {
      const id = String(req.query.exercise);
      if (!PC.byId.has(id)) return res.status(400).json({ error: 'Exercice inconnu.' });
      const { rows } = await db.query(
        `SELECT id, exercise_id, level, title, points, statement, solution, created_at FROM variants
          WHERE user_id = $1 AND exercise_id = $2 AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 30`, [req.user.id, id]);
      return res.json({ variants: rows.map((r) => rowOut(r, true)) });
    }
    const { rows } = await db.query(
      `SELECT id, exercise_id, level, title, points, created_at FROM variants
        WHERE user_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 300`, [req.user.id]);
    res.json({ variants: rows.map((r) => rowOut(r, false)) });
  });

  const idParam = (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Variante inconnue.' });
    req.variantId = id;
    next();
  };
  const loadOwn = async (req, res, next) => {
    const { rows } = await db.query(
      'SELECT id, exercise_id, level, title, points, statement, solution, created_at FROM variants WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL', [req.variantId, req.user.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Variante introuvable.' });
    req.variant = rows[0];
    next();
  };

  router.get('/variants/:id', readers, idParam, loadOwn, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ variant: rowOut(req.variant, true) });
  });

  router.delete('/variants/:id', A.sameOrigin, readers, idParam, async (req, res) => {
    // Suppression douce : le texte est effacé, mais la ligne reste pour que le quota du jour ne puisse pas être contourné.
    const { rows } = await db.query(
      `UPDATE variants SET deleted_at = now(), title = '', points = '', statement = '', solution = ''
        WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL RETURNING id`, [req.variantId, req.user.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Variante introuvable.' });
    res.json({ ok: true });
  });

  router.get('/variants/:id/pdf', readers, idParam, loadOwn, async (req, res) => {
    const state = pdfByUser.take(req.user.id);
    if (!state.ok) return res.status(429).json({ error: 'Trop de demandes de PDF. ' + waitText(state.waitMin) });
    const v = req.variant;
    const ex = PC.byId.get(v.exercise_id);
    const pdf = await buildPdf({
      title: v.title, points: v.points, level: v.level,
      source: ex ? { year: ex.year, label: ex.label, session: ex.session } : null,
      statement: v.statement, solution: v.solution
    });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Length': pdf.length, 'Content-Disposition': 'attachment; filename="variante-' + v.id + '.pdf"', 'Cache-Control': 'no-store' });
    res.send(pdf);
  });

  return { router, info, enabled: () => hasKey() && db.ready(), model: MODEL, defaultLimit: DEFAULT_PER_DAY };
}

module.exports = { createRouter, DEFAULT_PER_DAY };
