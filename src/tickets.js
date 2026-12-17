const { EmbedBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType } = require('discord.js');
const db = require('./db');

// Système de tickets de recrutement :
// - Un message épinglé dans un salon choisi (embed + gros bouton « 📩 Nous rejoindre »)
// - Au clic : un salon privé est créé dans la catégorie 🎫 TICKETS OUVERTS
// - Bouton « 🔒 Fermer » dans le ticket : transcription des messages conservée
//   dans l'historique du panel, puis le salon est supprimé de Discord.

const OPEN_CUSTOM_ID = 'ticket_open';
const CLOSE_CUSTOM_ID = 'ticket_close';
const CATEGORY_NAME = '🎫 TICKETS OUVERTS';
const HISTORY_MAX = 30;
const TRANSCRIPT_MAX = 100;

function getTicketsConfig(guildId) {
  const cfg = db.getGuildConfig(guildId);
  return cfg.tickets || {};
}

function saveTickets(guildId, patch) {
  return db.updateGuildConfig(guildId, { tickets: patch });
}

function parseColor(raw, fallback = 0x5865F2) {
  const s = String(raw || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(s)) return parseInt(s, 16);
  if (typeof raw === 'number') return raw || fallback;
  return fallback;
}

function slugify(text) {
  return String(text || 'membre')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 24) || 'membre';
}

function openButton(label) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(OPEN_CUSTOM_ID)
      .setLabel(String(label || '📩 Nous rejoindre').slice(0, 80) || '📩 Nous rejoindre')
      .setStyle(ButtonStyle.Success)
  );
}

function closeButtonRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(CLOSE_CUSTOM_ID)
      .setLabel('🔒 Fermer le ticket')
      .setStyle(ButtonStyle.Danger)
  );
}

function buildPanelEmbed(cfg) {
  return new EmbedBuilder()
    .setColor(parseColor(cfg.color))
    .setTitle(String(cfg.title || '🎫 Rejoindre le club').slice(0, 256))
    .setDescription(String(cfg.description || '').slice(0, 4000))
    .setFooter({ text: 'Clique sur le bouton pour ouvrir un ticket privé avec le staff.' });
}

async function fetchTextChannel(guild, channelId) {
  if (!channelId) return null;
  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return null;
  return channel;
}

async function fetchPanelMessage(guild, cfg) {
  const channel = await fetchTextChannel(guild, cfg.channelId);
  if (!channel || !cfg.messageId) return null;
  return channel.messages.fetch({ message: cfg.messageId, force: true }).catch(() => null);
}

// Catégorie Discord des tickets ouverts : créée au besoin, jamais recréée en double
async function ensureTicketCategory(guild, actor = 'Système') {
  const cfg = getTicketsConfig(guild.id);
  let category = cfg.categoryId ? (guild.channels.cache.get(cfg.categoryId) || await guild.channels.fetch(cfg.categoryId).catch(() => null)) : null;
  if (category && category.type !== ChannelType.GuildCategory) category = null;
  if (!category) {
    // Repli : une catégorie portant déjà notre nom (créée à la main) est réutilisée
    category = guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name === CATEGORY_NAME) || null;
  }
  if (!category) {
    const botId = guild.members.me?.id || guild.client.user?.id;
    category = await guild.channels.create({
      name: CATEGORY_NAME,
      type: ChannelType.GuildCategory,
      permissionOverwrites: [
        { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
        ...(botId ? [{ id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels] }] : [])
      ],
      reason: `Catégorie tickets (par ${actor})`
    });
  }
  if (cfg.categoryId !== category.id) saveTickets(guild.id, { categoryId: category.id });
  return category;
}

