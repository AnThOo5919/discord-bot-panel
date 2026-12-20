const express = require('express');
const session = require('express-session');
const path = require('path');
const { PermissionFlagsBits, Routes, ChannelType } = require('discord.js');
const cheerio = require('cheerio');
const db = require('./db');
const voice = require('./voice');
const presence = require('./presence');
const attendance = require('./attendance');
const tickets = require('./tickets');
const { ALL_COMMAND_NAMES } = require('./commands');

function createDashboard(client) {
  const app = express();
  const PUBLIC_DIR = path.join(__dirname, '..', 'public');

  app.set('trust proxy', 1); // nécessaire derrière Render/Railway (proxy)
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));

  const isProd = process.env.NODE_ENV === 'production' || !!process.env.RENDER || !!process.env.RAILWAY_ENVIRONMENT;
  app.use(session({
    secret: process.env.SESSION_SECRET || 'dev-secret-change-moi',
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: isProd, maxAge: 1000 * 60 * 60 * 24 * 7 } // 7 jours
  }));

  app.use(express.static(PUBLIC_DIR));

  const publicUrl = (req) => {
    // Priorité absolue à PUBLIC_URL pour les déploiements prod
    if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
    
    // Tentative d'extraction depuis les en-têtes du proxy (Render/Railway)
    const forwardedProto = req?.headers['x-forwarded-proto'] || '';
    if (forwardedProto && req?.get?.('host')) {
      return `${forwardedProto}://${req.get('host')}`.replace(/\/$/, '');
    }
    
    // Dernier recours pour les déploiements prod sans PUBLIC_URL configuré
    const RENDER_HOSTNAME = process.env.RENDER_INTERNAL_HOSTNAME || process.env.WEB_CONCURRENCY;
    if (RENDER_HOSTNAME) return `https://${RENDER_HOSTNAME}`.replace(/\/$/, '');
    
    // Fallback local uniquement si en mode développement
    if (!process.env.NODE_ENV || process.env.NODE_ENV === 'development') {
      return `http://localhost:${process.env.PORT || 3000}`;
    }
    
    // Fallback par défaut pour production (devrait être rare)
    return `https://${req?.get?.('host') || 'app.discord-bot-panel.onrender.com'}`.replace(/\/$/, '');
  };
  
  const redirectUri = (req) => {
    const url = publicUrl(req);
    // Discord exige strictement https pour l'OAuth2 en production
    return url === `http://localhost` || url.startsWith('http://127.') 
      ? `${url}/auth/callback`  // localhost: cas exceptionnel (dev uniquement)
      : `https://${url.replace('http', 'https').replace(/:\d+$/, ':443')}.onrender.com/auth/callback`;
  };
  const isOwner = (user) => user && process.env.OWNER_ID && user.id === process.env.OWNER_ID;

  function userGuilds(user) {
    // user.guilds = liste Discord OAuth2 [{id,name,icon,owner,permissions}]
    return user?.guilds || [];
  }

  function canAccessGuild(user, guildId) {
    if (!user) return false;
    if (isOwner(user)) return true;
    const g = userGuilds(user).find(x => x.id === guildId);
    if (!g) return false;
    if (g.owner) return true;
    try {
      const perms = BigInt(g.permissions || '0');
      return (perms & BigInt(PermissionFlagsBits.Administrator)) === BigInt(PermissionFlagsBits.Administrator);
    } catch { return false; }
  }

  function requireAuth(req, res, next) {
    if (!req.session.user) return res.status(401).json({ error: 'Non connecté. Connecte-toi avec Discord.' });
    next();
  }
  function requireGuildAccess(req, res, next) {
    const guildId = req.params.guildId || req.params.id;
    if (!canAccessGuild(req.session.user, guildId)) {
      return res.status(403).json({ error: 'Tu n\'es pas admin de ce serveur (ou le bot n\'y est pas).' });
    }
    next();
  }

  // ---------- Pages ----------
  app.get('/', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
  app.get('/dashboard', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'dashboard.html')));

  // ---------- OAuth2 Discord ----------
  app.get('/auth/discord', (req, res) => {
    const params = new URLSearchParams({
      client_id: process.env.CLIENT_ID || '',
      redirect_uri: redirectUri(req),
      response_type: 'code',
      scope: 'identify guilds'
    });
    res.redirect(`https://discord.com/api/oauth2/authorize?${params}`);
  });

  app.get('/auth/callback', async (req, res) => {
    const code = req.query.code;
    if (!code) return res.redirect('/?error=no_code');
    try {
      const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: process.env.CLIENT_ID || '',
          client_secret: process.env.CLIENT_SECRET || '',
          grant_type: 'authorization_code',
          code: String(code),
          redirect_uri: redirectUri(req)
        })
      });
      const tokenData = await tokenRes.json();
      if (!tokenData.access_token) throw new Error(tokenData.error_description || 'Token Discord refusé');

      const headers = { Authorization: `Bearer ${tokenData.access_token}` };
      const [meRes, guildsRes] = await Promise.all([
        fetch('https://discord.com/api/users/@me', { headers }),
        fetch('https://discord.com/api/users/@me/guilds', { headers })
      ]);
      const me = await meRes.json();
      const guilds = await guildsRes.json();
      if (!me.id) throw new Error('Impossible de récupérer ton profil Discord');

      req.session.user = {
        id: me.id,
        username: me.username,
        discriminator: me.discriminator,
        avatar: me.avatar,
        guilds: Array.isArray(guilds) ? guilds : []
      };
      res.redirect('/dashboard');
    } catch (e) {
      console.error('[Panel] OAuth erreur:', e.message);
      res.redirect('/?error=oauth');
    }
  });

  app.post('/auth/logout', (req, res) => {
    req.session.destroy(() => res.json({ ok: true }));
  });
  app.get('/auth/logout', (req, res) => req.session.destroy(() => res.redirect('/')));

  // ---------- API publique ----------
  app.get('/health', (req, res) => res.json({ ok: true, botReady: client.isReady(), uptime: Date.now() - (client.startedAt || Date.now()) }));
  app.get('/api/config', (req, res) => res.json({ clientId: process.env.CLIENT_ID || '', botReady: client.isReady() }));
  app.get('/api/stats', (req, res) => {
    let totalCommands = 0;
    Object.values(dbExportsGuilds()).forEach(g => { totalCommands += g.stats?.commandsUsed || 0; });
    res.json({
      guilds: client.guilds?.cache.size || 0,
      users: client.guilds?.cache.reduce((a, g) => a + (g.memberCount || 0), 0) || 0,
      commandsUsed: totalCommands,
      uptime: Date.now() - (client.startedAt || Date.now()),
      botReady: client.isReady(),
      botTag: client.user?.tag || null
    });
  });
  function dbExportsGuilds() { return db.getAllGuilds ? db.getAllGuilds() : {}; }

  // ---------- API authentifiée ----------
  app.get('/api/me', requireAuth, (req, res) => {
    const u = req.session.user;
    res.json({
      id: u.id, username: u.username,
      avatarUrl: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128` : null,
      isOwner: !!isOwner(u)
    });
  });

  app.get('/api/my-guilds', requireAuth, (req, res) => {
    const user = req.session.user;
    const botGuildIds = new Set(client.guilds.cache.keys());
    let list = userGuilds(user).filter(g => botGuildIds.has(g.id) && canAccessGuild(user, g.id));
    if (isOwner(user)) {
      // Le proprio voit tous les serveurs du bot, même ceux où il n'est pas admin
      const seen = new Set(list.map(g => g.id));
      client.guilds.cache.forEach(g => {
        if (!seen.has(g.id)) list.push({ id: g.id, name: g.name, icon: g.icon, owner: g.ownerId === user.id, permissions: '8' });
      });
    }
    const enriched = list.map(g => {
      const bg = client.guilds.cache.get(g.id);
      return {
        id: g.id, name: g.name,
        iconUrl: bg?.iconURL() || (g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=128` : null),
        memberCount: bg?.memberCount || 0,
        owner: bg ? bg.ownerId === user.id : !!g.owner
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
    res.json(enriched);
  });

  app.get('/api/guild/:guildId/config', requireAuth, requireGuildAccess, (req, res) => {
    const cfg = db.getGuildConfig(req.params.guildId);
    const guild = client.guilds.cache.get(req.params.guildId);
    res.json({
      config: cfg,
      allCommands: ALL_COMMAND_NAMES,
      guild: guild ? { name: guild.name, memberCount: guild.memberCount, iconUrl: guild.iconURL() } : null
    });
  });

  app.put('/api/guild/:guildId/config', requireAuth, requireGuildAccess, (req, res) => {
    try {
      const b = req.body || {};
      const patch = {
        prefix: typeof b.prefix === 'string' && b.prefix.trim() ? b.prefix.trim().slice(0, 5) : undefined,
        autoroleId: typeof b.autoroleId === 'string' ? b.autoroleId : undefined,
        welcome: b.welcome ? { enabled: !!b.welcome.enabled, channelId: b.welcome.channelId || '', message: String(b.welcome.message || '').slice(0, 1000) } : undefined,
        leave: b.leave ? { enabled: !!b.leave.enabled, channelId: b.leave.channelId || '', message: String(b.leave.message || '').slice(0, 1000) } : undefined,
        logs: b.logs ? { enabled: !!b.logs.enabled, channelId: b.logs.channelId || '' } : undefined,
        automod: b.automod ? {
          enabled: !!b.automod.enabled,
          badWords: Array.isArray(b.automod.badWords) ? b.automod.badWords.map(x => String(x).toLowerCase().trim()).filter(Boolean).slice(0, 200) : [],
          antiSpamEnabled: !!b.automod.antiSpamEnabled,
          antiSpamLimit: Math.max(2, Math.min(20, parseInt(b.automod.antiSpamLimit) || 5)),
          antiSpamWindowSec: Math.max(2, Math.min(30, parseInt(b.automod.antiSpamWindowSec) || 5)),
          antiCapsEnabled: !!b.automod.antiCapsEnabled,
          capsPercent: Math.max(10, Math.min(100, parseInt(b.automod.capsPercent) || 70))
        } : undefined,
        disabledCommands: Array.isArray(b.disabledCommands) ? b.disabledCommands.filter(c => ALL_COMMAND_NAMES.includes(c)) : undefined,
        voice: b.voice ? {
          ttsSpeed: ['0.85', '1', '1.2'].includes(String(b.voice.ttsSpeed)) ? String(b.voice.ttsSpeed) : '1',
          ttsVoice: ['fr-FR-DeniseNeural', 'fr-FR-HenriNeural'].includes(String(b.voice.ttsVoice)) ? String(b.voice.ttsVoice) : 'fr-FR-DeniseNeural'
        } : undefined
      };
      // Retire les clés undefined
      Object.keys(patch).forEach(k => patch[k] === undefined && delete patch[k]);
      const updated = db.updateGuildConfig(req.params.guildId, patch);
      db.addLog(req.params.guildId, 'config', req.session.user.username, 'Configuration modifiée via le panel', '');
      res.json({ ok: true, config: updated });
    } catch (e) {
      console.error('[Panel] config error', e);
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/guild/:guildId/channels', requireAuth, requireGuildAccess, (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable (bot non connecté ?)' });
    const channels = guild.channels.cache
      .filter(c => c.isTextBased())
      .map(c => ({ id: c.id, name: c.name, type: c.type }))
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json(channels);
  });

  app.get('/api/guild/:guildId/roles', requireAuth, requireGuildAccess, (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const botRolePos = guild.members.me?.roles.highest.position ?? 0;
    const roles = guild.roles.cache
      .filter(r => r.id !== guild.id && r.position < botRolePos)
      .map(r => ({ id: r.id, name: r.name, color: r.hexColor }))
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json(roles);
  });

  app.get('/api/guild/:guildId/members', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    try {
      // 1) Cache mémoire du bot si presque complet (cas général après quelques minutes)
      const cached = guild.members.cache;
      if (cached.size >= Math.max(1, guild.memberCount - 1)) {
        const list = cached.filter(m => !m.user.bot).map(m => ({
          id: m.id, username: m.user.username, tag: m.user.tag,
          avatarUrl: m.user.displayAvatarURL(),
          joinedAt: m.joinedTimestamp,
          bot: m.user.bot
        })).sort((a, b) => a.username.localeCompare(b.username)).slice(0, 500);
        return res.json(list);
      }
      // 2) Sinon liste via l'API REST Discord (évite le rate-limit gateway "opcode 8"
      //    que déclenche guild.members.fetch() juste après un redémarrage)
      try {
        const raw = await client.rest.get(Routes.guildMembers(guild.id), { query: new URLSearchParams({ limit: '1000' }) });
        const list = (raw || []).filter(m => !m.user.bot).map(m => ({
          // ⚠️ Objet REST brut Discord : l'ID est dans m.user.id (m.id serait undefined !)
          id: m.user.id, username: m.user.username,
          tag: m.user.discriminator && m.user.discriminator !== '0' ? `${m.user.username}#${m.user.discriminator}` : m.user.username,
          avatarUrl: m.user.avatar
            ? `https://cdn.discordapp.com/avatars/${m.user.id}/${m.user.avatar}.png?size=128`
            : `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(m.user.id) >> 22n) % 6n)}.png`,
          joinedAt: m.joined_at ? new Date(m.joined_at).getTime() : null,
          bot: !!m.user.bot
        })).sort((a, b) => a.username.localeCompare(b.username)).slice(0, 500);
        if (list.length) return res.json(list);
      } catch (e) {
        console.error('[Panel] REST members erreur, repli gateway:', e.message);
      }
      // 3) Dernier recours : la requête gateway classique
      const members = await guild.members.fetch();
      const list = members.filter(m => !m.user.bot).map(m => ({
        id: m.id, username: m.user.username, tag: m.user.tag,
        avatarUrl: m.user.displayAvatarURL(),
        joinedAt: m.joinedTimestamp,
        bot: m.user.bot
      })).sort((a, b) => a.username.localeCompare(b.username)).slice(0, 500);
      res.json(list);
    } catch (e) { res.status(500).json({ error: 'Discord limite temporairement la liste des membres, réessaie dans 30 secondes.' }); }
  });

  // ---------- Vocal : salons, qui est dedans, connexion du bot ----------
  app.get('/api/guild/:guildId/voice-channels', requireAuth, requireGuildAccess, (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const status = voice.getVoiceStatus(guild);
    const channels = guild.channels.cache
      .filter(c => c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice)
      .sort((a, b) => a.position - b.position)
      .map(c => {
        const perms = guild.members.me ? c.permissionsFor(guild.members.me) : null;
        const members = (c.members ? [...c.members.values()] : []).map(m => ({
          id: m.id, username: m.user.username,
          avatarUrl: m.user.displayAvatarURL(),
          bot: !!m.user.bot,
          muted: !!m.voice?.mute || !!m.voice?.selfMute,
          deafened: !!m.voice?.deaf || !!m.voice?.selfDeaf,
          serverMuted: !!m.voice?.serverMute
        }));
        return {
          id: c.id, name: c.name, type: c.type,
          memberCount: members.length,
          members,
          isBotHere: status.connected && status.channelId === c.id,
          botCanConnect: perms ? perms.has(PermissionFlagsBits.Connect) : false,
          botCanSpeak: perms ? perms.has(PermissionFlagsBits.Speak) : false
        };
      });
    res.json({ channels, status });
  });

  function resolvePanelVoiceChannel(req, guild) {
    const channelId = req.body?.channelId;
    if (channelId) {
      const ch = guild.channels.cache.get(channelId);
      if (ch && (ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice)) return ch;
      return null;
    }
    const status = voice.getVoiceStatus(guild);
    if (status.connected && status.channelId) return guild.channels.cache.get(status.channelId) || null;
    return null;
  }

  app.post('/api/guild/:guildId/voice/join', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const channel = resolvePanelVoiceChannel(req, guild);
    if (!channel) return res.status(400).json({ error: 'Choisis un salon vocal' });
    try {
      const status = await voice.joinVoice(guild, channel);
      db.addLog(guild.id, 'vocal', req.session.user.username, 'Bot connecté au vocal (panel)', channel.name);
      res.json({ ok: true, status });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  app.post('/api/guild/:guildId/voice/leave', requireAuth, requireGuildAccess, (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const status = voice.getVoiceStatus(guild);
    voice.leaveVoice(guild.id);
    db.addLog(guild.id, 'vocal', req.session.user.username, 'Bot déconnecté du vocal (panel)', status.channelName || '');
    res.json({ ok: true });
  });

  app.post('/api/guild/:guildId/voice/tts', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const text = String(req.body?.text || '').trim().slice(0, 500);
    if (!text) return res.status(400).json({ error: 'Écris un texte à dire dans la chatbox' });
    const channel = resolvePanelVoiceChannel(req, guild);
    if (!channel) return res.status(400).json({ error: 'Choisis d\'abord un salon vocal (le bot s\'y connectera tout seul)' });
    try {
      const speed = parseFloat(req.body?.speed || '1');
      const status = await voice.speakText(guild, channel, text, { atempo: speed, voiceId: String(req.body?.voiceId || 'fr-FR-DeniseNeural') });
      db.addLog(guild.id, 'vocal', req.session.user.username, 'TTS français (panel)', `"${text.slice(0, 80)}" dans ${channel.name}`);
      res.json({ ok: true, status });
    } catch (e) { console.error('[Panel] TTS erreur:', e.message); res.status(400).json({ error: e.message }); }
  });

  // ---------- Soundboard MyInstants : recherche + envoi dans le vocal ----------
  const MYINSTANTS_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
    'Referer': 'https://www.myinstants.com/'
  };

  function parseMyInstants(html) {
    const $ = cheerio.load(html);
    const results = [];
    $('.instant').each((_, el) => {
      const link = $(el).find('a.instant-link').first();
      const btn = $(el).find('button.small-button').first();
      const onclick = btn.attr('onclick') || '';
      // ⚠️ Le vrai HTML est play('/media/sounds/x.mp3', 'loader-...', '...') :
      // il ne faut PAS exiger ")" juste après le lien (ancien bug : 0 résultat partout).
      const m = onclick.match(/play\('([^']+)'/);
      if (!m || !link.length) return;
      const mp3Path = m[1];
      if (!mp3Path.startsWith('/media/sounds/')) return;
      const href = link.attr('href') || '';
      results.push({
        id: href.replace('/en/instant/', '').replace(/\/$/, ''),
        title: link.text().replace(/\s+/g, ' ').trim() || 'Sans titre',
        pageUrl: `https://www.myinstants.com${href}`,
        mp3Url: `https://www.myinstants.com${mp3Path}`
      });
    });
    return results;
  }

  // Cache des recherches (5 min) : évite de marteler MyInstants à chaque clic
  const myinstantsCache = new Map();

  async function fetchMyInstantsHtml(term) {
    const target = `https://www.myinstants.com/en/search/?name=${encodeURIComponent(term)}`;
    // 1) Accès direct au site
    try {
      const res = await fetch(target, { headers: MYINSTANTS_HEADERS, signal: AbortSignal.timeout(15000) });
      if (res.ok) {
        const html = await res.text();
        if (!/just a moment|attention required/i.test(html)) return html;
      }
    } catch (e) { console.log('[Panel] MyInstants direct:', e.message); }
    // 2) Secours : lecteur Jina (r.jina.ai) récupère la page à notre place, en HTML brut.
    //    (MyInstants coupe parfois l'accès direct depuis les IP de serveurs type Render.)
    const jinaUrl = `https://r.jina.ai/${target}`;
    const res = await fetch(jinaUrl, {
      headers: { 'X-Respond-With': 'html', 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(30000)
    });
    if (!res.ok) throw new Error(`MyInstants injoignable (HTTP ${res.status})`);
    return res.text();
  }

  async function searchMyInstantsOnce(term) {
    const key = term.toLowerCase();
    const cached = myinstantsCache.get(key);
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.results;
    const html = await fetchMyInstantsHtml(term);
    const results = parseMyInstants(html);
    if (results.length) {
      myinstantsCache.set(key, { at: Date.now(), results });
      while (myinstantsCache.size > 50) myinstantsCache.delete(myinstantsCache.keys().next().value);
    }
    return results;
  }

  // MyInstants est surtout en anglais : traduction des recherches françaises fréquentes
  const FR_TO_EN_SOUND = {
    'rire': 'laugh', 'pleurer': 'crying', 'pleurs': 'crying', 'cri': 'scream', 'crier': 'scream',
    'klaxon': 'air horn', 'trompette': 'trumpet', 'tambour': 'drumroll', 'explosion': 'explosion',
    'alarme': 'alarm', 'succès': 'success', 'échec': 'fail', 'erreur': 'error', 'victoire': 'victory',
    'oh non': 'oh no', 'bonjour': 'hello', 'merci': 'thank you', 'bravo': 'applause',
    'applaudissements': 'applause', 'sifflet': 'whistle', 'bruitage': 'sound effect',
    'dramatique': 'dramatic', 'suspense': 'suspense', 'horreur': 'horror', 'peur': 'scary',
    'fantôme': 'ghost', 'laser': 'laser', 'coup de feu': 'gunshot', 'voiture': 'car',
    'moteur': 'engine', 'avion': 'airplane', 'cloche': 'bell', 'sonnette': 'doorbell',
    'téléphone': 'phone ringing', 'coq': 'rooster', 'chat': 'cat', 'chien': 'dog',
    'grenouille': 'frog', 'lion': 'lion', 'loup': 'wolf', 'serpent': 'snake', 'singe': 'monkey',
    'troll': 'troll', 'airhorn': 'air horn'
  };

  function englishFallbackTerm(q) {
    const lower = ' ' + q.toLowerCase() + ' ';
    const keys = Object.keys(FR_TO_EN_SOUND).sort((a, b) => b.length - a.length);
    for (const fr of keys) {
      if (lower.includes(' ' + fr + ' ') || lower.includes(fr)) return FR_TO_EN_SOUND[fr];
    }
    return null;
  }

  app.get('/api/guild/:guildId/myinstants', requireAuth, requireGuildAccess, async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    if (!q) return res.status(400).json({ error: 'Tape un mot à chercher (ex: vine boom)' });
    try {
      let results = await searchMyInstantsOnce(q);
      if (!results.length) {
        const en = englishFallbackTerm(q);
        if (en && en.toLowerCase() !== q.toLowerCase()) {
          console.log(`[Panel] MyInstants: aucun résultat pour "${q}", essai en anglais "${en}"`);
          results = await searchMyInstantsOnce(en);
        }
      }
      res.json(results.slice(0, 36));
    } catch (e) {
      console.error('[Panel] MyInstants erreur:', e.message);
      res.status(502).json({ error: `Recherche MyInstants impossible pour le moment (${e.message}). Réessaie dans quelques secondes.` });
    }
  });

  app.post('/api/guild/:guildId/voice/sound', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const mp3Url = String(req.body?.mp3Url || '');
    if (!voice.validateMyInstantsUrl(mp3Url)) return res.status(400).json({ error: 'Son invalide : seuls les sons MyInstants sont acceptés' });
    const channel = resolvePanelVoiceChannel(req, guild);
    if (!channel) return res.status(400).json({ error: 'Choisis d\'abord un salon vocal (le bot s\'y connectera tout seul)' });
    try {
      const title = String(req.body?.title || 'son MyInstants').slice(0, 120);
      const status = await voice.playSoundUrl(guild, channel, mp3Url, title);
      db.addLog(guild.id, 'vocal', req.session.user.username, 'Son MyInstants envoyé (panel)', `${title} → ${channel.name}`);
      res.json({ ok: true, status });
    } catch (e) { console.error('[Panel] sound erreur:', e.message); res.status(400).json({ error: e.message }); }
  });

  // ---------- Serveur : salons, catégories, rôles (gestion complète) ----------
  function botPermsOf(guild) {
    const me = guild.members.me;
    const perms = me?.permissions;
    return {
      manageChannels: !!(perms && perms.has(PermissionFlagsBits.ManageChannels)),
      manageRoles: !!(perms && perms.has(PermissionFlagsBits.ManageRoles)),
      administrator: !!(perms && perms.has(PermissionFlagsBits.Administrator))
    };
  }
  function requireBotPerm(guild, permName, res, labelFr) {
    const me = guild.members.me;
    if (!me || !me.permissions.has(permName)) {
      res.status(403).json({ error: `Le bot n'a pas la permission « ${labelFr} » sur ce serveur. Donne-la au rôle du bot dans Discord (Paramètres du serveur → Rôles → ${labelFr}), puis réessaie.` });
      return false;
    }
    return true;
  }
  function friendlyApiError(e) {
    const msg = String(e.message || 'Erreur inconnue').split('\n')[0];
    if (e.code === 50024 || /Cannot execute action on this channel type/i.test(msg)) return 'Discord refuse cette action pour les bots sur ce type de salon (scène/forum/annonces : réservés selon le mode du serveur). Crée ce salon directement dans Discord : il apparaîtra ici et tu pourras le gérer depuis le panel.';
    if (/Missing Permissions|50013/i.test(msg)) return 'Permission refusée par Discord : le bot n\'a pas les droits suffisants (rôle du bot trop bas ou permission manquante).';
    if (/Missing Access|50001/i.test(msg)) return 'Accès refusé : le bot ne peut pas accéder à ce salon/rôle.';
    if (/Maximum number of/i.test(msg)) return 'Limite Discord atteinte (trop de salons ou de rôles sur le serveur).';
    if (/Invalid Form Body|50035/i.test(msg)) return 'Discord a refusé la création : ce type de salon n\'est pas accepté pour les bots (annonces/scène/forum demandent le mode « Communauté » du serveur).';
    return msg.slice(0, 300);
  }
  function isPrivateChannel(guild, channel) {
    try {
      const ow = channel.permissionOverwrites.cache.get(guild.id);
      return !!(ow && ow.deny.has(PermissionFlagsBits.ViewChannel));
    } catch { return false; }
  }
  // bitfield -> liste de noms de permissions connus (pour le panel)
  const PERM_BIT_TO_NAME = {};
  Object.entries(PermissionFlagsBits).forEach(([name, val]) => {
    try { if (typeof val === 'bigint') PERM_BIT_TO_NAME[val.toString()] = name; } catch {}
  });

  app.get('/api/guild/:guildId/server-structure', requireAuth, requireGuildAccess, (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const botHighest = guild.members.me?.roles.highest.position ?? 0;
    const botHighestRole = guild.members.me?.roles.highest || null;
    const botHighestRoleName = botHighestRole ? (botHighestRole.id === guild.id ? '@everyone' : botHighestRole.name) : null;
    const channels = guild.channels.cache
      .filter(c => !c.isThread())
      .sort((a, b) => (a.parentId === b.parentId ? a.position - b.position : 0))
      .map(c => ({
        id: c.id, name: c.name, type: c.type, position: c.position,
        parentId: c.parentId || null,
        topic: c.topic || '',
        nsfw: !!c.nsfw,
        private: isPrivateChannel(guild, c),
        memberCount: c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice ? (c.members?.size || 0) : null
      }));
    const roles = [...guild.roles.cache.values()]
      .filter(r => r.id !== guild.id || true) // on garde @everyone en premier visu (position 0, tri desc le met en bas)
      .sort((a, b) => b.position - a.position)
      .map(r => ({
        id: r.id, name: r.id === guild.id ? '@everyone' : r.name,
        color: r.color,
        colorHex: '#' + (r.color || 0).toString(16).padStart(6, '0'),
        hoist: !!r.hoist, mentionable: !!r.mentionable, managed: !!r.managed,
        position: r.position,
        memberCount: r.members ? r.members.size : 0,
        permissions: r.permissions ? r.permissions.bitfield.toString() : '0',
        isEveryone: r.id === guild.id,
        // Raison du blocage éventuel (affichée dans le panel) : système / au-dessus du bot / plus haut rôle du bot
        blockReason: r.managed ? 'managed' : (r.id === guild.id ? null : (r.position > botHighest ? 'above-bot' : (r.position === botHighest ? 'bot-highest' : null))),
        manageable: !r.managed && (r.position < botHighest || r.id === guild.id)
      }));
    res.json({ channels, roles, botPerms: botPermsOf(guild), botHighestPosition: botHighest, botHighestRoleName, presence: presence.getPresenceStatus(guild), attendance: attendance.getCallStatus(guild), tickets: tickets.getTicketsStatus(guild), community: guild.features.includes('COMMUNITY') });
  });

  // ---------- Catégorie Presence (compteurs membres / en ligne / boosts / bots) ----------
  app.post('/api/guild/:guildId/presence/setup', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageChannels, res, 'Gérer les salons')) return;
    try {
      const result = await presence.ensurePresence(guild, req.session.user.username);
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Catégorie Presence créée/mise à jour', Object.values(result.names || {}).join(' • '));
      res.json({ ok: true, categoryId: result.categoryId, channels: result.channels, counts: result.counts, names: result.names });
    } catch (e) { console.error('[Panel] presence setup erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.post('/api/guild/:guildId/presence/refresh', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageChannels, res, 'Gérer les salons')) return;
    const status = presence.getPresenceStatus(guild);
    if (!status.categoryId) return res.status(400).json({ error: 'La catégorie Presence n\'existe pas encore : clique d\'abord sur « Créer / Mettre à jour ». ' });
    try {
      const result = await presence.updatePresence(guild, req.session.user.username, { ignoreEnabled: true });
      if (result.error) return res.status(400).json({ error: friendlyApiError(new Error(result.error)) });
      res.json({ ok: true, ...result });
    } catch (e) { console.error('[Panel] presence refresh erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.put('/api/guild/:guildId/presence/toggle', requireAuth, requireGuildAccess, (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const status = presence.getPresenceStatus(guild);
    if (!status.categoryId) return res.status(400).json({ error: 'La catégorie Presence n\'existe pas encore : clique d\'abord sur « Créer / Mettre à jour ». ' });
    const enabled = !!req.body?.enabled;
    db.updateGuildConfig(guild.id, { presence: { enabled } });
    db.addLog(guild.id, 'serveur', req.session.user.username, enabled ? 'Presence automatique activée' : 'Presence automatique désactivée', '');
    res.json({ ok: true, enabled });
  });

  app.delete('/api/guild/:guildId/presence', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageChannels, res, 'Gérer les salons')) return;
    try {
      const result = await presence.deletePresence(guild, req.session.user.username);
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Catégorie Presence supprimée', `${result.deleted} salon(s) supprimé(s)`);
      res.json({ ok: true, deleted: result.deleted });
    } catch (e) { console.error('[Panel] presence delete erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  // ---------- Appel Presence (réactions ✅ / ❌ / ⏳) ----------
  app.post('/api/guild/:guildId/attendance/publish', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const b = req.body || {};
    if (!b.channelId) return res.status(400).json({ error: 'Choisis un salon texte de destination.' });
    try {
      const result = await attendance.publishCall(guild, {
        title: b.title,
        description: b.description,
        channelId: String(b.channelId),
        autoTime: b.autoTime,
        autoHammertime: b.autoHammertime,
        autoEnabled: b.autoEnabled,
        pingRoleIds: b.pingRoleIds,
        pingEveryone: b.pingEveryone,
        actor: req.session.user.username
      });
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Appel Presence publié', result.warnings?.length ? `⚠️ ${result.warnings.join(', ')}` : (result.autoTime || ''));
      res.json({ ok: true, ...result, status: attendance.getCallStatus(guild) });
    } catch (e) { console.error('[Panel] attendance publish erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.post('/api/guild/:guildId/attendance/refresh', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    try {
      const result = await attendance.reconcileCall(guild);
      res.json({ ok: true, ...result, status: attendance.getCallStatus(guild) });
    } catch (e) { console.error('[Panel] attendance refresh erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.post('/api/guild/:guildId/attendance/close', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    try {
      const result = await attendance.closeCall(guild);
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Appel Presence terminé', `✅${result.counts.present} ❌${result.counts.absent} ⏳${result.counts.late}`);
      res.json({ ok: true, ...result, status: attendance.getCallStatus(guild) });
    } catch (e) { console.error('[Panel] attendance close erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.post('/api/guild/:guildId/attendance/reset', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    try {
      const result = await attendance.resetCall(guild);
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Appel Presence réinitialisé', '');
      res.json({ ok: true, ...result, status: attendance.getCallStatus(guild) });
    } catch (e) { console.error('[Panel] attendance reset erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.put('/api/guild/:guildId/attendance/settings', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const b = req.body || {};
    const current = attendance.getCallStatus(guild);
    let norm = b.autoTime !== undefined ? attendance.normalizeAutoTime(b.autoTime) : attendance.normalizeAutoTime(current.autoTime);
    if (b.autoHammertime !== undefined && String(b.autoHammertime).trim()) {
      norm = attendance.hammertimeToAutoTime(b.autoHammertime);
      if (!norm) return res.status(400).json({ error: 'Hammertime invalide : colle un code du type <t:1767225600:t> généré par un site hammertime, ou choisis l\'heure à la place.' });
    }
    if ((b.autoTime !== undefined || b.autoHammertime !== undefined) && !norm) {
      return res.status(400).json({ error: 'Heure invalide : choisis une heure précise (ex. 20:30).' });
    }
    try {
      const ping = (b.pingRoleIds !== undefined || b.pingEveryone !== undefined)
        ? await attendance.validatePingRoles(guild, b.pingRoleIds ?? current.pingRoleIds, b.pingEveryone ?? current.pingEveryone)
        : null;
      db.updateGuildConfig(guild.id, {
        presenceCall: {
          autoEnabled: b.autoEnabled !== undefined ? !!b.autoEnabled : current.autoEnabled,
          autoTime: norm ? attendance.canonicalAutoTime(norm) : current.autoTime,
          ...(ping ? { pingRoleIds: ping.roleIds, pingEveryone: ping.everyone } : {})
        }
      });
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Presence : programmation/pings enregistrés', `${b.autoEnabled ? 'auto ' : ''}${norm ? attendance.canonicalAutoTime(norm) : ''} ${ping ? ping.warnings.join(', ') : ''}`.trim());
      res.json({ ok: true, status: attendance.getCallStatus(guild), pingWarnings: ping?.warnings || [] });
    } catch (e) { console.error('[Panel] attendance settings erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.delete('/api/guild/:guildId/attendance', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    try {
      await attendance.deleteCallMessage(guild);
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Message d\'appel Presence supprimé', '');
      res.json({ ok: true, status: attendance.getCallStatus(guild) });
    } catch (e) { console.error('[Panel] attendance delete erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  // ---------- Tickets recrutement (message + bouton « Nous rejoindre ») ----------
  app.post('/api/guild/:guildId/tickets/publish', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageChannels, res, 'Gérer les salons')) return;
    const b = req.body || {};
    if (!b.channelId) return res.status(400).json({ error: 'Choisis un salon texte pour le message.' });
    try {
      const result = await tickets.publishTicketMessage(guild, {
        title: b.title, description: b.description, color: b.color, buttonLabel: b.buttonLabel,
        channelId: String(b.channelId), actor: req.session.user.username
      });
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Message tickets publié', `Salon <#${result.channelId}>`);
      res.json({ ok: true, ...result, status: tickets.getTicketsStatus(guild) });
    } catch (e) { console.error('[Panel] tickets publish erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.put('/api/guild/:guildId/tickets/settings', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageChannels, res, 'Gérer les salons')) return;
    const b = req.body || {};
    try {
      const result = await tickets.updateTicketSettings(guild, {
        title: b.title, description: b.description, color: b.color, buttonLabel: b.buttonLabel,
        channelId: b.channelId ? String(b.channelId) : undefined
      });
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Message tickets modifié', result.updatedMessage ? 'Message mis à jour sur place' : 'Réglages enregistrés (pas encore de message publié)');
      res.json({ ok: true, updatedMessage: result.updatedMessage, messageId: result.messageId, channelId: result.channelId, status: tickets.getTicketsStatus(guild) });
    } catch (e) { console.error('[Panel] tickets settings erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.delete('/api/guild/:guildId/tickets/message', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageChannels, res, 'Gérer les salons')) return;
    try {
      await tickets.deletePanelMessage(guild);
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Message tickets supprimé', '');
      res.json({ ok: true, status: tickets.getTicketsStatus(guild) });
    } catch (e) { console.error('[Panel] tickets delete message erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.post('/api/guild/:guildId/tickets/close', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const channelId = String(req.body?.channelId || '');
    if (!channelId) return res.status(400).json({ error: 'Ticket manquant.' });
    try {
      const snapshot = await tickets.closeTicketChannel(guild, channelId, req.session.user.username, { deleteDelayMs: 3000 });
      db.addLog(guild.id, 'serveur', req.session.user.username, `Ticket #${snapshot.number} fermé (panel)`, `${snapshot.channelName} — ${snapshot.transcript.length} message(s) archivés`);
      res.json({ ok: true, number: snapshot.number, status: tickets.getTicketsStatus(guild) });
    } catch (e) { console.error('[Panel] tickets close erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  // Conversation en direct d'un ticket ouvert (lecture + envoi de messages depuis le panel)
  app.get('/api/guild/:guildId/tickets/:channelId/messages', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    try {
      const result = await tickets.fetchTicketMessages(guild, String(req.params.channelId || ''), 50);
      res.json({ ok: true, ...result });
    } catch (e) { console.error('[Panel] tickets messages lire erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.post('/api/guild/:guildId/tickets/:channelId/messages', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    try {
      const result = await tickets.sendTicketMessage(guild, String(req.params.channelId || ''), req.body?.content);
      db.addLog(guild.id, 'serveur', req.session.user.username, `Message envoyé dans le ticket #${result.number} (panel)`, `${result.channelName} — « ${String(result.content).slice(0, 80)} »`);
      res.json({ ok: true, message: result });
    } catch (e) { console.error('[Panel] tickets messages envoyer erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  const CREATABLE_TYPES = {
    text: ChannelType.GuildText,
    voice: ChannelType.GuildVoice,
    stage: ChannelType.GuildStageVoice,
    announcement: ChannelType.GuildAnnouncement,
    category: ChannelType.GuildCategory
  };

  app.post('/api/guild/:guildId/channels/create', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageChannels, res, 'Gérer les salons')) return;
    const b = req.body || {};
    const name = String(b.name || '').trim().slice(0, 100);
    if (!name) return res.status(400).json({ error: 'Donne un nom au salon ou à la catégorie.' });
    // Scènes/annonces : exigent le mode « Communauté » du serveur (sinon Discord répond 50024).
    // Forums : les bots ne peuvent pas les créer du tout (limite Discord).
    const requestedType = String(b.type || 'text');
    const isCommunity = guild.features.includes('COMMUNITY');
    if ((requestedType === 'stage' || requestedType === 'announcement') && !isCommunity) {
      const label = requestedType === 'stage' ? 'un salon scène (stage)' : 'un salon annonces';
      return res.status(400).json({ error: `Discord refuse de créer ${label} : il faut d'abord activer le mode « Communauté » du serveur (dans Discord : Paramètres du serveur → Activer la communauté). Tu peux aussi créer ce salon directement dans Discord — il apparaîtra ici et sera modifiable depuis le panel.` });
    }
    if (requestedType === 'forum') {
      return res.status(400).json({ error: 'Les salons forum ne peuvent pas être créés par un bot (limite Discord). Crée le forum directement dans Discord : il apparaîtra ici et tu pourras le renommer/déplacer/rendre privé depuis le panel.' });
    }
    const type = CREATABLE_TYPES[requestedType];
    if (type === undefined) return res.status(400).json({ error: 'Type de salon invalide.' });
    const reason = `Via le panel web par ${req.session.user.username}`;
    try {
      const opts = { name, type, reason };
      if (type !== ChannelType.GuildCategory && b.parentId) {
        const parent = guild.channels.cache.get(String(b.parentId));
        if (parent && parent.type === ChannelType.GuildCategory) opts.parent = parent.id;
      }
      if ((type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement) && b.topic) opts.topic = String(b.topic).slice(0, 1024);
      if ((type === ChannelType.GuildText || type === ChannelType.GuildAnnouncement) && b.nsfw) opts.nsfw = true;
      if (b.private) opts.permissionOverwrites = [{ id: guild.id, deny: [PermissionFlagsBits.ViewChannel] }];
      const created = await guild.channels.create(opts);
      db.addLog(guild.id, 'serveur', req.session.user.username, type === ChannelType.GuildCategory ? 'Catégorie créée' : 'Salon créé', `${created.name} (${type === ChannelType.GuildCategory ? 'catégorie' : 'salon'})`);
      res.json({ ok: true, channel: { id: created.id, name: created.name, type: created.type } });
    } catch (e) { console.error('[Panel] création salon erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.put('/api/guild/:guildId/channels/:channelId', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageChannels, res, 'Gérer les salons')) return;
    const channel = guild.channels.cache.get(req.params.channelId) || await guild.channels.fetch(req.params.channelId).catch(() => null);
    if (!channel) return res.status(404).json({ error: 'Salon introuvable (supprimé ?)' });
    const b = req.body || {};
    const reason = `Via le panel web par ${req.session.user.username}`;
    const isCategory = channel.type === ChannelType.GuildCategory;
    try {
      const name = String(b.name || '').trim().slice(0, 100);
      if (name) await channel.setName(name, reason);
      if (!isCategory && b.parentId !== undefined) {
        const parentId = b.parentId ? String(b.parentId) : null;
        if (parentId !== (channel.parentId || null)) {
          const parent = parentId ? guild.channels.cache.get(parentId) : null;
          if (parentId && (!parent || parent.type !== ChannelType.GuildCategory)) return res.status(400).json({ error: 'Catégorie parente invalide.' });
          await channel.setParent(parentId, { lockPermissions: false, reason });
        }
      }
      if ((channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement) && b.topic !== undefined) {
        await channel.setTopic(String(b.topic).slice(0, 1024), reason).catch(() => null);
      }
      if ((channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement) && b.nsfw !== undefined) {
        await channel.setNSFW(!!b.nsfw, reason).catch(() => null);
      }
      if (b.private !== undefined) {
        await channel.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: b.private ? false : null }, { reason }).catch(() => null);
      }
      db.addLog(guild.id, 'serveur', req.session.user.username, isCategory ? 'Catégorie modifiée' : 'Salon modifié', channel.name);
      res.json({ ok: true, channel: { id: channel.id, name: channel.name, type: channel.type } });
    } catch (e) { console.error('[Panel] modification salon erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  // Déplacer un salon / une catégorie d'une cran vers le haut ou le bas (échange de position avec le voisin)
  app.put('/api/guild/:guildId/channels/:channelId/move', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageChannels, res, 'Gérer les salons')) return;
    const direction = String(req.body?.direction || '');
    if (!['up', 'down'].includes(direction)) return res.status(400).json({ error: 'Direction invalide (up/down).' });
    try {
      await guild.channels.fetch().catch(() => null); // positions fraîches
      const channel = guild.channels.cache.get(req.params.channelId) || await guild.channels.fetch(req.params.channelId).catch(() => null);
      if (!channel) return res.status(404).json({ error: 'Salon introuvable (supprimé ?)' });
      const isCategory = channel.type === ChannelType.GuildCategory;
      const byPos = (a, b) => (a.position - b.position) || a.id.localeCompare(b.id);
      const siblings = isCategory
        ? [...guild.channels.cache.values()].filter(c => c.type === ChannelType.GuildCategory)
        : [...guild.channels.cache.values()].filter(c => !c.isThread() && c.type !== ChannelType.GuildCategory && (c.parentId || null) === (channel.parentId || null));
      siblings.sort(byPos);
      const idx = siblings.findIndex(c => c.id === channel.id);
      if (idx < 0) return res.status(400).json({ error: 'Salon introuvable dans la liste.' });
      const neighbor = direction === 'up' ? siblings[idx - 1] : siblings[idx + 1];
      if (!neighbor) {
        return res.status(400).json({ error: direction === 'up' ? `« ${channel.name} » est déjà tout en haut.` : `« ${channel.name} » est déjà tout en bas.` });
      }
      await guild.channels.setPositions([
        { channel: channel.id, position: neighbor.position },
        { channel: neighbor.id, position: channel.position }
      ]);
      db.addLog(guild.id, 'serveur', req.session.user.username, isCategory ? 'Catégorie déplacée' : 'Salon déplacé', `${channel.name} ${direction === 'up' ? '⬆️ vers le haut' : '⬇️ vers le bas'}`);
      res.json({ ok: true, channel: { id: channel.id, name: channel.name, type: channel.type, position: neighbor.position } });
    } catch (e) { console.error('[Panel] move channel erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.delete('/api/guild/:guildId/channels/:channelId', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageChannels, res, 'Gérer les salons')) return;
    const channel = guild.channels.cache.get(req.params.channelId) || await guild.channels.fetch(req.params.channelId).catch(() => null);
    if (!channel) return res.status(404).json({ error: 'Salon introuvable (déjà supprimé ?)' });
    const reason = `Via le panel web par ${req.session.user.username}`;
    const label = channel.type === ChannelType.GuildCategory ? 'Catégorie supprimée' : 'Salon supprimé';
    const name = channel.name;
    const isCategory = channel.type === ChannelType.GuildCategory;
    try {
      await channel.delete(reason);
      db.addLog(guild.id, 'serveur', req.session.user.username, label, name);
      res.json({ ok: true, wasCategory: isCategory });
    } catch (e) { console.error('[Panel] suppression salon erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  function parsePermissionsArray(names) {
    let bits = 0n;
    if (Array.isArray(names)) {
      for (const n of names) {
        const v = PermissionFlagsBits[String(n)];
        if (typeof v === 'bigint') bits |= v;
      }
    }
    return bits;
  }
  function parseRoleColor(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.min(0xFFFFFF, Math.floor(raw)));
    const s = String(raw || '').trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(s)) return parseInt(s, 16);
    return null;
  }
  function checkRoleManageable(guild, role, res) {
    if (role.managed) { res.status(403).json({ error: `Le rôle « ${role.name} » est un rôle système (bot, boost…) : Discord ne permet pas de le modifier/supprimer.` }); return false; }
    const botHighest = guild.members.me?.roles.highest.position ?? 0;
    if (role.position >= botHighest && role.id !== guild.id) {
      res.status(403).json({ error: `Le rôle « ${role.name} » est au-dessus du rôle le plus haut du bot. Être Administrateur ne suffit pas : Discord compare les positions. Dans Discord (Paramètres du serveur → Rôles), glisse le rôle Administrateur du bot tout en haut, puis réessaie.` });
      return false;
    }
    return true;
  }

  app.post('/api/guild/:guildId/roles/create', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageRoles, res, 'Gérer les rôles')) return;
    const b = req.body || {};
    const name = String(b.name || '').trim().slice(0, 100);
    if (!name) return res.status(400).json({ error: 'Donne un nom au rôle.' });
    const color = parseRoleColor(b.color);
    if (b.color !== undefined && color === null) return res.status(400).json({ error: 'Couleur invalide.' });
    try {
      const role = await guild.roles.create({
        name,
        color: color ?? undefined,
        permissions: parsePermissionsArray(b.permissions),
        hoist: !!b.hoist,
        mentionable: !!b.mentionable,
        reason: `Via le panel web par ${req.session.user.username}`
      });
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Rôle créé', role.name);
      res.json({ ok: true, role: { id: role.id, name: role.name } });
    } catch (e) { console.error('[Panel] création rôle erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.put('/api/guild/:guildId/roles/:roleId', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageRoles, res, 'Gérer les rôles')) return;
    const role = guild.roles.cache.get(req.params.roleId);
    if (!role) return res.status(404).json({ error: 'Rôle introuvable.' });
    if (!checkRoleManageable(guild, role, res)) return;
    const b = req.body || {};
    const reason = `Via le panel web par ${req.session.user.username}`;
    try {
      const patch = { reason };
      if (b.name !== undefined) patch.name = String(b.name).trim().slice(0, 100) || role.name;
      if (b.color !== undefined) {
        const c = parseRoleColor(b.color);
        if (c === null) return res.status(400).json({ error: 'Couleur invalide.' });
        patch.color = c;
      }
      if (b.permissions !== undefined) patch.permissions = parsePermissionsArray(b.permissions);
      patch.hoist = !!b.hoist;
      patch.mentionable = !!b.mentionable;
      await role.edit(patch);
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Rôle modifié', role.name);
      res.json({ ok: true, role: { id: role.id, name: role.name } });
    } catch (e) { console.error('[Panel] modification rôle erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  // Déplacer un rôle d'un cran dans la hiérarchie (échange de position avec le voisin)
  app.put('/api/guild/:guildId/roles/:roleId/move', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageRoles, res, 'Gérer les rôles')) return;
    const direction = String(req.body?.direction || '');
    if (!['up', 'down'].includes(direction)) return res.status(400).json({ error: 'Direction invalide (up/down).' });
    try {
      await guild.roles.fetch().catch(() => null); // positions fraîches
      const role = guild.roles.cache.get(req.params.roleId);
      if (!role) return res.status(404).json({ error: 'Rôle introuvable.' });
      if (role.id === guild.id) return res.status(400).json({ error: 'Le rôle @everyone reste toujours tout en bas, il ne se déplace pas.' });
      if (role.managed) return res.status(400).json({ error: `Le rôle « ${role.name} » est un rôle système (bot, boost…) : Discord ne permet pas de le déplacer.` });
      const botHighest = guild.members.me?.roles.highest.position ?? 0;
      const botHighestRole = guild.members.me?.roles.highest;
      const botHighestName = botHighestRole ? (botHighestRole.id === guild.id ? '@everyone' : botHighestRole.name) : 'le bot';
      if (role.position >= botHighest) {
        return res.status(403).json({ error: `Le rôle « ${role.name} » est au-dessus du rôle le plus haut du bot (« ${botHighestName} »). Pour le déplacer, glisse d'abord ce rôle du bot plus haut dans Discord (Paramètres du serveur → Rôles), puis réessaie.` });
      }
      // Liste triée du plus haut au plus bas (comme affichée dans le panel)
      const sorted = [...guild.roles.cache.values()].sort((a, b) => (b.position - a.position) || b.id.localeCompare(a.id));
      const idx = sorted.findIndex(r => r.id === role.id);
      if (idx < 0) return res.status(400).json({ error: 'Rôle introuvable dans la liste.' });
      const neighbor = direction === 'up' ? sorted[idx - 1] : sorted[idx + 1];
      if (!neighbor) {
        return res.status(400).json({ error: direction === 'up' ? `« ${role.name} » est déjà tout en haut de ce que le bot peut atteindre.` : `« ${role.name} » est déjà tout en bas.` });
      }
      if (neighbor.id === guild.id) return res.status(400).json({ error: `Impossible de descendre « ${role.name} » sous @everyone.` });
      if (neighbor.managed) return res.status(400).json({ error: `Impossible de dépasser le rôle système « ${neighbor.name} » (Discord l'interdit).` });
      if (direction === 'up' && neighbor.position >= botHighest) {
        return res.status(403).json({ error: `Impossible de monter « ${role.name} » au-dessus du rôle le plus haut du bot (« ${botHighestName} »). Glisse d'abord ce rôle du bot plus haut dans Discord (Paramètres du serveur → Rôles), puis réessaie.` });
      }
      await guild.roles.setPositions([
        { role: role.id, position: neighbor.position },
        { role: neighbor.id, position: role.position }
      ]);
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Rôle déplacé', `${role.name} ${direction === 'up' ? '⬆️ vers le haut' : '⬇️ vers le bas'} (échange avec ${neighbor.name})`);
      res.json({ ok: true, role: { id: role.id, name: role.name } });
    } catch (e) { console.error('[Panel] move role erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.delete('/api/guild/:guildId/roles/:roleId', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageRoles, res, 'Gérer les rôles')) return;
    if (req.params.roleId === guild.id) return res.status(400).json({ error: 'Le rôle @everyone ne peut pas être supprimé.' });
    const role = guild.roles.cache.get(req.params.roleId);
    if (!role) return res.status(404).json({ error: 'Rôle introuvable.' });
    if (!checkRoleManageable(guild, role, res)) return;
    const name = role.name;
    try {
      await role.delete(`Via le panel web par ${req.session.user.username}`);
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Rôle supprimé', name);
      res.json({ ok: true });
    } catch (e) { console.error('[Panel] suppression rôle erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  // Récupère un membre : cache d'abord, sinon API unitaire. Valide l'ID (snowflake numérique).
  async function fetchGuildMember(guild, memberId) {
    const id = String(memberId || '').trim();
    if (!/^\d{17,20}$/.test(id)) return null;
    const cached = guild.members.cache.get(id);
    if (cached) return cached;
    try {
      return await guild.members.fetch(id);
    } catch (e) {
      console.error('[Panel] Membre introuvable via API:', id, e.code || '', String(e.message || '').split('\n')[0]);
      return null;
    }
  }

  app.get('/api/guild/:guildId/member-roles/:memberId', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const member = await fetchGuildMember(guild, req.params.memberId);
    if (!member) return res.status(404).json({ error: 'Membre introuvable.' });
    const botHighest = guild.members.me?.roles.highest.position ?? 0;
    const assignable = [...guild.roles.cache.values()]
      .filter(r => r.id !== guild.id && !r.managed && r.position < botHighest)
      .sort((a, b) => b.position - a.position)
      .map(r => ({
        id: r.id, name: r.name,
        colorHex: '#' + (r.color || 0).toString(16).padStart(6, '0'),
        position: r.position,
        held: member.roles.cache.has(r.id)
      }));
    res.json({
      username: member.user.username,
      avatarUrl: member.user.displayAvatarURL(),
      heldRoleIds: [...member.roles.cache.keys()].filter(id => assignable.some(r => r.id === id)),
      assignable
    });
  });

  app.put('/api/guild/:guildId/member-roles/:memberId', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    if (!requireBotPerm(guild, PermissionFlagsBits.ManageRoles, res, 'Gérer les rôles')) return;
    const member = await fetchGuildMember(guild, req.params.memberId);
    if (!member) return res.status(404).json({ error: 'Membre introuvable.' });
    const botHighest = guild.members.me?.roles.highest.position ?? 0;
    const desired = new Set((Array.isArray(req.body?.roleIds) ? req.body.roleIds : []).map(String));
    for (const id of desired) {
      const r = guild.roles.cache.get(id);
      if (!r || r.id === guild.id || r.managed || r.position >= botHighest) {
        return res.status(400).json({ error: 'Un des rôles choisis ne peut pas être attribué par le bot (rôle système ou au-dessus du bot).' });
      }
    }
    try {
      const reason = `Via le panel web par ${req.session.user.username}`;
      const current = new Set([...member.roles.cache.keys()].filter(id => {
        const r = guild.roles.cache.get(id);
        return r && r.id !== guild.id && !r.managed && r.position < botHighest;
      }));
      const toAdd = [...desired].filter(id => !current.has(id));
      const toRemove = [...current].filter(id => !desired.has(id));
      for (const id of toAdd) await member.roles.add(id, reason);
      for (const id of toRemove) await member.roles.remove(id, reason);
      db.addLog(guild.id, 'serveur', req.session.user.username, 'Rôles membre modifiés', `${member.user.username} (+${toAdd.length} / -${toRemove.length})`);
      res.json({ ok: true, added: toAdd.length, removed: toRemove.length });
    } catch (e) { console.error('[Panel] rôles membre erreur:', e.message); res.status(400).json({ error: friendlyApiError(e) }); }
  });

  app.get('/api/guild/:guildId/logs', requireAuth, requireGuildAccess, (req, res) => {
    res.json(db.getLogs(req.params.guildId, 150));
  });

  app.post('/api/guild/:guildId/announce', requireAuth, requireGuildAccess, async (req, res) => {
    const { channelId, message } = req.body || {};
    if (!channelId || !message) return res.status(400).json({ error: 'Salon et message requis' });
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    const channel = guild.channels.cache.get(channelId);
    if (!channel || !channel.isTextBased()) return res.status(400).json({ error: 'Salon texte introuvable' });
    try {
      await channel.send(String(message).slice(0, 2000));
      db.addLog(guild.id, 'annonce', req.session.user.username, 'Annonce envoyée', String(message).slice(0, 100));
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // Routes API pour l'historique des messages du bot
  app.get('/api/messages', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    
    try {
      const messages = db.getMessages(guild.id, 100);
      res.json(messages);
    } catch (e) { 
      console.error('[Messages] GET erreur:', e.message); 
      res.status(500).json({ error: 'Erreur lors de la récupération des messages' }); 
    }
  });

  app.post('/api/messages', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    
    const b = req.body || {};
    const text = String(b.message || '').trim();
    const isEmbed = !!b.embed;
    
    if (!text && !isEmbed) return res.status(400).json({ error: 'Message requis (texte ou embed).' });
    
    try {
      const messageId = db.addMessage(guild.id, { text, embed: isEmbed });
      db.addLog(guild.id, 'messages', req.session.user.username, 'Message ajouté', `ID ${messageId}`);
      
      res.json({ ok: true, id: messageId });
    } catch (e) { 
      console.error('[Messages] POST erreur:', e.message); 
      res.status(500).json({ error: 'Erreur lors de l\'ajout du message' }); 
    }
  });

  app.patch('/api/messages/:id', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    
    try {
      const patched = db.updateMessage(guild.id, req.params.id, req.body);
      db.addLog(guild.id, 'messages', req.session.user.username, 'Message modifié', `ID ${req.params.id}`);
      
      res.json({ ok: true, message: patched });
    } catch (e) { 
      console.error('[Messages] PATCH erreur:', e.message); 
      res.status(404).json({ error: 'Message introuvable ou permission insuffisante' }); 
    }
  });

  app.delete('/api/messages/:id', requireAuth, requireGuildAccess, async (req, res) => {
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    
    try {
      db.removeMessage(guild.id, req.params.id);
      db.addLog(guild.id, 'messages', req.session.user.username, 'Message supprimé', `ID ${req.params.id}`);
      
      res.json({ ok: true });
    } catch (e) { 
      console.error('[Messages] DELETE erreur:', e.message); 
      res.status(404).json({ error: 'Message introuvable ou permission insuffisante' }); 
    }
  });

  app.post('/api/guild/:guildId/moderation', requireAuth, requireGuildAccess, async (req, res) => {
    const { action, userId, reason = 'Via le panel web' } = req.body || {};
    const guild = client.guilds.cache.get(req.params.guildId);
    if (!guild) return res.status(404).json({ error: 'Serveur introuvable' });
    try {
      const member = await guild.members.fetch(String(userId)).catch(() => null);
      if (action === 'ban') {
        await guild.bans.create(String(userId), { reason });
      } else {
        if (!member) return res.status(404).json({ error: 'Membre introuvable' });
        if (member.id === guild.ownerId) return res.status(400).json({ error: 'Impossible de modérer le propriétaire' });
        if (member.roles.highest.position >= (guild.members.me?.roles.highest.position ?? 0)) {
          return res.status(403).json({ error: 'Le bot ne peut pas modérer ce membre (rôle trop haut)' });
        }
        if (action === 'kick') await member.kick(reason);
        else if (action === 'timeout') await member.timeout(10 * 60_000, reason);
        else if (action === 'untimeout') await member.timeout(null);
        else return res.status(400).json({ error: 'Action inconnue' });
      }
      db.bumpStat(guild.id, 'moderations');
      db.addLog(guild.id, 'moderation', req.session.user.username, action, `${userId} — ${reason}`);
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  return app;
}

module.exports = { createDashboard };
