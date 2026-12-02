'use strict';
/* Service de variantes d'exercices de physique-chimie et de génération de PDF.

   La clé OpenAI n'existe que dans la variable d'environnement OPENAI_API_KEY, sur le serveur.
   Le site statique n'envoie que l'identifiant de l'exercice et le niveau demandé : l'énoncé
   (image et texte) est lu ici, dans les fichiers du dépôt. */

const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PDFDocument = require('pdfkit');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 8787;
const MODEL = process.env.OPENAI_MODEL || 'gpt-5.5';
const ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://bfem.onrender.com,http://localhost:8123,http://127.0.0.1:8123')
  .split(',').map((s) => s.trim()).filter(Boolean);
const num = (name, def) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : def);
const LIMITS = { per15min: num('RATE_PER_15MIN', 12), perDay: num('RATE_PER_DAY', 60), globalPerDay: num('GLOBAL_PER_DAY', 400) };
const MAX_PARALLEL = num('MAX_PARALLEL', 6);

const FONT_DIR = path.join(path.dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');

/* ---------- Données : exercices de physique-chimie ---------- */
function loadExercises() {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'data', 'data.js'), 'utf8'), sandbox);
  const pc = sandbox.window.BFEM_DATA.pc;
  return {
    byId: new Map(pc.exercises.map((e) => [e.id, e])),
    chapters: new Map(pc.chapters.map((c) => [c.id, c.title]))
  };
}
const PC = loadExercises();

/* ---------- Niveaux ---------- */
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

/* ---------- Limites d'usage (la clé est payante, le site est public) ---------- */
const hits = new Map();
const day = { key: '', n: 0 };
let inFlight = 0;

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || 'inconnu';
}
function checkRate(ip) {
  const now = Date.now();
  const today = new Date().toISOString().slice(0, 10);
  if (day.key !== today) { day.key = today; day.n = 0; }
  if (day.n >= LIMITS.globalPerDay) return { ok: false, msg: 'Le service a atteint sa limite du jour. Réessayez demain.' };
  const list = (hits.get(ip) || []).filter((t) => now - t < 86400000);
  const recent = list.filter((t) => now - t < 900000);
  if (list.length >= LIMITS.perDay) return { ok: false, msg: 'Vous avez atteint la limite de variantes pour aujourd\'hui. Réessayez demain.' };
  if (recent.length >= LIMITS.per15min) {
    const wait = Math.max(1, Math.ceil((900000 - (now - recent[0])) / 60000));
    return { ok: false, msg: 'Trop de demandes en peu de temps. Réessayez dans ' + wait + ' minute' + (wait > 1 ? 's' : '') + '.' };
  }
  list.push(now);
  hits.set(ip, list);
  day.n += 1;
  return { ok: true };
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, list] of hits) {
    const kept = list.filter((t) => now - t < 86400000);
    if (kept.length) hits.set(ip, kept); else hits.delete(ip);
  }
}, 3600000).unref();