// Publie (ou remplace) le message avec le bouton dans le salon choisi
async function publishTicketMessage(guild, { title, description, color, buttonLabel, channelId, actor = 'Système' } = {}) {
  const channel = await fetchTextChannel(guild, channelId);
  if (!channel) throw new Error('Salon de destination introuvable : choisis un salon texte du serveur.');

  const previous = getTicketsConfig(guild.id);
  if (previous.messageId) {
    const old = await fetchPanelMessage(guild, previous).catch(() => null);
    if (old) await old.delete().catch(() => null);
  }

  await ensureTicketCategory(guild, actor);

  const cfg = {
    title: String(title ?? previous.title ?? '🎫 Rejoindre le club').trim().slice(0, 256) || '🎫 Rejoindre le club',
    description: String(description ?? previous.description ?? '').trim().slice(0, 4000),
    color: color !== undefined ? String(color) : (previous.color || '#5865F2'),
    buttonLabel: String(buttonLabel ?? previous.buttonLabel ?? '📩 Nous rejoindre').trim().slice(0, 80) || '📩 Nous rejoindre',
    channelId: channel.id,
    lastError: null
  };

  const message = await channel.send({ embeds: [buildPanelEmbed(cfg)], components: [openButton(cfg.buttonLabel)] });
  saveTickets(guild.id, { ...cfg, messageId: message.id });
  return { messageId: message.id, channelId: channel.id, categoryId: getTicketsConfig(guild.id).categoryId || '' };
}

// Enregistre les réglages et met à jour le message déjà publié sur place (sans le republier)
async function updateTicketSettings(guild, { title, description, color, buttonLabel, channelId } = {}) {
  const previous = getTicketsConfig(guild.id);
  const patch = { lastError: null };
  if (title !== undefined) patch.title = String(title).trim().slice(0, 256) || '🎫 Rejoindre le club';
  if (description !== undefined) patch.description = String(description).trim().slice(0, 4000);
  if (color !== undefined) {
    if (!/^#[0-9a-fA-F]{6}$/.test(String(color).trim())) throw new Error('Couleur invalide (format #RRGGBB attendu).');
    patch.color = String(color).trim();
  }
  if (buttonLabel !== undefined) patch.buttonLabel = String(buttonLabel).trim().slice(0, 80) || '📩 Nous rejoindre';
  let targetChannelId = previous.channelId;
  if (channelId !== undefined && String(channelId) && String(channelId) !== previous.channelId) {
    const ch = await fetchTextChannel(guild, channelId);
    if (!ch) throw new Error('Salon de destination introuvable : choisis un salon texte du serveur.');
    targetChannelId = ch.id;
    patch.channelId = ch.id;
  }
  // Message existant relu AVANT sauvegarde (important si le salon change)
  const existingMessage = previous.messageId ? await fetchPanelMessage(guild, previous).catch(() => null) : null;
  const channelChanged = targetChannelId !== previous.channelId;

  saveTickets(guild.id, patch);
  const cfg = getTicketsConfig(guild.id);
  if (!previous.messageId) return { updatedMessage: false };

  if (channelChanged) {
    // Le message change de salon : on supprime l'ancien et on republie dans le nouveau
    if (existingMessage) await existingMessage.delete().catch(() => null);
    const r = await publishTicketMessage(guild, { ...cfg, channelId: targetChannelId, actor: 'Panel' });
    return { updatedMessage: true, ...r };
  }
  if (!existingMessage) {
    saveTickets(guild.id, { lastError: 'Message du panel introuvable dans Discord (déplacé ou supprimé ?) : republie-le depuis le panel.' });
    return { updatedMessage: false };
  }
  await existingMessage.edit({ embeds: [buildPanelEmbed(cfg)], components: [openButton(cfg.buttonLabel)] });
  return { updatedMessage: true };
}

async function deletePanelMessage(guild) {
  const cfg = getTicketsConfig(guild.id);
  if (cfg.messageId) {
    const message = await fetchPanelMessage(guild, cfg).catch(() => null);
    if (message) await message.delete().catch(() => null);
  }
  saveTickets(guild.id, { messageId: '', lastError: null });
  return { ok: true };
}

// Répond à l'interaction en tenant compte d'un éventuel deferReply déjà fait
async function replyTicket(interaction, payload) {
  if (interaction.deferred || interaction.replied) {
    // ephemeral déjà choisi au defer : on ne renvoie pas le flag ephemeral ici
    const { ephemeral, ...rest } = payload || {};
    return interaction.editReply(rest).catch(() => null);
  }
  return interaction.reply(payload).catch(() => null);
}

async function openTicket(guild, interaction, actorName) {
  const cfg = getTicketsConfig(guild.id);
  const openTickets = { ...(cfg.openTickets || {}) };
  const existing = Object.entries(openTickets).find(([, t]) => t.openerId === interaction.user.id);
  if (existing) {
    await replyTicket(interaction, { content: `🎫 Tu as déjà un ticket ouvert : <#${existing[0]}>`, ephemeral: true });
    return { alreadyOpen: existing[0] };
  }
  const category = await ensureTicketCategory(guild, actorName);
  const number = (cfg.counter || 0) + 1;
  const member = guild.members.cache.get(interaction.user.id) || await guild.members.fetch(interaction.user.id).catch(() => null) || interaction.member;
  const displayName = member?.displayName || interaction.user.username || 'Membre';
  const botId = guild.members.me?.id || guild.client.user?.id;
  const channelName = `ticket-${String(number).padStart(3, '0')}-${slugify(displayName)}`;
  const channel = await guild.channels.create({
    name: channelName,
    type: ChannelType.GuildText,
    parent: category.id,
    topic: `Ticket #${number} de ${displayName} — recrutement club`,
    permissionOverwrites: [
      { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles] },
      ...(botId ? [{ id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageMessages] }] : [])
    ],
    reason: `Ticket #${number} ouvert par ${interaction.user.username} via le bouton`
  });

  openTickets[channel.id] = {
    number,
    openerId: interaction.user.id,
    openerName: displayName,
    openerTag: interaction.user.tag || interaction.user.username,
    channelName: channel.name,
    createdAt: Date.now()
  };
  saveTickets(guild.id, { openTickets, counter: number, lastError: null });

  const embed = new EmbedBuilder()
    .setColor(parseColor(cfg.color))
    .setTitle(`🎫 Ticket #${String(number).padStart(3, '0')} — ${displayName}`)
    .setDescription(
      `Bienvenue <@${interaction.user.id}> ! 👋\n\n` +
      `Ce salon est privé : seuls toi et le staff peuvent le voir.\n` +
      `Présente-toi : qui es-tu, ton expérience, pourquoi tu veux rejoindre le club ?\n\n` +
      `Quand tu auras fini, clique sur 🔒 Fermer le ticket.`
    )
    .setTimestamp();
  await channel.send({ content: `<@${interaction.user.id}>`, embeds: [embed], components: [closeButtonRow()], allowedMentions: { parse: [], users: [interaction.user.id] } })
    .catch(e => console.error('[Tickets] Message d’accueil non envoyé:', e.message));

  await replyTicket(interaction, { content: `🎫 Ton ticket est ouvert : <#${channel.id}>`, ephemeral: true });
  return { channelId: channel.id, number };
}

