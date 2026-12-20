(function () {
  const $ = (id) => document.getElementById(id);
  let currentGuildId = null;
  let currentConfig = null;
  let allChannels = [];
  let allMembers = [];
  let allCommands = [];
  let voicePoll = null;
  let previewAudio = null;
  // Sons populaires vérifiés : affichés par défaut, même si la recherche MyInstants est bloquée
  const POPULAR_SOUNDS = [
    { title: '💥 VINE BOOM SOUND', mp3Url: 'https://www.myinstants.com/media/sounds/vine-boom.mp3' },
    { title: '😐 BRUH sound effect!', mp3Url: 'https://www.myinstants.com/media/sounds/bruh-sound-effect_WstdzdM.mp3' },
    { title: '📯 MLG AIR HORN', mp3Url: 'https://www.myinstants.com/media/sounds/mlg-airhorn.mp3' },
    { title: '🎬 Record scratch', mp3Url: 'https://www.myinstants.com/media/sounds/record-scratch-clean.mp3' },
    { title: '😱 Oh no no no laugh', mp3Url: 'https://www.myinstants.com/media/sounds/oh-no-no-no-no-laugh.mp3' },
    { title: '🎬 Vine Boom (meme)', mp3Url: 'https://www.myinstants.com/media/sounds/vine-boom-meme_cCCpxZG.mp3' },
    { title: '💥 Sudden Suspense Boom', mp3Url: 'https://www.myinstants.com/media/sounds/sudden-suspense-boom.mp3' }
  ];
  let myinstantsResults = [...POPULAR_SOUNDS];
  let showingPopular = true;
  let currentVoiceStatus = { connected: false, channelId: null, channelName: null, playing: false, queued: 0 };

  function toast(msg, type) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast show ' + (type || '');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), 3500);
  }

  async function api(url, options) {
    const res = await fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json' } }, options || {}));
    if (res.status === 401) { window.location.href = '/auth/discord'; throw new Error('Session expirée'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Erreur ' + res.status);
    return data;
  }

  function fillChannelSelect(selectId, selectedId, placeholder) {
    const sel = $(selectId);
    if (!sel) return;
    sel.innerHTML = `<option value="">${placeholder || 'Aucun'}</option>` +
      allChannels.map(c => `<option value="${c.id}" ${c.id === selectedId ? 'selected' : ''}># ${escapeHtml(c.name)}</option>`).join('');
  }
  function fillRoleSelect(selectedId) {
    const sel = $('cfgAutorole');
    sel.innerHTML = '<option value="">Aucun</option>' +
      (window._roles || []).map(r => `<option value="${r.id}" ${r.id === selectedId ? 'selected' : ''}>${escapeHtml(r.name)}</option>`).join('');
  }
  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  async function loadGuild(guildId) {
    currentGuildId = guildId;
    document.querySelectorAll('.guild-item').forEach(el => el.classList.toggle('active', el.dataset.id === guildId));
    const btn = $('saveGeneral'); // réinitialise les boutons
    document.querySelectorAll('#panel .btn').forEach(b => b.disabled = false);

    const [data, channels, roles] = await Promise.all([
      api(`/api/guild/${guildId}/config`),
      api(`/api/guild/${guildId}/channels`).catch(() => []),
      api(`/api/guild/${guildId}/roles`).catch(() => [])
    ]);
    currentConfig = data.config;
    allCommands = data.allCommands || [];
    allChannels = channels; window._roles = roles;

    // Affiche le panel (il est caché par défaut dans le HTML)
    $('panel').classList.remove('hidden');
    $('noGuild').classList.add('hidden');

    $('guildTitle').textContent = data.guild?.name || 'Serveur';
    $('guildSub').textContent = data.guild ? `${data.guild.memberCount} membres • ID ${guildId}` : guildId;
    $('ovMembers').textContent = data.guild?.memberCount ?? '—';

    const cfg = currentConfig;
    $('ovCommands').textContent = cfg.stats?.commandsUsed || 0;
    $('ovJoins').textContent = cfg.stats?.joins || 0;
    $('ovLeaves').textContent = cfg.stats?.leaves || 0;
    $('ovMods').textContent = cfg.stats?.moderations || 0;

    // Général
    $('cfgPrefix').value = cfg.prefix || '!';
    $('cfgAutorole').value = cfg.autoroleId || '';
    fillRoleSelect(cfg.autoroleId);
    fillChannelSelect('cfgLogsChannel', cfg.logs?.channelId, 'Aucun');
    $('cfgLogsEnabled').checked = !!cfg.logs?.enabled;

    // Bienvenue / départ
    $('cfgWelcomeEnabled').checked = !!cfg.welcome?.enabled;
    fillChannelSelect('cfgWelcomeChannel', cfg.welcome?.channelId, 'Choisir...');
    $('cfgWelcomeMessage').value = cfg.welcome?.message || '';
    $('cfgLeaveEnabled').checked = !!cfg.leave?.enabled;
    fillChannelSelect('cfgLeaveChannel', cfg.leave?.channelId, 'Choisir...');
    $('cfgLeaveMessage').value = cfg.leave?.message || '';
    fillChannelSelect('announceChannel', '', 'Choisir...');

    // Automod
    $('amEnabled').checked = !!cfg.automod?.enabled;
    $('amBadWords').value = (cfg.automod?.badWords || []).join('\n');
    $('amSpamEnabled').checked = !!cfg.automod?.antiSpamEnabled;
    $('amSpamLimit').value = cfg.automod?.antiSpamLimit ?? 5;
    $('amSpamWindow').value = cfg.automod?.antiSpamWindowSec ?? 5;
    $('amCapsEnabled').checked = !!cfg.automod?.antiCapsEnabled;
    $('amCapsPercent').value = cfg.automod?.capsPercent ?? 70;

    // Vocal : voix + vitesse par défaut
    if (cfg.voice?.ttsSpeed) $('ttsSpeed').value = cfg.voice.ttsSpeed;
    if (cfg.voice?.ttsVoice) $('ttsVoice').value = cfg.voice.ttsVoice;

    renderCommandsToggles(cfg.disabledCommands || []);
    // Les membres ne sont chargés que quand on ouvre l'onglet "Membres"
    // (évite de bombarder Discord dès le chargement de la page)
    allMembers = [];
    $('membersList').innerHTML = '<div class="hint">Clique sur cet onglet pour charger les membres.</div>';
    // Onglet Serveur : on repart de zéro pour ce serveur
    serverData = null; channelFormState = null; roleFormState = null;
    memberOptionsLoaded = false; currentMemberRolesFor = null;
    $('channelFormCard').classList.add('hidden');
    $('roleFormCard').classList.add('hidden');
    $('memberRoleSelect').innerHTML = '<option value="">Choisir un membre…</option>';
    $('memberRolesList').innerHTML = '<div class="hint">Choisis un membre ci-dessus pour voir ses rôles.</div>';
    $('saveMemberRolesBtn').disabled = true;
    $('presenceStatus').innerHTML = 'Chargement…';
    attendanceFormInit = false;
    attPingRendered = false;
    ticketsFormInit = false;
    $('ticketsStatus').innerHTML = 'Chargement…';
    $('openTicketsList').innerHTML = '<div class="hint">Chargement…</div>';
    $('ticketsHistoryList').innerHTML = '<div class="hint">Chargement…</div>';
    closeTicketChatPanel();
    $('historyList').innerHTML = 'Chargement…';
    $('attendanceStatus').innerHTML = 'Chargement…';
    $('attHammertime').value = '';
    loadLogs();
    const voiceSection = document.querySelector('[data-panel="voice"]');
    if (voiceSection && !voiceSection.classList.contains('hidden')) loadVoiceChannels();
    const serverSection = document.querySelector('[data-panel="server"]');
    if (serverSection && !serverSection.classList.contains('hidden')) { loadServerStructure(); loadMemberOptions(); }
  }

  function renderCommandsToggles(disabled) {
    const html = allCommands.map(name => `
      <div class="cmd-row">
        <span><code>/${escapeHtml(name)}</code></span>
        <label class="switch"><input type="checkbox" class="cmd-toggle" value="${escapeHtml(name)}" ${disabled.includes(name) ? '' : 'checked'}><span class="slider"></span></label>
      </div>`).join('');
    $('commandsList').innerHTML = html;
    $('ovCommandsList').innerHTML = allCommands.map(name =>
      disabled.includes(name)
        ? `<div class="cmd-row"><code>/${escapeHtml(name)}</code><span style="color:var(--red);font-size:13px">Désactivée</span></div>`
        : `<div class="cmd-row"><code>/${escapeHtml(name)}</code><span style="color:var(--green);font-size:13px">Active</span></div>`
    ).join('');
  }

  async function saveConfig(patch, btn) {
    if (!currentGuildId) return;
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Enregistrement...'; }
    try {
      const res = await api(`/api/guild/${currentGuildId}/config`, { method: 'PUT', body: JSON.stringify(patch) });
      currentConfig = res.config;
      toast('✅ Configuration enregistrée !', 'ok');
      // met à jour les stats affichées sans recharger tout
      $('ovCommands').textContent = currentConfig.stats?.commandsUsed || 0;
    } catch (e) {
      toast('❌ ' + e.message, 'err');
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = '💾 Enregistrer'; }
    }
  }

  async function loadMembers() {
    $('membersList').innerHTML = '<div class="hint">Chargement des membres...</div>';
    try {
      allMembers = (await api(`/api/guild/${currentGuildId}/members`)).filter(m => m && m.id);
      renderMembers($('memberSearch').value || '');
    } catch (e) {
      $('membersList').innerHTML = `<div class="hint">Erreur: ${escapeHtml(e.message)}</div><button class="btn secondary small" id="retryMembersBtn" style="margin-top:10px">🔄 Réessayer</button>`;
      const rb = $('retryMembersBtn');
      if (rb) rb.addEventListener('click', loadMembers);
    }
  }

  function renderMembers(query) {
    const q = query.toLowerCase();
    const list = allMembers.filter(m => m.username.toLowerCase().includes(q) || m.tag.toLowerCase().includes(q)).slice(0, 200);
    if (!list.length) { $('membersList').innerHTML = '<div class="hint">Aucun membre trouvé.</div>'; return; }
    $('membersList').innerHTML = list.map(m => `
      <div class="member-row">
        <span><img src="${m.avatarUrl}" alt=""> <b>${escapeHtml(m.username)}</b> <span class="hint">${escapeHtml(m.tag)}</span></span>
        <span class="actions">
          <button class="btn secondary small" data-mod="timeout" data-user="${m.id}">🔇 Mute 10min</button>
          <button class="btn secondary small" data-mod="untimeout" data-user="${m.id}">🔊 Unmute</button>
          <button class="btn secondary small" data-mod="kick" data-user="${m.id}">👢 Kick</button>
          <button class="btn danger small" data-mod="ban" data-user="${m.id}">🔨 Ban</button>
        </span>
      </div>`).join('');
    $('membersList').querySelectorAll('[data-mod]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const action = btn.dataset.mod, userId = btn.dataset.user;
        const label = { kick: 'expulser', ban: 'bannir définitivement', timeout: 'rendre muet 10 minutes', untimeout: 'redonner la parole à' }[action];
        if (!confirm(`Tu veux ${label} ce membre ?`)) return;
        btn.disabled = true;
        try {
          await api(`/api/guild/${currentGuildId}/moderation`, { method: 'POST', body: JSON.stringify({ action, userId, reason: 'Via le panel web par ' + ($('meName').textContent || '') }) });
          toast('✅ Action effectuée !', 'ok');
          loadLogs();
        } catch (e) { toast('❌ ' + e.message, 'err'); }
        btn.disabled = false;
      });
    });
  }

  async function loadLogs() {
    try {
      const logs = await api(`/api/guild/${currentGuildId}/logs`);
      if (!logs.length) { $('logsList').innerHTML = '<div class="hint">Aucun log pour l\'instant.</div>'; return; }
      $('logsList').innerHTML = logs.map(l => `
        <div class="log-line"><b>${escapeHtml(l.action)}</b> — ${escapeHtml(l.type)} • par ${escapeHtml(l.actor)}
        ${l.details ? '• ' + escapeHtml(l.details) : ''}
        <span style="float:right">${new Date(l.at).toLocaleString('fr-FR')}</span></div>`).join('');
    } catch (e) {
      $('logsList').innerHTML = '<div class="hint">Erreur de chargement des logs.</div>';
    }
  }

  // ---------- Vocal : salons, TTS, soundboard MyInstants ----------
  async function loadVoiceChannels() {
    if (!currentGuildId) return;
    try {
      const data = await api(`/api/guild/${currentGuildId}/voice-channels`);
      renderVoiceChannels(data);
    } catch (e) {
      $('voiceStatus').textContent = '❌ ' + e.message;
    }
  }

  function renderVoiceChannels(data) {
    const status = data.status || {};
    currentVoiceStatus = status;
    let statusHtml = status.connected
      ? `🤖 Bot connecté dans <b>#${escapeHtml(status.channelName || '?')}</b>${status.playing ? ' • 🔊 en train de parler/jouer un son…' : ' • en attente'}${status.queued ? ` • ⏳ ${status.queued} en file` : ''}`
      : '🤖 Le bot n\'est connecté dans aucun salon vocal pour le moment.';
    if (status.connected && status.botServerMuted) statusHtml += '<br>🔇 <b>Le bot est muet par le serveur !</b> Donne-lui la permission « Rendre muet des membres » ou démarque-le manuellement dans Discord.';
    else if (status.connected && status.botMuted) statusHtml += '<br>🔇 Le bot semble muet (micro coupé).';
    if (status.lastError) statusHtml += `<br>⚠️ Dernière erreur audio : ${escapeHtml(status.lastError)}`;
    $('voiceStatus').innerHTML = statusHtml;

    // Menu déroulant salon (chatbox + soundboard), on garde le choix actuel
    const sel = $('ttsChannel');
    const previous = sel.value || status.channelId || '';
    sel.innerHTML = '<option value="">Choisir un salon vocal...</option>' + (data.channels || []).map(c =>
      `<option value="${c.id}" ${c.id === previous ? 'selected' : ''}>🔊 ${escapeHtml(c.name)} (${c.memberCount} en ligne)${c.isBotHere ? ' 🤖 bot ici' : ''}</option>`
    ).join('');

    if (!data.channels?.length) {
      $('voiceChannelsList').innerHTML = '<div class="hint">Aucun salon vocal sur ce serveur. Crée-en un dans Discord (salon → vocal), puis Actualiser.</div>';
      return;
    }
    $('voiceChannelsList').innerHTML = data.channels.map(c => `
      <div class="voice-card">
        <div class="voice-head">
          <b>${c.type === 13 ? '🎤' : '🔊'} ${escapeHtml(c.name)}</b>
          ${c.isBotHere
            ? '<button class="btn danger small" data-voice-leave="1">⏏️ Déconnecter le bot</button>'
            : `<button class="btn small" data-voice-join="${c.id}" ${c.botCanConnect ? '' : 'disabled title="Le bot n\'a pas la permission de se connecter ici"'}>🎙️ Connecter le bot</button>`}
        </div>
        <div class="pills">
          ${c.members.length
            ? c.members.map(m => `<span class="pill"><img src="${m.avatarUrl}" alt="">${escapeHtml(m.username)}${m.bot ? ' 🤖' : ''}${m.serverMuted ? ' 🔇' : (m.muted ? ' 🎙️✕' : '')}</span>`).join('')
            : '<span class="hint">Personne pour le moment</span>'}
        </div>
        ${!c.botCanConnect ? '<div class="hint" style="margin-top:8px;color:var(--red)">⚠️ Le bot n\'a pas la permission « Se connecter » dans ce salon (rôle du bot trop bas ou salon privé)</div>' : ''}
      </div>`).join('');
  }

  async function searchMyInstants(query) {
    const q = (query ?? $('myinstantsQuery').value).trim();
    if (!q) return toast('❌ Tape un mot à chercher sur MyInstants.', 'err');
    $('myinstantsQuery').value = q;
    $('myinstantsResults').innerHTML = '<div class="hint">🔎 Recherche sur MyInstants…</div>';
    try {
      myinstantsResults = await api(`/api/guild/${currentGuildId}/myinstants?q=${encodeURIComponent(q)}`);
      showingPopular = false;
      renderMyInstants();
    } catch (e) {
      // En cas d'erreur de recherche, on ré-affiche les sons populaires plutôt que rien
      myinstantsResults = [...POPULAR_SOUNDS];
      showingPopular = true;
      renderMyInstants();
      toast('❌ ' + e.message + ' — sons populaires affichés en dessous.', 'err');
    }
  }

  function renderMyInstants() {
    if (!myinstantsResults.length) {
      $('myinstantsResults').innerHTML = '<div class="hint">Aucun son trouvé sur MyInstants pour cette recherche. 💡 Essaie en anglais : <b>vine boom</b>, <b>bruh</b>, <b>air horn</b>, <b>record scratch</b>, <b>laugh</b>…</div>';
      return;
    }
    const heading = showingPopular ? '<div class="hint" style="margin-bottom:10px">⭐ <b>Sons populaires</b> — prêts à envoyer tout de suite (cherche plus haut pour d\'autres sons) :</div>' : '';
    $('myinstantsResults').innerHTML = heading + '<div class="sound-grid">' + myinstantsResults.map((s, i) => `
      <div class="sound-card">
        <div class="stitle">🎵 ${escapeHtml(s.title)}</div>
        <div class="sbtns">
          <button class="btn secondary small" data-sound-preview="${i}">▶️ Aperçu</button>
          <button class="btn small" data-sound-send="${i}">📨 Envoyer</button>
        </div>
      </div>`).join('') + '</div>';
  }

  function stopPreview() {
    if (previewAudio) { try { previewAudio.pause(); } catch {} previewAudio = null; }
  }

  // ---------- Serveur : salons, catégories, rôles ----------
  const PERMISSIONS_UI = [
    { name: 'Administrator', label: '👑 Administrateur (TOUT — dangereux)', bit: 1n << 3n, admin: true },
    { name: 'ManageChannels', label: '⚙️ Gérer les salons', bit: 1n << 4n },
    { name: 'ManageRoles', label: '🎭 Gérer les rôles', bit: 1n << 28n },
    { name: 'ManageMessages', label: '🧹 Gérer les messages', bit: 1n << 13n },
    { name: 'ModerateMembers', label: '⏱️ Timeout des membres', bit: 1n << 40n },
    { name: 'KickMembers', label: '👢 Expulser des membres', bit: 1n << 1n },
    { name: 'BanMembers', label: '🔨 Bannir des membres', bit: 1n << 2n },
    { name: 'ManageNicknames', label: '✏️ Gérer les surnoms', bit: 1n << 27n },
    { name: 'ChangeNickname', label: '✏️ Changer son surnom', bit: 1n << 26n },
    { name: 'ViewChannel', label: '👁️ Voir les salons', bit: 1n << 10n },
    { name: 'SendMessages', label: '💬 Envoyer des messages', bit: 1n << 11n },
    { name: 'EmbedLinks', label: '🔗 Intégrer des liens', bit: 1n << 14n },
    { name: 'AttachFiles', label: '📎 Joindre des fichiers', bit: 1n << 15n },
    { name: 'ReadMessageHistory', label: '📜 Lire l\'historique', bit: 1n << 16n },
    { name: 'MentionEveryone', label: '📢 Mentionner @everyone', bit: 1n << 17n },
    { name: 'UseExternalEmojis', label: '😀 Emojis externes', bit: 1n << 18n },
    { name: 'AddReactions', label: '⭐ Réactions aux messages', bit: 1n << 6n },
    { name: 'Connect', label: '🎙️ Se connecter aux vocaux', bit: 1n << 20n },
    { name: 'Speak', label: '🔊 Parler dans les vocaux', bit: 1n << 21n },
    { name: 'MuteMembers', label: '🔇 Rendre muet (vocal)', bit: 1n << 22n },
    { name: 'DeafenMembers', label: '🎧 Assourdir (vocal)', bit: 1n << 23n },
    { name: 'MoveMembers', label: '↔️ Déplacer (vocal)', bit: 1n << 24n },
    { name: 'Stream', label: '📹 Partager son écran', bit: 1n << 9n },
    { name: 'PrioritySpeaker', label: '📣 Parole prioritaire (vocal)', bit: 1n << 8n },
    { name: 'RequestToSpeak', label: '🎤 Demander la parole (scène)', bit: 1n << 32n },
    { name: 'ManageThreads', label: '🧵 Gérer les fils', bit: 1n << 34n },
    { name: 'CreatePublicThreads', label: '🧵 Créer des fils publics', bit: 1n << 35n },
    { name: 'SendMessagesInThreads', label: '🧵 Écrire dans les fils', bit: 1n << 38n },
    { name: 'ManageEvents', label: '📅 Gérer les événements', bit: 1n << 33n }
  ];
  let serverData = null;
  let attendanceFormInit = false;
  let attPingRendered = false;
  let ticketsFormInit = false;
  let selectedTicketChatId = '';
  let selectedTicketChatNumber = 0;
  let ticketChatPoll = null;
  let ticketChatLoading = false;
  let channelFormState = null;
  let roleFormState = null;
  let memberOptionsLoaded = false;
  let currentMemberRolesFor = null;

  const CHANNEL_ICONS = { 0: '💬', 2: '🔊', 13: '🎤', 5: '📢', 15: '🧵', 11: '🧵', 4: '🗂️' };

  function buildPermCheckboxes() {
    $('rfPerms').innerHTML = PERMISSIONS_UI.map(p =>
      `<label class="perm-item ${p.admin ? 'admin' : ''}"><input type="checkbox" data-perm="${p.name}"> ${escapeHtml(p.label)}</label>`
    ).join('');
  }

  async function loadServerStructure() {
    if (!currentGuildId) return;
    try {
      serverData = await api(`/api/guild/${currentGuildId}/server-structure`);
      renderStructure();
      renderRolesList();
      renderPresenceStatus();
      renderAttendanceStatus();
      renderHistory();
      renderTicketsStatus();
    } catch (e) {
      $('structureList').innerHTML = `<div class="hint">❌ ${escapeHtml(e.message)}</div>`;
      $('rolesList').innerHTML = `<div class="hint">❌ ${escapeHtml(e.message)}</div>`;
      $('attendanceStatus').innerHTML = `<div class="hint">❌ ${escapeHtml(e.message)}</div>`;
      $('historyList').innerHTML = `<div class="hint">❌ ${escapeHtml(e.message)}</div>`;
      $('ticketsStatus').innerHTML = `<div class="hint">❌ ${escapeHtml(e.message)}</div>`;
      $('openTicketsList').innerHTML = `<div class="hint">❌ ${escapeHtml(e.message)}</div>`;
      $('ticketsHistoryList').innerHTML = `<div class="hint">❌ ${escapeHtml(e.message)}</div>`;
    }
  }

  function renderPresenceStatus() {
    const el = $('presenceStatus');
    if (!el || !serverData) return;
    const p = serverData.presence || {};
    const canManage = !!serverData.botPerms?.manageChannels;
    const configured = !!p.categoryId;
    const names = Object.values(p.names || {});
    const missingKeys = Object.entries(p.channels || {})
      .filter(([key, id]) => id && !(serverData.channels || []).some(c => c.id === id))
      .map(([key]) => key);
    let html;
    if (!configured) {
      html = '🔴 <b>Pas encore créée.</b> Clique sur « Créer / Mettre à jour » pour créer la catégorie 📊 PRESENCE tout en haut du serveur.';
    } else {
      const state = p.enabled ? '🟢 <b>Activée</b> (mise à jour auto toutes les 10 min)' : '⏸️ <b>Désactivée</b> (les chiffres ne bougent plus)';
      const updated = p.lastUpdate ? new Date(p.lastUpdate).toLocaleString('fr-FR') : 'jamais';
      html = `${state} • Dernière mise à jour : ${escapeHtml(updated)}<br>${names.map(n => escapeHtml(n)).join(' &nbsp;•&nbsp; ')}`;
      if (missingKeys.length) html += `<br>⚠️ Salon(s) supprimé(s) dans Discord (${escapeHtml(missingKeys.join(', '))}) : clique sur « Créer / Mettre à jour » pour les recréer.`;
      if (p.lastError) html += `<br>⚠️ ${escapeHtml(p.lastError)}`;
    }
    el.innerHTML = html;
    $('presenceSetupBtn').disabled = !canManage;
    $('presenceRefreshBtn').disabled = !canManage || !configured;
    $('presenceDeleteBtn').disabled = !canManage || !configured;
    const toggle = $('presenceToggleBtn');
    toggle.disabled = !configured;
    toggle.textContent = p.enabled ? '⏸️ Désactiver l’auto' : '▶️ Réactiver l’auto';
  }

  function getAttendancePingSelection() {
    return {
      pingRoleIds: [...document.querySelectorAll('#attPingRoles input[data-att-role]:checked')].map(cb => cb.dataset.attRole),
      pingEveryone: $('attPingEveryone').checked
    };
  }

  function parseHammertimeInput() {
    const m = $('attHammertime').value.match(/<t:(\d{9,11})(?::[a-zA-Z])?>/);
    return m ? parseInt(m[1], 10) : null;
  }

  function updateHammertimePreview() {
    const prev = $('attHammertimePreview');
    if (!prev) return;
    const raw = $('attHammertime').value.trim();
    if (raw) {
      const unix = parseHammertimeInput();
      if (!unix) {
        prev.innerHTML = '⚠️ Hammertime illisible : colle un code du type <font face="monospace">&lt;t:1767225600:t&gt;</font> (généré par un site hammertime), ou laisse ce champ vide et choisis l’heure.';
        return;
      }
      const d = new Date(unix * 1000);
      const paris = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
      $('attAutoTime').value = paris;
      prev.innerHTML = `✅ Hammertime reconnu : <b>${escapeHtml(paris)}</b> (heure de Paris) → l’heure quotidienne est réglée dessus. Dans Discord, ton code s’affichera <font face="monospace">&lt;t:${unix}:t&gt;</font> à l’heure locale de chacun.`;
      return;
    }
    const val = $('attAutoTime').value;
    if (val) {
      const [h, mi] = val.split(':').map(Number);
      const d = new Date();
      d.setHours(h || 0, mi || 0, 0, 0);
      if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
      const unix = Math.floor(d.getTime() / 1000);
      prev.innerHTML = `💡 Aperçu hammertime pour <b>${escapeHtml(val)}</b> : <font face="monospace">&lt;t:${unix}:t&gt;</font> — dans l’embed, chaque membre le verra à son heure locale. Tu peux aussi coller ton propre hammertime à droite pour convertir une heure précise.`;
    } else {
      prev.innerHTML = '💡 Un hammertime (<font face="monospace">&lt;t:...:t&gt;</font>) s’affiche dans Discord à l’heure locale de chaque membre. Colle-en un ici : je le convertis en heure quotidienne de Paris.';
    }
  }

  function renderAttendanceStatus() {
    const el = $('attendanceStatus');
    if (!el || !serverData) return;
    const a = serverData.attendance || {};
    const counts = a.counts || { present: 0, absent: 0, late: 0, total: 0 };

    // Salon de destination (salons texte uniquement), sélection conservée
    const prevChannel = $('attChannel').value || a.channelId || '';
    const textChannels = (serverData.channels || []).filter(c => c.type === 0 || c.type === 5);
    $('attChannel').innerHTML = '<option value="">Choisir un salon texte…</option>' +
      textChannels.map(c => `<option value="${c.id}" ${c.id === prevChannel ? 'selected' : ''}># ${escapeHtml(c.name)}</option>`).join('');

    // Rôles à ping (mentionnables uniquement), coches conservées entre rechargements
    const existingChecked = new Set([...document.querySelectorAll('#attPingRoles input[data-att-role]:checked')].map(cb => cb.dataset.attRole));
    // Après le 1er rendu, on fait confiance aux cases (même si tout est décoché) pour ne pas les ré-cocher
    const checkedSet = attPingRendered ? existingChecked : new Set(a.pingRoleIds || []);
    attPingRendered = true;
    const pingRoles = (serverData.roles || []).filter(r => r.mentionable && !r.isEveryone);
    $('attPingRoles').innerHTML = pingRoles.length
      ? pingRoles.map(r => `<label class="perm-item"><input type="checkbox" data-att-role="${r.id}" ${checkedSet.has(r.id) ? 'checked' : ''}><span class="role-dot" style="background:${r.colorHex}"></span>${escapeHtml(r.name)}</label>`).join('')
      : '<div class="hint">Aucun rôle « mentionnable » pour le moment (dans Discord : Paramètres du serveur → Rôles → active « Mentionnable » sur les rôles à ping).</div>';

    // Formulaire pré-rempli une seule fois par serveur (pour ne pas écraser la saisie)
    if (!attendanceFormInit) {
      $('attTitle').value = a.title || '📋 Appel Presence';
      $('attDescription').value = a.description || '';
      $('attAutoTime').value = String(a.autoTime || '20:00').slice(0, 5);
      $('attAutoEnabled').checked = !!a.autoEnabled;
      $('attPingEveryone').checked = !!a.pingEveryone;
      attendanceFormInit = true;
      updateHammertimePreview();
    }

    let html;
    if (!a.hasMessage) {
      html = `🔴 <b>Aucun appel publié.</b> Choisis un salon, un titre, puis « Publier l’appel ».${a.autoEnabled ? ` Publication auto activée à <b>${escapeHtml(String(a.autoTime || '').slice(0, 5))}</b> (heure de Paris).` : ''}`;
    } else {
      const state = a.closed ? '🔒 <b>Appel terminé</b>' : '🟢 <b>Appel en cours</b>';
      const started = a.startedAt ? new Date(a.startedAt).toLocaleString('fr-FR') : '?';
      html = `${state} depuis ${escapeHtml(started)} • ✅ ${counts.present} présent(s) • ❌ ${counts.absent} absent(s) • ⏳ ${counts.late} en retard`;
      if (a.pingNames && a.pingNames.length) html += `<br>📢 Ping à chaque publication : ${a.pingNames.map(n => escapeHtml(n)).join(', ')}`;
      if (a.autoEnabled) html += `<br>🔁 Publication auto quotidienne à <b>${escapeHtml(String(a.autoTime || '').slice(0, 5))}</b> (heure de Paris, affichée en hammertime dans l’embed).`;
    }
    if (a.lastError) html += `<br>⚠️ ${escapeHtml(a.lastError)}`;
    el.innerHTML = html;

    $('attendancePublishBtn').disabled = !textChannels.length;
    $('attendanceRefreshBtn').disabled = !a.hasMessage;
    $('attendanceResetBtn').disabled = !a.hasMessage;
    $('attendanceCloseBtn').disabled = !a.hasMessage || !!a.closed;
    $('attendanceDeleteBtn').disabled = !a.hasMessage;
  }

  function renderHistory() {
    const el = $('historyList');
    if (!el || !serverData) return;
    const history = serverData.attendance?.history || [];
    if (!history.length) {
      el.innerHTML = '<div class="hint">Aucun appel archivé pour le moment. Dès qu’un appel est terminé, remplacé par un nouvel appel ou vieux de 12 heures, une copie apparaîtra ici.</div>';
      return;
    }
    const chanName = (id) => (serverData.channels || []).find(c => c.id === id)?.name || 'salon supprimé';
    const fmtNames = (arr) => (arr && arr.length ? arr.map(n => escapeHtml(n)).join(', ') : '<i>Personne</i>');
    el.innerHTML = history.map(h => {
      const date = h.startedAt ? new Date(h.startedAt).toLocaleString('fr-FR') : '?';
      const counts = h.counts || { present: 0, absent: 0, late: 0 };
      return `<div style="border:1px solid rgba(128,128,128,.35);border-radius:12px;padding:14px;margin-bottom:12px;background:rgba(128,128,128,.06)">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:8px">
          <b>${escapeHtml(h.title || '📋 Appel Presence')}</b>
          <span class="hint">${h.closed ? '🔒 terminé' : '📦 archivé'} • ${escapeHtml(date)} • #${escapeHtml(chanName(h.channelId))}</span>
        </div>
        <div style="margin-bottom:6px">✅ <b>${counts.present || 0}</b> présent(s) &nbsp;•&nbsp; ❌ <b>${counts.absent || 0}</b> absent(s) &nbsp;•&nbsp; ⏳ <b>${counts.late || 0}</b> en retard</div>
        <div class="hint" style="line-height:1.7">
          <:up:1582787004368687155> Présent : ${fmtNames(h.names?.present)}<br>
          <:down:1582786970029924594> Absent : ${fmtNames(h.names?.absent)}<br>
          <:fuckyou:1582786939973804143> En retard : ${fmtNames(h.names?.late)}
        </div>
      </div>`;
    }).join('');
  }

  // ---------- Conversation en direct d'un ticket ouvert (dans le panel) ----------
  function updateTicketChatHeader(t) {
    if (!t) return;
    $('ticketChatTitle').textContent = `💬 Conversation — Ticket #${t.number || ''}`;
    const opened = t.createdAt ? new Date(t.createdAt).toLocaleString('fr-FR') : '';
    $('ticketChatMeta').innerHTML = `${escapeHtml(t.openerName || 'Membre')}${t.openerTag ? ` (${escapeHtml(t.openerTag)})` : ''} • #${escapeHtml(t.channelName || '')}${opened ? ` • ouvert le ${escapeHtml(opened)}` : ''}`;
    $('ticketChatDiscordLink').href = `https://discord.com/channels/${currentGuildId}/${t.channelId}`;
    if (t.number) selectedTicketChatNumber = t.number;
  }

  function closeTicketChatPanel() {
    selectedTicketChatId = '';
    selectedTicketChatNumber = 0;
    if (ticketChatPoll) { clearInterval(ticketChatPoll); ticketChatPoll = null; }
    const panel = $('ticketChatPanel');
    if (panel) panel.classList.add('hidden');
    const box = $('ticketChatMessages');
    if (box) box.innerHTML = '<div class="hint">Chargement…</div>';
    const input = $('ticketChatInput');
    if (input) input.value = '';
  }

  async function loadTicketChat(forceScroll = false) {
    if (!selectedTicketChatId || ticketChatLoading) return;
    const box = $('ticketChatMessages');
    if (!box) return;
    const wantedId = selectedTicketChatId;
    ticketChatLoading = true;
    try {
      const res = await api(`/api/guild/${currentGuildId}/tickets/${wantedId}/messages`);
      if (wantedId !== selectedTicketChatId) return; // l'utilisateur a changé de ticket entre-temps
      if (res.ticket) updateTicketChatHeader(res.ticket);
      const openerId = res.ticket?.openerId || '';
      const msgs = res.messages || [];
      const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
      if (!msgs.length) {
        box.innerHTML = '<div class="hint">Aucun message pour le moment dans ce ticket. Envoie le premier message ci-dessous !</div>';
      } else {
        box.innerHTML = msgs.map(m => {
          const time = m.at ? new Date(m.at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
          const badge = m.isBot ? ' <span class="hint">🤖 bot</span>' : (m.authorId && m.authorId === openerId ? ' <span class="hint">🎫 membre</span>' : '');
          const atts = (m.attachments || []).map(a => {
            const url = typeof a === 'string' ? a : a.url;
            const label = typeof a === 'string' ? 'pièce jointe' : (a.name || 'pièce jointe');
            return `<div><a href="${escapeHtml(url)}" target="_blank" rel="noopener">📎 ${escapeHtml(label)}</a></div>`;
          }).join('');
          const body = m.content ? escapeHtml(m.content) : '<i>(message sans texte)</i>';
          return `<div style="padding:8px 10px;margin-bottom:8px;border-radius:10px;${m.isBot ? 'background:rgba(88,101,242,.14)' : 'background:rgba(128,128,128,.12)'}">
            <b>${escapeHtml(m.author || 'Inconnu')}</b>${badge} <span class="hint">${escapeHtml(time)}</span>
            <div style="white-space:pre-wrap;word-break:break-word;margin-top:2px">${body}</div>${atts}
          </div>`;
        }).join('');
      }
      if (forceScroll || nearBottom) box.scrollTop = box.scrollHeight;
    } catch (err) {
      if (wantedId !== selectedTicketChatId) return;
      box.innerHTML = `<div class="hint">❌ ${escapeHtml(err.message)}</div>`;
      if (/introuvable|fermé/i.test(err.message) && ticketChatPoll) { clearInterval(ticketChatPoll); ticketChatPoll = null; }
    } finally {
      ticketChatLoading = false;
    }
  }

  async function openTicketChat(channelId, num) {
    selectedTicketChatId = channelId;
    selectedTicketChatNumber = Number(num) || 0;
    const panel = $('ticketChatPanel');
    if (!panel) return;
    panel.classList.remove('hidden');
    const t = (serverData?.tickets?.openTickets || []).find(o => o.channelId === channelId);
    if (t) updateTicketChatHeader(t);
    $('ticketChatMessages').innerHTML = '<div class="hint">Chargement…</div>';
    while (ticketChatLoading) { await new Promise(r => setTimeout(r, 250)); }
    await loadTicketChat(true);
    if (ticketChatPoll) clearInterval(ticketChatPoll);
    ticketChatPoll = setInterval(() => { loadTicketChat(false); }, 5000);
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    const input = $('ticketChatInput');
    if (input) input.focus();
  }

  async function sendTicketChatMessage() {
    if (!selectedTicketChatId) return;
    const input = $('ticketChatInput');
    const btn = $('ticketChatSendBtn');
    const content = input.value.trim();
    if (!content) { toast('❌ Écris un message avant de l’envoyer.', 'err'); input.focus(); return; }
    const oldLabel = btn.textContent;
    btn.disabled = true; btn.textContent = '⏳ Envoi…';
    try {
      await api(`/api/guild/${currentGuildId}/tickets/${selectedTicketChatId}/messages`, { method: 'POST', body: JSON.stringify({ content }) });
      input.value = '';
      await loadTicketChat(true);
      input.focus();
    } catch (err) {
      toast('❌ ' + err.message, 'err');
    }
    btn.disabled = false; btn.textContent = oldLabel || '📨 Envoyer';
  }

  function renderTicketsStatus() {
    const el = $('ticketsStatus');
    if (!el || !serverData) return;
    const t = serverData.tickets || {};
    const chanName = (id) => (serverData.channels || []).find(c => c.id === id)?.name || 'salon supprimé';

    const prevChannel = $('tkChannel').value || t.channelId || '';
    const textChannels = (serverData.channels || []).filter(c => c.type === 0 || c.type === 5);
    $('tkChannel').innerHTML = '<option value="">Choisir un salon texte…</option>' +
      textChannels.map(c => `<option value="${c.id}" ${c.id === prevChannel ? 'selected' : ''}># ${escapeHtml(c.name)}</option>`).join('');

    if (!ticketsFormInit) {
      $('tkTitle').value = t.title || '🎫 Rejoindre le club';
      $('tkDescription').value = t.description || '';
      $('tkColor').value = /^#[0-9a-fA-F]{6}$/.test(t.color || '') ? t.color : '#5865F2';
      $('tkButtonLabel').value = t.buttonLabel || '📩 Nous rejoindre';
      ticketsFormInit = true;
    }

    let html;
    if (!t.hasMessage) {
      html = '🔴 <b>Aucun message publié.</b> Choisis un salon, écris ton texte, puis « Publier le message ».';
    } else {
      html = `🟢 <b>Message en ligne</b> dans #${escapeHtml(chanName(t.channelId))} • Bouton : ${escapeHtml(t.buttonLabel || '')}`;
    }
    if (t.categoryId) {
      html += `<br>🗂️ Catégorie des tickets : <b>${escapeHtml(t.categoryName || '')}</b> • ${(t.openTickets || []).length} ticket(s) ouvert(s)`;
    } else {
      html += '<br>🗂️ La catégorie 🎫 TICKETS OUVERTS sera créée automatiquement à la publication.';
    }
    if (t.lastError) html += `<br>⚠️ ${escapeHtml(t.lastError)}`;
    el.innerHTML = html;

    $('ticketsPublishBtn').disabled = !textChannels.length;
    $('ticketsDeleteBtn').disabled = !t.hasMessage;

    // Tickets ouverts
    const openList = $('openTicketsList');
    const open = t.openTickets || [];
    if (!openList) return;
    if (!open.length) {
      openList.innerHTML = '<div class="hint">Aucun ticket ouvert pour le moment. Ils apparaîtront ici dès que quelqu’un clique le bouton 📩 Nous rejoindre.</div>';
    } else {
      openList.innerHTML = open.map(o => {
        const date = o.createdAt ? new Date(o.createdAt).toLocaleString('fr-FR') : '?';
        return `<div class="struct-row">
          <span class="sname">🎫 <b>Ticket #${o.number}</b> — #${escapeHtml(o.channelName)}<div class="stopic">${escapeHtml(o.openerName)}${o.openerTag ? ` (${escapeHtml(o.openerTag)})` : ''} • ouvert le ${escapeHtml(date)}${o.channelExists ? '' : ' • ⚠️ salon introuvable dans Discord'}</div></span>
          <span class="struct-actions">
            <button class="btn small" data-open-chat="${o.channelId}" data-num="${o.number}">💬 Conversation</button>
            <a class="btn secondary small" href="https://discord.com/channels/${currentGuildId}/${o.channelId}" target="_blank" rel="noopener">Ouvrir le salon</a>
            <button class="btn danger small" data-close-ticket="${o.channelId}" data-num="${o.number}">🔒 Fermer</button>
          </span>
        </div>`;
      }).join('');
    }

    // Conversation ouverte : si le ticket a été fermé, on masque la conversation
    if (selectedTicketChatId) {
      const sel = open.find(o => o.channelId === selectedTicketChatId);
      if (!sel) closeTicketChatPanel();
      else updateTicketChatHeader(sel);
    }

    // Historique des tickets fermés (avec transcription)
    const histList = $('ticketsHistoryList');
    if (!histList) return;
    const hist = t.history || [];
    if (!hist.length) {
      histList.innerHTML = '<div class="hint">Aucun ticket fermé pour le moment. La transcription apparaîtra ici quand un ticket sera fermé.</div>';
      return;
    }
    histList.innerHTML = hist.map(h => {
      const opened = h.createdAt ? new Date(h.createdAt).toLocaleString('fr-FR') : '?';
      const closed = h.closedAt ? new Date(h.closedAt).toLocaleString('fr-FR') : '?';
      const lines = (h.transcript || []).map(m => {
        const time = m.at ? new Date(m.at).toLocaleTimeString('fr-FR') : '';
        const atts = (m.attachments || []).map(u => ` <a href="${escapeHtml(u)}" target="_blank" rel="noopener">📎 pièce jointe</a>`).join('');
        return `<div><span class="stopic">[${escapeHtml(time)}]</span> <b>${escapeHtml(m.author || 'Inconnu')}</b> : ${escapeHtml(m.content || '')}${m.content ? '' : '<i>(message sans texte)</i>'}${atts}</div>`;
      }).join('');
      return `<details style="border:1px solid rgba(128,128,128,.35);border-radius:12px;padding:12px 14px;margin-bottom:12px;background:rgba(128,128,128,.06)">
        <summary style="cursor:pointer"><b>🎫 Ticket #${h.number}</b> — #${escapeHtml(h.channelName || '')} • ${escapeHtml(h.openerName || 'Membre')} • ${(h.transcript || []).length} message(s)
          <span class="hint">ouvert le ${escapeHtml(opened)} • fermé le ${escapeHtml(closed)} par ${escapeHtml(h.closedBy || 'Système')}</span></summary>
        <div class="hint" style="margin-top:10px;line-height:1.8">${lines || '<i>Aucun message dans la transcription.</i>'}</div>
      </details>`;
    }).join('');
  }

  function permHintsHtml(kind) {
    if (!serverData) return '';
    const ok = kind === 'channels' ? serverData.botPerms?.manageChannels : serverData.botPerms?.manageRoles;
    return ok
      ? ''
      : `<div class="hint" style="color:var(--red);margin-bottom:12px">⚠️ Le bot n'a pas la permission nécessaire sur ce serveur — donne-la à son rôle dans Discord (Paramètres du serveur → Rôles), puis cliquez sur Actualiser. Les boutons ci-dessous sont désactivés en attendant.</div>`;
  }

  function renderStructure() {
    if (!serverData) return;
    const canManage = !!serverData.botPerms?.manageChannels;
    $('serverPermsHint').innerHTML = permHintsHtml('channels') + (canManage ? '<div class="hint" style="margin-bottom:12px">↕️ Les boutons <b>⬆️ ⬇️</b> déplacent un salon ou une catégorie d’un cran (dans Discord, le nouvel ordre apparaît aussitôt).</div>' : '');
    const cats = serverData.channels.filter(c => c.type === 4);
    const chans = serverData.channels.filter(c => c.type !== 4);
    const dis = canManage ? '' : 'disabled';
    const chanBtns = (c, first = false, last = false) => `<span class="struct-actions">
      <button class="btn secondary small" data-act="move-chan-up" data-id="${c.id}" ${dis || first ? 'disabled' : ''} title="Monter d'un cran">⬆️</button>
      <button class="btn secondary small" data-act="move-chan-down" data-id="${c.id}" ${dis || last ? 'disabled' : ''} title="Descendre d'un cran">⬇️</button>
      <button class="btn secondary small" data-act="edit-chan" data-id="${c.id}" ${dis}>✏️</button>
      <button class="btn danger small" data-act="del-chan" data-id="${c.id}" data-name="${escapeHtml(c.name)}" ${dis}>🗑️</button>
    </span>`;
    const chanRow = (c, first = false, last = false) => `<div class="struct-row">
      <span class="sname">${CHANNEL_ICONS[c.type] || '#'} ${escapeHtml(c.name)}${c.private ? ' 🔒' : ''}${c.memberCount !== null && c.memberCount !== undefined ? ` <span class="stopic">👥 ${c.memberCount}</span>` : ''}${c.topic ? `<div class="stopic">${escapeHtml(c.topic)}</div>` : ''}</span>
      ${chanBtns(c, first, last)}
    </div>`;

    let html = '';
    if (!serverData.channels.length) html = '<div class="hint">Aucun salon sur ce serveur pour l\'instant.</div>';
    cats.forEach((cat, ci) => {
      const inside = chans.filter(c => c.parentId === cat.id);
      html += `<div class="struct-cat"><span>${cat.private ? '🔒 ' : ''}${escapeHtml(cat.name.toUpperCase())}</span>
        <span class="struct-actions">
          <button class="btn secondary small" data-act="move-chan-up" data-id="${cat.id}" ${dis || ci === 0 ? 'disabled' : ''} title="Monter la catégorie">⬆️</button>
          <button class="btn secondary small" data-act="move-chan-down" data-id="${cat.id}" ${dis || ci === cats.length - 1 ? 'disabled' : ''} title="Descendre la catégorie">⬇️</button>
          <button class="btn secondary small" data-act="add-in-cat" data-id="${cat.id}" ${dis}>➕ Salon</button>
          <button class="btn secondary small" data-act="edit-cat" data-id="${cat.id}" ${dis}>✏️</button>
          <button class="btn danger small" data-act="del-cat" data-id="${cat.id}" data-name="${escapeHtml(cat.name)}" ${dis}>🗑️</button>
        </span></div>`;
      html += inside.length ? inside.map((c, i) => chanRow(c, i === 0, i === inside.length - 1)).join('') : '<div class="struct-row"><span class="stopic">Aucun salon dans cette catégorie</span></div>';
    });
    const orphans = chans.filter(c => !c.parentId || !cats.some(cat => cat.id === c.parentId));
    if (orphans.length) {
      html += `<div class="struct-cat"><span>📭 Sans catégorie</span></div>` + orphans.map((c, i) => chanRow(c, i === 0, i === orphans.length - 1)).join('');
    }
    $('structureList').innerHTML = html;
  }

  function renderRolesList() {
    if (!serverData) return;
    let rolesHint = permHintsHtml('roles');
    if (serverData.botHighestRoleName) {
      rolesHint += `<div class="hint" style="margin-bottom:12px">ℹ️ <b>Hiérarchie Discord :</b> le bot ne peut modifier que les rôles <u>sous</u> son rôle le plus haut (« ${escapeHtml(serverData.botHighestRoleName)} »), même s'il est Administrateur. Pour débloquer les rôles au-dessus (marqués 🔒) : dans Discord → <b>Paramètres du serveur → Rôles</b>, glisse le rôle Administrateur du bot <b>tout en haut</b>, puis clique ici sur Actualiser.</div>`;
    }
    if (serverData.botPerms?.manageRoles) {
      rolesHint += '<div class="hint" style="margin-bottom:12px">↕️ Les boutons <b>⬆️ ⬇️</b> déplacent un rôle dans la hiérarchie (un cran à la fois, sans jamais dépasser le rôle du bot ni les rôles système).</div>';
    }
    $('rolesPermsHint').innerHTML = rolesHint;
    const canManage = !!serverData.botPerms?.manageRoles;
    const botHighestPos = serverData.botHighestPosition ?? 0;
    const disReason = !canManage ? 'Le bot n\'a pas la permission « Gérer les rôles »' : '';
    $('rolesList').innerHTML = serverData.roles.map((r, idx, arr) => {
      const canEdit = canManage && r.manageable;
      const title = !canManage ? `title="${disReason}"` : (!r.manageable ? 'title="Rôle système ou au-dessus du bot : non modifiable"' : '');
      const neighborUp = arr[idx - 1];
      const neighborDown = arr[idx + 1];
      const canMoveBase = canManage && r.manageable && !r.isEveryone && !r.managed;
      const upOk = canMoveBase && !!neighborUp && !neighborUp.managed && neighborUp.position < botHighestPos;
      const downOk = canMoveBase && !!neighborDown && !neighborDown.managed && !neighborDown.isEveryone;
      const moveBtns = (r.isEveryone || r.managed) ? '' : `<button class="btn secondary small" data-act="move-role-up" data-id="${r.id}" ${upOk ? '' : 'disabled'} title="${upOk ? 'Monter dans la hiérarchie' : 'Impossible de monter plus haut (rôle du bot ou du système au-dessus)'}">⬆️</button>
          <button class="btn secondary small" data-act="move-role-down" data-id="${r.id}" ${downOk ? '' : 'disabled'} title="${downOk ? 'Descendre dans la hiérarchie' : 'Impossible de descendre plus bas'}">⬇️</button>`;
      return `<div class="role-row">
        <span><span class="role-dot" style="background:${r.colorHex}"></span><b>${escapeHtml(r.name)}</b>
          ${r.isEveryone ? '<span class="role-badge">rôle de base</span>' : ''}
          ${r.managed ? '<span class="role-badge">🤖 système</span>' : ''}
          ${r.blockReason === 'above-bot' ? '<span class="role-badge">🔒 au-dessus du bot</span>' : ''}
          ${r.blockReason === 'bot-highest' ? '<span class="role-badge">🔒 plus haut rôle du bot</span>' : ''}
          <span class="role-badge">👥 ${r.memberCount}</span>
          ${r.hoist ? '<span class="role-badge">affiché séparément</span>' : ''}
          ${r.mentionable ? '<span class="role-badge">@mentionnable</span>' : ''}
        </span>
        <span class="struct-actions">
          ${moveBtns}
          <button class="btn secondary small" data-act="edit-role" data-id="${r.id}" ${canEdit ? '' : 'disabled'} ${title}>✏️ Modifier</button>
          ${r.isEveryone ? '' : `<button class="btn danger small" data-act="del-role" data-id="${r.id}" data-name="${escapeHtml(r.name)}" ${canEdit ? '' : 'disabled'} ${title}>🗑️</button>`}
        </span>
      </div>`;
    }).join('') || '<div class="hint">Aucun rôle.</div>';
  }

  function fillParentSelect(selectedId, excludeId) {
    const cats = (serverData?.channels || []).filter(c => c.type === 4 && c.id !== excludeId);
    $('cfParent').innerHTML = '<option value="">Aucune (tout en haut)</option>' +
      cats.map(c => `<option value="${c.id}" ${c.id === selectedId ? 'selected' : ''}>🗂️ ${escapeHtml(c.name)}</option>`).join('');
  }

  function syncChannelFormVisibility() {
    const type = channelFormState?.mode === 'edit' ? (channelFormState.typeKey || $('cfType').value) : $('cfType').value;
    const isCat = type === 'category';
    const isTextLike = type === 'text' || type === 'announcement';
    $('cfTypeField').classList.toggle('hidden', channelFormState?.mode === 'edit');
    const isCreateForum = channelFormState?.mode === 'create' && type === 'forum';
    $('cfParentField').classList.toggle('hidden', isCat || isCreateForum);
    $('cfTopicField').classList.toggle('hidden', !isTextLike || isCreateForum);
    $('cfNsfwRow').classList.toggle('hidden', !isTextLike || isCreateForum);
    $('cfPrivateRow').classList.toggle('hidden', isCreateForum);
    const saveBtn = $('saveChannelForm');
    if (saveBtn) saveBtn.disabled = isCreateForum;
    // Scènes/annonces : mode Communauté requis (les bots ne peuvent pas créer de forums du tout)
    const comm = !!serverData?.community;
    const stageOpt = document.querySelector('#cfType option[value="stage"]');
    const annOpt = document.querySelector('#cfType option[value="announcement"]');
    if (stageOpt) stageOpt.disabled = !comm;
    if (annOpt) annOpt.disabled = !comm;
    let hint = '';
    if (!comm && (type === 'stage' || type === 'announcement')) {
      hint = '⚠️ Discord refuse les scènes/annonces hors mode « Communauté » (Paramètres du serveur → Activer la communauté). Crée ce salon dans Discord : il apparaîtra ici.';
    } else if (type === 'forum' && channelFormState?.mode === 'create') {
      hint = '🧵 <b>Limite Discord :</b> aucun bot ne peut créer un forum (erreur 50024), même avec toutes les permissions. Ça prend 30 secondes dans Discord :<br>1️⃣ Ouvre Discord sur ton serveur<br>2️⃣ Clic droit sur une catégorie (ou sur le nom du serveur) → <b>Créer un salon</b><br>3️⃣ Choisis <b>Forum</b>, donne un nom, valide<br>4️⃣ Reviens ici et clique sur <b>🔄 Actualiser</b> : le forum apparaît et tu pourras le renommer, le déplacer et gérer sa visibilité depuis le panel.';
    } else if (type === 'forum') {
      hint = 'ℹ️ Les forums ne peuvent pas être créés par un bot (limite Discord) — mais celui-ci existe déjà : tu peux le renommer, le déplacer et gérer sa visibilité ici.';
    }
    const hintEl = $('cfTypeHint');
    if (hintEl) hintEl.innerHTML = hint;
  }

  function openChannelForm(opts) {
    channelFormState = { ...opts, typeKey: opts.type };
    $('channelFormTitle').textContent = opts.mode === 'create'
      ? (opts.type === 'category' ? '🗂️ Nouvelle catégorie' : '💬 Nouveau salon')
      : `${opts.isCategory ? '🗂️ Modifier la catégorie' : '✏️ Modifier le salon'} : ${opts.name || ''}`;
    $('cfName').value = opts.name || '';
    $('cfType').value = opts.type || 'text';
    $('cfTopic').value = opts.topic || '';
    $('cfPrivate').checked = !!opts.private;
    $('cfNsfw').checked = !!opts.nsfw;
    fillParentSelect(opts.parentId || '', opts.mode === 'edit' ? opts.id : null);
    syncChannelFormVisibility();
    $('channelFormCard').classList.remove('hidden');
    $('cfName').focus();
    $('channelFormCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function findChannel(id) { return (serverData?.channels || []).find(c => c.id === id); }
  function findRole(id) { return (serverData?.roles || []).find(r => r.id === id); }

  async function deleteChannelOrCategory(id, name, isCategory) {
    const msg = isCategory
      ? `Supprimer la catégorie « ${name} » ?\n\nLes salons dedans ne seront PAS supprimés : ils passeront tout en haut de la liste.`
      : `Supprimer le salon « ${name} » ?\n\nCette action est définitive (les messages dedans seront perdus).`;
    if (!confirm(msg)) return;
    try {
      await api(`/api/guild/${currentGuildId}/channels/${id}`, { method: 'DELETE' });
      toast(isCategory ? `🗂️ Catégorie « ${name} » supprimée.` : `🗑️ Salon « ${name} » supprimé.`, 'ok');
      loadServerStructure();
      loadLogs();
    } catch (e) { toast('❌ ' + e.message, 'err'); }
  }

  function openRoleForm(role) {
    roleFormState = role ? { mode: 'edit', id: role.id } : { mode: 'create' };
    $('roleFormTitle').textContent = role ? `🎭 Modifier le rôle : ${role.name}` : '🎭 Nouveau rôle';
    $('rfName').value = role && !role.isEveryone ? role.name : '';
    $('rfName').disabled = !!role?.isEveryone;
    $('rfName').placeholder = role?.isEveryone ? '@everyone (nom fixe)' : 'Ex : Modo, VIP, Membre…';
    const hex = role?.colorHex && role.colorHex !== '#000000' ? role.colorHex : '#5865f2';
    $('rfColor').value = hex;
    $('rfColorHex').value = hex.toUpperCase();
    let bits = 0n;
    try { bits = BigInt(role?.permissions || '0'); } catch { bits = 0n; }
    document.querySelectorAll('#rfPerms input[type=checkbox]').forEach(cb => {
      const p = PERMISSIONS_UI.find(x => x.name === cb.dataset.perm);
      cb.checked = p ? (bits & p.bit) === p.bit : false;
    });
    $('rfHoist').checked = !!role?.hoist;
    $('rfMentionable').checked = !!role?.mentionable;
    $('roleFormCard').classList.remove('hidden');
    $('roleFormCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function loadMemberOptions() {
    if (memberOptionsLoaded || !currentGuildId) return;
    try {
      const list = (await api(`/api/guild/${currentGuildId}/members`)).filter(m => m && m.id);
      $('memberRoleSelect').innerHTML = '<option value="">Choisir un membre…</option>' +
        list.map(m => `<option value="${m.id}">${escapeHtml(m.username)}</option>`).join('');
      memberOptionsLoaded = true;
    } catch (e) { /* l'onglet Membres affichera la même erreur si besoin */ }
  }

  async function loadMemberRoles(memberId) {
    if (!memberId || memberId === 'undefined' || memberId === 'null') {
      currentMemberRolesFor = null;
      $('memberRolesList').innerHTML = '<div class="hint">Choisis un membre ci-dessus pour voir ses rôles.</div>';
      $('saveMemberRolesBtn').disabled = true;
      return;
    }
    $('memberRolesList').innerHTML = '<div class="hint">Chargement des rôles du membre…</div>';
    try {
      const data = await api(`/api/guild/${currentGuildId}/member-roles/${memberId}`);
      currentMemberRolesFor = memberId;
      if (!data.assignable.length) {
        $('memberRolesList').innerHTML = '<div class="hint">Aucun rôle attribuable par le bot pour le moment (il faut que le bot ait « Gérer les rôles » et des rôles sous le sien).</div>';
      } else {
        $('memberRolesList').innerHTML = '<div class="perm-grid">' + data.assignable.map(r =>
          `<label class="perm-item"><input type="checkbox" data-role-id="${r.id}" ${r.held ? 'checked' : ''}><span class="role-dot" style="background:${r.colorHex}"></span>${escapeHtml(r.name)}</label>`
        ).join('') + '</div>';
      }
      $('saveMemberRolesBtn').disabled = false;
    } catch (e) {
      $('memberRolesList').innerHTML = `<div class="hint">❌ ${escapeHtml(e.message)}</div>`;
      $('saveMemberRolesBtn').disabled = true;
    }
  }

  // ---------- Onglets ----------
  $('tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab');
    if (!btn) return;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === btn));
    document.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== btn.dataset.tab));
    if (btn.dataset.tab === 'logs') loadLogs();
    if (btn.dataset.tab === 'members' && !allMembers.length) loadMembers();
    if (btn.dataset.tab === 'server') { loadServerStructure(); loadMemberOptions(); }
    if (btn.dataset.tab === 'history') { loadServerStructure(); }
    if (btn.dataset.tab === 'tickets') { loadServerStructure(); }
    // Vocal : rafraîchit la liste en direct tant que l'onglet est ouvert
    if (voicePoll) { clearInterval(voicePoll); voicePoll = null; }
    if (btn.dataset.tab !== 'voice') stopPreview();
    if (btn.dataset.tab === 'voice') {
      loadVoiceChannels();
      voicePoll = setInterval(loadVoiceChannels, 5000);
    }
  });

  // ---------- Boutons save ----------
  $('saveGeneral').addEventListener('click', (e) => saveConfig({
    prefix: $('cfgPrefix').value,
    autoroleId: $('cfgAutorole').value,
    logs: { enabled: $('cfgLogsEnabled').checked, channelId: $('cfgLogsChannel').value }
  }, e.currentTarget));

  $('saveWelcome').addEventListener('click', (e) => saveConfig({
    welcome: { enabled: $('cfgWelcomeEnabled').checked, channelId: $('cfgWelcomeChannel').value, message: $('cfgWelcomeMessage').value }
  }, e.currentTarget));

  $('saveLeave').addEventListener('click', (e) => saveConfig({
    leave: { enabled: $('cfgLeaveEnabled').checked, channelId: $('cfgLeaveChannel').value, message: $('cfgLeaveMessage').value }
  }, e.currentTarget));

  $('saveMod').addEventListener('click', (e) => saveConfig({
    automod: {
      enabled: $('amEnabled').checked,
      badWords: $('amBadWords').value.split('\n').map(s => s.trim()).filter(Boolean),
      antiSpamEnabled: $('amSpamEnabled').checked,
      antiSpamLimit: parseInt($('amSpamLimit').value) || 5,
      antiSpamWindowSec: parseInt($('amSpamWindow').value) || 5,
      antiCapsEnabled: $('amCapsEnabled').checked,
      capsPercent: parseInt($('amCapsPercent').value) || 70
    }
  }, e.currentTarget));

  $('saveCommands').addEventListener('click', (e) => {
    const disabled = [...document.querySelectorAll('.cmd-toggle:not(:checked)')].map(c => c.value);
    saveConfig({ disabledCommands: disabled }, e.currentTarget).then(() => {
      if (currentConfig) renderCommandsToggles(currentConfig.disabledCommands || []);
    });
  });

  $('sendAnnounce').addEventListener('click', async (e) => {
    const channelId = $('announceChannel').value;
    const message = $('announceMessage').value.trim();
    if (!channelId || !message) return toast('❌ Choisis un salon et écris un message.', 'err');
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Envoi...';
    try {
      await api(`/api/guild/${currentGuildId}/announce`, { method: 'POST', body: JSON.stringify({ channelId, message }) });
      toast('📨 Annonce envoyée !', 'ok');
      $('announceMessage').value = '';
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.textContent = '📨 Envoyer l\'annonce';
  });

  // ---------- Vocal : boutons ----------
  $('sendTts').addEventListener('click', async (e) => {
    const text = $('ttsText').value.trim();
    if (!text) return toast('❌ Écris d\'abord ton texte dans la chatbox.', 'err');
    const channelId = $('ttsChannel').value || currentVoiceStatus.channelId || '';
    if (!channelId) return toast('❌ Choisis un salon vocal en haut (ou connecte le bot avec /join sur Discord).', 'err');
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Envoi…';
    try {
      await api(`/api/guild/${currentGuildId}/voice/tts`, { method: 'POST', body: JSON.stringify({ channelId, text, speed: $('ttsSpeed').value, voiceId: $('ttsVoice').value }) });
      toast('🔊 Le bot dit ton texte dans le vocal !', 'ok');
      $('ttsText').value = '';
      loadVoiceChannels();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.innerHTML = '🔊 Envoyer dans le vocal';
  });

  function saveVoiceDefaults() {
    saveConfig({ voice: { ttsSpeed: $('ttsSpeed').value, ttsVoice: $('ttsVoice').value } }, null);
  }
  $('ttsSpeed').addEventListener('change', saveVoiceDefaults);
  $('ttsVoice').addEventListener('change', saveVoiceDefaults);

  async function panelLeaveVoice() {
    try {
      await api(`/api/guild/${currentGuildId}/voice/leave`, { method: 'POST', body: '{}' });
      toast('⏏️ Bot déconnecté du vocal.', 'ok');
      loadVoiceChannels();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
  }
  $('leaveVoiceBtn').addEventListener('click', panelLeaveVoice);
  $('refreshVoice').addEventListener('click', loadVoiceChannels);

  // Boutons Connecter/Déconnecter sur chaque carte de salon vocal (délégation)
  $('voiceChannelsList').addEventListener('click', async (e) => {
    const leaveBtn = e.target.closest('[data-voice-leave]');
    if (leaveBtn) return panelLeaveVoice();
    const joinBtn = e.target.closest('[data-voice-join]');
    if (!joinBtn || joinBtn.disabled) return;
    const original = joinBtn.innerHTML;
    joinBtn.disabled = true; joinBtn.textContent = '⏳ Connexion…';
    try {
      await api(`/api/guild/${currentGuildId}/voice/join`, { method: 'POST', body: JSON.stringify({ channelId: joinBtn.dataset.voiceJoin }) });
      toast('🎙️ Bot connecté au salon vocal !', 'ok');
      loadVoiceChannels();
    } catch (err) {
      toast('❌ ' + err.message, 'err');
      joinBtn.disabled = false; joinBtn.innerHTML = original;
    }
  });

  // ---------- Soundboard MyInstants : recherche, aperçu, envoi ----------
  $('searchMyInstantsBtn').addEventListener('click', () => searchMyInstants());
  $('myinstantsQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); searchMyInstants(); } });
  document.querySelectorAll('[data-myq]').forEach(btn => btn.addEventListener('click', () => searchMyInstants(btn.dataset.myq)));

  $('myinstantsResults').addEventListener('click', async (e) => {
    const previewBtn = e.target.closest('[data-sound-preview]');
    if (previewBtn) {
      const sound = myinstantsResults[parseInt(previewBtn.dataset.soundPreview)];
      if (!sound) return;
      if (previewAudio && previewAudio.dataset.url === sound.mp3Url) { stopPreview(); previewBtn.textContent = '▶️ Aperçu'; return; }
      stopPreview();
      document.querySelectorAll('[data-sound-preview]').forEach(b => b.textContent = '▶️ Aperçu');
      try {
        previewAudio = new Audio(sound.mp3Url);
        previewAudio.dataset.url = sound.mp3Url;
        previewBtn.textContent = '⏹️ Stop';
        previewAudio.onended = () => { previewAudio = null; previewBtn.textContent = '▶️ Aperçu'; };
        await previewAudio.play();
      } catch (err) { toast('❌ Aperçu impossible dans le navigateur.', 'err'); previewAudio = null; }
      return;
    }
    const sendBtn = e.target.closest('[data-sound-send]');
    if (!sendBtn) return;
    const sound = myinstantsResults[parseInt(sendBtn.dataset.soundSend)];
    if (!sound) return;
    const channelId = $('ttsChannel').value || currentVoiceStatus.channelId || '';
    if (!channelId) return toast('❌ Choisis d\'abord un salon vocal (en haut de cet onglet).', 'err');
    const original = sendBtn.innerHTML;
    sendBtn.disabled = true; sendBtn.textContent = '⏳ Envoi…';
    try {
      await api(`/api/guild/${currentGuildId}/voice/sound`, { method: 'POST', body: JSON.stringify({ channelId, mp3Url: sound.mp3Url, title: sound.title }) });
      toast(`🎵 « ${sound.title} » envoyé dans le vocal !`, 'ok');
      loadVoiceChannels();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    sendBtn.disabled = false; sendBtn.innerHTML = original;
  });

  // ---------- Serveur : boutons et formulaires ----------
  $('newCategoryBtn').addEventListener('click', () => openChannelForm({ mode: 'create', type: 'category' }));
  $('newChannelBtn').addEventListener('click', () => openChannelForm({ mode: 'create', type: 'text' }));
  $('refreshStructureBtn').addEventListener('click', loadServerStructure);

  // ---------- Presence : création / mise à jour / activation / suppression ----------
  $('presenceSetupBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Création…';
    try {
      const res = await api(`/api/guild/${currentGuildId}/presence/setup`, { method: 'POST', body: '{}' });
      toast(`📊 Catégorie Presence prête ! ${Object.values(res.names || {}).join(' • ')}`, 'ok');
      await loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.textContent = '📊 Créer / Mettre à jour';
    renderPresenceStatus();
  });

  $('presenceRefreshBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Actualisation…';
    try {
      const res = await api(`/api/guild/${currentGuildId}/presence/refresh`, { method: 'POST', body: '{}' });
      if (res.missing && res.missing.length) toast(`⚠️ Salon(s) manquant(s) : ${res.missing.join(', ')} — clique sur « Créer / Mettre à jour » pour les recréer.`, 'err');
      else if (res.throttled) toast(`⏱️ Chiffres récupérés, mais Discord limite les renommages (2/10 min par salon) : les noms se mettront à jour à la prochaine ronde.`, 'ok');
      else toast(`🔄 Chiffres actualisés (${res.renamed || 0} nom(s) changé(s)) : ${Object.values(res.names || {}).join(' • ')}`, 'ok');
      await loadServerStructure();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.textContent = '🔄 Actualiser les chiffres';
    renderPresenceStatus();
  });

  $('presenceToggleBtn').addEventListener('click', async (e) => {
    const currentlyEnabled = !!serverData?.presence?.enabled;
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳…';
    try {
      await api(`/api/guild/${currentGuildId}/presence/toggle`, { method: 'PUT', body: JSON.stringify({ enabled: !currentlyEnabled }) });
      toast(currentlyEnabled ? '⏸️ Mise à jour automatique désactivée.' : '▶️ Mise à jour automatique réactivée (toutes les 10 minutes).', 'ok');
      await loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    renderPresenceStatus();
  });

  $('presenceDeleteBtn').addEventListener('click', async (e) => {
    if (!confirm('Supprimer la catégorie 📊 PRESENCE et ses salons d\'affichage ?\n\nCette action est définitive. Tu pourras la recréer à tout moment avec le bouton « Créer / Mettre à jour ».')) return;
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Suppression…';
    try {
      const res = await api(`/api/guild/${currentGuildId}/presence`, { method: 'DELETE' });
      toast(`🗑️ Catégorie Presence supprimée (${res.deleted} salon(s)).`, 'ok');
      await loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.textContent = '🗑️ Supprimer la catégorie';
    renderPresenceStatus();
  });
  $('cancelChannelForm').addEventListener('click', () => { $('channelFormCard').classList.add('hidden'); channelFormState = null; });
  $('cfType').addEventListener('change', syncChannelFormVisibility);

  $('saveChannelForm').addEventListener('click', async (e) => {
    if (!channelFormState) return;
    const name = $('cfName').value.trim();
    if (!name) return toast('❌ Donne un nom au salon/catégorie.', 'err');
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Enregistrement…';
    try {
      if (channelFormState.mode === 'create') {
        const res = await api(`/api/guild/${currentGuildId}/channels/create`, {
          method: 'POST',
          body: JSON.stringify({
            name, type: $('cfType').value,
            parentId: $('cfParent').value || null,
            topic: $('cfTopic').value.trim(),
            private: $('cfPrivate').checked,
            nsfw: $('cfNsfw').checked
          })
        });
        toast(`✅ « ${res.channel.name} » créé !`, 'ok');
      } else {
        await api(`/api/guild/${currentGuildId}/channels/${channelFormState.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name,
            parentId: $('cfParent').value || null,
            topic: $('cfTopic').value.trim(),
            private: $('cfPrivate').checked,
            nsfw: $('cfNsfw').checked
          })
        });
        toast(`✅ « ${name} » mis à jour !`, 'ok');
      }
      $('channelFormCard').classList.add('hidden');
      channelFormState = null;
      loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.innerHTML = '💾 Enregistrer';
  });

  async function moveChannel(id, direction, btn) {
    if (btn) btn.disabled = true;
    try {
      const res = await api(`/api/guild/${currentGuildId}/channels/${id}/move`, { method: 'PUT', body: JSON.stringify({ direction }) });
      toast(`↕️ « ${res.channel.name} » déplacé ${direction === 'up' ? '⬆️ vers le haut' : '⬇️ vers le bas'} !`, 'ok');
      await loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); if (btn) btn.disabled = false; }
  }

  async function moveRole(id, direction, btn) {
    if (btn) btn.disabled = true;
    try {
      const res = await api(`/api/guild/${currentGuildId}/roles/${id}/move`, { method: 'PUT', body: JSON.stringify({ direction }) });
      toast(`↕️ Rôle « ${res.role.name} » déplacé ${direction === 'up' ? '⬆️ vers le haut' : '⬇️ vers le bas'} dans la hiérarchie !`, 'ok');
      await loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); if (btn) btn.disabled = false; }
  }

  $('structureList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const { act, id, name } = btn.dataset;
    if (act === 'edit-chan') { const c = findChannel(id); if (c) { const typeKey = ({ 0: 'text', 2: 'voice', 13: 'stage', 5: 'announcement', 15: 'forum', 11: 'forum' })[c.type] || 'text'; openChannelForm({ mode: 'edit', id: c.id, name: c.name, type: typeKey, parentId: c.parentId, topic: c.topic, nsfw: c.nsfw, private: c.private, isCategory: false }); } }
    else if (act === 'edit-cat') { const c = findChannel(id); if (c) openChannelForm({ mode: 'edit', id: c.id, name: c.name, type: 'category', private: c.private, isCategory: true }); }
    else if (act === 'add-in-cat') openChannelForm({ mode: 'create', type: 'text', parentId: id });
    else if (act === 'del-chan') deleteChannelOrCategory(id, name, false);
    else if (act === 'del-cat') deleteChannelOrCategory(id, name, true);
    else if (act === 'move-chan-up') moveChannel(id, 'up', btn);
    else if (act === 'move-chan-down') moveChannel(id, 'down', btn);
  });

  $('newRoleBtn').addEventListener('click', () => openRoleForm(null));
  $('cancelRoleForm').addEventListener('click', () => { $('roleFormCard').classList.add('hidden'); roleFormState = null; });
  $('rfColor').addEventListener('input', (e) => { $('rfColorHex').value = e.target.value.toUpperCase(); });
  $('rfColorHex').addEventListener('change', (e) => {
    const v = e.target.value.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(v)) $('rfColor').value = v;
  });

  $('saveRoleForm').addEventListener('click', async (e) => {
    if (!roleFormState) return;
    const isEveryone = roleFormState.mode === 'edit' && findRole(roleFormState.id)?.isEveryone;
    const name = $('rfName').value.trim();
    if (!isEveryone && !name) return toast('❌ Donne un nom au rôle.', 'err');
    const permissions = [...document.querySelectorAll('#rfPerms input[type=checkbox]:checked')].map(cb => cb.dataset.perm);
    const payload = { name, color: $('rfColor').value, permissions, hoist: $('rfHoist').checked, mentionable: $('rfMentionable').checked };
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Enregistrement…';
    try {
      if (roleFormState.mode === 'create') {
        const res = await api(`/api/guild/${currentGuildId}/roles/create`, { method: 'POST', body: JSON.stringify(payload) });
        toast(`✅ Rôle « ${res.role.name} » créé !`, 'ok');
      } else {
        await api(`/api/guild/${currentGuildId}/roles/${roleFormState.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast(`✅ Rôle mis à jour !`, 'ok');
      }
      $('roleFormCard').classList.add('hidden');
      roleFormState = null;
      loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.innerHTML = '💾 Enregistrer';
  });

  $('rolesList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const { act, id, name } = btn.dataset;
    if (act === 'edit-role') { const r = findRole(id); if (r) openRoleForm(r); }
    else if (act === 'move-role-up') moveRole(id, 'up', btn);
    else if (act === 'move-role-down') moveRole(id, 'down', btn);
    else if (act === 'del-role') {
      if (!confirm(`Supprimer le rôle « ${name} » ?\n\nTous les membres le perdront. Cette action est définitive.`)) return;
      api(`/api/guild/${currentGuildId}/roles/${id}`, { method: 'DELETE' })
        .then(() => { toast(`🎭 Rôle « ${name} » supprimé.`, 'ok'); loadServerStructure(); loadLogs(); })
        .catch(err => toast('❌ ' + err.message, 'err'));
    }
  });

  $('memberRoleSelect').addEventListener('change', (e) => loadMemberRoles(e.target.value));
  $('saveMemberRolesBtn').addEventListener('click', async (e) => {
    if (!currentMemberRolesFor) return;
    const roleIds = [...document.querySelectorAll('#memberRolesList input[type=checkbox]:checked')].map(cb => cb.dataset.roleId);
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Enregistrement…';
    try {
      const res = await api(`/api/guild/${currentGuildId}/member-roles/${currentMemberRolesFor}`, { method: 'PUT', body: JSON.stringify({ roleIds }) });
      toast(`✅ Rôles mis à jour (+${res.added} / -${res.removed})`, 'ok');
      loadMemberRoles(currentMemberRolesFor);
      loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.textContent = '💾 Enregistrer les rôles du membre';
  });

  // ---------- Appel Presence : boutons ----------
  function attendanceCommonPayload() {
    return {
      autoEnabled: $('attAutoEnabled').checked,
      autoTime: $('attAutoTime').value || undefined,
      autoHammertime: $('attHammertime').value.trim() || undefined,
      ...getAttendancePingSelection()
    };
  }

  $('attHammertime').addEventListener('input', updateHammertimePreview);
  $('attAutoTime').addEventListener('change', updateHammertimePreview);

  $('attendancePublishBtn').addEventListener('click', async (e) => {
    const channelId = $('attChannel').value;
    if (!channelId) return toast('❌ Choisis d\'abord un salon texte de destination.', 'err');
    if (serverData?.attendance?.hasMessage && !confirm('Un appel existe déjà : le remplacer ?\n\nL’ancien message sera supprimé et les réponses repartiront de zéro.')) return;
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Publication…';
    try {
      const res = await api(`/api/guild/${currentGuildId}/attendance/publish`, {
        method: 'POST',
        body: JSON.stringify({
          title: $('attTitle').value.trim(),
          description: $('attDescription').value.trim(),
          channelId,
          ...attendanceCommonPayload()
        })
      });
      if (res.warnings && res.warnings.length) toast(`⚠️ Appel publié, mais ignoré : ${res.warnings.join(', ')}`, 'err');
      else toast('📨 Appel publié ! Les membres peuvent cliquer les boutons ✅ ❌ ⏳', 'ok');
      await loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.textContent = '📨 Publier l’appel';
    renderAttendanceStatus();
  });

  $('attendanceRefreshBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Actualisation…';
    try {
      const res = await api(`/api/guild/${currentGuildId}/attendance/refresh`, { method: 'POST', body: '{}' });
      toast(`🔄 Embed actualisé : ✅ ${res.counts.present} • ❌ ${res.counts.absent} • ⏳ ${res.counts.late}`, 'ok');
      await loadServerStructure();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.textContent = '🔄 Actualiser l’embed';
    renderAttendanceStatus();
  });

  $('attendanceSettingsBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Sauvegarde…';
    try {
      const res = await api(`/api/guild/${currentGuildId}/attendance/settings`, { method: 'PUT', body: JSON.stringify(attendanceCommonPayload()) });
      if (res.pingWarnings && res.pingWarnings.length) toast(`⚠️ Sauvé, mais rôles ignorés : ${res.pingWarnings.join(', ')}`, 'err');
      else toast('💾 Heure quotidienne et pings enregistrés !', 'ok');
      await loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.textContent = '💾 Sauver heure + pings';
    renderAttendanceStatus();
  });

  $('attendanceResetBtn').addEventListener('click', async (e) => {
    if (serverData?.attendance?.counts?.total > 0 && !confirm('Réinitialiser toutes les réponses de l’appel en cours ?\n\nL’embed repartira de zéro.')) return;
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Réinitialisation…';
    try {
      await api(`/api/guild/${currentGuildId}/attendance/reset`, { method: 'POST', body: '{}' });
      toast('🧹 Réponses réinitialisées !', 'ok');
      await loadServerStructure();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.textContent = '🧹 Réinitialiser les réponses';
    renderAttendanceStatus();
  });

  $('attendanceCloseBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Terminaison…';
    try {
      const res = await api(`/api/guild/${currentGuildId}/attendance/close`, { method: 'POST', body: '{}' });
      toast(`🔒 Appel terminé : ✅ ${res.counts.present} • ❌ ${res.counts.absent} • ⏳ ${res.counts.late}`, 'ok');
      await loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.textContent = '🔒 Terminer l’appel';
    renderAttendanceStatus();
  });

  $('attendanceDeleteBtn').addEventListener('click', async (e) => {
    if (!confirm('Supprimer le message d’appel dans Discord ?\n\nLes réponses seront effacées. Tu pourras republier un appel à tout moment.')) return;
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Suppression…';
    try {
      await api(`/api/guild/${currentGuildId}/attendance`, { method: 'DELETE' });
      toast('🗑️ Message d’appel supprimé.', 'ok');
      await loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.textContent = '🗑️ Supprimer le message';
    renderAttendanceStatus();
  });

  // ---------- Tickets recrutement ----------
  function ticketsPayload() {
    return {
      title: $('tkTitle').value.trim(),
      description: $('tkDescription').value.trim(),
      color: $('tkColor').value,
      buttonLabel: $('tkButtonLabel').value.trim(),
      channelId: $('tkChannel').value || undefined
    };
  }

  $('ticketsPublishBtn').addEventListener('click', async (e) => {
    const payload = ticketsPayload();
    if (!payload.channelId) return toast('❌ Choisis d\'abord un salon texte pour le message.', 'err');
    if (serverData?.tickets?.hasMessage && !confirm('Publier un nouveau message ?\n\nL\'ancien message (avec son bouton) sera supprimé de Discord.')) return;
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Publication…';
    try {
      await api(`/api/guild/${currentGuildId}/tickets/publish`, { method: 'POST', body: JSON.stringify(payload) });
      toast('📨 Message tickets publié ! Le bouton 📩 Nous rejoindre est en place.', 'ok');
      await loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.textContent = '📨 Publier le message';
    renderTicketsStatus();
  });

  $('ticketsSaveBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Enregistrement…';
    try {
      const res = await api(`/api/guild/${currentGuildId}/tickets/settings`, { method: 'PUT', body: JSON.stringify(ticketsPayload()) });
      toast(res.updatedMessage ? '💾 Message mis à jour sur place dans Discord !' : '💾 Réglages enregistrés (publie le message pour l\'afficher).', 'ok');
      await loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.textContent = '💾 Enregistrer + mettre à jour';
    renderTicketsStatus();
  });

  $('ticketsDeleteBtn').addEventListener('click', async (e) => {
    if (!confirm('Supprimer le message tickets dans Discord ?\n\nLe bouton « Nous rejoindre » disparaîtra. Les tickets déjà ouverts ne sont pas affectés.')) return;
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = '⏳ Suppression…';
    try {
      await api(`/api/guild/${currentGuildId}/tickets/message`, { method: 'DELETE' });
      toast('🗑️ Message tickets supprimé.', 'ok');
      await loadServerStructure();
      loadLogs();
    } catch (err) { toast('❌ ' + err.message, 'err'); }
    btn.disabled = false; btn.textContent = '🗑️ Supprimer le message';
    renderTicketsStatus();
  });

  async function closeTicketFromPanel(channelId, num, btn) {
    if (!confirm(`Fermer le ticket #${num} ?\n\nLa transcription des messages sera gardée dans l’historique ci-dessous, puis le salon sera supprimé de Discord.`)) return;
    const oldLabel = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Fermeture…'; }
    try {
      await api(`/api/guild/${currentGuildId}/tickets/close`, { method: 'POST', body: JSON.stringify({ channelId }) });
      toast(`🔒 Ticket #${num} fermé — transcription archivée dans l’historique !`, 'ok');
      if (selectedTicketChatId === channelId) closeTicketChatPanel();
      await loadServerStructure();
      loadLogs();
    } catch (err) {
      toast('❌ ' + err.message, 'err');
      if (btn) { btn.disabled = false; btn.textContent = oldLabel || '🔒 Fermer'; }
    }
    renderTicketsStatus();
  }

  $('openTicketsList').addEventListener('click', (e) => {
    const chatBtn = e.target.closest('[data-open-chat]');
    if (chatBtn) { openTicketChat(chatBtn.dataset.openChat, chatBtn.dataset.num); return; }
    const btn = e.target.closest('[data-close-ticket]');
    if (!btn || btn.disabled) return;
    closeTicketFromPanel(btn.dataset.closeTicket, btn.dataset.num, btn);
  });

  // Conversation en direct d'un ticket : actualiser / envoyer / masquer / fermer
  $('ticketChatRefreshBtn').addEventListener('click', () => loadTicketChat(true));
  $('ticketChatSendBtn').addEventListener('click', sendTicketChatMessage);
  $('ticketChatHideBtn').addEventListener('click', closeTicketChatPanel);
  $('ticketChatCloseBtn').addEventListener('click', (e) => {
    if (selectedTicketChatId) closeTicketFromPanel(selectedTicketChatId, selectedTicketChatNumber, e.currentTarget);
  });
  $('ticketChatInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendTicketChatMessage(); }
  });

  $('refreshTicketsBtn').addEventListener('click', loadServerStructure);
  $('refreshHistoryBtn').addEventListener('click', loadServerStructure);
  $('refreshLogs').addEventListener('click', loadLogs);
  $('memberSearch').addEventListener('input', (e) => renderMembers(e.target.value));
  $('logoutBtn').addEventListener('click', async () => {
    await fetch('/auth/logout', { method: 'POST' }).catch(() => null);
    window.location.href = '/';
  });

  // ---------- Messages Bot : handlers frontend ----------
  
  // Rafraîchir la liste des messages au chargement et après chaque changement d'onglet
  (async function loadMessages() {
    try {
      const msgs = await api('/api/messages');
      renderMessagesList(msgs);
    } catch (err) {
      toast('❌ Impossible de charger les messages : ' + err.message, 'err');
    }
  })();

  $('refreshMessagesBtn').addEventListener('click', loadMessages);

  // Ouvrir le formulaire de création/édition
  function openMessageForm(msg = null) {
    const formCard = $('messageFormCard');
    formCard.classList.remove('hidden');
    
    // Pré-remplir les champs si on édite un message existant
    if (msg) {
      $('newMsgBtn').textContent = '✏️ Modifier le message';
      $('contentTextarea').value = msg.content || '';
      $('isEmbedCheck').checked = !!msg.embed;
      
      // Si l'embed existe, pré-remplir les champs spécifiques
      if (msg.embed) {
        $('embedTitle').value = msg.embed.title || '';
        $('embedDesc').value = msg.embed.description || '';
        $('embedColor').value = msg.embed.color || '';
        $('embedFooterText').value = msg.embed.footer?.text || '';
        $('embedFooterIcon').value = msg.embed.footer?.icon_url || '';
        $('embedThumbnailUrl').value = msg.embed.thumbnail?.url || '';
      }
    } else {
      // Reset pour création
      $('newMsgBtn').textContent = '➕ Nouveau message';
      $('contentTextarea').value = '';
      $('isEmbedCheck').checked = false;
      $('embedTitle').value = '';
      $('embedDesc').value = '';
      $('embedColor').value = '#3498db';
      $('embedFooterText').value = '';
      $('embedFooterIcon').value = '';
      $('embedThumbnailUrl').value = '';
    }
  }

  // Fermer le formulaire
  function closeMessageForm() {
    const formCard = $('messageFormCard');
    formCard.classList.add('hidden');
    $('newMsgBtn').textContent = '➕ Nouveau message';
  }

  $('newMessageBtn').addEventListener('click', () => openMessageForm(null));

  $('cancelMessageBtn').addEventListener('click', closeMessageForm);

  // Enregistrer le message
  async function saveMessage() {
    const content = $('contentTextarea').value.trim();
    if (!content) return toast('❌ Entrez du contenu pour le message.', 'err');

    const isEmbed = $('isEmbedCheck').checked;
    let payload = { content };

    if (isEmbed) {
      payload.embed = {
        title: $('embedTitle').value.trim(),
        description: $('embedDesc').value.trim(),
        color: $('embedColor').value,
        footer: {
          text: $('embedFooterText').value.trim(),
          icon_url: $('embedFooterIcon').value.trim()
        },
        thumbnail: {
          url: $('embedThumbnailUrl').value.trim()
        }
      };
    }

    const btn = $('saveMessageBtn');
    btn.disabled = true;
    btn.textContent = '⏳ Enregistrement…';

    try {
      // Déterminer si c'est une création ou une modification
      const isNew = !currentMessageIdForEdit;
      
      if (isNew) {
        const res = await api('/api/messages', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        toast(`✅ Message « ${escapeHtml(content.substring(0, 30))}${content.length > 30 ? '...' : ''} » créé !`, 'ok');
      } else {
        const res = await api(`/api/messages/${currentMessageIdForEdit}`, {
          method: 'PATCH',
          body: JSON.stringify(payload)
        });
        toast(`✅ Message « ${escapeHtml(content.substring(0, 30))}${content.length > 30 ? '...' : ''} » mis à jour !`, 'ok');
      }

      closeMessageForm();
      currentMessageIdForEdit = null;
      await loadMessages();

    } catch (err) {
      toast('❌ ' + err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = '💾 Enregistrer';
    }
  }

  $('saveMessageBtn').addEventListener('click', saveMessage);

  // Rendre la liste des messages
  function renderMessagesList(messages) {
    const listEl = $('messagesList');
    
    if (!messages || !Array.isArray(messages) || !messages.length) {
      listEl.innerHTML = '<div class="hint">Aucun message enregistré.<br>👆 Cliquez sur « ➕ Nouveau message » pour en créer un.</div>';
      return;
    }

    listEl.innerHTML = messages.map(msg => `
      <div class="message-item" style="border:1px solid rgba(255,255,255,.2);background:rgba(0,0,0,.3);border-radius:12px;padding:12px;margin-bottom:10px">
        <!-- Contenu du message -->
        <div style="min-height:40px;flex:1;overflow:auto" class="message-preview">${escapeHtml(msg.content).replace(/\n/g, '<br>')}</div>

        <!-- Boutons d'action sur le message -->
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn secondary small" data-edit="${msg.id}">✏️ Modifier</button>
          <button class="btn secondary small" data-delete="${msg.id}">🗑️ Supprimer</button>
        </div>
      </div>
    `).join('');

    // Ajouter les écouteurs d'événements pour éditer/supprimer chaque message
    listEl.querySelectorAll('[data-edit]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const msgId = e.currentTarget.dataset.edit;
        const msg = messages.find(m => m.id === msgId);
        if (msg) openMessageForm(msg);
      });
    });

    listEl.querySelectorAll('[data-delete]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const msgId = e.currentTarget.dataset.delete;
        const msgName = messages.find(m => m.id === msgId)?.content?.substring(0, 25) || 'ce message';
        
        if (!confirm(`Supprimer le message « ${escapeHtml(msgName)} » ?\n\nCette action est définitive.`)) return;

        e.currentTarget.disabled = true;
        e.currentTarget.textContent = '⏳ Suppression…';

        try {
          await api(`/api/messages/${msgId}`, { method: 'DELETE' });
          toast(`🗑️ Message « ${escapeHtml(msgName)} » supprimé.`, 'ok');
          await loadMessages();
        } catch (err) {
          toast('❌ ' + err.message, 'err');
          e.currentTarget.disabled = false;
          e.currentTarget.textContent = '🗑️ Supprimer';
        }
      });
    });
  }

  // Initialisation : charger la liste des messages au démarrage
  (async function initMessages() {
    try {
      const msgs = await api('/api/messages');
      renderMessagesList(msgs);
    } catch (err) {
      console.error('Erreur chargement messages:', err);
    }
  })();

  // Affiche les sons populaires dès l'arrivée sur le panel
  renderMyInstants();
  // Construit les cases de permissions du formulaire de rôle
  buildPermCheckboxes();

  // ---------- Init ----------
  (async function init() {
    try {
      const me = await api('/api/me');
      $('meName').textContent = me.username;
      $('meRole').textContent = me.isOwner ? '👑 Propriétaire du bot' : 'Membre connecté';
      if (me.avatarUrl) $('meAvatar').src = me.avatarUrl;
      else $('meAvatar').src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="%235865F2"/></svg>';

      const cfg = await (await fetch('/api/config')).json();
      if (cfg.clientId) $('inviteBtn2').href = `https://discord.com/api/oauth2/authorize?client_id=${cfg.clientId}&permissions=8&scope=bot%20applications.commands`;
      $('botStatus').textContent = cfg.botReady ? 'Bot en ligne' : 'Bot hors ligne (en attente du token)';

      const guilds = await api('/api/my-guilds');
      $('loading').style.display = 'none';
      $('app').classList.remove('hidden');

      if (!guilds.length) {
        $('noGuild').classList.remove('hidden');
        $('guildList').innerHTML = '<div class="hint">Aucun serveur éligible.<br>Invite le bot sur un serveur où tu es <b>admin</b>.</div>';
        return;
      }
      $('guildList').innerHTML = guilds.map(g => `
        <div class="guild-item" data-id="${g.id}">
          ${g.iconUrl ? `<img src="${g.iconUrl}" alt="">` : `<img alt="" src="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><rect width='40' height='40' fill='%235865F2'/></svg>">`}
          <div style="min-width:0"><div class="gname">${escapeHtml(g.name)}</div><div class="gcount">${g.memberCount} membres${g.owner ? ' • 👑 Toi' : ''}</div></div>
        </div>`).join('');
      document.querySelectorAll('.guild-item').forEach(el => el.addEventListener('click', () => loadGuild(el.dataset.id).catch(err => toast('❌ ' + err.message, 'err'))));
      loadGuild(guilds[0].id).catch(err => toast('❌ ' + err.message, 'err'));
    } catch (e) {
      // api() redirige déjà vers Discord si 401 ; ici c'est une vraie erreur
      $('loading').textContent = 'Erreur : ' + e.message + '. Recharge la page.';
    }
  })();
})();
