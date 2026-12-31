<?php
// KILLER — logique du jeu (portage PHP de lib/game.js). Base : tableau PHP sérialisé en JSON.
// Compatible PHP 8.0+ (fonctionne aussi en 7.4).

if (!defined('KILLER_VERSION')) define('KILLER_VERSION', '1.15');
if (!defined('KILLER_MIN_PLAYERS')) define('KILLER_MIN_PLAYERS', 3);
if (!defined('KILLER_MAX_UNDO')) define('KILLER_MAX_UNDO', 30);

class GameError extends Exception
{
    public $errCode;
    public $http;

    public function __construct($errCode, $message, $http = 400)
    {
        parent::__construct($message);
        $this->errCode = $errCode;
        $this->http = $http;
    }
}

function killer_default_pool()
{
    return array(
        "Demande à ta cible de sauter à cloche-pied cinq fois de suite.",
        "Demande à ta cible de porter un accessoire visible (chapeau, écharpe, lunettes de soleil…) pendant au moins dix minutes.",
        "Fais dire à ta cible « je suis un(e) champion(ne) » trois fois à voix haute.",
        "Demande à ta cible de te servir un verre d'eau avec une révérence.",
        "Fais chanter à ta cible le refrain d'une chanson, à voix haute.",
        "Demande à ta cible de faire trois compliments à trois personnes différentes.",
        "Demande à ta cible de te faire un check en disant « top chef ».",
        "Fais marcher ta cible à reculons sur au moins dix pas.",
        "Demande à ta cible de te raconter une blague et de rire avant la chute.",
        "Demande à ta cible de poser un genou à terre et de déclarer « je le jure ».",
        "Demande à ta cible de prendre la pose d'une statue pendant dix secondes.",
        "Demande à ta cible de parler avec un accent choisi par toi jusqu'à la fin de la conversation.",
        "Demande à ta cible de te présenter quelqu'un en disant « voici mon meilleur ami ».",
        "Fais lever les deux bras en l'air à ta cible et crier « hourra ! »."
    );
}

function killer_default_words()
{
    return array(
        "ananas", "bicyclette", "chocolat", "parapluie", "flamant rose",
        "fromage", "tournevis", "hippopotame", "chaussette", "cornichon",
        "tyranosaure", "accordéon", "marguerite", "champignon", "poubelle",
        "escalope", "yaourt", "totem", "haricot", "saxophone"
    );
}

function game_default_state($now, $minutes = null)
{
    $m = 10;
    if ($minutes !== null && is_numeric($minutes)) {
        $v = (float)$minutes;
        if ($v >= 1 && $v <= 240) $m = (int)round($v);
    }
    return array(
        'v' => 1,
        'phase' => 'inscription',            // inscription -> jeu -> fini
        'deadline' => $now + $m * 60000,     // fin du compte à rebours d'inscription (ms epoch)
        'createdAt' => $now,
        'startedAt' => null,
        'finishedAt' => null,
        'settings' => array('registrationMinutes' => $m, 'mode' => 'classique', 'session' => 'cookie', 'victim' => false),
        'pool' => killer_default_pool(),
        'words' => killer_default_words(),
        'players' => array(),
        'undo' => array(),
        'history' => array()
    );
}

// Mode d'identification des joueurs : 'cookie' (session HttpOnly, même téléphone obligatoire)
// ou 'libre' (sans cookie : le joueur retrouve sa partie en saisissant son prénom).
function game_session_mode($state)
{
    return (isset($state['settings']['session']) && $state['settings']['session'] === 'libre') ? 'libre' : 'cookie';
}

function game_norm_name($s)
{
    if (!is_string($s)) $s = '';
    $s = preg_replace('/\s+/u', ' ', $s);
    return trim($s);
}

// Minuscules + suppression des accents (Léa et LEA donnent la même clé).
function game_name_key($s)
{
    static $map = array(
        'à' => 'a', 'â' => 'a', 'ä' => 'a', 'á' => 'a', 'ã' => 'a', 'å' => 'a',
        'ç' => 'c', 'é' => 'e', 'è' => 'e', 'ê' => 'e', 'ë' => 'e',
        'î' => 'i', 'ï' => 'i', 'í' => 'i', 'ì' => 'i', 'ñ' => 'n',
        'ô' => 'o', 'ö' => 'o', 'ó' => 'o', 'ò' => 'o', 'õ' => 'o',
        'ù' => 'u', 'û' => 'u', 'ü' => 'u', 'ú' => 'u', 'ý' => 'y', 'ÿ' => 'y',
        'œ' => 'oe', 'æ' => 'ae'
    );
    $s = (string)$s;
    $low = function_exists('mb_strtolower') ? mb_strtolower($s, 'UTF-8') : strtolower($s);
    return strtolower(strtr($low, $map));
}

function game_name_valid($name)
{
    return (bool)preg_match("/^[\p{L}\p{N}][\p{L}\p{N} .'’\-]{0,19}$/u", $name);
}

// Index du joueur dans $state['players'] d'après son id ou son prénom, ou null.
function game_player_index($state, $ref)
{
    if ($ref === null || $ref === '' || is_array($ref) || is_object($ref)) return null;
    $s = (string)$ref;
    foreach ($state['players'] as $i => $p) {
        if ($p['id'] === $s) return $i;
    }
    $k = game_name_key($s);
    foreach ($state['players'] as $i => $p) {
        if (game_name_key($p['name']) === $k) return $i;
    }
    return null;
}

// Armes et dangers distribués au hasard à l'inscription (repère visuel avec le prénom dans les listes).
// 54 emojis distincts : armes du Cluedo, armes blanches et outils, explosifs, poisons, objets dangereux,
// véhicules, phénomènes naturels et objets du quotidien — tout ce qui peut tuer.
// Le serveur privilégie toujours un emoji encore libre ; au-delà de 54 joueurs, ils se répètent.
function killer_emojis()
{
    return array('🔫', '🔪', '🕯️', '🪢', '🔧', '🔩', '🪓', '🗡️', '⚔️', '🏹', '🔨', '🪚', '🪛', '🧨', '💣', '🪃', '🔱', '⛏️', '🏏', '🏒', '🪝', '🧪', '💉', '💊', '⚡', '🔥', '🚗', '🚂', '✈️', '🚀', '🛸', '🪨', '🧱', '🪤', '⛓️', '🪒', '✂️', '🍳', '🍾', '🪑', '🏺', '🎣', '☢️', '🌋', '❄️', '🌪️', '🪦', '⚰️', '👻', '🤖', '👊', '🥊', '🔌', '🧯');
}

