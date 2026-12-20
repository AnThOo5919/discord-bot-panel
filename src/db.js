const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

function defaultConfig() {
  return {
    prefix: '!',
    welcome: {
      enabled: false,
      channelId: '',
      message: 'Bienvenue {member} sur **{guild}** ! 🎉 Tu es le membre n°{count} !'
    },
    leave: {
      enabled: false,
      channelId: '',
      message: '{member} a quitté le serveur. 👋'
    },
    logs: {
      enabled: false,
      channelId: ''
    },
    automod: {
      enabled: false,
      badWords: [],
      antiSpamEnabled: true,
      antiSpamLimit: 5,        // messages dans la fenêtre
      antiSpamWindowSec: 5,
      antiCapsEnabled: false,
      capsPercent: 70
    },
    autoroleId: '',
    voice: {
      ttsSpeed: '1',
      ttsVoice: 'fr-FR-DeniseNeural'
    },
    presence: {
      enabled: false,
      categoryId: '',
      channels: {},
      names: {},
      lastCounts: null,
      lastUpdate: null,
      lastError: null
    },
    presenceCall: {
      active: false,
      closed: false,
      title: '📋 Appel Presence',
      description: 'Clique sur le bouton correspondant : ✅ Présent, ❌ Absent ou ⏳ En retard.',
      channelId: '',
      messageId: '',
      startedAt: null,
      responses: {},
      autoEnabled: false,
      autoTime: '20:00',
      pingRoleIds: [],
      pingEveryone: false,
      lastAutoDate: '',
      lastError: null,
      history: []
    },
    tickets: {
      title: '🎫 Rejoindre le club',
      description: 'Tu veux nous rejoindre ? Clique sur le bouton ci-dessous : un salon privé sera créé, rien que pour toi et le staff. Dis-nous qui tu es et ce qui te motive !',
      buttonLabel: '📩 Nous rejoindre',
      color: '#5865F2',
      channelId: '',
      messageId: '',
      categoryId: '',
      counter: 0,
      openTickets: {},
      history: [],
      lastError: null
    },
    disabledCommands: [],
    stats: { commandsUsed: 0, joins: 0, leaves: 0, moderations: 0 }
  };
}

let db = { guilds: {}, logs: [] };
let saveTimer = null;

function load() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(DB_FILE)) {
      db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      if (!db.guilds) db.guilds = {};
      if (!Array.isArray(db.logs)) db.logs = [];
    } else {
      saveNow();
    }
  } catch (e) {
    console.error('[DB] Erreur de lecture, base neuve:', e.message);
    db = { guilds: {}, logs: [] };
  }
}

function saveNow() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
  } catch (e) {
    console.error('[DB] Erreur d\'écriture:', e.message);
  }
}

// Écriture différée (évite d'écrire le fichier à chaque message)
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; saveNow(); }, 500);
}

function getGuildConfig(guildId) {
  if (!db.guilds[guildId]) {
    db.guilds[guildId] = { ...defaultConfig(), guildId, updatedAt: Date.now() };
    save();
  }
  // Fusion avec les valeurs par défaut (au cas où de nouveaux champs sont ajoutés)
  const base = defaultConfig();
  const cur = db.guilds[guildId];
  return {
    ...base, ...cur,
    welcome: { ...base.welcome, ...(cur.welcome || {}) },
    leave: { ...base.leave, ...(cur.leave || {}) },
    logs: { ...base.logs, ...(cur.logs || {}) },
    automod: { ...base.automod, ...(cur.automod || {}) },
    voice: { ...base.voice, ...(cur.voice || {}) },
    presence: {
      ...base.presence, ...(cur.presence || {}),
      channels: { ...((cur.presence || {}).channels || {}) },
      names: { ...((cur.presence || {}).names || {}) }
    },
    presenceCall: { ...base.presenceCall, ...(cur.presenceCall || {}) },
    tickets: { ...base.tickets, ...(cur.tickets || {}) },
    stats: { ...base.stats, ...(cur.stats || {}) }
  };
}

