const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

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
    .setName('setup')
    .setDescription('⚙️ Configure bienvenue / logs via le panel web')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
];

const ALL_COMMAND_NAMES = slashCommands.map(c => c.name);

module.exports = { slashCommands, ALL_COMMAND_NAMES };
