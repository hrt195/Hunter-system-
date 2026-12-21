// Offline self-check for the text assistant (fake Discord + fake Claude).
const assert = require('assert');
const Module = require('module');
const fs = require('fs');
const u = require('./assistant-utils');

assert.strictEqual(u.matchWake('Hey Jarvis').greeting, 'Yes Sir');
assert.strictEqual(u.matchWake('wake up jarvis').greeting, 'Welcome Sir');
assert.strictEqual(u.matchWake('Wake up daddy’s Home').greeting, 'Welcome Home Sir');
assert.strictEqual(u.matchWake('Hey Jarvis, ban him').rest, 'ban him');
assert.strictEqual(u.matchWake('hello there'), null);
assert.strictEqual(u.ensureSir('Done.'), 'Done, sir');
assert.strictEqual(u.ensureSir('تم الأمر.'), 'تم الأمر، سيدي');
assert.strictEqual(u.ensureSir('Certainly, sir!'), 'Certainly, sir');
assert.strictEqual(u.prune([{ at: Date.now() - u.MEMORY_MS - 1 }, { at: Date.now() }]).length, 1);

// ---- full message flow with stubs ----
let script = [];
let results = [];
const any = new Proxy(class {}, { get: (_, k) => (k === Symbol.toPrimitive ? undefined : k) });
const load = Module._load;
Module._load = function (name, ...rest) {
  if (name === 'discord.js') return { Events: { MessageCreate: 'messageCreate' }, ChannelType: any, PermissionFlagsBits: any, ButtonStyle: any };
  if (name === '@anthropic-ai/sdk') return class { messages = { create: async (req) => {
    const last = req.messages.at(-1);
    if (Array.isArray(last?.content)) results.push(...last.content);
    return script.shift();
  } }; };
  return load.call(this, name, ...rest);
};
fs.writeFileSync = () => {}; fs.renameSync = () => {}; fs.mkdirSync = () => {};
process.env.ANTHROPIC_API_KEY = 'test';

let handler;
require('./assistant').register({ user: { id: '1' }, on: (_, h) => { handler = h; } });

const TARGET = '222222222222222222';
let banned = 0;
function message(content, speakerPos) {
  const replies = [];
  const roles = (position) => ({ roles: { highest: { position } } });
  const target = { id: TARGET, user: { tag: 'x' }, ...roles(1), ban: async () => { banned++; } };
  const me = { id: '1', ...roles(5) };
  const guild = { id: 'g', ownerId: 'owner', members: { me, fetch: async () => target } };
  return {
    replies, content, guild, author: { id: `u${speakerPos}`, tag: 's' },
    member: { id: `u${speakerPos}`, guild, permissions: { has: () => true }, ...roles(speakerPos) },
    channel: { id: 'c', name: 'general', sendTyping: async () => {} },
    mentions: { users: new Map() },
    reply: async (p) => { replies.push(p.content); },
  };
}
const banScript = () => [
  { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name: 'ban_member', input: { user_id: TARGET } }] },
  { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] },
];
const run = async (m) => { handler(m); await new Promise((r) => setTimeout(r, 30)); return m; };

(async () => {
  assert.deepStrictEqual((await run(message('Hey Jarvis', 9))).replies, ['Yes Sir']);

  script = banScript();
  assert.deepStrictEqual((await run(message(`Jarvis ban <@${TARGET}>`, 9))).replies, ['Done, sir']);
  assert.strictEqual(banned, 1, 'role above the bot can ban');

  script = banScript(); results = [];
  await run(message(`Jarvis ban <@${TARGET}>`, 3));
  assert.strictEqual(banned, 1, 'role below the bot cannot ban');
  assert.match(results[0].content, /not above/);

  script = banScript(); results = [];
  await run(message('Jarvis ban someone', 9));
  assert.strictEqual(banned, 1, 'no ban without a mention in the order');
  console.log('✅ assistant OK');
})();
