// MD · MUSIC DIRECTOR — the SURVERSE composer agent.
// 1) research(): reads REAL YouTube data with the Sunverse login already connected in AGENTVERSE (zero cost):
//    the India music chart, the last 3 weeks' top songs in SURVERSE's niches, and the channel's own uploads.
// 2) compose(): two AI calls (free brain chain) write an original song that fits the Music Director rules
//    (music/MUSIC_DIRECTOR.md) and the current trend evidence: full production spec, Roman-script lyrics,
//    Suno style prompt, exclusions, variants and the best part for a Short.
// 3) checks(): code-level quality gate (BPM range, hook in chorus, no repeat, no copied trend title, Suno limits).
// Nothing is invented: every trend number comes from the YouTube API response, and a failed source is reported.

export const MD_PATH = '/music/MUSIC_DIRECTOR.md';
const K = { research: 'md/research', index: 'md/songs', song: (id) => `md/song/${id}`, settings: 'md/settings', token: 'md/yt-access' };
const YT = 'https://www.googleapis.com/youtube/v3';
export const CHANNEL_HANDLE = '@SURVERSE_09';
// Owner focus (Dec 2026): only Bhagwan & Mata songs. Other pillars are paused (not deleted) and resume with focus 'all'.
export const BHAKTI_QUERIES = ['bhajan', 'mata rani bhajan', 'mahadev bhajan', 'hanuman bhajan', 'krishna bhajan', 'ram bhajan'];
export const DEITIES = ['Mahadev', 'Hanuman ji', 'Shri Ram', 'Shri Krishna', 'Ganesh ji', 'Durga Maa', 'Kali Maa', 'Sherawali / Vaishno Maa', 'Lakshmi Maa', 'Saraswati Maa', 'Khatu Shyam'];
export const BHAKTI_MOODS = ['Bhakti / devotional', 'Veer / powerful', 'Raudra / fierce', 'Samarpan / emotional surrender', 'Karuna / tearful prayer', 'Shant / peaceful', 'Utsav / joyful celebration'];
export const FOCUS = { bhakti: 'Bhagwan & Mata devotional songs only', all: 'all pillars' };
export const NICHE_QUERIES = {
  A: ['mahabharat song', 'ramayan song', 'mahadev song'],
  B: ['hindi sad song', 'hindi romantic song'],
  C: ['haryanvi song', 'desi hip hop'],
};
// A niche result counts only if its title matches the niche (YouTube's view-ordered search lets unrelated hits in).
export const NICHE_TERMS = {
  A: ['mahabharat', 'ramayan', 'ramayana', 'mahadev', 'shiv', 'shankar', 'bhole', 'bholenath', 'mahakal', 'hanuman', 'bajrang', 'balaji', 'ram', 'shri ram', 'raghuvar', 'sita', 'krishna', 'kanha', 'shyam', 'radhe', 'radha', 'govind', 'karna', 'karn', 'arjun', 'kurukshetra', 'parvati', 'durga', 'kali', 'mata', 'maa', 'mai', 'maiya', 'devi', 'ambe', 'sherawali', 'vaishno', 'jagdamba', 'bhavani', 'lakshmi', 'laxmi', 'saraswati', 'ganesh', 'ganpati', 'bhajan', 'aarti', 'bhakti', 'tandav', 'narayan', 'vishnu', 'jai'],
  B: ['sad', 'romantic', 'love', 'pyaar', 'pyar', 'ishq', 'dil', 'judaai', 'judai', 'bewafa', 'yaad', 'mohabbat', 'heartbreak', 'breakup', 'tere bina', 'tere bin', 'sanam', 'mehboob'],
  C: ['haryanvi', 'haryana', 'desi', 'hip hop', 'hiphop', 'rap', 'jaat', 'chora', 'chori', 'gabru'],
};
export const SONG_SECONDS = [100, 720]; // real songs only: no Shorts, no full movies/jukeboxes
export function relevant(item, pillar) {
  const t = ` ${norm(item.title)} `;
  const has = (w) => t.includes(` ${w} `);
  if (pillar === 'A' && ['haryanvi', 'jaat', 'jatt'].some(has)) return false; // devotional/epic, not a Haryanvi track by an artist named Shiva
  return item.seconds >= SONG_SECONDS[0] && item.seconds <= SONG_SECONDS[1] && (NICHE_TERMS[pillar] ?? []).some(has);
}
export const PILLARS = { A: 'SURVERSE ITIHAS — cinematic mythic epic', B: 'SURVERSE SHAAM — golden-hour romance', C: 'SURVERSE MITTI — desi folk / Haryanvi / hip-hop lab' };
const SUNO_STYLE_MAX = 1000;
const STOP = new Set('song songs official video lyrical lyrics lyric full audio new hindi music ft feat x and the of a in to with by from for on is my me tu tera teri mera meri hai ka ki ke ko se na ho 2024 2025 2026 hd 4k shorts short version remix cover reprise live hit hits status'.split(' '));

