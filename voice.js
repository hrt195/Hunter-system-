// Hunter voice assistant: listens in a voice channel, answers by voice.
//   speech  ->  Whisper (OpenAI-compatible API)  ->  Gemini (free tier)  ->  Fish Audio voice  ->  voice channel
// Every reply ends with "sir". Commands: /hunter join | leave | say
const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const {
  joinVoiceChannel, entersState, VoiceConnectionStatus, createAudioPlayer, createAudioResource,
  AudioPlayerStatus, EndBehaviorType, NoSubscriberBehavior, StreamType,
} = require('@discordjs/voice');
const { pipeline } = require('stream');
const prism = require('prism-media');
const { addSir, cleanForSpeech, pcmToWav, isRealSpeech, saysHunter } = require('./voice-utils');
const { mp3ToPcmStream } = require('./audio');
const { TOOLS, runTool } = require('./voice-actions');
const music = require('./music');
const welcome = require('./welcome');
const { complete, retryable } = require('./assistant');

const EPHEMERAL = MessageFlags.Ephemeral;
const PCM_RATE = 48000;
const BYTES_PER_SEC = PCM_RATE * 2; // 16-bit mono
const MIN_BYTES = Math.floor(BYTES_PER_SEC * 0.7); // ignore clicks / coughs shorter than 0.7s
const MAX_BYTES = BYTES_PER_SEC * 30;              // never send more than 30s of speech

const SYSTEM_PROMPT = [
  'You are Hunter, a voice assistant in the style of Jarvis: calm, polite and quietly witty.',
  'Your answers are spoken aloud, so keep them short (one to three sentences), in plain spoken English.',
  'No markdown, lists, emojis or links.',
  'You cannot browse the web. If a question needs live information, say so instead of guessing.',
  'The speaker may talk in English or Arabic. Always reply in English.',
  'You can act in the server with your tools. Before creating a channel, ask for its name. It goes in the Hunter category unless the speaker names another, so do not ask about the category.',
  'Before setting a welcome message, ask for the channel name and the message.',
  'Ask one short question at a time and never invent an answer the speaker did not give.',
  'For a ban or kick, ask who, then ask for confirmation. Report honestly what a tool returned.',
  'Always end every reply with the word "sir".',
].join(' ');

// ───────────── Settings (environment variables) ─────────────
const env = (k, d = '') => (process.env[k] ?? d).trim();
const cfg = () => ({
  geminiKey: env('GEMINI_API_KEY'),
  model: env('CHAT_MODEL', 'gemini-3.8-flash'),
  backupModel: env('CHAT_FALLBACK_MODEL', 'gemini-3.5-flash-lite'),
  fishKey: env('FISH_API_KEY'),
  fishVoice: env('FISH_VOICE_ID'),
  fishModel: env('FISH_MODEL', 's3-pro-free'),
  sttKey: env('STT_API_KEY'),
  sttBase: env('STT_BASE_URL', 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
  sttModel: env('STT_MODEL', 'whisper-large-v3-turbo'),
  sttLang: env('STT_LANGUAGE'),
  silenceMs: Number(env('VOICE_SILENCE_MS', '1000')) || 1000,
  allowed: new Set(env('VOICE_ALLOWED_USER_IDS').split(/[\s,]+/).filter(Boolean)),
  logTranscript: /^(1|true|yes)$/i.test(env('VOICE_LOG_TRANSCRIPT')),
});

function missingConfig() {
  const c = cfg();
  const miss = [];
  if (!c.geminiKey) miss.push('GEMINI_API_KEY');
  if (!c.fishKey) miss.push('FISH_API_KEY');
  if (!c.fishVoice) miss.push('FISH_VOICE_ID');
  if (!c.sttKey) miss.push('STT_API_KEY');
  return miss;
}

// ───────────── Commands ─────────────
const commands = [
  new SlashCommandBuilder()
    .setName('hunter')
    .setDescription('Hunter voice assistant')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((s) => s.setName('join').setDescription('Hunter joins your voice channel and starts listening'))
    .addSubcommand((s) => s.setName('leave').setDescription('Hunter leaves the voice channel'))
    .addSubcommand((s) =>
      s.setName('say').setDescription('Make Hunter say something in the voice channel')
        .addStringOption((o) => o.setName('text').setDescription('What Hunter should say').setRequired(true).setMaxLength(300))),
];

const isMine = (i) => i.isChatInputCommand() && commands.some((c) => c.name === i.commandName);

// ───────────── Sessions (one per server) ─────────────
const sessions = new Map(); // guildId -> session

function destroySession(guildId) {
  const s = sessions.get(guildId);
  if (!s) return false;
  sessions.delete(guildId);
  try { s.player.stop(true); } catch { /* already stopped */ }
  try { s.music.stop(true); } catch { /* already stopped */ }
  try { s.connection.destroy(); } catch { /* already destroyed */ }
  return true;
}

async function reportError(session, message) {
  console.error('[voice]', message);
  const now = Date.now();
  if (now - (session.lastErrorAt ?? 0) < 60_000) return; // at most one notice a minute
  session.lastErrorAt = now;
  await session.textChannel?.send(`⚠️ Voice error: ${message}`.slice(0, 500)).catch(() => {});
}

// ───────────── Speech to text ─────────────
async function transcribe(wav) {
  const c = cfg();
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
  form.append('model', c.sttModel);
  form.append('response_format', 'json');
  form.append('temperature', '0');
  if (c.sttLang) form.append('language', c.sttLang);
  const res = await fetch(`${c.sttBase}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${c.sttKey}` },
    body: form,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Speech-to-text failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return String(data.text ?? '').trim();
}

// ───────────── Gemini (chat + server actions) ─────────────
async function askModel(session, userId, text) {
  const c = cfg();
  const history = session.history.get(userId) ?? [];
  history.push({ role: 'user', content: text });
  while (history.length > 16) history.shift();
  while (history.length && history[0].role !== 'user') history.shift();

  const turn = (session.turn += 1);
  const member = await session.guild.members.fetch(userId);
  const ctx = { session, guild: session.guild, member, heard: text, turn };
  const messages = [{ role: 'system', content: SYSTEM_PROMPT }, ...history];
  let model = c.model;
  let answer = '';

  for (let step = 0; step < 6; step++) {
    let reply;
    try {
      reply = await complete(messages, model, TOOLS);
    } catch (e) {
      if (!retryable(e) || model === c.backupModel) throw e;
      console.warn(`[voice] ${model} failed, using ${c.backupModel}:`, e.message);
      model = c.backupModel;
      reply = await complete(messages, model, TOOLS);
    }
    messages.push(reply); // sent back unchanged: Gemini needs the thought signatures inside it
    if (!reply.tool_calls?.length) {
      answer = String(reply.content ?? '').trim();
      break;
    }
    for (const call of reply.tool_calls) {
      let content;
      try {
        content = await runTool(ctx, call.function.name, JSON.parse(call.function.arguments || '{}'));
      } catch (e) {
        content = `Error: ${e.message}`;
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content });
    }
  }

  answer ||= 'I could not finish that';
  history.push({ role: 'assistant', content: answer });
  session.history.set(userId, history);
  return answer;
}

