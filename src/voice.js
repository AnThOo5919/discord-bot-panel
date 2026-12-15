const { joinVoiceChannel, createAudioPlayer, createAudioResource, AudioPlayerStatus, VoiceConnectionStatus, StreamType } = require('@discordjs/voice');
const { spawn } = require('child_process');
const fs = require('fs');
const { PassThrough } = require('stream');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

// ffmpeg : sur Render (Docker Debian) on utilise le ffmpeg système installé via apt
// (FFMPEG_PATH). En local Windows, on retombe sur ffmpeg-static.
function resolveFfmpeg() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try {
    const p = require('ffmpeg-static');
    if (p && fs.existsSync(p)) return p;
  } catch {}
  return 'ffmpeg';
}
const ffmpegPath = resolveFfmpeg();

const TTS_VOICES = ['fr-FR-DeniseNeural', 'fr-FR-HenriNeural'];

// ---------- État par serveur ----------
const states = new Map(); // guildId -> {connection, player, channelId, queue:[], playing, destroyed}
const urlCache = new Map(); // mp3Url -> Buffer (petit cache MyInstants)

function getState(guildId) {
  if (!states.has(guildId)) {
    states.set(guildId, { connection: null, player: null, channelId: null, queue: [], playing: false, destroyed: false });
  }
  return states.get(guildId);
}

function cleanup(guildId) {
  const st = states.get(guildId);
  if (!st) return;
  st.destroyed = true;
  st.queue = [];
  st.playing = false;
  try { st.player?.stop(true); } catch {}
  try { st.connection?.destroy(); } catch {}
  states.delete(guildId);
}

function getVoiceStatus(guild) {
  const st = states.get(guild.id);
  if (!st || !st.connection || st.connection.state.status === VoiceConnectionStatus.Destroyed) {
    return { connected: false, channelId: null, channelName: null, playing: false, queued: 0, lastError: st?.lastError || null, botMuted: false, botDeafened: false, botServerMuted: false };
  }
  const channel = st.channelId ? guild.channels.cache.get(st.channelId) : null;
  const vs = guild.members.me?.voice;
  return {
    connected: true,
    channelId: st.channelId,
    channelName: channel?.name || null,
    playing: !!st.playing,
    queued: st.queue.length,
    lastError: st.lastError || null,
    botMuted: !!vs?.mute || !!vs?.selfMute,
    botDeafened: !!vs?.deaf || !!vs?.selfDeaf,
    botServerMuted: !!vs?.serverMute
  };
}

function setLastError(guildId, message) {
  const st = states.get(guildId);
  if (st) st.lastError = message ? String(message).slice(0, 300) : null;
  console.error('[Vocal]', message);
}

// ---------- Conversion audio (ffmpeg -> PCM 48kHz STÉRÉO pour Discord) ----------
// ⚠️ @discordjs/voice attend du s16le 48 kHz, 2 canaux (stéréo), en StreamType.Raw.
// (En mono, le son sort accéléré/déformé et inaudible : c'était le bug !)
// On convertit ENTIÈREMENT le son en mémoire AVANT de répondre au panel :
// si ffmpeg plante, on affiche une vraie erreur au lieu d'un faux "envoyé ✅".
function transcodeToBuffer(inputBuffer, { atempo = 1 } = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-loglevel', 'error', '-i', 'pipe:0'];
    if (atempo && Math.abs(atempo - 1) > 0.01) args.push('-filter:a', `atempo=${atempo}`);
    args.push('-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1');

    let ff;
    try {
      ff = spawn(ffmpegPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      return reject(new Error(`ffmpeg introuvable (${ffmpegPath}) : ${e.message}`));
    }
    const chunks = [];
    let errBuf = '';
    let settled = false;
    const fail = (msg) => { if (!settled) { settled = true; reject(new Error(msg)); } };

    ff.stdout.on('data', d => chunks.push(d));
    ff.stderr.on('data', d => { errBuf += d.toString(); if (errBuf.length > 2000) errBuf = errBuf.slice(-2000); });
    ff.on('error', e => fail(`Conversion audio impossible — ffmpeg (${ffmpegPath}) n'a pas pu démarrer : ${e.message}`));
    ff.stdin.on('error', () => {}); // géré via l'événement 'close' ci-dessous
    ff.on('close', code => {
      if (settled) return;
      const pcm = Buffer.concat(chunks);
      if (code !== 0) return fail(`Conversion audio impossible (ffmpeg code ${code})${errBuf.trim() ? ' : ' + errBuf.trim().slice(-300) : ''}`);
      if (!pcm.length) return fail('Conversion audio impossible : son vide après conversion');
      settled = true;
      resolve(pcm);
    });

    try {
      ff.stdin.write(inputBuffer);
      ff.stdin.end();
    } catch (e) { fail(e.message); }
  });
}

