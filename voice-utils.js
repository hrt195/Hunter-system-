// Small pure helpers for the voice assistant (no external dependencies, easy to test).

// Every spoken reply must end with "sir".
function addSir(text) {
  const t = String(text ?? '').trim().replace(/[\s.!?,;:]+$/u, '');
  if (!t) return 'Yes, sir.';
  if (/\bsir$/i.test(t)) return `${t}.`;
  return `${t}, sir.`;
}

// Replies are spoken, so strip anything that sounds wrong when read aloud.
function cleanForSpeech(text, maxLen = 600) {
  let t = String(text ?? '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // [label](url) -> label
    .replace(/https?:\/\/\S+/g, '')          // bare links
    .replace(/[*_`#>~|]/g, '')               // markdown symbols
    .replace(/\s*\n+\s*/g, '. ')             // new lines -> pauses
    .replace(/\s{2,}/g, ' ')
    .replace(/\.\s*\./g, '.')
    .trim();
  if (t.length > maxLen) {
    const cut = t.slice(0, maxLen);
    const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    t = (lastStop > 200 ? cut.slice(0, lastStop + 1) : cut).trim();
  }
  return t;
}

// Raw 16-bit PCM -> WAV file buffer (so no ffmpeg is needed for speech-to-text).
function pcmToWav(pcm, rate = 48000, channels = 1) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// Whisper sometimes "hears" text in silence/noise. Drop the usual suspects.
function isRealSpeech(text) {
  const t = String(text ?? '').trim();
  if (t.length < 2) return false;
  if (!/[\p{L}\p{N}]/u.test(t)) return false;
  if (/^(you|thanks for watching|thank you for watching|subtitles by.*)[.!\s]*$/i.test(t)) return false;
  return true;
}

// With web search Claude may write "let me look that up" before searching.
// Speak only the text that comes after the last search result.
function pickAnswerText(content) {
  let last = -1;
  content.forEach((b, idx) => { if (b.type === 'web_search_tool_result') last = idx; });
  const join = (blocks) => blocks.filter((b) => b.type === 'text').map((b) => b.text).join(' ').trim();
  return join(content.slice(last + 1)) || join(content);
}

module.exports = { addSir, cleanForSpeech, pcmToWav, isRealSpeech, pickAnswerText };
