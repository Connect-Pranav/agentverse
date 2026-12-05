import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.mjs';

function memKV() {
  const m = new Map();
  const buf = async (v) => (v instanceof ReadableStream ? new Uint8Array(await new Response(v).arrayBuffer()) : typeof v === 'string' ? v : new Uint8Array(v instanceof ArrayBuffer ? v : v.buffer ?? v));
  return {
    async put(k, v, o) { m.set(k, { v: await buf(v), meta: o?.metadata ?? null }); },
    async get(k, t) { const e = m.get(k); if (!e) return null; if (t === 'json') return JSON.parse(e.v); if (t === 'stream') return new Response(e.v).body; return e.v; },
    async getWithMetadata(k, t) { const e = m.get(k); return e ? { value: t === 'stream' ? new Response(e.v).body : e.v, metadata: e.meta } : { value: null, metadata: null }; },
    async delete(k) { m.delete(k); },
  };
}
const env = () => ({ MEDIA: memKV(), MCP_TOKEN: 'tok', INR_PER_USD: '88' });
const B = 'https://sv.test';
const rpc = async (e, method, params, id = 1, path = '/mcp', auth = 'Bearer tok') =>
  worker.fetch(new Request(B + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) }), e);
const tool = async (e, name, args) => (await (await rpc(e, 'tools/call', { name, arguments: args })).json()).result;

test('MCP handshake, auth and tool list', async () => {
  const e = env();
  assert.equal((await rpc(e, 'initialize', {}, 1, '/mcp', null)).status, 401);
  const init = await (await rpc(e, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })).json();
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.equal(init.result.serverInfo.name, 'agentverse-sunverse');
  const viaPath = await (await rpc(e, 'tools/list', {}, 2, '/mcp/tok', null)).json();
  assert.ok(viaPath.result.tools.some((t) => t.name === 'approve_song_job'));
  const note = await worker.fetch(new Request(B + '/mcp', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }), e);
  assert.equal(note.status, 202);
  const bad = await (await rpc(e, 'tools/call', { name: 'nope', arguments: {} })).json();
  assert.equal(bad.error.code, -32602);
});

