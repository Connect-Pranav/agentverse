import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.mjs';
import * as signal from '../src/signal.mjs';

function memKv() {
  const map = new Map();
  const meta = new Map();
  return {
    async get(k, type) {
      const v = map.get(k);
      if (!v) return null;
      if (type === 'json') return JSON.parse(v);
      return v;
    },
    async put(k, v, opts) {
      map.set(k, v instanceof ArrayBuffer ? v : (typeof v === 'string' ? v : JSON.stringify(v)));
      if (opts?.metadata) meta.set(k, opts.metadata);
    },
    async getWithMetadata(k) {
      return { value: map.get(k) ?? null, metadata: meta.get(k) ?? null };
    },
    async delete(k) {
      map.delete(k);
    },
  };
}

function mockEnv() {
  const kv = memKv();
  return {
    MEDIA: kv,
    MCP_TOKEN: 'test_mcp_token_secret',
    TELEGRAM_BOT_TOKEN: '123456:bot-token',
    TELEGRAM_CHAT_ID: '987654321',
  };
}

const BASE = 'https://agentverse.test';
const H_AUTH = {
  authorization: 'Bearer test_mcp_token_secret',
  'content-type': 'application/json',
};

test('PRANAV SIGNAL: MCP tools list includes all 13 Signal tools', async () => {
  const env = mockEnv();
  const res = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  }), env);

  assert.equal(res.status, 200);
  const data = await res.json();
  const toolNames = data.result.tools.map((t) => t.name);

  const expectedTools = [
    'linkedin_profile_audit',
    'benchmark_profiles_refresh',
    'benchmark_patterns_analyse',
    'global_ai_market_scan',
    'daily_signal_rank',
    'pranav_pov_generate',
    'linkedin_post_draft',
    'linkedin_visual_create',
    'linkedin_post_quality_check',
    'linkedin_post_submit_approval',
    'linkedin_post_publish',
    'linkedin_post_performance',
    'linkedin_content_memory_update',
  ];

  for (const name of expectedTools) {
    assert.ok(toolNames.includes(name), `Missing tool: ${name}`);
  }
});

test('PRANAV SIGNAL: MCP resources/list and resources/read', async () => {
  const env = mockEnv();
  // List resources
  const listRes = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'resources/list' }),
  }), env);

  assert.equal(listRes.status, 200);
  const listData = await listRes.json();
  assert.ok(listData.result.resources.length >= 7);
  assert.ok(listData.result.resources.some((r) => r.uri === 'pranav://voice-card'));
  assert.ok(listData.result.resources.some((r) => r.uri === 'pranav://positioning'));

  // Read resource
  const readRes = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: 'pranav://positioning' } }),
  }), env);

  assert.equal(readRes.status, 200);
  const readData = await readRes.json();
  assert.ok(readData.result.contents[0].text.includes('Pranav Kumar'));
  assert.ok(readData.result.contents[0].text.includes('B2B Marketplaces'));
});