// Choisit un emoji encore libre parmi les joueurs inscrits, au hasard.
function game_pick_emoji($state)
{
    $all = killer_emojis();
    $used = array();
    foreach ($state['players'] as $p) { if (isset($p['emoji'])) $used[$p['emoji']] = true; }
    $free = array();
    foreach ($all as $e) { if (!isset($used[$e])) $free[] = $e; }
    $pool = count($free) > 0 ? array_values($free) : $all;
    return $pool[random_int(0, count($pool) - 1)];
}

// Index du joueur dont le jeton de session (cookie) correspond, ou null. Comparaison à temps constant.
function game_player_index_by_token($state, $token)
{
    if (!is_string($token) || !preg_match('/^[a-f0-9]{48}$/', $token)) return null;
    foreach ($state['players'] as $i => $p) {
        if (isset($p['sid']) && is_string($p['sid']) && strlen($p['sid']) === 48 && hash_equals($p['sid'], $token)) return $i;
    }
    return null;
}

// Empreinte du client (téléphone + navigateur) déduite de l'en-tête User-Agent.
// Sert de contrôle côté serveur : un joueur ne peut reprendre sa partie que depuis le même client.
function game_client_info($ua = null)
{
    if ($ua === null) $ua = isset($_SERVER['HTTP_USER_AGENT']) ? (string)$_SERVER['HTTP_USER_AGENT'] : '';
    $s = (string)$ua;
    $device = 'Appareil inconnu'; $os = ''; $osKey = '';
    if (preg_match('/iPhone/i', $s)) {
        $device = 'iPhone';
        if (preg_match('/OS (\d+)[._](\d+)/', $s, $m)) { $os = 'iOS ' . $m[1] . '.' . $m[2]; $osKey = 'iOS ' . $m[1]; }
        elseif (preg_match('/OS (\d+)/', $s, $m)) { $os = 'iOS ' . $m[1]; $osKey = 'iOS ' . $m[1]; }
    } elseif (preg_match('/iPad/i', $s)) {
        $device = 'iPad';
        if (preg_match('/OS (\d+)[._](\d+)/', $s, $m)) { $os = 'iPadOS ' . $m[1] . '.' . $m[2]; $osKey = 'iPadOS ' . $m[1]; }
    } elseif (preg_match('/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?[;)]/i', $s, $m)) {
        $model = trim(preg_replace('/\s+Build\/.*$/i', '', $m[1]));
        $device = 'Android ' . $model;
        if (preg_match('/Android (\d+)/i', $s, $m2)) { $os = 'Android ' . $m2[1]; $osKey = 'Android ' . $m2[1]; }
    } elseif (preg_match('/Windows NT/i', $s)) { $device = 'Windows'; }
    elseif (preg_match('/Macintosh|Mac OS X/i', $s)) { $device = 'Mac'; }
    elseif (preg_match('/Linux/i', $s)) { $device = 'Linux'; }
    $browser = 'Navigateur inconnu';
    if (preg_match('/EdgA?\/|Edge\//i', $s)) $browser = 'Edge';
    elseif (preg_match('/SamsungBrowser\//i', $s)) $browser = 'Samsung Internet';
    elseif (preg_match('/OPR\/|Opera/i', $s)) $browser = 'Opera';
    elseif (preg_match('/Firefox\/|FxiOS\//i', $s)) $browser = 'Firefox';
    elseif (preg_match('/Chrome\/|CriOS\//i', $s)) $browser = 'Chrome';
    elseif (preg_match('/Safari\//i', $s)) $browser = 'Safari';
    $label = $device . ($os !== '' ? ' (' . $os . ')' : '') . ' · ' . $browser;
    $raw = $device . '|' . $osKey . '|' . $browser;
    $key = function_exists('mb_strtolower') ? mb_strtolower($raw, 'UTF-8') : strtolower($raw);
    return array('label' => $label, 'key' => $key);
}

// Contrôle serveur : l'appareil courant correspond-il à celui de l'inscription du joueur ?
// Retourne null si c'est le cas (ou si le joueur, inscrit avant ce contrôle, n'avait pas encore d'appareil mémorisé : on l'enregistre).
// Sinon retourne array('expected' => ..., 'seen' => ...) et journalise une alerte pour l'animateur.
function game_client_check(&$state, $pi, $now = null, $what = '')
{
    $p = $state['players'][$pi];
    $ci = game_client_info();
    if (!isset($p['clientKey']) || $p['clientKey'] === '') {
        $state['players'][$pi]['client'] = $ci['label'];
        $state['players'][$pi]['clientKey'] = $ci['key'];
        return null;
    }
    if (hash_equals((string)$p['clientKey'], $ci['key'])) return null;
    $expected = isset($p['client']) && $p['client'] !== '' ? $p['client'] : 'appareil inconnu';
    $mm = array('expected' => $expected, 'seen' => $ci['label']);
    if ($now !== null) {
        // anti-doublon : ne pas répéter la même alerte (même joueur, même appareil vu) dans la minute
        $recent = false;
        $n = count($state['history']);
        for ($i = max(0, $n - 6); $i < $n; $i++) {
            $h = $state['history'][$i];
            if (isset($h['type']) && $h['type'] === 'alerte_appareil' && $h['name'] === $p['name'] && $h['seen'] === $ci['label'] && ($now - $h['at']) < 60000) { $recent = true; break; }
        }
        if (!$recent) {
            $state['history'][] = array('at' => $now, 'type' => 'alerte_appareil', 'what' => $what,
                'playerId' => $p['id'], 'name' => $p['name'], 'expected' => $expected, 'seen' => $ci['label']);
            if (count($state['history']) > 300) $state['history'] = array_slice($state['history'], -300);
        }
    }
    return $mm;
}

