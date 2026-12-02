# Annales BFEM

Application web pour réviser avec les annales du BFEM (Sénégal), de 1998 à 2022. Elle contient 233 exercices de mathématiques, de physique-chimie et de SVT, classés par chapitre et par année. Elle est pensée pour le téléphone et fonctionne sans connexion une fois les énoncés téléchargés.

Le site est un site statique (aucune étape de build). Un petit service optionnel (dossier `server/`) crée des variantes d'exercices de physique-chimie avec OpenAI.

## Ce que l'application permet

- Choisir une matière avec la barre du bas, puis un chapitre, une année ou une recherche libre (« Thalès », « lentille », « immunité »).
- Ouvrir un énoncé en plein écran, le zoomer (pincer, toucher deux fois ou boutons + et −), passer à l'exercice précédent ou suivant (boutons ou balayage).
- Marquer un exercice comme fait, le garder en favori, suivre sa progression par matière et par chapitre.
- Partager le lien d'un exercice, par exemple sur WhatsApp.
- Choisir l'apparence dans le bouton « i » : clair par défaut, sombre ou automatique (suit le téléphone).
- Télécharger tous les énoncés (environ 18 Mo) depuis le bouton « i » pour réviser sans internet, puis installer l'application sur l'écran d'accueil.
- En physique-chimie : créer une variante de l'exercice (plus facile, similaire ou plus difficile), lire son corrigé et la télécharger en PDF.

La progression, les favoris et les variantes restent sur l'appareil (stockage local du navigateur). Les variantes sont conservées 7 jours.

## Variantes d'exercices (physique-chimie)

Le bouton « Variante » apparaît dans un exercice de physique-chimie quand l'adresse du service est configurée. Le site envoie seulement l'identifiant de l'exercice et le niveau. Le service lit l'énoncé (image et texte) dans les fichiers du dépôt, interroge OpenAI et renvoie l'énoncé et le corrigé. Le PDF est fabriqué par le même service (police DejaVu, qui contient les indices, exposants et lettres grecques).

La clé OpenAI reste sur le serveur, dans la variable d'environnement `OPENAI_API_KEY`. Elle ne doit jamais être écrite dans le dépôt ni dans le site.

| Variable | Rôle | Valeur par défaut |
|---|---|---|
| `OPENAI_API_KEY` | clé OpenAI (obligatoire) | aucune |
| `OPENAI_MODEL` | modèle utilisé | `gpt-5.5` |
| `OPENAI_REASONING` | effort de réflexion des modèles gpt-5 | `low` |
| `ALLOWED_ORIGINS` | adresses du site autorisées, séparées par des virgules | `https://bfem.onrender.com` et localhost |
| `RATE_PER_15MIN` | demandes par personne et par 15 minutes | 12 |
| `RATE_PER_DAY` | demandes par personne et par jour | 60 |
| `GLOBAL_PER_DAY` | demandes totales par jour, pour limiter la facture | 400 |

Pour tester en local (PowerShell) :

```
npm install
$env:OPENAI_API_KEY = "votre clé"; npm start
python -m http.server 8123
```

Puis ouvrir http://localhost:8123 : en local, l'application cherche le service sur le port 8787 (ou sur `?api=http://localhost:PORT`).

Pour la mise en ligne, créer sur Render un service web à partir de `render.yaml` (nom `bfem-api`), saisir `OPENAI_API_KEY` dans Environment, puis renseigner l'adresse du service dans `js/config.js` (champ `url` hors localhost).

## Mettre le site en ligne

Le site statique est publié sur Render (Static Site, branche `main`, dossier de publication `.`, déploiement automatique à chaque `git push`). GitHub Pages convient aussi : Settings, Pages, branche `main`, dossier `/ (root)`. Tous les chemins sont relatifs.

## Tester le site en local

```
python -m http.server 8123
```

Puis ouvrir http://localhost:8123. Le mode hors connexion exige `https` ou `localhost`.

## Organisation des fichiers

| Chemin | Rôle |
|---|---|
| `index.html` | page unique |
| `css/style.css` | styles, thèmes clair et sombre, couleur par matière |
| `js/app.js` | navigation, recherche, visionneuse, progression, variantes, téléchargement hors connexion |
| `js/config.js` | adresse du service de variantes |
| `data/data.js` | chapitres, exercices et textes de recherche |
| `img/` | les 240 énoncés (images WebP, une par page ou extrait) |
| `sw.js`, `manifest.webmanifest`, `icons/` | mode hors connexion et installation |
| `server/index.js`, `package.json`, `render.yaml` | service de variantes et de PDF |
| `tools/extract_from_html.py` | régénère `img/` et `data/data.js` depuis le fichier `BFEM_Annales_Interactives.html` d'origine |

## Mettre à jour les données

Pour ajouter des années ou corriger un classement, régénérer les données à partir d'un nouveau fichier HTML source :

```
python -X utf8 tools/extract_from_html.py chemin/vers/BFEM_Annales_Interactives.html .
```

Après une mise à jour de `sw.js`, de `index.html` ou des fichiers listés dans `SHELL_FILES`, changer `SHELL = 'bfem-shell-v2'` en `v3` pour que les téléphones rechargent la nouvelle version.

## Source

Le Funambule, Synthèse 2023, recueil des épreuves du BFEM. Le classement par chapitre suit les ressources du programme de 3e (référence 2025). Aucun sujet 2023 à 2025 ni aucun corrigé officiel n'est inclus. Les variantes et leurs corrigés sont écrits par une IA et doivent être vérifiés.
