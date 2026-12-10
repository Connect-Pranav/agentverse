import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../src/composer.mjs';
import worker from '../src/index.mjs';

const MD = readFileSync(new URL('../../music/MUSIC_DIRECTOR.md', import.meta.url), 'utf8');
const memKV = () => { const m = new Map(); return { m, async get(k, t) { const v = m.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }, async put(k, v) { m.set(k, typeof v === 'string' ? v : JSON.stringify(v)); }, async delete(k) { m.delete(k); } }; };
const assets = { async fetch(req) { return new URL(req.url).pathname === C.MD_PATH ? new Response(MD) : new Response('nf', { status: 404 }); } };
const NOW = Date.parse('2026-12-10T10:00:00Z');
const day = (d) => new Date(NOW - d * 86400e3).toISOString();
const vid = (id, title, views, ageDays, ch = 'Some Channel', dur = 'PT3M30S') => ({ id, snippet: { title, channelTitle: ch, publishedAt: day(ageDays) }, statistics: { viewCount: String(views), likeCount: '10', commentCount: '2' }, contentDetails: { duration: dur } });
const DB = {
  own: [vid('o1', 'Angad Ki Lalkaar | SURVERSE', 704, 30, 'SURVERSE'), vid('o2', 'I Am Karna | SURVERSE', 363, 30, 'SURVERSE')],
  chart: [vid('c1', 'Big Film Song Official Video', 9000000, 3)],
  A: [vid('a1', 'Karna Ki Pratigya Mahabharat Song', 300000, 3), vid('a2', 'Mahadev Tandav Song', 50000, 10), vid('a3', 'Arjun Mahabharat Song', 900000, 20), vid('x1', 'Daddy Cool Film Song', 9e7, 5), vid('x2', 'Har Har Mahadev #shorts', 5e6, 2, 'S', 'PT30S'), vid('x3', 'Ramayan Full Movie', 9e6, 2, 'M', 'PT2H10M')],
  B: [vid('b1', 'Tere Bina Sad Song', 100000, 5)],
  C: [vid('h1', 'Haryanvi Chora Song', 70000, 7)],
};
function fakeFetch(fail = {}) {
  const calls = [];
  const f = async (url, opt) => {
    const u = new URL(String(url)); calls.push(u.pathname + u.search);
    const ok = (j) => new Response(JSON.stringify(j), { status: 200 });
    if (u.hostname === 'oauth2.googleapis.com') return ok({ access_token: 'AT', expires_in: 3600 });
    assert.equal(opt.headers.authorization, 'Bearer AT');
    const p = u.pathname.split('/').pop(), q = u.searchParams;
    if (p === 'channels') return ok({ items: [{ snippet: { title: 'SURVERSE' }, statistics: { subscriberCount: '17', videoCount: '14' }, contentDetails: { relatedPlaylists: { uploads: 'UU1' } } }] });
    if (p === 'playlistItems') return ok({ items: DB.own.map((v) => ({ contentDetails: { videoId: v.id } })) });
    if (p === 'search') {
      if (fail[q.get('q')]) return new Response(JSON.stringify({ error: { message: 'quotaExceeded' } }), { status: 403 });
      const pil = C.BHAKTI_QUERIES.includes(q.get('q')) ? 'A' : Object.entries(C.NICHE_QUERIES).find(([, qs]) => qs.includes(q.get('q')))[0];
      return ok({ items: DB[pil].map((v) => ({ id: { videoId: v.id } })) });
    }
    if (p === 'videos' && q.get('chart')) return ok({ items: DB.chart });
    if (p === 'videos') { const ids = q.get('id').split(','); return ok({ items: [...DB.own, ...DB.A, ...DB.B, ...DB.C].filter((v) => ids.includes(v.id)) }); }
    return new Response('{}', { status: 404 });
  };
  f.calls = calls;
  return f;
}
const connected = async () => { const kv = memKV(); await kv.put('yt/oauth-app', JSON.stringify({ client_id: 'id', client_secret: 'sec' })); await kv.put('yt/oauth-token', JSON.stringify({ refresh_token: 'rt' })); return kv; };