function pcmResource(pcmBuffer) {
  const stream = new PassThrough();
  stream.end(pcmBuffer);
  return createAudioResource(stream, { inputType: StreamType.Raw });
}

// Vérification au démarrage : sans encodeur Opus (@discordjs/opus / opusscript),
// TOUS les sons échouent en silence. On le détecte tout de suite dans les logs.
(function checkOpus() {
  try {
    const { opus } = require('prism-media');
    const enc = new opus.Encoder({ rate: 48000, channels: 2, frameSize: 960 });
    enc.write(Buffer.alloc(3840));
    enc.read();
    if (typeof enc.destroy === 'function') enc.destroy();
    console.log('[Vocal] ✅ Encodeur Opus prêt (les sons peuvent être lus dans Discord)');
  } catch (e) {
    console.error('[Vocal] ⚠️ Encodeur Opus MANQUANT — aucun son ne pourra être lu:', String(e.message).split('\n')[0]);
  }
})();

// ---------- File d'attente de lecture ----------
async function playNext(state, guild) {
  if (state.destroyed) return;
  const job = state.queue.shift();
  if (!job) { state.playing = false; return; }
  state.playing = true;
  try {
    const resource = await job.make();
    if (state.destroyed || !state.player) { state.playing = false; return; }
    state.player.play(resource);
  } catch (e) {
    setLastError(guild.id, 'Lecture impossible : ' + String(e.message).split('\n')[0]);
    state.playing = false;
    playNext(state, guild);
  }
}

function enqueue(state, guild, job, priority = false) {
  if (priority) state.queue.unshift(job); else state.queue.push(job);
  if (!state.playing) playNext(state, guild);
  return state.queue.length;
}

// ---------- Connexion vocale ----------
async function joinVoice(guild, channel) {
  if (!channel) throw new Error('Salon vocal introuvable');
  const me = guild.members.me;
  if (me) {
    const perms = channel.permissionsFor(me);
    if (perms && !perms.has('Connect')) throw new Error('Le bot n\'a pas la permission de se connecter à ce salon vocal');
    if (perms && !perms.has('Speak')) throw new Error('Le bot n\'a pas la permission de parler dans ce salon vocal');
  }

  const existing = states.get(guild.id);
  if (existing && existing.connection && existing.channelId === channel.id &&
      existing.connection.state.status !== VoiceConnectionStatus.Destroyed) {
    // Attendre que la connexion soit prête
    if (existing.connection.state.status !== VoiceConnectionStatus.Ready) {
      await new Promise(res => {
        const to = setTimeout(res, 8000);
        existing.connection.once(VoiceConnectionStatus.Ready, () => { clearTimeout(to); res(); });
      });
    }
    return getVoiceStatus(guild);
  }
  if (existing) cleanup(guild.id);

  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: false,   // le bot n'apparaît pas "assourdi/muet" dans le salon
    selfMute: false    // le bot arrive micro ouvert : il peut parler tout de suite
  });

  const player = createAudioPlayer();
  connection.subscribe(player);

  const state = getState(guild.id);
  state.connection = connection;
  state.player = player;
  state.channelId = channel.id;
  state.destroyed = false;

  player.on(AudioPlayerStatus.Playing, () => {
    state.playing = true;
    state.lastError = null;
  });
  player.on(AudioPlayerStatus.Buffering, () => { state.playing = true; });
  player.on(AudioPlayerStatus.Idle, () => {
    state.playing = false;
    if (states.get(guild.id) === state && !state.destroyed) playNext(state, guild);
  });
  player.on('error', e => {
    setLastError(guild.id, 'Erreur lecteur audio : ' + e.message);
    if (states.get(guild.id) === state && !state.destroyed) { state.playing = false; playNext(state, guild); }
  });
  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    // Kick du salon / perte de connexion brève : on nettoie souvent propre
    try {
      await Promise.race([
        new Promise(r => connection.once(VoiceConnectionStatus.Signalling, r)),
        new Promise(r => setTimeout(r, 3000))
      ]);
      if (connection.state.status === VoiceConnectionStatus.Disconnected && states.get(guild.id) === state) {
        console.log('[Vocal] déconnecté du salon, nettoyage', guild.id);
        cleanup(guild.id);
      }
    } catch {}
  });
  connection.on(VoiceConnectionStatus.Destroyed, () => {
    if (states.get(guild.id) === state) cleanup(guild.id);
  });

  // Attend la connexion effective (max 10s)
  await new Promise((resolve, reject) => {
    if (connection.state.status === VoiceConnectionStatus.Ready) return resolve();
    const to = setTimeout(() => reject(new Error('Délai dépassé pour rejoindre le salon vocal')), 10000);
    connection.once(VoiceConnectionStatus.Ready, () => { clearTimeout(to); resolve(); });
  });

  // Si le bot avait été muet/assourdi/sur scène par un modérateur, on le ré-ouvre
  // (best effort : nécessite la permission "Rendre muet des membres" pour le serveur).
  try {
    const vs = guild.members.me?.voice;
    if (vs) {
      if (vs.serverMute) await vs.setMute(false).catch(() => null);
      if (vs.serverDeaf) await vs.setDeaf(false).catch(() => null);
      if (vs.suppressed) await vs.setSuppressed(false).catch(() => null);
    }
  } catch {}

  return getVoiceStatus(guild);
}

