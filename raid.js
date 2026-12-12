const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');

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
  .addStringOption(o => o.setName('mvps').setDescription('منشن الـ MVPs').setRequired(true).setMaxLength(400))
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

  const message = [
    '**SCORE**',
    `**RAID :** ${interaction.options.getInteger('raid')}`,
    `**Ally :** ${get('ally')}`,
    `**Enemy :** ${get('enemy')}`,
    `**DURATION :** ${get('duration')}`,
    `**STATUS :** ${get('status')}`,
    `**RAID MANAGED BY :** ${get('managed_by')}`,
    `**MVPS :** ${get('mvps')}`,
  ].join('\n');

  await interaction.reply({
    content: message,
    embeds: [new EmbedBuilder().setImage(ss)],
    allowedMentions: { parse: ['users'] }, // يمنشن الأشخاص فقط
  });
}

module.exports = { command, handle };
