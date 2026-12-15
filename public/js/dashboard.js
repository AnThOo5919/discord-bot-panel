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
    loadLogs();
    const voiceSection = document.querySelector('[data-panel="voice"]');
    if (voiceSection && !voiceSection.classList.contains('hidden')) loadVoiceChannels();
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
      allMembers = await api(`/api/guild/${currentGuildId}/members`);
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

  // ---------- Onglets ----------
  $('tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab');
    if (!btn) return;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === btn));
    document.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== btn.dataset.tab));
    if (btn.dataset.tab === 'logs') loadLogs();
    if (btn.dataset.tab === 'members' && !allMembers.length) loadMembers();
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

  $('refreshLogs').addEventListener('click', loadLogs);
  $('memberSearch').addEventListener('input', (e) => renderMembers(e.target.value));
  $('logoutBtn').addEventListener('click', async () => {
    await fetch('/auth/logout', { method: 'POST' }).catch(() => null);
    window.location.href = '/';
  });

  // Affiche les sons populaires dès l'arrivée sur le panel
  renderMyInstants();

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
