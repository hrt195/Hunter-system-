require('dotenv').config();
const fs = require('fs');
const path = require('path');
const {
  Client, GatewayIntentBits, PermissionFlagsBits, SlashCommandBuilder,
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder,
  ChannelType, MessageFlags, Events,
} = require('discord.js');
const raid = require('./raid');
const warn = require('./warn');
const raidline = require('./raidline');
const panels = require('./panels');
const roleinfo = require('./roleinfo');
const tagpanel = require('./tagpanel');
const voice = require('./voice');
const assistant = require('./assistant');

// Token: from the host's environment variables (TOKEN) or from config.json
let TOKEN = process.env.TOKEN;
if (!TOKEN) {
  try { TOKEN = require('./config.json').token; } catch { /* no file */ }
}
if (!TOKEN || TOKEN.includes('الصق')) {
  console.error('❌ Token not found. Set the TOKEN variable on your host or put it in config.json.');
  process.exit(1);
}

const NICK = '{BLACKLIST}';
const EPHEMERAL = MessageFlags.Ephemeral;

// ───────────── Storage (JSON file) ─────────────
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'blacklist.json');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : {};
const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
const g = (id) =>
  (db[id] ??= {
    roleId: null, appealsId: null, logId: null, staffId: null,
    locked: false, panelId: null, panelImage: null,
    ticketCount: 0, categoryId: null, users: {},
  });

// Allowed panel image types (static images + GIF)
const ALLOWED_IMAGES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
};
const MAX_IMAGE_SIZE = 8 * 1024 * 1024; // 8 MB

// ───────────── Commands ─────────────
const commands = [
  new SlashCommandBuilder()
    .setName('blacklist')
    .setDescription('Blacklist system')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addSubcommand((s) =>
      s.setName('setup').setDescription('Set the blacklist role and the appeals channel')
        .addRoleOption((o) => o.setName('role').setDescription('Blacklist role').setRequired(true))
        .addChannelOption((o) =>
          o.setName('channel').setDescription('The only channel blacklisted members can see (appeals)')
            .addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addChannelOption((o) =>
          o.setName('log').setDescription('Log channel (optional)').addChannelTypes(ChannelType.GuildText))
        .addRoleOption((o) => o.setName('staff').setDescription('Staff role pinged in tickets (optional)')))
    .addSubcommand((s) =>
      s.setName('add').setDescription('Add a member to the blacklist')
        .addUserOption((o) => o.setName('user').setDescription('The member').setRequired(true))
        .addStringOption((o) => o.setName('reason').setDescription('Reason').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Show all blacklisted members'))
    .addSubcommand((s) =>
      s.setName('setimage').setDescription('Set the image or GIF shown under the ticket panel')
        .addAttachmentOption((o) =>
          o.setName('image').setDescription('PNG, JPG, WEBP or GIF').setRequired(true)))
    .addSubcommand((s) => s.setName('removeimage').setDescription('Remove the image from the ticket panel'))
    .addSubcommand((s) =>
      s.setName('ticketcategory').setDescription('Set the category where ticket channels are created')
        .addChannelOption((o) =>
          o.setName('category').setDescription('The category')
            .addChannelTypes(ChannelType.GuildCategory).setRequired(true))),
  new SlashCommandBuilder()
    .setName('unblacklist')
    .setDescription('Remove a member from the blacklist')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addUserOption((o) => o.setName('user').setDescription('The member').setRequired(true))
    .addStringOption((o) => o.setName('reason').setDescription('Reason').setRequired(true)),
];

commands.push(raid.command, warn.command, ...raidline.commands, ...panels.commands, ...roleinfo.commands, ...tagpanel.commands, ...voice.commands);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates, // needed for the voice assistant
  ],
});
raidline.register(client, g, save);
assistant.register(client); // Jarvis text chat + commands
voice.register(client); // welcome messages set up by voice

const NOT_SETUP = '⚠️ The system is not set up yet. Run `/blacklist setup` and choose the role and channel first.';

// ───────────── Helpers ─────────────
async function log(guild, embed) {
  const id = g(guild.id).logId;
  if (!id) return;
  const ch = await guild.channels.fetch(id).catch(() => null);
  ch?.send({ embeds: [embed] }).catch(() => {});
}