async function buildTranscript(channel) {
  const messages = await channel.messages.fetch({ limit: TRANSCRIPT_MAX }).catch(() => null);
  if (!messages) return [];
  const chronological = [...messages.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  const transcript = [];
  for (const m of chronological) {
    const content = String(m.content || '').trim();
    const attachments = [...(m.attachments?.values() || [])].map(a => a.url);
    // On garde les messages avec du texte ou des pièces jointes (les embeds/boutons du bot vides sont ignorés)
    if (!content && !attachments.length) continue;
    // Message d'accueil du bot (<@membre> + embed) : pas une vraie conversation, on l'exclut
    // (discord.js v14 : embeds est un tableau -> .length, pas .size)
    const embedCount = m.embeds?.length ?? m.embeds?.size ?? 0;
    if (m.author?.bot && embedCount > 0 && /^<@\d+>$/.test(content)) continue;
    transcript.push({
      author: m.member?.displayName || m.author?.username || 'Inconnu',
      authorId: m.author?.id || '',
      at: m.createdTimestamp || Date.now(),
      content: content.slice(0, 800),
      attachments
    });
  }
  return transcript.slice(-TRANSCRIPT_MAX);
}

async function closeTicketChannel(guild, channelId, closedByName, { deleteDelayMs = 5000 } = {}) {
  const cfg = getTicketsConfig(guild.id);
  const entry = (cfg.openTickets || {})[channelId];
  if (!entry) throw new Error('Ticket introuvable ou déjà fermé.');
  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!channel) throw new Error('Salon du ticket introuvable dans Discord (déjà supprimé ?).');

  const transcript = await buildTranscript(channel).catch(() => []);
  const snapshot = {
    channelId,
    number: entry.number || 0,
    channelName: entry.channelName || channel.name,
    openerId: entry.openerId || '',
    openerName: entry.openerName || 'Membre',
    openerTag: entry.openerTag || '',
    createdAt: entry.createdAt || null,
    closedAt: Date.now(),
    closedBy: closedByName || 'Système',
    transcript
  };

  const history = [snapshot, ...(Array.isArray(cfg.history) ? cfg.history : [])].slice(0, HISTORY_MAX);
  const openTickets = { ...(cfg.openTickets || {}) };
  delete openTickets[channelId];
  saveTickets(guild.id, { history, openTickets });

  const embed = new EmbedBuilder()
    .setColor(0xED4245)
    .setTitle('🔒 Ticket fermé')
    .setDescription(`Ce ticket est fermé par **${closedByName}**.\nLa transcription est conservée dans l'historique du panel web.\nCe salon va être supprimé.`)
    .setTimestamp();
  await channel.send({ embeds: [embed] }).catch(() => null);

  if (deleteDelayMs !== null && deleteDelayMs !== undefined) {
    setTimeout(() => { channel.delete('Ticket fermé via le panel/bouton').catch(() => null); }, Math.max(0, deleteDelayMs));
  }
  return snapshot;
}

