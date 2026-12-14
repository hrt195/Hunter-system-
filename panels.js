const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ChannelType, MessageFlags, PermissionFlagsBits } = require('discord.js');

const WEBHOOK_NAME = 'Role Panels';
const EPHEMERAL = MessageFlags.Ephemeral;

const PANELS = {
  'ping-roles': {
    title: '➥ Role Pings',
    text: '» Each button gives you a role that notifies you whenever the event is happening.',
    roles: ['Content Creation', 'International Events', 'War Ping',
      'Giveaway Ping', 'GameNight Ping', 'Server Ping'],
    single: false,
  },
  'region-roles': {
    title: '➥ Region Roles',
    text: '» Click the buttons below to choose your region.',
    roles: ['Europe', 'Asia', 'Oceania', 'North America', 'South America'],
    single: true, // one region per member
  },
  'character-roles': {
    title: '➥ Character Roles',
    text: '» Pick which character you main or like. These roles show your favorite character.',
    roles: ['Genos', 'Saitama', 'Sonic', 'Metal Bat', 'Atomic', 'Tatsumaki', 'Garou', 'Monster Garou'],
    single: false,
  },
};

// A button must never hand out a role with staff powers
const STAFF_PERMS = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels',
  'ManageMessages', 'ManageWebhooks', 'KickMembers', 'BanMembers', 'ModerateMembers', 'MentionEveryone']
  .map((p) => PermissionFlagsBits[p]);

const commands = Object.keys(PANELS).map((name) =>
  new SlashCommandBuilder()
    .setName(name)
    .setDescription(`Post the ${name.replace('-', ' ')} panel in this channel`)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator));

// /pingsetup: choose the roles and the text that /ping-roles sends
commands.push(new SlashCommandBuilder()
  .setName('pingsetup')
  .setDescription('Choose the roles and text of the ping panel')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addStringOption((o) => o.setName('roles')
    .setDescription('Mention the roles, e.g. @War @Giveaway').setRequired(true))
  .addStringOption((o) => o.setName('text')
    .setDescription('Panel message (use \\n for a new line)').setMaxLength(4000)));

async function setup(i, data, save) {
  await i.deferReply({ flags: EPHEMERAL });
  const ids = [...new Set([...i.options.getString('roles').matchAll(/<@&(\d+)>/g)].map((m) => m[1]))];
  if (!ids.length || ids.length > 25) return i.editReply('❌ Mention between 1 and 25 roles.');

  const roles = await i.guild.roles.fetch();
  const me = await i.guild.members.fetchMe();
  for (const id of ids) {
    const role = roles.get(id);
    if (!role) return i.editReply('❌ One of these roles does not exist.');
    if (role.id === i.guild.id || role.managed || me.roles.highest.comparePositionTo(role) <= 0) {
      return i.editReply(`❌ I cannot give **${role.name}**. Move my role above it.`);
    }
    if (STAFF_PERMS.some((p) => role.permissions.has(p, false))) {
      return i.editReply(`❌ **${role.name}** has staff permissions, so it cannot be in the panel.`);
    }
  }

  const text = i.options.getString('text')?.replaceAll('\\n', '\n')
    ?? data.pingPanel?.text ?? PANELS['ping-roles'].text;
  data.pingPanel = { roles: ids, text };
  save();
  return i.editReply('✅ Saved. Now use /ping-roles to send the panel.');
}

function payload(key, guild, data) {
  const panel = PANELS[key];
  const custom = key === 'ping-roles' ? data.pingPanel : null;
  const items = custom
    ? custom.roles.map((id) => guild.roles.cache.get(id)).filter(Boolean)
      .map((r) => ({ value: r.id, label: r.name.slice(0, 80) }))
    : panel.roles.map((name) => ({ value: name, label: name }));
  const buttons = items.map(({ value, label }) => new ButtonBuilder()
    .setCustomId(`panel:${key}:${value}`).setLabel(label).setStyle(ButtonStyle.Secondary));
  const rows = [];
  for (let n = 0; n < buttons.length; n += 5) {
    rows.push(new ActionRowBuilder().addComponents(buttons.slice(n, n + 5)));
  }
  const embed = new EmbedBuilder().setColor(0xed4245).setTitle(panel.title).setDescription(custom?.text ?? panel.text);
  return { embeds: [embed], components: rows };
}

// /pingsetup, /ping-roles, /region-roles, /character-roles
async function handle(i, data, save) {
  if (!i.memberPermissions.has(PermissionFlagsBits.Administrator)) {
    return i.reply({ content: '❌ This command is for administrators only.', flags: EPHEMERAL });
  }
  if (i.commandName === 'pingsetup') return setup(i, data, save);
  await i.deferReply({ flags: EPHEMERAL });
  const { guild, channel, commandName: key } = i;
  if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
    return i.editReply('❌ Use this command in a normal text channel.');
  }

  try {
    const roles = await guild.roles.fetch();
    const custom = key === 'ping-roles' ? data.pingPanel : null;
    if (custom && !custom.roles.some((id) => roles.has(id))) {
      return i.editReply('❌ The saved roles were deleted. Use /pingsetup again.');
    }
    for (const name of custom ? [] : PANELS[key].roles) {
      if (!roles.some((r) => r.name === name)) await guild.roles.create({ name, permissions: [] });
    }

    const hooks = await channel.fetchWebhooks();
    const hook = hooks.find((h) => h.name === WEBHOOK_NAME && h.owner?.id === i.client.user.id)
      ?? await channel.createWebhook({ name: WEBHOOK_NAME });

    // Discord rejects webhook names containing "discord" or "clyde"
    const username = /discord|clyde/i.test(guild.name) ? WEBHOOK_NAME : guild.name.slice(0, 80);
    await hook.send({ ...payload(key, guild, data), username, avatarURL: guild.iconURL() ?? undefined });
  } catch (e) {
    console.error(e);
    return i.editReply('❌ Could not post the panel. The bot needs: View Channel, Manage Roles, Manage Webhooks.');
  }
  return i.editReply('✅ Panel sent.');
}

// Role button click: gives the role, or removes it if the member already has it
async function button(i, data) {
  await i.deferReply({ flags: EPHEMERAL });
  const [, key, name] = i.customId.split(':');
  const panel = PANELS[key];
  const chosen = key === 'ping-roles' && data.pingPanel?.roles.includes(name);
  if (!chosen && !panel?.roles.includes(name)) return i.editReply('❌ This button is no longer used.');
  if (data.users[i.user.id]) return i.editReply('❌ Blacklisted members cannot take roles.');

  const role = chosen
    ? i.guild.roles.cache.get(name)
    : i.guild.roles.cache.find((r) => r.name === name);
  if (!role) return i.editReply('❌ This role no longer exists. Please tell an admin.');
  if (STAFF_PERMS.some((p) => role.permissions.has(p, false))) {
    return i.editReply('❌ This role has staff permissions, so I will not give it.');
  }

  try {
    const { member } = i;
    if (member.roles.cache.has(role.id)) {
      await member.roles.remove(role);
      return i.editReply(`➖ Removed **${role.name}**.`);
    }
    if (panel.single) {
      const old = member.roles.cache.filter((r) => panel.roles.includes(r.name));
      if (old.size) await member.roles.remove(old);
    }
    await member.roles.add(role);
    return i.editReply(`✅ You now have **${role.name}**.`);
  } catch (e) {
    console.error(e);
    return i.editReply('❌ I cannot manage this role. Move my role above it.');
  }
}

module.exports = { commands, handle, button };
