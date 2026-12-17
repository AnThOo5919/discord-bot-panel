const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');

// Définitions des commandes slash enregistrées sur Discord
const slashCommands = [
  new SlashCommandBuilder()
    .setName('ping')
    .setDescription('🏓 Vérifie la latence du bot'),
  new SlashCommandBuilder()
    .setName('help')
    .setDescription('❓ Affiche l\'aide du bot'),
  new SlashCommandBuilder()
    .setName('serverinfo')
    .setDescription('🖥️ Infos sur le serveur'),
  new SlashCommandBuilder()
    .setName('userinfo')
    .setDescription('👤 Infos sur un membre')
    .addUserOption(o => o.setName('membre').setDescription('Le membre').setRequired(false)),
  new SlashCommandBuilder()
    .setName('clear')
    .setDescription('🧹 Supprime des messages')
    .addIntegerOption(o => o.setName('nombre').setDescription('Nombre de messages (1-100)').setRequired(true).setMinValue(1).setMaxValue(100))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  new SlashCommandBuilder()
    .setName('kick')
    .setDescription('👢 Expulse un membre')
    .addUserOption(o => o.setName('membre').setDescription('Le membre').setRequired(true))
    .addStringOption(o => o.setName('raison').setDescription('Raison').setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers),
  new SlashCommandBuilder()
    .setName('ban')
    .setDescription('🔨 Bannit un membre')
    .addUserOption(o => o.setName('membre').setDescription('Le membre').setRequired(true))
    .addStringOption(o => o.setName('raison').setDescription('Raison').setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
  new SlashCommandBuilder()
    .setName('unban')
    .setDescription('✅ Débannit un membre (par ID)')
    .addStringOption(o => o.setName('id').setDescription('L\'ID utilisateur banni').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),
  new SlashCommandBuilder()
    .setName('mute')
    .setDescription('🔇 Rend un membre muet temporairement (timeout)')
    .addUserOption(o => o.setName('membre').setDescription('Le membre').setRequired(true))
    .addIntegerOption(o => o.setName('minutes').setDescription('Durée en minutes').setRequired(false).setMinValue(1).setMaxValue(40320))
    .addStringOption(o => o.setName('raison').setDescription('Raison').setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  new SlashCommandBuilder()
    .setName('unmute')
    .setDescription('🔊 Redonne la parole à un membre')
    .addUserOption(o => o.setName('membre').setDescription('Le membre').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
  new SlashCommandBuilder()
    .setName('say')
    .setDescription('📢 Le bot envoie un message (annonce)')
    .addStringOption(o => o.setName('message').setDescription('Le message à envoyer').setRequired(true))
    .addChannelOption(o => o.setName('salon').setDescription('Salon de destination').setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  new SlashCommandBuilder()
    .setName('join')
    .setDescription('🎙️ Connecte le bot dans un salon vocal (ou le tien si tu ne précises rien)')
    .addChannelOption(o => o.setName('salon').setDescription('Salon vocal').setRequired(false)
      .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)),
  new SlashCommandBuilder()
    .setName('leave')
    .setDescription('👋 Déconnecte le bot du salon vocal'),
  new SlashCommandBuilder()
    .setName('tts')
    .setDescription('🔊 Le bot dit un texte à voix haute (voix française)')
    .addStringOption(o => o.setName('message').setDescription('Le texte à dire').setRequired(true).setMaxLength(500))
    .addChannelOption(o => o.setName('salon').setDescription('Salon vocal').setRequired(false)
      .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice))
    .addStringOption(o => o.setName('vitesse').setDescription('Vitesse de la voix').setRequired(false)
      .addChoices(
        { name: 'Lente', value: '0.85' },
        { name: 'Normale', value: '1' },
        { name: 'Rapide', value: '1.2' }
      ))
    .addStringOption(o => o.setName('voix').setDescription('Voix française').setRequired(false)
      .addChoices(
        { name: '👩 Denise (femme)', value: 'fr-FR-DeniseNeural' },
        { name: '👨 Henri (homme)', value: 'fr-FR-HenriNeural' }
      )),
  new SlashCommandBuilder()
    .setName('soundboard')
    .setDescription('🎵 Joue un son MyInstants dans le salon vocal (lien copié depuis le panel)')
    .addStringOption(o => o.setName('lien').setDescription('Lien MP3 MyInstants (www.myinstants.com/media/sounds/...)').setRequired(true))
    .addChannelOption(o => o.setName('salon').setDescription('Salon vocal').setRequired(false)
      .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)),
  new SlashCommandBuilder()
    .setName('presence')
    .setDescription('📊 Crée/met à jour la catégorie Presence (membres, en ligne, boosts, bots)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

  new SlashCommandBuilder()
    .setName('proby')
    .setDescription('🎖️ Donne les rôles Proby à un membre')
    .addUserOption(o => o.setName('utilisateur').setDescription('Le membre à qui donner les rôles Proby').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
  new SlashCommandBuilder()
    .setName('fp')
    .setDescription('🔄 FP : retire un rôle et ajoute un autre rôle à un membre')
    .addUserOption(o => o.setName('membre').setDescription('Le membre concerné').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
  new SlashCommandBuilder()
    .setName('retired')
    .setDescription('🛡️ Retired : retire tous les rôles listés et ajoute le rôle spécifié')
    .addUserOption(o => o.setName('membre').setDescription('Le membre concerné').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
  new SlashCommandBuilder()
    .setName('setup')
    .setDescription('⚙️ Configure bienvenue / logs via le panel web')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
];

const ALL_COMMAND_NAMES = slashCommands.map(c => c.name);

module.exports = { slashCommands, ALL_COMMAND_NAMES };
