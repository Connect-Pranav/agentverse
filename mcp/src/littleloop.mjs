// LITTLELOOP FACTORY: weekly reel queue -> Instagram -> Vani (Telegram) report -> analytics.
//
// Packages come from data/littleloop/queue.json (deployed with the dashboard). The MP4 of each reel is
// sent to PUT /api/ll/upload/<ticket> (the ticket is the credential, one per reel, shown only to the owner).
// The Worker cron (every 10 min) prepares the Instagram container before the slot, publishes at the slot,
// checks the post is really live, then reports through the Telegram bot.
//
// Standing approval: the owner approved automatic daily publishing for LittleLoop on 26 Dec 2026.
// State lives in KV: ll/state (queue), ll/ig (Instagram token), ll/video/<hex> (MP4, 30 days).
import { sendTelegramMessage } from './telegram.mjs';

export class LLError extends Error { constructor(status, message) { super(message); this.status = status; } }

export const STATUSES = ['RESEARCHED', 'STORY_CREATED', 'PROMPT_READY', 'VIDEO_GENERATING', 'VIDEO_READY', 'UPLOADED_TO_DRIVE', 'SCHEDULED', 'PUBLISHED', 'REPORTED', 'FAILED'];
const STATE = 'll/state', IG = 'll/ig';
const GRAPH = 'https://graph.instagram.com/v24.0';
const MAX_VIDEO = 24 * 1024 * 1024;           // KV value limit is 25 MiB
const VIDEO_TTL = 30 * 86400;
const PREP_MS = 40 * 60e3;                    // make the Instagram container this long before the slot
const LATE_MS = 12 * 3600e3;                  // later than this = slot missed, never posted silently
const CONTAINER_LIFE_MS = 20 * 3600e3;        // Instagram drops containers after 24 h
const MAX_ATTEMPTS = 3;
const METRIC_DAYS = 14;
const EDITABLE = ['title', 'category', 'day', 'publish_at', 'caption', 'cover_text', 'thumb_ms', 'drive_url', 'trend_url', 'held'];