test('research reads real YouTube data, ranks niches by views/day and reports failed sources', async () => {
  const kv = await connected();
  await C.settings(kv, { focus: 'all' });
  const r = await C.research(kv, {}, { fetchImpl: fakeFetch({ 'mahadev song': true }), now: NOW });
  assert.equal(r.via, 'sunverse_login');
  assert.equal(r.own.subscribers, 17);
  assert.equal(r.own.uploads[0].title, 'Angad Ki Lalkaar | SURVERSE');
  assert.deepEqual(r.niches.A.map((x) => x.id), ['a1', 'a3', 'a2']); // 100k/day, 45k/day, 5k/day; off-topic hit, Short and full movie dropped
  assert.deepEqual(r.filtered.A, { found: 6, kept: 3, dropped: 3 });
  assert.equal(r.niches.A[0].views_per_day, 100000);
  assert.equal(r.sources['search:mahadev song'], 'failed');
  assert.match(r.errors.join(' '), /mahadev song.*quotaExceeded/);
  assert.ok(r.signals.A.keywords.some((k) => k.word === 'mahabharat'));
  assert.deepEqual(await C.getResearch(kv), r);
});

test('niche relevance: whole words, song length, and no Haryanvi tracks in the epic niche', () => {
  const it = (title, seconds = 200) => ({ title, seconds });
  assert.equal(C.relevant(it('Jai Shri Ram Bhajan'), 'A'), true);
  assert.equal(C.relevant(it('Gundey Aage | Shiva Choudhary | New Haryanvi Song'), 'A'), false);
  assert.equal(C.relevant(it('Ramesh Party Song'), 'A'), false);
  assert.equal(C.relevant(it('Har Har Mahadev #shorts', 30), 'A'), false);
  assert.equal(C.relevant(it('Gundey Aage | Shiva Choudhary | New Haryanvi Song'), 'C'), true);
});

test('research refuses to run (no fake data) when YouTube is not connected', async () => {
  await assert.rejects(C.research(memKV(), {}, { fetchImpl: fakeFetch(), now: NOW }), (e) => e.status === 409 && /Connect YouTube/.test(e.message));
});

test('Bhagwan & Mata focus (default): research searches only bhajan niches, other pillars paused; compose forces pillar A with the focus brief', async () => {
  const kv = await connected();
  assert.equal((await C.settings(kv)).focus, 'bhakti');
  const f = fakeFetch();
  const r = await C.research(kv, {}, { fetchImpl: f, now: NOW });
  const searched = f.calls.filter((c) => c.startsWith('/youtube/v3/search')).map((c) => new URLSearchParams(c.split('?')[1]).get('q'));
  assert.deepEqual(searched, C.BHAKTI_QUERIES);
  assert.equal(r.sources['pillar B'], 'paused');
  assert.equal(r.sources['pillar C'], 'paused');
  assert.deepEqual(Object.keys(r.niches), ['A']);
  const prompts = [];
  const ai = async (sys, prompt) => { prompts.push(prompt); return { text: JSON.stringify([{ ...PLAN, pillar: 'B' }, LYR, { lyrics: LYR.lyrics, changes: 'x' }][prompts.length - 1]), provider: 't' }; };
  const s = await C.compose(kv, { ASSETS: assets }, { pillar: 'B', deity: 'Durga Maa', mood: 'Raudra / fierce' }, { ai, fetchImpl: f, now: NOW });
  assert.equal(s.pillar, 'A');
  assert.equal(s.focus, 'bhakti');
  assert.equal(s.deity, 'Durga Maa');
  assert.match(prompts[0], /CURRENT FOCUS .*ONLY devotional songs about Bhagwan or Mata/);
  assert.match(prompts[0], /DEITY: Durga Maa/);
  assert.match(prompts[0], /PILLAR: A/);
  await C.settings(kv, { focus: 'all' });
  assert.equal((await C.settings(kv)).focus, 'all');
});

test('Music Director rules parse the pillar BPM ranges', () => {
  const r = C.mdRules(MD);
  assert.equal(r.version, '1.1');
  assert.deepEqual(r.bpm.B, [[68, 78], [86, 96], [98, 108]]);
  assert.ok(r.bpm.A.some(([a, b]) => a === 138 && b === 150));
  assert.match(r.brief, /Lyric-writing philosophy/);
});

const PLAN = { title: 'Suraj Ka Vachan', pillar: 'A', format: 'legend speaks', hook: 'Suraj ka vachan', concept: 'Karna at dawn.', story: 'Karna before war.', why_now: 'Mahabharat songs rise [T1].', trend_refs: [1, 99],
  tempo: { bpm: 90, feel: 'half-time' }, harmony: { key: 'D minor' }, instruments: {}, sound: {}, vocal: {},
  structure: [{ section: 'Intro', seconds: 10 }, { section: 'Verse 1', seconds: 30 }, { section: 'Chorus', seconds: 30 }, { section: 'Bridge', seconds: 20 }, { section: 'Final Chorus', seconds: 30 }], short: { section: 'Chorus' } };
