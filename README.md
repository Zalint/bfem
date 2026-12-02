# Annales BFEM

Application web statique pour réviser avec les annales du BFEM (Sénégal), de 1998 à 2022. Elle contient 233 exercices de mathématiques, de physique-chimie et de SVT, classés par chapitre et par année. Elle est pensée pour le téléphone et fonctionne sans connexion une fois les énoncés téléchargés.

## Ce que l'application permet

- Choisir une matière avec la barre du bas, puis un chapitre, une année ou une recherche libre (« Thalès », « lentille », « immunité »).
- Ouvrir un énoncé en plein écran, le zoomer (pincer, toucher deux fois ou boutons + et −), passer à l'exercice précédent ou suivant (boutons ou balayage).
- Marquer un exercice comme fait, le garder en favori, suivre sa progression par matière et par chapitre.
- Partager le lien d'un exercice, par exemple sur WhatsApp.
- Choisir l'apparence dans le bouton « i » : clair par défaut, sombre ou automatique (suit le téléphone).
- Télécharger tous les énoncés (environ 18 Mo) depuis le bouton « i » pour réviser sans internet, puis installer l'application sur l'écran d'accueil.

La progression et les favoris restent sur l'appareil (stockage local du navigateur). Aucune donnée n'est envoyée.

## Mettre en ligne avec GitHub Pages

Dans le dépôt, ouvrir Settings, puis Pages, choisir la branche `main` et le dossier `/ (root)`. Le site est alors disponible à l'adresse `https://zalint.github.io/bfem/`. Tous les chemins sont relatifs, il n'y a aucune étape de build.

## Tester en local

```
python -m http.server 8123
```

Puis ouvrir http://localhost:8123. Le mode hors connexion exige `https` ou `localhost`.

## Organisation des fichiers

| Chemin | Rôle |
|---|---|
| `index.html` | page unique |
| `css/style.css` | styles, thème clair et sombre, couleur par matière |
| `js/app.js` | navigation, recherche, visionneuse, progression, téléchargement hors connexion |
| `data/data.js` | chapitres, exercices et textes de recherche |
| `img/` | les 240 énoncés (images WebP, une par page ou extrait) |
| `sw.js`, `manifest.webmanifest`, `icons/` | mode hors connexion et installation |
| `tools/extract_from_html.py` | régénère `img/` et `data/data.js` depuis le fichier `BFEM_Annales_Interactives.html` d'origine |

## Mettre à jour les données

Pour ajouter des années ou corriger un classement, régénérer les données à partir d'un nouveau fichier HTML source :

```
python -X utf8 tools/extract_from_html.py chemin/vers/BFEM_Annales_Interactives.html .
```

Après une mise à jour de `sw.js`, de `index.html` ou des fichiers listés dans `SHELL_FILES`, changer `SHELL = 'bfem-shell-v1'` en `v2` pour que les téléphones rechargent la nouvelle version.

## Source

Le Funambule, Synthèse 2023, recueil des épreuves du BFEM. Le classement par chapitre suit les ressources du programme de 3e (référence 2025). Aucun sujet 2023 à 2025 ni aucun corrigé n'est inclus.