const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const iso = (ms = Date.now()) => new Date(ms).toISOString();
export const istTime = (t) => new Date(Date.parse(t) + 5.5 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') + ' IST';
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const note = (it, status, detail) => { it.status = status; it.updated_at = iso(); it.log = [...(it.log || []), { at: iso(), status, ...(detail ? { detail: String(detail).slice(0, 300) } : {}) }].slice(-25); };

export async function load(kv) { const s = await kv.get(STATE, 'json'); return s?.items ? s : { items: {}, alerts: {} }; }
export const save = (kv, s) => kv.put(STATE, JSON.stringify(s));

/* ---------------- queue file -> state ---------------- */
export function validatePackage(p) {
  if (!/^LL_\d{8}_[A-Za-z0-9]+$/.test(p?.id ?? '')) throw new LLError(400, `Bad id "${p?.id}": use LL_YYYYMMDD_StoryTitle`);
  if (!p.title || !p.caption) throw new LLError(400, `${p.id}: title and caption are required`);
  if (p.caption.length > 2200) throw new LLError(400, `${p.id}: caption is over 2200 characters`);
  if ((p.caption.match(/#[\p{L}\p{N}_]+/gu) || []).length > 5) throw new LLError(400, `${p.id}: more than 5 hashtags`);
  if (Number.isNaN(Date.parse(p.publish_at)) || !/(Z|[+-]\d\d:\d\d)$/.test(p.publish_at)) throw new LLError(400, `${p.id}: publish_at needs a date with a time zone`);
  return p;
}

/** Adds new packages and updates editable fields of ones that are not posted yet. Never touches a posted reel. */
export function mergeQueue(state, packages) {
  const changed = [], errors = [];
  for (const p of packages) {
    try { validatePackage(p); } catch (e) { errors.push(e.message); continue; }
    const cur = state.items[p.id];
    if (!cur) {
      const clash = Object.values(state.items).find((x) => x.publish_at === p.publish_at && x.status !== 'FAILED');
      if (clash) { errors.push(`${p.id}: slot already used by ${clash.id}`); continue; }
      const it = { id: p.id, ticket: hex(16), attempts: 0, created_at: iso() };
      for (const k of EDITABLE) if (p[k] !== undefined) it[k] = p[k];
      note(it, 'PROMPT_READY', 'package added');
      state.items[p.id] = it;
      changed.push(p.id);
    } else if (!cur.media_id && !cur.publishing) {
      let diff = false;
      for (const k of EDITABLE) if (p[k] !== undefined && p[k] !== cur[k] && !(cur.vani_time && (k === 'publish_at' || k === 'day'))) { cur[k] = p[k]; diff = true; }
      if (diff) {
        cur.container = null; // caption or time changed: build a fresh container
        if (cur.status === 'FAILED' && cur.video) { cur.attempts = 0; cur.error = null; note(cur, 'SCHEDULED', 'edited after a failure'); }
        cur.updated_at = iso();
        changed.push(p.id);
      }
    } else if (p.drive_url && p.drive_url !== cur.drive_url) { cur.drive_url = p.drive_url; changed.push(p.id); }
  }
  return { changed, errors };
}

/* ---------------- video upload and delivery ---------------- */
export async function upload(kv, ticket, body, mime) {
  const s = await load(kv);
  const it = /^[0-9a-f]{32}$/.test(ticket ?? '') && Object.values(s.items).find((x) => x.ticket === ticket);
  if (!it) throw new LLError(404, 'Unknown upload link');
  if (it.media_id || it.publishing) throw new LLError(409, 'This reel is already posted');
  if (it.video) throw new LLError(409, 'This reel already has its final video (final videos are never overwritten)');
  if (!/^video\/mp4/.test(mime ?? '')) throw new LLError(415, 'Send an MP4');
  const buf = body instanceof ArrayBuffer ? body : await new Response(body).arrayBuffer();
  if (!buf.byteLength || buf.byteLength > MAX_VIDEO) throw new LLError(413, 'Video must be between 1 byte and 24 MB');
  const info = mp4Info(new Uint8Array(buf));
  if (!info) throw new LLError(422, 'This is not a readable MP4');
  if (info.duration < 9.5 || info.duration > 10.5) throw new LLError(422, `Video is ${info.duration.toFixed(2)} s, it must be 10 s`);
  if (info.width && Math.abs(info.width / info.height - 9 / 16) > 0.01) throw new LLError(422, `Video is ${info.width}x${info.height}, it must be 9:16`);
  const key = hex(16);
  await kv.put(`ll/video/${key}`, buf, { expirationTtl: VIDEO_TTL });
  it.video = { key, bytes: buf.byteLength, ...info, at: iso() };
  note(it, 'VIDEO_READY', `${info.width}x${info.height}, ${info.duration.toFixed(2)} s`);
  note(it, 'SCHEDULED', istTime(it.publish_at));
  await save(kv, s);
  return { id: it.id, video: it.video, publish_at: it.publish_at };
}

/** Duration and size from the MP4 header boxes (moov/mvhd, tkhd). */
export function mp4Info(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const type = (o) => String.fromCharCode(u8[o + 4], u8[o + 5], u8[o + 6], u8[o + 7]);
  const out = { duration: 0, width: 0, height: 0 };
  const walk = (from, to) => {
    let o = from;
    while (o + 8 <= to) {
      let size = dv.getUint32(o), head = 8;
      const t = type(o);
      if (size === 1) { if (o + 16 > to) return; size = Number(dv.getBigUint64(o + 8)); head = 16; }
      if (size === 0) size = to - o;
      if (size < head || o + size > to) return;
      if (t === 'moov' || t === 'trak') walk(o + head, o + size);
      else if (t === 'mvhd') {
        const v1 = u8[o + head] === 1, p = o + head + 4 + (v1 ? 16 : 8);
        const scale = dv.getUint32(p), dur = v1 ? Number(dv.getBigUint64(p + 4)) : dv.getUint32(p + 4);
        if (scale) out.duration = dur / scale;
      } else if (t === 'tkhd') {
        const w = dv.getUint32(o + size - 8) / 65536, h = dv.getUint32(o + size - 4) / 65536;
        if (w > 0 && h > 0) { out.width = Math.round(w); out.height = Math.round(h); }
      }
      o += size;
    }
  };
  try { walk(0, u8.byteLength); } catch { return null; }
  return out.duration > 0 ? out : null;
}

export async function video(kv, name) {
  const m = /^([0-9a-f]{32})\.mp4$/.exec(name ?? '');
  const buf = m && await kv.get(`ll/video/${m[1]}`, 'arrayBuffer');
  if (!buf) return new Response('Not found', { status: 404 });
  return new Response(buf, { headers: { 'content-type': 'video/mp4', 'content-length': String(buf.byteLength), 'cache-control': 'public, max-age=3600', 'x-robots-tag': 'noindex', 'access-control-allow-origin': '*' } });
}

/* ---------------- Instagram ---------------- */
async function ig(token, method, path, params = {}, f = fetch) {
  const u = new URL(`${GRAPH}/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  u.searchParams.set('access_token', token);
  const r = await f(u, { method });
  const t = await r.text();
  let b = {}; try { b = JSON.parse(t); } catch { /* keep text */ }
  if (!r.ok || b.error) {
    const e = new Error(`Instagram ${r.status}: ${String(b.error?.message ?? t).split(token).join('[hidden]').slice(0, 300)}`);
    e.code = b.error?.code; e.http = r.status;
    throw e;
  }
  return b;
}
const isAuth = (e) => e.code === 190 || e.http === 401;

/** Owner pastes a long-lived token once. It is checked against Instagram before it is kept. */
export async function connect(kv, token, f = fetch) {
  token = String(token ?? '').trim();
  if (token.length < 50 || /\s/.test(token)) throw new LLError(400, 'This does not look like a full Instagram token');
  let me;
  try { me = await ig(token, 'GET', 'me', { fields: 'user_id,username,account_type' }, f); } catch (e) { throw new LLError(400, e.message); }
  if (me.username !== 'little_loop09') throw new LLError(400, `This token is for @${me.username}, not @little_loop09`);
  await kv.put(IG, JSON.stringify({ token, user_id: me.user_id, username: me.username, connected_at: iso(), refreshed_at: null, expires_at: null, error: null }));
  const s = await load(kv); s.alerts = {}; await save(kv, s);
  return igView(await kv.get(IG, 'json'));
}
export const igView = (a) => (a ? { connected: !a.error, username: a.username, connected_at: a.connected_at, refreshed_at: a.refreshed_at, expires_at: a.expires_at, error: a.error || null } : { connected: false });

async function refresh(kv, a, now, f) {
  // A long-lived token can be renewed once it is a day old; it lasts 60 days. Renew weekly.
  const last = Date.parse(a.refreshed_at || a.connected_at);
  if (now - last < (a.refreshed_at ? 7 : 1.1) * 86400e3) return a;
  try {
    const u = new URL('https://graph.instagram.com/refresh_access_token');
    u.searchParams.set('grant_type', 'ig_refresh_token'); u.searchParams.set('access_token', a.token);
    const r = await f(u); const b = await r.json();
    if (!r.ok || !b.access_token) throw new Error(b.error?.message || `HTTP ${r.status}`);
    a = { ...a, token: b.access_token, refreshed_at: iso(now), expires_at: iso(now + Number(b.expires_in || 5184000) * 1000), refresh_error: null };
  } catch (e) { a = { ...a, refresh_error: String(e.message).split(a.token).join('[hidden]').slice(0, 200) }; }
  await kv.put(IG, JSON.stringify(a));
  return a;
}

/* ---------------- Vani messages ---------------- */
export const reportText = (it) => [
  '🎬 <b>LITTLELOOP — DAILY REEL PUBLISHED</b>', '',
  `<b>Reel title:</b> ${esc(it.title)}`,
  `<b>Story category:</b> ${esc(it.category || '-')}`,
  `<b>Publication date:</b> ${istTime(it.published_at)}`,
  `<b>Instagram URL:</b> ${esc(it.permalink)}`,
  `<b>Publishing status:</b> SUCCESS`,
  `<b>Google Drive:</b> ${it.drive_url ? esc(it.drive_url) : 'not saved in Drive yet'}`, '',
  `<b>Caption:</b>\n${esc(it.caption)}`,
].join('\n');

/* ---------------- Vani commands: the owner runs the schedule from Telegram ---------------- */
export const COMMANDS = [
  { command: 'reels', description: 'LittleLoop ka schedule' },
  { command: 'time', description: 'Reel ka time badlo: /time 2 20:30' },
  { command: 'skip', description: 'Reel mat post karo: /skip 2 (wapas: /skip 2 no)' },
  { command: 'roko', description: 'LittleLoop posting roko' },
  { command: 'chalu', description: 'LittleLoop posting phir chalu karo' },
];
export const isCommand = (text) => /^\/(reels|time|skip|roko|chalu)(@\w+)?(\s|$)/i.test(text || '');
const coming = (s) => Object.values(s.items).filter((x) => !x.media_id && x.status !== 'FAILED').sort((a, b) => a.publish_at.localeCompare(b.publish_at));
const planLines = (list) => list.map((x, i) => `${i + 1}. ${istTime(x.publish_at)}: <b>${esc(x.title)}</b>${x.held ? ' (skip)' : x.video ? '' : ' (video nahi aayi)'}`);

export async function command(kv, text, now = Date.now()) {
  const s = await load(kv);
  const [head, n, arg] = text.trim().split(/\s+/);
  const cmd = head.slice(1).split('@')[0].toLowerCase();
  const list = coming(s), it = list[Number(n) - 1];
  const plan = () => {
    const l = coming(s);
    return `🗓 <b>LittleLoop schedule</b>${s.paused ? ' (posting ruki hui hai, /chalu se shuru karein)' : ''}\n\n${l.length ? planLines(l).join('\n') : 'Koi reel baaki nahi hai.'}\n\n/time 2 20:30 se time badlein, /skip 2 se reel hataein.`;
  };
  if (cmd === 'reels') return plan();
  if (cmd === 'roko') { s.paused = iso(now); await save(kv, s); return '⏸ LittleLoop posting ruk gayi. Phir shuru karne ke liye /chalu.'; }
  if (cmd === 'chalu') {
    const missed = s.paused ? list.filter((x) => now - Date.parse(x.publish_at) > LATE_MS && !x.publishing) : [];
    for (const x of missed) { x.held = true; note(x, x.status, 'missed while posting was paused'); }
    s.paused = null; await save(kv, s);
    return `▶️ LittleLoop posting chalu hai.${missed.length ? ` ${missed.length} reel ka din nikal gaya, unka naya time /time se dein.` : ''}\n\n${plan()}`;
  }
  if (!it) return `Reel ka number galat hai.\n\n${plan()}`;
  if (it.publishing) return `"${esc(it.title)}" abhi post ho rahi hai, ab badal nahi sakte.`;
  if (cmd === 'skip') {
    it.held = !/^(no|nahi|wapas)$/i.test(arg || '');
    it.container = null; note(it, it.status, it.held ? 'skipped from Vani' : 'back in the schedule, from Vani'); await save(kv, s);
    return `${it.held ? '⏭ Yeh reel post nahi hogi' : '✅ Yeh reel wapas schedule mein hai'}: <b>${esc(it.title)}</b>`;
  }
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(arg || '');
  if (!m) return 'Aise likhein: /time 2 20:30';
  // Same day in India; a time that has already passed moves to the next day.
  const today = new Date(now + 5.5 * 3600e3).toISOString().slice(0, 10);
  const own = new Date(Date.parse(it.publish_at) + 5.5 * 3600e3).toISOString().slice(0, 10);
  let at = Date.parse(`${own < today ? today : own}T${m[1].padStart(2, '0')}:${m[2]}:00+05:30`);
  if (at < now) at += 86400e3;
  if (Object.values(s.items).some((x) => x !== it && x.status !== 'FAILED' && !x.held && Math.abs(Date.parse(x.publish_at) - at) < 3600e3)) return 'Us time ke ek ghante ke andar doosri reel hai. Koi aur time dein.';
  it.publish_at = iso(at); it.vani_time = true; it.held = false; it.container = null; note(it, it.status, 'time changed from Vani'); await save(kv, s);
  return `✅ <b>${esc(it.title)}</b> ab ${istTime(it.publish_at)} par post hogi.`;
}

async function alertOnce(s, key, text, tg, now) {
  s.alerts = s.alerts || {};
  if (s.alerts[key] && now - Date.parse(s.alerts[key]) < 20 * 3600e3) return;
  if (await tg(text)) s.alerts[key] = iso(now);
}

/* ---------------- cron ---------------- */
export async function tick(env, kv, { now = Date.now(), base, f = fetch, queue = null, tg = (t) => sendTelegramMessage(env, t, null, f), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const s = await load(kv);
  const out = {};
  let dirty = false;
  if (queue) { const m = mergeQueue(s, queue); if (m.changed.length) { dirty = true; out.queued = m.changed; } if (m.errors.length) out.queueErrors = m.errors; }
  const items = Object.values(s.items).sort((a, b) => a.publish_at.localeCompare(b.publish_at));
  const live = (x) => !s.paused && !x.media_id && x.status !== 'FAILED' && !x.held;

  // Nothing to post without the video: warn six hours ahead.
  for (const it of items) if (live(it) && !it.video) {
    const left = Date.parse(it.publish_at) - now;
    if (left < 6 * 3600e3 && left > -LATE_MS) { await alertOnce(s, `novideo:${it.id}`, `⚠️ <b>LittleLoop:</b> "${esc(it.title)}" ka slot ${istTime(it.publish_at)} hai, par video abhi nahi aayi.`, tg, now); dirty = true; }
    if (left < -LATE_MS) { it.error = 'Slot missed: no video'; note(it, 'FAILED', it.error); dirty = true; }
  }

  let a = await kv.get(IG, 'json');
  const due = items.filter((x) => live(x) && x.video && Date.parse(x.publish_at) - now < PREP_MS);
  if (!a || a.error) {
    if (items.some((x) => live(x) && Date.parse(x.publish_at) - now < 24 * 3600e3)) { await alertOnce(s, 'ig', `🔌 <b>LittleLoop:</b> Instagram juda nahi hai${a?.error ? ` (${esc(a.error)})` : ''}. AGENTVERSE → LittleLoop Factory → Instagram token.`, tg, now); dirty = true; }
    out.instagram = a?.error || 'not connected';
  } else {
    a = await refresh(kv, a, now, f);
    for (const it of due.slice(0, 2)) {
      try { await advance(it, a, { now, base, f, sleep, persist: () => save(kv, s) }); }
      catch (e) {
        it.error = e.message;
        if (isAuth(e)) { a = { ...a, error: 'Instagram login expired' }; await kv.put(IG, JSON.stringify(a)); note(it, it.status, e.message); }
        else {
          it.attempts = (it.attempts || 0) + 1;
          if (!it.publishing) it.container = null;
          if (it.attempts >= MAX_ATTEMPTS && !it.publishing) { note(it, 'FAILED', e.message); await tg(`❌ <b>LittleLoop:</b> "${esc(it.title)}" post nahi hui.\n${esc(e.message)}`); }
          else note(it, it.status, `try ${it.attempts}: ${e.message}`);
        }
        (out.errors = out.errors || []).push(`${it.id}: ${e.message}`);
      }
      dirty = true;
      await save(kv, s);
    }
    if (!a.error) out.metrics = await metrics(items, a, now, f).catch((e) => String(e.message).slice(0, 120));
    if (out.metrics) dirty = true;
  }

  for (const it of items) if (it.status === 'PUBLISHED') { if (await tg(reportText(it))) { it.reported_at = iso(now); note(it, 'REPORTED', 'Vani'); (out.reported = out.reported || []).push(it.id); dirty = true; } }

  // Fewer than four days of reels left: say so once a day, so the page never runs dry silently.
  const ready = items.filter((x) => live(x) && x.video && Date.parse(x.publish_at) > now), last = ready[ready.length - 1];
  if (items.length && !s.paused && (!last || Date.parse(last.publish_at) - now < 4 * 86400e3)) {
    await alertOnce(s, 'stock', `📦 <b>LittleLoop:</b> ${last ? `sirf ${ready.length} reel baaki, aakhri ${istTime(last.publish_at)}` : 'koi reel baaki nahi hai'}. Nayi videos ke liye Chrome khula rakhkar Claude mein likhein: "LittleLoop week banao".`, tg, now);
    dirty = true;
  }

  // Sunday 21:00 IST: the week in numbers and the plan ahead.
  const ist = new Date(now + 5.5 * 3600e3), week = ist.toISOString().slice(0, 10);
  if (ist.getUTCDay() === 0 && ist.getUTCHours() === 21 && s.weekly !== week) {
    const next = coming(s), w = [weekly(items, now), next.length ? `🗓 <b>Aage ka schedule</b>\n${planLines(next).join('\n')}` : null].filter(Boolean).join('\n\n');
    if (w && await tg(w)) { s.weekly = week; dirty = true; }
  }
  if (dirty) await save(kv, s);
  return out;
}

/** One reel, one step at a time: container -> wait -> publish at the slot -> verify. Safe to repeat. */
async function advance(it, a, { now, base, f, sleep, persist }) {
  if (now - Date.parse(it.publish_at) > LATE_MS && !it.publishing) { it.attempts = MAX_ATTEMPTS; throw new Error('Slot missed by more than 12 hours, so it was not posted'); }
  if (it.container && now - Date.parse(it.container.at) > CONTAINER_LIFE_MS && !it.publishing) it.container = null;
  if (!it.container) {
    const p = { media_type: 'REELS', video_url: `${base}/api/ll/media/${it.video.key}.mp4`, caption: it.caption, share_to_feed: 'true' };
    if (it.thumb_ms) p.thumb_offset = it.thumb_ms;
    const c = await ig(a.token, 'POST', `${a.user_id}/media`, p, f);
    it.container = { id: c.id, at: iso(now) };
    await persist();
  }
  if (now < Date.parse(it.publish_at)) return;
  let st;
  for (let i = 0; i < 8; i++) {
    st = await ig(a.token, 'GET', it.container.id, { fields: 'status_code,status' }, f);
    if (st.status_code !== 'IN_PROGRESS') break;
    await sleep(5000);
  }
  if (st.status_code === 'IN_PROGRESS') return;
  if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') { it.publishing = false; throw new Error(`Instagram could not process the video: ${st.status || st.status_code}`); }
  if (st.status_code === 'FINISHED') {
    // Marked before the call: if the answer is lost, the next pass reads the container instead of posting twice.
    it.publishing = true; await persist();
    try { it.media_id = (await ig(a.token, 'POST', `${a.user_id}/media_publish`, { creation_id: it.container.id }, f)).id; }
    catch (e) { if (e.http >= 400 && e.http < 500) it.publishing = false; throw e; }
  }
  // Verify it is live. Also recovers a post whose publish answer was lost (container says PUBLISHED).
  const recent = (await ig(a.token, 'GET', `${a.user_id}/media`, { fields: 'id,permalink,timestamp,caption', limit: 5 }, f)).data || [];
  const post = recent.find((m) => m.id === it.media_id) || (!it.media_id && recent.find((m) => (m.caption || '').trim() === it.caption.trim() && Date.parse(m.timestamp) >= Date.parse(it.container.at) - 60e3));
  if (!post) throw new Error('Published, but the post is not visible on the account yet');
  it.media_id = post.id; it.permalink = post.permalink; it.published_at = iso(Date.parse(post.timestamp) || now); it.publishing = false; it.error = null;
  note(it, 'PUBLISHED', post.permalink);
}

async function metrics(items, a, now, f) {
  const it = items.filter((x) => x.media_id && x.published_at && now - Date.parse(x.published_at) < METRIC_DAYS * 86400e3 && now - Date.parse(x.metrics?.at || x.published_at) > 12 * 3600e3)[0];
  if (!it) return null;
  const r = await ig(a.token, 'GET', `${it.media_id}/insights`, { metric: 'views,reach,likes,comments,shares,saved,ig_reels_avg_watch_time' }, f);
  const m = { at: iso(now) };
  for (const d of r.data || []) m[d.name] = d.values?.[0]?.value ?? d.total_value?.value ?? null;
  it.metrics = m;
  return it.id;
}

export function weekly(items, now) {
  const done = items.filter((x) => x.published_at && x.metrics && now - Date.parse(x.published_at) < 8 * 86400e3);
  if (!done.length) return null;
  const rate = (x) => (x.metrics.reach ? (100 * (x.metrics.shares || 0)) / x.metrics.reach : 0);
  const by = [...done].sort((a, b) => rate(b) - rate(a) || (b.metrics.views || 0) - (a.metrics.views || 0));
  const line = (x) => `• ${esc(x.title)}: ${x.metrics.views ?? '-'} views, ${x.metrics.shares ?? '-'} shares (${rate(x).toFixed(1)} per 100 reach)${x.metrics.ig_reels_avg_watch_time ? `, avg ${(x.metrics.ig_reels_avg_watch_time / 1000).toFixed(1)} s` : ''}`;
  return ['📊 <b>LITTLELOOP — WEEK</b>', '', ...by.map(line), '', `<b>Best:</b> ${esc(by[0].title)} (${esc(by[0].category || '-')})`, by.length > 1 ? `<b>Weakest:</b> ${esc(by[by.length - 1].title)}` : ''].filter((x, i, l) => x || i < l.length - 1).join('\n');
}

/** Owner view: everything, with upload links. Public view (screenshot runner): posted reels only. */
export function view(s, a, base) {
  return { statuses: STATUSES, instagram: igView(a), items: Object.values(s.items).sort((x, y) => x.publish_at.localeCompare(y.publish_at)).map(({ ticket, ...x }) => ({ ...x, upload_url: x.video ? null : `${base}/api/ll/upload/${ticket}`, video_url: x.video ? `${base}/api/ll/media/${x.video.key}.mp4` : null })) };
}
export const needShot = (s) => Object.values(s.items).filter((x) => x.permalink && !x.shot_at && Date.now() - Date.parse(x.published_at) < 3 * 86400e3).map((x) => ({ id: x.id, permalink: x.permalink, title: x.title }));

export async function saveShot(env, kv, id, png, f = fetch) {
  const s = await load(kv);
  const it = s.items[id];
  if (!it?.permalink) throw new LLError(404, 'No such posted reel');
  if (it.shot_at) return { sent: true, already: true };
  const u8 = new Uint8Array(png);
  if (u8.length < 5000 || u8[0] !== 0x89 || u8[1] !== 0x50) throw new LLError(415, 'Send a PNG screenshot');
  const chat = env.TELEGRAM_CHAT_ID || (await kv.get('tg/chat_id')) || (await kv.get('signal/telegram_chat_id'));
  if (!env.TELEGRAM_BOT_TOKEN || !chat) throw new LLError(503, 'Telegram is not connected');
  const fd = new FormData();
  fd.append('chat_id', String(chat));
  fd.append('caption', `📸 Live screenshot: ${it.title}\n${it.permalink}`.slice(0, 1000));
  fd.append('photo', new Blob([png], { type: 'image/png' }), `${id}.png`);
  const r = await f(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendPhoto`, { method: 'POST', body: fd });
  if (!r.ok) throw new LLError(502, `Telegram did not take the photo (HTTP ${r.status})`);
  it.shot_at = iso();
  await save(kv, s);
  return { sent: true };
}
