'use strict';
/* KILLER — écran joueur (vanilla JS, sans dépendance) */
(function () {
  var app = document.getElementById('app');

  var pub = null;          // état public renvoyé par le serveur
  var view = null;         // vue personnelle du joueur identifié
  var offset = 0;          // décalage horloge serveur - horloge locale (ms)
  var online = true;
  var flash = null;        // { kind: 'good'|'bad'|'info', text }
  var lastKey = null;
  var killFormOpen = false;
  var killActionDone = false;
  var killWordSaid = false;
  var accuseSuspect = '';
  var accuseReason = '';
  var selectedVictim = '';
  var deadlineKnocked = false;
  var busy = false;
  var qrOpen = false;      // panneau de partage (QR code) ouvert
  var qrNote = '';         // retour affiché sous les boutons de partage
  var flips = { target: false, mission: false, word: false }; // cartes à retourner (cible, mission, mot)
  var flipKey = null;      // identité cible/mission/mot : un héritage remet les cartes face cachée
  var LS_ID = 'killer.playerId'; // mode sans cookie uniquement : identifiant du joueur gardé sur l'appareil
  var idDraft = '';        // prénom saisi dans « Retrouve ta partie »
  var swReg = null;        // service worker pour les notifications

  function notifStatus() {
    try { return (typeof Notification !== 'undefined') ? Notification.permission : 'unsupported'; } catch (e) { return 'unsupported'; }
  }
  function sendNotify(title, body, tag) {
    if (notifStatus() !== 'granted') return;
    try {
      if (swReg && swReg.showNotification) { swReg.showNotification(title, { body: body, tag: tag || 'killer', renotify: true }).catch(function () {}); return; }
      new Notification(title, { body: body, tag: tag || 'killer' });
    } catch (e) {}
  }
  function askNotify() {
    if (notifStatus() === 'unsupported') { flash = { kind: 'info', text: 'Notifications non prises en charge par ce navigateur.' }; render(true); return; }
    if (notifStatus() === 'granted') { sendNotify('🔔 Notifications activées', 'Tu recevras les alertes de la partie.', 'killer-test'); render(true); return; }
    try {
      var pr = Notification.requestPermission();
      if (pr && pr.then) pr.then(function () {
        flash = { kind: 'info', text: notifStatus() === 'granted' ? '🔔 Notifications activées.' : 'Notifications refusées : tu peux les réautoriser dans les réglages du navigateur.' };
        render(true);
      });
    } catch (e) {}
  }
  function notifyStateChange(prev, now) {
    if (!prev || !now || prev.id !== now.id) return;
    if (prev.alive && !now.alive) {
      if (now.accuse && now.accuse.status === 'wrong') sendNotify('❌ Accusation ratée', 'Ton arme s\'est retournée contre toi : tu perds la partie.', 'killer-ko');
      else sendNotify('☠️ Vous avez été assassiné(e)', now.accuse ? 'Désignez votre assassin et expliquez pourquoi.' : ('Éliminé(e) par ' + (now.killedByName || 'un autre joueur') + '.'), 'killer-dead');
    }
    var pa = prev.accuse, na = now.accuse;
    if (pa && na) {
      if (pa.status === 'waiting' && na.status === 'open' && na.rejectCount > pa.rejectCount) sendNotify('Justification refusée', 'Le maître du jeu a refusé ta justification (trop vague). Reformule-la.', 'killer-reject');
      if (pa.status === 'waiting' && na.status === 'correct') sendNotify('✅ Accusation validée', 'Tu gagnes +2 points et ton assassin est éliminé.', 'killer-ok');
      if (pa.status === 'waiting' && na.status === 'wrong') sendNotify('❌ Accusation ratée', 'Ton arme s\'est retournée contre toi : tu perds la partie.', 'killer-ko');
    }
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function serverNow() { return Date.now() + offset; }
  function fmtTime(ms) {
    var t = Math.max(0, Math.ceil(ms / 1000));
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    function p2(n) { return n < 10 ? '0' + n : '' + n; }
    return h > 0 ? h + ':' + p2(m) + ':' + p2(s) : p2(m) + ':' + p2(s);
  }
  // « aujourd'hui à 20:00 » ou « le 01/01 à 00:15 » selon le jour local de l'appareil.
  function fmtStart(ms) {
    var d = new Date(ms), n = new Date(serverNow());
    function p2(x) { return x < 10 ? '0' + x : '' + x; }
    var same = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
    return (same ? "aujourd'hui" : 'le ' + p2(d.getDate()) + '/' + p2(d.getMonth() + 1)) + ' à ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  function plural(n, word) { return n > 1 ? word + 's' : word; }

  // Adresse de l'écran joueurs (dossier de la page courante) et QR code associé.
  function appUrl() {
    try { return new URL('./', location.href).href; } catch (e) { return ''; }
  }
  function shareText() {
    return "🔪 Jeu KILLER : inscris-toi avec ton prénom avant le coup d'envoi — une cible secrète, une mission à lui faire accomplir pour l'éliminer.";
  }
  function shareFull() {
    var u = appUrl();
    return u ? shareText() + ' ' + u : shareText();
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
  function shareQr() {
    var url = appUrl();
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        var p = navigator.share(url ? { title: 'KILLER', text: shareText(), url: url } : { title: 'KILLER', text: shareText() });
        if (p && p.then) p.then(function () { qrNote = 'Message partagé ✓'; render(); }).catch(function () {});
      } catch (e) {}
      return;
    }
    copyShare();
  }
  function copyShare() {
    var full = shareFull();
    function done(ok) {
      qrNote = ok ? 'Message copié ✓ — colle-le pour ton joueur.' : 'Copie impossible : sélectionne le texte du message.';
      render();
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(full).then(function () { done(true); }).catch(function () { done(false); });
      return;
    }
    try {
      var ta = document.createElement('textarea');
      ta.value = full; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      done(!!ok);
    } catch (e) { done(false); }
  }

  function api(action, payload) {
    var body = Object.assign({ action: action }, payload || {});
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

  function absorb(data) {
    if (data.pub) { offset = data.pub.now - Date.now(); pub = data.pub; }
    if (Object.prototype.hasOwnProperty.call(data, 'view')) view = data.view;
  }

  // ---------- identification ----------
  // Mode sans cookie : l'identifiant du joueur est gardé sur l'appareil (localStorage).
  // Mode cookie : rien n'est stocké côté client, le cookie HttpOnly fait foi.
  function modeLibre() { return !!(pub && pub.session === 'libre'); }
  function storeLocalId(id) {
    try { if (id) localStorage.setItem(LS_ID, id); else localStorage.removeItem(LS_ID); } catch (e) {}
  }
  function localId() {
    try { return localStorage.getItem(LS_ID) || ''; } catch (e) { return ''; }
  }

  // ---------- actions ----------
  var nameDraft = '';

  function sync() {
    var payload = {};
    var lid = localId();
    if (lid) payload.playerId = lid;
    return api('sync', payload).then(function (data) {
      var prev = view;
      offset = data.pub.now - Date.now();
      pub = data.pub;
      if (data.alert) {
        view = null;
        flash = { kind: 'bad', text: data.alert };
      } else if (data.gone) {
        view = null;
        if (data.pub && data.pub.session === 'libre') storeLocalId('');
        flash = { kind: 'info', text: 'La partie a été réinitialisée. Inscris-toi à nouveau.' };
      } else if (data.view) {
        if (prev && prev.id === data.view.id) notifyStateChange(prev, data.view);
        if (prev && prev.id === data.view.id && prev.alive && !data.view.alive) {
          flash = { kind: 'bad', text: (data.view.accuse && data.view.accuse.status === 'wrong') ? '❌ Accusation ratée : ton arme s\'est retournée contre toi, tu es éliminé(e) et tu perds la partie.' : '💀 Tu as été éliminé(e) ! Désigne ton assassin et explique pourquoi.' };
        }
        view = data.view;
      } else {
        view = null;
      }
      if (pub.phase !== 'jeu') { killFormOpen = false; killWordSaid = false; killActionDone = false; }
      online = true;
    }).catch(function (e) {
      online = false;
    }).then(function () { render(); });
  }

  function doJoin(rawName) {
    if (busy) return;
    busy = true;
    api('join', { name: rawName }).then(function (data) {
      absorb(data);
      if (data.playerId && data.pub && data.pub.session === 'libre') storeLocalId(data.playerId);
      nameDraft = '';
      flash = { kind: 'good', text: 'Bienvenue ' + data.view.name + ' ! Tu es inscrit(e).' };
    }).catch(function (e) {
      nameDraft = rawName;
      flash = { kind: 'bad', text: e.message };
    }).then(function () { busy = false; render(true); });
  }

  function viewTargetId() {
    if (!view) return '';
    if (view.targetId) return view.targetId;
    if (view.targetName && pub && pub.roster) { var tr = pub.roster.find(function (p) { return p.name === view.targetName; }); if (tr) return tr.id; }
    return '';
  }
  function doKill() {
    var vid = viewTargetId() || selectedVictim;
    if (!view || !vid || busy) return;
    var acb = document.getElementById('action-check');
    if (acb && !acb.checked) { flash = { kind: 'bad', text: 'Coche « Ma cible a réalisé l\'action » pour confirmer que la mission est accomplie.' }; render(true); return; }
    busy = true;
    var wc = document.getElementById('word-check');
    var saidWord = !!(wc ? wc.checked : killWordSaid);
    var killPayload = { victimId: vid, word: saidWord };
    if (modeLibre()) killPayload.playerId = localId();
    api('kill', killPayload).then(function (data) {
      offset = data.pub.now - Date.now();
      pub = data.pub;
      view = data.view;
      var r = data.result;
      killFormOpen = false;
      killActionDone = false;
      killWordSaid = false;
      selectedVictim = '';
      flash = { kind: 'good', text: '☠️ ' + r.victimName + ' est éliminé(e) ! Tu récupères sa mission et sa cible.' + (r.word ? ' +1 point bonus pour le mot dit.' : '') + ' La partie continue : éliminer ne fait pas gagner.' };
    }).catch(function (e) {
      flash = { kind: 'bad', text: e.message };
    }).then(function () { busy = false; render(true); });
  }

  function doAccuse() {
    if (!view || busy) return;
    var sel = document.getElementById('suspect-select');
    var ta = document.getElementById('accuse-reason');
    var suspectId = sel ? sel.value : accuseSuspect;
    var reason = ta ? String(ta.value || '').trim() : String(accuseReason || '').trim();
    accuseSuspect = suspectId || '';
    accuseReason = reason;
    if (!suspectId) { flash = { kind: 'bad', text: 'Choisis la personne que tu penses être ton assassin.' }; render(true); return; }
    if (reason.length < 10) { flash = { kind: 'bad', text: 'Explique pourquoi en une phrase précise (par exemple : il m\'a demandé de faire ce truc absurde…).' }; render(true); return; }
    busy = true;
    var payload = { suspectId: suspectId, reason: reason };
    if (modeLibre()) payload.playerId = localId();
    api('accuse', payload).then(function (data) {
      offset = data.pub.now - Date.now();
      pub = data.pub; view = data.view;
      accuseSuspect = ''; accuseReason = '';
      flash = { kind: 'good', text: '🕵️ Accusation envoyée au maître du jeu : il doit valider ta justification.' };
    }).catch(function (e) { flash = { kind: 'bad', text: e.message }; }).then(function () { busy = false; render(true); });
  }

  // Mode sans cookie : reprendre sa partie en donnant le prénom de l'inscription.
  function doIdentify(rawName) {
    if (busy) return;
    var name = String(rawName == null ? '' : rawName).trim();
    if (!name) { flash = { kind: 'bad', text: 'Entre ton prénom pour retrouver ta partie.' }; idDraft = ''; render(true); return; }
    busy = true;
    api('me', { name: name }).then(function (data) {
      absorb(data);
      if (data.playerId) storeLocalId(data.playerId);
      idDraft = '';
      flash = { kind: 'good', text: 'Te revoilà ' + data.view.name + ' !' };
    }).catch(function (e) {
      idDraft = rawName;
      flash = { kind: 'bad', text: e.message };
    }).then(function () { busy = false; render(true); });
  }

  function forgetMe() {
    storeLocalId('');
    view = null;
    idDraft = '';
    flash = null;
    killFormOpen = false;
    render(true);
  }

  function updateCountdown() {
    if (!pub) return;
    var el = document.getElementById('countdown');
    if (!el) return;
    var left = pub.deadline - serverNow();
    el.textContent = fmtTime(left);
    if (pub.phase === 'inscription' && left <= 0) {
      var hintEl = document.getElementById('count-hint');
      if (hintEl) {
        var missing = pub.minPlayers - pub.playersCount;
        hintEl.textContent = missing > 0
          ? ('Temps écoulé — il manque ' + missing + ' joueur' + (missing > 1 ? 's' : '') + ' pour lancer la partie.')
          : 'Lancement imminent…';
      }
      if (!deadlineKnocked) { deadlineKnocked = true; sync(); }
    } else if (left > 0) {
      deadlineKnocked = false;
    }
  }

  // ---------- rendu ----------
  function qrIcon() {
    return '<svg class="qr-ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
      + '<rect x="3" y="3" width="7" height="7" rx="1.2"></rect><rect x="14" y="3" width="7" height="7" rx="1.2"></rect><rect x="3" y="14" width="7" height="7" rx="1.2"></rect>'
      + '<path d="M14 14h3v3h-3zM19 14h2v2h-2zM19 19h2v2h-2zM14 19h3v2h-3z"></path></svg>';
  }
  function header() {
    return '<header class="top"><div class="brand"><span class="brand-knife">🔪</span> KILLER</div>'
      + '<div class="top-right">' + (online ? '<div class="status"></div>' : '<div class="status off">Hors ligne</div>')
      + '<button id="btn-qr" class="qr-btn" type="button" aria-label="Partager le jeu avec un QR code" title="Partager avec un QR code">' + qrIcon() + '<span>Partager</span></button></div></header>';
  }
  // Panneau de partage : QR code de l'adresse + message prêt à envoyer à un autre joueur.
  function qrSheet() {
    if (!qrOpen) return '';
    var url = appUrl();
    var msg = shareFull();
    var canShare = typeof navigator !== 'undefined' && !!navigator.share;
    return '<div class="qr-sheet" id="qr-sheet" role="dialog" aria-modal="true" aria-label="Partager le jeu">'
      + '<div class="qr-panel">'
      + '<button id="btn-qr-close" class="qr-close" type="button" aria-label="Fermer">✕</button>'
      + '<div class="label">Partager le jeu</div>'
      + '<p class="hint">Montre ce QR code à un autre joueur pour qu\'il s\'inscrive, ou envoie-lui le message ci-dessous.</p>'
      + '<div id="qr-box" class="qr-box"></div>'
      + '<div class="qr-url" id="qr-url">' + esc(url || 'Adresse de l\'application non détectée') + '</div>'
      + '<p class="qr-msg" id="qr-msg">' + esc(msg) + '</p>'
      + '<div class="qr-actions">'
      + (canShare ? '<button id="btn-qr-share" class="btn primary sm" type="button">📤 Envoyer à un joueur</button>' : '')
      + '<a id="btn-qr-wa" class="btn ghost sm" href="https://wa.me/?text=' + encodeURIComponent(msg) + '" target="_blank" rel="noopener noreferrer">WhatsApp</a>'
      + '<button id="btn-qr-copy" class="btn ghost sm" type="button">Copier le message</button>'
      + '</div>'
      + '<p class="hint qr-note" id="qr-note" role="status">' + esc(qrNote) + '</p>'
      + '</div></div>';
  }
  function flashHtml() {
    if (!flash) return '';
    return '<div class="flash ' + flash.kind + '" role="status">' + esc(flash.text) + '</div>';
  }
  function myStats() {
    var kills = view.kills || [];
    var names = kills.map(function (k) { return esc(k.victimName) + (k.bonus ? ' <span class="star">★</span>' : '') + (k.word ? ' <span class="wordstar">✦</span>' : ''); }).join(', ');
    return '<div class="me-stats">'
      + '<div class="stat"><span class="stat-num">' + view.points + '</span><span class="stat-lab">' + plural(view.points, 'point') + '</span></div>'
      + '<div class="stat"><span class="stat-num">' + kills.length + '</span><span class="stat-lab">' + plural(kills.length, 'élimination') + '</span></div>'
      + '</div>'
      + (kills.length ? '<div class="my-kills">Tes éliminations : ' + names + '</div>' : '');
  }

  function rosterEmoji(name) {
    if (!name || !pub || !pub.roster) return '';
    var r = pub.roster.find(function (p) { return p.name === name; });
    return r && r.emoji ? r.emoji : '';
  }

  function rosterCard() {
    var list = pub.roster || [];
    if (!list.length) return '';
    var aliveN = 0;
    list.forEach(function (p) { if (p.alive) aliveN++; });
    var deadN = list.length - aliveN;
    var chips = list.map(function (p) {
      var me = view && p.id === view.id;
      if (p.alive) return '<span class="chip' + (me ? ' me' : '') + '">' + esc((p.emoji || '🙂') + ' ' + p.name) + '</span>';
      return '<span class="chip out' + (me ? ' me' : '') + '">☠️ ' + esc(p.name) + '</span>';
    }).join('');
    var dead = list.filter(function (p) { return !p.alive; });
    var html = '<div class="card roster-card game-roster"><div class="label">Joueurs · ' + aliveN + ' en vie'
      + (deadN ? ' · ' + deadN + ' éliminé' + (deadN > 1 ? 's' : '') : '') + '</div>'
      + '<div class="chips">' + chips + '</div>';
    if (dead.length) {
      html += '<p class="hint roster-dead">Éliminé(e)s : ' + dead.map(function (p) {
        return '☠️ ' + esc(p.name) + (p.killedByName ? ' (par ' + esc(p.killedByName) + ')' : '');
      }).join(' · ') + '</p>';
    } else {
      html += '<p class="hint">Personne n’est encore éliminé.</p>';
    }
    return html + '</div>';
  }

  function screenInscription() {
    var left = pub.deadline - serverNow();
    var missing = pub.minPlayers - pub.playersCount;
    var hint;
    if (left <= 0) {
      hint = missing > 0 ? 'Temps écoulé — il manque ' + missing + ' joueur' + (missing > 1 ? 's' : '') + ' pour lancer la partie.' : 'Lancement imminent…';
    } else {
      hint = pub.playersCount + ' ' + plural(pub.playersCount, 'joueur') + ' inscrit' + (pub.playersCount > 1 ? 's' : '') + ' · minimum ' + pub.minPlayers;
    }
    var html = '<section class="hero-wrap"><div class="kicker">Jeu d\'élimination</div><h1 class="hero">KILLER</h1>'
      + '<p class="lede">Un prénom pour s\'inscrire, une cible secrète, une mission pour l\'éliminer.</p></section>'
      + '<div class="card count-card"><div class="label">Fin des inscriptions</div>'
      + '<div id="countdown" class="countdown">' + fmtTime(left) + '</div>'
      + '<div class="start-at">Début de la partie : ' + esc(fmtStart(pub.deadline)) + '</div>'
      + '<div class="hint" id="count-hint">' + esc(hint) + '</div>'
      + (pub.mode === 'mot' ? '<div class="mode-tag">🎯 Mode action + mot : le mot rapporte un bonus, seule l\'action élimine.</div>' : '')
      + '<div class="mode-tag victim-tag">🕵️ Accusation : en cours de partie, tout joueur peut désigner son assassin ; la proposition est à valider par le maître du jeu.</div>'
      + (pub.session === 'libre' ? '<div class="mode-tag libre-tag">🔓 Partie sans cookie : tu pourras retrouver ta partie en saisissant ton prénom.</div>' : '')
      + '</div>'
      + flashHtml();
    if (view) {
      html += '<div class="card you-card"><div class="label">Tu es inscrit(e)</div>'
        + '<div class="you-name">' + esc((view.emoji || '🙂') + ' ' + view.name) + '</div>'
        + '<p class="hint">Garde cette page ouverte : ta cible et ta mission apparaîtront dès le coup d\'envoi.</p></div>';
    } else {
      html += '<div class="card join-card"><label class="label" for="name-input">Ton prénom</label>'
        + '<input id="name-input" class="input" type="text" maxlength="20" placeholder="Ex. Camille" autocomplete="off" autocapitalize="words" enterkeyhint="go" value="' + esc(nameDraft) + '">'
        + '<button id="btn-join" class="btn primary">Je m\'inscris</button></div>';
    }
    if (pub.roster.length) {
      html += '<div class="card roster-card"><div class="label">Joueurs inscrits · ' + pub.roster.length + '</div><div class="chips">'
        + pub.roster.map(function (p) { return '<span class="chip' + (view && p.id === view.id ? ' me' : '') + '">' + esc((p.emoji || '🙂') + ' ' + p.name) + '</span>'; }).join('')
        + '</div></div>';
    }
    return html;
  }

  function screenJeu() {
    if (!view) {
      if (modeLibre()) {
        return '<section class="hero-wrap small"><h1 class="hero">KILLER</h1></section>' + flashHtml()
          + '<div class="card session-card libre-card"><div class="lock-ico">🔓</div><div class="label">Retrouve ta partie</div>'
          + '<h2 class="title">Entre ton prénom</h2>'
          + '<p class="hint">Mode sans cookie : saisis le prénom utilisé à l\'inscription pour retrouver ta cible et ta mission.</p>'
          + '<input id="identify-input" class="input" type="text" maxlength="20" placeholder="Ton prénom" autocomplete="off" autocapitalize="words" enterkeyhint="go" value="' + esc(idDraft) + '">'
          + '<button id="btn-identify" class="btn primary">Reprendre ma partie</button></div>' + rosterCard();
      }
      return '<section class="hero-wrap small"><h1 class="hero">KILLER</h1></section>' + flashHtml()
        + '<div class="card session-card"><div class="lock-ico">🔒</div><div class="label">Session introuvable</div>'
        + '<h2 class="title">Reprends le même téléphone</h2>'
        + '<p class="hint">Ce téléphone n\'est pas reconnu comme celui de ton inscription. Pour continuer la partie, rouvre cette page depuis le téléphone et le navigateur utilisés au départ.</p>'
        + '<p class="hint">Tu as changé de téléphone ou effacé tes données ? Demande à l\'animateur de vérifier ton inscription.</p></div>' + rosterCard();
    }
    if (!view.alive) {
      var deadHtml = flashHtml() + '<div class="card dead-card"><div class="skull">☠️</div><h2 class="title">Tu es éliminé(e)</h2>';
      if (view.accuse || (pub.phase === 'jeu' && !view.alive)) {
        var ac = view.accuse || { status: 'open', suspectName: null, reason: null, rejectedAt: null, rejectCount: 0 };
        if (ac.status === 'open') {
          var prevSuspect = accuseSuspect;
          if (!prevSuspect && ac.suspectName) { var found = pub.roster.find(function (p) { return p.name === ac.suspectName; }); if (found) prevSuspect = found.id; }
          var prevReason = accuseReason || ac.reason || '';
          deadHtml += '<p class="dead-by">Tu as été éliminé(e). Le maître du jeu ne révèle pas qui t\'a éliminé(e) : à toi de le démasquer.</p>';
          if (ac.rejectCount > 0) deadHtml += '<div class="accuse-reject-note">❌ Le maître du jeu a refusé ta justification (trop vague). Reformule en expliquant précisément ce que cette personne t\'a demandé de faire.</div>';
          deadHtml += '<div class="accuse-card assassin-card"><div class="label">🕵️ Assassin-card · J\'ai identifié mon assassin</div>';
          deadHtml += '<p class="hint">Choisis dans la liste des autres joueurs la personne que tu penses être ton assassin, puis explique pourquoi. Exemple : « il m\'a demandé de faire ce truc absurde ».</p>';
          deadHtml += '<label class="assassin-label" for="suspect-select">Liste des autres joueurs</label>';
          deadHtml += '<select id="suspect-select" class="input select"><option value="">— choisis un prénom —</option>' + pub.roster.filter(function (p) { return p.id !== view.id; }).map(function (p) { return '<option value="' + p.id + '"' + (prevSuspect === p.id ? ' selected' : '') + '>' + esc((p.emoji || '🙂') + ' ' + p.name) + '</option>'; }).join('') + '</select>';
          deadHtml += '<label class="assassin-label" for="accuse-reason">Ton explication pour convaincre le maître du jeu</label>';
          deadHtml += '<textarea id="accuse-reason" class="input" rows="4" maxlength="800" placeholder="Explique pourquoi précisément : il/elle m\'a demandé de faire ce truc absurde… (les explications sont importantes pour convaincre le maître du jeu)">' + esc(prevReason) + '</textarea>';
          deadHtml += '<ul class="assassin-reminders"><li><strong>Le maître du jeu validera ou non ta proposition</strong> : il peut refuser ta justification si elle est trop vague et te demander de la reformuler.</li><li><strong>Les explications sont importantes pour convaincre le maître du jeu.</strong></li><li><strong>⚠️ Risque en cas d\'erreur de cible :</strong> ton arme se retourne contre toi et tu perds la partie.</li><li>Si tu as juste : +2 points et ton assassin est éliminé(e).</li></ul>';
          deadHtml += '<button id="btn-accuse" class="btn danger big">J\'ai identifié mon assassin</button></div>';
        } else if (ac.status === 'waiting') {
          deadHtml += '<p class="dead-by">Tu as accusé <strong>' + esc(ac.suspectName || '?') + '</strong>.</p>';
          deadHtml += '<div class="accuse-card assassin-card"><div class="label">🕵️ Accusation envoyée</div><p class="accuse-reason">« ' + esc(ac.reason || '') + ' »</p><p class="hint">En attente de validation par le maître du jeu. Il vérifie que ta justification est assez précise.</p></div>';
        } else if (ac.status === 'correct') {
          deadHtml += '<div class="accuse-card assassin-card correct"><div class="label">✅ Accusation juste</div><p class="dead-by">C\'était bien <strong>' + esc(view.killedByName || ac.suspectName || '?') + '</strong>.</p><p class="hint">Tu gagnes +2 points et ton assassin est éliminé.</p><p class="accuse-reason">« ' + esc(ac.reason || '') + ' »</p></div>';
        } else if (ac.status === 'wrong') {
          deadHtml += '<div class="accuse-card assassin-card wrong"><div class="label">❌ Accusation ratée</div><p class="dead-by">Tu accusais <strong>' + esc(ac.suspectName || '?') + '</strong>' + (view.killedByName ? ', mais ton assassin était <strong>' + esc(view.killedByName) + '</strong>' : '') + '.</p><p class="hint">Ton arme s\'est retournée contre toi : tu es éliminé(e) et tu perds la partie.</p></div>';
        }
      } else {
        deadHtml += '<p class="dead-by">Éliminé(e) par <strong>' + esc(view.killedByName || 'un autre joueur') + '</strong>.</p>';
      }
      deadHtml += '<p class="hint">La partie continue sans toi. Voici le classement en cours :</p>' + myStats() + '</div>' + ((view.leaderboard && view.leaderboard.length) ? leaderboardCard('Classement en cours', view.leaderboard, true) : '') + rosterCard();
      return deadHtml;
    }

    var html = flashHtml()
      + secretCard('target', 'Ta cible',
          '<div class="target-name">' + esc(view.targetName ? (rosterEmoji(view.targetName) + ' ' + view.targetName) : '—') + '</div>',
          'Ta cible', '🎯', 'Touche pour découvrir ta cible',
          '<p class="hint">Fais-lui accomplir ta mission pour l\'éliminer.</p>')
      + secretCard('mission', 'Ta mission',
          '<p class="mission-text">' + esc(view.mission || '') + '</p>',
          'Ta mission', '🤫', 'Touche pour découvrir ta mission', '')
      ;
    if (view.word) {
      html += secretCard('word', 'Le mot à faire dire',
          '<div class="word-text">« ' + esc(view.word) + ' »</div>',
          'Le mot à faire dire', '📢', 'Touche pour découvrir le mot',
          '<p class="hint">Fais dire ce mot à ta cible : +1 point bonus s\'il est dit. Seule l\'action de la mission permet de l\'éliminer.</p>');
    }
    if (!killFormOpen) {
      html += '<button id="btn-open-kill" class="btn primary big">Mission accomplie ? Déclarer une élimination</button>';
    } else {
      html += '<div class="card kill-card"><div class="label">Déclarer une élimination</div>'
        + '<p class="hint">Tu ne peux éliminer que ta cible actuelle :</p>'
        + '<div class="target-confirm"><span class="target-arrow">🎯</span> <strong>' + esc(view.targetName ? ((rosterEmoji(view.targetName) || '') + ' ' + view.targetName) : '—') + '</strong></div>'
        + '<details class="kill-mission"><summary>🤫 Révéler discrètement depuis mon smartphone la mission à faire réaliser</summary>'
        + '<p class="mission-text">' + esc(view.mission || '') + '</p>'
        + '<p class="hint">Garde l\'écran discret : vérifie que ta cible a bien réalisé cette action avant de l\'éliminer.</p></details>'
        + (view.word ? '<label class="check"><input type="checkbox" id="word-check"' + (killWordSaid ? ' checked' : '') + '> Ma cible a dit le mot « ' + esc(view.word) + ' » (+1 point bonus)</label>' : '')
        + (view.word ? '<p class="hint">Le mot n\'est qu\'un bonus de +1 point : il ne permet jamais d\'éliminer. Comme au Taboo, tu ne dois pas prononcer le mot toi-même pour le faire répéter : amène ta cible à le dire naturellement dans la conversation.</p>' : '')
        + '<label class="check kill-action-check"><input type="checkbox" id="action-check"' + (killActionDone ? ' checked' : '') + '> Ma cible a réalisé l\'action « ' + esc(view.mission || '') + ' » : elle meurt, et je récupère sa mission.</label>'
        + '<button id="btn-confirm-kill" class="btn danger"' + ((viewTargetId() && killActionDone) ? '' : ' disabled') + '>Éliminer ' + esc(view.targetName || 'ma cible') + '</button>'
        + '<button id="btn-cancel-kill" class="btn ghost">Annuler</button>'
        + '<p class="hint">Vérifie bien avant de confirmer : l\'élimination est définitive (sauf arbitrage de l\'animateur).</p></div>';
    }
    if (pub.phase === 'jeu' && view.accuse) html += aliveAccuseHtml(view.accuse);
    html += myStats();
    html += rosterCard();
    return html;
  }

  // Accusation ouverte à tout joueur en cours de partie, y compris vivant : à double tranchant.
  function aliveAccuseHtml(ac) {
    if (ac.status === 'open') {
      var prevSuspect = accuseSuspect;
      if (!prevSuspect && ac.suspectName) { var found = pub.roster.find(function (p) { return p.name === ac.suspectName; }); if (found) prevSuspect = found.id; }
      var prevReason = accuseReason || ac.reason || '';
      var h = '<div class="card accuse-card assassin-card"><div class="label">🕵️ Assassin-card · J\'ai identifié mon assassin</div>';
      h += '<p class="hint">Action possible pendant la partie, à double tranchant : ta proposition est d\'abord <strong>à valider par le maître du jeu</strong>. Si tu désignes le bon assassin : +2 points et il est éliminé ; si tu te trompes : ton arme se retourne contre toi, tu es éliminé(e) et tu perds la partie.</p>';
      if (ac.rejectCount > 0) h += '<div class="accuse-reject-note">❌ Le maître du jeu a refusé ta justification (trop vague). Reformule en expliquant précisément ce que cette personne t\'a demandé de faire.</div>';
      h += '<label class="assassin-label" for="suspect-select">Liste des autres joueurs</label>';
      h += '<select id="suspect-select" class="input select"><option value="">— choisis un prénom —</option>' + pub.roster.filter(function (p) { return p.id !== view.id; }).map(function (p) { return '<option value="' + p.id + '"' + (prevSuspect === p.id ? ' selected' : '') + '>' + esc((p.emoji || '🙂') + ' ' + p.name) + '</option>'; }).join('') + '</select>';
      h += '<label class="assassin-label" for="accuse-reason">Ton explication pour convaincre le maître du jeu</label>';
      h += '<textarea id="accuse-reason" class="input" rows="4" maxlength="800" placeholder="Explique pourquoi précisément : il/elle m\'a demandé de faire ce truc absurde… (les explications sont importantes pour convaincre le maître du jeu)">' + esc(prevReason) + '</textarea>';
      h += '<ul class="assassin-reminders"><li><strong>Action possible pour un joueur en cours de partie :</strong> tu peux désigner ton assassin maintenant, même si tu es encore en vie.</li><li><strong>Le maître du jeu validera ou non ta proposition</strong> : il peut refuser ta justification si elle est trop vague et te demander de la reformuler.</li><li><strong>⚠️ À double tranchant :</strong> désigner le mauvais assassin est fatal : ton arme se retourne contre toi, tu es éliminé(e) et tu perds la partie.</li><li>Si tu as juste : +2 points et ton assassin est éliminé(e).</li></ul>';
      h += '<button id="btn-accuse" class="btn danger big">J\'ai identifié mon assassin</button></div>';
      return h;
    }
    if (ac.status === 'waiting') {
      return '<div class="accuse-card assassin-card"><div class="label">🕵️ Accusation envoyée</div><p class="accuse-reason">Tu as accusé <strong>' + esc(ac.suspectName || '?') + '</strong> : « ' + esc(ac.reason || '') + ' »</p><p class="hint">En attente de validation par le maître du jeu. Il vérifie que ta justification est assez précise.</p></div>';
    }
    if (ac.status === 'correct') {
      return '<div class="accuse-card assassin-card correct"><div class="label">✅ Accusation juste</div><p class="dead-by">C\'était bien <strong>' + esc(ac.suspectName || '?') + '</strong>.</p><p class="hint">Tu gagnes +2 points et ton assassin est éliminé.</p><p class="accuse-reason">« ' + esc(ac.reason || '') + ' »</p></div>';
    }
    return '';
  }

  function leaderboardCard(title, board, live) {
    var html = '<div class="card board-card"><div class="label">' + esc(title) + '</div>';
    if (live) html += '<p class="hint">Classement provisoire : il évolue à chaque élimination jusqu\'à ce que le maître du jeu termine la partie.</p>';
    html += '<table class="board"><thead><tr><th>#</th><th>Joueur</th><th class="num">Pts</th><th>Éliminé(e)s</th></tr></thead><tbody>';
    (board || []).forEach(function (r) {
      var me = view && r.id === view.id;
      var vics = (r.killList || []).map(function (k) { return esc(k.name) + (k.bonus ? ' <span class="star">★</span>' : '') + (k.word ? ' <span class="wordstar">✦</span>' : ''); }).join(', ');
      html += '<tr class="' + (me ? 'me ' : '') + (r.winner ? 'winner' : '') + '">'
        + '<td class="rank">' + r.rank + '</td>'
        + '<td class="who"><div class="who-name">' + (r.alive ? esc(r.emoji || '🙂') : '☠️') + ' ' + esc(r.name) + (r.winner ? ' 🏆' : '') + (me ? ' <span class="you-tag">toi</span>' : '') + '</div>'
        + (!r.alive && r.killedByName ? '<div class="who-sub">éliminé(e) par ' + esc(r.killedByName) + '</div>' : '')
        + (r.lost ? '<div class="who-sub lost-note">❌ accusation ratée · perd la partie</div>' : '')
        + '</td>'
        + '<td class="num pts">' + r.points + '</td>'
        + '<td class="victims">' + (vics || '<span class="none">—</span>') + '</td></tr>';
    });
    html += '</tbody></table><p class="legend">1 point par élimination · éliminer ne fait pas gagner : on récupère la mission de sa victime, et le maître du jeu clôture la partie.' + (pub.mode === 'mot' ? ' · ✦ +1 point bonus pour le mot fait dire (seule l\'action élimine).' : '') + ' · 🕵️ accusation (à valider par le MJ) : juste +2 points et assassin éliminé ; ratée = éliminé(e) et perd la partie.' + '</p></div>';
    return html;
  }

  function screenFini() {
    var board = pub.leaderboard || [];
    var winners = pub.roster.filter(function (p) { return p.winner; });
    var html = flashHtml();
    if (view && view.winner) {
      html += '<div class="card win-card"><div class="trophy">🏆</div><h2 class="title">Tu remportes la partie !</h2>'
        + '<p class="hint">Le maître du jeu a clôturé la partie : tu es le dernier joueur en vie.</p></div>';
    } else if (winners.length) {
      html += '<div class="card win-card"><div class="trophy">🏆</div><h2 class="title">' + esc(winners.map(function (w) { return w.name; }).join(', ')) + (winners.length > 1 ? ' remportent' : ' remporte') + ' la partie</h2>'
        + '<p class="hint">Le maître du jeu a clôturé la partie et désigné le dernier survivant.</p></div>';
    } else {
      html += '<div class="card win-card"><h2 class="title">Partie terminée</h2><p class="hint">Le classement final est ci-dessous.</p></div>';
    }
    html += leaderboardCard('Classement final', board, false);
    return html;
  }

  // Carte à retourner : le contenu secret n'est présent dans la page que lorsque la carte est révélée.
  function secretCard(kind, label, inner, coverTitle, coverIco, coverSub, hint) {
    var open = !!flips[kind];
    return '<div class="card secret-card ' + kind + (open ? ' revealed' : '') + '" id="flip-' + kind + '" data-flip="' + kind + '" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '" aria-label="' + esc(label + (open ? ' : toucher pour masquer' : ' : toucher pour retourner la carte')) + '">'
      + '<div class="label">' + esc(label) + '</div>'
      + (open
        ? '<div class="secret-front">' + inner + '</div><div class="secret-hide">👆 Touche pour masquer</div>'
        : '<div class="secret-back"><div class="secret-ico">' + coverIco + '</div><div class="secret-title">' + esc(coverTitle) + '</div><div class="secret-sub">' + esc(coverSub) + '</div></div>')
      + hint + '</div>';
  }
  function toggleFlip(kind) {
    if (!Object.prototype.hasOwnProperty.call(flips, kind)) return;
    flips[kind] = !flips[kind];
    render(true);
  }

  function footer() {
    return '<footer class="foot"><details class="rules"><summary>Comment jouer ?</summary><ol>'
      + '<li>Inscris-toi avec ton prénom avant la fin du compte à rebours.</li>'
      + '<li>Au coup d\'envoi, découvre ta cible et la mission qu\'elle doit accomplir pour être éliminée.</li>'
      + '<li>Une fois la mission réussie, reviens sur cette page et déclare l\'élimination de ta cible. Tu ne peux éliminer que ta cible actuelle : aucun autre joueur ne peut être choisi.</li>'
      + '<li>Tu récupères alors la mission et la cible de ta victime.</li>'
      + '<li>Éliminer ne te fait pas gagner la partie : tu récupères la mission de ta victime et la partie continue. C\'est le maître du jeu qui clôture la partie et fige le classement.</li>'
      + (pub && pub.mode === 'mot' ? '<li>Mode action + mot : ta cible doit aussi dire un mot. S\'il le dit, tu gagnes +1 point bonus ; le mot n\'est qu\'un bonus, il ne permet jamais d\'éliminer : seule la mission accomplie sur ta cible permet de l\'éliminer. Comme au Taboo, interdiction de dire le mot toi-même pour le faire répéter : tu dois amener ta cible à le prononcer naturellement dans une conversation. En héritant d\'une cible, tu hérites aussi de son mot.</li>' : '')
      + '<li>Accusation : pendant la partie, même si tu es encore en vie ou éliminé(e), tu peux désigner la personne que tu penses être ton assassin avec le bouton « J\'ai identifié mon assassin », et tu dois expliquer pourquoi (par exemple : il ou elle m\'a demandé de faire ce truc absurde). <strong>L\'accusation est à valider par le maître du jeu</strong> : il valide ou refuse ta proposition ; il peut la refuser si la justification est trop vague et te demander de reformuler.</li><li>Accusation — si tu as juste : +2 points et ton assassin est éliminé(e). Si tu te trompes de cible : ton arme se retourne contre toi, tu es éliminé(e) et tu perds la partie.</li>'
      + '</ol>'
      + '<p class="rule-tip">Si tu es assassin(e), ne le révèle pas trop fort : sinon, tu t\'attires automatiquement la suspicion. Trinque avec ta victime et finis-lui un clin d\'œil en lui montrant ta mission.</p>'
      + '<p class="rule-note">En cas de doute, le maître du jeu (Christophe) pourra arbitrer une situation litigieuse.</p>'
      + '</details>'
      + (modeLibre()
        ? '<p class="same-phone libre">🔓 Mode sans cookie : tu peux changer de téléphone, saisis simplement ton prénom pour retrouver ta partie.'
          + (view ? ' <button id="btn-forget" class="link-btn" type="button">Ce n\'est pas moi ? Changer de joueur</button>' : '') + '</p>'
        : '<p class="same-phone">📱 Garde le même téléphone et le même navigateur du début à la fin : ta session de joueur y est enregistrée, c\'est elle qui te permet de continuer la partie.</p>')
      + (notifStatus() === 'default' ? '<p class="notif-line"><button id="btn-notify" class="link-btn" type="button">🔔 Activer les notifications</button></p>' : '')
      + '<p class="version">Killer version ' + esc(pub.version || '1.10') + '</p>'
      + '<a class="admin-link" href="admin.html">Espace animateur</a></footer>';
  }

  function render(force) {
    if (!pub) {
      if (!online) app.innerHTML = '<div class="boot">Connexion au serveur impossible…<br>Vérifie que tu es bien sur le même Wi-Fi que l\'animateur.</div>';
      return;
    }
    var sig = JSON.stringify([
      pub.phase, pub.playersCount, pub.aliveCount, pub.deadline, pub.session, pub.version,
      view ? [view.id, view.alive, view.points, view.targetName, view.mission, view.word || '', view.winner, view.killedByName, view.kills.length, view.lost, view.accuse ? [view.accuse.status, view.accuse.suspectName || '', view.accuse.reason || '', view.accuse.rejectedAt, view.accuse.rejectCount] : null] : null,
      pub.victim, accuseSuspect,
      flash ? flash.kind + '|' + flash.text : null,
      killFormOpen, online, qrOpen, qrNote
    ]);
    if (!force && sig === lastKey) { updateCountdown(); return; }
    lastKey = sig;

    // le HTML est reconstruit : on conserve une saisie de prénom en cours
    var active = document.activeElement;
    var keep = null;
    if (active && active.id === 'name-input') {
      keep = { id: 'name-input', value: active.value, start: active.selectionStart, end: active.selectionEnd };
    }

    if (view && view.alive) {
      var fk = [view.id, view.targetName || '', view.mission || '', view.word || ''].join('|');
      if (fk !== flipKey) { flipKey = fk; flips = { target: false, mission: false, word: false }; }
    }
    var html = header();
    if (pub.phase === 'inscription') html += screenInscription();
    else if (pub.phase === 'jeu') html += screenJeu();
    else html += screenFini();
    html += footer();
    html += qrSheet();
    app.innerHTML = html;

    if (keep) {
      var el = document.getElementById(keep.id);
      if (el) { el.value = keep.value; el.focus(); try { el.setSelectionRange(keep.start, keep.end); } catch (e) {} }
    }
    bind();
    paintQr();
    updateCountdown();
  }

  function bind() {
    ['target', 'mission', 'word'].forEach(function (kind) {
      var card = document.getElementById('flip-' + kind);
      if (!card) return;
      card.addEventListener('click', function () { toggleFlip(kind); });
      card.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleFlip(kind); } });
    });
    var btnQr = document.getElementById('btn-qr');
    if (btnQr) btnQr.addEventListener('click', function () { qrOpen = true; qrNote = ''; render(true); });
    var btnQrClose = document.getElementById('btn-qr-close');
    if (btnQrClose) btnQrClose.addEventListener('click', function () { qrOpen = false; qrNote = ''; render(true); });
    var sheet = document.getElementById('qr-sheet');
    if (sheet) sheet.addEventListener('click', function (e) { if (e.target === sheet) { qrOpen = false; qrNote = ''; render(true); } });
    var btnShare = document.getElementById('btn-qr-share');
    if (btnShare) btnShare.addEventListener('click', function () { shareQr(); });
    var btnCopy = document.getElementById('btn-qr-copy');
    if (btnCopy) btnCopy.addEventListener('click', function () { copyShare(); });
    var identifyInput = document.getElementById('identify-input');
    var btnIdentify = document.getElementById('btn-identify');
    if (btnIdentify) btnIdentify.addEventListener('click', function () { doIdentify(identifyInput ? identifyInput.value : ''); });
    if (identifyInput) identifyInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); if (btnIdentify) btnIdentify.click(); }
    });
    var btnNotify = document.getElementById('btn-notify');
    if (btnNotify) btnNotify.addEventListener('click', function () { askNotify(); });
    var btnForget = document.getElementById('btn-forget');
    if (btnForget) btnForget.addEventListener('click', function () { forgetMe(); });
    var nameInput = document.getElementById('name-input');
    var btnJoin = document.getElementById('btn-join');
    if (btnJoin) btnJoin.addEventListener('click', function () { doJoin(nameInput ? nameInput.value : ''); });
    if (nameInput) nameInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); if (btnJoin) btnJoin.click(); }
    });
    var accSel = document.getElementById('suspect-select');
    if (accSel) accSel.addEventListener('change', function () { accuseSuspect = accSel.value; });
    var accTa = document.getElementById('accuse-reason');
    if (accTa) accTa.addEventListener('input', function () { accuseReason = accTa.value; });
    var btnAcc = document.getElementById('btn-accuse');
    if (btnAcc) btnAcc.addEventListener('click', function () { doAccuse(); });
    var open = document.getElementById('btn-open-kill');
    if (open) open.addEventListener('click', function () {
      killFormOpen = true; killActionDone = false; killWordSaid = false; selectedVictim = viewTargetId(); flash = null; render(true);
    });
    var cancel = document.getElementById('btn-cancel-kill');
    if (cancel) cancel.addEventListener('click', function () { killFormOpen = false; killActionDone = false; killWordSaid = false; selectedVictim = ''; render(true); });
    var wordChk = document.getElementById('word-check');
    if (wordChk) wordChk.addEventListener('change', function () { killWordSaid = !!wordChk.checked; });
    var actionChk = document.getElementById('action-check');
    var confirmBtn = document.getElementById('btn-confirm-kill');
    if (actionChk) actionChk.addEventListener('change', function () { killActionDone = !!actionChk.checked; if (confirmBtn) confirmBtn.disabled = !(killActionDone && viewTargetId()); });
    if (confirmBtn) confirmBtn.addEventListener('click', function () { doKill(); });
  }

  // ---------- démarrage ----------
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) { navigator.serviceWorker.register('sw.js').then(function (r) { swReg = r; }).catch(function () {}); }
  sync();
  setInterval(sync, 2500);
  setInterval(updateCountdown, 250);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) sync(); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (qrOpen) { qrOpen = false; qrNote = ''; render(true); return; }
    if (flips.target || flips.mission || flips.word) { flips = { target: false, mission: false, word: false }; render(true); }
  });
})();