async function getRole(guild) {
  const id = g(guild.id).roleId;
  return id ? guild.roles.fetch(id).catch(() => null) : null;
}

// Lock a channel for the blacklist role (only the appeals channel stays visible)
async function lockChannel(channel, role, appealsId) {
  if (!channel?.permissionOverwrites) return;
  const isAppeals = channel.id === appealsId;
  await channel.permissionOverwrites.edit(
    role,
    isAppeals
      ? { ViewChannel: true, ReadMessageHistory: true, SendMessages: false, SendMessagesInThreads: true }
      : { ViewChannel: false },
  ).catch((e) => console.warn(`Could not lock ${channel.name}:`, e.message));
}

async function lockAll(guild, role) {
  const data = g(guild.id);
  const channels = await guild.channels.fetch();
  for (const ch of channels.values()) await lockChannel(ch, role, data.appealsId);
  data.locked = true;
  save();
}

// ───────────── Ticket panel (Arabic + English) ─────────────
function panelPayload(data) {
  const embed = new EmbedBuilder()
    .setColor(0x2b2d31)
    .setDescription(
      '__📩 Blacklist Appeal | طلب رفع البلاك ليست__\n\n' +
      '__**🇬🇧 English**__\n\n' +
      '__**If you believe you were blacklisted by mistake, or you want your blacklist removed, ' +
      'press the button below to open a private appeal ticket.**__\n\n' +
      '• __Explain clearly why your blacklist should be removed.__\n' +
      '• __Be honest and respectful, and attach proof if you have any.__\n' +
      '• __Open only one ticket and wait for a staff member to reply.__\n\n' +
      '━━━━━━━━━━━━━━━━━━\n\n' +
      '__**🇸🇦 العربية**__\n\n' +
      '__**إذا كنت ترى أنه تم وضعك في البلاك ليست بالخطأ، أو تريد رفع البلاك ليست عنك، ' +
      'اضغط على الزر بالأسفل لفتح تذكرة خاصة.**__\n\n' +
      '• __اشرح بوضوح سبب طلبك لرفع البلاك ليست.__\n' +
      '• __كن صادقاً ومحترماً، وأرفق إثباتاً إن وجد.__\n' +
      '• __افتح تذكرة واحدة فقط وانتظر رد أحد أفراد الإدارة.__',
    );

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('open_appeal').setLabel('Open Ticket | فتح تذكرة')
      .setEmoji('📩').setStyle(ButtonStyle.Primary),
  );

  const files = [];
  if (data.panelImage) {
    const file = path.join(DATA_DIR, data.panelImage);
    if (fs.existsSync(file)) {
      const name = `panel${path.extname(data.panelImage)}`;
      embed.setImage(`attachment://${name}`);
      files.push(new AttachmentBuilder(file, { name }));
    }
  }

  return { embeds: [embed], components: [row], files };
}

// Posts the panel, or updates it if it already exists
async function ensurePanel(guild) {
  const data = g(guild.id);
  if (!data.appealsId) return;
  const ch = await guild.channels.fetch(data.appealsId).catch(() => null);
  if (!ch?.isTextBased()) return;

  const existing = data.panelId ? await ch.messages.fetch(data.panelId).catch(() => null) : null;
  if (existing) {
    // attachments: [] clears the old image so the new one (or none) replaces it
    const edited = await existing.edit({ ...panelPayload(data), attachments: [] }).catch((e) => {
      console.warn('Panel edit failed, re-sending:', e.message);
      return null;
    });
    if (edited) return;
    await existing.delete().catch(() => {});
  }
  const msg = await ch.send(panelPayload(data));
  data.panelId = msg.id;
  save();
}

async function setupGuild(guild) {
  await guild.commands.set(commands.map((c) => c.toJSON()));
  const data = g(guild.id);
  const role = await getRole(guild);
  if (!role) return;
  if (!data.locked) await lockAll(guild, role);
  await ensurePanel(guild);
}

// Blacklist: remove all roles (except bot/booster roles), add blacklist role, change nickname
async function applyBlacklist(member, role) {
  const managed = member.roles.cache.filter((r) => r.managed).map((r) => r.id);
  await member.roles.set([...managed, role.id], 'Blacklist');
  await member.setNickname(NICK, 'Blacklist').catch(() => {});
}

