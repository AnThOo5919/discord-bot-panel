const { EmbedBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const db = require('./db');

// Appel Presence : le bot publie un embed avec des BOUTONS colorés
// ✅ Présent (vert) / ❌ Absent (rouge) / ⏳ En retard (bleu, sablier), et l'embed
// se met à jour tout seul avec la liste dans chaque catégorie. Une seule réponse
// par personne : le dernier clic écrase le précédent (rien ne "reste" accroché).

const STATUS_TO_EMOJI = { present: '<:up:1582787004368687155>', absent: '<:down:1582786970029924594>', late: '<:fuckyou:1582786939973804143>' };
const STATUS_META = [
  { key: 'present', emoji: '<:up:1582787004368687155>', label: 'Présent', style: ButtonStyle.Success },
  { key: 'absent', emoji: '<:down:1582786970029924594>', label: 'Absent', style: ButtonStyle.Danger },
  { key: 'late', emoji: '<:fuckyou:1582786939973804143>', label: 'En retard', style: ButtonStyle.Primary }
];
const CUSTOM_TO_STATUS = Object.fromEntries(STATUS_META.map(m => [`attendance_${m.key}`, m.key]));

function buildButtons(cfg) {
  const closed = !!cfg.closed;
  const row = new ActionRowBuilder();
  for (const meta of STATUS_META) {
    row.addComponents(new ButtonBuilder()
      .setCustomId(`attendance_${meta.key}`)
      .setLabel(`${meta.emoji} ${meta.label}`)
      .setStyle(meta.style)
      .setDisabled(closed));
  }
  return row;
}

// Le cache membres du gateway peut être incomplet : on recharge TOUS les membres
// avant de calculer « Pas encore répondu » (sinon il manque du monde). Throttle 10 s.
const lastMemberFetch = new Map();
async function refreshMemberCache(guild) {
  try {
    const last = lastMemberFetch.get(guild.id) || 0;
    if (Date.now() - last < 10000 && guild.members.cache.size > 0) return;
    lastMemberFetch.set(guild.id, Date.now());
    await guild.members.fetch();
  } catch (e) {
    // Pas grave : on utilisera le cache tel quel
  }
}

const updateTimers = new Map();
let loopStarted = false;

function getCallConfig(guildId) {
  const cfg = db.getGuildConfig(guildId);
  return cfg.presenceCall || {};
}

function saveCall(guildId, patch) {
  return db.updateGuildConfig(guildId, { presenceCall: patch });
}

function displayNameOf(guild, userId, fallback) {
  const member = guild?.members.cache.get(userId);
  return member?.displayName || fallback || 'Membre';
}

function truncateList(names) {
  if (!names.length) return '_Personne pour le moment_';
  let text = '';
  let shown = 0;
  for (const name of names) {
    const line = `• ${name}\n`;
    if (text.length + line.length > 1000) break;
    text += line;
    shown++;
  }
  if (shown < names.length) text += `• +${names.length - shown} autre(s)`;
  return text.trim();
}

function buildEmbed(guild, cfg) {
  const responses = cfg.responses || {};
  const byStatus = { present: [], absent: [], late: [] };
  for (const [userId, r] of Object.entries(responses)) {
    if (byStatus[r.status]) byStatus[r.status].push({ userId, ...r });
  }
  for (const key of Object.keys(byStatus)) {
    byStatus[key].sort((a, b) => (a.at || 0) - (b.at || 0) || String(a.username).localeCompare(String(b.username)));
  }

  const respondedIds = new Set(Object.keys(responses));
  const notResponded = guild
    ? [...guild.members.cache.values()]
        .filter(m => !m.user.bot && !respondedIds.has(m.id))
        .map(m => m.displayName || m.user.username)
        .sort((a, b) => a.localeCompare(b))
    : [];

  const closed = !!cfg.closed;
  const fieldNames = STATUS_META.map(m => `${m.emoji} ${m.label}`);
  const embed = new EmbedBuilder()
    .setColor(closed ? 0x99AAB5 : 0x5865F2)
    .setTitle(cfg.title || '📋 Appel Presence')
    .setDescription(
      (cfg.description || `Clique sur le bouton correspondant : ${fieldNames[0]}, ${fieldNames[1]} ou ${fieldNames[2]}.`) +
      (cfg.autoEnabled ? `\n\n🗓️ Appel quotidien : <t:${nextScheduledUnix(cfg, cfg.startedAt ? new Date(cfg.startedAt) : new Date())}:t> (<t:${nextScheduledUnix(cfg, cfg.startedAt ? new Date(cfg.startedAt) : new Date())}:R>)` : '') +
      (closed ? '\n\n🔒 **Appel terminé.** Merci à tous !' : '')
    )
    .addFields(
      { name: `${fieldNames[0]} (${byStatus.present.length})`, value: truncateList(byStatus.present.map(r => r.username)), inline: true },
      { name: `${fieldNames[1]} (${byStatus.absent.length})`, value: truncateList(byStatus.absent.map(r => r.username)), inline: true },
      { name: `${fieldNames[2]} (${byStatus.late.length})`, value: truncateList(byStatus.late.map(r => r.username)), inline: true }
    )
    .setFooter({ text: `Dernière mise à jour : ${new Date().toLocaleTimeString('fr-FR')}` });

  if (notResponded.length && !closed) {
    embed.addFields({ name: `${fieldNames[2]} Pas encore répondu (${notResponded.length})`, value: truncateList(notResponded), inline: false });
  }
  if (cfg.startedAt) embed.setTimestamp(new Date(cfg.startedAt));
  return embed;
}

function embedComparable(embed) {
  const d = embed.data || embed;
  return JSON.stringify({
    title: d.title, description: d.description, color: d.color,
    fields: (d.fields || []).map(f => ({ name: f.name, value: f.value }))
  });
}

async function fetchTrackedMessage(guild, cfg) {
  if (!cfg.messageId || !cfg.channelId) return null;
  const channel = guild.channels.cache.get(cfg.channelId) || await guild.channels.fetch(cfg.channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return null;
  // force: relit le message sur l'API (le cache gateway peut être en retard après une édition/suppression).
  // ATTENTION discord.js v14 : fetch({ message, force }) — un 2e argument { force } serait ignoré (cache).
  return channel.messages.fetch({ message: cfg.messageId, force: true }).catch(() => null);
}

async function updateCallMessage(guild) {
  const cfg = getCallConfig(guild.id);
  if (!cfg.messageId) return { skipped: 'no-message' };
  const message = await fetchTrackedMessage(guild, cfg);
  if (!message) {
    saveCall(guild.id, { lastError: 'Message d\'appel introuvable dans Discord (supprimé ?) : republie un appel depuis le panel.' });
    return { skipped: 'message-missing' };
  }
  // Liste « Pas encore répondu » complète : on recharge tous les membres avant
  await refreshMemberCache(guild);
  const embed = buildEmbed(guild, cfg);
  const current = message.embeds?.[0];
  if (current && embedComparable(current) === embedComparable(embed)) {
    return { skipped: 'unchanged' };
  }
  await message.edit({ embeds: [embed], components: [buildButtons(cfg)] });
  return { updated: true };
}

function scheduleUpdate(guild) {
  const existing = updateTimers.get(guild.id);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    updateTimers.delete(guild.id);
    updateCallMessage(guild).catch(e => console.error('[PresenceCall] Mise à jour embed échouée:', e.message));
  }, 800);
  updateTimers.set(guild.id, timer);
}