test('PRANAV SIGNAL: Full autonomous flow via MCP tools and idempotency', async () => {
  const env = mockEnv();

  // 1. Audit profile
  const auditRes = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'linkedin_profile_audit' } }),
  }), env);
  assert.equal(auditRes.status, 200);

  // 2. Scan market
  const scanRes = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'global_ai_market_scan' } }),
  }), env);
  assert.equal(scanRes.status, 200);

  // 3. Rank daily signal
  const rankRes = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'daily_signal_rank' } }),
  }), env);
  assert.equal(rankRes.status, 200);

  // 4. Draft LinkedIn post
  const draftRes = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'linkedin_post_draft' } }),
  }), env);
  assert.equal(draftRes.status, 200);
  const draftData = (await draftRes.json()).result.structuredContent;
  assert.ok(draftData.id.startsWith('post_'));
  assert.ok(draftData.body.includes('Management Lesson'));

  // 5. Generate 1200x627 visual
  const visRes = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'linkedin_visual_create', arguments: { draft_id: draftData.id } } }),
  }), env);
  assert.equal(visRes.status, 200);
  const visData = (await visRes.json()).result.structuredContent;
  assert.equal(visData.width, 1200);
  assert.equal(visData.height, 1500);
  assert.equal(visData.aspectRatio, '4:5');
  assert.ok(visData.svg.includes('data-design="bi-editorial-'));
  assert.ok(visData.svg.includes('/*@signal-fonts*/'), 'fonts are injected at serve time, not stored');

  // 6. Quality check
  const checkRes = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'linkedin_post_quality_check', arguments: { draft_id: draftData.id } } }),
  }), env);
  assert.equal(checkRes.status, 200);
  const checkData = (await checkRes.json()).result.structuredContent;
  assert.equal(checkData.passed, true);
  assert.ok(checkData.overallScore >= 90);

  // 7. Submit to approval queue
  const subRes = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'linkedin_post_submit_approval', arguments: { draft_id: draftData.id } } }),
  }), env);
  assert.equal(subRes.status, 200);

  // Verify item is present in Work KV store (/api/work)
  const workRes = await worker.fetch(new Request(BASE + '/api/work', { method: 'GET' }), env);
  assert.equal(workRes.status, 200);
  const workState = await workRes.json();
  const workItem = workState.items.find((x) => x.id === `sig_${draftData.id}`);
  assert.ok(workItem, 'Work item should be queued in AgentVerse');
  assert.equal(workItem.brand, 'Pranav Signal');
  assert.equal(workItem.status, 'waiting');

  // 8. Publish via draft-only / manual mode
  const pubRes = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'linkedin_post_publish', arguments: { draft_id: draftData.id, mode: 'manual' } } }),
  }), env);
  assert.equal(pubRes.status, 200);
  const pubData = (await pubRes.json()).result.structuredContent;
  assert.equal(pubData.success, true);
  assert.equal(pubData.mode, 'manual');
  assert.ok(pubData.shareUrl.includes('linkedin.com'));

  // 9. Idempotency test: drafting again today returns the same draft
  const secondDraftRes = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'linkedin_post_draft' } }),
  }), env);
  const secondDraft = (await secondDraftRes.json()).result.structuredContent;
  assert.equal(secondDraft.id, draftData.id);
});

test('PRANAV SIGNAL: REST endpoints /api/signal and decision flow', async () => {
  const env = mockEnv();

  // GET /api/signal owner view
  const viewRes = await worker.fetch(new Request(BASE + '/api/signal', {
    method: 'GET',
    headers: H_AUTH,
  }), env);
  assert.equal(viewRes.status, 200);
  const viewData = await viewRes.json();
  assert.equal(viewData.module, 'PRANAV SIGNAL — LinkedIn Growth Studio');
  assert.ok(viewData.positioning.headline.includes('Revenue Operations'));

  // POST /api/signal/run (runner execution)
  const runRes = await worker.fetch(new Request(BASE + '/api/signal/run', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ trigger: 'test' }),
  }), env);
  assert.equal(runRes.status, 200);
  const runData = await runRes.json();
  assert.equal(runData.ok, true);
  // Adobe Express is not configured in this Worker, so the honest status is PARTIAL (never SUCCESS).
  assert.equal(runData.status, 'PARTIAL');
  assert.equal(runData.run.case_number, 5);
  assert.equal(runData.run.image_generation_status, 'WORKER_RENDERED');

  // POST /api/signal/decide approve
  const decRes = await worker.fetch(new Request(BASE + '/api/signal/decide', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ draft_id: runData.draftId, action: 'approve' }),
  }), env);
  assert.equal(decRes.status, 200);
  const decData = await decRes.json();
  assert.equal(decData.ok, true);
  assert.equal(decData.status, 'scheduled', 'approval waits for the next LinkedIn slot');
  assert.match(decData.scheduled_label, /(Wed|Fri) .*(4:00 PM|3:30 PM) IST/);
});