function game_join(&$state, $rawName, $now)
{
    game_tick($state, $now);
    if ($state['phase'] !== 'inscription') throw new GameError('CLOSED', "Les inscriptions sont closes.");
    if ($now >= $state['deadline']) throw new GameError('DEADLINE', "Le compte à rebours est terminé, les inscriptions sont closes.");
    $name = game_norm_name($rawName);
    if ($name === '') throw new GameError('NAME_EMPTY', "Entre ton prénom.");
    if (!game_name_valid($name)) throw new GameError('NAME_INVALID', "Prénom invalide : 20 caractères maximum (lettres, chiffres, tirets, apostrophes).");
    foreach ($state['players'] as $p) {
        if (game_name_key($p['name']) === game_name_key($name)) {
            throw new GameError('NAME_TAKEN', "Ce prénom est déjà inscrit. Ajoute une initiale, par exemple « Camille B. ».");
        }
    }
    $id = 'p_' . bin2hex(random_bytes(4));
    while (game_player_index($state, $id) !== null) $id = 'p_' . bin2hex(random_bytes(4));
    $ci = game_client_info();
    $p = array(
        'id' => $id, 'name' => $name, 'emoji' => game_pick_emoji($state), 'sid' => bin2hex(random_bytes(24)),
        'client' => $ci['label'], 'clientKey' => $ci['key'],
        'joinedAt' => $now, 'alive' => true,
        'targetId' => null, 'mission' => null, 'word' => null, 'kills' => array(),
        'points' => 0, 'killedById' => null, 'killedAt' => null, 'winner' => false,
        'accuse' => null, 'lost' => false
    );
    $state['players'][] = $p;
    $state['history'][] = array('at' => $now, 'type' => 'join', 'playerId' => $id, 'name' => $name);
    return $p;
}

// Attribue les cibles (un seul cycle) et les missions, au hasard.
function game_launch(&$state, $now)
{
    if ($state['phase'] !== 'inscription') throw new GameError('ALREADY_STARTED', "La partie est déjà lancée.");
    $n = count($state['players']);
    if ($n < KILLER_MIN_PLAYERS) throw new GameError('NOT_ENOUGH', "Il faut au moins " . KILLER_MIN_PLAYERS . " joueurs pour lancer la partie (" . $n . " actuellement).");
    $pool = array();
    foreach ($state['pool'] as $m) {
        $t = trim((string)$m);
        if ($t !== '') $pool[] = $t;
    }
    if (count($pool) === 0) throw new GameError('NO_MISSIONS', "Ajoute au moins une mission avant de lancer la partie.");
    $idx = array_keys($state['players']);
    shuffle($idx);
    shuffle($pool);
    $cnt = count($idx);
    // Mode action + mot : chaque joueur reçoit en plus un mot à faire dire à sa cible.
    $modeMot = !empty($state['settings']['mode']) && $state['settings']['mode'] === 'mot';
    $words = array();
    if ($modeMot) {
        $words = (isset($state['words']) && count($state['words']) > 0) ? array_values($state['words']) : killer_default_words();
        shuffle($words);
    }
    for ($i = 0; $i < $cnt; $i++) {
        $pi = $idx[$i];
        $ti = $idx[($i + 1) % $cnt];
        $state['players'][$pi]['targetId'] = $state['players'][$ti]['id'];
        $state['players'][$pi]['mission'] = $pool[$i % count($pool)];
        $state['players'][$pi]['word'] = $modeMot ? $words[$i % count($words)] : null;
    }
    $state['phase'] = 'jeu';
    $state['startedAt'] = $now;
    $state['history'][] = array('at' => $now, 'type' => 'launch', 'players' => $cnt);
}

// Lance automatiquement la partie quand le compte à rebours est écoulé et qu'il y a assez de joueurs.
function game_tick(&$state, $now)
{
    if ($state['phase'] === 'inscription' && $now >= $state['deadline'] && count($state['players']) >= KILLER_MIN_PLAYERS) {
        try { game_launch($state, $now); return true; } catch (Exception $e) { return false; }
    }
    return false;
}

// Déclare l'élimination de victim par killer.
// Retourne array('outcome' => 'inherit'|'assassin', 'bonus', 'victimName', 'view').
function game_kill(&$state, $args, $now)
{
    game_tick($state, $now);
    if ($state['phase'] !== 'jeu') {
        throw new GameError('NOT_RUNNING', $state['phase'] === 'fini' ? "La partie est terminée." : "La partie n'a pas encore commencé.");
    }
    $ki = game_player_index($state, isset($args['playerId']) ? $args['playerId'] : null);
    if ($ki === null) throw new GameError('PLAYER_NOT_FOUND', "Joueur inconnu. Réidentifie-toi.");
    if (!$state['players'][$ki]['alive']) throw new GameError('DEAD', "Tu es éliminé(e), tu ne peux plus éliminer personne.");

    $vi = null;
    if (isset($args['victimId']) && $args['victimId'] !== null && $args['victimId'] !== '') {
        foreach ($state['players'] as $i => $p) {
            if ($p['id'] === (string)$args['victimId']) { $vi = $i; break; }
        }
    } elseif (isset($args['victimName']) && $args['victimName'] !== null && $args['victimName'] !== '') {
        $k = game_name_key($args['victimName']);
        foreach ($state['players'] as $i => $p) {
            if (game_name_key($p['name']) === $k) { $vi = $i; break; }
        }
    }
    if ($vi === null) throw new GameError('VICTIM_NOT_FOUND', "Choisis la personne que tu as éliminée.");
    if ($vi === $ki) throw new GameError('SELF', "Tu ne peux pas t'éliminer toi-même.");
    if (!$state['players'][$vi]['alive']) throw new GameError('VICTIM_DEAD', $state['players'][$vi]['name'] . " est déjà éliminé(e).");
    if ($state['players'][$ki]['targetId'] !== $state['players'][$vi]['id']) {
        throw new GameError('NOT_TARGET', $state['players'][$vi]['name'] . " n'est pas ta cible actuelle.");
    }

    // photo de l'état avant le kill, pour annulation par l'animateur
    $state['undo'][] = array('at' => $now, 'snapshot' => array(
        'phase' => $state['phase'], 'startedAt' => $state['startedAt'], 'finishedAt' => $state['finishedAt'],
        'players' => $state['players'], 'history' => $state['history']
    ));
    if (count($state['undo']) > KILLER_MAX_UNDO) array_shift($state['undo']);

    $victimMode = !empty($state['settings']['victim']);
    $killerId = $state['players'][$ki]['id'];
    $victimName = $state['players'][$vi]['name'];
    $inheritedTarget = $state['players'][$vi]['targetId'];
    $inheritedMission = $state['players'][$vi]['mission'];
    $inheritedWord = isset($state['players'][$vi]['word']) ? $state['players'][$vi]['word'] : null;

    $state['players'][$vi]['alive'] = false;
    $state['players'][$vi]['killedById'] = $killerId;
    $state['players'][$vi]['killedAt'] = $now;
    // Seul un joueur encore en vie peut accuser : la victime éliminée n'a plus d'accusation.
    $state['players'][$vi]['accuse'] = null;

    $state['players'][$ki]['kills'][] = array('victimId' => $state['players'][$vi]['id'], 'at' => $now, 'bonus' => false, 'word' => false);
    $lastKill = count($state['players'][$ki]['kills']) - 1;
    $state['players'][$ki]['points'] += 1;
    // Mode action + mot : le mot dit rapporte 1 point bonus, mais seule l'action permet d'éliminer.
    $wordSaid = false;
    if (!empty($state['settings']['mode']) && $state['settings']['mode'] === 'mot' && !empty($args['word']) && !empty($state['players'][$ki]['word'])) {
        $state['players'][$ki]['kills'][$lastKill]['word'] = true;
        $wordSaid = true;
        $state['players'][$ki]['points'] += 1;
    }

    // Éliminer ne fait pas gagner la partie : le tueur récupère toujours la mission et la cible de sa victime.
    // La partie ne se termine que lorsque le maître du jeu la clôture.
    $outcome = 'inherit';
    $bonus = false;
    $state['players'][$ki]['targetId'] = ($inheritedTarget === $killerId) ? null : $inheritedTarget;
    $state['players'][$ki]['mission'] = $inheritedMission;
    $state['players'][$ki]['word'] = $inheritedWord;
    $state['history'][] = array(
        'at' => $now, 'type' => 'kill', 'killerId' => $killerId, 'killerName' => $state['players'][$ki]['name'],
        'victimId' => $state['players'][$vi]['id'], 'victimName' => $victimName, 'outcome' => $outcome, 'bonus' => $bonus, 'word' => $wordSaid
    );
    return array('outcome' => $outcome, 'bonus' => $bonus, 'word' => $wordSaid, 'victimName' => $victimName, 'view' => game_view($state, $ki, $now));
}

