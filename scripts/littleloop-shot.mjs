#!/usr/bin/env node
// Opens each newly posted LittleLoop reel on instagram.com (logged out), checks it is really there,
// takes a screenshot and hands it to the Worker, which sends it on Telegram. Never sends a placeholder.
const BASE = 'https://agentverse.aistudio09.workers.dev';
const q = await fetch(`${process.env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=agentverse`, { headers: { Authorization: `bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
const H = { Authorization: `Bearer ${(await q.json()).value}` };
const r = await fetch(`${BASE}/api/ll/shots`, { headers: H });
if (!r.ok) { console.error(`::error title=LittleLoop::${r.status} ${(await r.text()).slice(0, 200)}`); process.exit(1); }
const { reels } = await r.json();
if (!reels.length) { console.log('Nothing new to capture.'); process.exit(0); }
const { chromium } = await import('playwright');
const b = await chromium.launch();
let bad = 0;
for (const it of reels) {
  const page = await b.newPage({ viewport: { width: 480, height: 900 }, deviceScaleFactor: 2, locale: 'en-IN', timezoneId: 'Asia/Kolkata' });
  try {
    const res = await page.goto(`${it.permalink.replace(/\/?$/, '/')}embed/captioned/`, { waitUntil: 'networkidle', timeout: 45000 });
    const text = await page.locator('body').innerText();
    if (!res?.ok() || !/little_loop09/.test(text)) throw new Error(`the page did not show the post (HTTP ${res?.status()})`);
    const png = await page.screenshot();
    const u = await fetch(`${BASE}/api/ll/shots/${it.id}`, { method: 'PUT', headers: { ...H, 'content-type': 'image/png' }, body: png });
    if (!u.ok) throw new Error(`upload ${u.status} ${(await u.text()).slice(0, 200)}`);
    console.log(`${it.id}: sent`);
  } catch (e) { bad++; console.error(`::warning title=LittleLoop screenshot::${it.id}: ${e.message}`); }
  await page.close();
}
await b.close();
process.exit(bad ? 1 : 0);
