const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');

const MAX_WARNS = 5;

const command = new SlashCommandBuilder()
  .setName('warn')
  .setDescription('إعطاء تحذير لعضو')
  .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
  .addUserOption(o => o.setName('user').setDescription('العضو').setRequired(true))
  .addStringOption(o => o.setName('reason').setDescription('سبب التحذير').setRequired(true).setMaxLength(500));

// data = بيانات السيرفر، save = دالة الحفظ
async function handle(i, data, save) {
  const fail = content => i.reply({ content, flags: MessageFlags.Ephemeral });

  if (!i.memberPermissions.has(PermissionFlagsBits.KickMembers)) return fail('❌ ما عندك صلاحية تستخدم هذا الأمر.');

  const { guild } = i;
  const target = i.options.getMember('user');
  const reason = i.options.getString('reason');

  if (!target) return fail('❌ هذا العضو مو موجود بالسيرفر.');
  if (target.user.bot) return fail('❌ ما تكدر تحذر بوت.');
  if (target.id === i.user.id) return fail('❌ ما تكدر تحذر نفسك.');
  if (target.id === guild.ownerId) return fail('❌ ما تكدر تحذر صاحب السيرفر.');
  if (i.user.id !== guild.ownerId && target.roles.highest.position >= i.member.roles.highest.position) {
    return fail('❌ رتبة العضو مساوية لرتبتك أو أعلى منها.');
  }

  await i.deferReply();

  data.warns ??= {};
  const list = (data.warns[target.id] ??= []);
  list.push({ reason, by: i.user.id, at: Math.floor(Date.now() / 1000) });
  const count = list.length;
  save();

  const reached = count >= MAX_WARNS;

  // الرسالة الخاصة تندز قبل الطرد، لأن بعده ما توصل
  const dmSent = await target.send(
    `⚠️ أخذت تحذير بسيرفر **${guild.name}**\n` +
    `**السبب:** ${reason}\n` +
    `**عدد تحذيراتك:** ${count}/${MAX_WARNS}` +
    (reached ? '\n\n🚫 وصلت الحد الأقصى وراح تنطرد من السيرفر.' : ''),
  ).then(() => true, () => false);

  let result = '';
  if (reached) {
    try {
      await target.kick(`وصل ${MAX_WARNS} تحذيرات`);
      delete data.warns[target.id]; // إذا رجع يبدي من الصفر
      save();
      result = '\n🚫 **انطرد من السيرفر.**';
    } catch (e) {
      console.error(e);
      result = '\n❌ ما كدرت أطرده. تأكد البوت عنده Kick Members ورتبته أعلى من العضو.';
    }
  }

  const embed = new EmbedBuilder()
    .setColor(reached ? 0xed4245 : 0xfee75c)
    .setTitle('⚠️ تحذير')
    .setDescription(
      `**العضو:** ${target}\n**السبب:** ${reason}\n**التحذيرات:** ${count}/${MAX_WARNS}\n**بواسطة:** ${i.user}` +
      result + (dmSent ? '' : '\n📪 الخاص مالته مقفول، ما وصلته الرسالة.'),
    )
    .setTimestamp();

  await i.editReply({ embeds: [embed] });
}

module.exports = { command, handle };