function leaveVoice(guildId) {
  cleanup(guildId);
  return { connected: false, channelId: null, channelName: null, playing: false, queued: 0, lastError: null, botMuted: false, botDeafened: false, botServerMuted: false };
}

// ---------- TTS français (Google Translate TTS, gratuit sans clé) ----------
function chunkText(text, max = 180) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const chunks = [];
  let current = '';
  for (const word of clean.split(' ')) {
    if ((current + ' ' + word).trim().length > max && current) {
      chunks.push(current.trim());
      current = word;
    } else {
      current += (current ? ' ' : '') + word;
    }
    while (current.length > max) {
      chunks.push(current.slice(0, max));
      current = current.slice(max);
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

async function googleTTSBuffer(text) {
  const chunks = chunkText(text);
  if (!chunks.length) throw new Error('Texte vide');
  const buffers = [];
  for (const chunk of chunks) {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&q=${encodeURIComponent(chunk)}&tl=fr`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://translate.google.com/'
      },
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error(`Voix française indisponible (HTTP ${res.status}), réessaie dans un instant`);
    buffers.push(Buffer.from(await res.arrayBuffer()));
  }
  return Buffer.concat(buffers);
}

// Secours n°2 : StreamElements TTS (gratuit, voix françaises Celine / Mathieu)
async function streamElementsTTSBuffer(text, voiceId) {
  const chunks = chunkText(text);
  if (!chunks.length) throw new Error('Texte vide');
  const seVoice = String(voiceId || '').includes('Henri') ? 'Mathieu' : 'Celine';
  const buffers = [];
  for (const chunk of chunks) {
    const url = `https://api.streamelements.com/kappa/v2/speech?voice=${seVoice}&text=${encodeURIComponent(chunk)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36' },
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error(`StreamElements HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new Error('StreamElements : audio vide');
    buffers.push(buf);
  }
  return Buffer.concat(buffers);
}

// Voix française principale : Microsoft Edge TTS (Denise / Henri), secours Google
async function edgeTTSBuffer(text, voiceId, tempo) {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voiceId, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const rate = tempo < 1 ? '-15%' : tempo > 1 ? '+20%' : '+0%';
    const { audioStream } = tts.toStream(text, { rate });
    const chunks = [];
    await new Promise((resolve, reject) => {
      const to = setTimeout(() => reject(new Error('Edge TTS timeout')), 30000);
      audioStream.on('data', d => chunks.push(d));
      audioStream.on('end', () => { clearTimeout(to); resolve(); });
      audioStream.on('error', e => { clearTimeout(to); reject(e); });
    });
    const buf = Buffer.concat(chunks);
    if (!buf.length) throw new Error('Edge TTS a renvoyé un audio vide');
    return buf;
  } finally {
    try { tts.close(); } catch {}
  }
}

async function generateTTSBuffer(text, voiceId, tempo) {
  const errors = [];
  try {
    return { buffer: await edgeTTSBuffer(text, voiceId, tempo), source: 'edge' };
  } catch (e) {
    console.error('[Vocal] Edge TTS indisponible, secours Google:', e.message);
    errors.push('Edge: ' + e.message);
  }
  try {
    return { buffer: await streamElementsTTSBuffer(text, voiceId), source: 'google' };
  } catch (e) {
    console.error('[Vocal] StreamElements TTS indisponible, secours Google:', e.message);
    errors.push('StreamElements: ' + e.message);
  }
  try {
    return { buffer: await googleTTSBuffer(text), source: 'google' };
  } catch (e) {
    console.error('[Vocal] Google TTS indisponible:', e.message);
    errors.push('Google: ' + e.message);
  }
  throw new Error('La voix française est momentanément indisponible (réessaie dans quelques secondes). Détail : ' + errors.join(' / '));
}

async function speakText(guild, channel, text, { voiceId = 'fr-FR-DeniseNeural', atempo = 1 } = {}) {
  const cleanText = String(text || '').trim().slice(0, 500);
  if (!cleanText) throw new Error('Écris un texte à dire');
  const tempo = [0.85, 1, 1.2].includes(Number(atempo)) ? Number(atempo) : 1;
  const voice = TTS_VOICES.includes(voiceId) ? voiceId : 'fr-FR-DeniseNeural';
  const status = await joinVoice(guild, channel);
  const state = getState(guild.id);
  // On génère la voix ET on convertit l'audio AVANT de répondre : si ça échoue,
  // le panel/Discord affiche l'erreur au lieu d'un faux succès silencieux.
  try {
    const { buffer, source } = await generateTTSBuffer(cleanText, voice, tempo);
    const pcm = await transcodeToBuffer(buffer, { atempo: source === 'google' ? tempo : 1 });
    // Crée la ressource TOUT DE SUITE : si l'encodeur Opus manque, l'erreur
    // remonte au panel au lieu d'un faux "envoyé" suivi d'un silence.
    const resource = pcmResource(pcm);
    state.lastError = null;
    const position = enqueue(state, guild, {
      label: cleanText,
      make: async () => resource
    });
    return { ...status, queued: position };
  } catch (e) {
    setLastError(guild.id, 'TTS : ' + e.message);
    throw e;
  }
}

// ---------- Sons MyInstants (MP3 téléchargé puis joué dans le vocal) ----------
function validateMyInstantsUrl(raw) {
  try {
    const u = new URL(raw);
    return u.hostname === 'www.myinstants.com' && u.pathname.startsWith('/media/sounds/');
  } catch { return false; }
}

async function downloadMp3(mp3Url) {
  if (urlCache.has(mp3Url)) {
    const buf = urlCache.get(mp3Url);
    urlCache.delete(mp3Url); urlCache.set(mp3Url, buf); // LRU
    return buf;
  }
  const res = await fetch(mp3Url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36' },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) throw new Error(`Son MyInstants introuvable (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw new Error('Fichier audio vide');
  if (buf.length > 15 * 1024 * 1024) throw new Error('Son trop lourd (15 Mo max)');
  urlCache.set(mp3Url, buf);
  while (urlCache.size > 20) urlCache.delete(urlCache.keys().next().value);
  return buf;
}

async function playSoundUrl(guild, channel, mp3Url, title = 'son') {
  if (!validateMyInstantsUrl(mp3Url)) throw new Error('URL MyInstants invalide');
  const status = await joinVoice(guild, channel);
  const state = getState(guild.id);
  try {
    const buffer = await downloadMp3(mp3Url);
    // Conversion complète avant réponse : erreur visible plutôt que silence
    const pcm = await transcodeToBuffer(buffer);
    const resource = pcmResource(pcm); // échoue ici si l'encodeur Opus manque -> erreur visible
    state.lastError = null;
    const position = enqueue(state, guild, {
      label: title,
      make: async () => resource
    }, true); // sons en priorité : ils passent avant les phrases en attente
    return { ...status, queued: position };
  } catch (e) {
    setLastError(guild.id, 'Soundboard : ' + e.message);
    throw e;
  }
}

module.exports = { joinVoice, leaveVoice, getVoiceStatus, speakText, playSoundUrl, validateMyInstantsUrl, cleanup, TTS_VOICES, transcodeToBuffer, resolveFfmpeg, getState, MS_EDGE_OK: true };