// Photo de l'état avant une action, pour l'annulation par l'animateur.
function game_push_undo(&$state, $now)
{
    $state['undo'][] = array('at' => $now, 'snapshot' => array(
        'phase' => $state['phase'], 'startedAt' => $state['startedAt'], 'finishedAt' => $state['finishedAt'],
        'players' => $state['players'], 'history' => $state['history']
    ));
    if (count($state['undo']) > KILLER_MAX_UNDO) array_shift($state['undo']);
}

// Nombre de joueurs vivants et index du dernier vivant.
function game_alive_indices($state)
{
    $out = array();
    foreach ($state['players'] as $i => $p) { if (!empty($p['alive'])) $out[] = $i; }
    return $out;
}

// Mode victime : la victime propose un assassin et sa justification. Le MJ doit valider.
function game_accuse_submit(&$state, $args, $now)
{
    if ($state['phase'] !== 'jeu') throw new GameError('NOT_RUNNING', "La partie n'est pas en cours.");
    $pi = game_player_index($state, isset($args['playerId']) ? $args['playerId'] : null);
    if ($pi === null) throw new GameError('PLAYER_NOT_FOUND', "Joueur inconnu. Réidentifie-toi.");
    $p = $state['players'][$pi];
    if (empty($p['alive'])) throw new GameError('DEAD', "Seul un joueur encore en vie peut désigner son assassin.");
    if (empty($p['accuse'])) {
        $state['players'][$pi]['accuse'] = array('status' => 'open', 'suspectId' => null, 'suspectName' => null, 'reason' => null, 'submittedAt' => null, 'reviewedAt' => null, 'rejectedAt' => null, 'rejectCount' => 0);
        $p = $state['players'][$pi];
    }
    if ($p['accuse']['status'] !== 'open') {
        throw new GameError('NO_ACCUSE', "Aucune accusation n'est attendue de ta part.");
    }
    $si = null;
    if (isset($args['suspectId']) && $args['suspectId'] !== null && $args['suspectId'] !== '') {
        foreach ($state['players'] as $i => $q) { if ($q['id'] === (string)$args['suspectId']) { $si = $i; break; } }
    } elseif (isset($args['suspectName']) && $args['suspectName'] !== null && $args['suspectName'] !== '') {
        $si = game_player_index($state, $args['suspectName']);
    }
    if ($si === null) throw new GameError('SUSPECT_NOT_FOUND', "Choisis la personne que tu penses être ton assassin.");
    if ($si === $pi) throw new GameError('SELF', "Tu ne peux pas t'accuser toi-même.");
    $reason = isset($args['reason']) && is_string($args['reason']) ? trim($args['reason']) : '';
    if (strlen($reason) < 10) throw new GameError('REASON_SHORT', "Explique pourquoi tu penses que c'est cette personne (au moins une phrase).");
    if (strlen($reason) > 800) throw new GameError('REASON_LONG', "Explication trop longue (800 caractères maximum).");
    game_push_undo($state, $now);
    $state['players'][$pi]['accuse']['status'] = 'waiting';
    $state['players'][$pi]['accuse']['suspectId'] = $state['players'][$si]['id'];
    $state['players'][$pi]['accuse']['suspectName'] = $state['players'][$si]['name'];
    $state['players'][$pi]['accuse']['reason'] = $reason;
    $state['players'][$pi]['accuse']['submittedAt'] = $now;
    $state['players'][$pi]['accuse']['reviewedAt'] = null;
    $state['history'][] = array('at' => $now, 'type' => 'accuse_submit', 'victimId' => $state['players'][$pi]['id'], 'victimName' => $state['players'][$pi]['name'], 'suspectId' => $state['players'][$si]['id'], 'suspectName' => $state['players'][$si]['name'], 'reason' => $reason);
    return array('view' => game_view($state, $pi, $now), 'suspectName' => $state['players'][$si]['name']);
}

