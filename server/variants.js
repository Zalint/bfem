'use strict';
/* Variantes d'exercices de physique-chimie (OpenAI) et génération de PDF.

   La clé OpenAI n'existe que dans la variable d'environnement OPENAI_API_KEY, sur le serveur.
   Le site n'envoie que l'identifiant de l'exercice et le niveau : l'énoncé (image et texte)
   est lu ici, dans les fichiers du dépôt. */

const fs = require('fs');
const path = require('path');
const express = require('express');
const PDFDocument = require('pdfkit');
const { ROOT, PC } = require('./data');
const { createLimiter, waitText } = require('./limits');

const MODEL = process.env.OPENAI_MODEL || 'gpt-5.5';
const num = (name, def) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : def);
const MAX_PARALLEL = num('MAX_PARALLEL', 6);
const GLOBAL_PER_DAY = num('GLOBAL_PER_DAY', 400);
const FONT_DIR = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');

// Limites : par adresse IP, par utilisateur connecté, et un plafond total par jour pour borner la facture.
const byIp = createLimiter([{ windowMs: 15 * 60000, max: num('RATE_PER_15MIN', 12) }, { windowMs: 86400000, max: num('RATE_PER_DAY', 60) }]);
const byUser = createLimiter([{ windowMs: 86400000, max: num('USER_PER_DAY', 30) }]);
const pdfByIp = createLimiter([{ windowMs: 15 * 60000, max: 40 }]);
const day = { key: '', n: 0 };
let inFlight = 0;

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
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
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

const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

/* ---------- Routes ---------- */
/** needLogin() : vrai quand il faut un compte pour créer une variante (comptes disponibles et VARIANTS_PUBLIC différent de 1). */
function createRouter({ needLogin, sameOrigin }) {
  const router = express.Router();

  // Avec des comptes, les variantes sont réservées aux profs et à l'admin (comptes validés).
  const allowedFor = (user) => !needLogin() || Boolean(user && user.status === 'approved' && (user.role === 'teacher' || user.role === 'admin'));
  const info = (user) => {
    const enabled = Boolean(process.env.OPENAI_API_KEY);
    return { enabled, allowed: enabled && allowedFor(user) };
  };

  const access = (req, res, next) => {
    if (!process.env.OPENAI_API_KEY) return res.status(503).json({ error: 'Le service de variantes n\'est pas encore configuré.' });
    if (needLogin() && !req.user) return res.status(401).json({ error: 'Connectez-vous pour créer des variantes.', login: true });
    if (!allowedFor(req.user)) return res.status(403).json({ error: 'Les variantes sont réservées aux professeurs.' });
    next();
  };

  router.post('/variant', sameOrigin, express.json({ limit: '4kb' }), access, async (req, res) => {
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
    if (req.user) {
      const userState = byUser.peek(req.user.id);
      if (!userState.ok) return res.status(429).json({ error: 'Vous avez atteint votre limite de variantes pour aujourd\'hui. Réessayez demain.' });
      byUser.hit(req.user.id);
    }
    byIp.hit(req.ip);
    day.n += 1;

    inFlight += 1;
    const t0 = Date.now();
    try {
      const { out, usage } = await createVariant(ex, body.level);
      console.log('variante ok', ex.id, body.level, (Date.now() - t0) + ' ms', 'jetons', usage.prompt_tokens + '+' + usage.completion_tokens);
      res.json({
        title: clip(out.title, 200), points: clip(out.points, 40),
        statement: clip(out.statement, 9000), solution: clip(out.solution, 9000),
        level: body.level, model: MODEL
      });
    } catch (err) {
      console.error('variante échec', ex.id, body.level, err.message);
      if (err.status === 429) res.status(503).json({ error: 'Le quota du service de variantes est atteint. Réessayez plus tard.' });
      else if (err.name === 'TimeoutError') res.status(504).json({ error: 'La création a pris trop de temps. Réessayez.' });
      else res.status(502).json({ error: 'La variante n\'a pas pu être créée. Réessayez dans un instant.' });
    } finally {
      inFlight -= 1;
    }
  });

  router.post('/pdf', sameOrigin, express.json({ limit: '40kb' }), access, async (req, res) => {
    const b = req.body || {};
    if (!LEVELS[b.level]) return res.status(400).json({ error: 'Niveau inconnu.' });
    if (!clip(b.statement, 10).trim() || !clip(b.title, 5).trim()) return res.status(400).json({ error: 'Contenu manquant.' });
    const state = pdfByIp.take(req.ip);
    if (!state.ok) return res.status(429).json({ error: 'Trop de demandes de PDF. ' + waitText(state.waitMin) });
    const s = b.source || {};
    const pdf = await buildPdf({
      title: clip(b.title, 200), points: clip(b.points, 40), level: b.level,
      source: s.year ? { year: clip(s.year, 4), label: clip(s.label, 60), session: clip(s.session, 30) } : null,
      statement: clip(b.statement, 9000),
      solution: b.withSolution === false ? '' : clip(b.solution, 9000)
    });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Length': pdf.length, 'Content-Disposition': 'attachment; filename="variante.pdf"', 'Cache-Control': 'no-store' });
    res.send(pdf);
  });

  return { router, info, model: MODEL };
}

module.exports = { createRouter };
