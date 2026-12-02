/* Adresse du service qui crée les variantes d'exercices (physique-chimie).
   Vide : la fonction est masquée et le reste de l'application fonctionne normalement.
   En local (localhost), le service attendu est sur le port 8787. Pour un autre port : ?api=http://localhost:8791 */
(function () {
  var local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  var url = '';
  if (local) {
    var m = /[?&]api=([^&]*)/.exec(location.search);
    url = m ? decodeURIComponent(m[1]) : 'http://localhost:8787';
  }
  window.BFEM_CONFIG = { apiUrl: url };
})();