// Mode victime : validation par le maître du jeu.
// decision = 'validate' (confirme) ou 'reject' (justification trop vague, la victime peut reformuler).
function game_accuse_review(&$state, $args, $now)
{
    if ($state['phase'] !== 'jeu') throw new GameError('NOT_RUNNING', "La partie n'est pas en cours.");
    $vi = game_player_index($state, isset($args['victimId']) ? $args['victimId'] : null);
    if ($vi === null) throw new GameError('PLAYER_NOT_FOUND', "Victime inconnue.");
    $v = $state['players'][$vi];
    if (empty($v['accuse']) || $v['accuse']['status'] !== 'waiting') throw new GameError('NO_PENDING', "Aucune accusation en attente de validation pour ce joueur.");
    $decision = isset($args['decision']) ? (string)$args['decision'] : 'validate';
    game_push_undo($state, $now);
    if ($decision === 'reject') {
        $state['players'][$vi]['accuse']['status'] = 'open';
        $state['players'][$vi]['accuse']['rejectedAt'] = $now;
        $state['players'][$vi]['accuse']['rejectCount'] = (int)$state['players'][$vi]['accuse']['rejectCount'] + 1;
        $state['players'][$vi]['accuse']['reviewedAt'] = null;
        $state['history'][] = array('at' => $now, 'type' => 'accuse_reject', 'victimId' => $v['id'], 'victimName' => $v['name'], 'suspectName' => $v['accuse']['suspectName']);
        return array('outcome' => 'rejected', 'victimName' => $v['name'], 'suspectName' => $v['accuse']['suspectName']);
    }
    $suspectId = $v['accuse']['suspectId'];
    $killerId = isset($v['killedById']) ? $v['killedById'] : null;
    if ($killerId === null && !empty($v['alive'])) {
        // Joueur vivant : son assassin est le joueur vivant qui le cible actuellement.
        foreach ($state['players'] as $q) {
            if (!empty($q['alive']) && $q['id'] !== $v['id'] && $q['targetId'] === $v['id']) { $killerId = $q['id']; break; }
        }
    }
    $correct = ($suspectId !== null && $killerId !== null && $suspectId === $killerId);
    $state['players'][$vi]['accuse']['reviewedAt'] = $now;
    if (!$correct) {
        $state['players'][$vi]['accuse']['status'] = 'wrong';
        $state['players'][$vi]['lost'] = true;
        $state['players'][$vi]['points'] = 0;
        $state['players'][$vi]['winner'] = false;
        if (!empty($v['alive'])) {
            // Mauvaise accusation d'un joueur vivant : l'arme se retourne contre lui, il est éliminé.
            $vt = $state['players'][$vi]['targetId'];
            $vm = $state['players'][$vi]['mission'];
            $vw = isset($state['players'][$vi]['word']) ? $state['players'][$vi]['word'] : null;
            $state['players'][$vi]['alive'] = false;
            $state['players'][$vi]['killedById'] = null;
            $state['players'][$vi]['killedAt'] = $now;
            $state['players'][$vi]['targetId'] = null;
            $state['players'][$vi]['mission'] = null;
            $state['players'][$vi]['word'] = null;
            foreach ($state['players'] as $j => $q) {
                if (!empty($q['alive']) && $q['id'] !== $v['id'] && $q['targetId'] === $v['id']) {
                    $state['players'][$j]['targetId'] = ($vt === $v['id']) ? null : $vt;
                    $state['players'][$j]['mission'] = $vm;
                    $state['players'][$j]['word'] = $vw;
                    break;
                }
            }
        }
        $state['history'][] = array('at' => $now, 'type' => 'accuse_wrong', 'victimId' => $v['id'], 'victimName' => $v['name'], 'suspectName' => $v['accuse']['suspectName']);
        return array('outcome' => 'wrong', 'victimName' => $v['name'], 'suspectName' => $v['accuse']['suspectName'], 'correct' => false);
    }
    // Accusation juste : +2 points à la victime, l'assassin est éliminé (sans droit de riposte).
    $state['players'][$vi]['accuse']['status'] = 'correct';
    $state['players'][$vi]['points'] += 2;
    $ki = null;
    foreach ($state['players'] as $i => $q) { if ($killerId !== null && $q['id'] === $killerId) { $ki = $i; break; } }
    if ($ki !== null && !empty($state['players'][$ki]['alive'])) {
        $kt = $state['players'][$ki]['targetId'];
        $km = $state['players'][$ki]['mission'];
        $kw = isset($state['players'][$ki]['word']) ? $state['players'][$ki]['word'] : null;
        $state['players'][$ki]['alive'] = false;
        $state['players'][$ki]['killedById'] = $v['id'];
        $state['players'][$ki]['killedAt'] = $now;
        $state['players'][$ki]['accuse'] = null;
        $state['players'][$ki]['targetId'] = null;
        $state['players'][$ki]['mission'] = null;
        $state['players'][$ki]['word'] = null;
        // Le joueur vivant qui visait l'assassin hérite de sa cible, de sa mission et de son mot.
        foreach ($state['players'] as $j => $q) {
            if (!empty($q['alive']) && $q['id'] !== $state['players'][$ki]['id'] && $q['targetId'] === $killerId) {
                $state['players'][$j]['targetId'] = $kt;
                $state['players'][$j]['mission'] = $km;
                $state['players'][$j]['word'] = $kw;
                break;
            }
        }
    }
    $state['history'][] = array('at' => $now, 'type' => 'accuse_correct', 'victimId' => $v['id'], 'victimName' => $v['name'], 'killerId' => $killerId, 'killerName' => isset($state['players'][$ki]['name']) ? $state['players'][$ki]['name'] : '?', 'suspectName' => $v['accuse']['suspectName']);
    return array('outcome' => 'correct', 'victimName' => $v['name'], 'suspectName' => $v['accuse']['suspectName'], 'correct' => true);
}

