// Tests the "brain" logic of voice.js without Discord: `node test-voice-brain.js`
// Discord/voice libraries and the network are replaced with fakes.
const assert = require('assert');
const Module = require('module');

const chain = () => new Proxy(function () {}, { get: () => chain(), apply: () => chain() });
const fakes = {
  'discord.js': { SlashCommandBuilder: function () { return chain(); }, MessageFlags: { Ephemeral: 64 }, PermissionFlagsBits: { ManageGuild: 32n } },
  '@discordjs/voice': { EndBehaviorType: {}, NoSubscriberBehavior: {}, AudioPlayerStatus: {}, VoiceConnectionStatus: {} },
  'prism-media': {},
};
const origLoad = Module._load;
Module._load = function (request, ...rest) { return fakes[request] ?? origLoad.call(this, request, ...rest); };

process.env.STT_API_KEY = 'gsk_test';
process.env.TAVILY_API_KEY = 'tvly-test';
const { _internal: v } = require('./voice');

const calls = [];
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
global.fetch = async (url, opts) => {
  calls.push({ url, body: JSON.parse(opts.body) });
  if (url.includes('tavily')) return reply({ answer: 'It is sunny and 25C in Baghdad.', results: [{ title: 'Weather', content: 'Sunny' }] });
  const n = calls.filter((c) => c.url.includes('chat/completions')).length;
  if (n === 1) {
    return reply({ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'web_search', arguments: '{"query":"weather in Baghdad"}' } }] } }] });
  }
  return reply({ choices: [{ message: { content: 'It is sunny and 25 degrees in Baghdad' } }] });
};

(async () => {
  const session = { history: new Map() };
  const answer = await v.askAI(session, 'u1', 'What is the weather in Baghdad?');
  assert.strictEqual(answer, 'It is sunny and 25 degrees in Baghdad');

  const chat = calls.filter((c) => c.url.includes('chat/completions'));
  assert.strictEqual(chat.length, 2, 'one tool round then the final answer');
  assert.ok(chat[0].body.tools, 'search tool offered on the first call');
  assert.strictEqual(chat[0].body.model, 'openai/gpt-oss-120b');
  assert.ok(calls.some((c) => c.url.includes('api.tavily.com') && c.body.query === 'weather in Baghdad'));
  const toolMsg = chat[1].body.messages.find((m) => m.role === 'tool');
  assert.ok(toolMsg.content.includes('sunny'), 'search result is passed back to the model');
  assert.strictEqual(session.history.get('u1').length, 2, 'history keeps user + assistant');

  // free-tier rate limit gives a readable error
  global.fetch = async () => reply({}, 429);
  await assert.rejects(() => v.askAI({ history: new Map() }, 'u2', 'hi'), /limit/);

  // required settings
  for (const k of ['FISH_API_KEY', 'FISH_VOICE_ID']) delete process.env[k];
  assert.deepStrictEqual(v.missingConfig().sort(), ['FISH_API_KEY', 'FISH_VOICE_ID']);
  console.log('✅ voice brain OK');
})().catch((e) => { console.error(e); process.exit(1); });
