// MP3 -> 48 kHz stereo PCM in pure WebAssembly, so the host does not need ffmpeg.
const { Readable } = require('stream');
const { createResampler } = require('./voice-utils');

const SLICE = 16 * 1024; // decode in small pieces so the bot stays responsive

async function* decode(mp3) {
  const { MPEGDecoder } = await import('mpg123-decoder');
  const decoder = new MPEGDecoder();
  await decoder.ready;
  try {
    let resample;
    for (let at = 0; at < mp3.length; at += SLICE) {
      const { channelData, samplesDecoded, sampleRate } = decoder.decode(mp3.subarray(at, at + SLICE));
      if (!samplesDecoded) continue;
      resample ??= createResampler(sampleRate);
      const pcm = resample(channelData[0], channelData[1] ?? channelData[0]);
      if (pcm.length) yield pcm;
    }
  } finally {
    decoder.free();
  }
}

const mp3ToPcmStream = (mp3) => Readable.from(decode(mp3), { objectMode: false });

module.exports = { mp3ToPcmStream };