// Vue personnelle d'un joueur (cible et mission seulement en cours de partie et si vivant).
function game_view($state, $pi, $now)
{
    $byId = array();
    foreach ($state['players'] as $p) $byId[$p['id']] = $p;
    $p = $state['players'][$pi];
    $inGame = ($state['phase'] === 'jeu' && $p['alive']);
    $targetName = null;
    $targetId = null;
    $mission = null;
    $word = null;
    if ($inGame) {
        if ($p['targetId'] !== null && isset($byId[$p['targetId']])) { $targetName = $byId[$p['targetId']]['name']; $targetId = $p['targetId']; }
        $mission = $p['mission'];
        $word = isset($p['word']) ? $p['word'] : null;
    }
    $kills = array();
    foreach ($p['kills'] as $k) {
        $kills[] = array(
            'victimName' => isset($byId[$k['victimId']]) ? $byId[$k['victimId']]['name'] : '?',
            'at' => $k['at'],
            'bonus' => !empty($k['bonus']),
            'word' => !empty($k['word'])
        );
    }
    $killedByName = null;
    if (!empty($p['killedById']) && isset($byId[$p['killedById']])) $killedByName = $byId[$p['killedById']]['name'];
    $victimMode = !empty($state['settings']['victim']);
    $accuseOut = null;
    if (!empty($p['alive']) && !empty($p['accuse']) && is_array($p['accuse'])) {
        $a = $p['accuse'];
        $accuseOut = array(
            'status' => $a['status'], 'suspectName' => isset($a['suspectName']) ? $a['suspectName'] : null,
            'reason' => isset($a['reason']) ? $a['reason'] : null, 'submittedAt' => isset($a['submittedAt']) ? $a['submittedAt'] : null,
            'reviewedAt' => isset($a['reviewedAt']) ? $a['reviewedAt'] : null, 'rejectedAt' => isset($a['rejectedAt']) ? $a['rejectedAt'] : null,
            'rejectCount' => isset($a['rejectCount']) ? (int)$a['rejectCount'] : 0
        );
        // Tant que l'accusation n'est pas tranchée, le nom du tueur reste caché à la victime.
        if ($a['status'] === 'open' || $a['status'] === 'waiting') $killedByName = null;
    } elseif (!empty($p['alive']) && $state['phase'] === 'jeu') {
        // Seul un joueur encore en vie peut ouvrir une accusation pendant la partie.
        $accuseOut = array('status' => 'open', 'suspectName' => null, 'reason' => null, 'submittedAt' => null, 'reviewedAt' => null, 'rejectedAt' => null, 'rejectCount' => 0);
    }
    // Joueur éliminé : il peut suivre le classement en cours pendant que la partie continue.
    $liveBoard = null;
    if (empty($p['alive']) && $state['phase'] === 'jeu') {
        $liveBoard = game_leaderboard($state);
        if (!empty($p['accuse']) && ($p['accuse']['status'] === 'open' || $p['accuse']['status'] === 'waiting')) {
            // Tant que l'accusation n'est pas tranchée, on masque qui a éliminé la victime.
            $viewerName = $p['name'];
            foreach ($liveBoard as $bi => $brow) {
                $kl = array();
                foreach ($brow['killList'] as $k) { if ($k['name'] !== $viewerName) $kl[] = $k; }
                $liveBoard[$bi]['killList'] = $kl;
                $vs = array();
                foreach ($brow['victims'] as $vn) { if ($vn !== $viewerName) $vs[] = $vn; }
                $liveBoard[$bi]['victims'] = $vs;
            }
        }
    }
    return array(
        'id' => $p['id'], 'name' => $p['name'], 'emoji' => isset($p['emoji']) ? $p['emoji'] : '🙂', 'alive' => (bool)$p['alive'], 'points' => (int)$p['points'],
        'winner' => !empty($p['winner']), 'kills' => $kills, 'targetName' => $targetName, 'targetId' => $targetId, 'mission' => $mission, 'word' => $word,
        'killedByName' => $killedByName, 'killedAt' => $p['killedAt'], 'lost' => !empty($p['lost']), 'accuse' => $accuseOut, 'leaderboard' => $liveBoard
    );
}

// Classement : trié par points puis par éliminations ; rangs ex æquo partagés.
function game_leaderboard($state)
{
    $byId = array();
    foreach ($state['players'] as $p) $byId[$p['id']] = $p;
    $rows = array();
    foreach ($state['players'] as $p) {
        $victims = array();
        $killList = array();
        $bonus = 0;
        $wordBonus = 0;
        foreach ($p['kills'] as $k) {
            $vn = isset($byId[$k['victimId']]) ? $byId[$k['victimId']]['name'] : '?';
            $victims[] = $vn;
            $killList[] = array('name' => $vn, 'bonus' => !empty($k['bonus']), 'word' => !empty($k['word']));
            if (!empty($k['bonus'])) $bonus++;
            if (!empty($k['word'])) $wordBonus++;
        }
        $rows[] = array(
            'id' => $p['id'], 'name' => $p['name'], 'emoji' => isset($p['emoji']) ? $p['emoji'] : '🙂', 'alive' => (bool)$p['alive'], 'winner' => !empty($p['winner']),
            'points' => (int)$p['points'], 'kills' => count($p['kills']), 'bonus' => $bonus, 'wordBonus' => $wordBonus,
            'victims' => $victims, 'killList' => $killList,
            'killedByName' => (!empty($p['killedById']) && isset($byId[$p['killedById']])) ? $byId[$p['killedById']]['name'] : null,
            'lost' => !empty($p['lost']), 'accuse' => isset($p['accuse']) ? $p['accuse'] : null
        );
    }
    usort($rows, function ($a, $b) {
        if ($a['points'] !== $b['points']) return $b['points'] - $a['points'];
        if ($a['kills'] !== $b['kills']) return $b['kills'] - $a['kills'];
        if ($a['winner'] !== $b['winner']) return $a['winner'] ? -1 : 1;
        if ($a['alive'] !== $b['alive']) return $a['alive'] ? -1 : 1;
        return strcmp($a['name'], $b['name']);
    });
    $rank = 0;
    $prev = null;
    foreach ($rows as $i => $r) {
        $sig = $r['points'] . '|' . $r['kills'];
        if ($sig !== $prev) { $rank = $i + 1; $prev = $sig; }
        $rows[$i]['rank'] = $rank;
    }
    return $rows;
}

function game_pub_state($state, $now)
{
    $aliveCount = 0;
    $roster = array();
    $byId = array();
    foreach ($state['players'] as $p) $byId[$p['id']] = $p;
    $victimMode = !empty($state['settings']['victim']);
    foreach ($state['players'] as $p) {
        if ($p['alive']) $aliveCount++;
        $kb = (!empty($p['killedById']) && isset($byId[$p['killedById']])) ? $byId[$p['killedById']]['name'] : null;
        // Le nom du tueur reste caché pendant la partie, pour que chaque victime puisse le démasquer (le MJ le voit dans son espace).
        if ($state['phase'] !== 'fini') $kb = null;
        $roster[] = array('id' => $p['id'], 'name' => $p['name'], 'emoji' => isset($p['emoji']) ? $p['emoji'] : '🙂', 'alive' => (bool)$p['alive'], 'winner' => !empty($p['winner']), 'killedByName' => $kb);
    }
    $out = array(
        'phase' => $state['phase'], 'now' => $now, 'deadline' => $state['deadline'], 'createdAt' => $state['createdAt'],
        'startedAt' => $state['startedAt'], 'finishedAt' => $state['finishedAt'],
        'minPlayers' => KILLER_MIN_PLAYERS, 'playersCount' => count($state['players']), 'aliveCount' => $aliveCount,
        'registrationMinutes' => $state['settings']['registrationMinutes'], 'mode' => (isset($state['settings']['mode']) ? $state['settings']['mode'] : 'classique'),
        'session' => game_session_mode($state), 'victim' => $victimMode, 'version' => KILLER_VERSION, 'roster' => $roster
    );
    if ($state['phase'] === 'fini') $out['leaderboard'] = game_leaderboard($state);
    return $out;
}

