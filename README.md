# Annales BFEM

Application web pour réviser avec les annales du BFEM (Sénégal), de 1998 à 2022 : 233 exercices de mathématiques, de physique-chimie et de SVT, classés par chapitre et par année. Elle est pensée pour le téléphone et fonctionne sans connexion une fois les énoncés téléchargés.

Le projet a deux modes.

- **Service web (recommandé)** : un serveur Node sert le site, gère les comptes dans Postgres et crée les variantes d'exercices avec OpenAI. Le site entier est réservé aux comptes validés par l'administrateur.
- **Site statique** : sans serveur (GitHub Pages, site statique Render), l'application fonctionne comme avant, sans comptes. La progression reste sur l'appareil.

## Profils et accès

| Profil | Ce qu'il peut faire |
|---|---|
| Élève | voir les exercices, enregistrer sa progression dans son compte, rejoindre une classe avec un code |
| Professeur | tout ce que fait un élève, plus : créer des classes, suivre les exercices faits par ses élèves, créer des variantes d'exercices de physique-chimie (10 par jour par défaut), les retrouver dans son historique et les télécharger en PDF |
| Administrateur | valider ou refuser les nouveaux comptes, changer un profil, créer un mot de passe temporaire, supprimer un compte, régler la limite de variantes par jour de chaque professeur. Il crée des variantes sans limite |

Tout le monde peut créer un compte depuis le site en choisissant « Élève » ou « Professeur » et un mot de passe. Le compte reste « en attente » : il ne voit aucun exercice tant que l'administrateur ne l'a pas validé. Le profil administrateur ne se demande pas depuis le site.

Il n'y a pas d'adresse e-mail. Un mot de passe oublié se remplace par l'administrateur (« Nouveau mot de passe » : un mot de passe temporaire est affiché une fois, la personne en choisit un autre à sa prochaine connexion).

Un élève qui rejoint une classe permet à son professeur de voir les exercices qu'il a faits (jamais ses favoris). Il peut quitter la classe à tout moment.

## Ce que l'application permet

- Choisir une matière avec la barre du bas, puis un chapitre, une année ou une recherche libre (« Thalès », « lentille », « immunité »).
- Ouvrir un énoncé en plein écran, le zoomer (pincer, toucher deux fois ou boutons + et −), passer à l'exercice précédent ou suivant (boutons ou balayage).
- Marquer un exercice comme fait, le garder en favori, suivre sa progression par matière et par chapitre. Avec un compte, tout est retrouvé sur tous les appareils.
- Partager le lien d'un exercice, par exemple sur WhatsApp.
- Choisir l'apparence : clair par défaut, sombre ou automatique.
- Télécharger tous les énoncés (environ 18 Mo) pour réviser sans internet, puis installer l'application sur l'écran d'accueil.
- Professeurs : créer une variante d'un exercice de physique-chimie (plus facile, similaire ou plus difficile) avec son corrigé. Chaque variante est enregistrée automatiquement dans le compte : l'historique (« Mon compte », « Mes variantes ») garde tout, sur tous les appareils, avec le téléchargement en PDF.

## Variables d'environnement

