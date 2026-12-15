const { ChannelType, PermissionFlagsBits, Routes } = require('discord.js');
const db = require('./db');

// Catégorie "Presence" (comme les bots type Apollo / server-stats) :
// une catégorie tout en haut avec des salons vocaux verrouillés qui affichent
// 👥 Membres / 🟢 En ligne / 🚀 Boosts / 🤖 Bots et se renomment tout seuls.
// Discord limite le renommage d'un salon à 2 fois / 10 minutes : on ne met à
// jour que toutes les 10 minutes, et seulement quand le chiffre a changé.
// Les chiffres viennent de `withCounts` (approximateMemberCount /
// approximatePresenceCount) : aucun intent privilégié supplémentaire requis.

const CATEGORY_NAME = '📊 PRESENCE';
const UPDATE_INTERVAL_MS = 10 * 60 * 1000;

const LABELS = {
  members: counts => `👥 Membres : ${formatNumber(counts.members)}`,
  online: counts => `🟢 En ligne : ${formatNumber(counts.online)}`,
  boosts: counts => `🚀 Boosts : ${formatNumber(counts.boosts)}`,
  bots: counts => `🤖 Bots : ${formatNumber(counts.bots)}`
};

const lastRenameAt = new Map(); // channelId -> timestamp (anti-429)
let loopStarted = false;

function formatNumber(n) {
  return Number(n || 0).toLocaleString('fr-FR');
}

function buildNames(counts) {
  const names = {};
  for (const [key, label] of Object.entries(LABELS)) {
    if (key === 'bots' && (counts.bots === null || counts.bots === undefined)) continue;
    names[key] = label(counts);
  }
  return names;
}

async function getCounts(guild) {
  const fetched = await guild.client.guilds.fetch({ guild: guild.id, withCounts: true, force: true }).catch(() => null);
  const counts = {
    members: fetched?.approximateMemberCount ?? guild.memberCount ?? 0,
    online: fetched?.approximatePresenceCount ?? 0,
    boosts: fetched?.premiumSubscriptionCount ?? guild.premiumSubscriptionCount ?? 0,
    bots: null
  };
  // Nombre de bots : liste REST des membres (uniquement fiable si < 1000 membres)
  try {
    const raw = await guild.client.rest.get(Routes.guildMembers(guild.id), { query: new URLSearchParams({ limit: '1000' }) });
    if (Array.isArray(raw) && raw.length < 1000) {
      counts.bots = raw.filter(m => m.user && m.user.bot).length;
    }
  } catch (e) {
    // Pas grave : le compteur Bots sera simplement laissé tel quel
  }
  return counts;
}

function getPresenceConfig(guildId) {
  const cfg = db.getGuildConfig(guildId);
  return cfg.presence || { enabled: false, categoryId: '', channels: {}, names: {} };
}

function savePresence(guildId, patch) {
  return db.updateGuildConfig(guildId, { presence: patch });
}

function statOverwrites(guild) {
  const botId = guild.members.me?.id || guild.client.user?.id;
  return [
    { id: guild.id, allow: [PermissionFlagsBits.ViewChannel], deny: [PermissionFlagsBits.Connect] },
    ...(botId ? [{ id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels] }] : [])
  ];
}

async function fetchChannel(guild, channelId) {
  if (!channelId) return null;
  return guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
}

async function renameThrottled(channel, newName, reason) {
  if (channel.name === newName) return { renamed: false };
  const last = lastRenameAt.get(channel.id) || 0;
  if (Date.now() - last < UPDATE_INTERVAL_MS) return { renamed: false, throttled: true };
  await channel.setName(newName, reason);
  lastRenameAt.set(channel.id, Date.now());
  return { renamed: true };
}

// Crée la catégorie + les salons s'ils manquent, sinon renomme ceux qui existent.
async function ensurePresence(guild, actor = 'Système') {
  const reason = `Catégorie Presence (via le panel/commande par ${actor})`;
  const cfg = getPresenceConfig(guild.id);
  const counts = await getCounts(guild);
  const names = buildNames(counts);
  const overwrites = statOverwrites(guild);

  let category = await fetchChannel(guild, cfg.categoryId);
  if (!category || category.type !== ChannelType.GuildCategory) {
    category = await guild.channels.create({
      name: CATEGORY_NAME,
      type: ChannelType.GuildCategory,
      position: 0,
      permissionOverwrites: overwrites,
      reason
    });
  }

  const channels = { ...(cfg.channels || {}) };
  let renamed = 0;
  for (const [key, name] of Object.entries(names)) {
    let channel = await fetchChannel(guild, channels[key]);
    if (!channel) {
      channel = await guild.channels.create({
        name,
        type: ChannelType.GuildVoice,
        parent: category.id,
        permissionOverwrites: overwrites,
        reason
      });
    } else {
      const res = await renameThrottled(channel, name, reason);
      if (res.renamed) renamed++;
    }
    channels[key] = channel.id;
  }

  savePresence(guild.id, {
    enabled: true,
    categoryId: category.id,
    channels,
    names,
    lastCounts: counts,
    lastUpdate: Date.now(),
    lastError: null
  });
  return { categoryId: category.id, channels, counts, names, renamed };
}

