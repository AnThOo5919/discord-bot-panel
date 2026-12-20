const { Client, GatewayIntentBits, Collection, EmbedBuilder, PermissionFlagsBits, ActivityType, REST, Routes } = require('discord.js');
const { slashCommands, ALL_COMMAND_NAMES } = require('./commands');
const db = require('./db');
const voice = require('./voice');
const presence = require('./presence');
const attendance = require('./attendance');
const tickets = require('./tickets');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,      // ⚠️ à activer dans le Developer Portal
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,    // ⚠️ à activer dans le Developer Portal
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildVoiceStates   // ⚠️ à activer dans le Developer Portal (voir qui est dans les vocaux)
  ]
});

client.startedAt = Date.now();

// Suivi anti-spam : userId -> [timestamps]
const spamTracker = new Map();

function fillTemplate(text, { member, guild, user } = {}) {
  if (!text) return '';
  return text
    .replaceAll('{member}', member ? `${member}` : '')
    .replaceAll('{memberName}', member?.user?.username || user?.username || '?')
    .replaceAll('{guild}', guild?.name || '?')
    .replaceAll('{count}', String(guild?.memberCount ?? '?'));
}

async function sendToChannel(guild, channelId, content) {
  if (!channelId) return false;
  try {
    const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return false;
    await channel.send(content);
    return true;
  } catch (e) {
    console.error('[Bot] Envoi salon impossible:', e.message);
    return false;
  }
}

async function logToGuild(guild, embed) {
  const cfg = db.getGuildConfig(guild.id);
  if (cfg.logs.enabled && cfg.logs.channelId) {
    await sendToChannel(guild, cfg.logs.channelId, { embeds: [embed] });
  }
}

async function registerCommands() {
  const token = process.env.DISCORD_TOKEN;
  const clientId = process.env.CLIENT_ID;
  if (!token || !clientId || clientId.includes('1234')) return;
  try {
    const rest = new REST({ version: '10' }).setToken(token);
    console.log('[Bot] Enregistrement des commandes slash...');
    await rest.put(Routes.applicationCommands(clientId), { body: slashCommands.map(c => c.toJSON()) });
    console.log('[Bot] ✅ Commandes slash enregistrées.');
  } catch (e) {
    console.error('[Bot] Erreur enregistrement commandes:', e.message);
  }
}

// ---------- Helpers modération ----------
function canModerate(interactionOrMember, targetMember) {
  // Le bot ne peut modérer que les membres sous son rôle, et jamais le proprio du serveur
  if (!targetMember) return true;
  if (targetMember.id === interactionOrMember.guild.ownerId) return false;
  const botMember = interactionOrMember.guild.members.me;
  if (!botMember) return true;
  return targetMember.roles.highest.position < botMember.roles.highest.position;
}

// ---------- Événements ----------
client.once('ready', async () => {
  console.log(`[Bot] ✅ Connecté en tant que ${client.user.tag} sur ${client.guilds.cache.size} serveur(s)`);
  if (process.env.REGISTER_COMMANDS === 'true') await registerCommands();

  const activities = [
    { name: '/help • Panel web en ligne 🌐', type: ActivityType.Watching },
    { name: `${client.guilds.cache.size} serveur(s)`, type: ActivityType.Watching }
  ];
  let i = 0;
  const setStatus = () => client.user.setActivity(activities[i++ % activities.length]);
  setStatus();
  setInterval(setStatus, 30000);

  // Catégorie Presence : mise à jour auto des compteurs toutes les 10 minutes
  presence.startPresenceLoop(client);
  // Appel Presence : réactions + publication quotidienne automatique
  attendance.startAttendanceLoop(client);
});