export class MusicError extends Error { constructor(status, message) { super(message); this.status = status; } }
const nowIso = () => new Date().toISOString();
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const clean = (s, n = 2000) => String(s ?? '').replace(/\u0000/g, '').trim().slice(0, n);
export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9ऀ-ॿ ]+/g, ' ').replace(/\s+/g, ' ').trim();
const iso8601 = (d) => { const m = String(d || '').match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0; };

/* ---------------- YouTube access (owner's connected login, or an optional free API key) ---------------- */
async function ytAuth(kv, env, fetchImpl) {
  if (env.YOUTUBE_API_KEY) return { q: `key=${encodeURIComponent(env.YOUTUBE_API_KEY)}`, headers: {}, via: 'api_key' };
  const cached = await kv.get(K.token, 'json');
  if (cached?.access_token && cached.exp > Date.now() + 60e3) return { q: '', headers: { authorization: `Bearer ${cached.access_token}` }, via: 'sunverse_login' };
  const app = await kv.get('yt/oauth-app', 'json');
  const tok = await kv.get('yt/oauth-token', 'json');
  if (!app?.client_id || !tok?.refresh_token) throw new MusicError(409, 'YouTube is not connected: open Keys → YouTube posting → Connect YouTube, then run research again');
  const r = await fetchImpl('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: app.client_id, client_secret: app.client_secret, refresh_token: tok.refresh_token, grant_type: 'refresh_token' }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new MusicError(502, `YouTube login refresh failed (${j.error || r.status}): reconnect YouTube in Keys`);
  await kv.put(K.token, JSON.stringify({ access_token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3000) * 1000 }), { expirationTtl: 3600 });
  return { q: '', headers: { authorization: `Bearer ${j.access_token}` }, via: 'sunverse_login' };
}
async function yt(auth, path, params, fetchImpl) {
  const qs = new URLSearchParams(params).toString() + (auth.q ? `&${auth.q}` : '');
  const r = await fetchImpl(`${YT}/${path}?${qs}`, { headers: auth.headers });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`YouTube ${path} HTTP ${r.status}: ${clean(j?.error?.message || '', 140)}`);
  return j;
}
function toItem(v, now) {
  const published = v.snippet?.publishedAt || null;
  const views = Number(v.statistics?.viewCount ?? NaN);
  const age = published ? Math.max(1, (now - Date.parse(published)) / 86400e3) : null;
  return {
    id: v.id, title: clean(v.snippet?.title, 160), channel: clean(v.snippet?.channelTitle, 80), published,
    views: Number.isFinite(views) ? views : null, likes: v.statistics?.likeCount != null ? Number(v.statistics.likeCount) : null,
    comments: v.statistics?.commentCount != null ? Number(v.statistics.commentCount) : null,
    seconds: iso8601(v.contentDetails?.duration), age_days: age ? Math.round(age * 10) / 10 : null,
    views_per_day: Number.isFinite(views) && age ? Math.round(views / age) : null, url: `https://youtu.be/${v.id}`,
  };
}
async function details(auth, ids, fetchImpl, now) {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const j = await yt(auth, 'videos', { part: 'snippet,statistics,contentDetails', id: ids.slice(i, i + 50).join(','), maxResults: '50' }, fetchImpl);
    for (const v of j.items ?? []) out.push(toItem(v, now));
  }
  return out;
}
export function keywords(items, n = 15) {
  const c = new Map();
  for (const it of items) {
    const words = new Set(norm(it.title).split(' ').filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)));
    for (const w of words) c.set(w, (c.get(w) || 0) + 1);
  }
  return [...c.entries()].filter(([, k]) => k > 1).sort((a, b) => b[1] - a[1]).slice(0, n).map(([word, count]) => ({ word, count }));
}

