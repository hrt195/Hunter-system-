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

function payload(key) {
  const panel = PANELS[key];
  const buttons = panel.roles.map((role) => new ButtonBuilder()
    .setCustomId(`panel:${key}:${role}`).setLabel(role).setStyle(ButtonStyle.Secondary));
  const rows = [];
  for (let n = 0; n < buttons.length; n += 5) {
    rows.push(new ActionRowBuilder().addComponents(buttons.slice(n, n + 5)));
  }
  const embed = new EmbedBuilder().setColor(0xed4245).setTitle(panel.title).setDescription(panel.text);
  return { embeds: [embed], components: rows };
}

// /ping-roles, /region-roles, /character-roles
async function handle(i) {
  if (!i.memberPermissions.has(PermissionFlagsBits.Administrator)) {
    return i.reply({ content: '❌ This command is for administrators only.', flags: EPHEMERAL });
  }
  await i.deferReply({ flags: EPHEMERAL });
  const { guild, channel, commandName: key } = i;
  if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) {
    return i.editReply('❌ Use this command in a normal text channel.');
  }

  try {
    const roles = await guild.roles.fetch();
    for (const name of PANELS[key].roles) {
      if (!roles.some((r) => r.name === name)) await guild.roles.create({ name, permissions: [] });
    }

    const hooks = await channel.fetchWebhooks();
    const hook = hooks.find((h) => h.name === WEBHOOK_NAME && h.owner?.id === i.client.user.id)
      ?? await channel.createWebhook({ name: WEBHOOK_NAME });

    // Discord rejects webhook names containing "discord" or "clyde"
    const username = /discord|clyde/i.test(guild.name) ? WEBHOOK_NAME : guild.name.slice(0, 80);
    await hook.send({ ...payload(key), username, avatarURL: guild.iconURL() ?? undefined });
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
  if (!panel?.roles.includes(name)) return i.editReply('❌ This button is no longer used.');
  if (data.users[i.user.id]) return i.editReply('❌ Blacklisted members cannot take roles.');

  const role = i.guild.roles.cache.find((r) => r.name === name);
  if (!role) return i.editReply('❌ This role no longer exists. Please tell an admin.');
  if (STAFF_PERMS.some((p) => role.permissions.has(p, false))) {
    return i.editReply('❌ This role has staff permissions, so I will not give it.');
  }

  try {
    const { member } = i;
    if (member.roles.cache.has(role.id)) {
      await member.roles.remove(role);
      return i.editReply(`➖ Removed **${name}**.`);
    }
    if (panel.single) {
      const old = member.roles.cache.filter((r) => panel.roles.includes(r.name));
      if (old.size) await member.roles.remove(old);
    }
    await member.roles.add(role);
    return i.editReply(`✅ You now have **${name}**.`);
  } catch (e) {
    console.error(e);
    return i.editReply('❌ I cannot manage this role. Move my role above it.');
  }
}

module.exports = { commands, handle, button };
