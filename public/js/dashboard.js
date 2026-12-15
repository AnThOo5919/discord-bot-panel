(function () {
  const $ = (id) => document.getElementById(id);
  let currentGuildId = null;
  let currentConfig = null;
  let allChannels = [];
  let allMembers = [];
  let allCommands = [];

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

    renderCommandsToggles(cfg.disabledCommands || []);
    // Les membres ne sont chargés que quand on ouvre l'onglet "Membres"
    // (évite de bombarder Discord dès le chargement de la page)
    allMembers = [];
    $('membersList').innerHTML = '<div class="hint">Clique sur cet onglet pour charger les membres.</div>';
    loadLogs();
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

  // ---------- Onglets ----------
  $('tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab');
    if (!btn) return;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === btn));
    document.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== btn.dataset.tab));
    if (btn.dataset.tab === 'logs') loadLogs();
    if (btn.dataset.tab === 'members' && !allMembers.length) loadMembers();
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

  $('refreshLogs').addEventListener('click', loadLogs);
  $('memberSearch').addEventListener('input', (e) => renderMembers(e.target.value));
  $('logoutBtn').addEventListener('click', async () => {
    await fetch('/auth/logout', { method: 'POST' }).catch(() => null);
    window.location.href = '/';
  });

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
