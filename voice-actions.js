// Things Hunter can DO when told by voice. Permissions are checked here in code, never by the model.
const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const { aboveBot, authorize, targetMember } = require('./assistant');
const { isYes, matchNames } = require('./voice-utils');
const music = require('./music');
const welcome = require('./welcome');

const CONFIRM_MS = 90_000;
const HOME_CATEGORY = 'Hunter'; // new channels go here unless the speaker names another category
const TYPES = { text: ChannelType.GuildText, voice: ChannelType.GuildVoice };

const str = (description) => ({ type: 'string', description });
const tool = (name, description, props = {}, required = Object.keys(props)) =>
  ({ name, description, input_schema: { type: 'object', properties: props, required } });

const TOOLS = [
  tool('create_channel', 'Create a channel or a category. Call only after the speaker gave the name.',
    { name: str('Name'), type: { type: 'string', enum: ['text', 'voice', 'category'] }, category: str('Only if the speaker named one; empty means the Hunter category') },
    ['name', 'type']),
  tool('setup_welcome', 'Set the welcome message for new members. Call only after the speaker gave the channel name and message.',
    { channel: str('Channel name; created if missing'), category: str('Only if the speaker named one; empty means the Hunter category'), message: str('Welcome text. {user} = new member, {server} = server name') },
    ['channel', 'message']),
  tool('disable_welcome', 'Turn the welcome message off'),
  tool('request_ban', 'Prepare to ban a member. Nothing happens until the speaker confirms.', { member: str('Name as spoken'), reason: str('Reason') }, ['member']),
  tool('request_kick', 'Prepare to kick a member. Nothing happens until the speaker confirms.', { member: str('Name as spoken'), reason: str('Reason') }, ['member']),
  tool('confirm_action', 'Carry out the prepared ban or kick, only after the speaker said yes in a new sentence'),
  tool('play_music', 'Play a song', { query: str('Song title and/or artist') }),
  tool('stop_music', 'Stop the music'),
];

// Creating a missing category is fine: the speaker asked for it by name.
async function categoryId(guild, name, reason) {
  name = name?.trim() || HOME_CATEGORY;
  if (/^(none|no)$/i.test(name)) return undefined;
  const cats = guild.channels.cache.filter((c) => c.type === ChannelType.GuildCategory);
  const hit = cats.find((c) => c.name.toLowerCase() === name.toLowerCase());
  return (hit ?? await guild.channels.create({ name: name.slice(0, 100), type: ChannelType.GuildCategory, reason })).id;
}

// Member search by spoken name. The same hierarchy rules as the text assistant then apply.
async function resolveTarget(ctx, spoken) {
  const members = [...(await ctx.guild.members.fetch()).values()];
  const hits = matchNames(members, spoken);
  if (hits.length !== 1) {
    throw new Error(hits.length
      ? `Several members match: ${hits.slice(0, 5).map((m) => m.displayName).join(', ')}. Ask which one.`
      : `No member matches "${spoken}". Ask the speaker to say the name again.`);
  }
  return checkTarget(ctx, hits[0].id);
}

const checkTarget = (ctx, id) => targetMember(
  { allowedIds: new Set([id]), msg: { guild: ctx.guild, member: ctx.member, author: { id: ctx.member.id } } },
  id,
);

async function runTool(ctx, name, a) {
  const { guild, member, session } = ctx;
  const why = `Hunter voice order by ${member.user.tag}${a.reason ? `: ${a.reason}` : ''}`.slice(0, 500);

  // Every order, music included, needs a role above Hunter's (the server owner always may).
  if (!aboveBot(member)) throw new Error('Refused: only members whose role is above mine can give me orders.');

  switch (name) {
    case 'create_channel': {
      authorize(member, P.ManageChannels);
      const channelName = String(a.name).slice(0, 100);
      if (a.type === 'category') {
        await guild.channels.create({ name: channelName, type: ChannelType.GuildCategory, reason: why });
        return `Created the category ${channelName}.`;
      }
      const parent = await categoryId(guild, a.category, why);
      const ch = await guild.channels.create({ name: channelName, type: TYPES[a.type] ?? ChannelType.GuildText, parent, reason: why });
      return `Created the channel ${ch.name}.`;
    }
    case 'setup_welcome': {
      authorize(member, P.ManageGuild);
      authorize(member, P.ManageChannels);
      const wanted = String(a.channel).replace(/^#/, '').trim().toLowerCase().replace(/\s+/g, '-');
      let ch = guild.channels.cache.find((c) => c.type === ChannelType.GuildText && c.name.toLowerCase() === wanted);
      ch ??= await guild.channels.create({ name: wanted.slice(0, 100), type: ChannelType.GuildText, parent: await categoryId(guild, a.category, why), reason: why });
      welcome.set(guild.id, { channelId: ch.id, message: String(a.message).slice(0, 1500) });
      return `Welcome message saved for the channel ${ch.name}.`;
    }
    case 'disable_welcome':
      authorize(member, P.ManageGuild);
      welcome.set(guild.id, null);
      return 'Welcome message turned off.';
    case 'request_ban':
    case 'request_kick': {
      const kind = name === 'request_ban' ? 'ban' : 'kick';
      authorize(member, kind === 'ban' ? P.BanMembers : P.KickMembers);
      const target = await resolveTarget(ctx, a.member);
      session.pending.set(member.id, { kind, id: target.id, label: target.displayName, why, turn: ctx.turn, at: Date.now() });
      return `Not done yet. Ask the speaker to confirm: ${kind} ${target.displayName} (${target.user.username})?`;
    }
    case 'confirm_action': {
      const p = session.pending.get(member.id);
      if (!p || Date.now() - p.at > CONFIRM_MS) throw new Error('Nothing is waiting for confirmation.');
      if (p.turn >= ctx.turn || !isYes(ctx.heard)) throw new Error('The speaker has not said yes yet.');
      session.pending.delete(member.id);
      authorize(member, p.kind === 'ban' ? P.BanMembers : P.KickMembers);
      const target = await checkTarget(ctx, p.id);
      await (p.kind === 'ban' ? target.ban({ reason: p.why }) : target.kick(p.why));
      return `Done: ${p.kind} ${p.label}.`;
    }
    case 'play_music': {
      const track = await music.findTrack(a.query);
      session.nextTrack = track; // starts after Hunter finishes talking
      return `Will play "${track.title}" by ${track.artist}. Say the title and artist.`;
    }
    case 'stop_music':
      session.nextTrack = null;
      session.music.stop(true);
      return 'Music stopped.';
    default:
      throw new Error('Unknown tool.');
  }
}

module.exports = { TOOLS, runTool };