async function publishCall(guild, { title, description, channelId, autoTime, autoHammertime, autoEnabled, pingRoleIds, pingEveryone, actor = 'Système', auto = false } = {}) {
  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!channel) throw new Error('Salon de destination introuvable : choisis un salon texte du serveur.');
  if (!channel.isTextBased()) throw new Error('Le salon choisi n\'est pas un salon texte.');

  let previous = getCallConfig(guild.id);

  // Heure quotidienne : champ heure, ou hammertime collé (<t:...:t>) converti en heure de Paris
  let autoTimeNorm = normalizeAutoTime(autoTime !== undefined ? autoTime : previous.autoTime);
  if (autoHammertime !== undefined && String(autoHammertime).trim()) {
    const fromHammertime = hammertimeToAutoTime(autoHammertime);
    if (!fromHammertime) throw new Error('Hammertime invalide : colle un code du type <t:1767225600:t> généré par un site hammertime, ou choisis l\'heure à la place.');
    autoTimeNorm = fromHammertime;
  }
  if ((autoTime !== undefined || autoEnabled !== undefined) && !autoTimeNorm) {
    throw new Error('Heure automatique invalide : choisis une heure précise (ex. 20:30).');
  }

  // Rôles à ping : uniquement ceux que le bot peut mentionner (sous son rôle le plus haut)
  const ping = pingRoleIds !== undefined || pingEveryone !== undefined
    ? await validatePingRoles(guild, pingRoleIds ?? previous.pingRoleIds ?? [], pingEveryone ?? previous.pingEveryone ?? false)
    : await validatePingRoles(guild, previous.pingRoleIds ?? [], previous.pingEveryone ?? false);

  // Un seul appel à la fois : quand on publie (manuellement ou en auto), l'ancien message est supprimé
  // (une copie de l'ancien appel est gardée dans l'historique du panel)
  if (previous.messageId) {
    archiveCall(guild.id, previous);
    const old = await fetchTrackedMessage(guild, previous).catch(() => null);
    if (old) {
      await old.delete().catch(() => null);
    } else if (previous.channelId) {
      // Repli : suppression directe par l'API via l'ID, même si le message n'a pas pu être relu
      const prevChannel = guild.channels.cache.get(previous.channelId) || await guild.channels.fetch(previous.channelId).catch(() => null);
      if (prevChannel && prevChannel.isTextBased()) await prevChannel.messages.delete(previous.messageId).catch(() => null);
    }
    // Recharger la config : sinon le cfg construit depuis "previous" écraserait
    // l'historique fraîchement archivé avec l'ancienne copie en mémoire.
    previous = getCallConfig(guild.id);
  }

  const cfg = {
    ...previous,
    active: true,
    closed: false,
    title: String(title || previous.title || '📋 Appel Presence').trim().slice(0, 256) || '📋 Appel Presence',
    description: String(description || previous.description || '').trim().slice(0, 1500),
    channelId: channel.id,
    messageId: '',
    startedAt: Date.now(),
    responses: {},
    lastError: null,
    pingRoleIds: ping.roleIds,
    pingEveryone: ping.everyone
  };
  cfg.autoTime = autoTimeNorm ? canonicalAutoTime(autoTimeNorm) : '20:00';
  if (autoEnabled !== undefined) cfg.autoEnabled = !!autoEnabled;

  await refreshMemberCache(guild); // liste « Pas encore répondu » complète dès la publication
  const mentionParts = [];
  if (ping.everyone) mentionParts.push('@everyone');
  for (const id of ping.roleIds) mentionParts.push(`<@&${id}>`);
  const message = await channel.send({
    content: mentionParts.join(' ') || undefined,
    embeds: [buildEmbed(guild, cfg)],
    components: [buildButtons(cfg)],
    // Discord interdit parse:["roles"] + liste roles explicite : on utilise la liste explicite seule
    allowedMentions: ping.everyone
      ? { parse: ['everyone'], roles: ping.roleIds }
      : ping.roleIds.length
        ? { parse: [], roles: ping.roleIds }
        : { parse: [] }
  });
  cfg.messageId = message.id;
  saveCall(guild.id, cfg);

  const warnings = [...ping.warnings];
  if (auto) cfg.lastAutoDate = parisDateKey(new Date());
  saveCall(guild.id, { lastAutoDate: cfg.lastAutoDate || previous.lastAutoDate || '' });
  return { messageId: message.id, channelId: channel.id, counts: countResponses(cfg.responses), warnings, pingRoleIds: ping.roleIds, pingEveryone: ping.everyone, autoTime: cfg.autoTime };
}

