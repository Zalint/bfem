'use strict';
/* Accès à Postgres.
   - En production : DATABASE_URL (Postgres de Render), via le module « pg ».
   - En local, sans DATABASE_URL : PGlite, un vrai Postgres en WebAssembly stocké dans .data/pglite.
   Les deux répondent à la même méthode query(texte, paramètres) -> { rows }. */

const path = require('path');

let impl = null;
let kind = 'aucune';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     username TEXT NOT NULL,
     username_key TEXT NOT NULL UNIQUE,
     pw_hash TEXT NOT NULL,
     role TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'teacher', 'admin')),
     status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
     must_change BOOLEAN NOT NULL DEFAULT false,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     last_login_at TIMESTAMPTZ
   )`,
  // Bases créées avant l'ajout des profils : on ajoute les colonnes sans toucher aux données.
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'student'`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending'`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change BOOLEAN NOT NULL DEFAULT false`,
  `CREATE TABLE IF NOT EXISTS classes (
     id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     code TEXT NOT NULL UNIQUE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS variant_limit INTEGER`,
  `CREATE TABLE IF NOT EXISTS variants (
     id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     exercise_id TEXT NOT NULL,
     level TEXT NOT NULL CHECK (level IN ('easier', 'similar', 'harder')),
     title TEXT NOT NULL,
     points TEXT NOT NULL DEFAULT '',
     statement TEXT NOT NULL,
     solution TEXT NOT NULL,
     model TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     deleted_at TIMESTAMPTZ
   )`,
  `ALTER TABLE variants ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS variants_user_idx ON variants(user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS variants_user_exercise_idx ON variants(user_id, exercise_id)`,
  `CREATE TABLE IF NOT EXISTS class_members (
     class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
     student_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (class_id, student_id)
   )`,
  `CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     expires_at TIMESTAMPTZ NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS progress (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     exercise_id TEXT NOT NULL,
     done BOOLEAN NOT NULL DEFAULT false,
     fav BOOLEAN NOT NULL DEFAULT false,
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (user_id, exercise_id)
   )`
];

/** Ouvre la base et crée les tables. Renvoie false si aucune base n'est disponible. */
async function init() {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = require('pg');
    const ssl = process.env.PGSSL === '1' || (process.env.PGSSL !== '0' && /\.render\.com/.test(url));
    const pool = new Pool({ connectionString: url, max: Number(process.env.PG_POOL_MAX) || 5, idleTimeoutMillis: 30000, ssl: ssl ? { rejectUnauthorized: false } : undefined });
    pool.on('error', (e) => console.error('postgres :', e.message));
    await pool.query('SELECT 1');
    impl = { query: (text, params) => pool.query(text, params) };
    kind = 'postgres';
  } else if (process.env.NODE_ENV !== 'production') {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = process.env.PGLITE_DIR || path.join(__dirname, '..', '.data', 'pglite');
    require('fs').mkdirSync(path.dirname(dir), { recursive: true });
    const lite = new PGlite(dir);
    await lite.waitReady;
    impl = { query: (text, params) => lite.query(text, params) };
    kind = 'pglite (local)';
  } else {
    return false;
  }
  for (const statement of SCHEMA) await impl.query(statement);
  return true;
}

module.exports = {
  init,
  ready: () => impl !== null,
  kind: () => kind,
  query: (text, params) => {
    if (!impl) throw Object.assign(new Error('base indisponible'), { status: 503 });
    return impl.query(text, params);
  }
};