function game_admin_state($state, $now)
{
    $byId = array();
    foreach ($state['players'] as $p) $byId[$p['id']] = $p;
    $players = array();
    foreach ($state['players'] as $p) {
        $kills = array();
        foreach ($p['kills'] as $k) {
            $kills[] = array('victimName' => isset($byId[$k['victimId']]) ? $byId[$k['victimId']]['name'] : '?', 'bonus' => !empty($k['bonus']), 'word' => !empty($k['word']), 'at' => $k['at']);
        }
        $assassinId = !empty($p['killedById']) ? $p['killedById'] : null;
        if ($assassinId === null && !empty($p['alive'])) {
            foreach ($state['players'] as $q) {
                if (!empty($q['alive']) && $q['id'] !== $p['id'] && $q['targetId'] === $p['id']) { $assassinId = $q['id']; break; }
            }
        }
        $players[] = array(
            'id' => $p['id'], 'name' => $p['name'], 'emoji' => isset($p['emoji']) ? $p['emoji'] : '🙂', 'alive' => (bool)$p['alive'], 'points' => (int)$p['points'],
            'winner' => !empty($p['winner']), 'targetId' => $p['targetId'],
            'targetName' => ($p['targetId'] !== null && isset($byId[$p['targetId']])) ? $byId[$p['targetId']]['name'] : null,
            'mission' => $p['mission'], 'word' => isset($p['word']) ? $p['word'] : null, 'kills' => $kills,
            'killedByName' => (!empty($p['killedById']) && isset($byId[$p['killedById']])) ? $byId[$p['killedById']]['name'] : null,
            'assassinName' => ($assassinId !== null && isset($byId[$assassinId])) ? $byId[$assassinId]['name'] : null,
            'client' => isset($p['client']) ? $p['client'] : '', 'lost' => !empty($p['lost']),
            'accuse' => isset($p['accuse']) ? $p['accuse'] : null,
            'joinedAt' => $p['joinedAt']
        );
    }
    return array(
        'version' => KILLER_VERSION,
        'phase' => $state['phase'], 'now' => $now, 'deadline' => $state['deadline'],
        'startedAt' => $state['startedAt'], 'finishedAt' => $state['finishedAt'], 'minPlayers' => KILLER_MIN_PLAYERS,
        'settings' => $state['settings'], 'pool' => array_values($state['pool']), 'words' => isset($state['words']) ? array_values($state['words']) : array(), 'canUndo' => count($state['undo']),
        'players' => $players,
        'leaderboard' => $state['phase'] === 'fini' ? game_leaderboard($state) : null,
        'history' => array_slice($state['history'], -40)
    );
}

function game_set_pool(&$state, $list)
{
    if (!is_array($list)) throw new GameError('BAD_POOL', "Format de liste invalide.");
    $clean = array();
    foreach ($list as $s) {
        if (!is_string($s) && !is_numeric($s)) continue;
        $t = trim(preg_replace('/\s+/u', ' ', (string)$s));
        if ($t !== '') $clean[] = $t;
    }
    if (count($clean) === 0) throw new GameError('EMPTY_POOL', "La liste des missions ne peut pas être vide.");
    if (count($clean) > 60) throw new GameError('TOO_MANY', "60 missions au maximum.");
    foreach ($clean as $s) {
        $len = function_exists('mb_strlen') ? mb_strlen($s, 'UTF-8') : strlen($s);
        if ($len > 200) throw new GameError('TOO_LONG', "Chaque mission doit tenir en 200 caractères maximum.");
    }
    $state['pool'] = $clean;
    return $clean;
}

function game_set_words(&$state, $list)
{
    if (!is_array($list)) throw new GameError('BAD_WORDS', "Format de liste de mots invalide.");
    $clean = array();
    foreach ($list as $s) {
        if (!is_string($s) && !is_numeric($s)) continue;
        $t = trim(preg_replace('/\s+/u', ' ', (string)$s));
        if ($t !== '') $clean[] = $t;
    }
    if (count($clean) === 0) throw new GameError('EMPTY_WORDS', "La liste des mots à faire dire ne peut pas être vide.");
    if (count($clean) > 60) throw new GameError('TOO_MANY_WORDS', "60 mots au maximum.");
    foreach ($clean as $s) {
        $len = function_exists('mb_strlen') ? mb_strlen($s, 'UTF-8') : strlen($s);
        if ($len > 80) throw new GameError('WORD_TOO_LONG', "Chaque mot doit tenir en 80 caractères maximum.");
    }
    $state['words'] = $clean;
    return $clean;
}

