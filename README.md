# 🔪 KILLER — version PHP 8 + base de données (hébergement o2switch)

Version actuelle : **1.13** (affichée dans le pied de page joueur et animateur).

Même jeu, mêmes écrans que la version Node.js, mais en **PHP 8** avec stockage en **base MySQL / MariaDB** (PDO). Aucune dépendance, aucun terminal nécessaire : tout se fait depuis cPanel, phpMyAdmin ou le Gestionnaire de fichiers.

## 1. Préparer la base de données (cPanel, 3 minutes)

1. cPanel → **Bases de données MySQL** : créez une base, par exemple `killer` → son nom complet sera `dstj2742_killer`.
2. Dans la même page, créez un **utilisateur** MySQL avec un mot de passe solide, puis **ajoutez-le à la base** avec tous les privilèges.
3. Dans `config.php`, renseignez la rubrique `db` (`name`, `user`, `pass`) et **changez le code animateur**.

```php
'adminCode' => '836707',          // à remplacer
'db' => array(
    'host' => 'localhost',
    'port' => 3306,
    'name' => 'dstj2742_killer',   // nom complet de la base
    'user' => 'dstj2742_killer',   // utilisateur MySQL
    'pass' => '…',                 // mot de passe (jamais dans le dépôt public)
    'prefix' => 'killer_',
),
```

## 2. Installation sur o2switch (5 minutes)

1. Décompressez l'archive sur votre ordinateur.
2. Dans cPanel → **Gestionnaire de fichiers**, ouvrez `public_html` et créez un dossier, par exemple `killer`.
3. Envoyez-y **tout le contenu** du dossier `killer-php` (y compris `lib/`, `config.php`, `install.php`, `schema.sql`). Vous pouvez aussi envoyer un zip puis utiliser « Extraire ».
4. Ouvrez `https://votre-domaine.tld/killer/install.php` : la page vérifie PHP, PDO, l'extension `pdo_mysql`, la rubrique `db` et la connexion MySQL. Saisissez le **code animateur** : la table `killer_etat` est créée.
5. **Supprimez `install.php`** de l'hébergement.
6. Ouvrez `https://votre-domaine.tld/killer/` sur votre téléphone. C'est tout.

> La table est aussi créée automatiquement (`CREATE TABLE IF NOT EXISTS`) au premier appel de `api.php` : `install.php` sert surtout à voir précisément ce qui bloque en cas de souci. Import manuel possible : `schema.sql` dans phpMyAdmin.
> Variante propre : un sous-domaine (ex. `killer.votre-domaine.tld`) dont la racine pointe sur `public_html/killer`.

## 3. Espace animateur

- Adresse : `https://votre-domaine.tld/killer/admin.html`
- **Code d'accès : `836707`** (dans `config.php`). Modifiez `'adminCode'` pour choisir le vôtre.

L'espace animateur permet de lancer la partie, prolonger le compte à rebours, retirer un joueur, déclarer une élimination à la place d'un joueur, annuler la dernière élimination, terminer la partie, éditer la liste des missions et réinitialiser.

Pendant la partie, chaque joueur vivant a un bouton **Modifier** sur sa mission dans le tableau des joueurs. La nouvelle mission (200 caractères maximum) et, en mode action + mot, le nouveau mot à faire dire (80 caractères maximum) s'appliquent immédiatement à ce seul joueur : sa cible, ses points et les autres joueurs ne changent jamais. La modification est inscrite dans l'historique.

Pendant les inscriptions, la carte « Début programmé » fixe l'heure de lancement (par exemple 20:00 ; une heure déjà passée est reportée au lendemain) : le compte à rebours court jusque-là et la partie démarre seule à l'heure dite. Un **QR code d'accès** (généré localement dans le navigateur, fichier `qrcode.js`, sans service externe) et le lien de l'écran joueurs sont affichés pour que les participants s'inscrivent en le scannant. Côté joueur, un bouton **Partager** (icône QR) en haut de l'écran ouvre le même QR code avec un message prêt à envoyer à un autre joueur (partage natif, WhatsApp ou copier-coller).

