// Welcome messages for new members (set up by voice). Saved in data/welcome.json.
const fs = require('fs');
const path = require('path');
const { Events } = require('discord.js');

const FILE = path.join(__dirname, 'data', 'welcome.json');
let store = {};
try { store = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* first run */ }

function write() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(store, null, 2));
}

function set(guildId, value) {
  if (value) store[guildId] = value;
  else delete store[guildId];
  write();
}

const render = (template, member) => {
  const text = String(template).replaceAll('{server}', member.guild.name);
  return text.includes('{user}') ? text.replaceAll('{user}', `<@${member.id}>`) : `<@${member.id}> ${text}`;
};

function register(client) {
  client.on(Events.GuildMemberAdd, async (member) => {
    const cfg = store[member.guild.id];
    if (!cfg) return;
    const channel = await member.guild.channels.fetch(cfg.channelId).catch(() => null);
    await channel?.send({ content: render(cfg.message, member).slice(0, 2000), allowedMentions: { users: [member.id] } })
      .catch((e) => console.warn('[welcome]', e.message));
  });
}

module.exports = { set, render, register };