// ───────────── /blacklist setup ─────────────
async function cmdSetup(i) {
  if (!i.memberPermissions.has(PermissionFlagsBits.Administrator)) {
    return i.reply({ content: '❌ This command is for administrators only.', flags: EPHEMERAL });
  }
  await i.deferReply({ flags: EPHEMERAL });
  const { guild } = i;
  const role = i.options.getRole('role');
  const appeals = i.options.getChannel('channel');
  const logCh = i.options.getChannel('log');
  const staff = i.options.getRole('staff');
  const me = guild.members.me;

  if (role.id === guild.id || role.managed) return i.editReply('❌ Choose a normal role (not @everyone or a bot role).');
  if (role.permissions.has(PermissionFlagsBits.Administrator)) {
    return i.editReply('❌ The blacklist role must not have the Administrator permission.');
  }
  if (role.position >= me.roles.highest.position) {
    return i.editReply('❌ The bot\'s role must be **above** the blacklist role. Move it up in Server Settings → Roles.');
  }

  const data = g(guild.id);
  Object.assign(data, {
    roleId: role.id,
    appealsId: appeals.id,
    logId: logCh?.id ?? null,
    staffId: staff?.id ?? null,
    locked: false,
    panelId: null,
  });
  save();

  await i.editReply('⏳ Locking channels, please wait...');
  await lockAll(guild, role);
  await ensurePanel(guild);
  return i.editReply(
    `✅ Setup complete\nRole: ${role}\nAppeals channel: ${appeals}` +
    `${logCh ? `\nLog channel: ${logCh}` : ''}${staff ? `\nStaff role: ${staff}` : ''}`,
  );
}

