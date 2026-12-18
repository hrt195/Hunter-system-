// /roleinfosetup -> admins pick a category, mention a role and write its explanation
// /unroleinfo    -> admins pick a category, then a role, and that role + its explanation are deleted
// /roleinfo     -> sends the "Roles Information" message (with category buttons) to a channel
// Members press a button and get a private (ephemeral) reply with every role of that category.
// Every role is shown with the category icon on the right (files in assets/roleicons/).

const path = require('path');
const fs = require('fs');

const {
  SlashCommandBuilder, PermissionFlagsBits, ChannelType, MessageFlags,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder,
  StringSelectMenuBuilder, RoleSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, EmbedBuilder,
  ContainerBuilder, SectionBuilder, TextDisplayBuilder, ThumbnailBuilder,
  SeparatorBuilder, SeparatorSpacingSize,
} = require('discord.js');

const EPHEMERAL = MessageFlags.Ephemeral;
const PREFIX = 'ri:';
const WEBHOOK_NAME = 'Roles Information';
const ICON_DIR = path.join(__dirname, 'assets', 'roleicons');

// Change the names / emojis / icons here if you want
// icon = file name inside assets/roleicons/ (shown on the right of every role)
const CATEGORIES = {
  owner:   { label: 'Clan Owner', emoji: '👑', icon: 'owner.png' },
  high:    { label: 'High Staff', emoji: '⚒️', icon: 'high.png' },
  mid:     { label: 'Mid Rank',   emoji: '🛡️', icon: 'mid.png' },
  low:     { label: 'Low Rank',   emoji: '🔰', icon: 'low.png' },
  hosters: { label: 'Hosters',    emoji: '⏱️', icon: 'hosters.png' },
  stages:  { label: 'Stages',     emoji: '💎', icon: 'stages.png' },
};

const commands = [
  new SlashCommandBuilder()
    .setName('roleinfosetup')
    .setDescription('Add roles and their explanations to a category')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder()
    .setName('unroleinfo')
    .setDescription('Remove a role and its explanation from a category')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder()
    .setName('roleinfo')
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

// Only categories that still have roles
const removeCategoryMenu = (data) => {
  const used = Object.entries(CATEGORIES).filter(([k]) => data.roleinfo?.[k]?.length);
  if (!used.length) return null;
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(`${PREFIX}uncat`).setPlaceholder('Choose the category')
      .addOptions(used.map(([value, c]) => ({ label: c.label, value, emoji: c.emoji }))));
};