client.on('guildMemberAdd', async (member) => {
  const cfg = db.getGuildConfig(member.guild.id);
  db.bumpStat(member.guild.id, 'joins');

  if (cfg.autoroleId) {
    const role = member.guild.roles.cache.get(cfg.autoroleId);
    if (role && role.position < member.guild.members.me.roles.highest.position) {
      await member.roles.add(role).catch(() => null);
    }
  }
  if (cfg.welcome.enabled && cfg.welcome.channelId) {
    const msg = fillTemplate(cfg.welcome.message, { member, guild: member.guild });
    await sendToChannel(member.guild, cfg.welcome.channelId, msg);
  }
  db.addLog(member.guild.id, 'join', member.user.tag, 'Membre rejoint', '');
  await logToGuild(member.guild, new EmbedBuilder()
    .setColor(0x57F287).setTitle('👋 Nouveau membre')
    .setDescription(`${member} (${member.user.tag}) a rejoint. Total: ${member.guild.memberCount}`)
    .setTimestamp());
});

client.on('guildMemberRemove', async (member) => {
  const cfg = db.getGuildConfig(member.guild.id);
  db.bumpStat(member.guild.id, 'leaves');
  if (cfg.leave.enabled && cfg.leave.channelId) {
    const msg = fillTemplate(cfg.leave.message, { member, guild: member.guild });
    await sendToChannel(member.guild, cfg.leave.channelId, msg);
  }
  db.addLog(member.guild.id, 'leave', member.user?.tag || member.id, 'Membre parti', '');
});

client.on('guildMemberKick', async (member, user) => {
  // Note: discord.js émet aussi guildMemberRemove, les deux sont journalisés
});

// ---------- Salons vocaux : qui entre / sort / bouge ----------
client.on('voiceStateUpdate', async (oldState, newState) => {
  const guild = newState.guild;
  if (!guild) return;
  if (oldState.channelId === newState.channelId) return; // mute / deafen / vidéo : pas un changement de salon

  const member = newState.member;
  if (!member || member.user.bot) return; // on ne journalise que les humains

  const oldName = oldState.channelId ? (guild.channels.cache.get(oldState.channelId)?.name || 'salon vocal') : null;
  const newName = newState.channelId ? (newState.channel?.name || guild.channels.cache.get(newState.channelId)?.name || 'salon vocal') : null;
  let action = null;
  let details = '';
  if (!oldState.channelId && newState.channelId) { action = 'Entrée en vocal'; details = newName; }
  else if (oldState.channelId && !newState.channelId) { action = 'Sortie de vocal'; details = oldName; }
  else if (oldState.channelId && newState.channelId) { action = 'A changé de vocal'; details = `${oldName} → ${newName}`; }
  if (!action) return;

  db.addLog(guild.id, 'vocal', member.user.tag, action, details);
  await logToGuild(guild, new EmbedBuilder()
    .setColor(0xEB459E)
    .setTitle(`🎙️ ${action.replace('Entrée en vocal', 'Entrée dans un salon vocal').replace('Sortie de vocal', 'Sortie d\'un salon vocal')}`)
    .setDescription(`${member} — **${details}**`)
    .setTimestamp());
});

// ---------- Helper vocal pour les commandes ----------
function resolveVoiceChannel(interaction) {
  const specified = interaction.options.getChannel('salon');
  if (specified) return specified;
  const status = voice.getVoiceStatus(interaction.guild);
  if (status.connected && status.channelId) {
    const ch = interaction.guild.channels.cache.get(status.channelId);
    if (ch) return ch;
  }
  return interaction.member?.voice?.channel || null;
}

