require('dotenv').config();
const fs = require('fs');
const {
  Client, GatewayIntentBits, SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType,
  PermissionFlagsBits, MessageFlags,
} = require('discord.js');

const DB = './data.json';
const load = () => { try { return JSON.parse(fs.readFileSync(DB, 'utf8')); } catch { return {}; } };
const save = (d) => fs.writeFileSync(DB, JSON.stringify(d, null, 2));

const IMG_RE = /https?:\/\/\S+?\.(?:png|jpe?g|gif|webp)(?:\?\S*)?/i;

const commands = [
  new SlashCommandBuilder()
    .setName('tagsetup')
    .setDescription('تحديد كتابة الرسالة (وتكدر تحط رابط صورة/GIF جواها)')
    .addStringOption(o => o.setName('text').setDescription('الكتابة + رابط صورة أو GIF (اختياري). استعمل \\n لسطر جديد').setRequired(true))
    .addStringOption(o => o.setName('link').setDescription('الرابط اللي يفتحه زر tag (مثلاً رابط دعوة السيرفر)').setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  new SlashCommandBuilder()
    .setName('tagserver')
    .setDescription('إرسال رسالة التاق للروم اللي تختاره')
    .addChannelOption(o => o.setName('channel').setDescription('الروم').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
].map(c => c.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

let registered = false;
async function register() {
  if (registered) return;
  registered = true;
  console.log(`جاهز: ${client.user.tag} | سيرفرات: ${client.guilds.cache.size}`);
  for (const guild of client.guilds.cache.values()) {
    try {
      await guild.commands.set(commands);
      console.log(`✅ تسجلت الأوامر بـ ${guild.name}`);
    } catch (e) {
      console.error(`❌ فشل التسجيل بـ ${guild.name}:`, e.message);
    }
  }
}
client.once('ready', register);
client.once('clientReady', register);
client.on('guildCreate', g => g.commands.set(commands).catch(console.error));

client.on('interactionCreate', async (i) => {
  try {
    if (i.isChatInputCommand() && i.commandName === 'tagsetup') {
      let text = i.options.getString('text').replace(/\\n/g, '\n');
      const link = i.options.getString('link');
      if (link && !/^https?:\/\//i.test(link)) return i.reply({ content: '❌ الرابط لازم يبدي بـ https://', flags: MessageFlags.Ephemeral });
      let image = null;
      const m = text.match(IMG_RE);
      if (m) { image = m[0]; text = text.replace(m[0], '').trim(); }

      const db = load();
      db[i.guildId] = { text, image, link: link ?? db[i.guildId]?.link ?? null };
      save(db);

      const preview = new EmbedBuilder().setDescription(text || '\u200b').setColor(0x5865f2);
      if (image) preview.setImage(image);
      return i.reply({ content: '✅ انحفظت. هذي المعاينة:', embeds: [preview], flags: MessageFlags.Ephemeral });
    }

    if (i.isChatInputCommand() && i.commandName === 'tagserver') {
      const cfg = load()[i.guildId];
      if (!cfg) return i.reply({ content: '❌ سوي /tagsetup أول.', flags: MessageFlags.Ephemeral });

      const channel = i.options.getChannel('channel');
      const embed = new EmbedBuilder().setDescription(cfg.text || '\u200b').setColor(0x5865f2);
      if (cfg.image) embed.setImage(cfg.image);

      if (!cfg.link) return i.reply({ content: '❌ حط خيار link بـ /tagsetup أول.', flags: MessageFlags.Ephemeral });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setLabel('Tag').setStyle(ButtonStyle.Link).setURL(cfg.link)
      );
      await channel.send({ embeds: [embed], components: [row] });
      return i.reply({ content: `✅ انرسلت بـ ${channel}`, flags: MessageFlags.Ephemeral });
    }
  } catch (e) {
    console.error(e);
    if (!i.replied && !i.deferred) i.reply({ content: '❌ صار خطأ.', flags: MessageFlags.Ephemeral }).catch(() => {});
  }
});

client.login(process.env.TOKEN);