Chaque joueur reçoit à l'inscription une **arme ou un danger** tiré au hasard parmi 54 emojis distincts : les six armes du Cluedo (🔫 pistolet, 🔪 poignard, 🕯️ chandelier, 🪢 corde, 🔧 clé, 🔩 tuyau de plomb), des armes blanches et outils (🪓 hache, ⚔️ épée, 🔨 marteau, 🪚 scie, 🪛 tournevis, ⛏️ pioche, 🏏 batte…), des explosifs (🧨 dynamite, 💣 bombe), des poisons (🧪 éprouvette, 💉 seringue, 💊 pilule), des véhicules, des phénomènes naturels et des objets dangereux ou du quotidien (🚗 voiture, 🚂 train, ⚡ éclair, 🌋 volcan, 🍳 poêle, 🪑 chaise…). Les animaux et les maladies ont été retirés. Un emoji encore libre est privilégié ; au-delà de 54 joueurs, ils se répètent. Avec son prénom, il sert de repère dans toutes les listes et dans le tableau de l'animateur. Les éliminés s'affichent avec ☠️.

Sur l'écran du joueur, la **cible**, la **mission** et le **mot bonus** sont présentés en **cartes à retourner** : face cachée par défaut, un toucher retourne la carte pour lire l'information, un second la masque à nouveau. Les cartes se remettent automatiquement face cachée quand la cible ou la mission change (héritage ou nouvelle partie).

## 4. Ce que fait l'application

- Inscription par simple prénom pendant un compte à rebours (10 min par défaut, réglable à la réinitialisation) ; à zéro la partie démarre seule dès 3 joueurs inscrits.
- Chaque joueur voit alors **sa cible** et **sa mission** (ex. « demande à ta cible de sauter à cloche-pied cinq fois de suite »).
- **Mode action + mot** (option à la création de la partie) : chaque joueur reçoit aussi un **mot à faire dire** à sa cible. Le faire dire rapporte **+1 point bonus** (case « Ma cible a dit le mot « … » » à cocher dans la kill-card si la cible l'a bien dit), mais **seule l'action de la mission permet d'éliminer** : le mot ne tue jamais. **Règle façon Taboo : il est interdit de prononcer le mot soi-même pour le faire répéter ; il faut amener la cible à le dire naturellement dans la conversation.** Le mot s'hérite avec la cible.
- Mission réussie → il revient sur la page depuis **le même téléphone** (sa session y est enregistrée dans un cookie HttpOnly) et **déclare l'élimination de sa cible actuelle** (le formulaire ne propose aucun autre joueur : on ne peut éliminer que sa cible ; la **kill-card** permet de révéler discrètement la mission depuis son smartphone, de cocher « Ma cible a dit le mot » pour le bonus, et de cocher « Ma cible a réalisé l'action … : elle meurt, et je récupère sa mission » avant de confirmer) ; le serveur vérifie que c'est bien sa cible actuelle, et que c'est bien lui grâce au cookie de session.
- Il **hérite automatiquement de la mission et de la cible** de la victime. **Éliminer ne fait pas gagner la partie** : le tueur récupère la mission de sa victime et le jeu continue ; c'est le **maître du jeu qui clôture la partie** (bouton « Terminer la partie »), le dernier survivant étant alors déclaré vainqueur.
- **Classement** : points (1 par élimination, +1 bonus mot), personnes tuées (✦ pour le mot dit), et qui a éliminé qui. Les joueurs **éliminés voient le classement en cours** (provisoire) pendant que la partie continue ; le **classement final** n'est affiché à tous qu'à la fin. Tant qu'un joueur vivant a une accusation en attente de validation, le classement en cours masque l'auteur de son élimination.
- **Accueil joueurs** : la liste des inscrits, ceux encore en vie et les éliminés (avec leur tueur) est visible pendant toute la partie ; le classement complet n'apparaît qu'à la fin.

## 5. La base de données

- Une seule table : `killer_etat` (préfixe réglable via `db.prefix`, `killer_` par défaut).
  - `id` TINYINT UNSIGNED, clé primaire, toujours `1` (une seule partie à la fois) ;
  - `etat` LONGTEXT : l'état complet de la partie en JSON (joueurs, cibles, missions, mots, historique, réglages) ;
  - `maj_at` DATETIME : dernière écriture.
- Moteur InnoDB, `utf8mb4`. Création automatique au premier appel ou via `install.php` / `schema.sql`.
- **Écriture concurrente** : chaque requête ouvre une transaction, verrouille la ligne (`SELECT … FOR UPDATE`), exécute l'action puis réécrit l'état ; en cas d'erreur, tout est annulé (rollback). Les inscriptions simultanées ne se perdent pas.
- **Sauvegarde** : phpMyAdmin → table `killer_etat` → Exporter. **Repartir de zéro** : « Nouvelle partie… » dans l'espace animateur.
- Le mot de passe MySQL n'est **pas** dans le dépôt : `config.php` est livré avec `pass` vide, à remplir uniquement sur le serveur.