// ───────────── Text to speech (Fish Audio) + playback ─────────────
async function fishTTS(text) {
  const c = cfg();
  const res = await fetch('https://api.fish.audio/v1/tts', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${c.fishKey}`,
      'Content-Type': 'application/json',
      model: c.fishModel,
    },
    body: JSON.stringify({ text, reference_id: c.fishVoice, format: 'mp3' }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`Fish Audio failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return Buffer.from(await res.arrayBuffer());
}

const playPcm = (player, mp3) => player.play(createAudioResource(mp3ToPcmStream(mp3), { inputType: StreamType.Raw }));
const alive = (session) => sessions.get(session.guild.id) === session;

async function sayNow(session, text) {
  const audio = await fishTTS(text);
  if (!alive(session)) return; // left while we were generating
  // Pause the song while Hunter talks, then give it the voice channel back.
  session.music.pause();
  session.connection.subscribe(session.player);
  try {
    playPcm(session.player, audio);
    await entersState(session.player, AudioPlayerStatus.Playing, 10_000).catch(() => {});
    await entersState(session.player, AudioPlayerStatus.Idle, 120_000).catch(() => {});
  } finally {
    if (alive(session)) {
      session.connection.subscribe(session.music);
      session.music.unpause();
    }
  }
}

// One sentence at a time, so two replies never cut each other off.
function speak(session, text) {
  const next = session.speaking.then(() => sayNow(session, text));
  session.speaking = next.catch(() => {});
  return next;
}

async function startMusic(session) {
  const track = session.nextTrack;
  if (!track) return;
  session.nextTrack = null;
  const audio = await music.download(track);
  if (!alive(session)) return;
  session.connection.subscribe(session.music);
  playPcm(session.music, audio);
}

// ───────────── One utterance: hear -> think -> speak ─────────────
async function processUtterance(session, { userId, pcm }) {
  const heard = await transcribe(pcmToWav(pcm, PCM_RATE, 1));
  if (!isRealSpeech(heard)) return;
  // While a song plays, people chat over it: only react when they say "Hunter".
  if (session.music.state.status !== AudioPlayerStatus.Idle && !saysHunter(heard)) return;

  const answer = addSir(cleanForSpeech(await askModel(session, userId, heard)));

  if (cfg().logTranscript) {
    const name = session.guild.members.cache.get(userId)?.displayName ?? 'Someone';
    session.textChannel?.send(`🎙️ **${name}:** ${heard}\n🤖 **Hunter:** ${answer}`.slice(0, 1900)).catch(() => {});
  }
  await speak(session, answer);
  await startMusic(session);
}

async function drain(session) {
  if (session.working) return;
  session.working = true;
  try {
    while (session.queue.length && sessions.get(session.guild.id) === session) {
      const job = session.queue.shift();
      try {
        await processUtterance(session, job);
      } catch (e) {
        await reportError(session, e.message);
      }
    }
  } finally {
    session.working = false;
  }
}

// ───────────── Listening ─────────────
function listen(session, userId) {
  const opus = session.connection.receiver.subscribe(userId, {
    end: { behavior: EndBehaviorType.AfterSilence, duration: cfg().silenceMs },
  });
  const decoder = new prism.opus.Decoder({ rate: PCM_RATE, channels: 1, frameSize: 960 });
  const chunks = [];
  decoder.on('data', (chunk) => chunks.push(chunk));

  pipeline(opus, decoder, (err) => {
    session.capturing.delete(userId);
    if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.warn('[voice] audio stream:', err.message);
    const pcm = Buffer.concat(chunks);
    if (pcm.length < MIN_BYTES) return;
    if (session.queue.length >= 2) return; // busy: drop instead of piling up
    session.queue.push({ userId, pcm: pcm.subarray(0, MAX_BYTES) });
    drain(session);
  });
}

function onSpeakingStart(session, userId) {
  if (session.capturing.has(userId)) return;
  if (session.player.state.status === AudioPlayerStatus.Playing) return; // don't listen while Hunter talks
  const allowed = cfg().allowed;
  if (allowed.size && !allowed.has(userId)) return;
  if (session.guild.members.cache.get(userId)?.user.bot) return;
  session.capturing.add(userId);
  listen(session, userId);
}

// ───────────── /hunter join | leave | say ─────────────
async function join(i) {
  const channel = i.member?.voice?.channel;
  if (!channel) {
    return i.reply({ content: '❌ Join a voice channel first, then run `/hunter join`.', flags: EPHEMERAL });
  }
  const miss = missingConfig();
  if (miss.length) {
    return i.reply({ content: `❌ Missing settings on the host: ${miss.map((m) => `\`${m}\``).join(', ')}`, flags: EPHEMERAL });
  }
  await i.deferReply({ flags: EPHEMERAL });
  destroySession(i.guild.id);

  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: i.guild.id,
    adapterCreator: i.guild.voiceAdapterCreator,
    selfDeaf: false, // must be false or Hunter can't hear anyone
    selfMute: false,
  });
  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
  } catch {
    connection.destroy();
    return i.editReply('❌ Could not connect to the voice channel. Check that Hunter has **Connect** and **Speak** there.');
  }

  const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } });
  connection.subscribe(player);
  const musicPlayer = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });

  const session = {
    guild: i.guild,
    textChannel: i.channel,
    connection,
    player,
    music: musicPlayer,
    nextTrack: null,
    speaking: Promise.resolve(),
    pending: new Map(), // userId -> ban/kick waiting for "yes"
    turn: 0,
    capturing: new Set(),
    queue: [],
    working: false,
    history: new Map(),
  };
  sessions.set(i.guild.id, session);

  connection.receiver.speaking.on('start', (userId) => onSpeakingStart(session, userId));
  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
    } catch {
      if (sessions.get(i.guild.id) === session) destroySession(i.guild.id);
    }
  });
  player.on('error', (e) => console.warn('[voice] player:', e.message));
  musicPlayer.on('error', (e) => console.warn('[voice] music:', e.message));

  await i.editReply(`✅ Hunter is in **${channel.name}** and listening.`);
  speak(session, 'Welcome everyone, sir.').catch((e) => reportError(session, e.message));
}

async function leave(i) {
  const had = destroySession(i.guild.id);
  return i.reply({ content: had ? '👋 Hunter left the voice channel.' : 'Hunter is not in a voice channel.', flags: EPHEMERAL });
}

async function say(i) {
  const session = sessions.get(i.guild.id);
  if (!session) return i.reply({ content: '❌ Hunter is not in a voice channel. Run `/hunter join` first.', flags: EPHEMERAL });
  await i.deferReply({ flags: EPHEMERAL });
  try {
    await speak(session, i.options.getString('text'));
    return i.editReply('✅ Done.');
  } catch (e) {
    return i.editReply(`❌ ${e.message}`.slice(0, 500));
  }
}

async function handle(i) {
  if (!i.guild) return i.reply({ content: '❌ This command only works in a server.', flags: EPHEMERAL });
  const sub = i.options.getSubcommand();
  if (sub === 'join') return join(i);
  if (sub === 'leave') return leave(i);
  return say(i);
}

module.exports = { commands, isMine, handle, register: welcome.register };