test('PRANAV SIGNAL: Public endpoints for UI visual, draft state, and OAuth callback', async () => {
  const env = mockEnv();

  // Public GET /api/signal/draft without auth headers (for browser UI)
  const draftRes = await worker.fetch(new Request(BASE + '/api/signal/draft', { method: 'GET' }), env);
  assert.equal(draftRes.status, 200);
  const draftJson = await draftRes.json();
  assert.equal(draftJson.ok, true);
  assert.ok(draftJson.state);
  assert.equal(draftJson.state.status, 'NO_POST_GENERATED_YET');
  assert.equal(draftJson.state.draft.body, '');

  // With no run there is no visual: no generic mock image is served
  const visRes = await worker.fetch(new Request(BASE + '/api/signal/visual', { method: 'GET' }), env);
  assert.equal(visRes.status, 404);

  // Public GET /api/signal/visual.jpg returns binary JPEG
  const jpgRes = await worker.fetch(new Request(BASE + '/api/signal/visual.jpg', { method: 'GET' }), env);
  assert.equal(jpgRes.status, 200);
  assert.match(jpgRes.headers.get('content-type'), /image\/jpeg/);
  const jpgBytes = new Uint8Array(await jpgRes.arrayBuffer());
  assert.ok(jpgBytes.length > 50000);
  // JPEG magic bytes: FF D8 FF
  assert.equal(jpgBytes[0], 0xFF);
  assert.equal(jpgBytes[1], 0xD8);
  assert.equal(jpgBytes[2], 0xFF);

  // MCP resource: pranav://100-business-problems
  const r100Res = await worker.fetch(new Request(BASE + '/mcp', {
    method: 'POST',
    headers: H_AUTH,
    body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'resources/read', params: { uri: 'pranav://100-business-problems' } }),
  }), env);
  assert.equal(r100Res.status, 200);
  const r100Data = JSON.parse((await r100Res.json()).result.contents[0].text);
  assert.equal(r100Data.length, 100);

  // Public GET /api/signal/auth/callback returns instructional page
  const cbRes = await worker.fetch(new Request(BASE + '/api/signal/auth/callback?code=mock_code_123', { method: 'GET' }), env);
  assert.equal(cbRes.status, 200);
  const cbHtml = await cbRes.text();
  assert.ok(cbHtml.includes('LinkedIn Authorization Code Received'));
});


// ---- Linkedin_Post_Generator: case-bank engine, persistence, Telegram, Adobe Express (mocked fetch) ----
function tgStub() {
  const sent = [];
  const f = async (url, init) => {
    if (String(url).includes('api.telegram.org')) {
      if (String(url).includes('sendDocument')) { sent.docs = (sent.docs || 0) + 1; return { ok: true, json: async () => ({ ok: true }) }; }
      sent.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ ok: true }) };
    }
    return { ok: false, text: async () => 'unexpected network call', json: async () => ({}) };
  };
  return { sent, f };
}
const envFor = () => ({ TELEGRAM_BOT_TOKEN: '1:x', TELEGRAM_CHAT_ID: '42', MCP_TOKEN: 't' });

test('case selection follows what went LIVE: re-runs keep the next unpublished case; publishing moves on', async () => {
  // (since 2 Dec: a selection that never went live must not use up a case)
  const kv = memKv();
  const { f } = tgStub();
  const got = [];
  for (let i = 0; i < 3; i++) got.push((await signal.runLinkedinPostGenerator(kv, envFor(), { new_case: true }, f)).case_number);
  assert.deepEqual(got, [5, 5, 5], 'nothing was published, so #5 is still next');
  const s = await signal.load(kv);
  const d = Object.values(s.drafts).find((x) => Number(x.caseNumber || x.case_number) === 5);
  d.status = 'scheduled'; d.scheduledFor = new Date(Date.now() - 1000).toISOString(); await signal.save(kv, s);
  await kv.put(`signal/gif/${d.id}`, new Uint8Array([71]).buffer);
  const li = async (u) => ({ ok: true, status: 201, headers: { get: () => 'urn:li:share:5' }, json: async () => ({ value: { uploadUrl: 'https://upload.example/x', image: 'urn:li:image:5' } }), text: async () => '{}' });
  await signal.publishDueLinkedIn(kv, { ...envFor(), LINKEDIN_ACCESS_TOKEN: 'x', LINKEDIN_PERSON_URN: 'urn:li:person:1' }, Date.now(), li);
  assert.ok((await signal.load(kv)).publishedCaseNumbers.includes(5));
  assert.equal((await signal.runLinkedinPostGenerator(kv, envFor(), { new_case: true }, f)).case_number, 6, 'after #5 went live, #6 is next');
});

test('retry on the same day resumes the SAME run/case and does not re-send Telegram', async () => {
  const kv = memKv();
  const { sent, f } = tgStub();
  const a = await signal.runLinkedinPostGenerator(kv, envFor(), {}, f);
  const afterFirst = sent.length;
  const b = await signal.runLinkedinPostGenerator(kv, envFor(), {}, f);
  assert.equal(b.run_id, a.run_id);
  assert.equal(b.post_id, a.post_id);
  assert.equal(b.case_number, a.case_number);
  assert.equal(sent.length, afterFirst, 'a resumed run must not send Telegram again');
  assert.equal(sent.filter((m) => m.reply_markup).length, 1, 'exactly one approval message (with buttons) per run');
  assert.equal((await signal.load(kv)).usedCaseNumbers.length, 5);
});