const removeRoleMenu = (guild, data, cat) =>
  new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(`${PREFIX}unrole:${cat}`).setPlaceholder('Choose the role to remove')
      .addOptions((data.roleinfo?.[cat] ?? []).slice(0, 25).map((e) => ({
        label: (guild.roles.cache.get(e.roleId)?.name ?? `Deleted role (${e.roleId})`).slice(0, 100),
        description: e.text.replace(/\s+/g, ' ').slice(0, 100),
        value: e.roleId,
      }))));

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
    const c = CATEGORIES[cat];
    if (!c) return i.reply({ content: 'No roles here yet.', flags: EPHEMERAL });
    const iconPath = path.join(ICON_DIR, c.icon);
    const hasIcon = fs.existsSync(iconPath);
    const embeds = [];
    let needsFile = false;
    for (const e of data.roleinfo?.[cat] ?? []) {
      const role = i.guild.roles.cache.get(e.roleId);
      if (!role) continue; // role was deleted
      const embed = new EmbedBuilder().setTitle(`• ${role.name}`).setDescription(e.text).setColor(role.color || 0x2b2d31);
      // Priority: the role's own icon > custom image URL > category icon file
      const roleIcon = role.iconURL({ size: 256 });
      const img = roleIcon || e.image || (hasIcon ? `attachment://${c.icon}` : null);
      if (img) embed.setThumbnail(img);
      if (img === `attachment://${c.icon}`) needsFile = true;
      embeds.push(embed);
    }
    if (!embeds.length) return i.reply({ content: 'No roles here yet.', flags: EPHEMERAL });

    // Discord allows 10 embeds / 6000 characters per message, so a long category is split into several messages
    const chunks = [];
    let cur = [], len = 0;
    for (const em of embeds) {
      const size = (em.data.title?.length ?? 0) + (em.data.description?.length ?? 0);
      if (cur.length === 10 || (cur.length && len + size > 5500)) { chunks.push(cur); cur = []; len = 0; }
      cur.push(em); len += size;
    }
    chunks.push(cur);
    const files = () => (needsFile ? [new AttachmentBuilder(iconPath, { name: c.icon })] : []);

    await i.reply({ embeds: chunks[0], files: files(), flags: EPHEMERAL });
    for (const chunk of chunks.slice(1)) {
      await i.followUp({ embeds: chunk, files: files(), flags: EPHEMERAL });
    }
    return;
  }

  // Everything below is admin-only
  if (!isAdmin) return deny();

  if (i.isChatInputCommand() && i.commandName === 'roleinfosetup') {
    return i.reply({ content: '**Step 1:** choose a category', components: [categoryMenu()], flags: EPHEMERAL });
  }

  if (i.isChatInputCommand() && i.commandName === 'roleinfo') {
    const channel = i.options.getChannel('channel', true);
    const { payload, count } = mainMessage(i.guild, data);
    if (!count) return i.reply({ content: '❌ No roles added yet. Use `/roleinfosetup` first.', flags: EPHEMERAL });
    try {
      // Send through a webhook so the sender shows the server's name and icon
      const hooks = await channel.fetchWebhooks();
      const hook = hooks.find((h) => h.name === WEBHOOK_NAME && h.owner?.id === i.client.user.id)
        ?? await channel.createWebhook({ name: WEBHOOK_NAME });
      // Discord rejects webhook names containing "discord" or "clyde"
      const username = /discord|clyde/i.test(i.guild.name) ? WEBHOOK_NAME : i.guild.name.slice(0, 80);
      await hook.send({ ...payload, username, avatarURL: i.guild.iconURL({ size: 256 }) ?? undefined });
    } catch (e) {
      console.error(e);
      return i.reply({ content: '❌ I could not send the message there. The bot needs: View Channel, Send Messages, Manage Webhooks.', flags: EPHEMERAL });
    }
    return i.reply({ content: `✅ Sent to ${channel}`, flags: EPHEMERAL });
  }

  if (i.isChatInputCommand() && i.commandName === 'unroleinfo') {
    const menu = removeCategoryMenu(data);
    if (!menu) return i.reply({ content: '❌ There are no roles added yet.', flags: EPHEMERAL });
    return i.reply({ content: '**Remove a role:** choose the category', components: [menu], flags: EPHEMERAL });
  }

  if (i.isStringSelectMenu() && i.customId === `${PREFIX}uncat`) {
    const cat = i.values[0];
    if (!data.roleinfo?.[cat]?.length) return i.update({ content: '❌ This category has no roles.', components: [] });
    return i.update({
      content: `**${CATEGORIES[cat].emoji} ${CATEGORIES[cat].label}** — choose the role to remove:`,
      components: [removeRoleMenu(i.guild, data, cat)],
    });
  }

  if (i.isStringSelectMenu() && i.customId.startsWith(`${PREFIX}unrole:`)) {
    const cat = i.customId.split(':')[2];
    const roleId = i.values[0];
    const list = data.roleinfo?.[cat] ?? [];
    const idx = list.findIndex((e) => e.roleId === roleId);
    if (idx < 0) return i.update({ content: '❌ This role was already removed.', components: [] });
    list.splice(idx, 1);
    save();
    const more = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${PREFIX}unback`).setLabel('Remove another').setEmoji('🗑️').setStyle(ButtonStyle.Secondary));
    return i.update({
      content: `✅ Removed <@&${roleId}> and its explanation from **${CATEGORIES[cat].label}**.`,
      components: [more],
      allowedMentions: { parse: [] },
    });
  }
  if (i.isButton() && i.customId === `${PREFIX}unback`) {
    const menu = removeCategoryMenu(data);
    if (!menu) return i.update({ content: '✅ No roles left to remove.', components: [] });
    return i.update({ content: '**Remove a role:** choose the category', components: [menu] });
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
              .setStyle(TextInputStyle.Short).setPlaceholder('Leave empty to use the category icon').setRequired(false))));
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
    return i.update({ content: '✅ Done. Use `/roleinfo` to send the message.', components: [] });
  }
}

module.exports = { commands, handle, isMine };