function countResponses(responses) {
  const counts = { present: 0, absent: 0, late: 0, total: 0 };
  for (const r of Object.values(responses || {})) {
    if (counts[r.status] !== undefined) counts[r.status]++;
    if (r.status) counts.total++;
  }
  return counts;
}

// ---------- Historique des appels (onglet 📜 du panel) ----------
const HISTORY_MAX = 50;
function snapshotCall(cfg) {
  const names = { present: [], absent: [], late: [] };
  for (const r of Object.values(cfg.responses || {})) {
    if (names[r.status]) names[r.status].push(r.username);
  }
  for (const key of Object.keys(names)) names[key].sort((a, b) => String(a).localeCompare(String(b)));
  return {
    messageId: cfg.messageId || '',
    title: cfg.title || '📋 Appel Presence',
    channelId: cfg.channelId || '',
    startedAt: cfg.startedAt || null,
    endedAt: Date.now(),
    closed: !!cfg.closed,
    counts: countResponses(cfg.responses),
    names
  };
}

// Archive une copie de l'appel dans l'historique (une seule fois par message,
// et seulement s'il a eu des réponses ou a été terminé — pas les appels vides)
function archiveCall(guildId, cfg) {
  if (!cfg || !cfg.messageId) return;
  const counts = countResponses(cfg.responses);
  if (counts.total === 0 && !cfg.closed) return;
  const current = getCallConfig(guildId);
  const history = Array.isArray(current.history) ? current.history : [];
  if (history.some(h => h.messageId === cfg.messageId)) return;
  saveCall(guildId, { history: [snapshotCall(cfg), ...history].slice(0, HISTORY_MAX) });
}

