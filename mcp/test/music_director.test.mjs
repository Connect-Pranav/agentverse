import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker, { parseMusicDirector, MUSIC_DIRECTOR_PATH } from '../src/index.mjs';

const MD = readFileSync(new URL('../../music/MUSIC_DIRECTOR.md', import.meta.url), 'utf8');
const memKV = () => { const m = new Map(); return { async get(k, t) { const v = m.get(k); return v == null ? null : t === 'json' ? JSON.parse(v) : v; }, async put(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); } }; };
const assets = (served) => ({ async fetch(req) { const p = new URL(req.url).pathname; return served[p] != null ? new Response(served[p]) : new Response('nf', { status: 404 }); } });
const call = async (env, args) => {
  const r = await worker.fetch(new Request('https://sv.test/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_music_director', arguments: args } }) }), env);
  return (await r.json()).result;
};

test('Music Director document has every required part of the musical DNA', () => {
  const d = parseMusicDirector(MD);
  assert.equal(d.version, '1.0');
  assert.match(d.updated, /^\d{4}-\d{2}-\d{2}$/);
  for (const need of ['genre', 'BPM', 'keys', 'instruments', 'textures', 'Vocal characteristics', 'Vocal production', 'Lyric', 'structure', 'Mixing and mastering', 'recognisably SURVERSE', 'avoid', 'Change control']) {
    assert.ok(d.sections.some((s) => s.toLowerCase().includes(need.toLowerCase())), `missing section: ${need}`);
  }
});

test('section filter returns only matching sections and rejects unknown ones', () => {
  const d = parseMusicDirector(MD, 'shorts');
  assert.match(d.markdown, /^## 14\. YouTube Shorts/);
  assert.doesNotMatch(d.markdown, /## 4\. Preferred BPM/);
  assert.throws(() => parseMusicDirector(MD, 'no-such-heading'), /No Music Director section/);
});

test('MCP get_music_director reads the served document; a missing asset is a visible error, not an empty success', async () => {
  const env = { MEDIA: memKV(), MCP_TOKEN: 'tok', ASSETS: assets({ [MUSIC_DIRECTOR_PATH]: MD }) };
  const list = await (await worker.fetch(new Request('https://sv.test/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }), env)).json();
  assert.ok(list.result.tools.some((t) => t.name === 'get_music_director'));
  const ok = await call(env, { section: 'BPM' });
  assert.equal(ok.isError, false);
  assert.equal(ok.structuredContent.version, '1.0');
  assert.match(ok.structuredContent.markdown, /Preferred BPM ranges/);
  const bad = await call({ ...env, ASSETS: assets({}) }, {});
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /HTTP 404/);
});