// ───────────── /blacklist setimage ─────────────
async function cmdSetImage(i) {
  await i.deferReply({ flags: EPHEMERAL });
  const { guild } = i;
  const data = g(guild.id);
  if (!data.appealsId) return i.editReply(NOT_SETUP);

  const att = i.options.getAttachment('image');
  const type = (att.contentType || '').split(';')[0].toLowerCase();
  const ext = ALLOWED_IMAGES[type];
  if (!ext) return i.editReply('❌ Only static images (PNG, JPG, WEBP) or GIFs are allowed.');
  if (att.size > MAX_IMAGE_SIZE) return i.editReply('❌ The file is too large. Maximum size is 8 MB.');

  let buf;
  try {
    const res = await fetch(att.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    console.error(e);
    return i.editReply('❌ Could not download the file. Try again.');
  }

  // Remove the old image file if there is one
  if (data.panelImage) fs.rmSync(path.join(DATA_DIR, data.panelImage), { force: true });

  const file = `panel_${guild.id}.${ext}`;
  fs.writeFileSync(path.join(DATA_DIR, file), buf);
  data.panelImage = file;
  save();

  await ensurePanel(guild);
  return i.editReply('✅ The ticket panel image has been updated.');
}

// ───────────── /blacklist removeimage ─────────────
async function cmdRemoveImage(i) {
  await i.deferReply({ flags: EPHEMERAL });
  const { guild } = i;
  const data = g(guild.id);
  if (!data.panelImage) return i.editReply('❌ The ticket panel has no image.');

  fs.rmSync(path.join(DATA_DIR, data.panelImage), { force: true });
  data.panelImage = null;
  save();

  await ensurePanel(guild);
  return i.editReply('✅ The ticket panel image has been removed.');
}

// ───────────── /blacklist add ─────────────
async function cmdAdd(i) {
  await i.deferReply();
  const { guild } = i;
  const data = g(guild.id);
  const role = await getRole(guild);
  if (!role) return i.editReply(NOT_SETUP);

  const target = i.options.getMember('user');
  const reason = i.options.getString('reason');
  const me = guild.members.me;

  if (!target) return i.editReply('❌ That member is not in the server.');
  if (target.user.bot) return i.editReply('❌ You can\'t blacklist a bot.');
  if (target.id === i.user.id) return i.editReply('❌ You can\'t blacklist yourself.');
  if (target.id === guild.ownerId) return i.editReply('❌ You can\'t blacklist the server owner.');
  if (data.users[target.id]) return i.editReply('❌ This member is already blacklisted.');

  const isOwner = i.user.id === guild.ownerId;
  const tp = target.roles.highest.position;
  if (tp >= me.roles.highest.position || (!isOwner && tp >= i.member.roles.highest.position)) {
    return i.editReply('❌ That member\'s highest role is equal to or higher than mine or yours.');
  }

  const rec = {
    reason,
    by: i.user.id,
    at: Math.floor(Date.now() / 1000),
    roles: target.roles.cache.filter((r) => !r.managed && r.id !== guild.id && r.id !== role.id).map((r) => r.id),
    nick: target.nickname,
    thread: null,
  };
  data.users[target.id] = rec;
  save();

  try {
    await applyBlacklist(target, role);
  } catch (e) {
    delete data.users[target.id];
    save();
    console.error(e);
    return i.editReply('❌ Could not apply the blacklist. Make sure the bot has Manage Roles and its role is above the member\'s roles.');
  }

  target.send(
    `🚫 You have been blacklisted in **${guild.name}**\nReason: ${reason}\n` +
    `${data.appealsId ? `You can open an appeal ticket here: <#${data.appealsId}>` : ''}`,
  ).catch(() => {});

  const embed = new EmbedBuilder().setColor(0xed4245).setTitle('🚫 Member Blacklisted')
    .addFields(
      { name: 'Member', value: `${target} (${target.id})` },
      { name: 'Reason', value: reason },
      { name: 'By', value: `${i.user}` },
    ).setTimestamp();
  log(guild, embed);
  return i.editReply({ embeds: [embed] });
}

// ───────────── /unblacklist ─────────────
async function cmdRemove(i) {
  await i.deferReply();
  const { guild } = i;
  const data = g(guild.id);
  const role = await getRole(guild);
  if (!role) return i.editReply(NOT_SETUP);

  const user = i.options.getUser('user');
  const reason = i.options.getString('reason');
  const rec = data.users[user.id];
  if (!rec) return i.editReply('❌ This member is not blacklisted.');

  const me = guild.members.me;
  const member = await guild.members.fetch(user.id).catch(() => null);

  if (member) {
    const restore = rec.roles.filter((id) => {
      const r = guild.roles.cache.get(id);
      return r && !r.managed && r.position < me.roles.highest.position;
    });
    const current = member.roles.cache.filter((r) => r.id !== guild.id && r.id !== role.id).map((r) => r.id);
    try {
      await member.roles.set([...new Set([...current, ...restore])], 'Unblacklist');
      await member.setNickname(rec.nick, 'Unblacklist').catch(() => {});
    } catch (e) {
      console.error(e);
      return i.editReply('❌ Could not restore the roles. Make sure the bot\'s role is above them.');
    }
    member.send(`✅ Your blacklist in **${guild.name}** has been removed.\nReason: ${reason}`).catch(() => {});
  }

  // Close the ticket if there is one (Arabic + English)
  const ticketId = rec.ticket ?? rec.thread;
  if (ticketId) {
    const t = await client.channels.fetch(ticketId).catch(() => null);
    if (t) {
      const isThread = t.isThread?.();
      await t.send(
        '✅ **Blacklist removed. This ticket is now closed.**\n' +
        '✅ **تم رفع البلاك ليست. تم إغلاق هذه التذكرة.**' +
        (isThread ? '' : '\n\n⏳ This channel will be deleted in 10 seconds | سيتم حذف هذه الروم بعد 10 ثواني'),
      ).catch(() => {});
      if (isThread) {
        // Old tickets that were created as private threads
        await t.setLocked(true).catch(() => {});
        await t.setArchived(true).catch(() => {});
      } else {
        setTimeout(() => t.delete('Blacklist removed').catch(() => {}), 10_000);
      }
    }
  }

  delete data.users[user.id];
  save();

  const embed = new EmbedBuilder().setColor(0x57f287).setTitle('✅ Blacklist Removed')
    .addFields(
      { name: 'Member', value: `${user} (${user.id})` },
      { name: 'Reason', value: reason },
      { name: 'By', value: `${i.user}` },
    ).setTimestamp();
  log(guild, embed);
  return i.editReply({ embeds: [embed] });
}

// ───────────── /blacklist list ─────────────
async function cmdList(i) {
  const entries = Object.entries(g(i.guild.id).users);
  if (!entries.length) return i.reply('✅ Nobody is blacklisted.');
  let desc = entries
    .map(([id, r], n) => `**${n + 1}.** <@${id}> — ${r.reason}\n└ By <@${r.by}> • <t:${r.at}:R>`)
    .join('\n');
  if (desc.length > 4000) desc = desc.slice(0, 4000) + '\n…';
  return i.reply({
    embeds: [new EmbedBuilder().setColor(0x2b2d31).setTitle(`🚫 Blacklist (${entries.length})`).setDescription(desc)],
  });
}

// ───────────── Open ticket button (Arabic + English) ─────────────
async function openAppeal(i) {
  await i.deferReply({ flags: EPHEMERAL });
  const { guild } = i;
  const data = g(guild.id);
  const rec = data.users[i.user.id];
  if (!rec) {
    return i.editReply('❌ You are not blacklisted.\n❌ أنت لست في البلاك ليست.');
  }

  // Already has an open ticket?
  const oldId = rec.ticket ?? rec.thread;
  if (oldId) {
    const old = await client.channels.fetch(oldId).catch(() => null);
    if (old && !(old.isThread?.() && old.archived)) {
      return i.editReply(`You already have an open ticket: ${old}\nلديك تذكرة مفتوحة بالفعل: ${old}`);
    }
  }

  // Ticket number: keeps increasing forever (1, 2, 3 ... 1000000 ...)
  data.ticketCount = (data.ticketCount ?? 0) + 1;
  const num = data.ticketCount;
  save();

  // Category: the one set by /blacklist ticketcategory, otherwise the appeals channel's category
  const appealsCh = await guild.channels.fetch(data.appealsId).catch(() => null);
  let parent = data.categoryId ?? appealsCh?.parentId ?? null;
  if (parent && !guild.channels.cache.has(parent)) parent = null;

  const me = guild.members.me;
  const memberPerms = [
    PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles,
    PermissionFlagsBits.EmbedLinks,
  ];
  const overwrites = [
    { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
    {
      id: me.id,
      allow: [
        PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.EmbedLinks,
      ],
    },
    { id: i.user.id, allow: memberPerms },
  ];
  if (data.staffId) overwrites.push({ id: data.staffId, allow: memberPerms });

  let channel;
  try {
    channel = await guild.channels.create({
      name: `black-${num}`,
      type: ChannelType.GuildText,
      parent,
      topic: `Blacklist appeal | ${i.user.tag} (${i.user.id})`,
      permissionOverwrites: overwrites,
    });
  } catch (e) {
    console.error(e);
    if (data.ticketCount === num) { data.ticketCount = num - 1; save(); }
    return i.editReply(
      '❌ Could not create the ticket. Make sure the bot has the Manage Channels permission.\n' +
      '❌ تعذر فتح التذكرة، تأكد أن البوت لديه صلاحية Manage Channels.',
    );
  }

  rec.ticket = channel.id;
  delete rec.thread;
  save();

  await channel.send({
    content:
    `${i.user} ${data.staffId ? `<@&${data.staffId}>` : ''}\n\n` +
    `**Blacklist reason | سبب البلاك ليست:** ${rec.reason}\n\n` +
    '**🇬🇧 English:** Please explain why your blacklist should be removed and wait for a staff member to reply.\n' +
    '**🇸🇦 العربية:** الرجاء كتابة سبب طلبك لرفع البلاك ليست وانتظار رد أحد أفراد الإدارة.',
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('close_ticket').setLabel('Close Ticket | إغلاق التذكرة')
          .setEmoji('🔒').setStyle(ButtonStyle.Danger),
      ),
    ],
  });
  return i.editReply(`✅ Your ticket has been opened: ${channel}\n✅ تم فتح تذكرتك: ${channel}`);
}