const verse = 'main surya ka beta hoon par duniya ne thukraya mujhko har sangram mein maine apna dharm nibhaya '.repeat(4);
const LYR = { lyrics: `[Intro]\n(bansuri)\n[Verse 1]\n${verse}\n[Chorus]\nSuraj ka vachan hai yeh\nmain jhukunga nahin\n[Verse 2]\n${verse}\n[Chorus]\nSuraj ka vachan hai yeh\nmain rukunga nahin\n[Bridge]\nlalkaar\n[Final Chorus]\nSuraj ka vachan hai yeh`,
  suno_style: 'Indian cinematic orchestral epic, 90 BPM half-time, D minor with Bhairav colour, dhol and low taiko toms, low strings ostinato, brass swells, male choir chants, bansuri motif in intro, warm male baritone lead with slight grit, sunrise swell into every chorus, wide cinematic mix, vocal forward, dhol and kick carved apart so the low end stays clean, choir placed wide behind the lead, natural breaths kept, bansuri reprise and a conch hit to end.',
  suno_exclude: 'generic EDM drop, heavy autotune', variants: [{ name: 'Version A', style: 'acoustic' }] };

test('compose: plan → lyrics → editor pass → saved draft with real trend basis and passing checks', async () => {
  const kv = await connected();
  await C.settings(kv, { focus: 'all' });
  await C.research(kv, {}, { fetchImpl: fakeFetch(), now: NOW });
  const prompts = [];
  const EDIT = { lyrics: LYR.lyrics.replace('main jhukunga nahin', 'main jhukunga nahin, ye mera vaada'), changes: 'tightened rhymes' };
  const ai = async (system, prompt) => { prompts.push(prompt); return { text: JSON.stringify([PLAN, LYR, EDIT][prompts.length - 1]), provider: 'test', model: 'm' }; };
  const s = await C.compose(kv, { ASSETS: assets }, { pillar: 'A', idea: 'Karna at sunrise', theme: 'Karna ki aakhri raat', mood: 'Sad / heartbreak' }, { ai, fetchImpl: fakeFetch(), now: NOW });
  assert.equal(prompts.length, 3);
  assert.match(prompts[2], /senior Hindi film lyricist/);
  assert.match(prompts[1], /chorus starts with the exact hook "Suraj Ka Vachan"/);
  assert.match(prompts[0], /\[T1\] "Karna Ki Pratigya Mahabharat Song"/);
  assert.match(prompts[0], /ALREADY MADE.*Angad Ki Lalkaar/);
  assert.match(prompts[0], /OWNER THEME: Karna ki aakhri raat — the song MUST be about this/);
  assert.match(prompts[0], /OWNER MOOD: Sad \/ heartbreak — the whole song/);
  assert.match(prompts[0], /OWNER NOTE: Karna at sunrise/);
  assert.ok(prompts[0].length < 16000, `plan prompt ${prompts[0].length} chars`);
  assert.equal(s.status, 'draft');
  assert.equal(s.theme, 'Karna ki aakhri raat');
  assert.match(s.lyrics, /ye mera vaada/);
  assert.equal(s.edit.changes, 'tightened rhymes');
  assert.equal(s.mood, 'Sad / heartbreak');
  assert.deepEqual(s.trend_basis.map((t) => t.title), ['Karna Ki Pratigya Mahabharat Song']); // [T99] does not exist → dropped
  const failed = s.checks.filter((c) => !c.ok).map((c) => c.id);
  assert.deepEqual(failed, []);
  assert.equal((await C.list(kv)).length, 1);
  const d = await C.decide(kv, s.id, 'approve');
  assert.equal(d.status, 'approved');
});

test('checks catch copied trend titles, Devanagari, BPM out of range and repeats', () => {
  const rules = C.mdRules(MD);
  const res = { chart: [], niches: { A: [{ title: 'Karna Ki Pratigya | Mahabharat Song' }] } };
  const song = { pillar: 'B', title: 'Karna Ki Pratigya', hook: 'karna ki pratigya', lyrics: '[Chorus]\nकर्ण', spec: { tempo: { bpm: 140 }, structure: [] }, suno: { style: 'x' }, trend_basis: [] };
  const c = Object.fromEntries(C.checks(song, rules, res, ['Old Song']).map((x) => [x.id, x.ok]));
  assert.equal(c.bpm_range, false);
  assert.equal(c.no_copied_trend, false);
  assert.equal(c.roman_script, false);
  assert.equal(c.suno_style_length, false);
  const r2 = Object.fromEntries(C.checks({ ...song, title: 'Old Song' }, rules, res, ['Old Song']).map((x) => [x.id, x.ok]));
  assert.equal(r2.not_a_repeat, false);
});

