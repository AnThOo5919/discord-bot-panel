const { joinVoiceChannel, createAudioPlayer, createAudioResource, AudioPlayerStatus, VoiceConnectionStatus, StreamType } = require('@discordjs/voice');
const { spawn } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');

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
    return { connected: false, channelId: null, channelName: null, playing: false, queued: 0 };
  }
  const channel = st.channelId ? guild.channels.cache.get(st.channelId) : null;
  return {
    connected: true,
    channelId: st.channelId,
    channelName: channel?.name || null,
    playing: !!st.playing,
    queued: st.queue.length
  };
}

// ---------- Conversion audio (ffmpeg -> PCM 48kHz mono pour Discord) ----------
function transcodeToRaw(input, { atempo = 1 } = {}) {
  const args = ['-loglevel', 'error'];
  if (typeof input === 'string') args.push('-i', input);
  else args.push('-i', 'pipe:0');
  if (atempo && Math.abs(atempo - 1) > 0.01) args.push('-filter:a', `atempo=${atempo}`);
  args.push('-f', 's16le', '-ar', '48000', '-ac', '1', 'pipe:1');

  const ff = spawn(ffmpegPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  let errBuf = '';
  ff.stderr.on('data', d => { errBuf += d.toString(); if (errBuf.length > 2000) errBuf = errBuf.slice(-2000); });
  ff.on('error', e => console.error('[Vocal] ffmpeg:', e.message));

  if (Buffer.isBuffer(input)) {
    ff.stdin.write(input);
    ff.stdin.end();
  } else if (input && typeof input.pipe === 'function') {
    input.pipe(ff.stdin);
  }
  return createAudioResource(ff.stdout, { inputType: StreamType.Raw });
}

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
    console.error('[Vocal] lecture impossible:', e.message);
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
    adapterCreator: guild.voiceAdapterCreator
  });

  const player = createAudioPlayer();
  connection.subscribe(player);

  const state = getState(guild.id);
  state.connection = connection;
  state.player = player;
  state.channelId = channel.id;
  state.destroyed = false;

  player.on(AudioPlayerStatus.Idle, () => {
    if (states.get(guild.id) === state && !state.destroyed) playNext(state, guild);
  });
  player.on('error', e => {
    console.error('[Vocal] player erreur:', e.message);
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

  return getVoiceStatus(guild);
}

function leaveVoice(guildId) {
  cleanup(guildId);
  return { connected: false, channelId: null, channelName: null, playing: false, queued: 0 };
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
    return await edgeTTSBuffer(text, voiceId, tempo);
  } catch (e) {
    console.error('[Vocal] Edge TTS indisponible, secours Google:', e.message);
    errors.push(e.message);
  }
  try {
    return await googleTTSBuffer(text);
  } catch (e) {
    console.error('[Vocal] Google TTS indisponible:', e.message);
    errors.push(e.message);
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
  // On génère la voix AVANT de répondre : si ça échoue, le panel affiche l'erreur au lieu d'un faux succès
  const buffer = await generateTTSBuffer(cleanText, voice, tempo);
  const position = enqueue(state, guild, {
    label: cleanText,
    make: async () => transcodeToRaw(buffer)
  });
  return { ...status, queued: position };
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
  const buffer = await downloadMp3(mp3Url);
  const position = enqueue(state, guild, {
    label: title,
    make: async () => transcodeToRaw(buffer)
  }, true); // sons en priorité : ils passent avant les phrases en attente
  return { ...status, queued: position };
}

module.exports = { joinVoice, leaveVoice, getVoiceStatus, speakText, playSoundUrl, validateMyInstantsUrl, cleanup, TTS_VOICES };
