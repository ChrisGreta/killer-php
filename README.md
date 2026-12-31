# 🔪 KILLER — version PHP (hébergement o2switch)

Même jeu, mêmes écrans que la version Node.js, mais en **PHP 8** avec le même stockage : un simple fichier JSON (`data/store.json`). Aucune base MySQL, aucune dépendance, aucun terminal nécessaire : tout se fait depuis cPanel ou le Gestionnaire de fichiers.

## 1. Installation sur o2switch (5 minutes)

1. Décompressez l'archive sur votre ordinateur.
2. Dans cPanel → **Gestionnaire de fichiers**, ouvrez `public_html` et créez un dossier, par exemple `killer`.
3. Envoyez-y **tout le contenu** du dossier `killer-php` (y compris `lib/`, `data/`, `config.php`, `.htaccess`). Vous pouvez aussi envoyer un zip puis utiliser « Extraire ».
4. Ouvrez `https://votre-domaine.tld/killer/` sur votre téléphone. C'est tout.

> Variante propre : créez un sous-domaine (ex. `killer.votre-domaine.tld`) dont la racine pointe sur `public_html/killer`.
> PHP 7.4 ou plus suffit (PHP 8.1+ recommandé, réglable dans cPanel → « Sélectionner la version de PHP »).

## 2. Espace animateur

- Adresse : `https://votre-domaine.tld/killer/admin.html`
- **Code d'accès : `836707`** (enregistré dans `config.php`). Modifiez la ligne `'adminCode' => '836707'` pour choisir le vôtre.

L'espace animateur permet de lancer la partie, prolonger le compte à rebours, retirer un joueur, déclarer une élimination à la place d'un joueur, annuler la dernière élimination, terminer la partie, éditer la liste des missions et réinitialiser.

Pendant les inscriptions, la carte « Début programmé » fixe l'heure de lancement (par exemple 20:00 ; une heure déjà passée est reportée au lendemain) : le compte à rebours court jusque-là et la partie démarre seule à l'heure dite. Un **QR code d'accès** (généré localement dans le navigateur, fichier `qrcode.js`, sans service externe) et le lien de l'écran joueurs sont affichés pour que les participants s'inscrivent en le scannant.

## 3. Ce que fait l'application

- Inscription par simple prénom pendant un compte à rebours (10 min par défaut, réglable à la réinitialisation) ; à zéro la partie démarre seule dès 3 joueurs inscrits.
- Chaque joueur voit alors **sa cible** et **sa mission** (ex. « demande à ta cible de sauter à cloche-pied cinq fois de suite »).
- **Mode action + mot** (option à la création de la partie) : chaque joueur reçoit aussi un **mot à faire dire** à sa cible. Le faire dire rapporte **+1 point bonus**, mais **seule l'action de la mission permet d'éliminer** : le mot ne tue jamais. Le mot s'hérite avec la cible.
- Mission réussie → il revient sur la page (au besoin en ressaisissant son prénom) et **déclare la personne qu'il a éliminée** ; le serveur vérifie que c'est bien sa cible actuelle.
- Il **hérite automatiquement de la mission et de la cible** de la victime.
- S'il élimine **son propre assassin** (la mission héritée le concernait lui) : **+2 points bonus** et il remporte la partie.
- **Classement final** : points (1 par élimination, +2 bonus assassin, +1 bonus mot), personnes tuées (★ pour le bonus assassin, ✦ pour le mot dit), et qui a éliminé qui.
- **Accueil joueurs** : la liste des inscrits, ceux encore en vie et les éliminés (avec leur tueur) est visible pendant toute la partie ; le classement complet n'apparaît qu'à la fin.

## 4. Les données

- Fichier unique : `data/store.json`, créé automatiquement au premier appel.
- Le dossier `data/` est protégé par un `.htaccess` (`Require all denied`) : le JSON n'est pas lisible depuis le web. Gardez bien ce fichier lors de l'upload.
- Le dossier `data/` doit être inscriptible (droits 755 en général, 777 si besoin via le Gestionnaire de fichiers → Permissions).
- Sauvegarde : télécharger `data/store.json`. Repartir de zéro : « Nouvelle partie… » dans l'espace animateur.
- Écriture concurrente : `flock()` exclusif sur le fichier à chaque requête (inscriptions simultanées sans perte).

## 5. Contenu de l'archive

```
killer-php/
├── index.html · app.js · style.css     écran joueur (identique à la version Node)
├── admin.html · admin.js · qrcode.js   espace animateur + générateur de QR code (local)
├── api.php                             API JSON (toutes les actions)
├── lib/game.php                        règles du jeu
├── config.php                          code animateur
├── data/.htaccess · data/index.html    dossier de données protégé (store.json créé à l'exécution)
└── README.md
```

## 6. Bon à savoir

- L'identification se fait par le **prénom seul** : jeu de confiance entre participants, pas système sécurisé. L'animateur peut annuler une élimination déclarée à tort.
- Un joueur éliminé peut se reconnecter : il voit qui l'a éliminé, puis le classement final.
- Si PHP affiche une erreur à l'ouverture, notez le message et la ligne : elle indique précisément quoi corriger.
- La version Node.js (dossier `killer/`) reste disponible pour un poste portable ou un hébergement Node ; cette version PHP reprend exactement les mêmes règles et la même interface.
