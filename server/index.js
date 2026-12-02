'use strict';
/* Annales BFEM : service web.
   - sert le site (pages, images, données) ;
   - gère les comptes et la synchronisation de la progression (Postgres) ;
   - crée les variantes d'exercices et leurs PDF (OpenAI, côté serveur uniquement).

   Variables d'environnement : voir le README. */

const path = require('path');
const express = require('express');
const compression = require('compression');
const db = require('./db');
const accounts = require('./accounts');
const admin = require('./admin');
const classes = require('./classes');
const variants = require('./variants');
const { ROOT, ALL_IDS, PC } = require('./data');

const PORT = Number(process.env.PORT) || 8787;
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);          // Render place un relais devant le service : req.ip et req.secure sont corrects
app.use(compression());
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
  next();
});

/* ---------- API ---------- */
const accountsOn = () => db.ready();
const needLogin = () => accountsOn() && process.env.VARIANTS_PUBLIC !== '1';
const variantsApi = variants.createRouter({ needLogin, sameOrigin: (req, res, next) => accounts.sameOrigin(req, res, next) });

app.use(accounts.loadUser);        // pose req.user pour l'API comme pour les exercices
app.get('/api/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, db: db.ready() ? db.kind() : 'aucune', private: accounts.isPrivate(), variants: variantsApi.info().enabled, model: variantsApi.model, exercices: ALL_IDS.size, physique: PC.byId.size });
});
app.use('/api/admin', admin.createRouter());
app.use('/api/classes', classes.createRouter());
app.use('/api', accounts.createRouter({ variantsInfo: variantsApi.info }));
app.use('/api', variantsApi.router);
app.use('/api', (req, res) => res.status(404).json({ error: 'Introuvable.' }));

/* ---------- Site statique : uniquement les dossiers et fichiers du site ---------- */
const page = (file, maxAge) => (req, res) => res.sendFile(path.join(ROOT, file), { headers: { 'Cache-Control': maxAge ? 'public, max-age=' + maxAge : 'no-cache' } });
app.get(['/', '/index.html'], page('index.html'));
app.get('/sw.js', page('sw.js'));
app.get('/manifest.webmanifest', page('manifest.webmanifest'));
app.use('/css', express.static(path.join(ROOT, 'css'), { dotfiles: 'ignore' }));
app.use('/js', express.static(path.join(ROOT, 'js'), { dotfiles: 'ignore' }));
app.use('/icons', express.static(path.join(ROOT, 'icons'), { dotfiles: 'ignore', maxAge: '7d' }));
// Les exercices (données et images) ne sont servis qu'aux comptes validés quand le site est privé.
app.use('/data', accounts.requireSite, express.static(path.join(ROOT, 'data'), { dotfiles: 'ignore', setHeaders: (res) => res.set('Cache-Control', 'private, no-cache') }));
app.use('/img', accounts.requireSite, express.static(path.join(ROOT, 'img'), { dotfiles: 'ignore', setHeaders: (res) => res.set('Cache-Control', 'private, max-age=604800') }));
app.use((req, res) => res.status(404).type('text').send('Page introuvable.'));

/* ---------- Erreurs ---------- */
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Requête invalide.' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Requête trop grande.' });
  console.error('erreur', req.method, req.path, err.message);
  res.status(err.status && err.status < 600 ? err.status : 500).json({ error: err.status === 503 ? 'Le service est momentanément indisponible.' : 'Erreur du service.' });
});

/* ---------- Démarrage ---------- */
async function connectDb() {
  try {
    if (await db.init()) {
      console.log('base de données : ' + db.kind());
      await accounts.ensureAdmin();
      accounts.startCleanup();
      return;
    }
    console.log('base de données : aucune (DATABASE_URL absent), comptes désactivés');
  } catch (err) {
    console.error('base de données indisponible :', err.message);
    if (process.env.DATABASE_URL) setTimeout(connectDb, 30000).unref();   // le site reste servi, on réessaie plus tard
  }
}

app.listen(PORT, () => {
  console.log('bfem sur le port ' + PORT + ' · variantes : ' + (process.env.OPENAI_API_KEY ? variantsApi.model : 'clé absente'));
  connectDb();
});
