// /rolesetup  -> admins pick a category, mention a role and write its explanation
// /role-info  -> sends the "Roles Information" message (with category buttons) to a channel
// Members press a button and get a private (ephemeral) reply with every role of that category.

const {
  SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, RoleSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, EmbedBuilder,
  ContainerBuilder, SectionBuilder, TextDisplayBuilder, ThumbnailBuilder,
  SeparatorBuilder, SeparatorSpacingSize,
} = require('discord.js');

const EPHEMERAL = MessageFlags.Ephemeral;
const PREFIX = 'ri:';

// Change the names / emojis here if you want
const CATEGORIES = {
  owner:   { label: 'Owner Rank',             emoji: '👑' },
  high:    { label: 'High Rank',              emoji: '⚒️' },
  staff:   { label: 'Staff',                  emoji: '🔨' },
  comp:    { label: 'Competitive Staff',      emoji: '🏆' },
  hosters: { label: 'Hosters',                emoji: '⏱️' },
  misc:    { label: 'Miscellaneous & Stages', emoji: '💎' },
};

const commands = [
  new SlashCommandBuilder()
    .setName('rolesetup')
    .setDescription('Add roles and their explanations to a category')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder()
    .setName('role-info')
    .setDescription('Send the roles information message')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addChannelOption((o) => o.setName('channel').setDescription('Channel to send the message in')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)),
];

const names = commands.map((c) => c.name);
const isMine = (i) =>
  (i.isChatInputCommand() && names.includes(i.commandName)) ||
  (i.customId && i.customId.startsWith(PREFIX));

// ───────────── Setup components ─────────────
const categoryMenu = () =>
  new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(`${PREFIX}cat`).setPlaceholder('Choose a category')
      .addOptions(Object.entries(CATEGORIES).map(([value, c]) => ({ label: c.label, value, emoji: c.emoji }))));

const roleMenu = (cat) =>
  new ActionRowBuilder().addComponents(
    new RoleSelectMenuBuilder().setCustomId(`${PREFIX}role:${cat}`)
      .setPlaceholder(`Mention a role for ${CATEGORIES[cat].label}`).setMinValues(1).setMaxValues(1));

const afterSave = (cat) =>
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${PREFIX}more:${cat}`).setLabel('More info').setEmoji('➕').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`${PREFIX}back`).setLabel('More roles').setEmoji('🔁').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${PREFIX}done`).setLabel('Done').setEmoji('✅').setStyle(ButtonStyle.Success));

// ───────────── The public message ─────────────
function mainMessage(guild, data) {
  const intro = new TextDisplayBuilder().setContent(
    '# Roles Information\nHere is a list of all the roles in the server, along with explanations.\n' +
    'It was made to help members understand what each role is for.');
  const container = new ContainerBuilder();
  const icon = guild.iconURL({ size: 256 });
  if (icon) {
    container.addSectionComponents(
      new SectionBuilder().addTextDisplayComponents(intro).setThumbnailAccessory(new ThumbnailBuilder().setURL(icon)));
  } else {
    container.addTextDisplayComponents(intro);
  }
  container
    .addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent('> Press on the buttons to get information about each Role Category.'));

  const used = Object.keys(CATEGORIES).filter((k) => data.roleinfo?.[k]?.length);
  const buttons = used.map((k) =>
    new ButtonBuilder().setCustomId(`${PREFIX}btn:${k}`).setLabel(CATEGORIES[k].label)
      .setEmoji(CATEGORIES[k].emoji).setStyle(ButtonStyle.Secondary));
  for (let n = 0; n < buttons.length; n += 5) {
    container.addActionRowComponents(new ActionRowBuilder().addComponents(buttons.slice(n, n + 5)));
  }
  return { payload: { components: [container], flags: MessageFlags.IsComponentsV2 }, count: buttons.length };
}

