const { SlashCommandBuilder, EmbedBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');

const command = new SlashCommandBuilder()
  .setName('raid')
  .setDescription('تسجيل نتيجة رايد')
  .addIntegerOption(o => o.setName('raid').setDescription('رقم الرايد').setRequired(true))
  .addStringOption(o => o.setName('ally').setDescription('أسماء الحلفاء').setRequired(true).setMaxLength(500))
  .addStringOption(o => o.setName('enemy').setDescription('أسماء الأعداء').setRequired(true).setMaxLength(500))
  .addStringOption(o => o.setName('duration').setDescription('مدة الرايد').setRequired(true).setMaxLength(100))
  .addStringOption(o => o.setName('status').setDescription('النتيجة').setRequired(true)
    .addChoices(
      { name: 'WIN', value: 'WIN' },
      { name: 'LOSE', value: 'LOSE' },
      { name: 'PEACE', value: 'PEACE' },
    ))
  .addStringOption(o => o.setName('managed_by').setDescription('منشن المسؤولين عن الرايد').setRequired(true).setMaxLength(300))
  .addStringOption(o => o.setName('mvps').setDescription('منشن الـ MVPs').setRequired(true).setMaxLength(1500))
  .addStringOption(o => o.setName('super_mvps').setDescription('منشن الـ SUPER MVPs').setRequired(true).setMaxLength(600))
  .addStringOption(o => o.setName('ss').setDescription('رابط الصورة').setRequired(true));

async function handle(interaction) {
  const get = name => interaction.options.getString(name);
  const ss = get('ss').trim();

  if (!/^https?:\/\/\S+$/i.test(ss)) {
    return interaction.reply({
      content: 'رابط الصورة غلط، لازم يبدي بـ http أو https',
      flags: MessageFlags.Ephemeral,
    });
  }

  // إذا اكو منشنات بخانة المسؤولين نربطهم بـ &
  const managers = get('managed_by').match(/<@[!&]?\d+>/g)?.join(' & ') ?? get('managed_by');

  const message = [
    '╭─〔 𝐒𝐂𝐎𝐑𝐄 〕─╮',
    '',
    '𝐑𝐀𝐈𝐃:',
    `╰➤ ${interaction.options.getInteger('raid')}`,
    '',
    '𝐄𝐍𝐄𝐌𝐘:',
    `╰➤ **${get('enemy').trim()}**`,
    '',
    '𝐀𝐋𝐋𝐘:',
    `╰➤ **${get('ally').trim()}**`,
    '',
    '𝐃𝐔𝐑𝐀𝐓𝐈𝐎𝐍:',
    `╰➤ ${get('duration')}`,
    '',
    '𝐒𝐓𝐀𝐓𝐔𝐒:',
    `╰➤ **${get('status')}**`,
    `# RAID MANGED BY: ${managers}`,
    '',
    '𝐌𝐕𝐏𝐒:/**LINE mvps/swaps**',
    `╰➤ ${get('mvps')}`,
    '# SUPER 𝐌𝐕𝐏𝐒 :',
    get('super_mvps'),
    '**AND ALL IN THE SS**',
    '**قلي خاص لو نسيتك <a:blk_chococatdance:1295558876099514391>**',
    '**DM me if I forget you <a:1_star:1454203402547626034>**',
    '╰────────────────╯',
  ].join('\n');

  if (message.length > 2000) {
    return interaction.reply({
      content: `الرسالة أطول من حد الدسكورد (${message.length}/2000)، قلل المنشنات`,
      flags: MessageFlags.Ephemeral,
    });
  }

  // @here و @everyone تشتغل بس إذا صاحب الأمر عنده الصلاحية
  const parse = ['users'];
  if (interaction.memberPermissions?.has(PermissionFlagsBits.MentionEveryone)) parse.push('everyone');

  await interaction.reply({
    content: message,
    embeds: [new EmbedBuilder().setImage(ss)],
    allowedMentions: { parse },
  });
}

module.exports = { command, handle };