// ───────────── Close ticket button (staff only) ─────────────
async function closeTicket(i) {
  const data = g(i.guild.id);
  const isStaff =
    i.memberPermissions.has(PermissionFlagsBits.ManageRoles) ||
    (data.staffId && i.member.roles.cache.has(data.staffId));
  if (!isStaff) {
    return i.reply({
      content: '❌ Only staff can close tickets.\n❌ فقط الإدارة تستطيع إغلاق التذاكر.',
      flags: EPHEMERAL,
    });
  }

  // Find the ticket owner and free them to open a new ticket later (they stay blacklisted)
  const entry = Object.entries(data.users).find(([, r]) => (r.ticket ?? r.thread) === i.channel.id);
  if (entry) {
    entry[1].ticket = null;
    delete entry[1].thread;
    save();
  }

  await i.reply(
    `🔒 Ticket closed by ${i.user}. This channel will be deleted in 10 seconds.\n` +
    `🔒 تم إغلاق التذكرة بواسطة ${i.user}. سيتم حذف هذه الروم بعد 10 ثواني.`,
  );

  const embed = new EmbedBuilder().setColor(0xfee75c).setTitle('🔒 Ticket Closed')
    .addFields(
      { name: 'Ticket', value: i.channel.name },
      { name: 'Member', value: entry ? `<@${entry[0]}> (${entry[0]})` : 'Unknown' },
      { name: 'By', value: `${i.user}` },
    ).setTimestamp();
  log(i.guild, embed);

  const ch = i.channel;
  setTimeout(() => ch.delete('Ticket closed').catch(() => {}), 10_000);
}

