// Quick self-check for the voice helpers: `npm test`
const assert = require('assert');
const { addSir, cleanForSpeech, pcmToWav, isRealSpeech, pickAnswerText } = require('./voice-utils');

// "sir" always ends the reply
assert.strictEqual(addSir('The capital of Iraq is Baghdad'), 'The capital of Iraq is Baghdad, sir.');
assert.strictEqual(addSir('It is 25 degrees.'), 'It is 25 degrees, sir.');
assert.strictEqual(addSir('Certainly, sir'), 'Certainly, sir.');
assert.strictEqual(addSir('Right away, Sir!'), 'Right away, Sir.');
assert.strictEqual(addSir('  '), 'Yes, sir.');
assert.strictEqual(addSir('Not a desir'), 'Not a desir, sir.');

// spoken text has no markdown / links
assert.strictEqual(cleanForSpeech('**Baghdad** is the capital. See [wiki](https://x.com/a).'), 'Baghdad is the capital. See wiki.');
assert.strictEqual(cleanForSpeech('one\n\ntwo'), 'one. two');
assert.ok(cleanForSpeech('word '.repeat(300)).length <= 600);

// WAV header
const wav = pcmToWav(Buffer.alloc(96000), 48000, 1);
assert.strictEqual(wav.length, 96044);
assert.strictEqual(wav.toString('ascii', 0, 4), 'RIFF');
assert.strictEqual(wav.toString('ascii', 8, 12), 'WAVE');
assert.strictEqual(wav.readUInt32LE(24), 48000);
assert.strictEqual(wav.readUInt32LE(40), 96000);

// Whisper silence hallucinations are ignored
assert.strictEqual(isRealSpeech('you'), false);
assert.strictEqual(isRealSpeech('...'), false);
assert.strictEqual(isRealSpeech(''), false);
assert.strictEqual(isRealSpeech('What is the weather in Baghdad?'), true);

// only text after the last search result is spoken
assert.strictEqual(pickAnswerText([
  { type: 'text', text: 'Let me check.' },
  { type: 'server_tool_use' },
  { type: 'web_search_tool_result' },
  { type: 'text', text: 'It is sunny.' },
]), 'It is sunny.');
assert.strictEqual(pickAnswerText([{ type: 'text', text: 'Hello' }]), 'Hello');

// resampling: one second of 44.1 kHz becomes about one second of 48 kHz stereo, across chunks
const { createResampler, isYes, matchNames } = require('./voice-utils');
const resample = createResampler(44100);
let total = 0;
for (let n = 0; n < 100; n++) total += resample(new Float32Array(441), new Float32Array(441)).length;
assert.ok(Math.abs(total / 4 - 48000) <= 2, String(total / 4));

assert.strictEqual(isYes('Yes, do it'), true);
assert.strictEqual(isYes('اي سويها'), true);
assert.strictEqual(isYes("no, don't"), false);
assert.strictEqual(isYes('لا'), false);
assert.strictEqual(isYes('yesterday'), false);

const m = (displayName) => ({ displayName, user: { username: displayName.toLowerCase() } });
assert.strictEqual(matchNames([m('Ali'), m('Alina')], 'ali').length, 1);
assert.strictEqual(matchNames([m('Ahmed_1'), m('Ahmed_2')], 'ahmed').length, 2);
assert.strictEqual(matchNames([m('Ali')], '').length, 0);

console.log('✅ voice helpers OK');