test('full flow: create → upload page → analysis → approval in chat → video → metadata', async () => {
  const e = env();
  const c = await tool(e, 'create_song_job', { title: 'Shaam Ki Laali' });
  assert.equal(c.structuredContent.status, 'uploading');
  assert.deepEqual(c.structuredContent.credits, { lyrics: 'COCO', singer: 'KoBhit' });
  const up = new URL(c.structuredContent.upload_url).pathname;
  const page = await worker.fetch(new Request(B + up), e);
  assert.match(await page.text(), /Upload song/);
  assert.equal((await worker.fetch(new Request(B + up, { method: 'PUT', headers: { 'content-type': 'image/png', 'content-length': '3' }, body: new Uint8Array(3) }), e)).status, 415);
  const put = await worker.fetch(new Request(B + up, { method: 'PUT', headers: { 'content-type': 'audio/mpeg', 'content-length': '500' }, body: new Uint8Array(500) }), e);
  assert.equal((await put.json()).status, 'queued');
  const id = c.structuredContent.job_id;
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  assert.equal((await worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', body: '{}' }), e)).status, 401);
  const cl = await (await worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e)).json();
  assert.equal(cl.stage, 'analyze');
  const au = await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/audio`, { headers: R }), e);
  assert.equal((await au.arrayBuffer()).byteLength, 500);
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/analysis`, { method: 'PUT', headers: R, body: JSON.stringify({ durationS: 30, mood: 'warm', theme: 'evening', scenes: [{ start: 0, end: 15, image_prompt: 'sunset' }, { start: 15, end: 30, image_prompt: 'moon' }], lyrics_lines: [{ start: 1, end: 3, text: 'Shaam ki laali' }], youtube: { title: 'Shaam Ki Laali | Sunverse', description: 'Lyrics: COCO · Singer: KoBhit', tags: ['hindi song'] } }) }), e);
  const g = (await tool(e, 'get_song_job', { job_id: id })).structuredContent;
  assert.equal(g.status, 'needs_approval');
  assert.equal(g.image_count, 2);
  assert.equal(g.est_cost_inr, 12);
  assert.equal((await (await worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e)).json()).job, null, 'nothing paid before approval');
  assert.equal((await tool(e, 'approve_song_job', { job_id: id })).structuredContent.status, 'approved');
  assert.equal((await (await worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e)).json()).stage, 'render');
  const vp = (n, parts, body) => worker.fetch(new Request(B + `/api/songvideo/runner/${id}/video?part=${n}&parts=${parts}&meta=${encodeURIComponent('{"imageCostUsd":0.134}')}`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-length': String(body.length) }, body }), e);
  await vp(1, 2, new Uint8Array([1, 2]));
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/thumb`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-length': '1' }, body: new Uint8Array([7]) }), e);
  assert.equal((await (await vp(2, 2, new Uint8Array([3]))).json()).job.status, 'ready');
  const ready = (await tool(e, 'get_song_job', { job_id: id })).structuredContent;
  assert.ok(ready.video_url && ready.thumbnail_url);
  const v = await worker.fetch(new Request(ready.video_url), e);
  assert.deepEqual([...new Uint8Array(await v.arrayBuffer())], [1, 2, 3]);
  // progress + YouTube posting (only after the owner says post)
  assert.equal((await (await worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e)).json()).job, null, 'nothing posted before owner approval');
  const pub = (await tool(e, 'publish_to_youtube', { job_id: id, privacy: 'unlisted' })).structuredContent;
  assert.equal(pub.publish.state, 'requested');
  assert.equal((await tool(e, 'publish_to_youtube', { job_id: id })).isError, true, 'no double post');
  const pc = await (await worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e)).json();
  assert.equal(pc.stage, 'publish');
  assert.equal(pc.job.publish.privacy, 'unlisted');
  const rv = await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/video`, { headers: R }), e);
  assert.deepEqual([...new Uint8Array(await rv.arrayBuffer())], [1, 2, 3]);
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/progress`, { method: 'POST', headers: R, body: JSON.stringify({ stage: 'publish', step: 'Uploading to YouTube', done: 1, total: 3, eta_s: 40 }) }), e);
  assert.equal((await tool(e, 'get_song_job', { job_id: id })).structuredContent.progress.eta_s, 40);
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/fail`, { method: 'POST', headers: R, body: JSON.stringify({ error: 'quota' }) }), e);
  assert.equal((await tool(e, 'get_song_job', { job_id: id })).structuredContent.publish.state, 'requested', 'retry after a failure');
  await worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e);
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/published`, { method: 'POST', headers: R, body: JSON.stringify({ video_id: 'abcDEF12345', privacy: 'unlisted' }) }), e);
  const done = (await tool(e, 'get_song_job', { job_id: id })).structuredContent;
  assert.equal(done.publish.state, 'published');
  assert.equal(done.publish.url, 'https://youtu.be/abcDEF12345');
  assert.equal(done.lyrics_preview[0], 'Shaam ki laali');
  const meta = (await tool(e, 'get_youtube_metadata', { job_id: id })).structuredContent;
  assert.equal(meta.title, 'Shaam Ki Laali | Sunverse');
  const list = (await tool(e, 'list_song_jobs', {})).structuredContent.jobs;
  assert.equal(list[0].status, 'ready');
  assert.equal((await tool(e, 'delete_song_job', { job_id: id })).structuredContent.deleted, id);
  assert.equal((await tool(e, 'get_song_job', { job_id: id })).isError, true);
});

test('owner REST publish needs token and a ready video; instant start dispatch', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => { calls.push([String(u), o]); return new Response(null, { status: 204 }); };
  try {
    const e = { ...env(), GH_DISPATCH_TOKEN: 'ghp_x' };
    const H = { authorization: 'Bearer tok', 'content-type': 'application/json' };
    const waits = [];
    const ctx = { waitUntil: (p) => waits.push(p) };
    const c = await (await worker.fetch(new Request(B + '/api/songvideo', { method: 'POST', headers: H, body: '{"title":"T"}' }), e, ctx)).json();
    const id = c.job.job_id;
    assert.equal(c.job.instant_start, true);
    assert.equal((await worker.fetch(new Request(B + `/api/songvideo/${id}/publish`, { method: 'POST', body: '{}' }), e, ctx)).status, 401);
    assert.equal((await worker.fetch(new Request(B + `/api/songvideo/${id}/publish`, { method: 'POST', headers: H, body: '{}' }), e, ctx)).status, 409);
    const up = await worker.fetch(new Request(B + `/api/songvideo/${id}/audio`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-type': 'audio/mpeg', 'content-length': '10' }, body: new Uint8Array(10) }), e, ctx);
    assert.equal((await up.json()).job.status, 'queued');
    await Promise.all(waits);
    assert.equal(calls.length, 1);
    assert.match(calls[0][0], /actions\/workflows\/songvideo\.yml\/dispatches$/);
    assert.equal(calls[0][1].headers.authorization, 'Bearer ghp_x');
    const h = await (await worker.fetch(new Request(B + '/health'), e)).json();
    assert.equal(h.instantStart, true);
  } finally { globalThis.fetch = realFetch; }
});

test('cloud brain: free text brain first, Workers AI small-model fallback, caps keep image budget', async () => {
  const seen = []; const realFetch = globalThis.fetch; let polOk = true;
  globalThis.fetch = async (u, init) => {
    if (String(u).includes('text.pollinations.ai')) return polOk ? new Response(JSON.stringify({ choices: [{ message: { content: '{"src":"pol"}' } }] }), { headers: { 'content-type': 'application/json' } }) : new Response('pay', { status: 402 });
    return realFetch(u, init);
  };
  try {
    const e = { ...env(), BRAIN_DAILY_CALLS: '5', BRAIN_WAI_CALLS: '1', AI: { run: async (m) => { seen.push(m); if (m.includes('glm')) throw new Error('5028: deprecated'); if (m.includes('8b')) return { choices: [{ message: { content: '{"ok":true}' } }] }; return { response: '' }; } } };
    const call = (auth) => worker.fetch(new Request(B + '/api/brain', { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: 'Bearer tok' } : {}) }, body: JSON.stringify({ system: 's', prompt: 'p' }) }), e);
    assert.equal((await call(false)).status, 401);
    const r = await (await call(true)).json();
    assert.equal(r.text, '{"src":"pol"}'); assert.equal(r.model, 'pollinations-openai');
    assert.equal(seen.length, 0, 'Workers AI untouched while the free text brain works');
    polOk = false;
    const r2 = await (await call(true)).json();
    assert.equal(r2.text, '{"ok":true}', 'falls back to Workers AI');
    assert.ok(!seen.some((m) => m.includes('70b')), 'no big models on the shared allowance');
    assert.equal((await call(true)).status, 429, 'Workers AI share is capped so images keep budget');
    polOk = true;
    assert.equal((await call(true)).status, 200);
    assert.equal((await call(true)).status, 200);
    assert.equal((await call(true)).status, 429, 'overall daily cap');
    assert.equal((await (await worker.fetch(new Request(B + '/health'), e)).json()).brain, true);
  } finally { globalThis.fetch = realFetch; }
});

test('growth: runner reports, simple auto vs approval, owner decisions, MCP tools', async () => {
  const e = env();
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const f = (path, method = 'GET', body) => worker.fetch(new Request(B + path, { method, headers: H, body: body ? JSON.stringify(body) : undefined }), e);
  assert.equal((await worker.fetch(new Request(B + '/api/growth'), e)).status, 401);
  assert.equal((await (await f('/api/growth')).json()).connected, false);
  const st = await (await f('/api/growth/runner')).json();
  assert.equal(st.settings.autoSimple, true);
  const rep = await (await f('/api/growth/runner/report', 'POST', {
    channel: { id: 'UCx', title: 'SUNVERSE', subs: 120, views: 5000, videos: 12 },
    new_subs: [{ id: 'UCa', name: 'Riya' }],
    drafts: [
      { cid: 'c1', thread_id: 'c1', author: 'Amit', text: 'Beautiful song!', reply: 'Thank you Amit! 🙏', kind: 'simple', posted: true },
      { cid: 'c2', thread_id: 'c2', author: 'Neha', text: 'Can we collab?', reply: 'Hi Neha, thanks for reaching out!', kind: 'needs_ok' },
      { cid: 'c3', thread_id: 'c3', author: 'bot', text: 'free subs here', reply: '', kind: 'skip' },
    ],
    seen: ['c1', 'c2', 'c3'],
  })).json();
  assert.equal(rep.connected, true);
  assert.equal(rep.waiting, 1);
  assert.equal(rep.posted_today, 1);
  assert.equal(rep.new_subscribers[0].name, 'Riya');
  assert.equal((await f('/api/growth/reply/c2', 'POST', { action: 'approve', draft: 'see https://x.y' })).status, 400, 'no link replies');
  await f('/api/growth/reply/c2', 'POST', { action: 'approve', draft: 'Hi Neha, DM us on Instagram @sunverse 🙌' });
  const st2 = await (await f('/api/growth/runner')).json();
  assert.deepEqual(st2.approved.map((x) => x.cid), ['c2']);
  assert.ok(st2.seen.includes('c3'));
  await f('/api/growth/runner/report', 'POST', { posted: [{ cid: 'c2' }] });
  const g = (await tool(e, 'get_growth_report', {})).structuredContent;
  assert.equal(g.waiting, 0);
  assert.equal(g.posted_today, 2);
  assert.equal((await tool(e, 'set_auto_replies', { on: false })).structuredContent.settings.autoSimple, false);
});

test('YouTube Short: owner request → runner → published, retry on failure', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const c = (await tool(e, 'create_song_job', { title: 'S' })).structuredContent;
  const id = c.job_id;
  assert.equal((await tool(e, 'make_youtube_short', { job_id: id })).isError, true, 'needs a ready video');
  await worker.fetch(new Request(new URL(c.upload_url).href, { method: 'PUT', headers: { 'content-type': 'audio/mpeg', 'content-length': '5' }, body: new Uint8Array(5) }), e);
  const claim = async () => (await worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e)).json();
  await claim();
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/analysis`, { method: 'PUT', headers: R, body: JSON.stringify({ durationS: 10, scenes: [{ start: 0, end: 10, image_prompt: 'x' }] }) }), e);
  await tool(e, 'approve_song_job', { job_id: id });
  await claim();
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/video?part=1&parts=1`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-length': '1' }, body: new Uint8Array([1]) }), e);
  assert.equal((await tool(e, 'make_youtube_short', { job_id: id, privacy: 'unlisted' })).structuredContent.short.state, 'requested');
  let cl = await claim();
  assert.equal(cl.stage, 'short');
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/fail`, { method: 'POST', headers: R, body: JSON.stringify({ error: 'x', stage: 'short' }) }), e);
  cl = await claim();
  assert.equal(cl.stage, 'short', 'retried');
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/short-done`, { method: 'POST', headers: R, body: JSON.stringify({ video_id: 'shortID123' }) }), e);
  const j = (await tool(e, 'get_song_job', { job_id: id })).structuredContent;
  assert.equal(j.short.url, 'https://youtube.com/shorts/shortID123');
  assert.equal(j.status, 'ready');
});

test('runner auth via GitHub OIDC; free Cloudflare images skip the approval; pending count; image endpoint', async () => {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1' };
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const sign = async (claims) => { const h = enc({ alg: 'RS256', kid: 'k1' }), p = enc(claims); const sig = Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${h}.${p}`))).toString('base64url'); return `${h}.${p}.${sig}`; };
  const now = Math.floor(Date.now() / 1000);
  const good = await sign({ iss: 'https://token.actions.githubusercontent.com', aud: 'agentverse', repository: 'Connect-Pranav/agentverse', ref: 'refs/heads/main', exp: now + 300, nbf: now - 5 });
  const other = await sign({ iss: 'https://token.actions.githubusercontent.com', aud: 'agentverse', repository: 'evil/fork', ref: 'refs/heads/main', exp: now + 300 });
  const branch = await sign({ iss: 'https://token.actions.githubusercontent.com', aud: 'agentverse', repository: 'Connect-Pranav/agentverse', ref: 'refs/heads/x', exp: now + 300 });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u) => String(u).includes('jwks') ? new Response(JSON.stringify({ keys: [jwk] })) : realFetch(u);
  try {
    const e = { ...env(), AI: { run: async (m) => ({ image: Buffer.from([0xff, 0xd8, 0xff, 1, 2]).toString('base64') }) } };
    const R = (t) => ({ authorization: 'Bearer ' + t, 'content-type': 'application/json' });
    const f = (path, t, method = 'GET', body) => worker.fetch(new Request(B + path, { method, headers: R(t), body: body ? JSON.stringify(body) : undefined }), e);
    assert.equal((await f('/api/songvideo/runner/pending', other)).status, 401, 'other repo rejected');
    assert.equal((await f('/api/songvideo/runner/pending', branch)).status, 401, 'other branch rejected');
    assert.equal((await f('/api/songvideo/', good)).status, 401, 'OIDC is not owner access');
    assert.equal((await (await f('/api/songvideo/runner/pending', good)).json()).pending, 0);
    const c = (await tool(e, 'create_song_job', { title: 'Free' })).structuredContent;
    await worker.fetch(new Request(c.upload_url, { method: 'PUT', headers: { 'content-type': 'audio/mpeg', 'content-length': '4' }, body: new Uint8Array(4) }), e);
    assert.equal((await (await f('/api/songvideo/runner/pending', good)).json()).pending, 1);
    const cl = await (await f('/api/songvideo/runner/claim', good, 'POST', {})).json();
    assert.equal(cl.stage, 'analyze');
    await f(`/api/songvideo/runner/${c.job_id}/analysis`, good, 'PUT', { durationS: 20, image_engine: 'cloudflare', scenes: [{ start: 0, end: 20, image_prompt: 'x' }] });
    const j = (await tool(e, 'get_song_job', { job_id: c.job_id })).structuredContent;
    assert.equal(j.status, 'approved', 'free plan goes straight to rendering');
    assert.equal(j.est_cost_usd, 0);
    assert.equal(j.auto_approved, true);
    const img = await f(`/api/songvideo/runner/${c.job_id}/image`, good, 'POST', { prompt: 'sunset' });
    assert.equal(img.headers.get('content-type'), 'image/jpeg');
    assert.deepEqual([...new Uint8Array(await img.arrayBuffer())], [0xff, 0xd8, 0xff, 1, 2]);
    assert.equal((await f('/api/brain', other, 'POST', { prompt: 'x' })).status, 401);
  } finally { globalThis.fetch = realFetch; }
});

test('Start now: owner-only, needs GH_DISPATCH_TOKEN, dispatches the renderer', async () => {
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const go = (e, auth = true) => worker.fetch(new Request(B + '/api/songvideo/start', { method: 'POST', headers: auth ? H : {}, body: '{}' }), e);
  assert.equal((await go(env(), false)).status, 401);
  const r = await go(env());
  assert.equal(r.status, 409);
  assert.match((await r.json()).error, /GH_DISPATCH_TOKEN/);
  const realFetch = globalThis.fetch; const calls = [];
  globalThis.fetch = async (u, o) => { calls.push(String(u)); return new Response(null, { status: 204 }); };
  try { const ok = await go({ ...env(), GH_DISPATCH_TOKEN: 'g' }); assert.equal((await ok.json()).started, true); assert.match(calls[0], /songvideo\.yml\/dispatches/); }
  finally { globalThis.fetch = realFetch; }
});

