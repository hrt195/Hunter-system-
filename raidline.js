const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, ChannelType, Events, EmbedBuilder } = require('discord.js');

const TOTAL = 70;
const SEP = '─── ─── ─── ─── ─── ─── ─── ───';

const commands = [
  new SlashCommandBuilder()
    .setName('raidlinesetup')
    .setDescription('Set the clan and channel for raid lines, then post the list')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addStringOption(o => o.setName('clan').setDescription('Clan name').setRequired(true).setMaxLength(100))
    .addChannelOption(o => o.setName('channel').setDescription('Raid lines channel').setRequired(true)
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
  new SlashCommandBuilder()
    .setName('raidline')
    .setDescription('Post a new empty raid line list')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
];

// ───────────── List embed ─────────────
function render(cfg) {
  const block = from => Array.from({ length: 10 }, (_, k) => {
    const n = from + k;
    const user = cfg.slots[n] ? ` <@${cfg.slots[n]}>` : '';
    return `**▸ Q${String(n).padStart(2, '0')} ──**${user}`;
  }).join('\n');

  const blocks = [];
  for (let n = 1; n <= TOTAL; n += 10) blocks.push(block(n));
  const sep = `**${SEP}**`;

  return new EmbedBuilder()
    .setColor(0xff5500)
    .setTitle(`🔥 RAID LINES [${cfg.clan}] 🔥`)
    .setDescription(`${sep}\n\n${blocks.join(`\n\n${sep}\n\n`)}\n\n${sep}\n\n*Tell me your line if you are not listed.*`);
}

async function post(channel, cfg) {
  const msg = await channel.send({
    content: '@everyone @here',
    embeds: [render(cfg)],
    allowedMentions: { parse: ['everyone'] },
  });
  cfg.messageId = msg.id;
}

// Edits run one after another, so fast messages never overwrite each other
const queues = new Map();
function refresh(channel, cfg) {
  const next = (queues.get(channel.id) ?? Promise.resolve()).catch(() => {}).then(async () => {
    await channel.messages.edit(cfg.messageId, { embeds: [render(cfg)] });
  });
  queues.set(channel.id, next);
  return next;
}

// ───────────── Slash commands ─────────────
async function handle(i, data, save) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const setup = i.commandName === 'raidlinesetup';

  if (!setup && !data.raidline) return i.editReply('⚠️ Run `/raidlinesetup` first.');

  const channel = setup
    ? i.options.getChannel('channel')
    : await i.guild.channels.fetch(data.raidline.channelId).catch(() => null);
  if (!channel) return i.editReply('❌ The raid line channel no longer exists. Run `/raidlinesetup` again.');

  const me = i.guild.members.me;
  const missing = ['ViewChannel', 'SendMessages', 'EmbedLinks', 'ReadMessageHistory', 'ManageMessages', 'AddReactions']
    .filter(p => !channel.permissionsFor(me).has(PermissionFlagsBits[p]));
  if (missing.length) return i.editReply(`❌ I am missing these permissions in ${channel}: ${missing.join(', ')}`);

  const cfg = {
    clan: setup ? i.options.getString('clan') : data.raidline.clan,
    channelId: channel.id,
    slots: {},
  };
  await post(channel, cfg);
  data.raidline = cfg;
  save();

  return i.editReply(`✅ Raid line list posted in ${channel}`);
}

// ───────────── Messages in the raid line channel ─────────────
// "13" = take line 13. Staff can also write "15 @member".
function parse(content) {
  const text = content
    .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660)
    .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x6f0)
    .trim();
  const m = text.match(/^(?:<@!?(\d+)>\s*)?(\d{1,2})(?:\s*<@!?(\d+)>)?$/);
  if (!m || (m[1] && m[3])) return null;
  const line = Number(m[2]);
  if (line < 1 || line > TOTAL) return null;
  return { line, userId: m[1] ?? m[3] ?? null };
}

async function onMessage(message, data, save) {
  const cfg = data.raidline;
  if (!cfg || message.channelId !== cfg.channelId || message.author.bot || message.system) return;

  const member = message.member ?? await message.guild.members.fetch(message.author.id).catch(() => null);
  if (!member) return;

  const isStaff = member.permissions.has(PermissionFlagsBits.ManageRoles);
  const req = parse(message.content);

  if (!req || (req.userId && !isStaff)) {
    // Members ranked above the bot (and the owner) are left alone
    const above = member.id === message.guild.ownerId ||
      member.roles.highest.position > message.guild.members.me.roles.highest.position;
    if (!above) await message.delete().catch(e => console.warn('Raid line delete failed:', e.message));
    return;
  }

  const userId = req.userId ?? member.id;
  const holder = cfg.slots[req.line];
  if (holder && holder !== userId && !isStaff) return message.react('❌').catch(() => {});

  // One line per person: free the old line first
  for (const [n, id] of Object.entries(cfg.slots)) {
    if (id === userId) delete cfg.slots[n];
  }
  cfg.slots[req.line] = userId;
  save();

  try {
    await refresh(message.channel, cfg);
    await message.react('✅').catch(() => {});
  } catch (e) {
    console.error('Raid line update failed:', e.message);
    await message.react('⚠️').catch(() => {});
  }
}

function register(client, getData, save) {
  client.on(Events.MessageCreate, message => {
    if (!message.guild) return;
    onMessage(message, getData(message.guild.id), save).catch(console.error);
  });
}

module.exports = { commands, handle, register };