// Met à jour les noms existants (sans rien créer). Retourne un détail pour le panel.
async function updatePresence(guild, actor = 'Système', { ignoreEnabled = false } = {}) {
  const cfg = getPresenceConfig(guild.id);
  if (!cfg.categoryId) return { skipped: 'not-configured' };
  if (!cfg.enabled && !ignoreEnabled) return { skipped: 'disabled' };

  const reason = `Mise à jour Presence automatique (par ${actor})`;
  try {
    const counts = await getCounts(guild);
    const names = buildNames(counts);
    const result = { counts, names, renamed: 0, throttled: 0, missing: [], unchanged: 0 };
    const storedNames = { ...(cfg.names || {}) };

    for (const [key, channelId] of Object.entries(cfg.channels || {})) {
      if (!names[key]) continue; // compteur indisponible (ex. bots > 1000 membres) : on ne touche pas
      const channel = await fetchChannel(guild, channelId);
      if (!channel) { result.missing.push(key); continue; }
      const res = await renameThrottled(channel, names[key], reason);
      if (res.renamed) { result.renamed++; storedNames[key] = names[key]; }
      else if (res.throttled) result.throttled++;
      else result.unchanged++;
    }

    savePresence(guild.id, {
      names: storedNames,
      lastCounts: counts,
      lastUpdate: Date.now(),
      lastError: result.missing.length ? `Salon(s) Presence supprimé(s) dans Discord : ${result.missing.join(', ')} (clique sur « Créer / Mettre à jour » pour les recréer)` : null
    });
    return result;
  } catch (e) {
    console.error('[Presence] Mise à jour échouée:', guild.id, e.message);
    savePresence(guild.id, { lastError: String(e.message).split('\n')[0].slice(0, 300), lastUpdate: Date.now() });
    return { error: String(e.message).split('\n')[0] };
  }
}

async function updateAll(client) {
  for (const guild of client.guilds.cache.values()) {
    const cfg = getPresenceConfig(guild.id);
    if (cfg.enabled && cfg.categoryId) {
      await updatePresence(guild, 'Système').catch(e => console.error('[Presence] Erreur:', e.message));
    }
  }
}

function startPresenceLoop(client) {
  if (loopStarted) return;
  loopStarted = true;
  console.log('[Presence] ✅ Boucle de mise à jour activée (toutes les 10 minutes)');
  setTimeout(() => updateAll(client).catch(e => console.error('[Presence] Erreur initiale:', e.message)), 20000);
  setInterval(() => updateAll(client).catch(e => console.error('[Presence] Erreur boucle:', e.message)), UPDATE_INTERVAL_MS);
}

async function deletePresence(guild, actor = 'Système') {
  const cfg = getPresenceConfig(guild.id);
  const reason = `Suppression catégorie Presence (par ${actor})`;
  const failures = [];
  const ids = [...new Set([...Object.values(cfg.channels || {}), cfg.categoryId].filter(Boolean))];
  // D'abord les salons, ensuite la catégorie
  const ordered = [...Object.values(cfg.channels || {}).filter(Boolean), cfg.categoryId].filter((v, i, a) => v && a.indexOf(v) === i);
  for (const id of ordered) {
    const channel = await fetchChannel(guild, id);
    if (!channel) continue;
    try { await channel.delete(reason); }
    catch (e) { failures.push(channel.name); }
  }
  if (failures.length) {
    throw new Error(`Impossible de supprimer : ${failures.join(', ')} (permissions du bot ?)`);
  }
  savePresence(guild.id, {
    enabled: false,
    categoryId: '',
    channels: null,
    names: null,
    lastCounts: null,
    lastUpdate: null,
    lastError: null
  });
  return { deleted: ids.length };
}

function getPresenceStatus(guild) {
  const cfg = getPresenceConfig(guild.id);
  const channelIds = Object.values(cfg.channels || {});
  const existsInCache = {};
  for (const [key, id] of Object.entries(cfg.channels || {})) {
    existsInCache[key] = guild.channels.cache.has(id);
  }
  return {
    enabled: !!cfg.enabled,
    categoryId: cfg.categoryId || '',
    categoryExists: cfg.categoryId ? guild.channels.cache.has(cfg.categoryId) : false,
    channels: cfg.channels || {},
    names: cfg.names || {},
    existsInCache,
    lastCounts: cfg.lastCounts || null,
    lastUpdate: cfg.lastUpdate || null,
    lastError: cfg.lastError || null
  };
}

module.exports = {
  CATEGORY_NAME,
  UPDATE_INTERVAL_MS,
  LABELS,
  formatNumber,
  buildNames,
  getCounts,
  ensurePresence,
  updatePresence,
  updateAll,
  startPresenceLoop,
  deletePresence,
  getPresenceStatus
};
