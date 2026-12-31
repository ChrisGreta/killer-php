<?php
// KILLER — accès à la base de données MySQL / MariaDB (PDO).
// Une seule table d'état : <prefix>etat (par défaut killer_etat), créée automatiquement au premier appel.
// L'état complet de la partie y est stocké en JSON (colonne etat, une ligne id = 1).

class KillerDbError extends Exception
{
    public $errCode;

    public function __construct($errCode, $message)
    {
        parent::__construct($message);
        $this->errCode = $errCode;
    }
}

// Détail technique de la dernière erreur (journalisé, visible seulement dans install.php).
function killer_db_detail($set = null)
{
    static $detail = '';
    if ($set !== null) $detail = (string)$set;
    return $detail;
}

// Contenu brut de config.php (tableau). Ne lève jamais d'erreur.
function killer_config()
{
    static $cfg = null;
    if ($cfg !== null) return $cfg;
    $file = dirname(__DIR__) . '/config.php';
    $raw = is_file($file) ? @include $file : null;
    $cfg = is_array($raw) ? $raw : array();
    return $cfg;
}

// Paramètres de connexion, avec valeurs par défaut sûres.
function killer_db_config()
{
    $cfg = killer_config();
    $db = (isset($cfg['db']) && is_array($cfg['db'])) ? $cfg['db'] : array();
    $prefix = (isset($db['prefix']) && is_string($db['prefix']) && preg_match('/^[A-Za-z0-9_]{1,20}$/', $db['prefix'])) ? $db['prefix'] : 'killer_';
    return array(
        'host' => (isset($db['host']) && is_string($db['host']) && $db['host'] !== '') ? $db['host'] : 'localhost',
        'port' => (isset($db['port']) && (int)$db['port'] > 0) ? (int)$db['port'] : 3306,
        'name' => (isset($db['name']) && is_string($db['name'])) ? trim($db['name']) : '',
        'user' => (isset($db['user']) && is_string($db['user'])) ? trim($db['user']) : '',
        'pass' => (isset($db['pass']) && is_string($db['pass'])) ? $db['pass'] : '',
        'prefix' => $prefix,
    );
}

// Nom de la table d'état. Seul le préfixe vient de la configuration (caractères alphanumériques et _ uniquement).
function killer_table_etat()
{
    $c = killer_db_config();
    return $c['prefix'] . 'etat';
}

// Connexion PDO partagée (une par requête). Lève KillerDbError avec un message montrable à l'utilisateur.
function killer_pdo()
{
    static $pdo = null;
    if ($pdo instanceof PDO) return $pdo;
    $c = killer_db_config();
    if ($c['name'] === '' || $c['user'] === '') {
        throw new KillerDbError('DB_CONFIG', "Base de données non configurée : renseignez la rubrique db de config.php (nom de la base et utilisateur MySQL).");
    }
    if (!extension_loaded('pdo_mysql')) {
        throw new KillerDbError('DB_EXT', "L'extension PHP pdo_mysql est nécessaire (activez-la dans cPanel si besoin).");
    }
    $dsn = 'mysql:host=' . $c['host'] . ';port=' . $c['port'] . ';dbname=' . $c['name'] . ';charset=utf8mb4';
    try {
        $pdo = new PDO($dsn, $c['user'], $c['pass'], array(
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ));
    } catch (PDOException $e) {
        killer_db_detail($e->getMessage());
        error_log('KILLER DB connect: ' . $e->getMessage());
        throw new KillerDbError('DB_CONNECT', "Connexion MySQL impossible. Vérifiez la rubrique db de config.php (nom de la base, utilisateur, mot de passe).");
    }
    return $pdo;
}

// Instruction de création de la table d'état (idempotente).
function killer_db_create_sql()
{
    $t = killer_table_etat();
    return "CREATE TABLE IF NOT EXISTS `{$t}` (\n"
        . "  `id` TINYINT UNSIGNED NOT NULL,\n"
        . "  `etat` LONGTEXT NOT NULL,\n"
        . "  `maj_at` DATETIME NOT NULL,\n"
        . "  PRIMARY KEY (`id`)\n"
        . ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";
}

// Crée la table si elle n'existe pas. Peut être appelée à chaque requête sans danger.
function killer_db_install()
{
    $pdo = killer_pdo();
    $pdo->exec(killer_db_create_sql());
    return true;
}

// Vrai si la table d'état existe dans la base courante.
function killer_db_installed()
{
    $pdo = killer_pdo();
    $st = $pdo->prepare("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?");
    $st->execute(array(killer_table_etat()));
    return ((int)$st->fetchColumn()) > 0;
}
