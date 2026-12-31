<?php
// KILLER — API JSON (version PHP pour hébergement mutualisé type o2switch).
// Une seule porte d'entrée : api.php, en POST JSON { "action": "...", ... }.
// Les données tiennent dans data/store.json (verrou exclusif via flock, réécriture complète à chaque appel).

require __DIR__ . '/lib/game.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function killer_send($status, $payload)
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function killer_fail($code, $message, $status = 400)
{
    killer_send($status, array('ok' => false, 'error' => array('code' => $code, 'message' => $message)));
}

// Code d'accès animateur : lu dans config.php (créé au premier appel s'il manque).
function killer_admin_code()
{
    static $code = null;
    if ($code !== null) return $code;
    $file = __DIR__ . '/config.php';
    if (is_file($file)) {
        $cfg = @include $file;
        if (is_array($cfg) && isset($cfg['adminCode']) && is_string($cfg['adminCode']) && strlen($cfg['adminCode']) >= 3) {
            $code = $cfg['adminCode'];
            return $code;
        }
    }
    $code = (string)random_int(100000, 999999);
    @file_put_contents($file, "<?php\n// Code d'accès de l'espace animateur. Modifiez la valeur pour changer le code.\nreturn array('adminCode' => '" . $code . "');\n");
    return $code;
}

function killer_require_admin($msg)
{
    $sent = isset($msg['code']) && is_string($msg['code']) ? $msg['code'] : '';
    $real = killer_admin_code();
    if (!hash_equals($real, $sent)) throw new GameError('BAD_CODE', "Code administrateur incorrect.", 403);
}

function killer_store_path()
{
    return __DIR__ . '/data/store.json';
}

function killer_state_ok($state)
{
    return is_array($state) && isset($state['v']) && $state['v'] === 1
        && isset($state['phase']) && isset($state['deadline'])
        && isset($state['players']) && is_array($state['players'])
        && isset($state['pool']) && is_array($state['pool']);
}

// Ouvre le fichier de données en exclu, exécute $fn(&$state), réécrit l'état, libère le verrou.
function killer_with_state($fn)
{
    $path = killer_store_path();
    $dir = dirname($path);
    if (!is_dir($dir)) @mkdir($dir, 0755, true);
    $fh = @fopen($path, 'c+');
    if (!$fh) killer_fail('SERVER', "Impossible d'ouvrir le fichier de données. Vérifie que le dossier data/ est inscriptible.", 500);
    if (!flock($fh, LOCK_EX)) { fclose($fh); killer_fail('SERVER', "Verrou impossible sur le fichier de données.", 500); }
    $raw = stream_get_contents($fh);
    $state = ($raw !== false && $raw !== '') ? json_decode($raw, true) : null;
    if (!killer_state_ok($state)) {
        if (is_string($raw) && $raw !== '') @copy($path, $path . '.corrupt-' . time());
        $state = game_default_state((int)round(microtime(true) * 1000));
    }
    // migration douce des parties créées avant le mode action + mot
    if (!isset($state['settings']) || !is_array($state['settings'])) $state['settings'] = array('registrationMinutes' => 10, 'mode' => 'classique');
    if (!isset($state['settings']['mode'])) $state['settings']['mode'] = 'classique';
    if (!isset($state['words']) || !is_array($state['words']) || count($state['words']) === 0) $state['words'] = killer_default_words();
    $error = null;
    $result = null;
    try {
        $result = $fn($state);
    } catch (GameError $e) {
        $error = $e;
    } catch (Throwable $e) {
        $error = $e;
    }
    $json = json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (is_string($json)) {
        rewind($fh);
        ftruncate($fh, 0);
        fwrite($fh, $json);
        fflush($fh);
    }
    flock($fh, LOCK_UN);
    fclose($fh);
    if ($error instanceof GameError) killer_fail($error->errCode, $error->getMessage(), $error->http);
    if ($error !== null) {
        error_log('KILLER: ' . $error->getMessage() . ' @ ' . $error->getFile() . ':' . $error->getLine());
        killer_fail('SERVER', "Erreur interne du serveur.", 500);
    }
    return $result;
}

// ---------- répartition des actions ----------
$rawBody = file_get_contents('php://input');
$msg = json_decode($rawBody === false ? '' : $rawBody, true);
if (!is_array($msg)) killer_fail('BAD_JSON', "Requête illisible.", 400);
$action = isset($msg['action']) && is_string($msg['action']) ? $msg['action'] : '';
$now = (int)round(microtime(true) * 1000);