export async function research(kv, env, { fetchImpl = fetch, now = Date.now() } = {}) {
  const auth = await ytAuth(kv, env, fetchImpl);
  const out = { at: new Date(now).toISOString(), via: auth.via, region: 'IN', window_days: 21, sources: {}, errors: [], own: null, chart: [], niches: {}, signals: {} };
  // own channel
  try {
    const ch = await yt(auth, 'channels', { part: 'snippet,statistics,contentDetails', forHandle: CHANNEL_HANDLE }, fetchImpl);
    const c = ch.items?.[0];
    if (!c) throw new Error('channel not found');
    const up = c.contentDetails?.relatedPlaylists?.uploads;
    const pl = up ? await yt(auth, 'playlistItems', { part: 'contentDetails', playlistId: up, maxResults: '50' }, fetchImpl) : { items: [] };
    const vids = await details(auth, (pl.items ?? []).map((x) => x.contentDetails?.videoId).filter(Boolean), fetchImpl, now);
    out.own = { title: c.snippet?.title, subscribers: c.statistics?.hiddenSubscriberCount ? null : Number(c.statistics?.subscriberCount ?? NaN), videos: Number(c.statistics?.videoCount ?? NaN),
      uploads: vids.sort((a, b) => (b.views ?? 0) - (a.views ?? 0)) };
    out.sources.own = 'ok';
  } catch (e) { out.sources.own = 'failed'; out.errors.push(`own channel: ${clean(e.message, 160)}`); }
  // India music chart
  try {
    const j = await yt(auth, 'videos', { part: 'snippet,statistics,contentDetails', chart: 'mostPopular', regionCode: 'IN', videoCategoryId: '10', maxResults: '50' }, fetchImpl);
    out.chart = (j.items ?? []).map((v) => toItem(v, now)).filter((x) => x.seconds >= SONG_SECONDS[0]);
    out.sources.chart = 'ok';
  } catch (e) { out.sources.chart = 'failed'; out.errors.push(`music chart: ${clean(e.message, 160)}`); }
  // niche searches: last 21 days, ranked by views
  const after = new Date(now - 21 * 86400e3).toISOString();
  const focus = (await settings(kv)).focus;
  out.focus = focus;
  const plan = focus === 'bhakti' ? { A: BHAKTI_QUERIES } : NICHE_QUERIES;
  for (const p of Object.keys(NICHE_QUERIES)) if (!plan[p]) out.sources[`pillar ${p}`] = 'paused';
  for (const [pillar, qs] of Object.entries(plan)) {
    const ids = new Set();
    for (const q of qs) {
      try {
        const s = await yt(auth, 'search', { part: 'snippet', q, type: 'video', videoCategoryId: '10', order: 'viewCount', publishedAfter: after, regionCode: 'IN', relevanceLanguage: 'hi', maxResults: '25' }, fetchImpl);
        for (const it of s.items ?? []) if (it.id?.videoId) ids.add(it.id.videoId);
        out.sources[`search:${q}`] = 'ok';
      } catch (e) { out.sources[`search:${q}`] = 'failed'; out.errors.push(`search "${q}": ${clean(e.message, 160)}`); }
    }
    try {
      const items = ids.size ? await details(auth, [...ids], fetchImpl, now) : [];
      const keep = items.filter((x) => x.views != null && relevant(x, pillar));
      out.filtered = out.filtered || {};
      out.filtered[pillar] = { found: items.length, kept: keep.length, dropped: items.length - keep.length };
      out.niches[pillar] = keep.sort((a, b) => (b.views_per_day ?? 0) - (a.views_per_day ?? 0)).slice(0, 12);
    } catch (e) { out.niches[pillar] = []; out.errors.push(`niche ${pillar} stats: ${clean(e.message, 160)}`); }
  }
  for (const p of Object.keys(plan)) {
    const it = out.niches[p] ?? [];
    const secs = it.map((x) => x.seconds).filter(Boolean).sort((a, b) => a - b);
    out.signals[p] = { keywords: keywords(it, 12), median_seconds: secs.length ? secs[Math.floor(secs.length / 2)] : null, top_views_per_day: it[0]?.views_per_day ?? null, count: it.length };
  }
  out.signals.chart = { keywords: keywords(out.chart, 15) };
  out.ok = Object.values(out.sources).some((v) => v === 'ok');
  out.queries = plan;
  if (!out.ok) throw new MusicError(502, `Research failed on every source: ${out.errors.slice(0, 3).join(' | ')}`);
  await kv.put(K.research, JSON.stringify(out));
  return out;
}
export const getResearch = (kv) => kv.get(K.research, 'json');