// Clic sur un bouton ✅ / ❌ / ⏳ du message d'appel
async function handleButton(interaction) {
  try {
    const status = CUSTOM_TO_STATUS[interaction.customId];
    if (!status || interaction.user?.bot) return;
    const guild = interaction.guild;
    if (!guild) return;
    const cfg = getCallConfig(guild.id);
    if (!cfg.messageId || interaction.message?.id !== cfg.messageId) return;

    if (!cfg.active || cfg.closed) {
      await interaction.reply({ content: '🔒 Cet appel est terminé, les réponses sont closes.', ephemeral: true }).catch(() => null);
      return;
    }

    // Nom affiché : surnom du serveur si dispo, sinon pseudo
    const member = guild.members.cache.get(interaction.user.id)
      || await guild.members.fetch(interaction.user.id).catch(() => null)
      || interaction.member;
    const responses = { ...(cfg.responses || {}) };
    responses[interaction.user.id] = {
      status,
      username: member?.displayName || interaction.user.username || 'Membre',
      at: Date.now()
    };
    // Une seule réponse par personne : ce clic écrase le précédent
    saveCall(guild.id, { responses, lastError: null });
    scheduleUpdate(guild);

    const meta = STATUS_META.find(m => m.key === status);
    await interaction.reply({
      content: `${meta.emoji} Merci ! Ta réponse : **${meta.label}**.\n💡 Tu peux changer d'avis en cliquant un autre bouton.`,
      ephemeral: true
    }).catch(() => null);
  } catch (e) {
    console.error('[PresenceCall] Erreur bouton:', e.message);
  }
}

// Bouton « Actualiser » du panel : re-render l'embed depuis les réponses enregistrées
// (les clics boutons sont déjà en base, rien à relire côté réactions)
async function reconcileCall(guild) {
  const cfg = getCallConfig(guild.id);
  if (!cfg.messageId) throw new Error('Aucun message d\'appel publié pour le moment.');
  const message = await fetchTrackedMessage(guild, cfg);
  if (!message) throw new Error('Message d\'appel introuvable dans Discord (supprimé ?) : republie un appel depuis le panel.');
  await updateCallMessage(guild);
  return { counts: countResponses(getCallConfig(guild.id).responses) };
}