switch ($action) {

    case 'sync':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            game_tick($state, $now);
            $view = null;
            $gone = false;
            if (isset($msg['playerId']) && is_string($msg['playerId']) && $msg['playerId'] !== '') {
                $pi = game_player_index($state, $msg['playerId']);
                if ($pi !== null) $view = game_view($state, $pi, $now); else $gone = true;
            }
            return array('ok' => true, 'pub' => game_pub_state($state, $now), 'view' => $view, 'gone' => $gone);
        });
        killer_send(200, $out);
        break;

    case 'join':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            $p = game_join($state, isset($msg['name']) ? $msg['name'] : '', $now);
            $pi = game_player_index($state, $p['id']);
            return array('ok' => true, 'playerId' => $p['id'], 'pub' => game_pub_state($state, $now), 'view' => game_view($state, $pi, $now));
        });
        killer_send(200, $out);
        break;

    case 'me':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            game_tick($state, $now);
            $ref = null;
            if (isset($msg['playerId']) && $msg['playerId'] !== null && $msg['playerId'] !== '') $ref = $msg['playerId'];
            elseif (isset($msg['name'])) $ref = $msg['name'];
            $pi = game_player_index($state, $ref);
            if ($pi === null) throw new GameError('PLAYER_NOT_FOUND', "Aucun joueur inscrit avec ce prénom.", 404);
            return array('ok' => true, 'playerId' => $state['players'][$pi]['id'], 'pub' => game_pub_state($state, $now), 'view' => game_view($state, $pi, $now));
        });
        killer_send(200, $out);
        break;

    case 'kill':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            $args = array(
                'playerId' => isset($msg['playerId']) ? $msg['playerId'] : null,
                'victimId' => isset($msg['victimId']) ? $msg['victimId'] : null,
                'victimName' => isset($msg['victimName']) ? $msg['victimName'] : null,
                'word' => isset($msg['word']) ? $msg['word'] : null
            );
            $r = game_kill($state, $args, $now);
            return array('ok' => true, 'pub' => game_pub_state($state, $now), 'view' => $r['view'],
                'result' => array('outcome' => $r['outcome'], 'bonus' => $r['bonus'], 'word' => $r['word'], 'victimName' => $r['victimName']));
        });
        killer_send(200, $out);
        break;

    case 'admin_sync':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            game_tick($state, $now);
            return array('ok' => true, 'admin' => game_admin_state($state, $now));
        });
        killer_send(200, $out);
        break;

    case 'admin_launch':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            game_launch($state, $now);
            return array('ok' => true, 'admin' => game_admin_state($state, $now));
        });
        killer_send(200, $out);
        break;

    case 'admin_extend':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            game_extend($state, isset($msg['minutes']) ? $msg['minutes'] : null, $now);
            return array('ok' => true, 'admin' => game_admin_state($state, $now));
        });
        killer_send(200, $out);
        break;

    case 'admin_deadline':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            $dl = game_set_deadline($state, isset($msg['at']) ? $msg['at'] : null, $now);
            return array('ok' => true, 'admin' => game_admin_state($state, $now), 'deadline' => $dl);
        });
        killer_send(200, $out);
        break;

    case 'admin_deadline':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            $dl = game_set_deadline($state, isset($msg['at']) ? $msg['at'] : null, $now);
            return array('ok' => true, 'admin' => game_admin_state($state, $now), 'deadline' => $dl);
        });
        killer_send(200, $out);
        break;

    case 'admin_reset':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            $state = game_reset($state, $now, array_key_exists('minutes', $msg) ? $msg['minutes'] : null, array_key_exists('mode', $msg) ? $msg['mode'] : null);
            return array('ok' => true, 'admin' => game_admin_state($state, $now));
        });
        killer_send(200, $out);
        break;

    case 'admin_undo':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            game_undo_last($state, $now);
            return array('ok' => true, 'admin' => game_admin_state($state, $now));
        });
        killer_send(200, $out);
        break;

    case 'admin_remove':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            game_remove_player($state, isset($msg['playerId']) ? $msg['playerId'] : '', $now);
            return array('ok' => true, 'admin' => game_admin_state($state, $now));
        });
        killer_send(200, $out);
        break;

    case 'admin_pool':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            game_set_pool($state, isset($msg['pool']) ? $msg['pool'] : null);
            return array('ok' => true, 'admin' => game_admin_state($state, $now));
        });
        killer_send(200, $out);
        break;

    case 'admin_words':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            game_set_words($state, isset($msg['words']) ? $msg['words'] : null);
            return array('ok' => true, 'admin' => game_admin_state($state, $now));
        });
        killer_send(200, $out);
        break;

    case 'admin_kill':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            $args = array(
                'playerId' => isset($msg['killerId']) ? $msg['killerId'] : null,
                'victimId' => isset($msg['victimId']) ? $msg['victimId'] : null,
                'word' => isset($msg['word']) ? $msg['word'] : null
            );
            $r = game_kill($state, $args, $now);
            return array('ok' => true, 'admin' => game_admin_state($state, $now),
                'result' => array('outcome' => $r['outcome'], 'bonus' => $r['bonus'], 'word' => $r['word'], 'victimName' => $r['victimName']));
        });
        killer_send(200, $out);
        break;

    case 'admin_end':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            game_end($state, $now);
            return array('ok' => true, 'admin' => game_admin_state($state, $now));
        });
        killer_send(200, $out);
        break;

    default:
        killer_fail('UNKNOWN_ACTION', "Action inconnue.", 404);
}
