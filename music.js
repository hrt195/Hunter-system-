// Songs from Audius (free, open music catalog with a public API).
const BASE = 'https://api.audius.co/v1';
const MAX_BYTES = 25 * 1024 * 1024;

function url(path, params = {}) {
  const u = new URL(BASE + path);
  u.searchParams.set('app_name', 'HunterBot');
  const key = (process.env.AUDIUS_API_KEY ?? '').trim();
  if (key) u.searchParams.set('api_key', key);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u;
}

async function get(u) {
  const res = await fetch(u, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`The music service failed (${res.status}).`);
  return res;
}

async function findTrack(query) {
  const { data } = await (await get(url('/tracks/search', { query }))).json();
  const track = data?.find((t) => t.is_streamable !== false && t.duration <= 900);
  if (!track) throw new Error(`No song found on Audius for "${query}".`);
  return { id: track.id, title: track.title, artist: track.user?.name ?? 'Unknown artist' };
}

async function download(track) {
  const res = await get(url(`/tracks/${encodeURIComponent(track.id)}/stream`));
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('That song file is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

module.exports = { findTrack, download };