// --- Conversation en direct dans le panel ---
// Lit les messages récents d'un ticket OUVERT (pour l'affichage dans le panel)
async function fetchTicketMessages(guild, channelId, limit = 50) {
  const cfg = getTicketsConfig(guild.id);
  const entry = (cfg.openTickets || {})[channelId];
  if (!entry) throw new Error('Ticket introuvable ou déjà fermé.');
  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) throw new Error('Salon du ticket introuvable dans Discord (déjà supprimé ?).');

  const messages = await channel.messages.fetch({ limit: Math.min(Math.max(limit, 1), 100) }).catch(() => null);
  if (!messages) throw new Error('Impossible de lire les messages du salon du ticket.');
  const chronological = [...messages.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp);

  const out = [];
  for (const m of chronological) {
    const content = String(m.content || '').trim();
    const attachments = [...(m.attachments?.values() || [])].map(a => ({ name: a.name || 'pièce jointe', url: a.url }));
    if (!content && !attachments.length) continue;
    // Message d'accueil du bot (<@membre> + embed) : on l'exclut, ce n'est pas la conversation
    const embedCount = m.embeds?.length ?? m.embeds?.size ?? 0;
    if (m.author?.bot && embedCount > 0 && /^<@\d+>$/.test(content)) continue;
    out.push({
      id: m.id,
      author: m.member?.displayName || m.author?.username || 'Inconnu',
      authorId: m.author?.id || '',
      isBot: !!m.author?.bot,
      at: m.createdTimestamp || Date.now(),
      content: content.slice(0, 2000),
      attachments
    });
  }
  return {
    ticket: {
      channelId,
      number: entry.number || 0,
      openerId: entry.openerId || '',
      openerName: entry.openerName || 'Membre',
      openerTag: entry.openerTag || '',
      channelName: channel.name,
      createdAt: entry.createdAt || null
    },
    messages: out
  };
}

// Envoie un message du panel dans le salon du ticket (publié par le bot, sans ping)
async function sendTicketMessage(guild, channelId, rawContent) {
  const content = String(rawContent || '').trim().slice(0, 2000);
  if (!content) throw new Error('Écris un message avant de l’envoyer.');
  const cfg = getTicketsConfig(guild.id);
  const entry = (cfg.openTickets || {})[channelId];
  if (!entry) throw new Error('Ticket introuvable ou déjà fermé.');
  const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) throw new Error('Salon du ticket introuvable dans Discord (déjà supprimé ?).');

  const sent = await channel.send({ content, allowedMentions: { parse: [] } });
  return {
    id: sent.id,
    number: entry.number || 0,
    channelName: channel.name,
    content: sent.content || content,
    at: sent.createdTimestamp || Date.now()
  };
}

