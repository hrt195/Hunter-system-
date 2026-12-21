// Pure helpers for the text assistant (no external dependencies, easy to test).

const MEMORY_MS = 60 * 24 * 60 * 60 * 1000; // two months
const MEMORY_MAX = 2000;                    // messages kept per user

// Returns { greeting, rest } when the message calls the assistant, otherwise null.
function matchWake(text) {
  const t = String(text ?? '').trim().replace(/[’‘`´]/g, "'");
  const rules = [
    [/^wake\s*up[\s,]+daddy'?s[\s,]+home\b/i, 'Welcome Home Sir'],
    [/^wake\s*up[\s,]+jarvis\b/i, 'Welcome Sir'],
    [/^hey[\s,]+jarvis\b/i, 'Yes Sir'],
    [/^jarvis\b/i, 'Yes Sir'],
  ];
  for (const [re, greeting] of rules) {
    const m = t.match(re);
    if (m) return { greeting, rest: t.slice(m[0].length).replace(/^[\s,.!?:؟،]+/, '') };
  }
  return null;
}

// Every reply ends with "sir" (English) or "سيدي" (Arabic).
function ensureSir(text) {
  const t = String(text ?? '').trim().replace(/[\s.!?,;:؟،؛]+$/u, '');
  const arabic = (t.match(/[\u0621-\u064A]/g) || []).length > (t.match(/[a-z]/gi) || []).length;
  if (!t) return 'Yes, sir';
  if (/(\bsir|سيدي)$/i.test(t)) return t;
  return arabic ? `${t}، سيدي` : `${t}, sir`;
}

function prune(list, now = Date.now()) {
  return list.filter((m) => now - m.at < MEMORY_MS).slice(-MEMORY_MAX);
}

function searchMemory(list, query, limit = 12) {
  const words = String(query).toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  return list
    .map((m) => ({ m, score: words.filter((w) => m.text.toLowerCase().includes(w)).length }))
    .filter((x) => x.score)
    .sort((a, b) => b.score - a.score || b.m.at - a.m.at)
    .slice(0, limit)
    .map(({ m }) => `[${new Date(m.at).toISOString().slice(0, 10)}] ${m.role}: ${m.text.slice(0, 300)}`);
}

// Member ids the speaker actually wrote (mention or raw id). Moderation is limited to these,
// so text coming from a web page can never pick a target.
function idsInMessage(content, botId) {
  return new Set((String(content).match(/\d{17,20}/g) || []).filter((id) => id !== botId));
}

function splitMessage(text, max = 1900) {
  const parts = [];
  let t = String(text);
  while (t.length > max) {
    let cut = t.lastIndexOf('\n', max);
    if (cut < max / 2) cut = t.lastIndexOf(' ', max);
    if (cut < max / 2) cut = max;
    parts.push(t.slice(0, cut));
    t = t.slice(cut).trimStart();
  }
  parts.push(t);
  return parts;
}

module.exports = { MEMORY_MS, matchWake, ensureSir, prune, searchMemory, idsInMessage, splitMessage };