// ---------- Automod + commandes préfixe ----------
client.on('messageCreate', async (message) => {
  if (!message.guild || message.author.bot) return;
  const cfg = db.getGuildConfig(message.guild.id);

  // --- AUTOMOD ---
  if (cfg.automod.enabled && !message.member.permissions.has(PermissionFlagsBits.Administrator)) {
    const contentLower = message.content.toLowerCase();
    const badHit = (cfg.automod.badWords || []).find(w => w && contentLower.includes(String(w).toLowerCase()));

    // Anti-caps
    let capsHit = false;
    if (cfg.automod.antiCapsEnabled && message.content.length > 10) {
      const letters = message.content.replace(/[^a-zA-ZÀ-ÿ]/g, '');
      if (letters.length > 0) {
        const caps = letters.replace(/[^A-ZÀ-Ý]/g, '').length;
        capsHit = (caps / letters.length) * 100 >= (cfg.automod.capsPercent || 70);
      }
    }

    // Anti-spam
    let spamHit = false;
    if (cfg.automod.antiSpamEnabled) {
      const now = Date.now();
      const windowMs = (cfg.automod.antiSpamWindowSec || 5) * 1000;
      const key = `${message.guild.id}:${message.author.id}`;
      const arr = (spamTracker.get(key) || []).filter(t => now - t < windowMs);
      arr.push(now);
      spamTracker.set(key, arr);
      spamHit = arr.length > (cfg.automod.antiSpamLimit || 5);
    }

    if (badHit || capsHit || spamHit) {
      await message.delete().catch(() => null);
      const reason = badHit ? `Mot interdit: "${badHit}"` : capsHit ? 'Trop de majuscules' : 'Anti-spam';
      db.addLog(message.guild.id, 'automod', message.author.tag, 'Message supprimé', reason);
      const warn = await message.channel.send(`⚠️ ${message.author}, ton message a été supprimé (${reason}).`).catch(() => null);
      if (warn) setTimeout(() => warn.delete().catch(() => null), 4000);
      if (spamHit) {
        // mute auto 1 minute si spam répété
        await message.member.timeout(60_000, 'Anti-spam auto').catch(() => null);
        db.bumpStat(message.guild.id, 'moderations');
      }
      return;
    }
  }

  // --- COMMANDES PRÉFIXE ---
  const prefix = cfg.prefix || '!';
  if (!message.content.startsWith(prefix)) return;
  const args = message.content.slice(prefix.length).trim().split(/\s+/);
  const cmd = (args.shift() || '').toLowerCase();
  if (!cmd) return;

  const prefixMap = { ping: 'ping', help: 'help', aide: 'help', serverinfo: 'serverinfo', sni: 'serverinfo', userinfo: 'userinfo', ui: 'userinfo', clear: 'clear', purge: 'clear' };
  const name = prefixMap[cmd];
  if (!name) return;
  if ((cfg.disabledCommands || []).includes(name)) {
    return message.reply('❌ Cette commande est désactivée sur ce serveur (panel web).').catch(() => null);
  }
  db.bumpStat(message.guild.id, 'commandsUsed');

  if (name === 'ping') {
    const sent = await message.reply('🏓 Ping...');
    return sent.edit(`🏓 Pong ! Latence bot: **${client.ws.ping}ms** • Réponse: **${sent.createdTimestamp - message.createdTimestamp}ms**`);
  }
  if (name === 'help') {
    const embed = buildHelpEmbed(message.guild, cfg);
    return message.reply({ embeds: [embed] });
  }
  if (name === 'serverinfo') {
    return message.reply({ embeds: [buildServerEmbed(message.guild)] });
  }
  if (name === 'userinfo') {
    const target = message.mentions.users.first() || message.author;
    const member = message.guild.members.cache.get(target.id);
    return message.reply({ embeds: [buildUserEmbed(target, member)] });
  }
  if (name === 'clear') {
    if (!message.member.permissions.has(PermissionFlagsBits.ManageMessages)) {
      return message.reply('❌ Il te faut la permission "Gérer les messages".');
    }
    const n = Math.min(parseInt(args[0]) || 10, 100);
    await message.delete().catch(() => null);
    const deleted = await message.channel.bulkDelete(n, true).catch(() => null);
    db.addLog(message.guild.id, 'moderation', message.author.tag, 'clear', `${deleted?.size || 0} messages`);
    const warn = await message.channel.send(`🧹 ${deleted?.size || 0} message(s) supprimé(s).`).catch(() => null);
    if (warn) setTimeout(() => warn.delete().catch(() => null), 3000);
  }
});