async function closeCall(guild) {
  const cfg = getCallConfig(guild.id);
  saveCall(guild.id, { active: false, closed: true });
  archiveCall(guild.id, getCallConfig(guild.id)); // copie dans l'historique du panel
  await updateCallMessage(guild).catch(() => null);
  return { counts: countResponses(cfg.responses) };
}

async function resetCall(guild) {
  const cfg = getCallConfig(guild.id);
  if (!cfg.messageId) throw new Error('Aucun message d\'appel publié pour le moment.');
  const message = await fetchTrackedMessage(guild, cfg);
  if (!message) throw new Error('Message d\'appel introuvable dans Discord (supprimé ?) : republie un appel depuis le panel.');
  archiveCall(guild.id, cfg); // la manche précédente part dans l'historique avant remise à zéro
  saveCall(guild.id, { responses: {}, active: true, closed: false, startedAt: Date.now(), lastError: null });
  await updateCallMessage(guild).catch(() => null);
  return { counts: countResponses({}) };
}

async function deleteCallMessage(guild) {
  const cfg = getCallConfig(guild.id);
  archiveCall(guild.id, cfg); // garde une copie dans l'historique même si le message Discord est supprimé
  if (cfg.messageId) {
    const message = await fetchTrackedMessage(guild, cfg).catch(() => null);
    if (message) await message.delete().catch(() => null);
  }
  saveCall(guild.id, { active: false, closed: false, messageId: '', responses: {}, startedAt: null, lastError: null });
  return { ok: true };
}

function getCallStatus(guild) {
  const cfg = getCallConfig(guild.id);
  const responses = cfg.responses || {};
  const names = { present: [], absent: [], late: [] };
  for (const r of Object.values(responses)) {
    if (names[r.status]) names[r.status].push(r.username);
  }
  return {
    active: !!cfg.active,
    closed: !!cfg.closed,
    hasMessage: !!cfg.messageId,
    title: cfg.title || '📋 Appel Presence',
    description: cfg.description || '',
    channelId: cfg.channelId || '',
    messageId: cfg.messageId || '',
    startedAt: cfg.startedAt || null,
    autoEnabled: !!cfg.autoEnabled,
    autoTime: cfg.autoTime || '20:00',
    pingRoleIds: cfg.pingRoleIds || [],
    pingEveryone: !!cfg.pingEveryone,
    pingNames: [
      ...(cfg.pingEveryone ? ['@everyone'] : []),
      ...(cfg.pingRoleIds || []).map(id => guild?.roles.cache.get(id)?.name || id)
    ],
    lastError: cfg.lastError || null,
    counts: countResponses(responses),
    names,
    history: Array.isArray(cfg.history) ? cfg.history : []
  };
}

// ---------- Publication automatique quotidienne (heure Europe/Paris + hammertime) ----------
function parisWallParts(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', second: '2-digit',
    day: '2-digit', month: '2-digit', year: 'numeric', hourCycle: 'h23'
  }).formatToParts(date);
  const get = (type) => parts.find(p => p.type === type)?.value || '0';
  let hour = parseInt(get('hour'), 10);
  if (hour === 24) hour = 0;
  return {
    year: parseInt(get('year'), 10),
    month: parseInt(get('month'), 10),
    day: parseInt(get('day'), 10),
    hour,
    minute: parseInt(get('minute'), 10),
    second: parseInt(get('second'), 10)
  };
}

function pad2(n) { return String(n).padStart(2, '0'); }

function parisParts(date) {
  const p = parisWallParts(date);
  return {
    time: `${pad2(p.hour)}:${pad2(p.minute)}`,
    timeWithSeconds: `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`,
    dateKey: `${p.year}-${pad2(p.month)}-${pad2(p.day)}`,
    ...p
  };
}