test('scene image previews: runner uploads, owner sees them by unguessable link', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok' };
  const c = (await tool(e, 'create_song_job', { title: 'G' })).structuredContent;
  const id = c.job_id;
  const put = (n, body, summary) => worker.fetch(new Request(B + `/api/songvideo/runner/${id}/img/${n}?summary=${encodeURIComponent(summary)}`, { method: 'PUT', headers: { ...R, 'content-length': String(body.length) }, body }), e);
  assert.equal((await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/img/1`, { method: 'PUT', headers: { 'content-length': '2' }, body: new Uint8Array(2) }), e)).status, 401);
  assert.equal((await put(99, new Uint8Array(2), 'x')).status, 400);
  await put(2, new Uint8Array([9, 9]), 'Moon over the river');
  await put(1, new Uint8Array([1, 2, 3]), 'Sunset on the rooftop');
  const j = (await tool(e, 'get_song_job', { job_id: id })).structuredContent;
  assert.deepEqual(j.images.map((x) => x.summary), ['Sunset on the rooftop', 'Moon over the river']);
  const r = await worker.fetch(new Request(j.images[0].url), e);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [1, 2, 3]);
  assert.equal((await worker.fetch(new Request(B + '/sv/' + 'a'.repeat(32) + '/1.jpg'), e)).status, 404);
  await tool(e, 'delete_song_job', { job_id: id });
  assert.equal((await worker.fetch(new Request(j.images[0].url), e)).status, 404);
});

test('push: VAPID key, subscribe, inbox, wake-up push with ES256 VAPID JWT', async () => {
  const e = env();
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const f = (path, method = 'GET', body, h = H) => worker.fetch(new Request(B + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), e);
  assert.equal((await f('/api/push/key', 'GET', null, {})).status, 401);
  const key = (await (await f('/api/push/key')).json()).key;
  assert.equal(Buffer.from(key, 'base64url').length, 65);
  assert.equal((await f('/api/push/subscribe', 'POST', { subscription: { endpoint: 'javascript:x' } })).status, 400);
  const { inbox } = await (await f('/api/push/subscribe', 'POST', { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' } })).json();
  const realFetch = globalThis.fetch; const sent = [];
  globalThis.fetch = async (u, o) => { sent.push([String(u), o.headers]); return new Response(null, { status: 201 }); };
  try {
    assert.equal((await (await f('/api/push/test', 'POST', {})).json()).sent, 1);
    const auth = sent[0][1].Authorization;
    const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(auth);
    assert.equal(k, key);
    const [h, p, sig] = t.split('.');
    assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://fcm.googleapis.com');
    const pub = await crypto.subtle.importKey('raw', Buffer.from(key, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, Buffer.from(sig, 'base64url'), new TextEncoder().encode(`${h}.${p}`)), 'VAPID signature valid');
  } finally { globalThis.fetch = realFetch; }
  const msgs = (await (await f(`/api/push/inbox/${inbox}`, 'GET', null, {})).json()).messages;
  assert.equal(msgs[0].body, 'Notifications are on ✓');
  assert.equal((await f('/api/push/inbox/nope', 'GET', null, {})).status, 404);
});

test('redo with a new theme: same MP3, plan and images cleared, queued again', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const c = (await tool(e, 'create_song_job', { title: "Angad's LalKaar", theme: '' })).structuredContent;
  const id = c.job_id;
  assert.equal((await tool(e, 'redo_song_job', { job_id: id, theme: 'x' })).isError, true, 'needs an uploaded song');
  await worker.fetch(new Request(c.upload_url, { method: 'PUT', headers: { 'content-type': 'audio/mpeg', 'content-length': '3' }, body: new Uint8Array(3) }), e);
  await worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e);
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/analysis`, { method: 'PUT', headers: R, body: JSON.stringify({ durationS: 10, image_engine: 'cloudflare', mood: 'love', style_lock: 'anime', scenes: [{ start: 0, end: 10, image_prompt: 'couple' }] }) }), e);
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/img/1`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-length': '1' }, body: new Uint8Array([1]) }), e);
  await worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e);
  assert.equal((await tool(e, 'redo_song_job', { job_id: id, theme: 'x' })).isError, true, 'not while rendering');
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/fail`, { method: 'POST', headers: R, body: JSON.stringify({ error: 'stop' }) }), e);
  const r = (await tool(e, 'redo_song_job', { job_id: id, theme: 'Ramayana — Angad challenges Ravana' })).structuredContent;
  assert.equal(r.status, 'queued');
  assert.equal(r.theme_hint, 'Ramayana — Angad challenges Ravana');
  assert.equal(r.plan, null);
  assert.deepEqual(r.images, []);
  const cl = await (await worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e)).json();
  assert.equal(cl.stage, 'analyze');
  assert.equal(cl.job.hint, 'Ramayana — Angad challenges Ravana');
});

