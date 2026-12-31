<?php
// KILLER — API JSON (version PHP pour hébergement mutualisé type o2switch).
// Une seule porte d'entrée : api.php, en POST JSON { "action": "...", ... }.
// Les données tiennent dans une base MySQL / MariaDB (table killer_etat, une ligne JSON), via PDO.
// Chaque requête ouvre une transaction, verrouille la ligne (SELECT ... FOR UPDATE), puis la réécrit.

require __DIR__ . '/lib/game.php';
require __DIR__ . '/lib/db.php';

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

// ---------- session joueur : cookie HttpOnly ----------
function killer_session_token()
{
    return (isset($_COOKIE['killer_sid']) && is_string($_COOKIE['killer_sid'])) ? $_COOKIE['killer_sid'] : '';
}

// Cookie limité au dossier de l'application (ex. /killer/).
function killer_session_path()
{
    $dir = str_replace('\\', '/', dirname(isset($_SERVER['SCRIPT_NAME']) ? $_SERVER['SCRIPT_NAME'] : '/'));
    return rtrim($dir, '/') . '/';
}

function killer_session_secure()
{
    return (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off')
        || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower((string)$_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https');
}

// Pose le cookie de session (12 h) : HttpOnly, SameSite=Lax, Secure si HTTPS.
function killer_set_session_cookie($sid)
{
    if (headers_sent()) return;
    setcookie('killer_sid', $sid, array(
        'expires' => time() + 12 * 3600, 'path' => killer_session_path(), 'httponly' => true,
        'samesite' => 'Lax', 'secure' => killer_session_secure()
    ));
}

function killer_clear_session_cookie()
{
    if (headers_sent()) return;
    setcookie('killer_sid', '', array(
        'expires' => time() - 3600, 'path' => killer_session_path(), 'httponly' => true,
        'samesite' => 'Lax', 'secure' => killer_session_secure()
    ));
}

// Message renvoyé quand l'appareil (téléphone + navigateur) n'est pas celui de l'inscription.
function killer_client_refusal($mm)
{
    return "Appareil différent de celui de l'inscription (" . $mm['expected'] . "). Reprends la partie depuis le même téléphone et le même navigateur, ou demande à l'animateur. Appareil vu maintenant : " . $mm['seen'] . ".";
}

function killer_state_ok($state)
{
    return is_array($state) && isset($state['v']) && $state['v'] === 1
        && isset($state['phase']) && isset($state['deadline'])
        && isset($state['players']) && is_array($state['players'])
        && isset($state['pool']) && is_array($state['pool']);
}

// Exécute $fn(&$state) dans une transaction MySQL : la ligne d'état est verrouillée
// (SELECT ... FOR UPDATE), l'état est réécrit si tout s'est bien passé, annulé sinon.
function killer_with_state($fn)
{
    $t = killer_table_etat();
    $pdo = null;
    try {
        $pdo = killer_pdo();
        killer_db_install(); // CREATE TABLE IF NOT EXISTS : crée la table au premier appel
    } catch (KillerDbError $e) {
        killer_fail($e->errCode, $e->getMessage(), 500);
    } catch (Throwable $e) {
        killer_db_detail($e->getMessage());
        error_log('KILLER DB install: ' . $e->getMessage());
        killer_fail('DB', "Base de données indisponible : vérifiez la rubrique db de config.php puis ouvrez install.php.", 500);
    }
    $error = null;
    $result = null;
    try {
        $pdo->beginTransaction();
        $st = $pdo->query("SELECT `etat` FROM `{$t}` WHERE `id` = 1 FOR UPDATE");
        $row = $st->fetch();
        $raw = (is_array($row) && isset($row['etat'])) ? $row['etat'] : null;
        $state = (is_string($raw) && $raw !== '') ? json_decode($raw, true) : null;
        if (!killer_state_ok($state)) $state = game_default_state((int)round(microtime(true) * 1000));
        // migration douce des parties créées avant le mode action + mot
        if (!isset($state['settings']) || !is_array($state['settings'])) $state['settings'] = array('registrationMinutes' => 10, 'mode' => 'classique');
        if (!isset($state['settings']['mode'])) $state['settings']['mode'] = 'classique';
        if (!isset($state['settings']['session'])) $state['settings']['session'] = 'cookie';
        if (!isset($state['settings']['victim'])) $state['settings']['victim'] = false;
        if (!isset($state['words']) || !is_array($state['words']) || count($state['words']) === 0) $state['words'] = killer_default_words();
        try {
            $result = $fn($state);
        } catch (GameError $e) {
            $error = $e;
        } catch (Throwable $e) {
            $error = $e;
        }
        if ($error !== null) {
            $pdo->rollBack();
        } else {
            $json = json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            if (!is_string($json)) throw new RuntimeException('État non encodable en JSON.');
            $q = $pdo->prepare("INSERT INTO `{$t}` (`id`, `etat`, `maj_at`) VALUES (1, :e, :m) ON DUPLICATE KEY UPDATE `etat` = VALUES(`etat`), `maj_at` = VALUES(`maj_at`)");
            $q->execute(array(':e' => $json, ':m' => date('Y-m-d H:i:s')));
            $pdo->commit();
        }
    } catch (Throwable $e) {
        if ($pdo instanceof PDO && $pdo->inTransaction()) $pdo->rollBack();
        killer_db_detail($e->getMessage());
        error_log('KILLER DB: ' . $e->getMessage());
        killer_fail('DB', "Erreur de la base de données. Réessayez dans un instant.", 500);
    }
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
            $alert = null;
            if (game_session_mode($state) === 'libre') {
                // Mode sans cookie : le joueur s'identifie par l'identifiant gardé sur son appareil.
                $ref = isset($msg['playerId']) && is_string($msg['playerId']) ? $msg['playerId'] : '';
                if ($ref !== '') {
                    $pi = game_player_index($state, $ref);
                    if ($pi !== null) {
                        $mm = game_client_check($state, $pi, $now, 'sync sans cookie');
                        if ($mm === null) $view = game_view($state, $pi, $now); else $alert = killer_client_refusal($mm);
                    } else $gone = true;
                }
            } else {
                // Le cookie de session seul identifie le joueur (jamais un playerId envoyé par le client).
                $tok = killer_session_token();
                if ($tok !== '') {
                    $pi = game_player_index_by_token($state, $tok);
                    if ($pi !== null) {
                        $mm = game_client_check($state, $pi, $now, 'sync cookie');
                        if ($mm === null) $view = game_view($state, $pi, $now); else $alert = killer_client_refusal($mm);
                    } else { $gone = true; killer_clear_session_cookie(); }
                }
            }
            return array('ok' => true, 'pub' => game_pub_state($state, $now), 'view' => $view, 'gone' => $gone, 'alert' => $alert);
        });
        killer_send(200, $out);
        break;

    case 'join':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            $p = game_join($state, isset($msg['name']) ? $msg['name'] : '', $now);
            $pi = game_player_index($state, $p['id']);
            if (game_session_mode($state) === 'cookie') killer_set_session_cookie($p['sid']);
            return array('ok' => true, 'playerId' => $p['id'], 'emoji' => $p['emoji'], 'pub' => game_pub_state($state, $now), 'view' => game_view($state, $pi, $now));
        });
        killer_send(200, $out);
        break;

    case 'me':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            game_tick($state, $now);
            if (game_session_mode($state) === 'libre') {
                // Mode sans cookie : on retrouve sa partie avec le prénom de l'inscription (ou l'identifiant gardé).
                $ref = '';
                if (isset($msg['name']) && is_string($msg['name']) && trim($msg['name']) !== '') $ref = $msg['name'];
                elseif (isset($msg['playerId']) && is_string($msg['playerId'])) $ref = $msg['playerId'];
                if ($ref === '') throw new GameError('NAME_EMPTY', "Entre ton prénom.", 400);
                $pi = game_player_index($state, $ref);
                if ($pi === null) throw new GameError('PLAYER_NOT_FOUND', "Aucun joueur inscrit avec ce prénom.", 404);
                $mm = game_client_check($state, $pi, $now, 'reprise par prénom');
                if ($mm !== null) {
                    return array('ok' => false, 'error' => array('code' => 'CLIENT_MISMATCH', 'message' => killer_client_refusal($mm)), 'logged' => true);
                }
            } else {
                // La session seule fait foi : plus d'entrée dans la partie par simple saisie d'un prénom.
                $pi = game_player_index_by_token($state, killer_session_token());
                if ($pi === null) {
                    // Tentative avec le prénom d'un joueur existant depuis un autre appareil : signalée à l'animateur.
                    if (isset($msg['name']) && is_string($msg['name']) && trim($msg['name']) !== '') {
                        $ni = game_player_index($state, $msg['name']);
                        if ($ni !== null) {
                            $mm = game_client_check($state, $ni, $now, 'tentative par prénom');
                            if ($mm !== null) {
                                return array('ok' => false, 'error' => array('code' => 'CLIENT_MISMATCH', 'message' => killer_client_refusal($mm)), 'logged' => true);
                            }
                        }
                    }
                    if (killer_session_token() !== '') killer_clear_session_cookie();
                    throw new GameError('SESSION', "Session introuvable : utilise le même téléphone que celui de ton inscription.", 401);
                }
                $mm = game_client_check($state, $pi, $now, 'session cookie');
                if ($mm !== null) {
                    return array('ok' => false, 'error' => array('code' => 'CLIENT_MISMATCH', 'message' => killer_client_refusal($mm)), 'logged' => true);
                }
            }
            return array('ok' => true, 'playerId' => $state['players'][$pi]['id'], 'pub' => game_pub_state($state, $now), 'view' => game_view($state, $pi, $now));
        });
        if (is_array($out) && !empty($out['logged'])) { unset($out['logged']); killer_send(403, $out); }
        killer_send(200, $out);
        break;

    case 'kill':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            if (game_session_mode($state) === 'libre') {
                $pi = game_player_index($state, isset($msg['playerId']) ? $msg['playerId'] : null);
                if ($pi === null) throw new GameError('SESSION', "Joueur introuvable : reprends ta partie avec ton prénom.", 401);
            } else {
                $pi = game_player_index_by_token($state, killer_session_token());
                if ($pi === null) throw new GameError('SESSION', "Session introuvable : utilise le même téléphone que celui de ton inscription.", 401);
            }
            $mm = game_client_check($state, $pi, $now, 'élimination');
            if ($mm !== null) {
                return array('ok' => false, 'error' => array('code' => 'CLIENT_MISMATCH', 'message' => killer_client_refusal($mm)), 'logged' => true);
            }
            $args = array(
                'playerId' => $state['players'][$pi]['id'],
                'victimId' => isset($msg['victimId']) ? $msg['victimId'] : null,
                'victimName' => isset($msg['victimName']) ? $msg['victimName'] : null,
                'word' => isset($msg['word']) ? $msg['word'] : null
            );
            $r = game_kill($state, $args, $now);
            return array('ok' => true, 'pub' => game_pub_state($state, $now), 'view' => $r['view'],
                'result' => array('outcome' => $r['outcome'], 'bonus' => $r['bonus'], 'word' => $r['word'], 'victimName' => $r['victimName']));
        });
        if (is_array($out) && !empty($out['logged'])) { unset($out['logged']); killer_send(403, $out); }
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

    case 'admin_reset':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            $state = game_reset($state, $now, array_key_exists('minutes', $msg) ? $msg['minutes'] : null, array_key_exists('mode', $msg) ? $msg['mode'] : null, array_key_exists('session', $msg) ? $msg['session'] : null, array_key_exists('victim', $msg) ? (bool)$msg['victim'] : null);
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

    case 'admin_mission':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            $wd = array_key_exists('word', $msg) ? $msg['word'] : null;
            $r = game_set_mission($state, isset($msg['playerId']) ? $msg['playerId'] : null, isset($msg['mission']) ? $msg['mission'] : null, $wd, $now);
            return array('ok' => true, 'admin' => game_admin_state($state, $now), 'mission' => $r);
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

    case 'accuse':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            if (game_session_mode($state) === 'libre') {
                $pi = game_player_index($state, isset($msg['playerId']) ? $msg['playerId'] : null);
                if ($pi === null) throw new GameError('SESSION', "Joueur introuvable : reprends ta partie avec ton prénom.", 401);
            } else {
                $pi = game_player_index_by_token($state, killer_session_token());
                if ($pi === null) throw new GameError('SESSION', "Session introuvable : utilise le même téléphone que celui de ton inscription.", 401);
            }
            $mm = game_client_check($state, $pi, $now, 'accusation');
            if ($mm !== null) {
                return array('ok' => false, 'error' => array('code' => 'CLIENT_MISMATCH', 'message' => killer_client_refusal($mm)), 'logged' => true);
            }
            $args = array(
                'playerId' => $state['players'][$pi]['id'],
                'suspectId' => isset($msg['suspectId']) ? $msg['suspectId'] : null,
                'suspectName' => isset($msg['suspectName']) ? $msg['suspectName'] : null,
                'reason' => isset($msg['reason']) ? $msg['reason'] : null
            );
            $r = game_accuse_submit($state, $args, $now);
            return array('ok' => true, 'pub' => game_pub_state($state, $now), 'view' => $r['view'], 'result' => array('suspectName' => $r['suspectName']));
        });
        if (is_array($out) && !empty($out['logged'])) { unset($out['logged']); killer_send(403, $out); }
        killer_send(200, $out);
        break;

    case 'admin_accuse':
        $out = killer_with_state(function (&$state) use ($msg, $now) {
            killer_require_admin($msg);
            $args = array(
                'victimId' => isset($msg['victimId']) ? $msg['victimId'] : null,
                'decision' => isset($msg['decision']) ? $msg['decision'] : 'validate'
            );
            $r = game_accuse_review($state, $args, $now);
            return array('ok' => true, 'admin' => game_admin_state($state, $now), 'result' => $r);
        });
        killer_send(200, $out);
        break;

    default:
        killer_fail('UNKNOWN_ACTION', "Action inconnue.", 404);
}
