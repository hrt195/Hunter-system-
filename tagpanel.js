const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ChannelType, MessageFlags, PermissionFlagsBits } = require('discord.js');

const EPHEMERAL = MessageFlags.Ephemeral;
const IMG_RE = /https?:\/\/\S+?\.(?:png|jpe?g|gif|webp)(?:\?\S*)?/i;

const commands = [
  new SlashCommandBuilder()
    .setName('tagsetup')
    .setDescription('Set the tag message text (an image/GIF link inside the text shows as an image)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((o) => o.setName('text').setDescription('Text + optional image/GIF link. Use \\n for a new line').setRequired(true))
    .addStringOption((o) => o.setName('link').setDescription('Link the Tag button opens (e.g. server invite)')),
  new SlashCommandBuilder()
    .setName('tagserver')
    .setDescription('Send the tag message with its Tag button to a channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((o) => o.setName('channel').setDescription('Channel to send to')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)),
];

const isMine = (i) => i.isChatInputCommand() && commands.some((c) => c.name === i.commandName);

function embedFrom(cfg) {
  const e = new EmbedBuilder().setColor(0x2b2d31).setDescription(cfg.text || '\u200b');
  if (cfg.image) e.setImage(cfg.image);
  return e;
}

async function handle(i, data, save) {
  if (i.commandName === 'tagsetup') {
    let text = i.options.getString('text').replace(/\\n/g, '\n');
    const link = i.options.getString('link');
    if (link && !/^https?:\/\//i.test(link)) {
      return i.reply({ content: '❌ The link must start with https://', flags: EPHEMERAL });
    }
    let image = null;
    const m = text.match(IMG_RE);
    if (m) { image = m[0]; text = text.replace(m[0], '').trim(); }
    data.tagPanel = { text, image, link: link ?? data.tagPanel?.link ?? null };
    save();
    return i.reply({ content: '✅ Saved. Preview:', embeds: [embedFrom(data.tagPanel)], flags: EPHEMERAL });
  }

  // /tagserver
  const cfg = data.tagPanel;
  if (!cfg) return i.reply({ content: '❌ Run /tagsetup first.', flags: EPHEMERAL });
  if (!cfg.link) return i.reply({ content: '❌ Set the button link with /tagsetup (link option).', flags: EPHEMERAL });
  const channel = i.options.getChannel('channel');
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel('Tag').setStyle(ButtonStyle.Link).setURL(cfg.link));
  await channel.send({ embeds: [embedFrom(cfg)], components: [row] });
  return i.reply({ content: `✅ Sent to ${channel}`, flags: EPHEMERAL });
}

module.exports = { commands, isMine, handle };
