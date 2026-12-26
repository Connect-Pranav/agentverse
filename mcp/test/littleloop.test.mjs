import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as ll from '../src/littleloop.mjs';
import worker from '../src/index.mjs';

function memKV() {
  const m = new Map();
  const get = async (k, t) => { const e = m.get(k); if (e === undefined) return null; if (t === 'json') return JSON.parse(e); if (t === 'arrayBuffer') return e instanceof ArrayBuffer ? e : e.buffer; return e; };
  return { m, async put(k, v) { m.set(k, v); }, get, async getWithMetadata(k, t) { return { value: await get(k, t), metadata: null }; }, async delete(k) { m.delete(k); } };
}
function box(type, ...parts) { const len = 8 + parts.reduce((a, p) => a + p.length, 0); const b = Buffer.alloc(8); b.writeUInt32BE(len); b.write(type, 4); return Buffer.concat([b, ...parts]); }
function mp4(sec = 10, w = 720, h = 1280) {
  const mvhd = Buffer.alloc(100); mvhd.writeUInt32BE(1000, 12); mvhd.writeUInt32BE(sec * 1000, 16);
  const tkhd = Buffer.alloc(84); tkhd.writeUInt32BE(w * 65536, 76); tkhd.writeUInt32BE(h * 65536, 80);
  const b = Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('moov', box('mvhd', mvhd), box('trak', box('tkhd', tkhd))), box('mdat', Buffer.alloc(64))]);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}
const SLOT = Date.parse('2026-12-28T20:30:00+05:30');
const pkg = (o = {}) => ({ id: 'LL_20261228_RobotIntern', title: 'Robot <Intern>', category: 'Office', publish_at: '2026-12-28T20:30:00+05:30', caption: 'Hello #a #b', ...o });
const TOKEN = 'IGtoken'.padEnd(80, 'x');
function insta(o = {}) {
  const s = { posts: [], containers: 0, status: 'FINISHED', calls: [], ...o };
  s.fetch = async (u, init = {}) => {
    u = new URL(u); const p = u.pathname.replace('/v24.0/', ''); s.calls.push(`${init.method || 'GET'} ${p}`);
    const J = (b, st = 200) => new Response(JSON.stringify(b), { status: st });
    if (s.expired) return J({ error: { message: 'Session has expired', code: 190 } }, 400);
    if (p === 'me') return J({ user_id: '1', username: s.username || 'little_loop09' });
    if (p === '1/media' && init.method === 'POST') { s.containers++; s.video = u.searchParams.get('video_url'); return J({ id: 'c' + s.containers }); }
    if (/^c\d/.test(p)) return J({ status_code: s.status });
    if (p === '1/media_publish') {
      s.posts.unshift({ id: 'm' + (s.posts.length + 1), permalink: 'https://www.instagram.com/reel/X/', timestamp: new Date(SLOT + 60e3).toISOString(), caption: 'Hello #a #b' });
      if (s.loseAnswer) { s.loseAnswer = false; s.status = 'PUBLISHED'; throw new Error('network lost'); }
      return J({ id: s.posts[0].id });
    }
    if (p === '1/media') return J({ data: s.posts });
    return J({ data: [{ name: 'views', values: [{ value: 100 }] }, { name: 'reach', values: [{ value: 50 }] }, { name: 'shares', values: [{ value: 5 }] }] });
  };
  return s;
}
async function ready(kv, o) { const s = { items: {}, alerts: {} }; ll.mergeQueue(s, [pkg(o)]); await ll.save(kv, s); const it = Object.values(s.items)[0]; await ll.upload(kv, it.ticket, mp4(), 'video/mp4'); }
const run = (kv, now, i, said, extra) => ll.tick({}, kv, { now, base: 'https://x', f: i.fetch, tg: async (t) => { if (!/reel baaki/.test(t) || extra?.stock) said.push(t); return true; }, sleep: async () => {}, ...extra });