test('Telegram receives the exact persisted post; templates and Canva supported', async () => {
  const kv = memKv();
  const { sent, f } = tgStub();
  const r = await signal.runLinkedinPostGenerator(kv, envFor(), {}, f);
  const s = await signal.load(kv);
  const d = s.drafts[r.post_id];

  assert.equal(r.persistence_status, 'PERSISTED_IN_KV');
  assert.equal(r.telegram_status, 'SENT');
  assert.equal(r.case_number, d.case_number);
  assert.equal(r.company, 'Yahoo');
  assert.ok(d.body.includes('Yahoo'));

  const decode = (h) => h.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const tg = decode(sent.map((m) => m.text).join('\n'));
  assert.ok(tg.includes(d.body), 'Telegram text must contain the exact saved draft body');
  assert.ok(tg.includes(r.post_id) && tg.includes(r.run_id) && tg.includes(r.source_url));
  assert.ok(sent[sent.length - 1].reply_markup.inline_keyboard[0][0].callback_data.startsWith('app:work:sig_'));

  assert.equal(r.generation_status, 'SUCCESS');
  assert.equal(sent.docs, 1, 'case SVG is delivered to Telegram once');
  assert.ok(d.visual.svg.startsWith('<svg'));
});

test('Telegram failure keeps the saved post and is reported; retry sends only the Telegram stage', async () => {
  const kv = memKv();
  const bad = async () => ({ ok: false, json: async () => ({}), text: async () => 'down' });
  const r1 = await signal.runLinkedinPostGenerator(kv, envFor(), {}, bad);
  assert.equal(r1.telegram_status, 'FAILED');
  assert.equal(r1.persistence_status, 'PERSISTED_IN_KV');
  assert.ok((await signal.load(kv)).drafts[r1.post_id].body.length > 100);

  const { sent, f } = tgStub();
  const r2 = await signal.runLinkedinPostGenerator(kv, envFor(), {}, f);
  assert.equal(r2.run_id, r1.run_id);
  assert.equal(r2.telegram_status, 'SENT');
  assert.ok(sent.length >= 1);
});