/* ---------- Appel à OpenAI ---------- */
async function createVariant(ex, level) {
  const key = process.env.OPENAI_API_KEY;
  const L = LEVELS[level];
  const img = ex.images && ex.images[0];
  const content = [];
  const titles = ex.tags.map((t) => PC.chapters.get(t)).filter(Boolean).join(' ; ');
  content.push({
    type: 'text',
    text: [
      'Exercice d\'origine : BFEM ' + ex.year + (ex.session ? ' (' + ex.session + ')' : '') + ', ' + ex.label + '.',
      'Chapitres : ' + titles + '.',
      ex.note ? 'Résumé : ' + ex.note : '',
      'Texte reconnu automatiquement (peut contenir des erreurs) : ' + String(ex.search || '').slice(0, 4000),
      '',
      'Niveau demandé : ' + L.rules
    ].filter(Boolean).join('\n')
  });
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
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(85000)
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error('openai ' + res.status + ' ' + ((body.error && body.error.code) || (body.error && body.error.type) || ''));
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
    const L = LEVELS[d.level];
    const rule = () => {
      const y = doc.y + 4;
      doc.moveTo(doc.page.margins.left, y).lineTo(doc.page.margins.left + W, y).lineWidth(0.6).strokeColor('#b8c7cc').stroke();
      doc.y = y + 12;
    };

    doc.font('Sans').fontSize(9).fillColor('#5b7078').text('Annales BFEM · Physique-Chimie · Variante ' + L.label, { width: W });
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

/* ---------- HTTP ---------- */
function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
    return true;
  }
  return !origin;
}
function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('trop gros'), { status: 413 })); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (_) { reject(Object.assign(new Error('JSON invalide'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);

async function handleVariant(req, res) {
  if (!process.env.OPENAI_API_KEY) return send(res, 503, { error: 'Le service de variantes n\'est pas encore configuré.' });
  const body = await readJson(req, 4096);
  const ex = PC.byId.get(String(body.id || ''));
  if (!ex) return send(res, 400, { error: 'Exercice inconnu. Seuls les exercices de physique-chimie sont acceptés.' });
  if (!LEVELS[body.level]) return send(res, 400, { error: 'Niveau inconnu.' });
  if (inFlight >= MAX_PARALLEL) return send(res, 503, { error: 'Le service est très sollicité. Réessayez dans un instant.' });
  const rate = checkRate(clientIp(req));
  if (!rate.ok) return send(res, 429, { error: rate.msg });

  inFlight += 1;
  const t0 = Date.now();
  try {
    const { out, usage } = await createVariant(ex, body.level);
    console.log('variante ok', ex.id, body.level, (Date.now() - t0) + ' ms', 'jetons', usage.prompt_tokens + '+' + usage.completion_tokens);
    send(res, 200, {
      title: clip(out.title, 200), points: clip(out.points, 40),
      statement: clip(out.statement, 9000), solution: clip(out.solution, 9000),
      level: body.level, model: MODEL
    });
  } catch (err) {
    console.error('variante échec', ex.id, body.level, err.message);
    if (err.status === 429) send(res, 503, { error: 'Le quota du service de variantes est atteint. Réessayez plus tard.' });
    else if (err.name === 'TimeoutError') send(res, 504, { error: 'La création a pris trop de temps. Réessayez.' });
    else send(res, 502, { error: 'La variante n\'a pas pu être créée. Réessayez dans un instant.' });
  } finally {
    inFlight -= 1;
  }
}

async function handlePdf(req, res) {
  const b = await readJson(req, 40000);
  if (!LEVELS[b.level]) return send(res, 400, { error: 'Niveau inconnu.' });
  if (!clip(b.statement, 10).trim() || !clip(b.title, 5).trim()) return send(res, 400, { error: 'Contenu manquant.' });
  const rate = checkRate(clientIp(req));
  if (!rate.ok) return send(res, 429, { error: rate.msg });
  const s = b.source || {};
  const pdf = await buildPdf({
    title: clip(b.title, 200), points: clip(b.points, 40), level: b.level,
    source: s.year ? { year: clip(s.year, 4), label: clip(s.label, 60), session: clip(s.session, 30) } : null,
    statement: clip(b.statement, 9000),
    solution: b.withSolution === false ? '' : clip(b.solution, 9000)
  });
  res.writeHead(200, {
    'Content-Type': 'application/pdf', 'Content-Length': pdf.length,
    'Content-Disposition': 'attachment; filename="variante.pdf"', 'Cache-Control': 'no-store'
  });
  res.end(pdf);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (!cors(req, res)) return send(res, 403, { error: 'Origine non autorisée.' });
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (req.method === 'GET' && url.pathname === '/api/health') {
      return send(res, 200, { ok: true, configured: Boolean(process.env.OPENAI_API_KEY), model: MODEL, exercices: PC.byId.size });
    }
    if (req.method === 'GET' && url.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('bfem-api'); }
    if (req.method === 'POST' && url.pathname === '/api/variant') return await handleVariant(req, res);
    if (req.method === 'POST' && url.pathname === '/api/pdf') return await handlePdf(req, res);
    return send(res, 404, { error: 'Introuvable.' });
  } catch (err) {
    console.error('erreur', err.message);
    if (!res.headersSent) {
      const known = { 400: 'Requête invalide.', 413: 'Requête trop grande.' };
      send(res, err.status || 500, { error: known[err.status] || 'Erreur du service.' });
      if (err.status === 413) res.once('finish', () => req.destroy());
    }
  }
});

server.listen(PORT, () => {
  console.log('bfem-api sur le port ' + PORT + ' · modèle ' + MODEL + ' · clé ' + (process.env.OPENAI_API_KEY ? 'présente' : 'absente'));
});