// ───────────── /blacklist ticketcategory ─────────────
async function cmdTicketCategory(i) {
  const category = i.options.getChannel('category');
  const data = g(i.guild.id);
  data.categoryId = category.id;
  save();
  return i.reply({ content: `✅ Ticket channels will now be created in **${category.name}**.`, flags: EPHEMERAL });
}

// ───────────── Events ─────────────
client.once(Events.ClientReady, async () => {
  console.log(`✅ Logged in as ${client.user.tag}`);
  for (const guild of client.guilds.cache.values()) {
    await setupGuild(guild).catch((e) => console.error('Setup error:', e));
  }
});

client.on(Events.GuildCreate, (guild) => setupGuild(guild).catch(console.error));

// New channels are locked automatically for the blacklist role
client.on(Events.ChannelCreate, async (ch) => {
  if (!ch.guild) return;
  const role = await getRole(ch.guild);
  if (role) await lockChannel(ch, role, g(ch.guild.id).appealsId);
});

// If a blacklisted member leaves and rejoins, the blacklist is re-applied
client.on(Events.GuildMemberAdd, async (member) => {
  if (!g(member.guild.id).users[member.id]) return;
  const role = await getRole(member.guild);
  if (role) await applyBlacklist(member, role).catch(console.error);
});

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (i.guild && roleinfo.isMine(i)) return await roleinfo.handle(i, g(i.guild.id), save);
    if (i.isButton() && i.customId === 'open_appeal') return await openAppeal(i);
    if (i.isButton() && i.customId === 'close_ticket') return await closeTicket(i);
    if (i.isButton() && i.customId.startsWith('panel:')) return await panels.button(i, g(i.guild.id));
    if (!i.isChatInputCommand()) return;
    if (tagpanel.isMine(i)) return await tagpanel.handle(i, g(i.guild.id), save);
    if (voice.isMine(i)) return await voice.handle(i);
    if (panels.commands.some((c) => c.name === i.commandName)) return await panels.handle(i, g(i.guild.id), save);
    if (i.commandName === 'raid') return await raid.handle(i); // متاح للكل
    if (i.commandName === 'warn') return await warn.handle(i, g(i.guild.id), save);

    if (!i.memberPermissions.has(PermissionFlagsBits.ManageRoles)) {
      return i.reply({ content: '❌ You don\'t have permission to use this.', flags: EPHEMERAL });
    }

    if (i.commandName === 'blacklist') {
      const sub = i.options.getSubcommand();
      if (sub === 'setup') return await cmdSetup(i);
      if (sub === 'add') return await cmdAdd(i);
      if (sub === 'setimage') return await cmdSetImage(i);
      if (sub === 'removeimage') return await cmdRemoveImage(i);
      if (sub === 'ticketcategory') return await cmdTicketCategory(i);
      return await cmdList(i);
    }
    if (i.commandName === 'unblacklist') return await cmdRemove(i);
    if (i.commandName === 'raidline' || i.commandName === 'raidlinesetup') {
      return await raidline.handle(i, g(i.guild.id), save);
    }
  } catch (e) {
    console.error(e);
    const msg = { content: '❌ Something went wrong.', flags: EPHEMERAL };
    if (i.deferred || i.replied) i.followUp(msg).catch(() => {});
    else i.reply(msg).catch(() => {});
  }
});

client.login(TOKEN);