// L'animateur remplace la mission d'un joueur encore vivant pendant la partie,
// et en mode action + mot le mot bonus à faire dire ($word = null : mot inchangé).
// Seuls la mission et le mot de ce joueur changent : la cible, les points et les autres joueurs restent intacts.
function game_set_mission(&$state, $playerId, $mission, $word, $now)
{
    game_tick($state, $now);
    if ($state['phase'] !== 'jeu') {
        throw new GameError('NOT_RUNNING', $state['phase'] === 'fini' ? "La partie est terminée." : "La partie n'a pas encore commencé.");
    }
    $pi = game_player_index($state, $playerId);
    if ($pi === null) throw new GameError('PLAYER_NOT_FOUND', "Joueur inconnu.");
    $name = $state['players'][$pi]['name'];
    if (empty($state['players'][$pi]['alive'])) throw new GameError('DEAD', $name . " est éliminé(e) : sa mission ne peut plus être modifiée.");
    if (!is_string($mission) && !is_numeric($mission)) throw new GameError('BAD_MISSION', "Mission invalide.");
    $t = trim(preg_replace('/\s+/u', ' ', (string)$mission));
    if ($t === '') throw new GameError('EMPTY_MISSION', "La mission ne peut pas être vide.");
    $len = function_exists('mb_strlen') ? mb_strlen($t, 'UTF-8') : strlen($t);
    if ($len > 200) throw new GameError('LONG_MISSION', "La mission doit tenir en 200 caractères maximum.");

    $newWord = null;
    if ($word !== null) {
        if (!isset($state['settings']['mode']) || $state['settings']['mode'] !== 'mot') {
            throw new GameError('NO_WORD_MODE', "Le mot à faire dire n'existe qu'en mode action + mot.");
        }
        if (!is_string($word) && !is_numeric($word)) throw new GameError('BAD_WORD', "Mot invalide.");
        $newWord = trim(preg_replace('/\s+/u', ' ', (string)$word));
        if ($newWord === '') throw new GameError('EMPTY_WORD', "Le mot à faire dire ne peut pas être vide.");
        $wlen = function_exists('mb_strlen') ? mb_strlen($newWord, 'UTF-8') : strlen($newWord);
        if ($wlen > 80) throw new GameError('LONG_WORD', "Le mot doit tenir en 80 caractères maximum.");
    }

    $beforeMission = $state['players'][$pi]['mission'];
    $beforeWord = isset($state['players'][$pi]['word']) ? $state['players'][$pi]['word'] : null;
    $missionChanged = ($beforeMission !== $t);
    $wordChanged = ($newWord !== null && $newWord !== $beforeWord);
    if (!$missionChanged && !$wordChanged) {
        return array('changed' => false, 'name' => $name, 'mission' => $beforeMission, 'word' => $beforeWord,
            'missionChanged' => false, 'wordChanged' => false);
    }
    if ($missionChanged) $state['players'][$pi]['mission'] = $t;
    if ($wordChanged) $state['players'][$pi]['word'] = $newWord;
    $entry = array('at' => $now, 'type' => 'mission', 'playerId' => $state['players'][$pi]['id'], 'name' => $name,
        'missionChanged' => $missionChanged, 'wordChanged' => $wordChanged);
    if ($missionChanged) { $entry['before'] = $beforeMission; $entry['after'] = $t; }
    if ($wordChanged) { $entry['wordBefore'] = $beforeWord; $entry['wordAfter'] = $newWord; }
    $state['history'][] = $entry;
    return array('changed' => true, 'name' => $name, 'mission' => $state['players'][$pi]['mission'],
        'word' => isset($state['players'][$pi]['word']) ? $state['players'][$pi]['word'] : null,
        'missionChanged' => $missionChanged, 'wordChanged' => $wordChanged);
}

// Programme l'heure de début (fin du compte à rebours d'inscription) à une date précise.
function game_set_deadline(&$state, $at, $now)
{
    if ($state['phase'] !== 'inscription') throw new GameError('NOT_OPEN', "Le début ne peut être programmé que pendant les inscriptions.");
    if ($at === null || !is_numeric($at)) throw new GameError('BAD_TIME', "Heure de début invalide.");
    $atMs = (int)round((float)$at);
    if ($atMs <= $now) throw new GameError('TIME_PAST', "Choisis une heure à venir.");
    if ($atMs > $now + 7 * 24 * 3600 * 1000) throw new GameError('TIME_FAR', "Le début doit être dans les 7 prochains jours.");
    $state['deadline'] = $atMs;
    $state['history'][] = array('at' => $now, 'type' => 'schedule', 'deadline' => $atMs);
    return $atMs;
}


function game_extend(&$state, $minutes, $now)
{
    if ($state['phase'] !== 'inscription') throw new GameError('NOT_OPEN', "Les inscriptions ne sont plus ouvertes.");
    if (!is_numeric($minutes)) throw new GameError('BAD_MINUTES', "Durée invalide (entre 1 et 240 minutes).");
    $m = (float)$minutes;
    if ($m < 1 || $m > 240) throw new GameError('BAD_MINUTES', "Durée invalide (entre 1 et 240 minutes).");
    $state['deadline'] = max($now, $state['deadline']) + (int)round($m) * 60000;
    $state['history'][] = array('at' => $now, 'type' => 'extend', 'minutes' => (int)round($m), 'deadline' => $state['deadline']);
    return $state['deadline'];
}

function game_undo_last(&$state, $now)
{
    $entry = array_pop($state['undo']);
    if ($entry === null) throw new GameError('NO_UNDO', "Aucune élimination à annuler.");
    $snap = $entry['snapshot'];
    $state['phase'] = $snap['phase'];
    $state['startedAt'] = $snap['startedAt'];
    $state['finishedAt'] = $snap['finishedAt'];
    $state['players'] = $snap['players'];
    $state['history'] = $snap['history'];
    $state['history'][] = array('at' => $now, 'type' => 'undo');
}

function game_remove_player(&$state, $id, $now)
{
    if ($state['phase'] !== 'inscription') throw new GameError('LOCKED', "On ne peut retirer un joueur qu'avant le lancement.");
    foreach ($state['players'] as $i => $p) {
        if ($p['id'] === (string)$id) {
            array_splice($state['players'], $i, 1);
            $state['players'] = array_values($state['players']);
            $state['history'][] = array('at' => $now, 'type' => 'remove', 'name' => $p['name']);
            return $p;
        }
    }
    throw new GameError('PLAYER_NOT_FOUND', "Joueur introuvable.");
}

function game_end(&$state, $now)
{
    if ($state['phase'] !== 'jeu') throw new GameError('NOT_RUNNING', "La partie n'est pas en cours.");
    $state['phase'] = 'fini';
    $state['finishedAt'] = $now;
    $aliveIdx = array();
    foreach ($state['players'] as $i => $p) if ($p['alive']) $aliveIdx[] = $i;
    if (count($aliveIdx) === 1) {
        $i = $aliveIdx[0];
        $state['players'][$i]['winner'] = true;
        $state['players'][$i]['targetId'] = null;
        $state['players'][$i]['mission'] = null;
        $state['players'][$i]['word'] = null;
    }
    $state['history'][] = array('at' => $now, 'type' => 'end');
}

// Nouvelle partie : joueurs et scores effacés, liste des missions conservée.
function game_reset($state, $now, $minutes = null, $mode = null, $session = null, $victim = null)
{
    if ($minutes === null) $minutes = isset($state['settings']['registrationMinutes']) ? $state['settings']['registrationMinutes'] : 10;
    $fresh = game_default_state($now, $minutes);
    if (!empty($state['pool'])) $fresh['pool'] = array_values($state['pool']);
    if (!empty($state['words'])) $fresh['words'] = array_values($state['words']);
    $keepMode = isset($state['settings']['mode']) ? $state['settings']['mode'] : 'classique';
    $fresh['settings']['mode'] = ($mode === 'mot' || $mode === 'classique') ? $mode : $keepMode;
    $keepSession = game_session_mode($state);
    $fresh['settings']['session'] = ($session === 'cookie' || $session === 'libre') ? $session : $keepSession;
    $fresh['settings']['victim'] = ($victim === null) ? !empty($state['settings']['victim']) : (bool)$victim;
    return $fresh;
}