test('dashboard endpoint serves the exact persisted record (and the case visual, not a generic one)', async () => {
  const env = mockEnv();
  const realFetch = globalThis.fetch;
  const { f } = tgStub();
  globalThis.fetch = f;
  try {
    const run = await worker.fetch(new Request(BASE + '/api/signal/run', { method: 'POST', headers: H_AUTH, body: '{}' }), env);
    const runJson = await run.json();
    const dash = await (await worker.fetch(new Request(BASE + '/api/signal/draft'), env)).json();
    const s = await signal.load(env.MEDIA);
    const saved = s.drafts[runJson.run.post_id];
    assert.equal(dash.state.draft.body, saved.body);
    assert.equal(dash.state.case_number, 5);
    assert.equal(dash.state.run.run_id, runJson.run.run_id);
    assert.equal(dash.state.visual.adobe_express_url, null);
    assert.ok(/yahoo/i.test(dash.state.visual.svg));
    // load() must not overwrite the case visual with the generic matrix on later reads
    const again = await signal.load(env.MEDIA);
    assert.equal(again.drafts[runJson.run.post_id].visual.svg, saved.visual.svg);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('clean reset backs up state, clears used cases and shows NO_POST_GENERATED_YET', async () => {
  const kv = memKv();
  const { f } = tgStub();
  await signal.runLinkedinPostGenerator(kv, envFor(), {}, f);
  const clean = await signal.resetSignalState(kv);
  assert.equal(clean.status, 'NO_POST_GENERATED_YET');
  assert.deepEqual(clean.usedCaseNumbers, []);
  assert.deepEqual(clean.drafts, {});
  assert.equal(clean.latestRunId, null);
  assert.equal(clean.settings.publishMode, 'draft_only');
});

test('case bank: 100 cases, numbered 1..100, each with a source URL', async () => {
  const { CASE_BANK } = await import('../src/case_bank.mjs');
  assert.equal(CASE_BANK.length, 100);
  assert.deepEqual(CASE_BANK.map((c) => c.caseNumber), Array.from({ length: 100 }, (_, i) => i + 1));
  assert.ok(CASE_BANK.every((c) => /^https?:\/\//.test(c.sourceUrl) && c.company && c.documentedProblem));
});

test('Adobe Express: configured run creates a real variation via the API (stubbed) and stores URN + URL', async () => {
  const kv = memKv();
  const calls = [];
  const f = async (url, init = {}) => {
    const u = String(url); calls.push(u);
    const ok = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) });
    if (u.includes('api.telegram.org')) return ok({ ok: true });
    if (u.includes('adobelogin.com')) return ok({ access_token: 'tok', expires_in: 3600 });
    if (u.includes('/beta/tagged-documents/')) return ok({ id: 'T', documentPages: [{ taggedElements: [{ name: 'company', type: 'text' }, { name: 'problem', type: 'text' }, { name: 'photo', type: 'image' }] }] });
    if (u.endsWith('/beta/generate-variation')) {
      const b = JSON.parse(init.body);
      assert.deepEqual(Object.keys(b.variationDetails.tagMappings).sort(), ['company', 'problem']);
      assert.equal(b.variationDetails.tagMappings.company, 'Yahoo');
      return ok({ jobId: 'J1', statusUrl: 'https://express-api.adobe.io/status/J1' });
    }
    if (u.includes('/status/J1')) return ok({ jobId: 'J1', status: 'succeeded', document: { id: 'urn:aaid:sc:EU:abc', name: 'x', thumbnailUrl: 'https://t/x.png' } });
    return { ok: false, status: 500, text: async () => 'unexpected', json: async () => ({}) };
  };
  const env = { ...envFor(), ADOBE_CLIENT_ID: 'id', ADOBE_CLIENT_SECRET: 's', ADOBE_EXPRESS_TEMPLATE_ID: 'urn:aaid:sc:EU:tmpl' };
  const r = await signal.runLinkedinPostGenerator(kv, env, {}, f);
  assert.equal(r.image_generation_status, 'ADOBE_EXPRESS_CREATED');
  assert.equal(r.adobe_express_project_id, 'urn:aaid:sc:EU:abc');
  assert.equal(r.adobe_express_url, 'https://express.adobe.com/id/urn:aaid:sc:EU:abc');
  assert.equal(r.generation_status, 'SUCCESS');
  assert.ok(calls.every((c) => !/canva/i.test(c)));
});

test('Adobe Express: API error is recorded, post kept, run is not SUCCESS', async () => {
  const kv = memKv();
  const f = async (url) => {
    const u = String(url);
    if (u.includes('api.telegram.org')) return { ok: true, json: async () => ({}) };
    return { ok: false, status: 401, text: async () => 'unauthorized', json: async () => ({}) };
  };
  const env = { ...envFor(), ADOBE_CLIENT_ID: 'id', ADOBE_CLIENT_SECRET: 's', ADOBE_EXPRESS_TEMPLATE_ID: 'T' };
  const r = await signal.runLinkedinPostGenerator(kv, env, {}, f);
  assert.equal(r.image_generation_status, 'ADOBE_EXPRESS_FAILED');
  assert.equal(r.adobe_express_url, null);
  assert.notEqual(r.generation_status, 'SUCCESS');
  assert.ok(r.error_details.includes('401'));
  assert.equal(r.persistence_status, 'PERSISTED_IN_KV');
});

test('case visual never shows another company\'s facts (old Kodak bullets are repaired on load)', async () => {
  const { generateCompanyCaseMatrix } = await import('../src/templates.mjs');
  const { CASE_BANK } = await import('../src/case_bank.mjs');
  for (const c of CASE_BANK.filter((x) => x.caseNumber !== 1)) {
    const svg = generateCompanyCaseMatrix({ caseData: c });
    assert.ok(!/film gross margins|1,100 patents|Chapter 11 bankruptcy in Jan 2012/.test(svg), `case ${c.caseNumber} leaks Kodak facts`);
  }
  const kv = memKv();
  await kv.put('signal/state', JSON.stringify({ schemaVersion: 3, drafts: { p: { id: 'p', case_number: 5, status: 'pending', visual: { archetype: 'company_case_matrix', svg: '<svg>Protected 70% film gross margins</svg>' } } }, runs: {}, usedCaseNumbers: [1, 2, 3, 4, 5] }));
  const s = await signal.load(kv);
  assert.ok(/Yahoo/i.test(s.drafts.p.visual.svg) && !/film gross/.test(s.drafts.p.visual.svg));
});

test('editorial visuals: every case renders in every template without cutting sourced text, unpublished drafts migrate', async () => {
  const E = await import('../src/editorial_templates.mjs');
  const { CASE_BANK } = await import('../src/case_bank.mjs');
  for (const c of CASE_BANK) for (const [k, fn] of Object.entries(E.EDITORIAL_TEMPLATES)) {
    const svg = fn({ caseData: c });
    assert.ok(svg.startsWith('<svg') && svg.includes('viewBox="0 0 1200 1500"'), `${k} case ${c.caseNumber}`);
    assert.ok(!svg.includes('…'), `${k} case ${c.caseNumber} had to shorten sourced text`);
    assert.ok(svg.includes(E.sourceLabel(c).split(' · ').pop().slice(0, 12)) || /Source:|>SOURCE</.test(svg), 'source footer present');
    assert.ok(!/NaN|undefined/.test(svg), `${k} case ${c.caseNumber} has NaN/undefined`);
  }
  assert.ok(E.withFonts('<style>/*@signal-fonts*/</style>', '@font-face{}').includes('@font-face{}'));
  // One best template per case: sourced numbers get a chart, and charts only ever show sourced numbers.
  const yahoo = CASE_BANK.find((c) => c.caseNumber === 5);
  assert.equal(E.pickEditorialTemplate(yahoo), 'bi_newspaper');
  assert.equal(E.figureNote(E.chartData(yahoo)), '-$350m gone', 'handwritten arithmetic: 4.48bn - 4.83bn');
  assert.ok(E.headlineFor(yahoo).startsWith('Yahoo: '));
  assert.deepEqual(E.chartData(yahoo).figs.map((f) => f.raw), ['$4.83bn', '$4.48bn']);
  for (const c of CASE_BANK) {
    const svg = E.EDITORIAL_TEMPLATES[E.pickEditorialTemplate(c)]({ caseData: c });
    const text = [c.businessImpact, c.documentedResponse, c.documentedProblem].join(' ').replace(/\s+/g, '');
    for (const m of svg.matchAll(/font-family="'IBM Plex Mono'[^"]*" font-weight="700" font-size="(\d+)"[^>]*>(?:<animate[^>]*\/>)?([^<]+)</g)) {
      if (+m[1] >= 20 && /[$£€₹%]/.test(m[2]) && /\d/.test(m[2])) assert.ok(text.includes(m[2].replace(/&amp;/g, '&')), `case ${c.caseNumber} shows ${m[2]} which is not in its sources`);
    }
  }
  assert.ok(!E.stripAnimations('<rect><animate attributeName="width"/></rect>').includes('animate'));
  const kv = memKv();
  await kv.put('signal/state', JSON.stringify({ schemaVersion: 4, usedCaseNumbers: [1, 2, 3, 4, 5], runs: {}, drafts: {
    a: { id: 'a', case_number: 5, status: 'pending', visual: { archetype: 'company_case_matrix', svg: '<svg>old</svg>' } },
    b: { id: 'b', case_number: 4, status: 'published', visual: { archetype: 'company_case_matrix', svg: '<svg>kept</svg>' } } } }));
  const s = await signal.load(kv);
  assert.equal(s.drafts.a.visual.height, 1500);
  assert.equal(s.drafts.a.visual.archetype, 'bi_newspaper');
  assert.ok(s.drafts.a.visual.svg.includes('bi-editorial-') && /Yahoo/i.test(s.drafts.a.visual.svg));
  assert.equal(s.drafts.b.visual.svg, '<svg>kept</svg>');
});

test('animation: frames sample SMIL correctly; finished frame equals the static design; GIF route stores + serves', async () => {
  const E = await import('../src/editorial_templates.mjs');
  const { CASE_BANK } = await import('../src/case_bank.mjs');
  const yahoo = CASE_BANK.find((c) => c.caseNumber === 5);
  const svg = E.EDITORIAL_TEMPLATES[E.pickEditorialTemplate(yahoo)]({ caseData: yahoo });
  const len = E.animationLength(svg);
  assert.ok(len > 1 && len < 8, `animation length ${len}`);
  const start = E.sampleSvgAt(svg, 0), end = E.sampleSvgAt(svg, Infinity);
  assert.ok(!/<animate/.test(start) && !/<animate/.test(end));
  assert.match(start, /width="0" height="30" fill="#(?:1B2433|8C8679)"/, 'bars start empty');
  // finished frame keeps every bar at its full width (base values are the final state)
  const bars = [...svg.matchAll(/<rect x="[\d.]+" y="[\d.]+" width="([\d.]+)" height="30" fill="#(?:1B2433|8C8679)">/g)];
  assert.equal(bars.length, 2);
  for (const m of bars) assert.ok(end.includes(`width="${m[1]}"`));
  // pen strokes start undrawn and end fully drawn
  assert.match(start, /stroke-dasharray="(\d+)" stroke-dashoffset="\1"/);
  assert.equal(E.stripAnimations(svg), end);

  const kv = memKv();
  const sent = [];
  const f = async (url, init) => { sent.push(String(url)); return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '{}' }; };
  await signal.runLinkedinPostGenerator(kv, envFor(), { skipEngagement: true }, f);
  const st = await signal.load(kv);
  const gif = new TextEncoder().encode('GIF89a-test').buffer;
  const r1 = await signal.attachVisualGif(kv, envFor(), st.latestDraftId, gif, f, 'bi-editorial-v2');
  const afterFirst = sent.length;
  const r2 = await signal.attachVisualGif(kv, envFor(), st.latestDraftId, gif, f);
  assert.equal(r1.bytes, gif.byteLength);
  assert.equal(r1.telegram_sent, true);
  assert.ok(sent.slice(0, afterFirst).some((u) => u.includes('sendDocument')));
  assert.equal(r2.telegram_sent, true);
  assert.equal(sent.length, afterFirst, 'GIF is sent to Telegram only once per post');

  // Worker routes: no GIF yet -> 404; upload needs runner auth
  const env = mockEnv();
  const head = await worker.fetch(new Request(BASE + '/api/signal/visual.gif?post_id=post_none', { method: 'HEAD' }), env);
  assert.equal(head.status, 404);
  const anon = await worker.fetch(new Request(BASE + '/api/signal/visual-gif?post_id=x', { method: 'PUT', body: 'GIF89a', headers: { 'content-type': 'image/gif' } }), env);
  assert.ok(anon.status === 401 || anon.status === 503, `anonymous upload must be refused, got ${anon.status}`);
  assert.ok((await signal.load(kv)).drafts[st.latestDraftId].visual.gif.url.includes('visual.gif'));
  assert.equal((await kv.getWithMetadata(`signal/gif/${st.latestDraftId}`)).metadata.design, 'bi-editorial-v2');

  // A draft rendered with an older editorial layout is re-rendered on load; published ones are left alone.
  const kv2 = memKv();
  await kv2.put('signal/state', JSON.stringify({ schemaVersion: 5, usedCaseNumbers: [1, 2, 3, 4, 5], runs: {}, drafts: {
    p: { id: 'p', case_number: 5, status: 'pending', visual: { archetype: 'bi_data_story', svg: '<svg data-design="bi-editorial-v1">old</svg>', gif: { url: 'x' } } },
    q: { id: 'q', case_number: 4, status: 'published', visual: { archetype: 'bi_data_story', svg: '<svg data-design="bi-editorial-v1">kept</svg>' } } } }));
  const s2 = await signal.load(kv2);
  assert.ok(s2.drafts.p.visual.svg.includes(`data-design="${E.DESIGN_ID}"`) && s2.drafts.p.visual.gif.stale);
  assert.ok(s2.drafts.q.visual.svg.includes('kept'));
});

test('hero illustration: made once on Workers AI, used by the newspaper visual, inlined for files; MP4 goes to Telegram as video once', async () => {
  const kv = memKv();
  const calls = [];
  const f = async (url) => { calls.push(String(url)); return { ok: true, status: 200, json: async () => ({ ok: true }), text: async () => '{}' }; };
  const tinyJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 0xff, 0xd9]).toString('base64');
  let runs = 0;
  const env = { ...envFor(), AI: { run: async (model, input) => { runs++; assert.match(input.prompt, /No text, no letters/); assert.ok(!/Yahoo/.test(input.prompt)); return { image: tinyJpeg }; } } };
  const r = await signal.runLinkedinPostGenerator(kv, env, { skipEngagement: true, ai: async () => 'A cracked padlock made of Yahoo glass over a dark city' }, f);
  assert.equal(r.case_number, 5);
  const st = await signal.load(kv);
  const d = st.drafts[r.post_id];
  assert.equal(runs, 1);
  assert.ok(d.visual.svg.includes('href="/api/signal/hero.jpg?post_id='));
  assert.equal(d.visual.archetype, 'bi_newspaper');
  const again = await signal.ensureHeroImage(kv, env, r.post_id, {});
  assert.equal(again.status, 'EXISTS');
  assert.equal(runs, 1, 'the picture is generated once per post');
  const inlined = await signal.inlineHero(kv, d.visual.svg);
  assert.ok(inlined.includes('href="data:image/jpeg;base64,') && !inlined.includes('/api/signal/hero.jpg'));

  const mp4 = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109]).buffer;
  const before = calls.length;
  const m = await signal.attachVisualMedia(kv, env, r.post_id, mp4, { kind: 'mp4', fetchImpl: f, design: 'x' });
  assert.equal(m.telegram_sent, true);
  assert.ok(calls.slice(before).some((u) => u.includes('/sendVideo')));
  const n = calls.length;
  await signal.attachVisualMedia(kv, env, r.post_id, new TextEncoder().encode('GIF89a').buffer, { kind: 'gif', fetchImpl: f, design: 'x' });
  assert.equal(calls.length, n, 'only one motion version is sent to Telegram per post');
});