function buildHelpEmbed(guild, cfg) {
  const panelUrl = process.env.PUBLIC_URL || 'http://localhost:3000';
  return new EmbedBuilder()
    .setColor(0x5865F2)
    .setTitle(`🤖 Aide — ${guild.name}`)
    .setDescription(
      `**Commandes slash :** /ping /help /serverinfo /userinfo /clear /kick /ban /unban /mute /unmute /say /proby /fp /setup\n` +
      `**Vocal :** /join (rejoindre un salon vocal) /leave (quitter) /tts (le bot parle en français) /soundboard (son MyInstants depuis le panel)\n` +
      `**Serveur :** /presence (catégorie Presence : membres, en ligne, boosts...)\n` +
      `**Préfixe :** \`${cfg.prefix || '!'}\` + ping, help, serverinfo, userinfo, clear\n\n` +
      `⚙️ Gère le bot depuis le panel web : ${panelUrl}\n` +
      `Connecte-toi avec Discord, choisis ton serveur et configure bienvenue, automod, logs...`
    )
    .setFooter({ text: 'Bot Discord + Panel Web' }).setTimestamp();
}
function buildServerEmbed(guild) {
  return new EmbedBuilder().setColor(0x5865F2)
    .setTitle(`🖥️ ${guild.name}`).setThumbnail(guild.iconURL())
    .addFields(
      { name: '👥 Membres', value: `${guild.memberCount}`, inline: true },
      { name: '🆔 ID', value: `\`${guild.id}\``, inline: true },
      { name: '📅 Créé le', value: `<t:${Math.floor(guild.createdTimestamp / 1000)}:R>`, inline: true },
      { name: '👑 Propriétaire', value: `<@${guild.ownerId}>`, inline: true },
      { name: '💬 Salons', value: `${guild.channels.cache.size}`, inline: true },
      { name: '🚀 Boosts', value: `${guild.premiumSubscriptionCount || 0}`, inline: true }
    ).setTimestamp();
}
function buildUserEmbed(user, member) {
  return new EmbedBuilder().setColor(0x5865F2)
    .setTitle(`👤 ${user.tag}`).setThumbnail(user.displayAvatarURL())
    .addFields(
      { name: '🆔 ID', value: `\`${user.id}\``, inline: true },
      { name: '📅 Compte créé', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:R>`, inline: true },
      member ? { name: '📥 A rejoint', value: member.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : '?', inline: true } : { name: '📥 A rejoint', value: '?', inline: true },
      { name: '🤖 Bot ?', value: user.bot ? 'Oui' : 'Non', inline: true }
    ).setTimestamp();
}

// ---------- Commandes slash ----------
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand() || !interaction.guild) return;
  const cfg = db.getGuildConfig(interaction.guild.id);
  const name = interaction.commandName;

  if ((cfg.disabledCommands || []).includes(name)) {
    return interaction.reply({ content: '❌ Cette commande est désactivée sur ce serveur (via le panel web).', ephemeral: true });
  }
  db.bumpStat(interaction.guild.id, 'commandsUsed');

  try {
    if (name === 'ping') {
      await interaction.reply(`🏓 Pong ! Latence: **${client.ws.ping}ms**`);
    }
    else if (name === 'help') {
      await interaction.reply({ embeds: [buildHelpEmbed(interaction.guild, cfg)] });
    }
    else if (name === 'serverinfo') {
      await interaction.reply({ embeds: [buildServerEmbed(interaction.guild)] });
    }
    else if (name === 'userinfo') {
      const target = interaction.options.getUser('membre') || interaction.user;
      const member = interaction.guild.members.cache.get(target.id);
      await interaction.reply({ embeds: [buildUserEmbed(target, member)] });
    }
    else if (name === 'clear') {
      const n = interaction.options.getInteger('nombre');
      await interaction.deferReply({ ephemeral: true });
      const deleted = await interaction.channel.bulkDelete(n, true).catch(() => null);
      db.addLog(interaction.guild.id, 'moderation', interaction.user.tag, 'clear', `${deleted?.size || 0} messages`);
      await interaction.editReply(`🧹 ${deleted?.size || 0} message(s) supprimé(s).`);
    }
    else if (name === 'kick') {
      const target = interaction.options.getUser('membre');
      const reason = interaction.options.getString('raison') || 'Aucune raison';
      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      if (!member) return interaction.reply({ content: '❌ Membre introuvable.', ephemeral: true });
      if (!canModerate(interaction, member)) return interaction.reply({ content: '❌ Je ne peux pas modérer ce membre (rôle supérieur ou proprio).', ephemeral: true });
      await member.kick(reason);
      db.bumpStat(interaction.guild.id, 'moderations');
      db.addLog(interaction.guild.id, 'moderation', interaction.user.tag, 'kick', `${target.tag} — ${reason}`);
      await interaction.reply(`👢 ${target.tag} expulsé. Raison: ${reason}`);
    }
    else if (name === 'ban') {
      const target = interaction.options.getUser('membre');
      const reason = interaction.options.getString('raison') || 'Aucune raison';
      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      if (member && !canModerate(interaction, member)) return interaction.reply({ content: '❌ Je ne peux pas modérer ce membre.', ephemeral: true });
      await interaction.guild.bans.create(target.id, { reason });
      db.bumpStat(interaction.guild.id, 'moderations');
      db.addLog(interaction.guild.id, 'moderation', interaction.user.tag, 'ban', `${target.tag} — ${reason}`);
      await interaction.reply(`🔨 ${target.tag} banni. Raison: ${reason}`);
    }
    else if (name === 'unban') {
      const id = interaction.options.getString('id');
      await interaction.guild.bans.remove(id).catch(() => { throw new Error('Ban introuvable'); });
      db.addLog(interaction.guild.id, 'moderation', interaction.user.tag, 'unban', id);
      await interaction.reply(`✅ Utilisateur \`${id}\` débanni.`);
    }
    else if (name === 'mute') {
      const target = interaction.options.getUser('membre');
      const minutes = interaction.options.getInteger('minutes') || 10;
      const reason = interaction.options.getString('raison') || 'Aucune raison';
      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      if (!member) return interaction.reply({ content: '❌ Membre introuvable.', ephemeral: true });
      if (!canModerate(interaction, member)) return interaction.reply({ content: '❌ Je ne peux pas modérer ce membre.', ephemeral: true });
      await member.timeout(minutes * 60_000, reason);
      db.bumpStat(interaction.guild.id, 'moderations');
      db.addLog(interaction.guild.id, 'moderation', interaction.user.tag, 'mute', `${target.tag} ${minutes}min — ${reason}`);
      await interaction.reply(`🔇 ${target.tag} muet pendant ${minutes} minute(s). Raison: ${reason}`);
    }
    else if (name === 'unmute') {
      const target = interaction.options.getUser('membre');
      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      if (!member) return interaction.reply({ content: '❌ Membre introuvable.', ephemeral: true });
      await member.timeout(null);
      db.addLog(interaction.guild.id, 'moderation', interaction.user.tag, 'unmute', target.tag);
      await interaction.reply(`🔊 ${target.tag} peut de nouveau parler.`);
    }
    else if (name === 'say') {
      const msg = interaction.options.getString('message');
      const channel = interaction.options.getChannel('salon') || interaction.channel;
      await channel.send(msg);
      db.addLog(interaction.guild.id, 'annonce', interaction.user.tag, 'say', msg.slice(0, 100));
      await interaction.reply({ content: '✅ Message envoyé.', ephemeral: true });
    }
    else if (name === 'join') {
      const channel = resolveVoiceChannel(interaction);
      if (!channel) return interaction.reply({ content: '❌ Connecte-toi d\'abord dans un salon vocal, ou précise-en un avec l\'option `salon`.', ephemeral: true });
      const status = await voice.joinVoice(interaction.guild, channel);
      db.addLog(interaction.guild.id, 'vocal', interaction.user.tag, 'Bot connecté au vocal', channel.name);
      await interaction.reply(`🎙️ Connecté dans **${channel.name}** avec ${channel.members?.size || 0} membre(s).`);
    }
    else if (name === 'leave') {
      const status = voice.getVoiceStatus(interaction.guild);
      if (!status.connected) return interaction.reply({ content: '❌ Le bot n\'est pas dans un salon vocal.', ephemeral: true });
      voice.leaveVoice(interaction.guild.id);
      db.addLog(interaction.guild.id, 'vocal', interaction.user.tag, 'Bot déconnecté du vocal', status.channelName || '');
      await interaction.reply('👋 Bot déconnecté du salon vocal.');
    }
    else if (name === 'tts') {
      const text = interaction.options.getString('message');
      const speed = parseFloat(interaction.options.getString('vitesse') || '1');
      const voiceId = interaction.options.getString('voix') || cfg.voice?.ttsVoice || 'fr-FR-DeniseNeural';
      const channel = resolveVoiceChannel(interaction);
      if (!channel) return interaction.reply({ content: '❌ Aucun salon vocal : connecte-toi dans un vocal, précise-en un, ou connecte le bot avec /join.', ephemeral: true });
      await interaction.deferReply();
      const status = await voice.speakText(interaction.guild, channel, text, { atempo: speed, voiceId });
      db.addLog(interaction.guild.id, 'vocal', interaction.user.tag, 'TTS français', `"${text.slice(0, 80)}" dans ${channel.name}`);
      await interaction.editReply(`🔊 Le bot va dire dans **${channel.name}** : « ${text.slice(0, 200)} »`);
    }
    else if (name === 'soundboard') {
      const lien = interaction.options.getString('lien');
      const channel = resolveVoiceChannel(interaction);
      if (!channel) return interaction.reply({ content: '❌ Aucun salon vocal : connecte-toi dans un vocal, précise-en un, ou connecte le bot avec /join.', ephemeral: true });
      if (!voice.validateMyInstantsUrl(lien)) return interaction.reply({ content: '❌ Lien invalide : utilise un lien MP3 MyInstants (www.myinstants.com/media/sounds/...). Le plus simple : passe par la soundboard du panel web !', ephemeral: true });
      await interaction.deferReply();
      await voice.playSoundUrl(interaction.guild, channel, lien, 'son soundboard');
      db.addLog(interaction.guild.id, 'vocal', interaction.user.tag, 'Son MyInstants joué', lien);
      await interaction.editReply(`🎵 Son envoyé dans **${channel.name}** !`);
    }
    else if (name === 'presence') {
      await interaction.deferReply({ ephemeral: true });
      const result = await presence.ensurePresence(interaction.guild, interaction.user.tag);
      db.addLog(interaction.guild.id, 'serveur', interaction.user.tag, 'Catégorie Presence créée/mise à jour', Object.values(result.names || {}).join(' • '));
      await interaction.editReply(`📊 Catégorie **${presence.CATEGORY_NAME}** prête !\n${Object.values(result.names || {}).join('\n')}\n⏱️ Mise à jour automatique toutes les 10 minutes.`);
    }
    else if (name === 'proby') {
      const target = interaction.options.getUser('utilisateur');
      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      if (!member) return interaction.reply({ content: '❌ Membre introuvable sur ce serveur.', ephemeral: true });
      const roleIds = ['1582137067859877920', '1582134101765259396', '1582137436337737879', '1582781450154020984'];
      const missing = [];
      const roles = [];
      for (const id of roleIds) {
        const role = interaction.guild.roles.cache.get(id);
        if (role) roles.push(role);
        else missing.push(id);
      }
      if (missing.length) {
        return interaction.reply({ content: `❌ Rôle(s) introuvable(s) sur ce serveur : ${missing.join(', ')}`, ephemeral: true });
      }
      await member.roles.add(roles, 'Commande /proby');
      db.addLog(interaction.guild.id, 'moderation', interaction.user.tag, 'proby', `${target.tag} (${target.id})`);
      await interaction.reply({ content: `✅ Rôles Proby donnés à ${target.tag}.`, ephemeral: true });
    } else if (name === 'fp') {
      const target = interaction.options.getUser('membre');
      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      if (!member) return interaction.reply({ content: '❌ Membre introuvable sur ce serveur.', ephemeral: true });
      const removeId = '1582134101765259396';
      const addId = '1582775858060595323';
      const roles = interaction.guild.roles.cache;
      const toRemove = roles.get(removeId);
      const toAdd = roles.get(addId);
      const missing = [];
      if (!toRemove) missing.push(removeId);
      if (!toAdd) missing.push(addId);
      if (missing.length) {
        return interaction.reply({ content: `❌ Rôle(s) introuvable(s) sur ce serveur : ${missing.join(', ')}`, ephemeral: true });
      }
      await member.roles.remove(toRemove, 'Commande /fp');
      await member.roles.add(toAdd, 'Commande /fp');
      db.addLog(interaction.guild.id, 'moderation', interaction.user.tag, 'fp', `${target.tag} (${target.id}) : -${toRemove.name}, +${toAdd.name}`);
      await interaction.reply({ content: `✅ FP de ${target.tag} : rôle ${toRemove.name} retiré, rôle ${toAdd.name} ajouté.`, ephemeral: true });
    } else if (name === 'retired') {
      const target = interaction.options.getUser('membre');
      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      if (!member) return interaction.reply({ content: '❌ Membre introuvable sur ce serveur.', ephemeral: true });
      const removeIds = [
        '1582133364616339497',
        '1582133487459106927',
        '1582133680883634296',
        '1582133816313774121',
        '1582133816313774121',
        '1582133816989057235',
        '1582133784097198211',
        '1582133817647436047',
        '1582133954495127724',
        '1582775858060595323',
        '1582134101765259396'
      ];
      const addId = '1582776452644995163';
      
      const roles = interaction.guild.roles.cache;
      const toRemove = [];
      const missing = [];
      
      for (const id of removeIds) {
        const role = roles.get(id);
        if (role) {
          toRemove.push(role);
        } else {
          missing.push(id);
        }
      }
      
      const toAdd = roles.get(addId);
      if (!toAdd) {
        return interaction.reply({ content: `❌ Rôle à ajouter introuvable (${addId})`, ephemeral: true });
      }
      
      const missingRoles = [];
      for (const role of toRemove) {
        if (member.roles.cache.has(role.id)) {
          await member.roles.remove(role, 'Commande /retired');
        } else {
          missingRoles.push(role.name);
        }
      }
      
      if (missing.length || missingRoles.length) {
        const missingDetails = [];
        if (missing.length) missingDetails.push(`rôles manquants: ${missing.join(', ')}`);
        if (missingRoles.length) missingDetails.push(`rôles manquants à retirer: ${missingRoles.join(', ')}`);
        return interaction.reply({ content: `❌ Erreur: ${missingDetails.join(' | ')}`, ephemeral: true });
      }
      
      await member.roles.add(roles.get(addId), 'Commande /retired');
      db.addLog(interaction.guild.id, 'moderation', interaction.user.tag, 'retired', `${target.tag} (${target.id}) : retiré ${missing.length + missingRoles.length} rôles, ajouté ${toAdd.name}`);
      await interaction.reply({ content: `✅ ${target.tag} : tous les rôles listés retirés, rôle ${toAdd.name} ajouté.`, ephemeral: true });
    } else if (name === 'setup') {
      const panelUrl = process.env.PUBLIC_URL || 'http://localhost:3000';
      await interaction.reply({ content: `⚙️ Configure tout depuis le panel web : ${panelUrl}/dashboard\n(Connecte-toi avec Discord → choisis ce serveur → onglet Bienvenue / Modération...)`, ephemeral: true });
    }
  } catch (e) {
    console.error('[Bot] Erreur commande', name, e.message);
    const msg = { content: `❌ Erreur: ${e.message}`, ephemeral: true };
    if (interaction.deferred || interaction.replied) interaction.editReply(`❌ Erreur: ${e.message}`).catch(() => null);
    else interaction.reply(msg).catch(() => null);
  }
});

// ---------- Boutons : Appel Presence (✅/❌/⏳) + Tickets (📩 Nous rejoindre / 🔒 Fermer) ----------
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isButton()) return;
  await attendance.handleButton(interaction).catch(() => null);
  await tickets.handleButton(interaction).catch(() => null);
});

client.on('messageDelete', async (message) => {
  if (!message.guild || !message.author || message.author.bot) return;
  await logToGuild(message.guild, new EmbedBuilder()
    .setColor(0xED4245).setTitle('🗑️ Message supprimé')
    .setDescription(`De ${message.author} dans ${message.channel}:\n${(message.content || '').slice(0, 500) || '_(contenu inconnu)_'}`)
    .setTimestamp());
});

async function startBot() {
  const token = process.env.DISCORD_TOKEN;
  if (!token || token === 'ton_token_bot_ici') {
    console.error('\n❌ DISCORD_TOKEN manquant ! Copie .env.example en .env et mets ton token.\n');
    return false;
  }
  await client.login(token);
  return true;
}

module.exports = { client, startBot, ALL_COMMAND_NAMES, fillTemplate };
