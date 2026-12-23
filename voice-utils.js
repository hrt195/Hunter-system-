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

// Linear resampler to 48 kHz stereo 16-bit. Keeps its position between chunks.
function createResampler(inRate, outRate = 48000) {
  const step = inRate / outRate;
  let pos = 0;          // position relative to the current chunk; -1..0 = between chunks
  let prev = [0, 0];
  return (left, right) => {
    const n = left.length;
    const out = Buffer.alloc((Math.ceil((n - pos) / step) + 1) * 4);
    let bytes = 0;
    const put = (v) => {
      out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), bytes);
      bytes += 2;
    };
    for (; pos < n - 1; pos += step) {
      const i = Math.floor(pos);
      const f = pos - i;
      for (const [ch, data] of [left, right].entries()) {
        const a = i < 0 ? prev[ch] : data[i];
        put(a + (data[i + 1] - a) * f);
      }
    }
    pos -= n;
    prev = [left[n - 1], right[n - 1]];
    return out.subarray(0, bytes);
  };
}

const word = (list) => new RegExp(`(?<![\\p{L}\\p{N}])(${list})(?![\\p{L}\\p{N}])`, 'iu');
const YES = word("yes|yeah|yep|confirm|confirmed|do it|go ahead|نعم|اي|إي|أي|أكد|اكد|أكيد|اكيد|سويها");
const NO = word("no|not|don't|dont|cancel|stop|wait|لا|لأ|الغي|إلغاء|وكف");
const isYes = (text) => YES.test(String(text)) && !NO.test(String(text));
const saysHunter = (text) => /hunter|هنتر|هانتر/i.test(String(text));

// Exact name first; otherwise names that contain what was heard (3+ letters).
function matchNames(members, spoken) {
  const norm = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const q = norm(spoken);
  if (!q) return [];
  const names = (m) => [m.displayName, m.user.username, m.user.globalName].map(norm).filter(Boolean);
  const exact = members.filter((m) => names(m).includes(q));
  if (exact.length || q.length < 3) return exact;
  return members.filter((m) => names(m).some((n) => n.includes(q)));
}

module.exports = { addSir, cleanForSpeech, pcmToWav, isRealSpeech, pickAnswerText, createResampler, isYes, saysHunter, matchNames };
