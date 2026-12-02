'use strict';
/* Limites d'usage en mémoire : plusieurs fenêtres de temps par clé (adresse IP, utilisateur, identifiant).
   Remises à zéro au redémarrage du service : suffisant pour freiner les abus sur une petite instance. */

function createLimiter(rules) {
  const longest = Math.max(...rules.map((r) => r.windowMs));
  const map = new Map();

  function recent(key, now) {
    const list = (map.get(key) || []).filter((t) => now - t < longest);
    if (list.length) map.set(key, list); else map.delete(key);
    return list;
  }

  const limiter = {
    /** Dit si la clé est bloquée, sans rien enregistrer. */
    peek(key) {
      const now = Date.now();
      const list = recent(key, now);
      for (const rule of rules) {
        const inWindow = list.filter((t) => now - t < rule.windowMs);
        if (inWindow.length >= rule.max) {
          return { ok: false, waitMin: Math.max(1, Math.ceil((rule.windowMs - (now - inWindow[0])) / 60000)) };
        }
      }
      return { ok: true };
    },
    /** Enregistre un passage. */
    hit(key) {
      const list = recent(key, Date.now());
      list.push(Date.now());
      map.set(key, list);
    },
    /** peek puis hit si la clé n'est pas bloquée. */
    take(key) {
      const state = limiter.peek(key);
      if (state.ok) limiter.hit(key);
      return state;
    },
    reset(key) { map.delete(key); }
  };

  setInterval(() => { for (const key of [...map.keys()]) recent(key, Date.now()); }, 3600000).unref();
  return limiter;
}

const waitText = (waitMin) => 'Réessayez dans ' + waitMin + ' minute' + (waitMin > 1 ? 's' : '') + '.';

module.exports = { createLimiter, waitText };