function updateGuildConfig(guildId, patch) {
  const current = getGuildConfig(guildId);
  const updated = {
    ...current, ...patch,
    welcome: { ...current.welcome, ...(patch.welcome || {}) },
    leave: { ...current.leave, ...(patch.leave || {}) },
    logs: { ...current.logs, ...(patch.logs || {}) },
    automod: { ...current.automod, ...(patch.automod || {}) },
    voice: { ...current.voice, ...(patch.voice || {}) },
    presence: (() => {
      const p = patch.presence || {};
      return {
        ...current.presence, ...p,
        // channels: null = tout effacer explicitement (suppression de la catégorie Presence)
        channels: p.channels === null ? {} : { ...((current.presence || {}).channels || {}), ...(p.channels || {}) },
        names: p.names === null ? {} : { ...((current.presence || {}).names || {}), ...(p.names || {}) }
      };
    })(),
    // responses fourni = remplacement complet (reconcile/reset), sinon on garde l'existant
    presenceCall: { ...current.presenceCall, ...(patch.presenceCall || {}) },
    tickets: { ...current.tickets, ...(patch.tickets || {}) },
    updatedAt: Date.now()
  };
  db.guilds[guildId] = updated;
  save();
  return updated;
}

function addLog(guildId, type, actor, action, details = '') {
  db.logs.unshift({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    guildId, type, actor: actor || 'Système', action, details, at: Date.now()
  });
  if (db.logs.length > 500) db.logs = db.logs.slice(0, 500);
  save();
}

function getLogs(guildId, limit = 100) {
  return db.logs.filter(l => !guildId || l.guildId === guildId).slice(0, limit);
}

function bumpStat(guildId, key) {
  const cfg = getGuildConfig(guildId);
  cfg.stats[key] = (cfg.stats[key] || 0) + 1;
  db.guilds[guildId] = cfg;
  save();
}

load();

function getAllGuilds() { return db.guilds; }

// Fonctions pour gérer l'historique des messages du bot
function addMessage(guildId, data) {
  const dir = DATA_DIR;
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  
  let msgs = [];
  try {
    msgs = JSON.parse(fs.readFileSync(path.join(dir, 'messages.json'), 'utf8') || '[]');
  } catch {}
  
  const msg = {
    createdAt: Date.now(),
    text: data.text,
    embed: data.embed,
    guildId: String(guildId)
  };
  
  msgs.push(msg);
  fs.writeFileSync(path.join(dir, 'messages.json'), JSON.stringify(msgs, null, 2));
  return msg;
}

function getMessages(guildId, limit = 100) {
  const dir = DATA_DIR;
  if (!fs.existsSync(dir)) return [];
  
  try {
    const msgsRaw = fs.readFileSync(path.join(dir, 'messages.json'), 'utf8');
    const msgs = JSON.parse(msgsRaw || '[]');
    
    // Filtrer par guildId et trier par date décroissante
    return msgs
      .filter(m => m.guildId === String(guildId))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  } catch {
    return [];
  }
}

function updateMessage(guildId, messageId, updates) {
  const dir = DATA_DIR;
  if (!fs.existsSync(dir)) return null;
  
  try {
    const msgsRaw = fs.readFileSync(path.join(dir, 'messages.json'), 'utf8');
    const msgs = JSON.parse(msgsRaw || '[]');
    
    const index = msgs.findIndex(m => 
      m.guildId === String(guildId) && 
      Math.abs(m.createdAt - updates._origCreated) < 1000
    );
    
    if (index === -1) return null;
    
    const msg = msgs[index];
    Object.assign(msg, updates);
    msg.updatedAt = Date.now();
    
    fs.writeFileSync(path.join(dir, 'messages.json'), JSON.stringify(msgs, null, 2));
    delete updates._origCreated;
    
    return { ...msg, updatedAt: msg.updatedAt };
  } catch {
    return null;
  }
}

function removeMessage(guildId, messageId) {
  const dir = DATA_DIR;
  if (!fs.existsSync(dir)) return false;
  
  try {
    const msgsRaw = fs.readFileSync(path.join(dir, 'messages.json'), 'utf8');
    const msgs = JSON.parse(msgsRaw || '[]');
    
    const newMsgs = msgs.filter(m => 
      !(m.guildId === String(guildId) && Math.abs(m.createdAt - messageId) < 1000)
    );
    
    fs.writeFileSync(path.join(dir, 'messages.json'), JSON.stringify(newMsgs, null, 2));
    return true;
  } catch {
    return false;
  }
}

module.exports = { getGuildConfig, updateGuildConfig, addLog, getLogs, bumpStat, defaultConfig, saveNow, getAllGuilds, addMessage, getMessages, updateMessage, removeMessage };