function canCloseTicket(guild, interaction, channelId) {
  const cfg = getTicketsConfig(guild.id);
  const entry = (cfg.openTickets || {})[channelId];
  if (!entry) return false;
  if (interaction.user.id === entry.openerId) return true;
  if (interaction.user.id === guild.ownerId) return true;
  const member = guild.members.cache.get(interaction.user.id) || interaction.member;
  return !!(member?.permissions?.has(PermissionFlagsBits.ManageChannels) || member?.permissions?.has(PermissionFlagsBits.ManageMessages));
}

async function handleButton(interaction) {
  try {
    if (!interaction.guild || !interaction.user || interaction.user.bot) return;
    const guild = interaction.guild;
    const cfg = getTicketsConfig(guild.id);

    if (interaction.customId === OPEN_CUSTOM_ID) {
      if (!cfg.messageId || interaction.message?.id !== cfg.messageId) return;
      // Réponse immédiate (Discord donne ~3 s) : on diffère, la création du salon peut prendre plus longtemps
      await interaction.deferReply?.({ ephemeral: true }).catch(() => null);
      await openTicket(guild, interaction, interaction.user.username);
      return;
    }

    if (interaction.customId === CLOSE_CUSTOM_ID) {
      const channelId = interaction.channelId || interaction.channel?.id;
      if (!channelId || !(cfg.openTickets || {})[channelId]) return;
      if (!canCloseTicket(guild, interaction, channelId)) {
        await interaction.reply({ content: '🔒 Seul le créateur du ticket ou le staff peut le fermer.', ephemeral: true }).catch(() => null);
        return;
      }
      await interaction.deferReply?.({ ephemeral: true }).catch(() => null);
      const member = guild.members.cache.get(interaction.user.id) || interaction.member;
      const closedBy = member?.displayName || interaction.user.username;
      const snapshot = await closeTicketChannel(guild, channelId, closedBy, { deleteDelayMs: 5000 });
      db.addLog(guild.id, 'serveur', interaction.user.tag || interaction.user.username, `Ticket #${snapshot.number} fermé`, `${snapshot.channelName} (${snapshot.transcript.length} message(s) dans la transcription)`);
      await replyTicket(interaction, { content: '🔒 Ticket fermé. La transcription est dans l’historique du panel. Le salon sera supprimé dans quelques secondes.', ephemeral: true });
    }
  } catch (e) {
    console.error('[Tickets] Erreur bouton:', e.message);
    await replyTicket(interaction, { content: `❌ Erreur ticket : ${String(e.message).split('\n')[0]}`, ephemeral: true }).catch(() => null);
  }
}

function getTicketsStatus(guild) {
  const cfg = getTicketsConfig(guild.id);
  const category = cfg.categoryId ? guild.channels.cache.get(cfg.categoryId) : null;
  const openTickets = Object.entries(cfg.openTickets || {}).map(([channelId, t]) => ({
    channelId,
    number: t.number || 0,
    openerId: t.openerId || '',
    openerName: t.openerName || 'Membre',
    openerTag: t.openerTag || '',
    channelName: guild.channels.cache.get(channelId)?.name || t.channelName || channelId,
    channelExists: guild.channels.cache.has(channelId),
    createdAt: t.createdAt || null
  })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return {
    hasMessage: !!cfg.messageId,
    title: cfg.title || '🎫 Rejoindre le club',
    description: cfg.description || '',
    color: cfg.color || '#5865F2',
    buttonLabel: cfg.buttonLabel || '📩 Nous rejoindre',
    channelId: cfg.channelId || '',
    messageId: cfg.messageId || '',
    categoryId: cfg.categoryId || '',
    categoryName: category?.name || (cfg.categoryId ? 'catégorie introuvable' : ''),
    counter: cfg.counter || 0,
    openTickets,
    history: Array.isArray(cfg.history) ? cfg.history : [],
    lastError: cfg.lastError || null
  };
}

module.exports = {
  OPEN_CUSTOM_ID,
  CLOSE_CUSTOM_ID,
  CATEGORY_NAME,
  buildPanelEmbed,
  publishTicketMessage,
  updateTicketSettings,
  deletePanelMessage,
  ensureTicketCategory,
  openTicket,
  closeTicketChannel,
  fetchTicketMessages,
  sendTicketMessage,
  buildTranscript,
  handleButton,
  getTicketsStatus,
  _internal: { parseColor, slugify }
};