test('video plays across stored parts: Range requests return 206 per part; full download streams all parts', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const c = (await tool(e, 'create_song_job', { title: 'R' })).structuredContent;
  const id = c.job_id;
  await worker.fetch(new Request(c.upload_url, { method: 'PUT', headers: { 'content-type': 'audio/mpeg', 'content-length': '2' }, body: new Uint8Array(2) }), e);
  const claim = () => worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e);
  await claim();
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/analysis`, { method: 'PUT', headers: R, body: JSON.stringify({ durationS: 5, image_engine: 'cloudflare', scenes: [{ start: 0, end: 5, image_prompt: 'x' }] }) }), e);
  await claim();
  const put = (n, arr) => worker.fetch(new Request(B + `/api/songvideo/runner/${id}/video?part=${n}&parts=3`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-length': String(arr.length) }, body: new Uint8Array(arr) }), e);
  await put(1, [0, 1, 2, 3]); await put(2, [4, 5, 6]); await put(3, [7, 8, 9]);
  const url = (await tool(e, 'get_song_job', { job_id: id })).structuredContent.video_url;
  const get = (range) => worker.fetch(new Request(url, { headers: range ? { range } : {} }), e);
  let r = await get('bytes=0-');
  assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), 'bytes 0-3/10'); assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [0, 1, 2, 3]);
  r = await get('bytes=5-8');
  assert.equal(r.headers.get('content-range'), 'bytes 5-6/10'); assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [5, 6]);
  r = await get('bytes=-2');
  assert.equal(r.headers.get('content-range'), 'bytes 8-9/10');
  assert.equal((await get('bytes=20-')).status, 416);
  r = await get();
  assert.equal(r.status, 200); assert.equal(r.headers.get('accept-ranges'), 'bytes'); assert.match(r.headers.get('content-disposition'), /^inline/);
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.match((await worker.fetch(new Request(url + '?dl=1'), e)).headers.get('content-disposition'), /^attachment/);
});

test('Gemini free-tier image plan costs nothing and needs no approval', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const c = (await tool(e, 'create_song_job', { title: 'G' })).structuredContent;
  await worker.fetch(new Request(c.upload_url, { method: 'PUT', headers: { 'content-type': 'audio/mpeg', 'content-length': '2' }, body: new Uint8Array(2) }), e);
  await worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e);
  await worker.fetch(new Request(B + `/api/songvideo/runner/${c.job_id}/analysis`, { method: 'PUT', headers: R, body: JSON.stringify({ durationS: 9, image_engine: 'gemini-free', scenes: [{ start: 0, end: 9, image_prompt: 'x' }] }) }), e);
  const j = (await tool(e, 'get_song_job', { job_id: c.job_id })).structuredContent;
  assert.equal(j.image_engine, 'gemini-free');
  assert.equal(j.est_cost_usd, 0);
  assert.equal(j.status, 'approved');
});

test('CRM: runner upserts leads, owner approves, runner sends, follow-up, replies, suppression', async () => {
  const e = env();
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const f = (path, method = 'GET', body, h = H) => worker.fetch(new Request(B + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }), e);
  assert.equal((await f('/api/crm', 'GET', null, {})).status, 401);
  let v = await (await f('/api/crm/runner/report', 'POST', { upserts: [
    { id: 'hn_1', name: 'Asha', email: 'Asha@Example.com', score: 82, intent: 'high', subject: 'Your portfolio', subject_b: 'Quick idea', body: 'Hi Asha...', followup: 'Just checking' },
    { id: 'rd_2', name: 'u/someone', score: 60, body: 'reply text' },
  ] })).json();
  assert.equal(v.counts.new, 2);
  assert.equal((await f('/api/crm/lead/rd_2', 'POST', { action: 'approve' })).status, 400, 'no email → no auto-send');
  v = await (await f('/api/crm/lead/hn_1', 'POST', { action: 'approve', body: 'Hi Asha, edited.' })).json();
  assert.equal(v.counts.approved, 1);
  let st = await (await f('/api/crm/runner')).json();
  assert.deepEqual(st.to_send.map((x) => x.id), ['hn_1']);
  assert.equal(st.to_send[0].draft.body, 'Hi Asha, edited.');
  assert.equal(st.to_send[0].email, 'asha@example.com');
  await f('/api/crm/runner/report', 'POST', { sent: [{ id: 'hn_1', threadId: 't1', messageId: '<m1>' }] });
  st = await (await f('/api/crm/runner')).json();
  assert.equal(st.to_send.length, 0);
  assert.deepEqual(st.watch.map((x) => x.threadId), ['t1']);
  assert.equal(st.followups.length, 0, 'follow-up only after the wait');
  await f('/api/crm/settings', 'POST', { dailyCap: 1 });
  assert.equal((await (await f('/api/crm')).json()).sent_today, 1);
  v = await (await f('/api/crm/runner/report', 'POST', { replies: [{ id: 'hn_1', snippet: 'Please stop emailing me', unsubscribe: true }] })).json();
  assert.equal(v.inbox[0].snippet, 'Please stop emailing me');
  await f('/api/crm/runner/report', 'POST', { upserts: [{ id: 'hn_9', email: 'asha@example.com', body: 'x' }] });
  assert.equal((await (await f('/api/crm')).json()).leads.some((l) => l.id === 'hn_9'), false, 'suppressed address is never re-added');
  const m = (await tool(e, 'get_foliocraft_leads', {})).structuredContent;
  assert.ok(m.counts.total >= 2);
});

test('video parts uploaded in parallel / out of order still complete correctly', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const c = (await tool(e, 'create_song_job', { title: 'P' })).structuredContent;
  const id = c.job_id;
  await worker.fetch(new Request(c.upload_url, { method: 'PUT', headers: { 'content-type': 'audio/mpeg', 'content-length': '2' }, body: new Uint8Array(2) }), e);
  const claim = () => worker.fetch(new Request(B + '/api/songvideo/runner/claim', { method: 'POST', headers: R, body: '{}' }), e);
  await claim();
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/analysis`, { method: 'PUT', headers: R, body: JSON.stringify({ durationS: 5, image_engine: 'cloudflare', scenes: [{ start: 0, end: 5, image_prompt: 'x' }] }) }), e);
  await claim();
  const put = (n, arr) => worker.fetch(new Request(B + `/api/songvideo/runner/${id}/video?part=${n}&parts=4`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-length': String(arr.length) }, body: new Uint8Array(arr) }), e);
  assert.equal((await put(4, [9])).status, 409, 'last part before the others → asks for the missing ones');
  await Promise.all([put(2, [3, 4]), put(1, [1, 2]), put(3, [5, 6, 7, 8])]);
  assert.equal((await (await put(4, [9])).json()).job.status, 'ready');
  const url = (await tool(e, 'get_song_job', { job_id: id })).structuredContent.video_url;
  assert.deepEqual([...new Uint8Array(await (await worker.fetch(new Request(url), e)).arrayBuffer())], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('weekly planner: auto-approve, post only when due, corrections reach the runner', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const f = (path, method = 'GET', body) => worker.fetch(new Request(B + path, { method, headers: R, body: body === undefined ? undefined : (body instanceof Uint8Array ? body : JSON.stringify(body)) }), e);
  const future = new Date(Date.now() + 2 * 86400e3).toISOString();
  const mk = await (await f('/api/songvideo', 'POST', { title: 'Song A', publish_at: future, privacy: 'unlisted' })).json();
  const id = mk.job.job_id;
  assert.equal(mk.job.schedule.auto, true);
  assert.equal(mk.job.schedule.privacy, 'unlisted');
  await worker.fetch(new Request(B + `/api/songvideo/${id}/audio`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-type': 'audio/mpeg', 'content-length': '10' }, body: new Uint8Array(10) }), e);
  assert.equal((await (await f('/api/songvideo/runner/claim', 'POST', {})).json()).stage, 'analyze');
  await f(`/api/songvideo/runner/${id}/analysis`, 'PUT', { durationS: 20, scenes: [{ start: 0, end: 20, image_prompt: 'x' }], youtube: { title: 'Song A | Sunverse' } });
  assert.equal((await (await f(`/api/songvideo/${id}`)).json()).job.status, 'needs_approval');
  // planner songs don't wait for the owner: the next renderer check-in approves it
  assert.equal((await (await f('/api/songvideo/runner/pending')).json()).pending, 1);
  assert.equal((await (await f(`/api/songvideo/${id}`)).json()).job.status, 'approved');
  await f('/api/songvideo/runner/claim', 'POST', {});
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/video?part=1&parts=1`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-length': '2' }, body: new Uint8Array([1, 2]) }), e);
  assert.equal((await (await f('/api/songvideo/runner/pending')).json()).pending, 0, 'not due yet → nothing posted');
  // move the date to now → posted automatically with the planner privacy
  await f(`/api/songvideo/${id}/schedule`, 'POST', { publish_at: new Date(Date.now() - 1000).toISOString(), privacy: 'unlisted' });
  assert.equal((await (await f('/api/songvideo/runner/pending')).json()).pending, 1);
  const pc = await (await f('/api/songvideo/runner/claim', 'POST', {})).json();
  assert.equal(pc.stage, 'publish');
  assert.equal(pc.job.publish.privacy, 'unlisted');
  // corrections + lyric shift are stored and handed to the runner on redo
  const mk2 = await (await f('/api/songvideo', 'POST', { title: 'Song B' })).json();
  const id2 = mk2.job.job_id;
  await worker.fetch(new Request(B + `/api/songvideo/${id2}/audio`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-type': 'audio/mpeg', 'content-length': '10' }, body: new Uint8Array(10) }), e);
  const rd = await (await f(`/api/songvideo/${id2}/redo`, 'POST', { corrections: 'Show Angad, not a modern couple', areas: ['images', 'story'], lyric_shift: 1.5 })).json();
  assert.equal(rd.job.corrections[0].text, 'Show Angad, not a modern couple');
  assert.equal(rd.job.lyric_shift_s, 1.5);
  const cl = await (await f('/api/songvideo/runner/claim', 'POST', {})).json();
  assert.equal(cl.job.id, id2);
  assert.equal(cl.job.corrections[0].areas[1], 'story');
  assert.equal(cl.job.lyricShift, 1.5);
  // clearing the schedule
  const cleared = await (await f(`/api/songvideo/${id2}/schedule`, 'POST', { publish_at: null })).json();
  assert.equal(cleared.job.schedule, null);
});

test('owner images: upload, free plan, runner fetches them, clear', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const f = (path, method = 'GET', body, h = R) => worker.fetch(new Request(B + path, { method, headers: h, body }), e);
  const id = (await (await f('/api/songvideo', 'POST', JSON.stringify({ title: 'Mine' }))).json()).job.job_id;
  assert.equal((await f(`/api/songvideo/${id}/own/1`, 'PUT', new Uint8Array(4), { authorization: 'Bearer tok', 'content-type': 'text/plain', 'content-length': '4' })).status, 415);
  await f(`/api/songvideo/${id}/own/1`, 'PUT', new Uint8Array([1, 1]), { authorization: 'Bearer tok', 'content-type': 'image/jpeg', 'content-length': '2' });
  const up = await (await f(`/api/songvideo/${id}/own/3`, 'PUT', new Uint8Array([3]), { authorization: 'Bearer tok', 'content-type': 'image/png', 'content-length': '1' })).json();
  assert.equal(up.job.own_images, 2);
  await f(`/api/songvideo/${id}/audio`, 'PUT', new Uint8Array(10), { authorization: 'Bearer tok', 'content-type': 'audio/mpeg', 'content-length': '10' });
  const cl = await (await f('/api/songvideo/runner/claim', 'POST', '{}')).json();
  assert.deepEqual(cl.job.ownImages, [1, 3]);
  await f(`/api/songvideo/runner/${id}/analysis`, 'PUT', JSON.stringify({ durationS: 20, image_engine: 'owner', scenes: [{ start: 0, end: 10, image_prompt: 'owner image 1', own: 1 }, { start: 10, end: 20, image_prompt: 'owner image 3', own: 3 }] }));
  const j = (await (await f(`/api/songvideo/${id}`)).json()).job;
  assert.equal(j.status, 'approved', 'own images cost nothing → straight to video');
  assert.equal(j.est_cost_usd, 0);
  const rc = await (await f('/api/songvideo/runner/claim', 'POST', '{}')).json();
  assert.equal(rc.job.analysis.scenes[1].own, 3);
  const img = await f(`/api/songvideo/runner/${id}/own/3`);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.deepEqual([...new Uint8Array(await img.arrayBuffer())], [3]);
  assert.equal((await f(`/api/songvideo/${id}/own`, 'DELETE')).status, 409, 'not while rendering');
});

test('VANI voice: owner-only Sarvam proxy, key stays server-side, caps, cache and clear errors', async () => {
  const e = { ...env(), SARVAM_API_KEY: 'sk-secret', VANI_TTS_DAILY_CHARS: '40' };
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const call = (path, body, h = H) => worker.fetch(new Request(B + path, body ? { method: 'POST', headers: h, body: JSON.stringify(body) } : { headers: h }), e);
  assert.equal((await call('/api/vani/config', null, {})).status, 401, 'no token, no config');
  const cfg = await (await call('/api/vani/config')).json();
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.model, 'bulbul:v3');
  assert.ok(cfg.speakers.includes('simran'));
  assert.ok(!JSON.stringify(cfg).includes('sk-secret'), 'API key never leaves the Worker');
  const health = await (await worker.fetch(new Request(B + '/health'), e)).json();
  assert.equal(health.vaniVoice, true);

  const real = globalThis.fetch;
  const sent = [];
  let reply = () => new Response(JSON.stringify({ request_id: 'r', audios: [btoa('ID3fake-mp3-bytes')] }), { status: 200, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (url, init) => { sent.push({ url: String(url), init }); return reply(); };
  try {
    assert.equal((await call('/api/vani/tts', { text: 'नमस्ते', speaker: 'evil' })).status, 400, 'speaker allowlist');
    const r = await call('/api/vani/tts', { text: 'नमस्ते, मैं VANI हूँ', speaker: 'ishita', pace: 1.1 });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'audio/mpeg');
    assert.equal(new TextDecoder().decode(await r.arrayBuffer()), 'ID3fake-mp3-bytes');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, 'https://api.sarvam.ai/text-to-speech');
    assert.equal(sent[0].init.headers['api-subscription-key'], 'sk-secret');
    const b = JSON.parse(sent[0].init.body);
    assert.deepEqual([b.language_code, b.speaker, b.pace, b.model], ['hi-IN', 'ishita', 1.1, 'bulbul:v3'], 'Devanagari → hi-IN');
    const again = await call('/api/vani/tts', { text: 'नमस्ते, मैं VANI हूँ', speaker: 'ishita', pace: 1.1 });
    assert.equal(again.headers.get('x-vani-cached'), 'true');
    assert.equal(sent.length, 1, 'repeat phrase served from cache, no credit spent');
    const cap = await call('/api/vani/tts', { text: 'this sentence is far too long for the tiny test cap' });
    assert.equal(cap.status, 429, 'daily character cap');
    reply = () => new Response(JSON.stringify({ error: { message: 'no credits', code: 'insufficient_quota_error' } }), { status: 402 });
    const out = await call('/api/vani/tts', { text: 'Hi' });
    assert.equal(out.status, 502);
    assert.match((await out.json()).error, /credits are used up/);
  } finally { globalThis.fetch = real; }

  const off = { ...env() };
  const nokey = await worker.fetch(new Request(B + '/api/vani/tts', { method: 'POST', headers: H, body: JSON.stringify({ text: 'Hi' }) }), off);
  assert.equal(nokey.status, 503);
  assert.match((await nokey.json()).error, /SARVAM_API_KEY/);
});

test('Work KV store: upsert agent outputs, live query and approval decisions', async () => {
  const e = env();
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' };

  // 1. Initial load should return empty work object
  const initial = await (await worker.fetch(new Request(B + '/api/work'), e)).json();
  assert.deepEqual(initial.items, []);
  assert.equal(initial.cycles, 0);

  // 2. Upsert work items from agent cycle
  const upsertRes = await worker.fetch(new Request(B + '/api/work/upsert', {
    method: 'POST',
    headers: H,
    body: JSON.stringify({
      brand: 'Foliocraft',
      topic: 'Freelance Portfolio Secrets',
      why: 'High audience search volume',
      summary: 'Drafted 2 items',
      model: 'gemini-2.5-flash',
      items: [
        { id: 'item_1', dept: 'Content Engine', title: 'Viral Reel Script', body: 'Hook: Stop using PDF resumes.', needs_approval: true },
        { id: 'item_2', dept: 'Search Visibility', title: 'SEO Keywords', body: 'Keywords: portfolio, dev', needs_approval: false },
      ],
    }),
  }), e);

  assert.equal(upsertRes.status, 200);
  const updated = await upsertRes.json();
  assert.equal(updated.cycles, 1);
  assert.equal(updated.items.length, 2);
  assert.equal(updated.items[0].status, 'waiting');
  assert.equal(updated.items[1].status, 'ready');

  // 3. Live query from dashboard should return the updated items
  const query = await (await worker.fetch(new Request(B + '/api/work'), e)).json();
  assert.equal(query.items.length, 2);
  assert.equal(query.last.brand, 'Foliocraft');

  // 4. Owner approves item_1
  const decideRes = await worker.fetch(new Request(B + '/api/work/decide', {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ id: 'item_1', action: 'approve' }),
  }), e);

  assert.equal(decideRes.status, 200);
  const decideJson = await decideRes.json();
  assert.equal(decideJson.item.status, 'ready');
  assert.equal(decideJson.success, true);
});

test('Telegram bot: webhook handles 1-click inline button approvals', async () => {
  const e = { ...env(), TELEGRAM_BOT_TOKEN: '123456:bot-token', TELEGRAM_CHAT_ID: '987654321' };
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' };

  // First create a work item waiting for approval
  await worker.fetch(new Request(B + '/api/work/upsert', {
    method: 'POST',
    headers: H,
    body: JSON.stringify({
      brand: 'Sunverse',
      topic: 'New Release',
      items: [{ id: 'tg_test_item', dept: 'Publishing & Social', title: 'YouTube Community Post', body: 'Check out our new song', needs_approval: true }],
    }),
  }), e);

  // Mock global fetch for Telegram API endpoints (answerCallbackQuery, editMessageText)
  const real = globalThis.fetch;
  const tgCalls = [];
  globalThis.fetch = async (url, init) => {
    tgCalls.push({ url: String(url), body: JSON.parse(init.body || '{}') });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    // Simulate user tapping "Approve" button in Telegram
    const webhookRes = await worker.fetch(new Request(B + '/api/telegram/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        callback_query: {
          id: 'cq_123',
          data: 'app:work:tg_test_item',
          message: {
            message_id: 42,
            chat: { id: 987654321 },
            text: '⚡ AGENTVERSE Approval Request\nYouTube Community Post',
          },
        },
      }),
    }), e);

    assert.equal(webhookRes.status, 200);
    const whJson = await webhookRes.json();
    assert.equal(whJson.handled, true);
    assert.equal(whJson.action, 'approve');

    // Verify item is now approved in KV
    const workState = await (await worker.fetch(new Request(B + '/api/work'), e)).json();
    const item = workState.items.find((x) => x.id === 'tg_test_item');
    assert.equal(item.status, 'ready');

    // Verify Telegram callback query answered and message updated
    assert.ok(tgCalls.some((c) => c.url.includes('answerCallbackQuery')));
    assert.ok(tgCalls.some((c) => c.url.includes('editMessageText')));
  } finally {
    globalThis.fetch = real;
  }
});

test('Telegram bot: /start message returns chat id', async () => {
  const e = { ...env(), TELEGRAM_BOT_TOKEN: '123456:bot-token' };
  const real = globalThis.fetch;
  const sentMessages = [];
  globalThis.fetch = async (url, init) => {
    sentMessages.push({ url: String(url), body: JSON.parse(init.body || '{}') });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  try {
    const res = await worker.fetch(new Request(B + '/api/telegram/webhook', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        message: {
          message_id: 1,
          chat: { id: 777888999 },
          from: { first_name: 'Pranav' },
          text: '/start',
        },
      }),
    }), e);

    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.handled, true);
    assert.equal(json.chatId, 777888999);
    assert.ok(sentMessages.some((m) => m.body.chat_id === 777888999 && m.body.text.includes('777888999')));
  } finally {
    globalThis.fetch = real;
  }
});

test('signal write routes are never anonymous', async () => {
  const e = env();
  const post = (path, auth) => worker.fetch(new Request(B + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: '{}' }), e);
  for (const path of ['/api/signal/run', '/api/signal/decide', '/api/signal/reset', '/api/signal/auth/token']) {
    assert.equal((await post(path, null)).status, 401, `${path} without a token`);
    assert.equal((await post(path, 'Bearer wrong')).status, 401, `${path} with a wrong token`);
  }
  assert.notEqual((await post('/api/signal/auth/token', 'Bearer tok')).status, 401, 'owner token is accepted');
});

test('Worker cron heartbeat runs by itself and reports honestly', async () => {
  const e = env();
  let job; await worker.scheduled({ scheduledTime: Date.parse('2026-11-28T04:03:00Z'), cron: '*/10 * * * *' }, e, { waitUntil: (p) => { job = p; } });
  await job;
  assert.equal((await e.MEDIA.get('system/heartbeat', 'json')).signal, undefined, 'Saturday is not a LinkedIn day: no draft');
  await worker.scheduled({ scheduledTime: Date.parse('2026-12-02T04:03:00Z'), cron: '*/10 * * * *' }, e, { waitUntil: (p) => { job = p; } });
  await job;
  const hb = await e.MEDIA.get('system/heartbeat', 'json');
  assert.ok(hb && hb.at === '2026-12-02T04:03:00.000Z', 'heartbeat stored');
  assert.equal(hb.songsWaiting, 0);
  assert.equal(hb.dispatched, undefined, 'no GitHub dispatch without GH_DISPATCH_TOKEN');
  assert.ok(hb.signal || hb.signalError, 'daily LinkedIn draft attempted at 04:xx UTC, result recorded');
  const h = await (await worker.fetch(new Request(B + '/health'), e)).json();
  assert.equal(h.heartbeat.at, hb.at);
});

test('signal: stale unpublished drafts are dropped, next case after the 4 published is #5', async () => {
  const e = env();
  await e.MEDIA.put('signal/state', JSON.stringify({
    latestRunId: 'run_old', runs: { run_old: { run_id: 'run_old', post_id: 'post_2026-11-27', case_number: 99, created_at: 'x' } },
    drafts: { 'post_2026-11-27': { id: 'post_2026-11-27', status: 'waiting_approval', hook: 'Founders struggle to turn strategy into daily execution' } },
    usedCaseNumbers: [],
  }));
  const sig = await import('../src/signal.mjs');
  const s = await sig.load(e.MEDIA);
  assert.deepEqual(Object.keys(s.drafts), [], 'old draft removed');
  assert.equal(s.latestRunId, null);
  assert.equal(sig.pickCase(s).caseData.caseNumber, 5);
});

test('signal: a case selected but never published is not skipped (27 Nov #5 → 2 Dec #6 bug)', async () => {
  const e = env();
  await e.MEDIA.put('signal/state', JSON.stringify({
    schemaVersion: 5, usedCaseNumbers: [1, 2, 3, 4, 5, 6], runs: {}, latestRunId: null,
    drafts: { 'post_2026-12-02': { id: 'post_2026-12-02', status: 'waiting_approval', case_number: 6, company: 'Target Canada' } },
  }));
  const sig = await import('../src/signal.mjs');
  const s = await sig.load(e.MEDIA);
  assert.deepEqual(s.publishedCaseNumbers, [1, 2, 3, 4], 'only live posts count');
  assert.equal(sig.pickCase(s).caseData.caseNumber, 5, 'Yahoo comes next, not Target Canada');
  // once #5 goes live (manual mode here), the next automatic pick is #6
  await sig.save(e.MEDIA, s);
  const s2 = await sig.load(e.MEDIA);
  s2.drafts.p5 = { id: 'p5', status: 'approved', case_number: 5, body: 'x' };
  await sig.save(e.MEDIA, s2);
  await sig.publishLinkedInPost(e.MEDIA, {}, 'p5', { mode: 'manual' });
  const s3 = await sig.load(e.MEDIA);
  assert.ok(s3.publishedCaseNumbers.includes(5));
  assert.equal(s3.history[0].case_number, 5);
  assert.equal(sig.pickCase(s3).caseData.caseNumber, 6);
});

test('signal: redoing today with another case drops the old case picture', async () => {
  const sig = await import('../src/signal.mjs');
  const kvs = memKV();
  const today = sig.todayDate();
  await kvs.put('signal/state', JSON.stringify({ schemaVersion: 6, publishedCaseNumbers: [1, 2, 3, 4], usedCaseNumbers: [1, 2, 3, 4, 6], runs: {},
    drafts: { [`post_${today}`]: { id: `post_${today}`, status: 'waiting_approval', case_number: 6, company: 'Target Canada' } } }));
  await kvs.put(`signal/hero/post_${today}`, new Uint8Array([1, 2, 3]));
  const r = await sig.runLinkedinPostGenerator(kvs, {}, { topic_id: '5', skipEngagement: true }, async () => new Response('{}', { status: 500 }));
  assert.equal(r.case_number, 5);
  assert.equal(await kvs.get(`signal/hero/post_${today}`, 'arrayBuffer'), null, 'Target Canada picture removed');
});

test('signal: a stored picture without a hero record for this case is redrawn', async () => {
  const sig = await import('../src/signal.mjs');
  const kvs = memKV();
  await kvs.put('signal/state', JSON.stringify({ schemaVersion: 6, publishedCaseNumbers: [1, 2, 3, 4], runs: {},
    drafts: { p: { id: 'p', status: 'waiting_approval', case_number: 5, hook: 'h', body: 'b', visual: { svg: '<svg/>', hero: { url: '/api/signal/hero.jpg?post_id=p', prompt: '' } } } } }));
  await kvs.put('signal/hero/p', new Uint8Array([9, 9, 9])); // left over from another case
  let calls = 0;
  const env0 = { AI: { run: async () => { calls++; return { image: btoa('NEWPIC') }; } } };
  const r = await sig.ensureHeroImage(kvs, env0, 'p');
  assert.equal(r.status, 'CREATED'); assert.equal(calls, 1);
  assert.equal((await sig.load(kvs)).drafts.p.visual.hero.case_number, 5);
  assert.equal((await sig.ensureHeroImage(kvs, env0, 'p')).status, 'EXISTS', 'kept once recorded for this case');
  assert.equal(calls, 1);
});

test('engagement checker: reads comments before a new post, replies once, never names employers, reports blocked reads', async () => {
  const eng = await import('../src/engagement.mjs');
  const kvs = memKV();
  const state = { drafts: { d: { id: 'd', status: 'published', case_number: 4, company: 'BlackBerry', publishedUrl: 'https://www.linkedin.com/posts/x_bs-share-7532068409707053056--w5k/', publishedAt: '2026-11-27' } } };
  const env0 = { LINKEDIN_ACCESS_TOKEN: 't', LINKEDIN_PERSON_URN: 'urn:li:person:me' };
  const posted = [];
  const li = (status) => async (u, init) => {
    if (init?.method === 'POST') { posted.push(JSON.parse(init.body)); return new Response('{}', { status: 201 }); }
    if (status !== 200) return new Response('no', { status });
    return new Response(JSON.stringify({ elements: [{ '$URN': 'urn:li:comment:(a,1)', actor: 'urn:li:person:razn', message: { text: 'How did magicpin decide the stop/go gate?' } }, { '$URN': 'urn:li:comment:(a,2)', actor: 'urn:li:person:me', message: { text: 'mine' } }] }));
  };
  const ai = async () => '{"kind":"question","reply":"At magicpin we used margin dilution as the gate. Retention decides the rest."}';
  const r1 = await eng.checkEngagement(kvs, env0, state, { ai, fetchImpl: li(200) });
  assert.equal(r1.status, 'CHECKED'); assert.equal(r1.post.urn, 'urn:li:share:7532068409707053056');
  assert.equal(r1.comments_seen, 1, 'own comment ignored'); assert.equal(posted.length, 1);
  assert.ok(!/magicpin/i.test(posted[0].message.text), 'employer name removed');
  const r2 = await eng.checkEngagement(kvs, env0, state, { ai, fetchImpl: li(200) });
  assert.equal(posted.length, 1, 'same comment is never answered twice');
  const r3 = await eng.checkEngagement(memKV(), env0, state, { ai, fetchImpl: li(403) });
  assert.equal(r3.status, 'READ_NOT_ALLOWED');
  const r4 = await eng.checkEngagement(memKV(), {}, state, { ai, fetchImpl: li(200) });
  assert.equal(r4.status, 'LINKEDIN_NOT_CONNECTED');
});

test('expired YouTube login: posting pauses instead of looping; a past date can be moved; owner retry resumes', async () => {
  const e = env();
  e.GH_DISPATCH_TOKEN = undefined;
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const f = (path, method = 'GET', body) => worker.fetch(new Request(B + path, { method, headers: R, body: body === undefined ? undefined : JSON.stringify(body) }), e);
  const past = new Date(Date.now() - 5 * 86400e3).toISOString();
  const id = (await (await f('/api/songvideo', 'POST', { title: 'Song Z', publish_at: past })).json()).job.job_id;
  await worker.fetch(new Request(B + `/api/songvideo/${id}/audio`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-type': 'audio/mpeg', 'content-length': '10' }, body: new Uint8Array(10) }), e);
  await f('/api/songvideo/runner/claim', 'POST', {});
  await f(`/api/songvideo/runner/${id}/analysis`, 'PUT', { durationS: 20, scenes: [{ start: 0, end: 20, image_prompt: 'x' }], youtube: { title: 'Song Z | Sunverse' } });
  await f('/api/songvideo/runner/pending');
  await f('/api/songvideo/runner/claim', 'POST', {});
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/video?part=1&parts=1`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-length': '2' }, body: new Uint8Array([1, 2]) }), e);
  await f('/api/songvideo/runner/pending'); // date has passed -> publish requested
  assert.equal((await (await f('/api/songvideo/runner/claim', 'POST', {})).json()).stage, 'publish');
  await f(`/api/songvideo/runner/${id}/fail`, 'POST', { error: 'HTTP 400 POST https://oauth2.googleapis.com/token: { "error": "invalid_grant" }', stage: 'publish' });
  let j = (await (await f(`/api/songvideo/${id}`)).json()).job;
  assert.equal(j.publish.state, 'blocked');
  assert.equal((await (await f('/api/songvideo/runner/pending')).json()).pending, 0, 'no endless retry loop while the login is expired');
  assert.equal((await (await f(`/api/songvideo/${id}`)).json()).job.publish.state, 'blocked', 'autopilot does not re-request');
  // the old date can be replaced
  const next = new Date(Date.now() + 86400e3).toISOString();
  j = (await (await f(`/api/songvideo/${id}/schedule`, 'POST', { publish_at: next })).json()).job;
  assert.equal(j.schedule.publish_at.slice(0, 16), next.slice(0, 16));
  assert.equal(j.publish, null);
  // owner moves it to now and taps start: the block is lifted and the post is tried again
  await f(`/api/songvideo/${id}/schedule`, 'POST', { publish_at: new Date(Date.now() - 1000).toISOString() });
  await f('/api/songvideo/start', 'POST', {});
  assert.equal((await (await f('/api/songvideo/runner/pending')).json()).pending, 1);
});

test('posting calendar is served for the dashboard', async () => {
  const e = env();
  const d = await (await worker.fetch(new Request(B + '/api/schedule'), e)).json();
  assert.equal(d.timezone, 'Asia/Kolkata');
  const li = d.platforms.find((p) => p.id === 'linkedin');
  assert.deepEqual(li.slots, ['Wed 16:00', 'Fri 15:30']);
  assert.equal(d.platforms.length, 6);
  assert.equal(d.platforms.find((p) => p.id === 'x').automated, false);
});

test('Code Doctor: owner-only health, runner-only report upload, safe repairs with re-check and history', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  assert.equal((await worker.fetch(new Request(B + '/api/doctor'), e)).status, 401, 'security findings are not public');
  let d = await (await worker.fetch(new Request(B + '/api/doctor', { headers: R }), e)).json();
  assert.ok(Array.isArray(d.checks) && d.checks.length >= 8);
  assert.ok(d.checks.find((c) => c.id === 'cron' && c.status === 'fail'), 'no heartbeat yet is reported as a failure, not hidden');
  assert.ok(d.checks.find((c) => c.id === 'scan' && c.status === 'warn'));
  // report upload needs the runner token; content is sanitised
  assert.equal((await worker.fetch(new Request(B + '/api/doctor/report', { method: 'PUT', body: '{}' }), e)).status, 401);
  const rep = { commit: 'abc1234', tests: { pass: 3, fail: 0, total: 3 }, checks: [{ id: 'tests', area: 'Tests', title: '3/3 pass', status: 'pass' }, { id: 'x', title: 'weird', status: 'bogus' }] };
  const up = await (await worker.fetch(new Request(B + '/api/doctor/report', { method: 'PUT', headers: R, body: JSON.stringify(rep) }), e)).json();
  assert.deepEqual(up.summary, { pass: 1, warn: 0, fail: 0 });
  d = await (await worker.fetch(new Request(B + '/api/doctor', { headers: R }), e)).json();
  assert.equal(d.last_scan.commit, 'abc1234');
  assert.ok(d.checks.some((c) => c.source === 'code scan' && c.status === 'info' && c.title === 'weird'));
  assert.equal(d.history[0].action, 'scan');
  // unknown repairs are refused; safe ones run, re-check and log
  assert.equal((await worker.fetch(new Request(B + '/api/doctor/repair', { method: 'POST', headers: R, body: JSON.stringify({ action: 'rm -rf' }) }), e)).status, 400);
  const fix = await (await worker.fetch(new Request(B + '/api/doctor/repair', { method: 'POST', headers: R, body: JSON.stringify({ action: 'publish_overdue_linkedin' }) }), e)).json();
  assert.equal(fix.result, 'nothing was due');
  d = await (await worker.fetch(new Request(B + '/api/doctor', { headers: R }), e)).json();
  assert.equal(d.history[0].action, 'publish_overdue_linkedin');
});

test('Automation Control Center: states come from real records, not from the component existing', async () => {
  const e = env();
  const doctor = await import('../src/doctor.mjs');
  const gh = { ok: true, at: new Date().toISOString(), latest: {
    'growth.yml': { status: 'completed', conclusion: 'success', at: '2026-11-28T08:27:00Z' },
    'leadgen.yml': { status: 'completed', conclusion: 'failure', at: '2026-11-28T08:07:00Z', failuresInRow: 4 },
    'songvideo.yml': { status: 'in_progress', conclusion: null, at: '2026-11-28T08:33:00Z' } } };
  const a = await doctor.automations(e, e.MEDIA, { gh });
  const by = Object.fromEntries(a.automations.map((x) => [x.id, x]));
  assert.equal(by.growth.state, 'completed');
  assert.equal(by.leadgen.state, 'needs_attention');
  assert.equal(by.song_render.state, 'running');
  assert.equal(by.agents.state, 'idle', 'never ran = idle, not RUNNING');
  assert.equal(by.reddit_leads.state, 'paused');
  assert.equal(by.heartbeat.state, 'needs_attention');
  assert.match(by.song_render.error, /GH_DISPATCH_TOKEN/);
});

test('Keys & secrets: owner-only, presence only (never a value), GitHub status from the doctor scan', async () => {
  const e = { ...env(), GROQ_API_KEY: 'gsk_live_secret_value_123' };
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  assert.equal((await worker.fetch(new Request(B + '/api/doctor/secrets'), e)).status, 401);
  let res = await worker.fetch(new Request(B + '/api/doctor/secrets', { headers: R }), e);
  const raw = await res.text();
  assert.ok(!raw.includes('gsk_live_secret_value_123') && !raw.includes('"tok"'), 'no secret value is ever returned');
  let d = JSON.parse(raw);
  assert.equal(d.worker.find((x) => x.name === 'GROQ_API_KEY').set, true);
  assert.equal(d.worker.find((x) => x.name === 'TELEGRAM_BOT_TOKEN').set, false);
  assert.ok(d.github.every((x) => x.set === null), 'GitHub status is unknown until a scan reports it');
  await worker.fetch(new Request(B + '/api/doctor/report', { method: 'PUT', headers: R, body: JSON.stringify({ checks: [], github_secrets: { YT_REFRESH_TOKEN: true, GROQ_API_KEY: false, 'bad name': true } }) }), e);
  d = await (await worker.fetch(new Request(B + '/api/doctor/secrets', { headers: R }), e)).json();
  assert.equal(d.github.find((x) => x.name === 'YT_REFRESH_TOKEN').set, true);
  assert.equal(d.github.find((x) => x.name === 'GROQ_API_KEY').set, false);
  assert.ok(d.github_checked_at);
});

test('song schedule: a back-dated time is refused, now and future are accepted', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const f = (path, method = 'GET', body) => worker.fetch(new Request(B + path, { method, headers: R, body: body === undefined ? undefined : JSON.stringify(body) }), e);
  const id = (await (await f('/api/songvideo', 'POST', { title: 'Song Past' })).json()).job.job_id;
  const old = await f(`/api/songvideo/${id}/schedule`, 'POST', { publish_at: new Date(Date.now() - 3600e3).toISOString() });
  assert.equal(old.status, 400);
  assert.match((await old.json()).error, /already passed/);
  assert.equal((await f(`/api/songvideo/${id}/schedule`, 'POST', { publish_at: new Date().toISOString() })).status, 200, 'Post now');
  assert.equal((await f(`/api/songvideo/${id}/schedule`, 'POST', { publish_at: new Date(Date.now() + 86400e3).toISOString() })).status, 200);
});

test('YouTube login renewed: a successful growth run lifts the block and the paused scheduled post goes out', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const f = (path, method = 'GET', body) => worker.fetch(new Request(B + path, { method, headers: R, body: body === undefined ? undefined : JSON.stringify(body) }), e);
  const past = new Date(Date.now() - 5 * 86400e3).toISOString();
  const id = (await (await f('/api/songvideo', 'POST', { title: 'Song R', publish_at: past })).json()).job.job_id;
  await worker.fetch(new Request(B + `/api/songvideo/${id}/audio`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-type': 'audio/mpeg', 'content-length': '10' }, body: new Uint8Array(10) }), e);
  await f('/api/songvideo/runner/claim', 'POST', {});
  await f(`/api/songvideo/runner/${id}/analysis`, 'PUT', { durationS: 20, scenes: [{ start: 0, end: 20, image_prompt: 'x' }], youtube: { title: 'Song R | Sunverse' } });
  await f('/api/songvideo/runner/pending');
  await f('/api/songvideo/runner/claim', 'POST', {});
  await worker.fetch(new Request(B + `/api/songvideo/runner/${id}/video?part=1&parts=1`, { method: 'PUT', headers: { authorization: 'Bearer tok', 'content-length': '2' }, body: new Uint8Array([1, 2]) }), e);
  await f('/api/songvideo/runner/pending');
  await f('/api/songvideo/runner/claim', 'POST', {});
  await f(`/api/songvideo/runner/${id}/fail`, 'POST', { error: 'invalid_grant', stage: 'publish' });
  assert.equal((await (await f(`/api/songvideo/${id}`)).json()).job.publish.state, 'blocked');
  // a growth run that fails to log in changes nothing
  await f('/api/growth/runner/report', 'POST', { error: 'invalid_grant' });
  assert.equal((await (await f(`/api/songvideo/${id}`)).json()).job.publish.state, 'blocked');
  // a growth run that read the channel proves the new token works
  await f('/api/growth/runner/report', 'POST', { channel: { id: 'UC1', title: 'Sunverse', subs: 15, views: 2264, videos: 4 }, drafts: [], posted: [], failed: [], seen: [], new_subs: [] });
  assert.equal((await (await f(`/api/songvideo/${id}`)).json()).job.publish, null, 're-armed on its schedule');
  assert.equal((await (await f('/api/songvideo/runner/pending')).json()).pending, 1, 'the overdue scheduled post is requested again');
});

test('Connect YouTube in the dashboard: client saved server-side, Google sign-in, token never leaves the server except to runners', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const f = (path, method = 'GET', body) => worker.fetch(new Request(B + path, { method, headers: R, body: body === undefined ? undefined : JSON.stringify(body) }), e);
  assert.equal((await worker.fetch(new Request(B + '/api/youtube/status'), e)).status, 401);
  let st = await (await f('/api/youtube/status')).json();
  assert.equal(st.redirect_uri, B + '/api/youtube/callback');
  assert.equal(st.connected, false);
  assert.equal((await f('/api/youtube/connect', 'POST', {})).status, 409, 'needs the client first');
  assert.equal((await f('/api/youtube/app', 'POST', { client_id: 'nope', client_secret: 'x' })).status, 400);
  assert.equal((await f('/api/youtube/app', 'POST', { client_id: '123-abc.apps.googleusercontent.com', client_secret: 'GOCSPX-secret-value' })).status, 200);
  const { url } = await (await f('/api/youtube/connect', 'POST', {})).json();
  const u = new URL(url);
  assert.equal(u.hostname, 'accounts.google.com');
  assert.equal(u.searchParams.get('redirect_uri'), B + '/api/youtube/callback');
  assert.match(u.searchParams.get('scope'), /youtube\.upload/);
  // a forged state is refused
  let cb = await worker.fetch(new Request(B + '/api/youtube/callback?state=' + 'a'.repeat(48) + '&code=x', { redirect: 'manual' }), e);
  assert.equal(cb.status, 302);
  assert.match(cb.headers.get('location'), /yt_error=/);
  // the real callback exchanges the code and checks the channel
  const real = globalThis.fetch;
  globalThis.fetch = async (u2, init) => {
    const s = String(u2);
    if (s.startsWith('https://oauth2.googleapis.com/token')) { assert.match(String(init.body), /GOCSPX-secret-value/); return new Response(JSON.stringify({ access_token: 'at', refresh_token: 'rt-123', scope: 'x' })); }
    if (s.includes('/youtube/v3/channels')) return new Response(JSON.stringify({ items: [{ id: 'UCsun', snippet: { title: 'Sunverse' } }] }));
    return new Response('{}', { status: 404 });
  };
  try {
    cb = await worker.fetch(new Request(B + '/api/youtube/callback?state=' + u.searchParams.get('state') + '&code=c0de', { redirect: 'manual' }), e);
  } finally { globalThis.fetch = real; }
  assert.equal(cb.status, 302);
  assert.equal(cb.headers.get('location'), '/?yt=connected#keys');
  const raw = await (await f('/api/youtube/status')).text();
  assert.ok(!raw.includes('rt-123') && !raw.includes('GOCSPX-secret-value'), 'status never shows the token or secret');
  st = JSON.parse(raw);
  assert.equal(st.connected, true);
  assert.equal(st.channel.title, 'Sunverse');
  // runners (OIDC / runner token) get what they need to post
  const c = await (await f('/api/youtube/runner/credentials')).json();
  assert.deepEqual([c.connected, c.refresh_token, c.client_secret], [true, 'rt-123', 'GOCSPX-secret-value']);
  assert.equal((await worker.fetch(new Request(B + '/api/youtube/runner/credentials'), e)).status, 401);
  // the state can't be replayed
  cb = await worker.fetch(new Request(B + '/api/youtube/callback?state=' + u.searchParams.get('state') + '&code=c0de', { redirect: 'manual' }), e);
  assert.match(cb.headers.get('location'), /yt_error=/);
  await f('/api/youtube/disconnect', 'POST', {});
  assert.equal((await (await f('/api/youtube/runner/credentials')).json()).connected, false);
  // remove the client entirely, then a different one can be added
  await f('/api/youtube/app/remove', 'POST', {});
  st = await (await f('/api/youtube/status')).json();
  assert.deepEqual([st.app_set, st.client_id, st.connected], [false, null, false]);
  assert.equal((await f('/api/youtube/app', 'POST', { client_id: '999-new.apps.googleusercontent.com', client_secret: 'GOCSPX-another-one' })).status, 200);
  assert.equal((await (await f('/api/youtube/status')).json()).client_id, '999-new.apps.googleusercontent.com');
});

test('LinkedIn approved through VANI / Work board reaches the scheduler; a missed slot posts at once', async () => {
  const e = env();
  const R = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const signal = await import('../src/signal.mjs');
  const work = await import('../src/work.mjs');
  const k = e.MEDIA;
  const s = await signal.load(k);
  s.drafts.post_x = { id: 'post_x', status: 'waiting_approval', hook: 'h', body: 'b' };
  await signal.save(k, s);
  const w = await work.load(k);
  w.items = [{ id: 'sig_post_x', status: 'pending', title: 'LinkedIn' }];
  await k.put('work/data', JSON.stringify(w));
  // approving on the Work board (what VANI does) now schedules the post
  const r = await (await worker.fetch(new Request(B + '/api/work/decide', { method: 'POST', headers: R, body: JSON.stringify({ id: 'sig_post_x', action: 'approve' }) }), e)).json();
  assert.equal(r.linkedin.status, 'scheduled');
  assert.equal((await signal.load(k)).drafts.post_x.status, 'scheduled');
  // an older approval that never reached the scheduler (the bug) is repaired by the sync; its slot passed, so now
  const s2 = await signal.load(k);
  s2.drafts.post_x.status = 'waiting_approval'; delete s2.drafts.post_x.scheduledFor;
  await signal.save(k, s2);
  const w2 = await work.load(k);
  w2.items[0].status = 'ready'; w2.items[0].decidedAt = '2026-12-02T03:30:00Z'; // 09:00 IST Wed, slot 16:00 IST
  await k.put('work/data', JSON.stringify(w2));
  assert.equal((await signal.unscheduledApprovals(k)).length, 1, 'Code Doctor sees the gap');
  const now = Date.parse('2026-12-02T13:40:00Z'); // 19:10 IST: slot missed
  const fixed = await signal.syncWorkApprovals(k, e, now);
  assert.deepEqual(fixed.map((x) => [x.id, x.missed]), [['post_x', true]]);
  assert.equal(Date.parse((await signal.load(k)).drafts.post_x.scheduledFor), now, 'goes out on this tick');
  assert.equal((await signal.unscheduledApprovals(k)).length, 0);
  // approved before the slot and the slot is still ahead: it keeps that slot
  const s3 = await signal.load(k); s3.drafts.post_x.status = 'waiting_approval'; await signal.save(k, s3);
  const f2 = await signal.syncWorkApprovals(k, e, Date.parse('2026-12-02T05:00:00Z'));
  assert.equal(f2[0].scheduled_for, '2026-12-02T10:30:00.000Z');
});

test('LinkedIn publish: escaped commentary with hook and tags; API failure retried and visible, never silently "ready to copy"', async () => {
  const e = { ...env(), LINKEDIN_ACCESS_TOKEN: 'li', LINKEDIN_PERSON_URN: 'urn:li:person:1' };
  const signal = await import('../src/signal.mjs');
  const k = e.MEDIA;
  const s = await signal.load(k);
  s.drafts.post_y = { id: 'post_y', status: 'ready_for_manual_publish', scheduledFor: new Date(Date.now() - 3 * 3600e3).toISOString(), hook: 'Yahoo (2013) hit a wall.', body: 'Body [x]', tags: ['#RevOps'] };
  // hook already at the top of the body is not repeated; body hashtags stay clickable and are not added twice
  assert.equal(signal.linkedInCommentary({ hook: 'Hook here.', body: 'Hook here.\n\nText #GTM', tags: ['#GTM', '#AI'] }), 'Hook here.\n\nText {hashtag|\\#|GTM}\n\n{hashtag|\\#|AI}');
  await signal.save(k, s);
  // the old silent downgrade gets one real try
  const synced = await signal.syncWorkApprovals(k, e);
  assert.deepEqual(synced.map((x) => x.id), ['post_y']);
  await k.put('signal/gif/post_y', new Uint8Array([71, 73, 70]).buffer);
  let sent = null;
  const fail = async (u, init) => {
    if (String(u).includes('action=initializeUpload')) return new Response(JSON.stringify({ value: { uploadUrl: 'https://upload.example/x', image: 'urn:li:image:1' } }));
    if (String(u).startsWith('https://upload.example')) return new Response('', { status: 201 });
    sent = JSON.parse(init.body); return new Response('{"message":"bad"}', { status: 422 });
  };
  let out = await signal.publishDueLinkedIn(k, e, Date.now(), fail);
  assert.equal(out[0].ok, false);
  assert.match(sent.commentary, /^Yahoo \\\(2013\\\) hit a wall\.\n\nBody \\\[x\\\]\n\n\{hashtag\|\\#\|RevOps\}$/);
  let d = (await signal.load(k)).drafts.post_y;
  assert.equal(d.status, 'scheduled', 'retried later, not marked ready to copy');
  assert.match(d.publishError, /422/);
  // after 3 failures it is publish_failed (Code Doctor fails on that)
  for (let i = 0; i < 2; i++) { const s2 = await signal.load(k); s2.drafts.post_y.scheduledFor = new Date(Date.now() - 1000).toISOString(); await signal.save(k, s2); await signal.publishDueLinkedIn(k, e, Date.now(), fail); }
  d = (await signal.load(k)).drafts.post_y;
  assert.equal(d.status, 'publish_failed');
  // success path
  const s3 = await signal.load(k); Object.assign(s3.drafts.post_y, { status: 'scheduled', scheduledFor: new Date(Date.now() - 1000).toISOString() }); await signal.save(k, s3);
  // no visual yet: nothing goes out text-only
  await k.delete('signal/gif/post_y');
  const s3b = await signal.load(k); Object.assign(s3b.drafts.post_y, { status: 'scheduled', scheduledFor: new Date(Date.now() - 1000).toISOString(), publishAttempts: 0 }); await signal.save(k, s3b);
  out = await signal.publishDueLinkedIn(k, e, Date.now(), async () => new Response('{}', { status: 201 }));
  assert.match(out[0].error, /visual .* not ready/);
  await k.put('signal/gif/post_y', new Uint8Array([71, 73, 70]).buffer);
  const calls = [];
  const ok = async (u, init) => {
    calls.push([String(u), init?.method]);
    if (String(u).includes('action=initializeUpload')) return new Response(JSON.stringify({ value: { uploadUrl: 'https://upload.example/x', image: 'urn:li:image:1' } }));
    if (String(u).startsWith('https://upload.example')) { assert.equal(init.headers['Content-Type'], 'image/gif'); return new Response('', { status: 201 }); }
    if (String(u).endsWith('/rest/posts') && init.method === 'POST') { const b = JSON.parse(init.body); assert.equal(b.content.media.id, 'urn:li:image:1'); return new Response('{}', { status: 201, headers: { 'x-restli-id': 'urn:li:share:9' } }); }
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    return new Response('{}', { status: 404 });
  };
  const s4 = await signal.load(k); Object.assign(s4.drafts.post_y, { status: 'scheduled', scheduledFor: new Date(Date.now() - 1000).toISOString(), publishAttempts: 0 }); await signal.save(k, s4);
  out = await signal.publishDueLinkedIn(k, e, Date.now(), ok);
  d = (await signal.load(k)).drafts.post_y;
  assert.deepEqual([d.status, d.publishedImage], ['published', 'urn:li:image:1']);
  // repost: deletes the old post, publishes again with the image
  calls.length = 0;
  const rp = await signal.repostLinkedIn(k, e, 'post_y', ok);
  assert.equal(rp.deleted, 'urn:li:share:9');
  assert.ok(calls.some(([u, m]) => m === 'DELETE' && u.includes(encodeURIComponent('urn:li:share:9'))));
  assert.equal((await signal.load(k)).drafts.post_y.status, 'published');
});

test('LinkedIn gaps: no visual waits (no text-only post), expired login waits for reconnect, comments checked every 3 h', async () => {
  const e = { ...env(), LINKEDIN_ACCESS_TOKEN: 'li', LINKEDIN_PERSON_URN: 'urn:li:person:1' };
  const signal = await import('../src/signal.mjs');
  const engagement = await import('../src/engagement.mjs');
  const k = e.MEDIA;
  const s = await signal.load(k);
  s.drafts.post_z = { id: 'post_z', status: 'scheduled', scheduledFor: new Date(Date.now() - 1000).toISOString(), hook: 'h', body: 'b' };
  await signal.save(k, s);
  let posted = 0;
  const li = async (u, init) => { if (String(u).endsWith('/rest/posts')) posted++; return new Response('{}', { status: 201 }); };
  let out = await signal.publishDueLinkedIn(k, e, Date.now(), li);
  let d = (await signal.load(k)).drafts.post_z;
  assert.equal(posted, 0, 'never text-only');
  assert.equal(d.status, 'scheduled');
  assert.equal(d.publishAttempts, undefined, 'waiting for the visual does not burn retries');
  // visual arrives, but the LinkedIn login has expired -> waits for reconnect, then goes out after it
  await k.put('signal/gif/post_z', new Uint8Array([71]).buffer);
  const s2 = await signal.load(k); s2.drafts.post_z.scheduledFor = new Date(Date.now() - 1000).toISOString(); await signal.save(k, s2);
  const expired = async (u) => String(u).includes('initializeUpload') ? new Response(JSON.stringify({ value: { uploadUrl: 'https://upload.example/x', image: 'urn:li:image:1' } })) : String(u).startsWith('https://upload.example') ? new Response('', { status: 201 }) : new Response('{"message":"expired"}', { status: 401 });
  await signal.publishDueLinkedIn(k, e, Date.now(), expired);
  assert.equal((await signal.load(k)).drafts.post_z.status, 'needs_reconnect');
  assert.deepEqual(await signal.resumeAfterReconnect(k), ['post_z']);
  // comment checking: due when a post went live in the last 7 days and the last check is older than 3 h
  const s3 = await signal.load(k); s3.drafts.post_z.status = 'published'; s3.drafts.post_z.publishedAt = new Date().toISOString(); await signal.save(k, s3);
  assert.equal(await engagement.engagementDue(k, await signal.load(k)), true);
  await k.put('signal/engagement', JSON.stringify({ checked_at: new Date().toISOString() }));
  assert.equal(await engagement.engagementDue(k, await signal.load(k)), false);
});

test('late approval: a draft approved after its own slot goes out now (or 9 AM IST at night), not five days later', async () => {
  const signal = await import('../src/signal.mjs');
  const iso = (d) => d.toISOString();
  // Friday 4 Dec draft, slot Fri 15:30 IST (10:00Z)
  assert.equal(iso(signal.approvalTime('post_2026-12-04', Date.parse('2026-12-04T05:00:00Z'))), '2026-12-04T10:00:00.000Z', 'before the slot: waits for it');
  assert.equal(iso(signal.approvalTime('post_2026-12-04', Date.parse('2026-12-05T14:00:00Z'))), '2026-12-05T14:00:00.000Z', 'Sat 7:30 PM IST: now');
  assert.equal(iso(signal.approvalTime('post_2026-12-04', Date.parse('2026-12-04T17:00:00Z'))), '2026-12-05T03:30:00.000Z', 'Fri 10:30 PM IST: next 9 AM IST');
  assert.equal(iso(signal.approvalTime('post_2026-12-04', Date.parse('2026-12-04T20:00:00Z'))), '2026-12-05T03:30:00.000Z', 'Sat 1:30 AM IST: 9 AM same day');
});

test('a late approval already parked for the next slot is brought forward by the cron sync', async () => {
  const e = env();
  const signal = await import('../src/signal.mjs');
  const k = e.MEDIA;
  const s = await signal.load(k);
  s.drafts['post_2026-12-04'] = { id: 'post_2026-12-04', status: 'scheduled', approvedAt: '2026-12-04T13:51:37Z', scheduledFor: '2026-12-09T10:30:00.000Z', hook: 'h', body: 'b' };
  await signal.save(k, s);
  const now = Date.parse('2026-12-05T14:20:00Z'); // Sat 7:50 PM IST
  const r = await signal.syncWorkApprovals(k, e, now);
  assert.equal(r[0].id, 'post_2026-12-04');
  assert.equal((await signal.load(k)).drafts['post_2026-12-04'].scheduledFor, new Date(now).toISOString());
});