test('repairs: structure from lyric tags and a thin Suno style completed from the spec', () => {
  const st = C.structureFromLyrics('[Intro]\n(bansuri)\n[Verse 1]\na\nb\nc\nd\n[Chorus]\nx\ny\n[Final Chorus]\nx\ny', [{ section: 'Chorus', arrangement: 'full dhol' }]);
  assert.deepEqual(st.map((x) => x.section), ['Intro', 'Verse 1', 'Chorus', 'Final Chorus']);
  assert.equal(st[2].arrangement, 'full dhol');
  assert.ok(st[3].energy > st[1].energy);
  const style = C.enrichStyle('Indian cinematic orchestral, 72 BPM', { tempo: { bpm: 72, feel: 'slow' }, harmony: { key: 'E minor', scale_or_raga: 'Shivranjani' }, instruments: { dominant: ['bansuri', 'low strings'] }, vocal: { profile: 'warm male baritone', delivery: [{ section: 'Chorus', technique: 'open chest voice' }] }, identity: { mood: 'sad' }, sound: { mix: 'vocal forward' } });
  assert.match(style, /E minor with Shivranjani/);
  assert.match(style, /lead instruments: bansuri, low strings/);
  assert.ok(style.length <= 950);
});

test('a broken JSON reply is retried once before giving up', async () => {
  const kv = await connected();
  const replies = ['oops {not json', JSON.stringify(PLAN), JSON.stringify(LYR), JSON.stringify({ lyrics: LYR.lyrics, changes: 'ok' })];
  let i = 0; const prompts = [];
  const ai = async (system, prompt) => { prompts.push(prompt); return { text: replies[i++], provider: 't' }; };
  const s = await C.compose(kv, { ASSETS: assets }, { pillar: 'A' }, { ai, fetchImpl: fakeFetch(), now: NOW });
  assert.equal(s.title, 'Suraj Ka Vachan');
  assert.match(prompts[1], /previous reply was not valid JSON/);
});

test('section labels without brackets become Suno tags', () => {
  const r = C.normalizeTags('Intro\n(guitar)\n**Verse 1:**\nline one\nChorus\nStation pe\n(Final Chorus)\nStation pe\n[Outro]\nbye\nverse of love');
  assert.equal(r.text, '[Intro]\n(guitar)\n[Verse 1]\nline one\n[Chorus]\nStation pe\n[Final Chorus]\nStation pe\n[Outro]\nbye\nverse of love');
  assert.equal(r.fixed, 4);
});

test('compose surfaces bad brain output as an error instead of saving junk', async () => {
  const kv = await connected();
  const ai = async () => ({ text: 'sorry I cannot', provider: 'x' });
  await assert.rejects(C.compose(kv, { ASSETS: assets }, {}, { ai, fetchImpl: fakeFetch(), now: NOW }), /not valid JSON twice/);
  assert.equal((await C.list(kv)).length, 0);
});

test('daily: researches when stale, composes once, then skips the same day; respects auto off', async () => {
  const kv = await connected();
  let n = 0;
  const ai = async () => ({ text: JSON.stringify(n++ % 2 === 0 ? PLAN : LYR), provider: 't' });
  const r1 = await C.daily(kv, { ASSETS: assets }, { ai, fetchImpl: fakeFetch(), now: NOW });
  assert.match(r1.research, /^ok/);
  assert.match(r1.compose, /^md_/);
  const r2 = await C.daily(kv, { ASSETS: assets }, { ai, fetchImpl: fakeFetch(), now: NOW + 3600e3 });
  assert.equal(r2.research, 'fresh');
  assert.equal(r2.compose, 'already composed today');
  await C.settings(kv, { auto: false });
  const r3 = await C.daily(kv, { ASSETS: assets }, { ai, fetchImpl: fakeFetch(), now: NOW + 30 * 3600e3 });
  assert.equal(r3.compose, 'auto off');
});

test('REST /api/music needs the owner token and returns research + songs', async () => {
  const env = { MEDIA: memKV(), MCP_TOKEN: 'tok', ASSETS: assets };
  assert.equal((await worker.fetch(new Request('https://sv.test/api/music'), env)).status, 401);
  const r = await worker.fetch(new Request('https://sv.test/api/music', { headers: { authorization: 'Bearer tok' } }), env);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.research, null);
  assert.deepEqual(j.songs, []);
  assert.equal(j.settings.auto, true);
  const bad = await worker.fetch(new Request('https://sv.test/api/music/research', { method: 'POST', headers: { authorization: 'Bearer tok' } }), env);
  assert.equal(bad.status, 409); // YouTube not connected → visible error, no fake research
});