| Variable | Rôle | Valeur par défaut |
|---|---|---|
| `DATABASE_URL` | adresse de la base Postgres (obligatoire en production) | aucune |
| `ADMIN_USERNAME` | identifiant de l'administrateur créé au démarrage | `admin` |
| `ADMIN_PASSWORD` | mot de passe de l'administrateur (8 caractères au moins). Le compte n'est créé que s'il n'existe pas : changer cette variable ensuite ne modifie pas le mot de passe | aucune |
| `OPENAI_API_KEY` | clé OpenAI pour les variantes | aucune (variantes désactivées) |
| `OPENAI_MODEL` | modèle utilisé | `gpt-5.5` |
| `OPENAI_REASONING` | effort de réflexion des modèles gpt-5 | `low` |
| `SITE_PRIVATE` | `0` pour laisser les exercices visibles sans compte | site privé |
| `VARIANTS_PER_DAY` | variantes par jour et par professeur (l'administrateur peut régler une autre valeur pour chaque compte) | 10 |
| `GLOBAL_PER_DAY` | variantes par jour pour tout le service, pour borner la facture | 400 |
| `RATE_PER_15MIN`, `RATE_PER_DAY` | limites par adresse IP (larges, car une école partage souvent une connexion) | 30, 300 |
| `ALLOWED_ORIGINS` | autres origines autorisées pour les requêtes d'écriture, séparées par des virgules | aucune |

Les clés et mots de passe ne s'écrivent jamais dans le dépôt : seulement dans les variables d'environnement du serveur.

## Tester en local

```
npm install
npm start
```

Ouvrir http://localhost:8787. Sans `DATABASE_URL`, le serveur utilise PGlite (un vrai Postgres en WebAssembly, stocké dans `.data/`), donc rien d'autre à installer. Pour créer un administrateur de test et activer les variantes (PowerShell) :

```
$env:ADMIN_PASSWORD = "mot de passe de test"; $env:OPENAI_API_KEY = "votre clé"; npm start
```

## Limite de variantes et historique

Chaque professeur peut créer 10 variantes par jour (jour calculé en UTC, soit l'heure du Sénégal). Au-delà, l'application affiche « Contactez l'administrateur si vous avez besoin de plus ». L'administrateur règle la limite compte par compte dans Administration (de 5 à 100 par jour, ou « Variantes désactivées ») et voit pour chaque professeur le nombre de variantes du jour et de l'historique.

Les variantes sont enregistrées dans Postgres (table `variants`) dès leur création. Supprimer une variante la retire de l'historique et efface son texte, mais elle compte toujours dans la limite du jour : la suppression ne permet pas de la contourner.

## Mise en ligne sur Render

1. Créer la base Postgres (`bfem-db`) et le service web (`bfem-app`), par exemple avec « New, Blueprint » à partir de `render.yaml`. Choisir une base payante : l'offre gratuite expire au bout de 30 jours et effacerait les comptes.
2. Dans Environment du service, saisir `ADMIN_PASSWORD` et `OPENAI_API_KEY`.
3. Se connecter avec l'identifiant `admin`, puis valider les premiers comptes dans Mon compte, Administration.

Chaque `git push` sur `main` redéploie le service.

## Organisation des fichiers

| Chemin | Rôle |
|---|---|
| `index.html`, `css/style.css` | page unique et styles (thèmes clair et sombre) |
| `js/app.js` | navigation, recherche, visionneuse, progression, variantes, mode hors connexion |
| `js/account.js` | connexion, création de compte, attente de validation, administration, classes, synchronisation |
| `data/data.js` | chapitres, exercices et textes de recherche (servi seulement aux comptes validés) |
| `img/` | les 240 énoncés (images WebP) |
| `sw.js`, `manifest.webmanifest`, `icons/` | mode hors connexion et installation |
| `server/` | service web : `index.js` (démarrage), `accounts.js`, `admin.js`, `classes.js`, `variants.js`, `db.js`, `limits.js`, `data.js` |
| `render.yaml`, `package.json` | déploiement Render |
| `tools/extract_from_html.py` | régénère `img/` et `data/data.js` depuis le fichier `BFEM_Annales_Interactives.html` d'origine |

## Sécurité en bref

- Mots de passe hachés avec scrypt, sel aléatoire. Sessions par cookie `HttpOnly`, `SameSite=Lax` et `Secure` en HTTPS ; seule l'empreinte du jeton est en base.
- Limites d'essais de connexion par adresse et par identifiant, limites de création de comptes et de variantes.
- Les requêtes d'écriture venant d'un autre site sont refusées.
- Les exercices (données et images) ne sont servis qu'aux comptes validés. À la déconnexion, la progression et les énoncés enregistrés pour le hors connexion sont retirés de l'appareil.
- Les variantes et leurs corrigés sont écrits par une IA et doivent être vérifiés.

## Mettre à jour les données

Pour ajouter des années ou corriger un classement, régénérer les données à partir d'un nouveau fichier HTML source :

```
python -X utf8 tools/extract_from_html.py chemin/vers/BFEM_Annales_Interactives.html .
```

Après une mise à jour de `sw.js`, de `index.html` ou des fichiers listés dans `SHELL_FILES`, changer `SHELL = 'bfem-shell-v4'` en `v5` pour que les téléphones rechargent la nouvelle version.

## Source

Le Funambule, Synthèse 2023, recueil des épreuves du BFEM. Le classement par chapitre suit les ressources du programme de 3e (référence 2025). Aucun sujet 2023 à 2025 ni aucun corrigé officiel n'est inclus.
