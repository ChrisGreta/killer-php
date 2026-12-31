'use strict';
/* KILLER — écran joueur (vanilla JS, sans dépendance) */
(function () {
  var app = document.getElementById('app');
  var LS_ID = 'killer.playerId';

  var pub = null;          // état public renvoyé par le serveur
  var view = null;         // vue personnelle du joueur identifié
  var offset = 0;          // décalage horloge serveur - horloge locale (ms)
  var online = true;
  var flash = null;        // { kind: 'good'|'bad'|'info', text }
  var lastKey = null;
  var killFormOpen = false;
  var selectedVictim = '';
  var deadlineKnocked = false;
  var busy = false;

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

  // ---------- actions ----------
  var nameDraft = '';

  function sync() {
    var pid = null;
    try { pid = localStorage.getItem(LS_ID); } catch (e) {}
    return api('sync', pid ? { playerId: pid } : {}).then(function (data) {
      var prev = view;
      offset = data.pub.now - Date.now();
      pub = data.pub;
      if (data.gone) {
        try { localStorage.removeItem(LS_ID); } catch (e) {}
        view = null;
        flash = { kind: 'info', text: 'La partie a été réinitialisée. Inscris-toi à nouveau.' };
      } else if (data.view) {
        if (prev && prev.id === data.view.id && prev.alive && !data.view.alive) {
          flash = { kind: 'bad', text: '💀 Tu as été éliminé(e) par ' + (data.view.killedByName || 'un autre joueur') + '.' };
        }
        view = data.view;
      } else {
        view = null;
      }
      if (pub.phase !== 'jeu') killFormOpen = false;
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
      try { localStorage.setItem(LS_ID, data.playerId); } catch (e) {}
      nameDraft = '';
      flash = { kind: 'good', text: 'Bienvenue ' + data.view.name + ' ! Tu es inscrit(e).' };
    }).catch(function (e) {
      nameDraft = rawName;
      flash = { kind: 'bad', text: e.message };
    }).then(function () { busy = false; render(true); });
  }

  function doIdentify(rawName) {
    if (busy) return;
    busy = true;
    api('me', { name: rawName }).then(function (data) {
      absorb(data);
      try { localStorage.setItem(LS_ID, data.playerId); } catch (e) {}
      nameDraft = '';
      flash = null;
    }).catch(function (e) {
      nameDraft = rawName;
      flash = { kind: 'bad', text: e.message };
    }).then(function () { busy = false; render(true); });
  }

  function doKill() {
    var pid = null;
    try { pid = localStorage.getItem(LS_ID); } catch (e) {}
    if (!pid || !selectedVictim || busy) return;
    busy = true;
    var wc = document.getElementById('word-check');
    var saidWord = !!(wc && wc.checked);
    api('kill', { playerId: pid, victimId: selectedVictim, word: saidWord }).then(function (data) {
      offset = data.pub.now - Date.now();
      pub = data.pub;
      view = data.view;
      var r = data.result;
      killFormOpen = false;
      selectedVictim = '';
      if (r.outcome === 'assassin') {
        flash = { kind: 'good', text: '🏆 Tu as éliminé ton propre assassin, ' + r.victimName + ' ! +2 points bonus.' + (r.word ? ' +1 point bonus pour le mot dit.' : '') + ' Tu remportes la partie !' };
      } else {
        flash = { kind: 'good', text: '💀 ' + r.victimName + ' est éliminé(e) ! Tu hérites de sa mission et de sa cible.' + (r.word ? ' +1 point bonus pour le mot dit.' : '') };
      }
    }).catch(function (e) {
      flash = { kind: 'bad', text: e.message };
    }).then(function () { busy = false; render(true); });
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
  function header() {
    return '<header class="top"><div class="brand"><span class="brand-knife">🔪</span> KILLER</div>'
      + (online ? '<div class="status"></div>' : '<div class="status off">Hors ligne</div>') + '</header>';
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

  function rosterCard() {
    var list = pub.roster || [];
    if (!list.length) return '';
    var aliveN = 0;
    list.forEach(function (p) { if (p.alive) aliveN++; });
    var deadN = list.length - aliveN;
    var chips = list.map(function (p) {
      var me = view && p.id === view.id;
      if (p.alive) return '<span class="chip' + (me ? ' me' : '') + '">' + esc(p.name) + '</span>';
      return '<span class="chip out' + (me ? ' me' : '') + '">💀 ' + esc(p.name) + '</span>';
    }).join('');
    var dead = list.filter(function (p) { return !p.alive; });
    var html = '<div class="card roster-card game-roster"><div class="label">Joueurs · ' + aliveN + ' en vie'
      + (deadN ? ' · ' + deadN + ' éliminé' + (deadN > 1 ? 's' : '') : '') + '</div>'
      + '<div class="chips">' + chips + '</div>';
    if (dead.length) {
      html += '<p class="hint roster-dead">Éliminé(e)s : ' + dead.map(function (p) {
        return esc(p.name) + (p.killedByName ? ' (par ' + esc(p.killedByName) + ')' : '');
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
      + '</div>'
      + flashHtml();
    if (view) {
      html += '<div class="card you-card"><div class="label">Tu es inscrit(e)</div>'
        + '<div class="you-name">' + esc(view.name) + '</div>'
        + '<p class="hint">Garde cette page ouverte : ta cible et ta mission apparaîtront dès le coup d\'envoi.</p></div>';
    } else {
      html += '<div class="card join-card"><label class="label" for="name-input">Ton prénom</label>'
        + '<input id="name-input" class="input" type="text" maxlength="20" placeholder="Ex. Camille" autocomplete="off" autocapitalize="words" enterkeyhint="go" value="' + esc(nameDraft) + '">'
        + '<button id="btn-join" class="btn primary">Je m\'inscris</button></div>';
    }
    if (pub.roster.length) {
      html += '<div class="card roster-card"><div class="label">Joueurs inscrits · ' + pub.roster.length + '</div><div class="chips">'
        + pub.roster.map(function (p) { return '<span class="chip' + (view && p.id === view.id ? ' me' : '') + '">' + esc(p.name) + '</span>'; }).join('')
        + '</div></div>';
    }
    return html;
  }

  function screenJeu() {
    if (!view) {
      return '<section class="hero-wrap small"><h1 class="hero">KILLER</h1></section>' + flashHtml()
        + '<div class="card join-card"><div class="label">La partie a commencé</div><h2 class="title">Entre ton prénom</h2>'
        + '<p class="hint">Retrouve ta cible et ta mission.</p>'
        + '<input id="name-input" class="input" type="text" maxlength="20" placeholder="Ton prénom" autocomplete="off" autocapitalize="words" enterkeyhint="go" value="' + esc(nameDraft) + '">'
        + '<button id="btn-identify" class="btn primary">Entrer dans le jeu</button></div>' + rosterCard();
    }
    if (!view.alive) {
      return flashHtml()
        + '<div class="card dead-card"><div class="skull">💀</div><h2 class="title">Tu es éliminé(e)</h2>'
        + '<p class="dead-by">Éliminé(e) par <strong>' + esc(view.killedByName || 'un autre joueur') + '</strong>.</p>'
        + '<p class="hint">La partie continue sans toi. Le classement final s\'affichera ici.</p>'
        + myStats() + '</div>' + rosterCard();
    }
    var html = flashHtml()
      + '<div class="card target-card"><div class="label">Ta cible</div><div class="target-name">' + esc(view.targetName || '—') + '</div>'
      + '<p class="hint">Fais-lui accomplir ta mission pour l\'éliminer.</p></div>'
      + '<div class="card mission-card"><div class="label">Ta mission</div><p class="mission-text">' + esc(view.mission || '') + '</p></div>';
    if (view.word) {
      html += '<div class="card word-card"><div class="label">Le mot à faire dire</div><div class="word-text">« ' + esc(view.word) + ' »</div>'
        + '<p class="hint">Fais dire ce mot à ta cible : +1 point bonus s\'il est dit. Seule l\'action de la mission permet de l\'éliminer.</p></div>';
    }
    if (!killFormOpen) {
      html += '<button id="btn-open-kill" class="btn primary big">Mission accomplie ? Déclarer une élimination</button>';
    } else {
      var others = pub.roster.filter(function (p) { return p.alive && p.id !== view.id; });
      html += '<div class="card kill-card"><div class="label">Déclarer une élimination</div>'
        + '<p class="hint">Qui as-tu éliminé(e) ?</p>'
        + '<select id="victim-select" class="input select"><option value="">— choisis un prénom —</option>'
        + others.map(function (p) { return '<option value="' + p.id + '"' + (selectedVictim === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('')
        + '</select>'
        + (view.word ? '<label class="check"><input type="checkbox" id="word-check"> Ma cible a dit le mot « ' + esc(view.word) + ' » (+1 point bonus)</label>' : '')
        + '<button id="btn-confirm-kill" class="btn danger"' + (selectedVictim ? '' : ' disabled') + '>Confirmer l\'élimination</button>'
        + '<button id="btn-cancel-kill" class="btn ghost">Annuler</button>'
        + '<p class="hint">Vérifie bien avant de confirmer : l\'élimination est définitive (sauf arbitrage de l\'animateur).</p></div>';
    }
    html += myStats();
    html += rosterCard();
    return html;
  }

  function screenFini() {
    var board = pub.leaderboard || [];
    var winners = pub.roster.filter(function (p) { return p.winner; });
    var html = flashHtml();
    if (view && view.winner) {
      html += '<div class="card win-card"><div class="trophy">🏆</div><h2 class="title">Tu remportes la partie !</h2>'
        + '<p class="hint">Tu as éliminé ton propre assassin : +2 points bonus.</p></div>';
    } else if (winners.length) {
      html += '<div class="card win-card"><div class="trophy">🏆</div><h2 class="title">' + esc(winners.map(function (w) { return w.name; }).join(', ')) + (winners.length > 1 ? ' remportent' : ' remporte') + ' la partie</h2>'
        + '<p class="hint">Dernier survivant : il a éliminé son propre assassin et gagné les 2 points bonus.</p></div>';
    } else {
      html += '<div class="card win-card"><h2 class="title">Partie terminée</h2><p class="hint">Le classement final est ci-dessous.</p></div>';
    }
    html += '<div class="card board-card"><div class="label">Classement final</div><table class="board"><thead><tr><th>#</th><th>Joueur</th><th class="num">Pts</th><th>Éliminé(e)s</th></tr></thead><tbody>';
    board.forEach(function (r) {
      var me = view && r.id === view.id;
      var vics = (r.killList || []).map(function (k) { return esc(k.name) + (k.bonus ? ' <span class="star">★</span>' : '') + (k.word ? ' <span class="wordstar">✦</span>' : ''); }).join(', ');
      html += '<tr class="' + (me ? 'me ' : '') + (r.winner ? 'winner' : '') + '">'
        + '<td class="rank">' + r.rank + '</td>'
        + '<td class="who"><div class="who-name">' + esc(r.name) + (r.winner ? ' 🏆' : '') + (me ? ' <span class="you-tag">toi</span>' : '') + '</div>'
        + (!r.alive && r.killedByName ? '<div class="who-sub">éliminé(e) par ' + esc(r.killedByName) + '</div>' : '')
        + '</td>'
        + '<td class="num pts">' + r.points + '</td>'
        + '<td class="victims">' + (vics || '<span class="none">—</span>') + '</td></tr>';
    });
    html += '</tbody></table><p class="legend">1 point par élimination · ★ +2 points bonus pour avoir éliminé son propre assassin.' + (pub.mode === 'mot' ? ' · ✦ +1 point bonus pour le mot fait dire (seule l\'action élimine).' : '') + '</p></div>';
    return html;
  }

  function footer() {
    return '<footer class="foot"><details class="rules"><summary>Comment jouer ?</summary><ol>'
      + '<li>Inscris-toi avec ton prénom avant la fin du compte à rebours.</li>'
      + '<li>Au coup d\'envoi, découvre ta cible et la mission qu\'elle doit accomplir pour être éliminée.</li>'
      + '<li>Une fois la mission réussie, reviens sur cette page et déclare la personne que tu as éliminée.</li>'
      + '<li>Tu récupères alors sa mission et sa cible.</li>'
      + '<li>Si la mission héritée te concerne toi, tu as éliminé ton propre assassin : +2 points bonus et tu remportes la partie.</li>'
      + (pub && pub.mode === 'mot' ? '<li>Mode action + mot : ta cible doit aussi dire un mot. S\'il le dit, tu gagnes +1 point bonus ; mais seule l\'action permet de l\'éliminer. En héritant d\'une cible, tu hérites aussi de son mot.</li>' : '')
      + '</ol></details><a class="admin-link" href="admin.html">Espace animateur</a></footer>';
  }

  function render(force) {
    if (!pub) {
      if (!online) app.innerHTML = '<div class="boot">Connexion au serveur impossible…<br>Vérifie que tu es bien sur le même Wi-Fi que l\'animateur.</div>';
      return;
    }
    var sig = JSON.stringify([
      pub.phase, pub.playersCount, pub.aliveCount, pub.deadline,
      view ? [view.id, view.alive, view.points, view.targetName, view.mission, view.winner, view.killedByName, view.kills.length] : null,
      flash ? flash.kind + '|' + flash.text : null,
      killFormOpen, online
    ]);
    if (!force && sig === lastKey) { updateCountdown(); return; }
    lastKey = sig;

    // le HTML est reconstruit : on conserve une saisie de prénom en cours
    var active = document.activeElement;
    var keep = null;
    if (active && active.id === 'name-input') {
      keep = { id: 'name-input', value: active.value, start: active.selectionStart, end: active.selectionEnd };
    }

    var html = header();
    if (pub.phase === 'inscription') html += screenInscription();
    else if (pub.phase === 'jeu') html += screenJeu();
    else html += screenFini();
    html += footer();
    app.innerHTML = html;

    if (keep) {
      var el = document.getElementById(keep.id);
      if (el) { el.value = keep.value; el.focus(); try { el.setSelectionRange(keep.start, keep.end); } catch (e) {} }
    }
    bind();
    updateCountdown();
  }

  function bind() {
    var nameInput = document.getElementById('name-input');
    var btnJoin = document.getElementById('btn-join');
    var btnIdentify = document.getElementById('btn-identify');
    if (btnJoin) btnJoin.addEventListener('click', function () { doJoin(nameInput ? nameInput.value : ''); });
    if (btnIdentify) btnIdentify.addEventListener('click', function () { doIdentify(nameInput ? nameInput.value : ''); });
    if (nameInput) nameInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); if (btnJoin) btnJoin.click(); else if (btnIdentify) btnIdentify.click(); }
    });
    var open = document.getElementById('btn-open-kill');
    if (open) open.addEventListener('click', function () {
      killFormOpen = true; selectedVictim = ''; flash = null; render(true);
      var s = document.getElementById('victim-select'); if (s) s.focus();
    });
    var cancel = document.getElementById('btn-cancel-kill');
    if (cancel) cancel.addEventListener('click', function () { killFormOpen = false; selectedVictim = ''; render(true); });
    var sel = document.getElementById('victim-select');
    var confirmBtn = document.getElementById('btn-confirm-kill');
    if (sel && confirmBtn) {
      sel.addEventListener('change', function () { selectedVictim = sel.value; confirmBtn.disabled = !selectedVictim; });
      confirmBtn.addEventListener('click', function () { if (selectedVictim) doKill(); });
    }
  }

  // ---------- démarrage ----------
  sync();
  setInterval(sync, 2500);
  setInterval(updateCountdown, 250);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) sync(); });
})();
