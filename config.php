<?php
// KILLER — configuration : code animateur + accès à la base de données MySQL / MariaDB.
return array(

    // Code d'accès de l'espace animateur (3 caractères minimum). CHANGEZ-LE avant la mise en ligne.
    'adminCode' => '836707',

    // Base de données : dans cPanel > Bases de données MySQL, créez une base et un utilisateur,
    // puis recopiez ici leurs noms complets (préfixés par votre compte, ex. dstj2742_killer).
    // Ne laissez jamais le vrai mot de passe dans un dépôt public : sur le serveur uniquement.
    'db' => array(
        'host' => 'localhost',
        'port' => 3306,
        'name' => '',   // ex. 'dstj2742_killer'
        'user' => '',   // ex. 'dstj2742_killer'
        'pass' => '',   // mot de passe de l'utilisateur MySQL
        'prefix' => 'killer_',
    ),
);