// ───────────── Handler ─────────────
// data = this server's data object, save = save function (same as the other modules)
async function handle(i, data, save) {
  const isAdmin = i.memberPermissions?.has(PermissionFlagsBits.Administrator);
  const deny = () => i.reply({ content: '❌ This is for administrators only.', flags: EPHEMERAL });

  // Public button: show the roles of a category (only the person who pressed sees it)
  if (i.isButton() && i.customId.startsWith(`${PREFIX}btn:`)) {
    const cat = i.customId.split(':')[2];
    const embeds = [];
    for (const e of data.roleinfo?.[cat] ?? []) {
      const role = i.guild.roles.cache.get(e.roleId);
      if (!role) continue; // role was deleted
      const embed = new EmbedBuilder().setTitle(`• ${role.name}`).setDescription(e.text).setColor(role.color || 0x5865f2);
      const img = e.image || role.iconURL({ size: 256 });
      if (img) embed.setThumbnail(img);
      embeds.push(embed);
    }
    if (!embeds.length) return i.reply({ content: 'No roles here yet.', flags: EPHEMERAL });
    return i.reply({ embeds: embeds.slice(0, 10), flags: EPHEMERAL });
  }

  // Everything below is admin-only
  if (!isAdmin) return deny();

  if (i.isChatInputCommand() && i.commandName === 'rolesetup') {
    return i.reply({ content: '**Step 1:** choose a category', components: [categoryMenu()], flags: EPHEMERAL });
  }

  if (i.isChatInputCommand() && i.commandName === 'role-info') {
    const channel = i.options.getChannel('channel', true);
    const { payload, count } = mainMessage(i.guild, data);
    if (!count) return i.reply({ content: '❌ No roles added yet. Use `/rolesetup` first.', flags: EPHEMERAL });
    try {
      await channel.send(payload);
    } catch (e) {
      console.error(e);
      return i.reply({ content: '❌ I could not send the message there. Check my permissions in that channel.', flags: EPHEMERAL });
    }
    return i.reply({ content: `✅ Sent to ${channel}`, flags: EPHEMERAL });
  }

  if (i.isStringSelectMenu() && i.customId === `${PREFIX}cat`) {
    const cat = i.values[0];
    return i.update({ content: `**${CATEGORIES[cat].emoji} ${CATEGORIES[cat].label}** — mention the role:`, components: [roleMenu(cat)] });
  }

  if (i.isRoleSelectMenu() && i.customId.startsWith(`${PREFIX}role:`)) {
    const cat = i.customId.split(':')[2];
    const role = i.roles.first();
    return i.showModal(
      new ModalBuilder().setCustomId(`${PREFIX}modal:${cat}:${role.id}`).setTitle(role.name.slice(0, 45))
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('text').setLabel('Role description')
              .setStyle(TextInputStyle.Paragraph).setMaxLength(1000).setRequired(true)),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder().setCustomId('image').setLabel('Image URL (optional)')
              .setStyle(TextInputStyle.Short).setPlaceholder('Leave empty to use the role icon').setRequired(false))));
  }

  if (i.isModalSubmit() && i.customId.startsWith(`${PREFIX}modal:`)) {
    const [, , cat, roleId] = i.customId.split(':');
    const text = i.fields.getTextInputValue('text');
    const image = i.fields.getTextInputValue('image').trim();
    data.roleinfo ??= {};
    const list = (data.roleinfo[cat] ??= []);
    const entry = { roleId, text, image: /^https?:\/\//.test(image) ? image : null };
    const idx = list.findIndex((e) => e.roleId === roleId);
    if (idx >= 0) list[idx] = entry; else list.push(entry); // same role again = overwrite
    save();
    return i.update({
      content: `✅ Saved <@&${roleId}> in **${CATEGORIES[cat].label}**.\nAdd another role to this category, or go to another one.`,
      components: [afterSave(cat)],
      allowedMentions: { parse: [] },
    });
  }

  if (i.isButton() && i.customId.startsWith(`${PREFIX}more:`)) {
    const cat = i.customId.split(':')[2];
    return i.update({ content: `**${CATEGORIES[cat].emoji} ${CATEGORIES[cat].label}** — mention another role:`, components: [roleMenu(cat)] });
  }
  if (i.isButton() && i.customId === `${PREFIX}back`) {
    return i.update({ content: '**Step 1:** choose a category', components: [categoryMenu()] });
  }
  if (i.isButton() && i.customId === `${PREFIX}done`) {
    return i.update({ content: '✅ Done. Use `/role-info` to send the message.', components: [] });
  }
}

module.exports = { commands, handle, isMine };
