<?php
// KILLER — installation et diagnostic de la base de données.
// 1. Renseignez la rubrique db de config.php (nom de la base, utilisateur, mot de passe).
// 2. Ouvrez cette page dans votre navigateur et saisissez le code animateur : la table est créée.
// 3. SUPPRIMEZ install.php une fois la table prête (elle se crée aussi seule au premier appel de api.php).

require __DIR__ . '/lib/db.php';

$cli = (PHP_SAPI === 'cli');
if (!$cli) {
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
}

function ki_h($s)
{
    return htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
}

function ki_admin_code()
{
    $cfg = killer_config();
    return (isset($cfg['adminCode']) && is_string($cfg['adminCode']) && strlen($cfg['adminCode']) >= 3) ? $cfg['adminCode'] : '';
}

$c = killer_db_config();
$run = false;
$authError = '';

if ($cli) {
    $run = true;
} elseif (isset($_SERVER['REQUEST_METHOD']) && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $code = isset($_POST['code']) && is_string($_POST['code']) ? $_POST['code'] : '';
    $real = ki_admin_code();
    if ($real === '' || !hash_equals($real, $code)) $authError = "Code animateur incorrect.";
    else $run = true;
}

$checks = array();
$checks[] = array(PHP_VERSION_ID >= 70400, 'Version de PHP', PHP_VERSION . ' — 7.4 minimum, 8.1 ou plus recommandé');
$checks[] = array(extension_loaded('pdo'), 'Extension PDO', extension_loaded('pdo') ? 'chargée' : 'absente');
$checks[] = array(extension_loaded('pdo_mysql'), 'Extension pdo_mysql', extension_loaded('pdo_mysql') ? 'chargée' : 'absente — activez-la dans cPanel');
$confOk = ($c['name'] !== '' && $c['user'] !== '');
$checks[] = array($confOk, 'Rubrique db de config.php', $confOk
    ? ('base ' . $c['name'] . ' sur ' . $c['host'] . ':' . $c['port'] . ', utilisateur ' . $c['user'] . ', préfixe ' . $c['prefix'])
    : 'incomplète : renseignez name, user et pass dans config.php');

$pdo = null;
if ($confOk && extension_loaded('pdo_mysql')) {
    try {
        $pdo = killer_pdo();
        $checks[] = array(true, 'Connexion MySQL', 'OK');
    } catch (KillerDbError $e) {
        $detail = killer_db_detail();
        $checks[] = array(false, 'Connexion MySQL', $e->getMessage() . ($detail !== '' ? ' [' . $detail . ']' : ''));
    } catch (Throwable $e) {
        $checks[] = array(false, 'Connexion MySQL', $e->getMessage());
    }
}

$created = false;
$tableExists = false;
if ($pdo !== null) {
    try {
        $tableExists = killer_db_installed();
        $checks[] = array($tableExists, 'Table ' . killer_table_etat(), $tableExists ? 'présente' : 'absente');
        if ($run) {
            killer_db_install();
            $created = killer_db_installed();
            $checks[] = array($created, 'Création de la table', $created ? 'OK — la table ' . killer_table_etat() . ' est prête' : 'échec de la création');
        }
    } catch (Throwable $e) {
        $detail = killer_db_detail();
        $checks[] = array(false, 'Table ' . killer_table_etat(), $e->getMessage() . ($detail !== '' ? ' [' . $detail . ']' : ''));
    }
}

$allOk = true;
foreach ($checks as $ch) {
    if (!$ch[0]) $allOk = false;
}

if ($cli) {
    foreach ($checks as $ch) echo ($ch[0] ? '[OK]   ' : '[ECHEC] ') . $ch[1] . ' : ' . $ch[2] . "\n";
    exit($allOk ? 0 : 1);
}

$ready = $allOk && ($tableExists || $created);
$msg = '';
if ($authError !== '') $msg = '<div class="box bad">' . ki_h($authError) . '</div>';
elseif ($ready && $run) $msg = '<div class="box good">Base de données prête. Vous pouvez fermer cette page et <strong>supprimer install.php</strong> de votre hébergement.</div>';
elseif ($ready) $msg = '<div class="box good">La table existe déjà : rien à faire. Vous pouvez <strong>supprimer install.php</strong>.</div>';
elseif ($run) $msg = '<div class="box bad">Un point bloque encore la création : corrigez-le ci-dessous puis rechargez cette page.</div>';
?>
<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>KILLER — installation de la base de données</title>
<style>
  body{margin:0;padding:24px 16px;background:#12101a;color:#f2eef8;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  main{max-width:680px;margin:0 auto}
  h1{font-size:1.5rem;margin:0 0 4px}
  p{color:#c9c1d8}
  code{background:#241f33;padding:1px 6px;border-radius:5px;font-size:.92em}
  .box{margin:16px 0;padding:12px 14px;border-radius:10px;font-weight:600}
  .good{background:#123a2b;color:#9ff0c8;border:1px solid #1f6b4c}
  .bad{background:#3d1620;color:#ffc2cf;border:1px solid #7a2a3c}
  table{width:100%;border-collapse:collapse;margin:14px 0;background:#1a1626;border-radius:10px;overflow:hidden}
  td{padding:10px 12px;border-bottom:1px solid #2b2540;vertical-align:top}
  td:first-child{width:28px;text-align:center}
  td:nth-child(2){font-weight:600;white-space:nowrap}
  .ok{color:#6fe3a8}.ko{color:#ff8fa3}
  form{margin:16px 0;display:flex;gap:8px;flex-wrap:wrap}
  input[type=password]{flex:1;min-width:180px;padding:12px;border-radius:10px;border:1px solid #3b3452;background:#1a1626;color:#fff;font-size:1rem}
  button{padding:12px 18px;border:0;border-radius:10px;background:#ff4d79;color:#fff;font-weight:700;font-size:1rem}
  small{color:#8f86a3}
</style>
</head>
<body>
<main>
  <h1>KILLER — base de données</h1>
  <p>Installation et diagnostic de la base MySQL / MariaDB du jeu. Ce fichier est à supprimer ensuite.</p>
  <?php echo $msg; ?>
  <table>
    <?php foreach ($checks as $ch) { ?>
    <tr>
      <td class="<?php echo $ch[0] ? 'ok' : 'ko'; ?>"><?php echo $ch[0] ? '✔' : '✘'; ?></td>
      <td><?php echo ki_h($ch[1]); ?></td>
      <td><?php echo ki_h($ch[2]); ?></td>
    </tr>
    <?php } ?>
  </table>
  <?php if (!$ready) { ?>
  <form method="post" action="install.php" autocomplete="off">
    <input type="password" name="code" inputmode="numeric" placeholder="Code animateur" aria-label="Code animateur" required>
    <button type="submit">Créer la table</button>
  </form>
  <?php } ?>
  <p><small>La table <code><?php echo ki_h(killer_table_etat()); ?></code> contient une seule ligne (id = 1) : l'état complet de la partie en JSON. Elle est aussi créée automatiquement au premier appel de l'API.</small></p>
</main>
</body>
</html>