/* ---------------- Music Director rules ---------------- */
export function mdRules(md) {
  const text = String(md || '');
  const sec = (re) => { const parts = text.split(/\n(?=## )/); return parts.filter((p) => re.test(p.split('\n')[0])).join('\n'); };
  const yaml = (text.match(/```yaml\n([\s\S]*?)```/) || [])[1] || '';
  const bpm = {};
  let cur = null;
  for (const line of yaml.split('\n')) {
    const p = line.match(/^\s{4}([ABC])_[a-z_]+:/); if (p) cur = p[1];
    const b = line.match(/^\s+bpm:\s*\{(.*)\}/);
    if (cur && b) bpm[cur] = [...b[1].matchAll(/\[(\d+),\s*(\d+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
  }
  const version = (text.match(/\|\s*Version\s*\|\s*\**([0-9][0-9.]*)/i) || [])[1] || null;
  const brief = [sec(/^## 0\./), sec(/^## 3\./), sec(/^## 10\./), sec(/^## 11\./), sec(/^## 13\./), sec(/^## 15\./)].join('\n').replace(/\n{3,}/g, '\n\n');
  return { version, yaml, brief, bpm };
}
async function loadRules(env) {
  if (!env.ASSETS) throw new MusicError(503, 'Music Director rules unavailable: ASSETS binding missing');
  const r = await env.ASSETS.fetch(new Request(`https://assets.local${MD_PATH}`));
  if (!r.ok) throw new MusicError(503, `Music Director rules unavailable (HTTP ${r.status})`);
  return mdRules(await r.text());
}

/* ---------------- songs store ---------------- */
async function ids(kv) { return (await kv.get(K.index, 'json')) ?? []; }
export async function list(kv, n = 30) {
  const out = [];
  for (const id of (await ids(kv)).slice(0, n)) { const s = await kv.get(K.song(id), 'json'); if (s) out.push(s); }
  return out;
}
export async function get(kv, id) { const s = await kv.get(K.song(id), 'json'); if (!s) throw new MusicError(404, `No song ${id}`); return s; }
async function save(kv, s) {
  await kv.put(K.song(s.id), JSON.stringify(s));
  const all = (await ids(kv)).filter((x) => x !== s.id); all.unshift(s.id);
  for (const old of all.slice(120)) await kv.delete(K.song(old));
  await kv.put(K.index, JSON.stringify(all.slice(0, 120)));
  return s;
}
export const compact = (s) => ({ id: s.id, title: s.title, pillar: s.pillar, hook: s.hook, status: s.status, createdAt: s.createdAt, auto: !!s.auto,
  bpm: s.spec?.tempo?.bpm ?? null, key: s.spec?.harmony?.key ?? null, checks_passed: (s.checks ?? []).filter((c) => c.ok).length, checks_total: (s.checks ?? []).length });
export async function decide(kv, id, action) {
  const s = await get(kv, id);
  if (action === 'delete') { await kv.delete(K.song(id)); await kv.put(K.index, JSON.stringify((await ids(kv)).filter((x) => x !== id))); return { deleted: id }; }
  if (!['approve', 'reject', 'produced'].includes(action)) throw new MusicError(400, 'action must be approve, reject, produced or delete');
  s.status = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'produced';
  s.decidedAt = nowIso();
  return save(kv, s);
}
export async function attachStudio(kv, id, jobId) {
  const s = await get(kv, id);
  Object.assign(s, { studio_job: jobId, status: 'produced', decidedAt: nowIso() });
  return save(kv, s);
}
export async function settings(kv, a) {
  const cur = { auto: true, focus: 'bhakti', ...((await kv.get(K.settings, 'json')) ?? {}) };
  let changed = false;
  if (a && typeof a.auto === 'boolean') { cur.auto = a.auto; changed = true; }
  if (a && FOCUS[a.focus]) { cur.focus = a.focus; changed = true; }
  if (changed) await kv.put(K.settings, JSON.stringify(cur));
  return cur;
}

/* ---------------- composition ---------------- */
export function parseJson(t) {
  const s = String(t ?? '').replace(/```(?:json)?/g, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('brain did not return JSON');
  try { return JSON.parse(s.slice(a, b + 1)); }
  catch { return JSON.parse(s.slice(a, b + 1).replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"')); }
}
const fmtN = (n) => (n == null ? '?' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
export function trendBrief(res, pillar) {
  if (!res) return { text: 'NO TREND DATA (research has not run). Compose from the Music Director rules only and say so in why_now.', refs: [] };
  const refs = [];
  const add = (it, tag) => { refs.push({ ...it, tag }); return `[T${refs.length}] "${it.title}" — ${it.channel} · ${fmtN(it.views)} views · ${fmtN(it.views_per_day)}/day · ${it.age_days}d old · ${Math.round((it.seconds || 0) / 60 * 10) / 10} min`; };
  const lines = [`Research ${res.at} (YouTube Data API, India, last ${res.window_days} days).`];
  const ps = (pillar === 'auto' ? Object.keys(NICHE_QUERIES) : [pillar]).filter((p) => res.niches?.[p]);
  for (const p of ps) {
    lines.push(`\nPillar ${p} niche (${(res.queries?.[p] ?? NICHE_QUERIES[p]).join(', ')}), fastest first:`);
    for (const it of (res.niches?.[p] ?? []).slice(0, pillar === 'auto' ? 5 : 8)) lines.push(add(it, p));
    const kw = res.signals?.[p]?.keywords?.map((k) => `${k.word}×${k.count}`).join(', ');
    if (kw) lines.push(`Title keywords: ${kw}. Median length ${Math.round((res.signals[p].median_seconds || 0) / 6) / 10} min.`);
  }
  if (res.chart?.length) { lines.push('\nIndia music chart today (top 6):'); for (const it of res.chart.slice(0, 6)) lines.push(add(it, 'chart')); }
  if (res.own?.uploads?.length) {
    lines.push(`\nSURVERSE own uploads (views): ${res.own.uploads.slice(0, 14).map((u) => `"${u.title.slice(0, 50)}" ${fmtN(u.views)}`).join('; ')}`);
  }
  return { text: lines.join('\n'), refs };
}
const SYSTEM = `You are MD, the Music Director and composer of SURVERSE (YouTube @SURVERSE_09), an Indian AI-music channel. House singer KoBhit (warm male baritone-tenor), lyricist COCO.
You write ORIGINAL songs that ride current trends while sounding unmistakably SURVERSE. Rules:
- Follow the Music Director rules you are given exactly (pillars, BPM ranges, harmony, instruments, vocal identity, lyric philosophy, structure, avoid list).
- Use trends only for themes, formats, moods, tempo and keywords. NEVER copy or paraphrase any trending song's title, hook, lyrics or melody.
- Never repeat a SURVERSE song that already exists.
- Lyrics in natural Hindi/Hindustani written in ROMAN script (Hinglish transliteration), never Devanagari. Minimal English.
- Every choice has a reason. Be specific like a professional music director, never vague.
Reply with ONE valid JSON object only, no markdown.`;

export const MOODS = ['Epic / heroic', 'Devotional', 'Sad / heartbreak', 'Romantic', 'Nostalgic', 'Dark / intense', 'Hopeful / uplifting', 'Energetic / party'];
function planPrompt(rules, brief, avoidTitles, pillar, idea, theme, mood, focus = 'all', deity = '') {
  return `MUSIC DIRECTOR RULES (v${rules.version}):
${rules.yaml}
${rules.brief.slice(0, 6000)}

TREND EVIDENCE:
${brief.text}

ALREADY MADE (do not repeat these songs or their stories): ${avoidTitles.slice(0, 60).join(' | ') || 'none'}
${focus === 'bhakti' ? `CURRENT FOCUS (owner decision, overrides pillar shares): ONLY devotional songs about Bhagwan or Mata (Hindu gods and goddesses). Bhakti only: a moment from the deity's katha or leela, a devotee's prayer, pukaar, surrender or celebration, told with a story angle, not plain praise (praise-only songs are SURVERSE's weakest performers). Fully respectful and true to scripture and tradition. No romance, no party or club elements, no film-song pastiche. Pillar A.\n` : ''}${deity ? `DEITY: ${clean(deity, 80)} — the song is about this deity\n` : ''}PILLAR: ${pillar === 'auto' ? 'choose the pillar with the strongest trend opportunity that fits SURVERSE' : `${pillar} — ${PILLARS[pillar]}`}
OWNER THEME: ${theme ? `${clean(theme, 600)} — the song MUST be about this` : 'none — find the best opportunity yourself'}
OWNER MOOD: ${mood ? `${clean(mood, 120)} — the whole song (tempo, key, instruments, vocal, lyrics) MUST carry this mood` : 'none — choose what fits the trend'}
OWNER NOTE: ${idea ? clean(idea, 600) : 'none'}

Design ONE new song. "structure" must list ALL sections of the full song in order (7 to 11 entries, total 150-270 seconds, energy 1-10); the two entries below only show the format. Return JSON:
{"title":"2-5 words, Roman script; the title IS the hook phrase","pillar":"A|B|C","format":"e.g. legend speaks first-person / station-platform separation","hook":"the sung hook line; it must start with the exact title words","concept":"2-3 sentences","story":"who, where, when, what is at stake — 3-4 sentences","why_now":"2-3 sentences citing trend evidence by tag like [T2] [T5] with the real numbers","trend_refs":[2,5],
"identity":{"primary_genre":"","secondary_genre":"","subgenre":"","mood":"","audience":"","listening":""},
"tempo":{"bpm":0,"time_signature":"4/4","feel":"","drums":"kick/snare/hat pattern","reason":""},
"harmony":{"key":"","scale_or_raga":"","progression_verse":"","progression_chorus":"","hook_note":"","reason":""},
"instruments":{"dominant":[""],"supporting":[""],"subtle":[""],"signature":"how the bansuri Sun motif and sunrise swell appear"},
"sound":{"texture":"","space":"","mix":""},
"vocal":{"profile":"","delivery":[{"section":"","technique":""}],"arrangement":"","production":""},
"structure":[{"section":"Intro","bars":4,"seconds":10,"energy":2,"arrangement":"what plays","vocal":"none"},{"section":"Verse 1","bars":16,"seconds":40,"energy":4,"arrangement":"what plays and changes","vocal":"delivery"}],
"short":{"section":"","why":""}}`;
}
function lyricPrompt(rules, plan) {
  const hook = clean(plan.title || plan.hook, 80);
  const sections = (Array.isArray(plan.structure) ? plan.structure : []).map((x) => x.section).filter(Boolean).join(' → ');
  return `LYRIC RULES:
${(rules.brief.match(/## 10\.[\s\S]*?(?=\n## |$)/) || [''])[0]}

SONG PLAN:
${JSON.stringify(plan).slice(0, 6000)}

Write the complete song for Suno like a top Hindi film lyricist.
CRAFT (all required):
- Sections in this order with Suno tags on their own lines: ${sections || '[Intro] [Verse 1] [Pre-Chorus] [Chorus] [Verse 2] [Chorus] [Bridge] [Final Chorus] [Outro]'}
- Verses and choruses: 4 lines each (pre-chorus/bridge 2-4). Rhyme AABB or ABAB with TRUE end rhymes (same last sound, e.g. raat/saath, jalta/chalta).
- 8-14 syllables per line, singable, lines in a pair similar length.
- The chorus starts with the exact hook "${hook}" and is identical every time it repeats.
- Concrete images from the story (places, objects, time of day, the character's own words). No abstract filler like "zindagi ki kahani", "dil ki baat", "jeevan ki sachchai".
- Pure Hindi/Hindustani in Roman script. No English words.
Return JSON:
{"lyrics":"the full lyrics; every section starts with its tag in square brackets on its own line, e.g. [Verse 1]; sections separated by a blank line; instrument or performance directions only inside parentheses, never as sung lines",
"pronunciation":[{"word":"","say":""}],
"suno_style":"ONE paragraph of 500-900 characters for Suno's Style of Music box: genre, subgenre, BPM, feel, key/raga colour, every main instrument with its role, sound texture, warm male baritone-tenor lead (describe, never name a real artist) and his delivery per section, mood, how the arrangement builds, mix direction",
"suno_exclude":"comma list of things to avoid",
"variants":[{"name":"Version A — ...","style":"alternative Suno style, 300-600 characters"},{"name":"Version B — ...","style":"..."}]}`;
}
function editPrompt(plan, lyrics) {
  return `You are a senior Hindi film lyricist editing a junior's draft for SURVERSE.
STORY: ${clean(plan.story || plan.concept, 900)}
MOOD: ${clean(plan.identity?.mood || '', 120)}
HOOK (keep exactly, chorus must start with it): ${clean(plan.title || plan.hook, 80)}

DRAFT:
${lyrics}

Rewrite the draft into a finished song. Keep every section tag and its order, keep the chorus identical each time.
Fix: weak or forced rhymes (make true end rhymes AABB/ABAB), lines that are prose or abstract filler, repeated ideas between verses, English words, uneven line lengths (8-14 syllables), clichés. Add concrete images from the story. Verse 2 must move the story forward; the bridge is the emotional turn; the outro lands the last image.
Roman-script Hindi only. Return JSON: {"lyrics":"the finished lyrics","changes":"one sentence on what you improved"}`;
}

export function checks(song, rules, res, existingTitles) {
  const out = [];
  const add = (id, ok, note) => out.push({ id, ok: !!ok, note });
  const bpm = Number(song.spec?.tempo?.bpm);
  const ranges = rules.bpm?.[song.pillar] ?? [];
  const inRange = ranges.some(([a, b]) => bpm >= a && bpm <= b);
  add('bpm_range', Number.isFinite(bpm) && (inRange || !ranges.length), Number.isFinite(bpm) ? `${bpm} BPM vs pillar ${song.pillar} ranges ${ranges.map((r) => r.join('–')).join(', ') || 'n/a'}` : 'no BPM');
  const lyr = String(song.lyrics || '');
  const choruses = lyr.split(/\n(?=\[)/).filter((b) => /^\[(final\s+)?(chorus|mukhda|hook)/i.test(b.trim()));
  add('has_chorus', choruses.length > 0, `${choruses.length} chorus/mukhda/hook section(s)`);
  const hook = norm(song.hook || song.title).split(' ').slice(0, 4).join(' ');
  add('hook_in_chorus', !!hook && choruses.length > 0 && choruses.every((c) => norm(c).includes(hook)), `hook "${hook}" ${choruses.length ? 'checked in every chorus' : 'not checkable'}`);
  const tw = norm(song.title).split(' ').slice(0, 3).join(' ');
  add('title_is_hook', !!tw && choruses.length > 0 && choruses.every((c) => norm(c).includes(tw)), `title words "${tw}" ${choruses.length ? 'sung in every chorus' : 'not checkable'}`);
  add('roman_script', !/[ऀ-ॿ]/.test(lyr + (song.title || '')), 'lyrics and title in Roman script');
  const words = lyr.replace(/\[[^\]]*\]/g, ' ').split(/\s+/).filter(Boolean).length;
  add('lyrics_length', words >= 120 && words <= 600, `${words} words`);
  const t = norm(song.title);
  const dup = existingTitles.find((x) => norm(x) === t || (t.length > 6 && norm(x).includes(t)));
  add('not_a_repeat', !dup, dup ? `matches existing "${dup}"` : 'title not used before');
  const trendTitles = [...(res?.chart ?? []), ...Object.values(res?.niches ?? {}).flat()].map((x) => norm(x.title.split(/[|(\[-]/)[0]));
  const lines = lyr.split('\n').map(norm).filter((l) => l.split(' ').length >= 3);
  const copied = trendTitles.find((tt) => tt.split(' ').length >= 2 && (tt === t || lines.some((l) => l === tt)));
  add('no_copied_trend', !copied, copied ? `matches trending title "${copied}"` : 'no trending title copied into title or lyric lines');
  const style = String(song.suno?.style || '');
  add('suno_style_length', style.length >= 400 && style.length <= SUNO_STYLE_MAX, `${style.length}/${SUNO_STYLE_MAX} characters`);
  const total = (song.spec?.structure ?? []).reduce((a, s) => a + (Number(s.seconds) || 0), 0);
  add('structure_timed', (song.spec?.structure ?? []).length >= 4 && total > 60, `${(song.spec?.structure ?? []).length} sections, ~${Math.round(total)} s`);
  add('trend_evidence', !!res && (song.trend_basis ?? []).length > 0, res ? `${(song.trend_basis ?? []).length} real trend reference(s)` : 'no research yet: composed from rules only');
  return out;
}

// Suno needs [Section] tags; models sometimes write "Intro", "**Chorus:**" or "(Verse 1)" instead.
const SECTION_RE = /^(intro|outro|verse(?:\s*\d+)?|pre[- ]?chorus|post[- ]?chorus|final chorus|chorus(?:\s*\d+)?|hook|refrain|bridge|mukhda|antara(?:\s*\d+)?|interlude|instrumental(?: break)?|break|drop|build[- ]?up|lalkaar|rap(?: verse)?)$/i;
export function normalizeTags(lyrics) {
  let fixed = 0;
  const out = String(lyrics || '').split('\n').map((line) => {
    const t = line.trim().replace(/^[*#_\s]+|[*_\s]+$/g, '').replace(/^[\[(]\s*|\s*[\])]$/g, '').replace(/:$/, '').trim();
    if (/^\[[^\]]+\]$/.test(line.trim())) return line.trim();
    if (t && t.length < 30 && SECTION_RE.test(t)) { fixed++; return `[${t.replace(/\b\w/g, (c) => c.toUpperCase())}]`; }
    return line;
  }).join('\n');
  return { text: out, fixed };
}
// Code repairs for thin model output (deterministic, labelled on the song as repairs).
export function structureFromLyrics(lyrics, given) {
  const blocks = String(lyrics || '').split(/\n(?=\[)/).map((b) => b.trim()).filter((b) => /^\[/.test(b));
  const energy = (name) => /final/i.test(name) ? 10 : /chorus|mukhda|hook/i.test(name) ? 8 : /bridge|lalkaar|drop/i.test(name) ? 9 : /pre/i.test(name) ? 6 : /verse|antara/i.test(name) ? 5 : 3;
  const out = blocks.map((b) => {
    const section = b.match(/^\[([^\]]+)\]/)[1].trim();
    const lines = b.split('\n').slice(1).filter((l) => l.trim() && !/^\(.*\)$/.test(l.trim())).length;
    const prev = (given || []).find((g) => norm(g.section) === norm(section)) || {};
    return { section, bars: lines ? lines * 2 : 4, seconds: Math.max(8, lines * 5.5), energy: energy(section), arrangement: prev.arrangement || '', vocal: prev.vocal || '', derived: true };
  });
  return out.length ? out : (given || []);
}
export function enrichStyle(style, plan) {
  const t = plan.tempo || {}, h = plan.harmony || {}, i = plan.instruments || {}, v = plan.vocal || {}, so = plan.sound || {}, id = plan.identity || {};
  const list = (x) => (Array.isArray(x) ? x.filter(Boolean).join(', ') : clean(x, 200));
  const parts = [clean(style, 400), [id.primary_genre, id.subgenre].filter(Boolean).join(', '), t.bpm ? `${t.bpm} BPM ${t.feel || ''}`.trim() : '', t.drums, [h.key, h.scale_or_raga].filter(Boolean).join(' with '),
    i.dominant && `lead instruments: ${list(i.dominant)}`, i.supporting && `supporting: ${list(i.supporting)}`, i.signature, v.profile, (v.delivery || []).map((d) => d && `${d.section}: ${d.technique}`).filter(Boolean).join('; '),
    id.mood && `mood: ${id.mood}`, so.texture, so.mix];
  const seen = new Set(); let out = '';
  for (const p of parts.map((x) => clean(x, 260)).filter(Boolean)) { const k = norm(p); if (seen.has(k)) continue; seen.add(k); if ((out + ', ' + p).length > 950) break; out = out ? `${out}, ${p}` : p; }
  return out;
}
async function aiJson(ai, system, prompt, label) {
  const r = await ai(system, prompt);
  try { return { json: parseJson(r.text), r }; } catch (e) {
    const r2 = await ai(system, `${prompt}\n\nIMPORTANT: your previous reply was not valid JSON. Reply again with ONLY one valid JSON object: double quotes, no comments, no trailing commas, no text outside the braces.`);
    try { return { json: parseJson(r2.text), r: r2 }; } catch (e2) { throw new MusicError(502, `Composer ${label} was not valid JSON twice (${r2.provider || 'brain'}): try again`); }
  }
}
export async function compose(kv, env, { pillar = 'auto', idea = '', theme = '', mood = '', deity = '', auto = false } = {}, { ai, fetchImpl = fetch, now = Date.now() } = {}) {
  if (typeof ai !== 'function') throw new MusicError(503, 'No AI brain available');
  if (!['auto', 'A', 'B', 'C'].includes(pillar)) throw new MusicError(400, 'pillar must be auto, A, B or C');
  const focus = (await settings(kv)).focus;
  if (focus === 'bhakti') pillar = 'A'; // other pillars are paused by the owner
  const rules = await loadRules(env);
  let res = await getResearch(kv);
  if (!res || now - Date.parse(res.at) > 26 * 3600e3) {
    try { res = await research(kv, env, { fetchImpl, now }); } catch (e) { if (!res) res = null; }
  }
  const brief = trendBrief(res, pillar);
  const mine = await list(kv, 120);
  const existing = [...(res?.own?.uploads ?? []).map((u) => u.title.split(/[|(\[-]/)[0].trim()), ...mine.filter((s) => s.status !== 'rejected').map((s) => s.title)];
  const { json: plan, r: p1 } = await aiJson(ai, SYSTEM, planPrompt(rules, brief, existing, pillar, idea, theme, mood, focus, deity), 'plan');
  if (!['A', 'B', 'C'].includes(plan.pillar) || focus === 'bhakti') plan.pillar = pillar === 'auto' ? 'A' : pillar;
  const { json: lyr, r: p2 } = await aiJson(ai, SYSTEM, lyricPrompt(rules, plan), 'lyrics');
  const repairs = [];
  const n0 = normalizeTags(lyr.lyrics); lyr.lyrics = n0.text;
  if (n0.fixed) repairs.push(`${n0.fixed} section label(s) turned into Suno [tags]`);
  // lyric editor pass: a second lyricist rewrites weak lines; keep the draft if the edit is unusable
  let edited = null;
  try {
    const p3 = await ai(SYSTEM, editPrompt(plan, clean(lyr.lyrics, 8000)));
    const e = parseJson(p3.text);
    if (e?.lyrics) e.lyrics = normalizeTags(e.lyrics).text;
    const tagsOf = (t) => (String(t).match(/^\[[^\]]+\]/gm) || []).join('|');
    if (e?.lyrics && tagsOf(e.lyrics) === tagsOf(lyr.lyrics) && String(e.lyrics).length > 200) { edited = { by: [p3.provider, p3.model].filter(Boolean).join(':'), changes: clean(e.changes, 300) }; lyr.lyrics = e.lyrics; }
    else edited = { by: [p3.provider, p3.model].filter(Boolean).join(':'), changes: 'edit rejected: it changed the section layout, draft kept' };
  } catch (e) { edited = { by: null, changes: `edit pass skipped: ${clean(e.message, 120)}` }; }
  if (!Array.isArray(plan.structure) || plan.structure.length < 5) { plan.structure = structureFromLyrics(lyr.lyrics, plan.structure); repairs.push('structure rebuilt from the lyric sections'); }
  if (String(lyr.suno_style || '').length < 400) { lyr.suno_style = enrichStyle(lyr.suno_style, plan); repairs.push('Suno style completed from the production spec'); }
  const refs = (Array.isArray(plan.trend_refs) ? plan.trend_refs : []).map((n) => brief.refs[Number(n) - 1]).filter(Boolean)
    .map((r) => ({ tag: r.tag, title: r.title, channel: r.channel, views: r.views, views_per_day: r.views_per_day, age_days: r.age_days, url: r.url }));
  const song = {
    id: `md_${hex(5)}`, createdAt: new Date(now).toISOString(), status: 'draft', auto: !!auto, rules_version: rules.version,
    pillar: plan.pillar, title: clean(plan.title, 80), hook: clean(plan.hook, 160), format: clean(plan.format, 200), concept: clean(plan.concept, 800), story: clean(plan.story, 1200),
    why_now: clean(plan.why_now, 900), idea: clean(idea, 600) || null, theme: clean(theme, 600) || null, mood: clean(mood, 120) || null, deity: clean(deity, 80) || null, focus, research_at: res?.at ?? null, trend_basis: refs,
    spec: { identity: plan.identity ?? {}, tempo: plan.tempo ?? {}, harmony: plan.harmony ?? {}, instruments: plan.instruments ?? {}, sound: plan.sound ?? {}, vocal: plan.vocal ?? {}, structure: Array.isArray(plan.structure) ? plan.structure.slice(0, 16) : [] },
    short: plan.short ?? null,
    lyrics: clean(lyr.lyrics, 8000), pronunciation: Array.isArray(lyr.pronunciation) ? lyr.pronunciation.slice(0, 20) : [],
    suno: { style: clean(lyr.suno_style, 1200), exclude: clean(lyr.suno_exclude, 500), variants: Array.isArray(lyr.variants) ? lyr.variants.slice(0, 3).map((v) => ({ name: clean(v.name, 80), style: clean(v.style, 800) })) : [] },
    model: [p1.provider, p1.model].filter(Boolean).join(':'), lyrics_model: [p2.provider, p2.model].filter(Boolean).join(':'),
    edit: edited, repairs, evaluation: 'pending: audio not generated yet (score only after listening)',
  };
  song.checks = checks(song, rules, res, existing);
  return save(kv, song);
}

/* ---------------- automation ---------------- */
// Daily (cron): refresh research, then one new draft song if auto is on and none was made in the last 20 h.
export async function daily(kv, env, deps) {
  const out = {};
  const st = await settings(kv);
  const res = await getResearch(kv);
  if (!res || deps.now - Date.parse(res.at) > 20 * 3600e3) {
    try { const r = await research(kv, env, deps); out.research = `ok (${Object.values(r.sources).filter((v) => v === 'ok').length} sources)`; } catch (e) { out.research = `failed: ${clean(e.message, 160)}`; }
  } else out.research = 'fresh';
  if (st.auto === false) { out.compose = 'auto off'; return out; }
  const last = (await list(kv, 1))[0];
  if (last && deps.now - Date.parse(last.createdAt) < 20 * 3600e3) { out.compose = 'already composed today'; return out; }
  try { const s = await compose(kv, env, { pillar: 'auto', auto: true }, deps); out.compose = `${s.id} "${s.title}"`; out.song = s; } catch (e) { out.compose = `failed: ${clean(e.message, 160)}`; }
  return out;
}