test('queue file in the repo is valid, one new story per slot', () => {
  const { reels } = JSON.parse(readFileSync(new URL('../../data/littleloop/queue.json', import.meta.url)));
  const s = { items: {} };
  assert.deepEqual(ll.mergeQueue(s, reels).errors, []);
  assert.equal(Object.keys(s.items).length, reels.length);
  assert.equal(new Set(reels.map((r) => r.day)).size, reels.length, 'one reel per day');
});
test('upload checks length, shape, ticket, and never overwrites a final video', async () => {
  const kv = memKV(), s = { items: {} };
  ll.mergeQueue(s, [pkg()]); await ll.save(kv, s);
  const t = Object.values(s.items)[0].ticket;
  await assert.rejects(ll.upload(kv, 'f'.repeat(32), mp4(), 'video/mp4'), /Unknown/);
  await assert.rejects(ll.upload(kv, t, mp4(6), 'video/mp4'), /must be 10 s/);
  await assert.rejects(ll.upload(kv, t, mp4(10, 1280, 720), 'video/mp4'), /9:16/);
  await assert.rejects(ll.upload(kv, t, new ArrayBuffer(50), 'video/mp4'), /readable/);
  const r = await ll.upload(kv, t, mp4(), 'video/mp4');
  assert.equal((await ll.video(kv, r.video.key + '.mp4')).status, 200);
  await assert.rejects(ll.upload(kv, t, mp4(), 'video/mp4'), /never overwritten/);
});
test('prepares early, posts at the slot, verifies, reports once, never twice', async () => {
  const kv = memKV(), i = insta(), said = [];
  await ll.connect(kv, TOKEN, i.fetch); await ready(kv);
  await run(kv, SLOT - 3600e3, i, said); assert.equal(i.containers, 0);
  await run(kv, SLOT - 600e3, i, said); assert.equal(i.containers, 1); assert.equal(i.posts.length, 0);
  await run(kv, SLOT + 60e3, i, said); assert.equal(i.posts.length, 1);
  const it = Object.values((await ll.load(kv)).items)[0];
  assert.equal(it.status, 'REPORTED'); assert.ok(it.permalink);
  assert.equal(said.length, 1); assert.match(said[0], /Robot &lt;Intern&gt;/);
  await run(kv, SLOT + 700e3, i, said); assert.equal(i.posts.length, 1); assert.equal(said.length, 1);
});
test('a lost publish answer is recovered without a duplicate', async () => {
  const kv = memKV(), i = insta({ loseAnswer: true }), said = [];
  await ll.connect(kv, TOKEN, i.fetch); await ready(kv);
  await run(kv, SLOT + 60e3, i, said); assert.equal(i.posts.length, 1);
  await run(kv, SLOT + 700e3, i, said);
  assert.equal(i.posts.length, 1); assert.equal(Object.values((await ll.load(kv)).items)[0].status, 'REPORTED');
});
test('expired login: alert once, nothing posted, posts after reconnecting', async () => {
  const kv = memKV(), i = insta(), said = [];
  await ll.connect(kv, TOKEN, i.fetch); await ready(kv); i.expired = true;
  await run(kv, SLOT + 60e3, i, said); await run(kv, SLOT + 700e3, i, said); await run(kv, SLOT + 1300e3, i, said);
  assert.equal(said.filter((x) => /juda nahi/.test(x)).length, 1); assert.equal(i.posts.length, 0);
  i.expired = false; await ll.connect(kv, TOKEN, i.fetch); await run(kv, SLOT + 1900e3, i, said);
  assert.equal(i.posts.length, 1);
});
test('video Instagram rejects fails visibly after three tries; a very late slot is not posted', async () => {
  const kv = memKV(), i = insta({ status: 'ERROR' }), said = [];
  await ll.connect(kv, TOKEN, i.fetch); await ready(kv);
  for (let n = 1; n < 5; n++) await run(kv, SLOT + n * 600e3, i, said);
  assert.equal(Object.values((await ll.load(kv)).items)[0].status, 'FAILED'); assert.equal(said.length, 1);
  const kv2 = memKV(), j = insta(), said2 = [];
  await ll.connect(kv2, TOKEN, j.fetch); await ready(kv2); await run(kv2, SLOT + 13 * 3600e3, j, said2);
  assert.equal(j.posts.length, 0); assert.match(said2[0], /post nahi hui/);
});
test('wrong account and short tokens are refused', async () => {
  await assert.rejects(ll.connect(memKV(), 'short'), /full Instagram token/);
  await assert.rejects(ll.connect(memKV(), TOKEN, insta({ username: 'someone' }).fetch), /not @little_loop09/);
});
test('routes: owner only, token never returned, tickets only to the owner', async () => {
  const kv = memKV(), e = { MEDIA: kv, MCP_TOKEN: 'tok' };
  await ready(kv); await kv.put('ll/ig', JSON.stringify({ token: 'SECRET', username: 'little_loop09' }));
  const g = (p, h = {}) => worker.fetch(new Request('https://sv.test' + p, { headers: h }), e);
  assert.equal((await g('/api/ll')).status, 401); assert.equal((await g('/api/ll/shots')).status, 401);
  const t = await (await g('/api/ll', { authorization: 'Bearer tok' })).text();
  assert.doesNotMatch(t, /SECRET/); assert.match(t, /RobotIntern/);
});