test('12 print styles: a different style each day (12 consecutive cases = 12 styles), Yahoo stays the newspaper, every style animates', async () => {
  const E = await import('../src/editorial_templates.mjs');
  const { CASE_BANK } = await import('../src/case_bank.mjs');
  assert.equal(E.PRINT_ROTATION.length, 12);
  assert.equal(new Set(E.PRINT_ROTATION).size, 12);
  const picks = CASE_BANK.slice(4, 16).map((c) => E.pickEditorialTemplate(c));
  assert.equal(new Set(picks).size, 12, 'cases 5-16 use all 12 styles');
  assert.equal(E.pickEditorialTemplate(CASE_BANK[4]), 'bi_newspaper');
  for (const k of E.PRINT_ROTATION) {
    const svg = E.EDITORIAL_TEMPLATES[k]({ caseData: CASE_BANK[4], heroHref: '/api/signal/hero.jpg?post_id=p' });
    assert.ok(E.animationLength(svg) > 1, `${k} animates`);
    assert.ok(svg.includes(`data-design="${E.DESIGN_ID}"`), `${k} carries the design id`);
    assert.ok(/Yahoo|YAHOO/.test(svg), `${k} names the company`);
  }
});

test('posting calendar: LinkedIn approvals wait for Wed 4:00 PM / Fri 3:30 PM IST and the cron publishes them then', async () => {
  const S = await import('../src/post_schedule.mjs');
  assert.equal(S.nextSlot('linkedin', new Date('2026-11-28T00:00:00Z')).toISOString(), '2026-12-02T10:30:00.000Z');
  assert.equal(S.nextSlot('linkedin', new Date('2026-12-02T10:30:00Z')).toISOString(), '2026-12-04T10:00:00.000Z');
  assert.equal(S.nextSlot('youtube_long', new Date('2026-11-28T00:00:00Z')).toISOString(), '2026-11-29T04:30:00.000Z');
  assert.equal(S.nextSlot('youtube_short', new Date('2026-11-28T00:00:00Z')).toISOString(), '2026-11-28T14:00:00.000Z');
  const kv = memKv();
  const calls = [];
  const f = async (url, init) => { calls.push(String(url)); return { ok: true, status: 201, headers: { get: () => 'urn:li:share:1' }, json: async () => ({ id: 'urn:li:share:1', value: { uploadUrl: 'https://upload.example/x', image: 'urn:li:image:1' } }), text: async () => '{}' }; };
  const r = await signal.runLinkedinPostGenerator(kv, envFor(), { skipEngagement: true }, f);
  await kv.put(`signal/gif/${r.post_id}`, new Uint8Array([71, 73, 70]).buffer); // the case visual (posts always carry it)
  const env = { ...envFor(), LINKEDIN_ACCESS_TOKEN: 'x', LINKEDIN_PERSON_URN: 'urn:li:person:1' };
  const a = await signal.approveLinkedInPost(kv, env, r.post_id, {}, f);
  assert.equal(a.status, 'scheduled');
  const before = calls.filter((u) => u.includes('linkedin.com/rest/posts')).length;
  assert.deepEqual(await signal.publishDueLinkedIn(kv, env, Date.parse(a.scheduled_for) - 60000, f), [], 'nothing before the slot');
  const done = await signal.publishDueLinkedIn(kv, env, Date.parse(a.scheduled_for) + 1000, f);
  assert.equal(done.length, 1);
  assert.ok(calls.filter((u) => u.includes('linkedin.com/rest/posts')).length > before, 'published at the slot');
});