function parisDateKey(date) {
  return parisParts(date).dateKey;
}

function normalizeAutoTime(value) {
  const m = String(value || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const hour = parseInt(m[1], 10), minute = parseInt(m[2], 10), second = m[3] ? parseInt(m[3], 10) : 0;
  if (hour > 23 || minute > 59 || second > 59) return null;
  return { hour, minute, second, secondsOfDay: hour * 3600 + minute * 60 + second };
}

function canonicalAutoTime(norm) {
  if (!norm) return '20:00';
  return norm.second ? `${pad2(norm.hour)}:${pad2(norm.minute)}:${pad2(norm.second)}` : `${pad2(norm.hour)}:${pad2(norm.minute)}`;
}

// "<t:1767225600:t>" (hammertime Discord) -> heure de Paris de ce timestamp
function parseHammertime(value) {
  const m = String(value || '').match(/<t:(\d{9,11})(?::[a-zA-Z])?>/);
  return m ? parseInt(m[1], 10) : null;
}

function hammertimeToAutoTime(value) {
  const unix = parseHammertime(value);
  if (!unix) return null;
  const p = parisWallParts(new Date(unix * 1000));
  return normalizeAutoTime(`${p.hour}:${pad2(p.minute)}:${pad2(p.second)}`);
}

function parisWallTimeToUnix(wallDate, norm) {
  let guess = Date.UTC(wallDate.year, wallDate.month - 1, wallDate.day, norm.hour, norm.minute, norm.second);
  for (let i = 0; i < 2; i++) {
    const p = parisWallParts(new Date(guess));
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess = Date.UTC(wallDate.year, wallDate.month - 1, wallDate.day, norm.hour, norm.minute, norm.second) - (asUtc - guess);
  }
  return Math.floor(guess / 1000);
}

// Prochain passage quotidien programmé (aujourd'hui ou demain) en timestamp hammertime
function nextScheduledUnix(cfg, refDate = new Date()) {
  const norm = normalizeAutoTime(cfg.autoTime);
  const refUnix = Math.floor(refDate.getTime() / 1000);
  if (!norm) return refUnix;
  const today = parisWallParts(refDate);
  let candidate = parisWallTimeToUnix(today, norm);
  if (candidate < refUnix - 600) {
    const tomorrow = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
    candidate = parisWallTimeToUnix({
      year: tomorrow.getUTCFullYear(), month: tomorrow.getUTCMonth() + 1, day: tomorrow.getUTCDate()
    }, norm);
  }
  return candidate;
}

// Valide les rôles à ping : seuls ceux sous le rôle le plus haut du bot peuvent être mentionnés
async function validatePingRoles(guild, roleIds, pingEveryone) {
  const botHighest = guild.members.me?.roles.highest.position ?? 0;
  const warnings = [];
  const valid = [];
  const unique = [...new Set((Array.isArray(roleIds) ? roleIds : []).map(String))].slice(0, 50);
  for (const id of unique) {
    if (!/^\d{17,20}$/.test(id)) continue;
    const role = guild.roles.cache.get(id) || await guild.roles.fetch(id).catch(() => null);
    if (!role) { warnings.push(id); continue; }
    if (role.managed || role.id === guild.id || role.position >= botHighest) { warnings.push(role.name); continue; }
    valid.push(id);
  }
  let everyone = false;
  if (pingEveryone) {
    const canEveryone = guild.members.me?.permissions.has(PermissionFlagsBits.MentionEveryone);
    if (canEveryone) everyone = true;
    else warnings.push('@everyone');
  }
  return { roleIds: valid, everyone, warnings };
}

async function checkAutoPublish(client) {
  const p = parisWallParts(new Date());
  const nowSecOfDay = p.hour * 3600 + p.minute * 60 + p.second;
  const dateKey = `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
  for (const guild of client.guilds.cache.values()) {
    const cfg = getCallConfig(guild.id);
    if (!cfg.autoEnabled || !cfg.channelId) continue;
    const norm = normalizeAutoTime(cfg.autoTime);
    if (!norm) continue;
    // Fenêtre de 10 minutes après l'heure prévue : rattrape un redémarrage juste après l'heure,
    // sans publier en pleine nuit si le bot était éteint toute la journée.
    const diff = nowSecOfDay - norm.secondsOfDay;
    if (diff < 0 || diff > 600) continue;
    if (cfg.lastAutoDate === dateKey) continue;
    try {
      await publishCall(guild, {
        title: cfg.title,
        description: cfg.description,
        channelId: cfg.channelId,
        autoTime: cfg.autoTime,
        autoEnabled: true,
        pingRoleIds: cfg.pingRoleIds || [],
        pingEveryone: !!cfg.pingEveryone,
        auto: true,
        actor: 'Publication automatique'
      });
      console.log(`[PresenceCall] Appel automatique publié sur ${guild.name} à ${pad2(p.hour)}:${pad2(p.minute)}`);
    } catch (e) {
      console.error('[PresenceCall] Publication automatique échouée:', guild.name, e.message);
      saveCall(guild.id, { lastAutoDate: dateKey, lastError: `Publication automatique échouée : ${String(e.message).split('\n')[0].slice(0, 200)}` });
    }
  }
}

// Nettoyage à 12h : un message d'appel vieux de plus de 12 heures est supprimé
// automatiquement (une copie reste dans l'historique du panel), pour faire
// place au nouvel appel.
const CALL_TTL_MS = 12 * 60 * 60 * 1000;
async function cleanupExpired(client) {
  const now = Date.now();
  for (const guild of client.guilds.cache.values()) {
    const cfg = getCallConfig(guild.id);
    if (!cfg.messageId || !cfg.startedAt) continue;
    if (now - cfg.startedAt < CALL_TTL_MS) continue;
    try {
      archiveCall(guild.id, cfg);
      const message = await fetchTrackedMessage(guild, cfg).catch(() => null);
      if (message) {
        await message.delete().catch(() => null);
      } else if (cfg.channelId) {
        const channel = guild.channels.cache.get(cfg.channelId) || await guild.channels.fetch(cfg.channelId).catch(() => null);
        if (channel && channel.isTextBased()) await channel.messages.delete(cfg.messageId).catch(() => null);
      }
      saveCall(guild.id, { active: false, closed: false, messageId: '', startedAt: null, lastError: null });
      console.log(`[PresenceCall] Ancien appel supprimé (12h) sur ${guild.name}, copie gardée dans l'historique`);
    } catch (e) {
      console.error('[PresenceCall] Nettoyage 12h échoué:', guild.name, e.message);
    }
  }
}

function startAttendanceLoop(client) {
  if (loopStarted) return;
  loopStarted = true;
  console.log('[PresenceCall] ✅ Boutons d\'appel + publication automatique + nettoyage 12h activés');
  setInterval(() => {
    checkAutoPublish(client).catch(e => console.error('[PresenceCall] Erreur boucle auto:', e.message));
    cleanupExpired(client).catch(e => console.error('[PresenceCall] Erreur nettoyage 12h:', e.message));
  }, 20000);
}

module.exports = {
  STATUS_TO_EMOJI,
  CUSTOM_TO_STATUS,
  buildEmbed,
  buildButtons,
  publishCall,
  updateCallMessage,
  handleButton,
  refreshMemberCache,
  reconcileCall,
  closeCall,
  resetCall,
  deleteCallMessage,
  getCallStatus,
  archiveCall,
  cleanupExpired,
  CALL_TTL_MS,
  startAttendanceLoop,
  validatePingRoles,
  normalizeAutoTime,
  canonicalAutoTime,
  parseHammertime,
  hammertimeToAutoTime,
  nextScheduledUnix,
  _internal: { countResponses, parisParts, parisWallParts }
};