## 6. Contenu de l'archive

```
killer-php/
├── index.html · app.js · style.css     écran joueur (identique à la version Node)
├── admin.html · admin.js · qrcode.js   espace animateur + générateur de QR code (local)
├── api.php                             API JSON (toutes les actions), transaction MySQL
├── install.php                         installation / diagnostic de la base (à supprimer ensuite)
├── schema.sql                          création de la table killer_etat (phpMyAdmin)
├── lib/game.php                        règles du jeu
├── lib/db.php                          connexion PDO + schéma
├── config.php                          code animateur + accès MySQL
└── README.md
```

## 7. Bon à savoir

- **Session joueur** : à l'inscription, `api.php` pose sur le téléphone un cookie `killer_sid` (HttpOnly, SameSite=Lax, Secure en HTTPS, 12 h) contenant un jeton aléatoire opaque stocké avec le joueur ; toutes les actions du joueur (voir sa cible, déclarer une élimination) exigent ce cookie. Le prénom seul ne suffit plus à entrer dans une partie lancée.
- **Mode sans cookie** (choisi par l'animateur au moment de « Nouvelle partie… ») : la partie se joue sans cookie. Le joueur est identifié par un identifiant gardé dans le navigateur ; il peut retrouver sa partie, y compris depuis un autre téléphone, en saisissant le prénom de l'inscription (« Retrouve ta partie »). Ce mode est volontairement plus permissif (moins anti-triche) : le prénom seul donne accès à la vue du joueur. Le mode cookie reste la valeur par défaut.
- **Contrôle de l'appareil** : à l'inscription, le serveur mémorise le téléphone et le navigateur (déduits de l'en-tête User-Agent, ex. « iPhone (iOS 17.2) · Chrome » ou « Android Pixel 7 (Android 13) · Chrome »). À chaque reprise ou action, si le client ne correspond pas (autre modèle ou autre navigateur), l'accès est refusé avec le message « Appareil différent de celui de l'inscription » et une **alerte apparaît dans l'espace animateur** (nom, action tentée, appareil attendu, appareil vu). L'animateur voit aussi l'appareil de chaque joueur dans son tableau.
- Le pied de page de l'écran joueur rappelle qu'il faut **garder le même téléphone et le même navigateur** du début à la fin. Si le cookie est perdu (téléphone changé, données effacées), la page affiche « Session introuvable » et invite à demander à l'animateur. Le jeu reste un jeu de confiance : l'animateur peut annuler une élimination déclarée à tort.
- Un joueur éliminé reste reconnu sur son téléphone : il voit qui l'a éliminé, puis le classement final.
- Si la base répond « Connexion MySQL impossible », vérifiez `db.name`, `db.user`, `db.pass` et que l'utilisateur est bien ajouté à la base avec tous les privilèges ; `install.php` affiche le message MySQL exact.
- La version Node.js (dossier `killer/`) reste disponible pour un poste portable ou un hébergement Node ; cette version PHP reprend exactement les mêmes règles et la même interface.

- **Accusation « J'ai identifié mon assassin »** : pendant la partie, **seul un joueur encore en vie** voit, dans un accordéon replié placé juste avant « Comment jouer ? », le bloc correspondant avec la liste des autres joueurs, un rappel qu'une explication est à joindre et le risque encouru. Un joueur éliminé ne peut plus accuser. **L'accusation est toujours à valider par le maître du jeu** : elle reste « en attente » et rien n'est appliqué avant sa décision ; il peut refuser la justification si elle est trop vague, et le joueur reformule. Bonne accusation : +2 points et l'assassin est éliminé. Mauvaise accusation : l'arme se retourne contre le joueur, il est éliminé et perd la partie (0 point). L'assassin réel d'un joueur vivant est le joueur vivant qui le cible actuellement (affiché uniquement au maître du jeu).
- **Notifications navigateur** : service worker `sw.js` et bouton « Activer les notifications » dans l'en-tête de l'écran joueur à côté de « Partager » (et dans le pied de page), comme dans l'espace animateur. Le joueur reçoit « Vous avez été assassiné(e) », le refus de sa justification et le résultat de son accusation ; l'animateur reçoit une notification pour chaque accusation à valider, chaque élimination et chaque alerte appareil. Les notifications navigateur nécessitent HTTPS (ou localhost) et l'autorisation accordée une fois par appareil.
