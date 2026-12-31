'use strict';
/* KILLER — espace animateur (vanilla JS, sans dépendance) */
(function () {
  var app = document.getElementById('app');
  var SS_CODE = 'killer.adminCode';
  var code = '';
  try { code = sessionStorage.getItem(SS_CODE) || ''; } catch (e) {}
  var adm = null;
  var offset = 0;
  var error = '';
  var online = true;
  var connDown = false;   // serveur injoignable : message explicite au lieu d'un « Chargement… » sans fin
  var pollTick = 0;
  var lastKey = null;
  var poolDirty = false;
  var wordsDirty = false;
  var busy = false;
  var knocked = false;
  var codeDraft = '';
  var resetOpen = false;   // panneau « Nouvelle partie » (sans boîtes de dialogue)
  var missionEdit = null;  // mission d'un joueur en cours de modification : { id, text, word }
  var swReg = null;

  function notifStatus() {
    try { return (typeof Notification !== 'undefined') ? Notification.permission : 'unsupported'; } catch (e) { return 'unsupported'; }
  }
  function sendNotify(title, body, tag) {
    if (notifStatus() !== 'granted') return;
    try {
      if (swReg && swReg.showNotification) { swReg.showNotification(title, { body: body, tag: tag || 'killer-admin', renotify: true }).catch(function () {}); return; }
      new Notification(title, { body: body, tag: tag || 'killer-admin' });
    } catch (e) {}
  }
  function askNotify() {
    if (notifStatus() === 'unsupported') { error = 'Notifications non prises en charge par ce navigateur.'; render(true); return; }
    if (notifStatus() === 'granted') { sendNotify('🔔 Notifications animateur activées', 'Tu recevras les accusations et éliminations.', 'killer-admin-test'); render(true); return; }
    try {
      var pr = Notification.requestPermission();
      if (pr && pr.then) pr.then(function () { error = notifStatus() === 'granted' ? '' : 'Notifications refusées : autorise-les dans les réglages du navigateur.'; render(true); });
    } catch (e) {}
  }
  function checkAdminNotif(old, nu) {
    if (!old || !nu) return;
    var oldP = {};
    (old.players || []).forEach(function (p) { oldP[p.id] = p; });
    var newAcc = (nu.players || []).filter(function (p) {
      var o = oldP[p.id];
      return p.accuse && p.accuse.status === 'waiting' && (!o || !o.accuse || o.accuse.status !== 'waiting');
    });
    if (newAcc.length) {
      var a = newAcc[0].accuse || {};
      sendNotify('🕵️ Accusation à valider', newAcc[0].name + ' accuse ' + (a.suspectName || '?') + '. Ouvre l\'espace animateur pour valider ou refuser la justification.', 'killer-admin-acc');
    }
    var justDead = (nu.players || []).filter(function (p) { var o = oldP[p.id]; return o && o.alive && !p.alive; });
    if (justDead.length) sendNotify('☠️ Joueur éliminé', justDead.map(function (p) { return p.name; }).join(', ') + ' vient d\'être éliminé(e).', 'killer-admin-dead');
    var alerts = (nu.history || []).filter(function (h) { return h && h.type === 'alerte_appareil'; }).length;
    var oldAlerts = (old.history || []).filter(function (h) { return h && h.type === 'alerte_appareil'; }).length;
    if (alerts > oldAlerts) sendNotify('⚠️ Alerte appareil', 'Une tentative depuis un autre appareil a été signalée.', 'killer-admin-device');
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // Emoji d'un joueur à partir de son prénom (repère visuel dans les listes).
  function admEmoji(name) {
    if (!adm || !adm.players || !name) return '';
    var r = adm.players.find(function (x) { return x.name === name; });
    return r && r.emoji ? r.emoji : '';
  }
  function serverNow() { return Date.now() + offset; }
  function fmtTime(ms) {
    var t = Math.max(0, Math.ceil(ms / 1000));
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    function p2(n) { return n < 10 ? '0' + n : '' + n; }
    return h > 0 ? h + ':' + p2(m) + ':' + p2(s) : p2(m) + ':' + p2(s);
  }
  function fmtClock(ms) {
    var d = new Date(ms);
    function p2(n) { return n < 10 ? '0' + n : '' + n; }
    return p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  // « aujourd'hui à 20:00 » ou « le 01/01 à 00:15 » selon le jour local de l'appareil.
  function fmtDayTime(ms) {
    var d = new Date(ms), t = new Date(serverNow());
    function p2(n) { return n < 10 ? '0' + n : '' + n; }
    var sameDay = d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate();
    return (sameDay ? "aujourd'hui" : 'le ' + p2(d.getDate()) + '/' + p2(d.getMonth() + 1)) + ' à ' + fmtClock(ms);
  }
  // Adresse de l'écran joueurs (dossier de la page animateur) et QR code associé.
  function appUrl() {
    try { return new URL('./', location.href).href; } catch (e) { return ''; }
  }
  function paintQr() {
    var box = document.getElementById('qr-box');
    if (!box) return;
    var url = appUrl();
    if (!url || typeof qrcode === 'undefined') {
      box.innerHTML = url ? '<p class="hint">QR code indisponible : partage le lien ci-dessous.</p>' : '<p class="hint">Adresse de l\'application non détectée.</p>';
      return;
    }
    try {
      var qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 3, scalable: true });
    } catch (e) {
      box.innerHTML = '<p class="hint">QR code indisponible : partage le lien ci-dessous.</p>';
    }
  }

  function api(action, payload) {
    var body = Object.assign({ action: action, code: code }, payload || {});
    return fetch('api.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (res) { return res.json().catch(function () { return null; }); })
      .then(function (data) {
        if (!data || !data.ok) {
          var err = new Error((data && data.error && data.error.message) || 'Le serveur ne répond pas correctement.');
          err.code = data && data.error && data.error.code;
          throw err;
        }
        return data;
      });
  }

  function call(action, payload) {
    return api(action, payload).then(function (data) {
      if (data.admin) { offset = data.admin.now - Date.now(); adm = data.admin; }
      error = '';
      return data;
    }).catch(function (e) {
      if (e.code === 'BAD_CODE') { try { sessionStorage.removeItem(SS_CODE); } catch (x) {} code = ''; adm = null; }
      error = e.message;
      return null;
    });
  }
  function run(p) { busy = true; p.then(function () { busy = false; render(true); }); }

  function sync() {
    if (!code) return Promise.resolve();
    return api('admin_sync', {}).then(function (data) {
      var oldAdm = adm;
      offset = data.admin.now - Date.now();
      adm = data.admin;
      checkAdminNotif(oldAdm, adm);
      online = true;
      connDown = false;
    }).catch(function (e) {
      if (e.code === 'BAD_CODE') {
        try { sessionStorage.removeItem(SS_CODE); } catch (x) {}
        code = ''; adm = null; error = 'Code administrateur incorrect.';
      } else { online = false; connDown = true; }
    }).then(function () { render(); });
  }

  // ---------- rendu ----------
  function screenLogin() {
    return '<header class="top"><div class="brand"><span class="brand-knife">🔪</span> KILLER <span class="adm-tag">animateur</span></div><a class="adm-link" href="./">Écran joueurs</a></header>'
      + '<section class="hero-wrap small"><h1 class="hero">Admin</h1></section>'
      + (error ? '<div class="flash bad">' + esc(error) + '</div>' : '')
      + '<div class="card"><div class="label">Accès animateur</div>'
      + '<p class="hint">Saisis le code administrateur affiché au démarrage du serveur (et enregistré dans <code>config.json</code>).</p>'
      + '<input id="code-input" class="input" type="password" autocomplete="off" placeholder="Code administrateur" value="' + esc(codeDraft) + '">'
      + '<button class="btn primary" data-act="login">Entrer</button></div>';
  }

  function dashboard() {
    var phaseLabel = { inscription: 'Inscriptions en cours', jeu: 'Partie en cours', fini: 'Partie terminée' }[adm.phase] || adm.phase;
    var alive = adm.players.filter(function (p) { return p.alive; });
    var modeMot = !!(adm.settings && adm.settings.mode === 'mot');
    var modeLibre = !!(adm.settings && adm.settings.session === 'libre');
    var modeVictim = !!(adm.settings && adm.settings.victim);
    var html = '<header class="top"><div class="brand"><span class="brand-knife">🔪</span> KILLER <span class="adm-tag">animateur</span></div><a class="adm-link" href="./">Écran joueurs</a></header>';
    html += error ? '<div class="flash bad">' + esc(error) + '</div>' : '';

    html += '<div class="card adm-status"><div><span class="pill ' + adm.phase + '">' + phaseLabel + '</span></div>'
      + '<div class="adm-facts"><strong>' + adm.players.length + '</strong> ' + (adm.players.length > 1 ? 'joueurs' : 'joueur') + ' · <strong>' + alive.length + '</strong> en vie · <span class="mode-pill">' + (modeMot ? '🎯 mode action + mot' : '🎯 mode classique') + '</span> ' + (modeVictim ? '<span class="mode-pill">🕵️ mode victime</span> ' : '') + '<span class="mode-pill">' + (modeLibre ? '🔓 sans cookie' : '🍪 session cookie') + '</span></div>';
    if (adm.phase === 'inscription') html += '<div class="countdown small" id="adm-countdown">' + fmtTime(adm.deadline - serverNow()) + '</div>'
      + '<div class="start-at">Début de la partie : ' + esc(fmtDayTime(adm.deadline)) + '</div>';
    html += '</div>';

    html += '<div class="card adm-actions"><div class="label">Actions</div><div class="row">';
    if (adm.phase === 'inscription') {
      html += '<button class="btn primary sm" data-act="launch">Lancer maintenant</button>'
        + '<button class="btn ghost sm" data-act="extend" data-min="1">+1 min</button>'
        + '<button class="btn ghost sm" data-act="extend" data-min="5">+5 min</button>'
        + '<button class="btn ghost sm" data-act="extend" data-min="10">+10 min</button>'
        + '<button class="btn ghost sm" data-act="reset">Nouvelle partie…</button>';
    } else if (adm.phase === 'jeu') {
      html += '<button class="btn ghost sm" data-act="undo"' + (adm.canUndo ? '' : ' disabled') + '>Annuler la dernière élimination</button>'
        + '<button class="btn ghost sm" data-act="end">Terminer la partie</button>'
        + '<button class="btn ghost sm" data-act="reset">Nouvelle partie…</button>';
    } else {
      html += '<button class="btn primary sm" data-act="reset">Nouvelle partie…</button>'
        + '<button class="btn ghost sm" data-act="undo"' + (adm.canUndo ? '' : ' disabled') + '>Annuler la dernière élimination</button>';
    }
    html += '</div>';
    if (adm.phase === 'inscription') html += '<p class="hint">Le lancement est automatique quand le compte à rebours atteint zéro, à condition d\'avoir au moins ' + adm.minPlayers + ' joueurs.</p>';
    html += '</div>';

    var deviceAlerts = (adm.history || []).filter(function (h) { return h && h.type === 'alerte_appareil'; });
    if (deviceAlerts.length) {
      html += '<div class="card alert-card"><div class="label">⚠️ Alertes appareil · ' + deviceAlerts.length + '</div>';
      deviceAlerts.slice(-6).reverse().forEach(function (h) {
        var hh = new Date(h.at); var t = ('0' + hh.getHours()).slice(-2) + ':' + ('0' + hh.getMinutes()).slice(-2);
        html += '<p class="adm-note alert-line"><strong>' + esc(h.name) + '</strong> · ' + esc(h.what || 'tentative') + ' · attendu : ' + esc(h.expected || '?') + ' · vu : ' + esc(h.seen || '?') + ' · ' + t + '</p>';
      });
      html += '</div>';
    }

    if (notifStatus() === 'default') {
      html += '<div class="card notif-card"><p class="hint">🔔 Reçois une notification quand un joueur est éliminé, dépose une accusation ou qu\'une alerte appareil survient.</p><button class="btn ghost sm" data-act="notify">Activer les notifications</button></div>';
    }
    var waitingAcc = (adm.players || []).filter(function (p) { return p.accuse && p.accuse.status === 'waiting'; });
    if (waitingAcc.length) {
      html += '<div class="card accuse-admin-card"><div class="label">🕵️ Accusations à valider · ' + waitingAcc.length + '</div>';
      waitingAcc.forEach(function (p) {
        var a = p.accuse || {};
        html += '<div class="accuse-row"><p class="adm-note"><strong>' + esc(p.name) + '</strong> accuse <strong>' + esc(a.suspectName || '?') + '</strong> d\'être son assassin.</p>';
        html += '<p class="accuse-reason">« ' + esc(a.reason || '') + ' »</p>';
        html += '<p class="hint">Assassin réel (visible seulement par toi) : <strong>' + esc(p.assassinName || p.killedByName || '?') + '</strong>. L\'accusation est à valider par le maître du jeu : valide seulement si la justification est précise ; sinon refuse-la pour que ' + (p.alive ? 'le joueur' : 'la victime') + ' reformule.</p>';
        html += '<div class="row"><button class="btn primary sm" data-act="adminaccuse" data-victim="' + esc(p.id) + '" data-decision="validate">✅ Valider l\'accusation</button>';
        html += '<button class="btn ghost sm" data-act="adminaccuse" data-victim="' + esc(p.id) + '" data-decision="reject">❌ Refuser la justification (trop vague)</button></div></div>';
      });
      html += '</div>';
    }

    if (resetOpen) {
      var curMin = (adm.settings && adm.settings.registrationMinutes) || 10;
      var curMode = (adm.settings && adm.settings.mode) === 'mot' ? 'mot' : 'classique';
      var curSession = (adm.settings && adm.settings.session) === 'libre' ? 'libre' : 'cookie';
      html += '<div class="card reset-card"><div class="label">Nouvelle partie</div>'
        + '<p class="adm-note">Choisis la durée des inscriptions, le mode et la session des joueurs. Tous les joueurs, missions, points et l\'historique seront effacés.</p>'
        + '<div class="reset-grid">'
        + '<label class="reset-field"><span>Durée des inscriptions (minutes)</span><input id="reset-minutes" class="input" type="number" min="1" max="240" step="1" inputmode="numeric" value="' + esc(curMin) + '"></label>'
        + '<label class="reset-field"><span>Mode</span><select id="reset-mode" class="input select"><option value="classique"' + (curMode === 'classique' ? ' selected' : '') + '>Classique (missions seules)</option><option value="mot"' + (curMode === 'mot' ? ' selected' : '') + '>Action + mot</option></select></label>'
        + '<label class="reset-field"><span>Session des joueurs</span><select id="reset-session" class="input select"><option value="cookie"' + (curSession === 'cookie' ? ' selected' : '') + '>Cookie (même téléphone obligatoire)</option><option value="libre"' + (curSession === 'libre' ? ' selected' : '') + '>Sans cookie (reprise par prénom)</option></select></label>'
        + '</div><p class="adm-note">Accusation : pendant la partie, seul un joueur encore en vie peut désigner son assassin dans la liste des autres joueurs et joindre une explication (« il m\'a demandé de faire ce truc absurde… »). L\'accusation est toujours à valider par l\'animateur (MJ), qui valide ou refuse la justification si elle est trop vague. Bonne accusation : +2 points et l\'assassin est éliminé. Mauvaise accusation : l\'arme se retourne contre le joueur, il est éliminé et perd la partie.</p>'
        + '<div class="row"><button class="btn primary sm" data-act="reset-confirm">Confirmer la nouvelle partie</button>'
        + '<button class="btn ghost sm" data-act="reset-cancel">Annuler</button></div></div>';
    }

    var mp = missionEdit ? (adm.players || []).find(function (p) { return p.id === missionEdit.id; }) : null;
    if (missionEdit && mp && adm.phase === 'jeu' && mp.alive) {
      html += '<div class="card mission-edit-card"><div class="label">Modifier la mission de ' + esc(mp.name) + (modeMot ? ' et son mot' : '') + '</div>'
        + '<p class="adm-note">Seule la mission de ce joueur' + (modeMot ? ' et son mot à faire dire' : '') + ' changent : sa cible, ses points et les autres joueurs restent tels quels. Il verra le changement en rouvrant sa carte.</p>'
        + '<textarea id="mission-edit" class="input" spellcheck="false" maxlength="200">' + esc(missionEdit.text) + '</textarea>'
        + (modeMot ? '<label class="reset-field"><span>Mot à faire dire (bonus, +1 point)</span><input id="mission-edit-word" class="input" spellcheck="false" maxlength="80" value="' + esc(missionEdit.word) + '"></label>' : '')
        + '<div class="row"><button class="btn primary sm" data-act="mission-save">' + (modeMot ? 'Enregistrer la mission et le mot' : 'Enregistrer la mission') + '</button>'
        + '<button class="btn ghost sm" data-act="mission-cancel">Annuler</button></div></div>';
    }

    if (adm.phase === 'inscription') {
      html += '<div class="card schedule-card"><div class="label">Début programmé</div>'
        + '<p class="adm-note">Fixe l\'heure de lancement, par exemple 20:00. Les inscriptions restent ouvertes jusque-là ; à l\'heure dite, la partie démarre automatiquement dès ' + adm.minPlayers + ' joueurs inscrits. Une heure déjà passée est reportée au lendemain.</p>'
        + '<div class="row"><input id="start-time" class="input time-input" type="time" step="60" value="' + esc(fmtClock(adm.deadline)) + '">'
        + '<button class="btn primary sm" data-act="schedule">Programmer le début</button></div></div>';
    }

    html += '<div class="card"><div class="label">Joueurs · ' + adm.players.length + '</div>';
    if (!adm.players.length) {
      html += '<p class="hint">Aucun joueur inscrit pour l\'instant. Les joueurs ouvrent l\'adresse affichée dans la console du serveur (même Wi-Fi).</p>';
    } else {
      html += '<div class="table-scroll"><table class="adm-table"><thead><tr><th>Joueur</th><th>État</th>'
        + (adm.phase === 'inscription' ? '' : '<th>Cible</th><th>Mission</th>' + (modeMot ? '<th>Mot à faire dire</th>' : ''))
        + '<th>Appareil</th><th class="num">Pts</th><th>Éliminés</th><th></th></tr></thead><tbody>';
      adm.players.forEach(function (p) {
        html += '<tr><td><strong>' + (p.alive ? esc(p.emoji || '🙂') : '☠️') + ' ' + esc(p.name) + '</strong>' + (p.winner ? ' 🏆' : '') + '</td>'
          + '<td>' + (p.alive ? '<span class="alive">en vie</span>' : '<span class="dead">éliminé(e)' + (p.killedByName ? ' par ' + esc(p.killedByName) : '') + '</span>')
          + (p.lost ? '<div class="accuse-badge wrong">❌ accusation ratée · perd la partie</div>' : '')
          + (p.accuse ? (p.accuse.status === 'waiting' ? '<div class="accuse-badge waiting">🕵️ accusation à valider</div>' : (p.accuse.status === 'open' ? '<div class="accuse-badge open">accusation à venir</div>' : (p.accuse.status === 'correct' ? '<div class="accuse-badge correct">✅ accusation juste (+2)</div>' : (p.accuse.status === 'wrong' ? '<div class="accuse-badge wrong">❌ accusation ratée</div>' : '')))) : '') + '</td>';
        if (adm.phase !== 'inscription') {
          html += '<td>' + (p.alive ? esc(p.targetName ? (admEmoji(p.targetName) + ' ' + p.targetName) : '—') : '—') + '</td>'
            + '<td class="mission-cell">' + (p.alive ? esc(p.mission || '—') + (adm.phase === 'jeu' ? '<br><button class="btn ghost sm mission-edit-btn" data-act="mission-edit" data-id="' + esc(p.id) + '" title="Modifier la mission">✏️ Modifier</button>' : '') : '—') + '</td>'
            + (modeMot ? '<td class="word-cell">' + (p.alive ? esc(p.word || '—') : '—') + '</td>' : '');
        }
        html += '<td class="client-cell">' + esc(p.client || '—') + '</td>'
          + '<td class="num">' + p.points + '</td>'
          + '<td>' + (p.kills.length ? p.kills.map(function (k) { return esc(k.victimName) + (k.bonus ? ' ★' : '') + (k.word ? ' ✦' : ''); }).join(', ') : '—') + '</td>'
          + '<td>' + (adm.phase === 'inscription' ? '<button class="btn ghost sm" data-act="remove" data-id="' + p.id + '">Retirer</button>' : '') + '</td></tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</div>';

    if (adm.phase === 'jeu') {
      html += '<div class="card"><div class="label">Élimination manuelle</div><p class="adm-note">Si un joueur te signale une élimination sans pouvoir la déclarer lui-même, fais-le ici. Le jeu applique la même règle : cible actuelle uniquement, héritage de la mission, points.' + (modeMot ? ' En mode action + mot, tu peux préciser si le mot a été dit (+1 point).' : '') + '</p>';
      alive.forEach(function (p) {
        html += '<div class="killrow"><div><span class="who">' + esc((p.emoji || '🙂') + ' ' + p.name) + '</span><span class="arrow">→</span><span class="tg">' + esc(p.targetName ? (admEmoji(p.targetName) + ' ' + p.targetName) : '—') + '</span></div>'
          + '<button class="btn danger sm" data-act="adminkill" data-killer="' + p.id + '" data-victim="' + (p.targetId || '') + '"' + (p.targetId ? '' : ' disabled') + '>Éliminer ' + esc(p.targetName || '') + '</button></div>';
      });
      html += '</div>';
    }

    if (adm.phase === 'fini' && adm.leaderboard) {
      html += '<div class="card"><div class="label">Classement final</div>';
      adm.leaderboard.forEach(function (r) {
        html += '<div class="killrow"><div><strong>' + r.rank + '. ' + esc(r.name) + '</strong>' + (r.winner ? ' 🏆' : '') + '</div>'
          + '<div>' + r.points + ' pts · ' + (r.victims.length ? esc(r.victims.join(', ')) : '—') + '</div></div>';
      });
      html += '</div>';
    }

    html += '<div class="card"><div class="label">Liste des missions</div>'
      + '<p class="adm-note">Une mission par ligne. Elles sont distribuées au hasard au lancement (une par joueur). Modifier la liste ne change pas les missions déjà distribuées. Pour changer la mission d\'un joueur en cours de partie, utilise le bouton « Modifier » dans le tableau des joueurs.</p>'
      + '<textarea id="pool" class="input" spellcheck="false">' + esc(adm.pool.join('\n')) + '</textarea>'
      + '<button class="btn primary" data-act="savepool">Enregistrer les missions</button></div>';

    html += '<div class="card"><div class="label">Mots à faire dire (mode action + mot)</div>'
      + '<p class="adm-note">Un mot par ligne. Utilisés seulement en mode action + mot : chaque joueur en reçoit un au lancement. Le faire dire rapporte +1 point bonus ; seule l\'action de la mission permet d\'éliminer.</p>'
      + '<textarea id="words" class="input" spellcheck="false">' + esc((adm.words || []).join('\n')) + '</textarea>'
      + '<button class="btn primary" data-act="savewords">Enregistrer les mots</button></div>';

    html += '<div class="card qr-card"><div class="label">Accès des joueurs</div>'
      + '<p class="adm-note">Fais scanner ce QR code (ou partage le lien) : chacun s\'inscrit avec son prénom pendant le compte à rebours.</p>'
      + '<div id="qr-box" class="qr-box"></div>'
      + '<div class="qr-url" id="qr-url">' + esc(appUrl() || 'Adresse de l\'application non détectée') + '</div></div>';

    html += '<p class="foot adm-note">Les données sont enregistrées dans le fichier JSON <code>data/store.json</code> du serveur. ' + (online ? '' : '⚠️ Connexion au serveur perdue, nouvelle tentative…') + '</p>';
    html += '<p class="version">Killer version ' + esc(adm.version || '1.15') + '</p>';
    return html;
  }

  function updateAdmCountdown() {
    if (!adm || adm.phase !== 'inscription') return;
    var el = document.getElementById('adm-countdown');
    if (!el) return;
    var left = adm.deadline - serverNow();
    el.textContent = fmtTime(left);
    if (left <= 0) { if (!knocked) { knocked = true; sync(); } } else { knocked = false; }
  }

  function doLogin() {
    var inp = document.getElementById('code-input');
    var v = inp ? inp.value.trim() : '';
    if (!v) { error = 'Entre le code administrateur.'; render(true); return; }
    code = v;
    codeDraft = v;
    api('admin_sync', {}).then(function (data) {
      offset = data.admin.now - Date.now();
      adm = data.admin;
      error = '';
      codeDraft = '';
      try { sessionStorage.setItem(SS_CODE, code); } catch (e) {}
      render(true);
    }).catch(function (e) {
      code = '';
      error = e.code === 'BAD_CODE' ? 'Code administrateur incorrect.' : e.message;
      render(true);
    });
  }

  function askReset() {
    resetOpen = true;
    error = '';
    render(true);
  }

  function confirmReset() {
    var mv = document.getElementById('reset-minutes');
    var mmv = document.getElementById('reset-mode');
    var msv = document.getElementById('reset-session');
    var minutes = Number(String(mv ? mv.value : '').replace(',', '.'));
    if (!isFinite(minutes) || minutes < 1 || minutes > 240) { error = 'Durée invalide : indique un nombre de minutes entre 1 et 240.'; render(true); return; }
    var mode = mmv && mmv.value === 'mot' ? 'mot' : 'classique';
    var session = msv && msv.value === 'libre' ? 'libre' : 'cookie';
    var mvv = document.getElementById('reset-victim');
    var victim = !!(mvv && mvv.checked);
    resetOpen = false;
    error = '';
    run(call('admin_reset', { minutes: minutes, mode: mode, session: session, victim: victim }));
  }

  function onClick(ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('[data-act]') : null;
    if (!t || t.disabled) return;
    var act = t.getAttribute('data-act');
    if (act === 'login') { doLogin(); return; }
    if (!adm) return;
    if (act === 'launch') {
      if (!confirm('Lancer la partie maintenant ? Les cibles et les missions seront distribuées.')) return;
      run(call('admin_launch', {}));
    } else if (act === 'extend') {
      run(call('admin_extend', { minutes: Number(t.getAttribute('data-min')) }));
    } else if (act === 'undo') {
      if (!confirm('Annuler la dernière élimination ? La victime redevient vivante et les points du tueur sont retirés.')) return;
      run(call('admin_undo', {}));
    } else if (act === 'end') {
      if (!confirm('Terminer la partie maintenant ? Le classement final sera figé sur les points actuels.')) return;
      run(call('admin_end', {}));
    } else if (act === 'reset') {
      askReset();
    } else if (act === 'reset-confirm') {
      confirmReset();
    } else if (act === 'reset-cancel') {
      resetOpen = false; error = ''; render(true);
    } else if (act === 'schedule') {
      var ti = document.getElementById('start-time');
      var tv = ti ? String(ti.value || '') : '';
      var tm = /^(\d{1,2}):(\d{2})$/.exec(tv);
      if (!tm || Number(tm[1]) > 23 || Number(tm[2]) > 59) { error = 'Choisis une heure de début valide (format HH:MM).'; render(true); return; }
      var when = new Date(serverNow());
      when.setHours(Number(tm[1]), Number(tm[2]), 0, 0);
      if (when.getTime() <= serverNow()) when.setDate(when.getDate() + 1);
      error = '';
      run(call('admin_deadline', { at: when.getTime() }));
    } else if (act === 'remove') {
      var id = t.getAttribute('data-id');
      var pl = adm.players.find(function (p) { return p.id === id; });
      if (!pl) return;
      if (!confirm('Retirer ' + pl.name + ' des inscriptions ?')) return;
      run(call('admin_remove', { playerId: id }));
    } else if (act === 'adminkill') {
      var kid = t.getAttribute('data-killer'), vid = t.getAttribute('data-victim');
      var kp = adm.players.find(function (p) { return p.id === kid; });
      if (!kp || !vid) return;
      if (!confirm('Confirmer : ' + kp.name + ' élimine ' + kp.targetName + ' ?')) return;
      var motDit = false;
      if (adm.settings && adm.settings.mode === 'mot' && kp.word) motDit = confirm('Bonus mot : ' + kp.targetName + ' a-t-il dit « ' + kp.word + ' » ?\n\nOK = oui (+1 point) · Annuler = non');
      run(call('admin_kill', { killerId: kid, victimId: vid, word: motDit }));
    } else if (act === 'mission-edit') {
      var meid = t.getAttribute('data-id');
      var mep = adm.players.find(function (p) { return p.id === meid; });
      if (!mep || !mep.alive) return;
      missionEdit = { id: meid, text: mep.mission || '', word: mep.word || '' };
      error = '';
      render(true);
      var mef = document.getElementById('mission-edit');
      if (mef && mef.focus) { try { mef.focus(); } catch (e) {} }
    } else if (act === 'mission-cancel') {
      missionEdit = null; error = ''; render(true);
    } else if (act === 'mission-save') {
      if (!missionEdit) return;
      var mel = document.getElementById('mission-edit');
      var mval = mel ? String(mel.value || '').replace(/\s+/g, ' ').trim() : '';
      var mwm = !!(adm.settings && adm.settings.mode === 'mot');
      var mwel = mwm ? document.getElementById('mission-edit-word') : null;
      var wval = mwel ? String(mwel.value || '').replace(/\s+/g, ' ').trim() : '';
      var mwho = adm.players.find(function (p) { return p.id === missionEdit.id; });
      if (!mval) { error = 'La mission ne peut pas être vide.'; render(true); return; }
      if (mval.length > 200) { error = 'La mission doit tenir en 200 caractères maximum.'; render(true); return; }
      if (mwm) {
        if (!wval) { error = 'Le mot à faire dire ne peut pas être vide.'; render(true); return; }
        if (wval.length > 80) { error = 'Le mot doit tenir en 80 caractères maximum.'; render(true); return; }
      }
      if (mwho && mval === (mwho.mission || '') && (!mwm || wval === (mwho.word || ''))) { missionEdit = null; error = ''; render(true); return; }
      var mpid = missionEdit.id;
      missionEdit = null;
      error = '';
      var mpayload = { playerId: mpid, mission: mval };
      if (mwm) mpayload.word = wval;
      run(call('admin_mission', mpayload));
    } else if (act === 'notify') {
      askNotify();
    } else if (act === 'adminaccuse') {
      var vvid = t.getAttribute('data-victim');
      var dec = t.getAttribute('data-decision');
      var vp = adm.players.find(function (p) { return p.id === vvid; });
      if (!vp) return;
      run(call('admin_accuse', { victimId: vvid, decision: dec }));
    } else if (act === 'savewords') {
      var wt = document.getElementById('words');
      var wlines = (wt ? wt.value : '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
      busy = true;
      call('admin_words', { words: wlines }).then(function (d) { if (d) wordsDirty = false; busy = false; render(true); });
    } else if (act === 'savepool') {
      var ta = document.getElementById('pool');
      var lines = (ta ? ta.value : '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
      busy = true;
      call('admin_pool', { pool: lines }).then(function (d) { if (d) poolDirty = false; busy = false; render(true); });
    }
  }

  function sigOf() {
    if (!adm) return 'login|' + error;
    var copy = {};
    Object.keys(adm).forEach(function (k) { if (k !== 'now') copy[k] = adm[k]; });
    return JSON.stringify(copy) + '|' + error + '|' + online + '|' + resetOpen + '|' + (missionEdit ? missionEdit.id : '');
  }

  function render(force) {
    if (!adm && code && !error) { app.innerHTML = connDown ? '<div class="boot">Serveur injoignable…<br>Nouvelle tentative automatique.</div>' : '<div class="boot">Chargement…</div>'; return; }
    var sig = sigOf();
    if (!force && sig === lastKey) { updateAdmCountdown(); return; }
    lastKey = sig;
    var poolEl = document.getElementById('pool');
    var poolKeep = (poolDirty && poolEl) ? poolEl.value : null;
    var wordsEl = document.getElementById('words');
    var wordsKeep = (wordsDirty && wordsEl) ? wordsEl.value : null;
    var active = document.activeElement;
    var keep = null;
    if (active && active.id === 'code-input') keep = { id: 'code-input', value: active.value, start: active.selectionStart, end: active.selectionEnd };
    app.innerHTML = adm ? dashboard() : screenLogin();
    paintQr();
    if (poolKeep !== null) { var pe = document.getElementById('pool'); if (pe) pe.value = poolKeep; }
    if (wordsKeep !== null) { var we = document.getElementById('words'); if (we) we.value = wordsKeep; }
    if (keep) { var el = document.getElementById(keep.id); if (el) { el.value = keep.value; try { el.focus(); el.setSelectionRange(keep.start, keep.end); } catch (e) {} } }
    updateAdmCountdown();
  }

  app.addEventListener('click', onClick);
  app.addEventListener('input', function (ev) { var tid = ev.target && ev.target.id; if (tid === 'pool') poolDirty = true; if (tid === 'words') wordsDirty = true; if (tid === 'mission-edit' && missionEdit) missionEdit.text = ev.target.value; if (tid === 'mission-edit-word' && missionEdit) missionEdit.word = ev.target.value; });
  app.addEventListener('keydown', function (ev) {
    if (ev.target && ev.target.id === 'code-input' && ev.key === 'Enter') { ev.preventDefault(); doLogin(); }
  });

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) { navigator.serviceWorker.register('sw.js').then(function (r) { swReg = r; }).catch(function () {}); }
  if (code) sync(); else render(true);
  setInterval(function () { pollTick++; if (typeof document !== 'undefined' && document.hidden && (pollTick % 4) !== 0) return; sync(); }, 2500);
  setInterval(updateAdmCountdown, 250);
})();