test('Vani commands: list, time, skip, pause and resume; the queue file does not undo a new time', async () => {
  const kv = memKV(), now = SLOT - 86400e3, i = insta(), said = [];
  await ll.connect(kv, TOKEN, i.fetch); await ready(kv);
  assert.match(await ll.command(kv, '/reels', now), /1\. .*Robot &lt;Intern&gt;/);
  assert.match(await ll.command(kv, '/time 1 9pm', now), /Aise likhein/);
  assert.match(await ll.command(kv, '/time 1 21:15', now), /ab .* par post hogi/);
  const s = await ll.load(kv); ll.mergeQueue(s, [pkg()]);
  assert.equal(s.items[pkg().id].publish_at, new Date(SLOT + 45 * 60e3).toISOString());
  await ll.command(kv, '/skip 1', now); await run(kv, SLOT + 3600e3, i, said); assert.equal(i.posts.length, 0);
  await ll.command(kv, '/skip 1 no', now); await ll.command(kv, '/roko', now);
  await run(kv, SLOT + 3600e3, i, said); assert.equal(i.posts.length, 0);
  await ll.command(kv, '/chalu', SLOT + 3600e3); await run(kv, SLOT + 3600e3, i, said); assert.equal(i.posts.length, 1);
  assert.match(await ll.command(kv, '/skip 7', now), /number galat/);
  assert.equal(ll.isCommand('/start'), false); assert.equal(ll.isCommand('/reels'), true);
});
test('low stock is announced once a day', async () => {
  const kv = memKV(), i = insta(), said = [];
  await ll.connect(kv, TOKEN, i.fetch); await ready(kv);
  await run(kv, SLOT - 6 * 86400e3, i, said, { stock: true }); assert.equal(said.length, 0);
  await run(kv, SLOT - 2 * 86400e3, i, said, { stock: true }); await run(kv, SLOT - 2 * 86400e3 + 600e3, i, said, { stock: true });
  assert.equal(said.filter((x) => /reel baaki/.test(x)).length, 1);
});
test('schedule commands need the owner chat and the Telegram secret', async () => {
  const kv = memKV(), sent = [], real = globalThis.fetch; await ready(kv);
  const e = { MEDIA: kv, MCP_TOKEN: 'tok', TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHAT_ID: '42' };
  globalThis.fetch = async (u, o) => { sent.push([String(u), o?.body]); return new Response(JSON.stringify({ ok: true, result: { url: '' } })); };
  try {
    const { createHash } = await import('node:crypto');
    const secret = createHash('sha256').update('agentverse-webhook:T').digest('hex');
    const hit = (chat, sec) => worker.fetch(new Request('https://sv.test/api/telegram/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': sec }, body: JSON.stringify({ message: { chat: { id: chat }, text: '/roko' } }) }), e);
    await hit(42, 'bad'); await hit(7, secret); assert.equal(sent.length, 0); assert.ok(!(await ll.load(kv)).paused);
    await hit(42, secret); assert.equal(sent.length, 1); assert.ok((await ll.load(kv)).paused);
  } finally { globalThis.fetch = real; }
});
