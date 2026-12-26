// AGENTVERSE Worker: dashboard (static assets) + SUNVERSE MCP server (song → music video). Not part of Ganesha.
//
//   POST /mcp  (or /mcp/<MCP_TOKEN> for clients that cannot send headers)   MCP Streamable HTTP, JSON-RPC 2.0
//   GET  /u/<upload-ticket>                     simple page to upload the MP3 from a phone/laptop
//   PUT  /u/<upload-ticket>                     raw audio upload (the ticket is the credential)
//   /api/songvideo/runner/...                   used by the GitHub Actions renderer (Bearer MCP_TOKEN)
//   GET  /sv/<ticket>.mp4 | .jpg                finished video / thumbnail (unguessable ticket)
//
// Flow: create_song_job → upload MP3 → runner (Gemini, free) plans lyrics timing + scenes + YouTube text →
// owner approves the paid image cost in chat (approve_song_job) → runner makes Gemini images and renders the
// MP4 (Sunverse logo intro, credits, lyric captions, end card) → get_song_job returns the MP4 link + metadata.
// YouTube: only after the owner presses "Post to YouTube" (publish_to_youtube); the runner uploads with the
// owner's OAuth refresh token. Uploads from an unaudited Google API project are locked private by YouTube.
//
// Bindings: KV namespace MEDIA. Secret: MCP_TOKEN. Optional secret GH_DISPATCH_TOKEN (GitHub fine-grained token,
// Actions read/write on the repo) starts the renderer instantly. Optional vars: SONGVIDEO_IMAGE_USD, INR_PER_USD,
// PUBLIC_BASE_URL, GH_REPO (default Connect-Pranav/agentverse).

import * as growth from './growth.mjs';
import * as push from './push.mjs';
import * as crm from './crm.mjs';
import * as vani from './vani.mjs';
import * as telegram from './telegram.mjs';
import * as ll from './littleloop.mjs';
import * as work from './work.mjs';
import * as engagement from './engagement.mjs';
import * as doctor from './doctor.mjs';
import * as ytAuth from './youtube_auth.mjs';
import { nextSlot, calendar as postingCalendar, isSlotDay } from './post_schedule.mjs';
import { withFonts } from './editorial_templates.mjs';
import * as signal from './signal.mjs';
import * as platform from './platform/index.mjs';
import * as gateway from './platform/gateway.mjs';
import * as composer from './composer.mjs';
import * as platObs from './platform/obs.mjs';
import * as platGuard from './platform/guardrails.mjs';
import { VISUAL_JPG_BASE64 } from './visual_jpg.mjs';

const VERSION = '1.3.0';
const IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';
const PRIVACY = ['public', 'unlisted', 'private'];
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_AUDIO = 24 * 1024 * 1024;
const MAX_PART = 24 * 1024 * 1024;
const MAX_PARTS = 12;
const LEASE_MS = 40 * 60 * 1000;
const MAX_ATTEMPTS = 3;
const MAX_IMAGES = 16;
const MAX_OWN_IMG = 10 * 1024 * 1024;
const INDEX = 'sv/index';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const isoIn = (ms) => new Date(Date.now() + ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const clean = (s, max) => String(s ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
function safeEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const kv = (env) => {
  if (!env.MEDIA) throw new HttpError(503, 'KV binding MEDIA is not configured');
  return env.MEDIA;
};
const base = (env, request) => String(env.PUBLIC_BASE_URL || new URL(request.url).origin).replace(/\/$/, '');

/* ---------------- job store ---------------- */
const jobKey = (id) => `sv/job/${id}`;
async function index(env) { return (await kv(env).get(INDEX, 'json')) ?? []; }
async function saveJob(env, job) {
  job.updatedAt = nowIso();
  await kv(env).put(jobKey(job.id), JSON.stringify(job));
  const ids = await index(env);
  if (!ids.includes(job.id)) await kv(env).put(INDEX, JSON.stringify([job.id, ...ids].slice(0, 200)));
  return job;
}
async function jobOf(env, id) {
  if (!/^sv_[0-9a-f]{12}$/.test(String(id))) throw new HttpError(404, `Unknown song job "${id}"`);
  const j = await kv(env).get(jobKey(id), 'json');
  if (!j) throw new HttpError(404, `Unknown song job "${id}"`);
  return j;
}
async function jobByTicket(env, field, ticket) {
  for (const id of await index(env)) {
    const j = await kv(env).get(jobKey(id), 'json');
    if (j && j[field] && safeEqual(j[field], ticket)) return j;
  }
  return null;
}
const STATUS_TEXT = {
  uploading: 'waiting for the MP3 upload', queued: 'queued — the renderer will listen within ~15 min', analyzing: 'Gemini is listening and planning',
  needs_approval: 'plan ready — needs your approval for the image cost', approved: 'approved — making images', rendering: 'rendering the video',
  ready: 'video ready', failed: 'failed', rejected: 'rejected by owner',
};
function view(env, request, j) {
  const b = base(env, request);
  return {
    job_id: j.id, title: j.title, status: j.status, status_text: STATUS_TEXT[j.status] ?? j.status, credits: j.credits, style: j.style,
    upload_url: j.status === 'uploading' || j.status === 'failed' ? `${b}/u/${j.uploadTicket}` : undefined,
    duration_s: j.analysis?.durationS ?? null,
    image_engine: j.analysis?.imageEngine ?? null, theme_hint: j.hint || '', auto_approved: Boolean(j.autoApproved),
    plan: j.analysis ? { mood: j.analysis.mood, theme: j.analysis.theme, language: j.analysis.language, scenes: (j.analysis.scenes ?? []).map((s) => ({ start: s.start, end: s.end, summary: s.summary })) } : null,
    image_count: j.imageCount ?? null, est_cost_usd: j.estCostUsd ?? null, est_cost_inr: j.estCostInr ?? null, cost_usd: j.costUsd ?? null,
    youtube: j.youtube ?? null,
    lyrics_preview: (j.analysis?.lyrics_lines ?? []).slice(0, 8).map((l) => l.text),
    lyrics_lines_count: (j.analysis?.lyrics_lines ?? []).length,
    progress: j.progress ?? null,
    publish: j.publish ? { state: j.publish.state, privacy: j.publish.privacy, url: j.publish.url ?? null, video_id: j.publish.videoId ?? null, privacy_effective: j.publish.privacyEffective ?? null, error: j.publish.error ?? null, requested_at: j.publish.requestedAt ?? null, at: j.publish.at ?? null } : null,
    images: j.imgTicket ? (j.images ?? []).slice().sort((x, y) => x.n - y.n).map((i) => ({ n: i.n, summary: i.summary, url: `${b}/sv/${j.imgTicket}/${i.n}.jpg?v=${encodeURIComponent(i.at || '')}` })) : [],
    image_total: j.analysis?.scenes?.length ?? null,
    short: j.short ? { publish_at: j.short.publishAt ?? null, preview_url: j.short.preview && j.ticket ? `${b}/sv/${j.ticket}/short.mp4` : null, state: j.short.state, privacy: j.short.privacy, url: j.short.url ?? null, error: j.short.error ?? null, requested_at: j.short.requestedAt ?? null } : null,
    schedule: j.schedule ? { publish_at: j.schedule.at, auto: Boolean(j.schedule.auto), privacy: j.schedule.privacy } : null,
    corrections: (j.corrections ?? []).slice(-3), lyric_shift_s: j.lyricShift ?? 0, own_images: (j.own ?? []).length,
    instant_start: Boolean(env.GH_DISPATCH_TOKEN), queued_at: j.queuedAt ?? null, decided_at: j.decidedAt ?? null,
    video_url: j.status === 'ready' && j.ticket ? `${b}/sv/${j.ticket}.mp4` : null,
    thumbnail_url: j.status === 'ready' && j.ticket && j.thumb ? `${b}/sv/${j.ticket}.jpg` : null,
    video_mb: j.videoBytes ? Math.round(j.videoBytes / 1e5) / 10 : null, error: j.error ?? null, created_at: j.createdAt, updated_at: j.updatedAt,
  };
}

/* ---------------- weekly planner: scheduled auto-posting ---------------- */
function scheduleOf(a = {}) {
  const at = a.publish_at ?? a.publishAt;
  if (!at) return null;
  const t = Date.parse(String(at));
  if (!Number.isFinite(t)) throw new HttpError(400, 'publish_at must be a date/time');
  return { at: new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z'), auto: a.auto_post !== false && a.auto !== false, privacy: PRIVACY.includes(a.privacy) ? a.privacy : 'public', setAt: nowIso() };
}
async function setSchedule(env, j, a = {}) {
  if (a.publish_at === null || a.clear) { delete j.schedule; return saveJob(env, j); }
  if (j.publish && ['publishing', 'published'].includes(j.publish.state)) throw new HttpError(409, `Already ${j.publish.state} on YouTube`);
  if (j.publish && ['requested', 'failed', 'blocked'].includes(j.publish.state)) j.publish = null; // new date = fresh attempt
  const next = scheduleOf(a);
  // Back-dating is not allowed: a date more than 5 minutes in the past is refused ("Post now" uses the present time).
  if (next && Date.parse(next.at) < Date.now() - 5 * 60e3) throw new HttpError(400, 'That time has already passed. Pick a future date and time, or use Post now.');
  j.schedule = next ?? (j.schedule ? { ...j.schedule, auto: a.auto ?? j.schedule.auto, privacy: PRIVACY.includes(a.privacy) ? a.privacy : j.schedule.privacy } : null);
  if (!j.schedule) throw new HttpError(400, 'publish_at is required');
  return saveJob(env, j);
}
// A scheduled post is due when its time has passed and it was never tried, or it failed for a non-login reason
// fewer than 4 times (waits 15, 30, 60 min between tries). Blocked (login) posts wait for the owner.
function autoPublishDue(j, now) {
  const s = j.schedule;
  if (!s?.auto || j.status !== 'ready' || Date.parse(s.at) > now) return false;
  if (!j.publish) return true;
  if (j.publish.state !== 'failed') return false;
  const tries = j.publish.autoTries ?? 0;
  const since = now - Date.parse(j.publish.requestedAt || j.updatedAt || 0);
  return tries < 4 && since > 15 * 60e3 * 2 ** tries;
}
// runs every time the renderer checks in (~every 15 min): approve planner songs and post the ones that are due
async function autopilot(env, j) {
  const s = j.schedule;
  if (!s?.auto) return false;
  if (j.status === 'needs_approval') { await decide(env, j, 'approve'); j.autoApproved = true; await saveJob(env, j); return true; }
  if (j.status === 'ready' && autoPublishDue(j, Date.now()) && !(await kv(env).get('sv/youtube-auth-blocked'))) {
    const tries = (j.publish?.autoTries ?? 0) + (j.publish ? 1 : 0);
    j.publish = null;
    if (!clean(j.youtube?.title, 100)) j.youtube = { ...(j.youtube ?? {}), title: `${j.title || 'New song'} | Sunverse` };
    await requestPublish(env, j, { privacy: s.privacy, auto: true });
    j.publish.auto = true; j.publish.autoTries = tries;
    await saveJob(env, j);
    return true;
  }
  return false;
}

/* ---------------- owner's own scene images (skip AI image generation) ---------------- */
async function putOwnImage(env, j, n, body, length, mime) {
  if (['analyzing', 'rendering'].includes(j.status)) throw new HttpError(409, `Job is ${j.status}; wait until it finishes`);
  if (!(Number.isInteger(n) && n >= 1 && n <= MAX_IMAGES)) throw new HttpError(400, `image number must be 1–${MAX_IMAGES}`);
  if (!(length > 0)) throw new HttpError(411, 'content-length is required');
  if (length > MAX_OWN_IMG) throw new HttpError(413, 'Image is larger than 10 MB');
  const m = String(mime ?? '').toLowerCase().split(';')[0];
  if (!/^image\/(jpeg|jpg|png|webp)$/.test(m)) throw new HttpError(415, 'Upload JPG, PNG or WebP images');
  await kv(env).put(`sv/own/${j.id}/${n}`, body, { metadata: { mime: m } });
  j.own = [...new Set([...(j.own ?? []), n])].sort((a, b) => a - b);
  return saveJob(env, j);
}
async function clearOwnImages(env, j) {
  if (['analyzing', 'rendering'].includes(j.status)) throw new HttpError(409, `Job is ${j.status}; wait until it finishes`);
  for (let n = 1; n <= MAX_IMAGES; n++) await kv(env).delete(`sv/own/${j.id}/${n}`);
  j.own = [];
  return saveJob(env, j);
}

/* ---------------- owner actions (MCP tools) ---------------- */
async function createJob(env, a) {
  const id = `sv_${hex(6)}`;
  const job = {
    id, title: clean(a.title, 120), lyrics: clean(a.lyrics, 20_000), hint: clean(a.theme, 600),
    style: clean(a.style, 300) || 'soft watercolor anime scenes, cinematic light, emotional, no text',
    credits: { lyrics: clean(a.lyricist, 60) || 'COCO', singer: clean(a.singer, 60) || 'KoBhit' },
    status: 'uploading', uploadTicket: hex(16), attempts: 0, createdAt: nowIso(),
  };
  const sch = scheduleOf(a);
  if (sch) job.schedule = sch;
  return saveJob(env, job);
}
function checkAudio(length, mime) {
  if (!(length > 0)) throw new HttpError(411, 'content-length is required');
  if (length > MAX_AUDIO) throw new HttpError(413, 'Song file is larger than 24 MB — export a 192 kbps MP3');
  const m = String(mime ?? '').toLowerCase().split(';')[0];
  if (m && m !== 'application/octet-stream' && !/^audio\/(mpeg|mp3|mpeg3|x-mpeg-3|x-mp3|mp4|x-m4a|m4a|aac|wav|x-wav)$/.test(m)) throw new HttpError(415, 'Upload an audio file (MP3, M4A or WAV)');
  return m && m !== 'application/octet-stream' ? m : 'audio/mpeg';
}
async function storeAudio(env, j, body, length, mime) {
  if (!['uploading', 'failed'].includes(j.status)) throw new HttpError(409, `Job is ${j.status}; create a new job for another song`);
  const m = checkAudio(length, mime);
  await kv(env).put(`sv/audio/${j.id}`, body, { metadata: { mime: m, bytes: length } });
  Object.assign(j, { status: 'queued', audioBytes: length, audioMime: m, attempts: 0, error: null, leaseUntil: null, queuedAt: nowIso(), progress: null });
  return saveJob(env, j);
}
async function importFromUrl(env, j, url) {
  let u;
  try { u = new URL(String(url)); } catch { throw new HttpError(400, 'url must be a full https link'); }
  if (u.protocol !== 'https:') throw new HttpError(400, 'url must be https');
  // Google Drive share links → direct download
  const drive = /drive\.google\.com\/(?:file\/d\/|open\?id=)([\w-]+)/.exec(u.href);
  if (drive) u = new URL(`https://drive.google.com/uc?export=download&id=${drive[1]}`);
  if (/dropbox\.com$/.test(u.hostname)) u.searchParams.set('dl', '1');
  const r = await fetch(u.href, { redirect: 'follow' });
  if (!r.ok) throw new HttpError(502, `Could not download the song (${r.status}). Use a public link or the upload page.`);
  const len = Number(r.headers.get('content-length') ?? 0);
  const type = r.headers.get('content-type');
  if (/text\/html/.test(type ?? '')) throw new HttpError(415, 'That link opens a web page, not an audio file (for Drive: share "Anyone with the link")');
  if (len > 0) return storeAudio(env, j, r.body, len, type);
  const buf = await r.arrayBuffer();
  return storeAudio(env, j, buf, buf.byteLength, type);
}
async function decide(env, j, decision) {
  if (j.status !== 'needs_approval') throw new HttpError(409, `Job is ${j.status}, not waiting for approval`);
  j.status = decision === 'approve' ? 'approved' : 'rejected';
  j.decidedAt = nowIso();
  j.attempts = 0;
  j.progress = null;
  return saveJob(env, j);
}
async function requestPublish(env, j, a = {}) {
  if (!a.auto) await kv(env).delete('sv/youtube-auth-blocked'); // owner asked: try the YouTube login again
  if (j.status !== 'ready') throw new HttpError(409, `Video is ${j.status}; it must be ready before posting`);
  if (j.publish && ['requested', 'publishing', 'published'].includes(j.publish.state)) throw new HttpError(409, `Already ${j.publish.state}${j.publish.url ? ': ' + j.publish.url : ''}`);
  const privacy = PRIVACY.includes(a.privacy) ? a.privacy : 'public';
  const yt = j.youtube ?? {};
  if (a.title) yt.title = clean(a.title, 100);
  if (a.description) yt.description = clean(a.description, 4800);
  if (Array.isArray(a.tags)) yt.tags = a.tags.map((t) => clean(t, 40)).filter(Boolean).slice(0, 25);
  if (!clean(yt.title, 100)) throw new HttpError(400, 'A YouTube title is required');
  j.youtube = yt;
  j.publish = { state: 'requested', privacy, requestedAt: nowIso(), attempts: 0 };
  j.progress = null;
  return saveJob(env, j);
}
async function requestShort(env, j, a = {}) {
  await kv(env).delete('sv/youtube-auth-blocked');
  if (j.status !== 'ready') throw new HttpError(409, `Video is ${j.status}; it must be ready first`);
  if (j.short && ['requested', 'making', 'published'].includes(j.short.state)) throw new HttpError(409, `Short already ${j.short.state}${j.short.url ? ': ' + j.short.url : ''}`);
  const privacy = PRIVACY.includes(a.privacy) ? a.privacy : (j.publish?.privacy || 'public');
  // Public Shorts are uploaded now and set by YouTube to go live in the next Shorts slot (Thu 7 PM / Fri 6:30 PM / Sat 7:30 PM IST).
  const publishAt = privacy === 'public' && !a.now ? nextSlot('youtube_short', new Date()).toISOString() : null;
  j.short = { state: 'requested', privacy, publishAt, requestedAt: nowIso(), attempts: 0 };
  j.progress = null;
  return saveJob(env, j);
}
async function redoJob(env, j, a = {}) {
  if (['uploading', 'analyzing', 'rendering'].includes(j.status)) throw new HttpError(409, `Job is ${j.status}; wait until it finishes`);
  if (!j.audioBytes) throw new HttpError(409, 'No song uploaded for this job');
  const k = kv(env);
  for (let n = 1; n <= MAX_IMAGES; n++) await k.delete(`sv/img/${j.id}/${n}`);
  if (a.theme !== undefined) j.hint = clean(a.theme, 600);
  if (a.style) j.style = clean(a.style, 300);
  if (a.lyrics) j.lyrics = clean(a.lyrics, 20_000);
  const fix = clean(a.corrections, 1500);
  const areas = Array.isArray(a.areas) ? a.areas.map((x) => clean(x, 40)).filter(Boolean).slice(0, 8) : [];
  if (fix || areas.length) j.corrections = [...(j.corrections ?? []), { text: fix, areas, at: nowIso() }].slice(-5);
  if (a.lyric_shift !== undefined) { const sh = Number(a.lyric_shift); if (Number.isFinite(sh)) j.lyricShift = Math.max(-15, Math.min(15, Math.round(sh * 10) / 10)); }
  Object.assign(j, { status: 'queued', analysis: null, images: [], youtube: null, ticket: null, thumb: false, videoParts: null, videoPartsDone: [], videoPartBytes: {}, videoBytes: null,
    publish: null, short: null, attempts: 0, autoRetries: 0, error: null, leaseUntil: null, progress: null, autoApproved: false, queuedAt: nowIso(), imageCount: null, estCostUsd: null, estCostInr: null });
  return saveJob(env, j);
}
async function removeJob(env, j) {
  const k = kv(env);
  await k.delete(`sv/audio/${j.id}`);
  for (let n = 1; n <= MAX_PARTS; n++) await k.delete(`sv/video/${j.id}/${n}`);
  await k.delete(`sv/thumb/${j.id}`);
  for (let n = 1; n <= MAX_IMAGES; n++) { await k.delete(`sv/img/${j.id}/${n}`); await k.delete(`sv/own/${j.id}/${n}`); }
  await k.delete(jobKey(j.id));
  await k.put(INDEX, JSON.stringify((await index(env)).filter((x) => x !== j.id)));
}

/* ---------------- instant start (optional) ---------------- */
const CTX = new WeakMap();
const ctxOf = (request) => CTX.get(request);
function kick(env, ctx, workflow = 'songvideo.yml') {
  if (!env.GH_DISPATCH_TOKEN) return false;
  const repo = env.GH_REPO || 'Connect-Pranav/agentverse';
  const p = fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
    method: 'POST', body: JSON.stringify({ ref: 'main' }),
    headers: { authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'agentverse-worker', 'content-type': 'application/json' },
  }).then((r) => { if (!r.ok) console.error('dispatch failed', workflow, r.status); return r.ok; }).catch((e) => { console.error('dispatch error', workflow, e); return false; });
  if (ctx?.waitUntil) { ctx.waitUntil(p); return true; }
  return p;
}

/* ---------------- AGENTVERSE cloud brain (Cloudflare Workers AI, free tier) ---------------- */
// Free-plan text models, best first. Cloudflare retires models (e.g. llama-3.1-8b on 2026-05-30), so the chain
// skips any model that errors and remembers the last one that worked.
const BRAIN_MODELS = [
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/zai-org/glm-4.7-flash', '@cf/google/gemma-4-26b-a4b-it',
  '@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/qwen/qwen3-30b-a3b-fp8', '@cf/mistralai/mistral-small-3.1-24b-instruct',
  '@cf/meta/llama-3.1-8b-instruct-fp8', '@cf/meta/llama-3.2-3b-instruct',
];
const SMALL_FIRST = ['@cf/zai-org/glm-4.7-flash', '@cf/meta/llama-3.1-8b-instruct-fp8', '@cf/qwen/qwen3-30b-a3b-fp8'];
let BRAIN_OK = null;
function aiText(r) {
  if (typeof r === 'string') return r;
  if (typeof r?.response === 'string') return r.response;
  if (r?.response && typeof r.response === 'object') return JSON.stringify(r.response);
  const c = r?.choices?.[0]?.message?.content ?? r?.choices?.[0]?.text;
  if (typeof c === 'string') return c;
  if (typeof r?.output_text === 'string') return r.output_text;
  const o = r?.output?.flatMap?.((x) => x?.content ?? [])?.map?.((x) => x?.text ?? '')?.join('');
  return o || '';
}
async function pollinationsBrain(system, prompt, quick) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), quick ? 45e3 : 90e3);
  try {
    const r = await fetch('https://text.pollinations.ai/openai', { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', 'user-agent': 'agentverse-worker/1.0' },
      body: JSON.stringify({ model: 'openai', messages: [{ role: 'system', content: system || 'You are a helpful assistant. Reply with JSON only.' }, { role: 'user', content: prompt }], temperature: 0.7 }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    return aiText(j).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  } finally { clearTimeout(t); }
}
async function cloudBrain(env, a) {
  if (!env.AI) throw new HttpError(503, 'Cloud brain is not enabled on this Worker (AI binding missing)');
  const system = clean(a.system, 12_000), prompt = clean(a.prompt, 24_000);
  if (!prompt) throw new HttpError(400, 'prompt is required');
  // daily cap keeps it inside the free Workers AI allowance (no surprise spend)
  const cap = Number(env.BRAIN_DAILY_CALLS) > 0 ? Number(env.BRAIN_DAILY_CALLS) : 150;
  const key = `brain/usage/${new Date().toISOString().slice(0, 10)}`;
  const used = Number(await kv(env).get(key)) || 0;
  if (used >= cap) throw new HttpError(429, `Cloud brain daily limit reached (${cap} calls) — it resets at 05:30 IST`);
  await kv(env).put(key, String(used + 1), { expirationTtl: 3 * 86400 });
  const errs = [];
  // Free text brain first, so the Workers AI daily allowance (10k neurons) stays for song images.
  if (env.BRAIN_POLLINATIONS !== 'off') {
    try {
      const text = await pollinationsBrain(system, prompt, a.quick);
      if (text) return { text, model: 'pollinations-openai', used: used + 1, cap };
      errs.push('pollinations: empty');
    } catch (e) { errs.push(`pollinations: ${String(e?.message ?? e).slice(0, 80)}`); }
  }
  // Workers AI fallback: small models only, and a few calls a day, so images keep their budget.
  const waiCap = Number(env.BRAIN_WAI_CALLS) >= 0 && env.BRAIN_WAI_CALLS !== undefined ? Number(env.BRAIN_WAI_CALLS) : 25;
  const wkey = `brain/wai/${new Date().toISOString().slice(0, 10)}`;
  const wused = Number(await kv(env).get(wkey)) || 0;
  if (wused >= waiCap) throw new HttpError(429, `Cloud brain busy — free backup brain failed (${errs.join(' | ')}) and the Workers AI share for today (${waiCap}) is kept for song images. Resets at 05:30 IST`);
  await kv(env).put(wkey, String(wused + 1), { expirationTtl: 3 * 86400 });
  const order = [...new Set(SMALL_FIRST)];
  for (const model of order) {
    try {
      const r = await env.AI.run(model, { messages: [{ role: 'system', content: system || 'You are a helpful assistant. Reply with JSON only.' }, { role: 'user', content: prompt }], max_tokens: a.quick ? 700 : 1600, temperature: 0.7 });
      const text = aiText(r).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      if (text) { BRAIN_OK = model; return { text, model: model.replace('@cf/', ''), used: used + 1, cap }; }
      errs.push(`${model.split('/').pop()}: empty`);
    } catch (e) { errs.push(`${model.split('/').pop()}: ${String(e?.message ?? e).slice(0, 80)}`); }
  }
  throw new HttpError(502, `Cloud brain failed on every model — ${errs.slice(0, 4).join(' | ')}`);
}

/* ---------------- runner API ---------------- */
const runnerView = (j) => ({ id: j.id, title: j.title, hint: j.hint ?? '', style: j.style, lyrics: j.lyrics, credits: j.credits, audioMime: j.audioMime, analysis: j.analysis ?? null, youtube: j.youtube ?? null, attempts: j.attempts, publish: j.publish ?? null, videoBytes: j.videoBytes ?? null, thumb: Boolean(j.thumb), short: j.short ?? null, corrections: j.corrections ?? [], lyricShift: j.lyricShift ?? 0, ownImages: j.own ?? [] });
async function claim(env) {
  const now = Date.now();
  for (const id of await index(env)) {
    const j = await kv(env).get(jobKey(id), 'json');
    if (!j) continue;
    const stale = ['analyzing', 'rendering'].includes(j.status) && !(j.leaseUntil && Date.parse(j.leaseUntil) > now);
    // jobs that failed only because a free daily AI allowance ran out are retried automatically
    if (quotaRetry(j)) {
      Object.assign(j, { status: j.analysis ? 'approved' : 'queued', attempts: 0, autoRetries: (j.autoRetries ?? 0) + (QUOTA_RE.test(j.error || '') ? 0 : 1) });
    }
    if (j.status === 'queued' || (stale && j.status === 'analyzing')) {
      Object.assign(j, { status: 'analyzing', leaseUntil: isoIn(LEASE_MS), attempts: (j.attempts ?? 0) + 1 });
      await saveJob(env, j);
      return { job: runnerView(j), stage: 'analyze' };
    }
    if (j.status === 'approved' || (stale && j.status === 'rendering')) {
      Object.assign(j, { status: 'rendering', leaseUntil: isoIn(LEASE_MS), attempts: (j.attempts ?? 0) + 1 });
      await saveJob(env, j);
      return { job: runnerView(j), stage: 'render' };
    }
    const p = j.publish;
    if (j.status === 'ready' && p && (p.state === 'requested' || (p.state === 'publishing' && !(p.leaseUntil && Date.parse(p.leaseUntil) > now)))) {
      Object.assign(p, { state: 'publishing', leaseUntil: isoIn(LEASE_MS), attempts: (p.attempts ?? 0) + 1 });
      await saveJob(env, j);
      return { job: runnerView(j), stage: 'publish' };
    }
    const sh = j.short;
    if (j.status === 'ready' && sh && (sh.state === 'requested' || (sh.state === 'making' && !(sh.leaseUntil && Date.parse(sh.leaseUntil) > now)))) {
      Object.assign(sh, { state: 'making', leaseUntil: isoIn(LEASE_MS), attempts: (sh.attempts ?? 0) + 1 });
      await saveJob(env, j);
      return { job: runnerView(j), stage: 'short' };
    }
  }
  return { job: null };
}
async function saveAnalysis(env, j, a) {
  if (j.status !== 'analyzing') throw new HttpError(409, `Job is ${j.status}, not analyzing`);
  const scenes = Array.isArray(a?.scenes) ? a.scenes.slice(0, MAX_IMAGES) : [];
  if (!scenes.length) throw new HttpError(400, 'analysis.scenes must list at least one scene');
  for (const s of scenes) if (!(Number(s.end) > Number(s.start)) || !clean(s.image_prompt, 1500)) throw new HttpError(400, 'every scene needs start < end and an image_prompt');
  j.analysis = {
    styleLock: clean(a.style_lock, 700), characters: clean(a.characters, 700),
    durationS: Number(a.durationS) || null, mood: clean(a.mood, 200), theme: clean(a.theme, 500), language: clean(a.language, 40),
    scenes: scenes.map((s) => ({ start: Number(s.start), end: Number(s.end), summary: clean(s.summary, 300), image_prompt: clean(s.image_prompt, 1500), ...(Number.isInteger(Number(s.own)) && Number(s.own) > 0 ? { own: Number(s.own) } : {}) })),
    lyrics_lines: (Array.isArray(a.lyrics_lines) ? a.lyrics_lines.slice(0, 400) : []).map((l) => ({ start: Number(l.start) || 0, end: Number(l.end) || 0, text: clean(l.text, 200) })).filter((l) => l.text && l.end > l.start),
  };
  const yt = a.youtube ?? {};
  j.youtube = { title: clean(yt.title, 100) || j.title, description: clean(yt.description, 4800), tags: (Array.isArray(yt.tags) ? yt.tags : []).map((t) => clean(t, 40)).filter(Boolean).slice(0, 25) };
  if (!j.title) j.title = j.youtube.title;
  j.analysis.imageEngine = ['cloudflare', 'gemini', 'gemini-free', 'openai', 'owner'].includes(a.image_engine) ? a.image_engine : 'gemini';
  j.analysis.source = clean(a.source, 60) || null;
  const per = ['cloudflare', 'gemini-free', 'owner'].includes(j.analysis.imageEngine) ? 0 : (Number(env.SONGVIDEO_IMAGE_USD) > 0 ? Number(env.SONGVIDEO_IMAGE_USD) : 0.067);
  j.imageCount = scenes.length;
  j.estCostUsd = Math.round(scenes.length * per * 1000) / 1000;
  j.estCostInr = Number(env.INR_PER_USD) > 0 ? Math.round(j.estCostUsd * Number(env.INR_PER_USD)) : null;
  // free images (Cloudflare) need no spend approval → straight to the video; paid images wait for the owner
  if (j.estCostUsd === 0) Object.assign(j, { status: 'approved', decidedAt: nowIso(), autoApproved: true, attempts: 0, leaseUntil: null, error: null, progress: null });
  else Object.assign(j, { status: 'needs_approval', leaseUntil: null, error: null, progress: null });
  return saveJob(env, j);
}
async function putVideoPart(env, j, { body, length, part, parts, meta }) {
  if (j.status !== 'rendering') throw new HttpError(409, `Job is ${j.status}, not rendering`);
  const n = Number(part), total = Number(parts);
  if (!(Number.isInteger(n) && Number.isInteger(total) && n >= 1 && n <= total && total <= MAX_PARTS)) throw new HttpError(400, `part/parts must be integers, 1 ≤ part ≤ parts ≤ ${MAX_PARTS}`);
  if (!(length > 0)) throw new HttpError(411, 'content-length is required');
  if (length > MAX_PART) throw new HttpError(413, 'Each part must be ≤ 24 MB');
  // parts may arrive in parallel: each part carries its own size, and completeness is checked from storage,
  // not from the job record (which parallel requests could overwrite)
  await kv(env).put(`sv/video/${j.id}/${n}`, body, { metadata: { bytes: length } });
  if (n !== total) return j;
  const fresh = await jobOf(env, j.id);
  const sizes = {};
  for (let k = 1; k <= total; k++) {
    const o = await kv(env).getWithMetadata(`sv/video/${j.id}/${k}`, 'stream');
    if (!o?.value) throw new HttpError(409, `part ${k} of ${total} is missing — send it, then send part ${total} again`);
    if (o.value.cancel) await o.value.cancel().catch(() => {});
    sizes[k] = Number(o.metadata?.bytes) || (k === n ? length : 0);
  }
  Object.assign(fresh, { videoParts: total, videoPartsDone: Object.keys(sizes).map(Number), videoPartBytes: sizes,
    videoBytes: Object.values(sizes).reduce((x, y) => x + y, 0), videoMeta: meta ?? null, costUsd: Number(meta?.imageCostUsd) || null,
    ticket: hex(16), status: 'ready', leaseUntil: null, error: null, progress: null });
  return saveJob(env, fresh);
}
async function saveProgress(env, j, a) {
  j.progress = { stage: clean(a.stage, 20), step: clean(a.step, 120), done: Number(a.done) || 0, total: Number(a.total) || 0, eta_s: Math.max(0, Math.round(Number(a.eta_s) || 0)), at: nowIso() };
  return saveJob(env, j);
}
async function markPublished(env, j, a) {
  if (!j.publish || j.publish.state !== 'publishing') throw new HttpError(409, 'Not publishing');
  const id = clean(a.video_id, 20);
  if (!/^[\w-]{6,20}$/.test(id)) throw new HttpError(400, 'video_id is required');
  await ytAuthRecovered(env);
  Object.assign(j.publish, { state: 'published', videoId: id, url: `https://youtu.be/${id}`, privacyEffective: clean(a.privacy, 20) || j.publish.privacy, leaseUntil: null, error: null, at: nowIso() });
  j.progress = null;
  return saveJob(env, j);
}
async function markShort(env, j, a) {
  if (!j.short || j.short.state !== 'making') throw new HttpError(409, 'No Short being made');
  const id = clean(a.video_id, 20);
  if (!/^[\w-]{6,20}$/.test(id)) throw new HttpError(400, 'video_id is required');
  Object.assign(j.short, { state: 'published', videoId: id, url: `https://youtube.com/shorts/${id}`, leaseUntil: null, error: null, at: nowIso() });
  j.progress = null;
  return saveJob(env, j);
}
// A run just proved the YouTube login works again (the owner renewed YT_REFRESH_TOKEN): lift the block and
// re-arm the posts it paused, so nobody has to find and tap Retry. Scheduled posts go back to their schedule
// (posted at once if the time has passed, as the owner asked); posts the owner had requested by hand are requested again.
async function ytAuthRecovered(env) {
  const k = kv(env);
  if (!(await k.get('sv/youtube-auth-blocked'))) return 0;
  await k.delete('sv/youtube-auth-blocked');
  let n = 0;
  for (const id of (await index(env)).slice(0, 80)) {
    const j = await k.get(jobKey(id), 'json');
    if (!j) continue;
    let changed = false;
    if (j.publish?.state === 'blocked') {
      j.publish = j.schedule?.auto ? null : { state: 'requested', privacy: j.publish.privacy || 'public', requestedAt: nowIso(), attempts: 0 };
      changed = true;
    }
    if (j.short?.state === 'blocked') { Object.assign(j.short, { state: 'requested', error: null, attempts: 0, leaseUntil: null }); changed = true; }
    if (changed) { await saveJob(env, j); n++; }
  }
  return n;
}
// An expired / revoked YouTube login cannot fix itself by retrying: stop and say so, instead of looping.
const YT_AUTH_ERR = /invalid_grant|login expired|unauthorized_client|invalid_client|Token has been expired or revoked/i;
async function failJob(env, j, error, stage) {
  if (j.status === 'ready' && YT_AUTH_ERR.test(String(error || '')) && (j.publish?.state === 'publishing' || j.short?.state === 'making')) {
    const target = j.publish?.state === 'publishing' ? j.publish : j.short;
    Object.assign(target, { state: 'blocked', error: clean(error, 1000), blockedAt: nowIso(), leaseUntil: null });
    j.progress = null;
    await kv(env).put('sv/youtube-auth-blocked', JSON.stringify({ at: nowIso(), error: clean(error, 300) }), { expirationTtl: 30 * 86400 });
    return saveJob(env, j);
  }
  if (j.status === 'ready' && j.short?.state === 'making' && (stage === 'short' || j.publish?.state !== 'publishing')) {
    j.short.state = (j.short.attempts ?? 0) >= MAX_ATTEMPTS ? 'failed' : 'requested';
    j.short.error = clean(error, 1000) || 'unknown error';
    j.short.leaseUntil = null;
    j.progress = null;
    return saveJob(env, j);
  }
  if (j.status === 'ready' && j.publish?.state === 'publishing') {
    j.publish.state = (j.publish.attempts ?? 0) >= MAX_ATTEMPTS ? 'failed' : 'requested';
    j.publish.error = clean(error, 1000) || 'unknown error';
    j.publish.leaseUntil = null;
    j.progress = null;
    return saveJob(env, j);
  }
  if (!['analyzing', 'rendering'].includes(j.status)) return j;
  const back = j.status === 'analyzing' ? 'queued' : 'approved';
  j.status = (j.attempts ?? 0) >= MAX_ATTEMPTS ? 'failed' : back;
  j.error = clean(error, 1000) || 'unknown error';
  j.leaseUntil = null;
  j.progress = null;
  if (j.status === 'failed') j.uploadTicket = j.uploadTicket || hex(16);
  return saveJob(env, j);
}

/* ---------------- Music Director (SURVERSE musical DNA) ---------------- */
// Single source of truth: the static asset /music/MUSIC_DIRECTOR.md (also shown on the dashboard's MD page).
export const MUSIC_DIRECTOR_PATH = '/music/MUSIC_DIRECTOR.md';
export function parseMusicDirector(md, section) {
  const text = String(md || '');
  const version = (text.match(/\|\s*Version\s*\|\s*\**([0-9][0-9.]*)/i) || [])[1] || null;
  const updated = (text.match(/\|\s*Date\s*\|\s*([0-9]{4}-[0-9]{2}-[0-9]{2})/) || [])[1] || null;
  const parts = text.split(/\n(?=## )/);
  const sections = parts.slice(1).map((p) => p.split('\n')[0].replace(/^##\s*/, '').trim());
  let markdown = text;
  if (section) {
    const q = String(section).toLowerCase();
    const hit = parts.slice(1).filter((p) => p.split('\n')[0].toLowerCase().includes(q));
    if (!hit.length) throw Object.assign(new Error(`No Music Director section matches "${section}". Sections: ${sections.join(' | ')}`), { rpc: -32602 });
    markdown = hit.join('\n');
  }
  return { version, updated, sections, markdown };
}
// MD composer brain: free providers first (Gemini/Groq preferred for Hindi lyrics), cloud brain as fallback.
// Song prompts are ~10K characters: too big for the free Pollinations brain (402/413 above ~5K), so without a
// Gemini/Groq key the composer uses Workers AI's large free models directly (~900 of the 10K daily neurons per song).
const COMPOSER_WAI = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/google/gemma-4-26b-a4b-it', '@cf/qwen/qwen3-30b-a3b-fp8', '@cf/mistralai/mistral-small-3.1-24b-instruct'];
async function composerWorkersAi(env, system, prompt) {
  if (!env.AI) throw new HttpError(503, 'No composer brain: set GROQ_API_KEY or GEMINI_API_KEY on the Worker, or enable Workers AI');
  const key = `md/wai/${new Date().toISOString().slice(0, 10)}`;
  const used = Number(await kv(env).get(key)) || 0;
  const cap = Number(env.MD_WAI_DAILY_CALLS) > 0 ? Number(env.MD_WAI_DAILY_CALLS) : 15;
  if (used >= cap) throw new HttpError(429, `Composer brain daily limit reached (${cap} calls, ~${cap / 3} songs) — resets 05:30 IST. Add a free GROQ_API_KEY to the Worker for more.`);
  await kv(env).put(key, String(used + 1), { expirationTtl: 3 * 86400 });
  const errs = [];
  for (const model of COMPOSER_WAI) {
    try {
      const base = { messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], max_tokens: 3500, temperature: 0.75 };
      let r;
      try { r = await env.AI.run(model, { ...base, response_format: { type: 'json_object' } }); } // JSON mode where the model supports it
      catch (e) { r = await env.AI.run(model, base); }
      const text = aiText(r).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      if (text) return { text, provider: 'workers_ai', model: model.replace('@cf/', '') };
      errs.push(`${model.split('/').pop()}: empty`);
    } catch (e) { errs.push(`${model.split('/').pop()}: ${String(e?.message ?? e).slice(0, 80)}`); }
  }
  throw new HttpError(502, `Composer brain failed on every Workers AI model — ${errs.join(' | ')}`);
}
// Owner can paste a free Google AI Studio key in MD (stored in KV, never returned) for much better Hindi lyrics.
const MD_GEMINI = 'md/gemini-key';
async function composerBrain(env) {
  const saved = env.GEMINI_API_KEY ? null : await kv(env).get(MD_GEMINI);
  const e2 = saved ? { ...env, GEMINI_API_KEY: saved } : env;
  const prefer = e2.GEMINI_API_KEY ? 'gemini' : e2.GROQ_API_KEY ? 'groq' : null;
  return { env: e2, prefer, source: env.GEMINI_API_KEY ? 'worker_secret' : saved ? 'saved_in_md' : env.GROQ_API_KEY ? 'groq_secret' : null };
}
function composerAi(env) {
  return async (system, prompt) => {
    const b = await composerBrain(env);
    if (b.prefer) {
      try { return await gateway.call(kv(env), b.env, { system, prompt, max: 4000, prefer: b.prefer }, {}); }
      catch (e) { console.error('composer brain fallback', String(e?.message ?? e).slice(0, 200)); }
    }
    return composerWorkersAi(env, system, prompt);
  };
}
const musicOwnerView = async (env) => {
  const k = kv(env); const r = await composer.getResearch(k);
  return { research: r ? { at: r.at, via: r.via, ok: r.ok, sources: r.sources, errors: r.errors, own: r.own ? { title: r.own.title, subscribers: r.own.subscribers, videos: r.own.videos, top: r.own.uploads.slice(0, 6) } : null,
    chart: (r.chart || []).slice(0, 10), niches: r.niches, signals: r.signals, filtered: r.filtered || null, focus: r.focus || 'all' } : null,
    songs: (await composer.list(k, 40)).map(composer.compact), settings: await composer.settings(k), options: { deities: composer.DEITIES, bhakti_moods: composer.BHAKTI_MOODS },
    brain: await composerBrain(env).then((b) => ({ primary: b.prefer || 'workers_ai', key_source: b.source, fallback: 'workers_ai llama-3.3-70b' })) };
};
async function musicDirector(env, request, section) {
  if (!env.ASSETS) throw new Error('Music Director document unavailable: ASSETS binding missing');
  const origin = new URL(request.url).origin;
  const r = await env.ASSETS.fetch(new Request(origin + MUSIC_DIRECTOR_PATH));
  if (!r.ok) throw new Error(`Music Director document unavailable (HTTP ${r.status})`);
  return { ...parseMusicDirector(await r.text(), section), url: origin + MUSIC_DIRECTOR_PATH };
}

/* ---------------- MCP ---------------- */
const TOOLS = [
  { name: 'create_song_job', title: 'Create song job', description: 'Start a Sunverse music video from a song. Returns job_id and an upload_url: open it to upload the MP3 (or call import_song_from_url). Credits default to Lyrics: COCO, Singer: KoBhit.',
    inputSchema: { type: 'object', properties: { title: { type: 'string', description: 'Song title' }, theme: { type: 'string', description: 'Optional story/theme hint, e.g. "Ramayana — Angad challenges Ravana"' }, lyrics: { type: 'string', description: 'Optional lyrics in English/Roman letters — improves caption timing' }, style: { type: 'string', description: 'Visual style for the images' }, lyricist: { type: 'string' }, singer: { type: 'string' } }, additionalProperties: false } },
  { name: 'import_song_from_url', title: 'Import song from link', description: 'Download the song for a job from a public https link (Google Drive "anyone with the link", Dropbox, direct MP3).',
    inputSchema: { type: 'object', properties: { job_id: { type: 'string' }, url: { type: 'string' } }, required: ['job_id', 'url'], additionalProperties: false } },
  { name: 'list_song_jobs', title: 'List song jobs', description: 'List recent song jobs with their status.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'get_song_job', title: 'Get song job', description: 'Status, plan (mood/theme/scenes), estimated image cost, and — when ready — the MP4 link, thumbnail and YouTube title/description/tags.',
    inputSchema: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'], additionalProperties: false } },
  { name: 'approve_song_job', title: 'Approve image cost', description: 'Owner approval: spend the estimated cost on Gemini images and render the video. Only call after the owner explicitly says yes.',
    inputSchema: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'], additionalProperties: false }, annotations: { destructiveHint: false, idempotentHint: true } },
  { name: 'reject_song_job', title: 'Reject plan', description: 'Owner says no to the plan; nothing is spent.', inputSchema: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'], additionalProperties: false } },
  { name: 'get_youtube_metadata', title: 'YouTube title & description', description: 'Ready-to-paste YouTube title, description and tags for a job.', inputSchema: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'], additionalProperties: false } },
  { name: 'publish_to_youtube', title: 'Post video to YouTube', description: 'Owner approval to post the finished video on the Sunverse YouTube channel with its title, description, tags and thumbnail. Only call after the owner explicitly says to post. privacy: public (default), unlisted or private. Optional title/description/tags override the generated ones.',
    inputSchema: { type: 'object', properties: { job_id: { type: 'string' }, privacy: { type: 'string', enum: PRIVACY }, title: { type: 'string' }, description: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }, required: ['job_id'], additionalProperties: false }, annotations: { destructiveHint: false, openWorldHint: true } },
  { name: 'make_youtube_short', title: 'Make & post a YouTube Short', description: 'Owner approval to cut a ~40 s vertical Short (chorus) from a finished song video and post it on the Sunverse channel, linking to the full song. Only call after the owner says yes.',
    inputSchema: { type: 'object', properties: { job_id: { type: 'string' }, privacy: { type: 'string', enum: PRIVACY } }, required: ['job_id'], additionalProperties: false }, annotations: { destructiveHint: false, openWorldHint: true } },
  { name: 'redo_song_job', title: 'Redo a song video', description: 'Make the video again from the same MP3 with a new theme / story hint, style or lyrics (e.g. theme: "Ramayana — Angad challenges Ravana in his court"). Clears the old plan, images and video.',
    inputSchema: { type: 'object', properties: { job_id: { type: 'string' }, theme: { type: 'string' }, style: { type: 'string' }, lyrics: { type: 'string' } }, required: ['job_id'], additionalProperties: false } },
  { name: 'get_music_director', title: 'SURVERSE Music Director (musical DNA)', description: 'The SURVERSE Music Director document: permanent musical identity — pillars, genre boundaries, BPM ranges, keys/ragas, signature instruments, textures, KoBhit vocal identity, COCO lyric rules, structures, mix/master targets, recognisability markers, Shorts standard and what to avoid. Read it before planning, writing or judging any Sunverse song. Optional section: a heading word to return only matching sections (e.g. "BPM", "Vocal", "Shorts").',
    inputSchema: { type: 'object', properties: { section: { type: 'string', description: 'Optional heading filter, e.g. "BPM", "Shorts", "avoid"' } }, additionalProperties: false }, annotations: { readOnlyHint: true, idempotentHint: true } },
  { name: 'research_music_trends', title: 'MD: research music trends', description: 'Music Director research: reads real YouTube data (India music chart, last-21-day top songs in SURVERSE niches: mythic epic, Hindi romance/sad, Haryanvi/desi hip-hop, plus the channel\'s own uploads) and stores it. Returns sources, errors and the ranked lists. Uses the connected Sunverse YouTube login (free quota).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: true } },
  { name: 'compose_song', title: 'MD: compose a new SURVERSE song', description: 'Music Director composes an ORIGINAL new song that matches SURVERSE style and current trends: concept, why-now with real trend numbers, BPM/key/instruments/vocal/structure spec, Roman-script lyrics with Suno tags, Suno style prompt, exclusions, variants, best part for a Short, plus code quality checks. Saved as a draft for the owner. Current owner focus: Bhagwan & Mata devotional songs only (other pillars paused; set via MD settings focus). pillar: auto (default), A epic, B romance, C lab. theme, mood, deity: optional.',
    inputSchema: { type: 'object', properties: { pillar: { type: 'string', enum: ['auto', 'A', 'B', 'C'] }, theme: { type: 'string', description: 'Song theme / story the song must be about' }, mood: { type: 'string', description: 'Mood the whole song must carry, e.g. Bhakti / devotional, Veer / powerful' }, deity: { type: 'string', description: 'Bhagwan or Mata the song is about, e.g. Mahadev, Durga Maa' }, idea: { type: 'string', description: 'Any extra note' } }, additionalProperties: false }, annotations: { readOnlyHint: false, openWorldHint: true } },
  { name: 'list_composed_songs', title: 'MD: list composed songs', description: 'Songs the Music Director composed, newest first, with status and checks.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'get_composed_song', title: 'MD: get a composed song', description: 'Full song sheet: spec, lyrics, Suno style/exclude/variants, trend basis and checks.', inputSchema: { type: 'object', properties: { song_id: { type: 'string' } }, required: ['song_id'], additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'decide_composed_song', title: 'MD: approve / reject a song', description: 'Owner decision on a composed song: approve, reject, produced (made in Suno) or delete. Only call after the owner says so.', inputSchema: { type: 'object', properties: { song_id: { type: 'string' }, action: { type: 'string', enum: ['approve', 'reject', 'produced', 'delete'] } }, required: ['song_id', 'action'], additionalProperties: false } },
  { name: 'get_growth_report', title: 'Sunverse growth report', description: 'YouTube channel stats, subscriber change, newest public subscribers, and AI comment replies (posted and waiting for approval).', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'decide_comment_reply', title: 'Approve or skip a comment reply', description: 'Owner decision on an AI reply waiting for approval. action approve (optionally with edited reply text) or reject. Only call after the owner decides.',
    inputSchema: { type: 'object', properties: { comment_id: { type: 'string' }, action: { type: 'string', enum: ['approve', 'reject'] }, reply: { type: 'string' } }, required: ['comment_id', 'action'], additionalProperties: false } },
  { name: 'set_auto_replies', title: 'Auto-send simple replies', description: 'Turn automatic sending of simple comment replies (thanks, greetings, praise) on or off. Other replies always wait for approval.', inputSchema: { type: 'object', properties: { on: { type: 'boolean' } }, required: ['on'], additionalProperties: false } },
  { name: 'get_foliocraft_leads', title: 'Foliocraft leads (CRM)', description: 'Lead pipeline for Foliocraft: name, email, phone, company, industry, score, intent, persona, stage, email draft, replies inbox and A/B results.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'decide_lead', title: 'Approve / skip / edit a lead', description: 'Owner decision on a lead. approve = the outreach agent emails it automatically from Gmail (daily cap, unsubscribe line, one follow-up). Only call after the owner says so.',
    inputSchema: { type: 'object', properties: { lead_id: { type: 'string' }, action: { type: 'string', enum: ['approve', 'skip', 'edit', 'won', 'lost', 'unsubscribe'] }, subject: { type: 'string' }, body: { type: 'string' } }, required: ['lead_id', 'action'], additionalProperties: false } },
  { name: 'delete_song_job', title: 'Delete song job', description: 'Delete a job and its files.', inputSchema: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'], additionalProperties: false }, annotations: { destructiveHint: true } },
  // PRANAV SIGNAL & Linkedin_Post_Generator MCP tools
  { name: 'linkedin_post_generator_run', title: 'Run Linkedin_Post_Generator Pipeline', description: 'Execute the full automated Linkedin_Post_Generator pipeline: topic discovery, research, STAR/SBI, copy, Canva design, quality check, and Telegram approval.', inputSchema: { type: 'object', properties: { topic_id: { type: 'string' }, archetype: { type: 'string', enum: ['big_ipos_watchlist', 'indian_startups_tier_list', 'revenue_leakage_matrix'] }, force: { type: 'boolean' } }, additionalProperties: false } },
  { name: 'linkedin_profile_audit', title: 'Audit LinkedIn profile & pillars', description: 'Analyze Pranav Kumar\'s LinkedIn profile positioning, pillar coverage, and content consistency.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'benchmark_profiles_refresh', title: 'Refresh benchmark profiles', description: 'Refresh or add leading operator profiles in RevOps, GTM, and AI for Business.', inputSchema: { type: 'object', properties: { profiles: { type: 'array', items: { type: 'object' } } }, additionalProperties: false } },
  { name: 'benchmark_patterns_analyse', title: 'Analyze benchmark patterns', description: 'Extract recurring hook patterns, structural formulas, and dwell-time mechanics from top voices.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'global_ai_market_scan', title: 'Scan global AI & enterprise news', description: 'Scan credible developments in enterprise tech, B2B AI, GTM, and commercial operations.', inputSchema: { type: 'object', properties: { news: { type: 'array', items: { type: 'object' } } }, additionalProperties: false } },
  { name: 'daily_signal_rank', title: 'Rank daily signals', description: 'Score candidate topics by relevance, freshness, business impact, and discussion potential.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'pranav_pov_generate', title: 'Generate Pranav operator POV', description: 'Synthesize Pranav Kumar\'s commercial operator perspective (high-velocity commercial businesses, scaleups, and digital marketplaces lens).', inputSchema: { type: 'object', properties: { topic_id: { type: 'string' } }, additionalProperties: false } },
  { name: 'linkedin_post_draft', title: 'Draft LinkedIn post', description: 'Draft an original daily LinkedIn post with hook, analysis, operator POV, framework, and discussion question.', inputSchema: { type: 'object', properties: { topic_id: { type: 'string' } }, additionalProperties: false } },
  { name: 'linkedin_visual_create', title: 'Create LinkedIn visual asset', description: 'Generate the post visual in the Business Intelligence Editorial design system: 1200x1500 (4:5), built only from the case sourced fields.', inputSchema: { type: 'object', properties: { draft_id: { type: 'string' } }, additionalProperties: false } },
  { name: 'linkedin_post_quality_check', title: 'Run post quality check', description: 'Run factuality, originality, character count, anti-pattern, and brand voice quality checks.', inputSchema: { type: 'object', properties: { draft_id: { type: 'string' } }, additionalProperties: false } },
  { name: 'linkedin_post_submit_approval', title: 'Submit post for human approval', description: 'Submit draft post and visual to AgentVerse approval queue and send instant Telegram bot alert.', inputSchema: { type: 'object', properties: { draft_id: { type: 'string' } }, additionalProperties: false } },
  { name: 'linkedin_post_publish', title: 'Publish or package LinkedIn post', description: 'Publish approved post via official LinkedIn API or package for 1-click manual publishing.', inputSchema: { type: 'object', properties: { draft_id: { type: 'string' }, mode: { type: 'string', enum: ['api', 'manual', 'draft_only'] } }, additionalProperties: false } },
  { name: 'linkedin_post_performance', title: 'Track post performance', description: 'Track impressions, reactions, comments, reposts, and audience demographics.', inputSchema: { type: 'object', properties: { post_id: { type: 'string' } }, additionalProperties: false } },
  { name: 'linkedin_content_memory_update', title: 'Update LinkedIn content memory', description: 'Update strategic positioning rules, operator notes, or additional content pillars.', inputSchema: { type: 'object', properties: { note: { type: 'string' }, addPillars: { type: 'array', items: { type: 'object' } } }, additionalProperties: false } },
];
async function callTool(env, request, name, a = {}) {
  const v = (j) => view(env, request, j);
  switch (name) {
    case 'create_song_job': { const j = await createJob(env, a); return { ...v(j), next: 'Open upload_url and upload the MP3 (max 24 MB), or call import_song_from_url.' }; }
    case 'import_song_from_url': { const j = await importFromUrl(env, await jobOf(env, a.job_id), a.url); kick(env, ctxOf(request)); return v(j); }
    case 'list_song_jobs': {
      const out = [];
      for (const id of (await index(env)).slice(0, 30)) { const j = await kv(env).get(jobKey(id), 'json'); if (j) out.push({ job_id: j.id, title: j.title, status: j.status, status_text: STATUS_TEXT[j.status], updated_at: j.updatedAt }); }
      return { jobs: out };
    }
    case 'get_song_job': return v(await jobOf(env, a.job_id));
    case 'approve_song_job': return { ...v(await decide(env, await jobOf(env, a.job_id), 'approve')), started: kick(env, ctxOf(request)), next: 'Images and video are being made; check get_song_job in ~15–30 minutes.' };
    case 'reject_song_job': return v(await decide(env, await jobOf(env, a.job_id), 'reject'));
    case 'get_youtube_metadata': { const j = await jobOf(env, a.job_id); if (!j.youtube) throw new HttpError(409, 'No metadata yet — the song has not been analysed'); return { ...j.youtube, upload_page: 'https://www.youtube.com/upload' }; }
    case 'publish_to_youtube': { const j = await requestPublish(env, await jobOf(env, a.job_id), a); kick(env, ctxOf(request)); return { ...v(j), next: 'The renderer uploads it to YouTube (a few minutes). Check get_song_job for the link.' }; }
    case 'make_youtube_short': { const j = await requestShort(env, await jobOf(env, a.job_id), a); kick(env, ctxOf(request)); return { ...v(j), next: 'The renderer cuts and posts the Short (a few minutes after it starts).' }; }
    case 'redo_song_job': { const j = await redoJob(env, await jobOf(env, a.job_id), a); kick(env, ctxOf(request)); return { ...v(j), next: 'Queued again with the new theme.' }; }
    case 'get_music_director': return musicDirector(env, request, a.section);
    case 'research_music_trends': return composer.research(kv(env), env);
    case 'compose_song': return composer.compose(kv(env), env, { pillar: a.pillar || 'auto', idea: a.idea || '', theme: a.theme || '', mood: a.mood || '', deity: a.deity || '' }, { ai: composerAi(env) });
    case 'list_composed_songs': return { songs: (await composer.list(kv(env), 60)).map(composer.compact) };
    case 'get_composed_song': return composer.get(kv(env), a.song_id);
    case 'decide_composed_song': return composer.decide(kv(env), a.song_id, a.action);
    case 'get_growth_report': return growth.ownerView(await growth.load(kv(env)));
    case 'decide_comment_reply': return growth.ownerView(await growth.decideReply(kv(env), a.comment_id, { action: a.action, draft: a.reply }));
    case 'set_auto_replies': return growth.ownerView(await growth.setSettings(kv(env), { autoSimple: Boolean(a.on) }));
    case 'get_foliocraft_leads': return crm.ownerView(await crm.load(kv(env)), 60);
    case 'decide_lead': return crm.ownerView(await crm.decide(kv(env), a.lead_id, a), 60);
    case 'delete_song_job': { const j = await jobOf(env, a.job_id); await removeJob(env, j); return { deleted: j.id }; }
    // PRANAV SIGNAL & Linkedin_Post_Generator tool handlers
    case 'linkedin_post_generator_run': return signal.runLinkedinPostGenerator(kv(env), env, a);
    case 'linkedin_profile_audit': return signal.auditProfile(kv(env));
    case 'benchmark_profiles_refresh': return signal.refreshBenchmarks(kv(env), a.profiles);
    case 'benchmark_patterns_analyse': return signal.analyseBenchmarkPatterns(kv(env));
    case 'global_ai_market_scan': return signal.scanGlobalAiMarket(kv(env), a.news);
    case 'daily_signal_rank': return signal.rankDailySignal(kv(env));
    case 'pranav_pov_generate': return signal.generatePranavPov(kv(env), a.topic_id);
    case 'linkedin_post_draft': return signal.draftLinkedInPost(kv(env), a.topic_id);
    case 'linkedin_visual_create': return signal.createLinkedInVisual(kv(env), a.draft_id);
    case 'linkedin_post_quality_check': return signal.checkPostQuality(kv(env), a.draft_id);
    case 'linkedin_post_submit_approval': return signal.submitForApproval(kv(env), env, a.draft_id);
    case 'linkedin_post_publish': return signal.publishLinkedInPost(kv(env), env, a.draft_id, a);
    case 'linkedin_post_performance': return signal.getPostPerformance(kv(env), a.post_id);
    case 'linkedin_content_memory_update': return signal.updateContentMemory(kv(env), a);
    default: throw Object.assign(new Error(`Unknown tool: ${name}`), { rpc: -32602 });
  }
}
async function mcp(request, env) {
  if (request.method === 'GET') return new Response('SSE stream not offered; use POST', { status: 405, headers: { allow: 'POST' } });
  if (request.method === 'DELETE') return new Response(null, { status: 204 });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
  let msg;
  try { msg = await request.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
  const batch = Array.isArray(msg) ? msg : [msg];
  const out = [];
  for (const m of batch) {
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') { out.push({ jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Invalid Request' } }); continue; }
    if (m.id === undefined || m.id === null) continue; // notification (e.g. notifications/initialized)
    const ok = (result) => out.push({ jsonrpc: '2.0', id: m.id, result });
    const err = (code, message) => out.push({ jsonrpc: '2.0', id: m.id, error: { code, message } });
    try {
      if (m.method === 'initialize') {
        const want = m.params?.protocolVersion;
        ok({ protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0], capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false } }, serverInfo: { name: 'agentverse-sunverse', title: 'AGENTVERSE · SUNVERSE & PRANAV SIGNAL MCP', version: VERSION },
          instructions: 'Turns a Sunverse song into a finished music video and powers PRANAV SIGNAL autonomous LinkedIn Growth Studio. Always ask the owner before publishing or spending money.' });
      } else if (m.method === 'ping') ok({});
      else if (m.method === 'tools/list') ok({ tools: TOOLS });
      else if (m.method === 'tools/call') {
        const name = m.params?.name;
        if (!TOOLS.some((t) => t.name === name)) { err(-32602, `Unknown tool: ${name}`); continue; }
        try {
          const r = await callTool(env, request, name, m.params?.arguments ?? {});
          ok({ content: [{ type: 'text', text: JSON.stringify(r, null, 2) }], structuredContent: r, isError: false });
        } catch (e) {
          ok({ content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true });
        }
      } else if (m.method === 'resources/list') {
        ok({ resources: await signal.getResourcesList() });
      } else if (m.method === 'resources/read') {
        const uri = m.params?.uri;
        if (!uri) { err(-32602, 'uri is required'); continue; }
        try {
          const content = await signal.readResource(kv(env), uri);
          ok({ contents: [content] });
        } catch (e) {
          err(-32602, e.message);
        }
      } else if (m.method === 'prompts/list') ok({ prompts: [] });
      else err(-32601, `Method not found: ${m.method}`);
    } catch (e) {
      err(-32603, `Internal error: ${String(e?.message ?? e).slice(0, 200)}`);
    }
  }
  if (!out.length) return new Response(null, { status: 202 });
  return json(Array.isArray(msg) ? out : out[0]);
}

/* ---------------- upload page ---------------- */
function uploadPage(j) {
  const t = (j.title || 'your song').replace(/[<>&"]/g, '');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Upload · ${t}</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 30%,#2b1d63,#07071a);color:#fff;font:16px system-ui,sans-serif}
.c{width:min(440px,92vw);padding:28px;border-radius:24px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.2);backdrop-filter:blur(14px)}
h1{font-size:22px;margin:0 0 4px}p{opacity:.75;margin:0 0 18px}label{display:block;padding:22px;border:2px dashed rgba(255,255,255,.35);border-radius:16px;text-align:center;cursor:pointer}
input{display:none}button{margin-top:16px;width:100%;padding:14px;border:0;border-radius:99px;background:#fff;color:#1b1240;font-weight:700;font-size:16px}
.bar{height:6px;background:rgba(255,255,255,.15);border-radius:4px;margin-top:14px;overflow:hidden}.bar i{display:block;height:100%;width:0;background:#b9a6ff}#m{margin-top:12px;min-height:22px}</style></head>
<body><div class="c"><h1>SUNVERSE · Upload song</h1><p>${t} — MP3/M4A/WAV, max 24 MB</p>
<label id="l">Tap to choose the song<input id="f" type="file" accept="audio/*,.mp3,.m4a,.wav"></label><button id="b">Upload</button><div class="bar"><i id="p"></i></div><div id="m"></div></div>
<script>var f=document.getElementById('f'),m=document.getElementById('m');f.onchange=function(){document.getElementById('l').textContent=f.files[0]?f.files[0].name:'Tap to choose the song'};
document.getElementById('b').onclick=function(){var x=f.files[0];if(!x){m.textContent='Choose a file first';return}var r=new XMLHttpRequest();r.open('PUT',location.pathname);r.setRequestHeader('content-type',x.type||'audio/mpeg');
r.upload.onprogress=function(e){if(e.lengthComputable)document.getElementById('p').style.width=Math.round(e.loaded/e.total*100)+'%'};
r.onload=function(){var j={};try{j=JSON.parse(r.responseText)}catch(e){}m.textContent=r.status<300?'Uploaded ✓ — go back to the chat. The video plan will be ready in ~15 minutes.':(j.error||'Upload failed')};r.onerror=function(){m.textContent='Network error'};r.send(x)};</script></body></html>`;
}

/* ---------------- media by ticket ---------------- */
async function serveMedia(env, name, request) {
  const m = /^([0-9a-f]{32})\.(mp4|jpg)$/.exec(name);
  if (!m) return new Response('Not found', { status: 404 });
  const j = await jobByTicket(env, 'ticket', m[1]);
  if (!j || j.status !== 'ready') return new Response('Not found', { status: 404 });
  const safe = (j.youtube?.title || j.title || 'sunverse').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'sunverse';
  if (m[2] === 'jpg') {
    const t = await kv(env).get(`sv/thumb/${j.id}`, 'stream');
    return t ? new Response(t, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=3600', 'x-robots-tag': 'noindex', 'content-disposition': `inline; filename="${safe}.jpg"` } }) : new Response('Not found', { status: 404 });
  }
  return streamVideo(env, j, `${safe}.mp4`, request);
}
async function serveShort(env, ticket) {
  const j = await jobByTicket(env, 'ticket', ticket);
  if (!j || !j.short?.preview) return new Response('Not found', { status: 404 });
  const st = await kv(env).get(`sv/short/${j.id}`, 'stream');
  return st ? new Response(st, { headers: { 'content-type': 'video/mp4', 'cache-control': 'private, max-age=600', 'x-robots-tag': 'noindex' } }) : new Response('Not found', { status: 404 });
}
function partTable(j) {
  const out = [];
  let off = 0;
  for (let n = 1; n <= j.videoParts; n++) { const len = Number(j.videoPartBytes?.[n] ?? 0); out.push({ n, start: off, end: off + len - 1, len }); off += len; }
  return out;
}
/** MP4 with HTTP Range support: phones play, seek and keep playing across the stored parts. */
async function streamVideo(env, j, filename, request) {
  const total = Number(j.videoBytes);
  const dl = request && new URL(request.url).searchParams.has('dl');
  const base = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=3600', 'x-robots-tag': 'noindex', 'content-disposition': `${dl ? 'attachment' : 'inline'}; filename="${filename}"` };
  const range = request?.headers.get('range');
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (m && total > 0) {
    let start = m[1] === '' ? Math.max(0, total - Number(m[2])) : Number(m[1]);
    let end = m[1] === '' || m[2] === '' ? total - 1 : Math.min(Number(m[2]), total - 1);
    if (!(start <= end && start < total)) return new Response(null, { status: 416, headers: { ...base, 'content-range': `bytes */${total}` } });
    const part = partTable(j).find((p) => start >= p.start && start <= p.end);
    end = Math.min(end, part.end); // one stored part per response; the player asks for the next range
    const buf = await kv(env).get(`sv/video/${j.id}/${part.n}`, 'arrayBuffer');
    if (!buf) return new Response('part missing', { status: 500 });
    const body = buf.slice(start - part.start, end - part.start + 1);
    return new Response(body, { status: 206, headers: { ...base, 'content-range': `bytes ${start}-${end}/${total}`, 'content-length': String(body.byteLength) } });
  }
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter();
  (async () => {
    try {
      for (let n = 1; n <= j.videoParts; n++) {
        const st = await kv(env).get(`sv/video/${j.id}/${n}`, 'stream');
        if (!st) throw new Error(`part ${n} missing`);
        const rd = st.getReader();
        for (;;) { const { done, value } = await rd.read(); if (done) break; await w.write(value); }
      }
      await w.close();
    } catch (e) { await w.abort(e).catch(() => {}); }
  })();
  return new Response(readable, { headers: { ...base, 'content-length': String(total) } });
}

/* ---------------- GitHub Actions OIDC (runner auth without repo secrets) ---------------- */
let JWKS = null, JWKS_AT = 0;
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
async function githubOidc(env, tok) {
  const parts = tok.split('.');
  if (parts.length !== 3) return false;
  let h, p;
  try { h = JSON.parse(new TextDecoder().decode(b64u(parts[0]))); p = JSON.parse(new TextDecoder().decode(b64u(parts[1]))); } catch { return false; }
  const repo = env.GH_REPO || 'Connect-Pranav/agentverse';
  const now = Date.now() / 1000;
  if (h.alg !== 'RS256' || p.iss !== 'https://token.actions.githubusercontent.com' || p.aud !== 'agentverse' || p.repository !== repo || p.ref !== 'refs/heads/main' || !(p.exp > now - 30) || !(p.nbf === undefined || p.nbf < now + 60)) return false;
  if (!JWKS || Date.now() - JWKS_AT > 3600e3 || !JWKS.keys?.some((k) => k.kid === h.kid)) {
    const r = await fetch('https://token.actions.githubusercontent.com/.well-known/jwks');
    if (!r.ok) return false;
    JWKS = await r.json(); JWKS_AT = Date.now();
  }
  const jwk = JWKS.keys?.find((k) => k.kid === h.kid);
  if (!jwk) return false;
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
}
async function runner(request, env) {
  const h = request.headers.get('authorization') ?? '';
  const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (env.MCP_TOKEN && tok && safeEqual(tok, env.MCP_TOKEN)) return;
  if (tok.split('.').length === 3 && await githubOidc(env, tok)) return;
  if (!env.MCP_TOKEN) throw new HttpError(503, 'Server locked: secret MCP_TOKEN is not set on the Worker');
  throw new HttpError(401, 'Missing or invalid runner token');
}
// failed only because a free daily AI allowance ran out → retry after a short cool-down (no tight loops)
// any failed song is retried automatically up to 3 times (5 min apart) before it needs the owner
// a free daily AI allowance ran out → wait for the reset (00:00 UTC = 05:30 IST); this doesn't use up retries
const QUOTA_RE = /4006|daily free allocation|daily limit|neurons|HTTP 402|quota/i;
const quotaRetry = (j) => {
  if (j.status !== 'failed' || !j.audioBytes) return false;
  if (QUOTA_RE.test(j.error || '')) return new Date().toISOString().slice(0, 10) > String(j.updatedAt || '').slice(0, 10) || Date.now() - Date.parse(j.updatedAt || 0) > 10 * 60e3;
  return (j.autoRetries ?? 0) < 3 && Date.now() - Date.parse(j.updatedAt || 0) > 5 * 60e3;
};
async function pending(env) {
  const now = Date.now();
  const authBlocked = Boolean(await kv(env).get('sv/youtube-auth-blocked'));
  let n = 0;
  for (const id of await index(env)) {
    const j = await kv(env).get(jobKey(id), 'json');
    if (!j) continue;
    try { await autopilot(env, j); } catch (e) { console.error('planner', j.id, e?.message); }
    const stale = (x) => !(x?.leaseUntil && Date.parse(x.leaseUntil) > now);
    const pubWaiting = j.publish && (j.publish.state === 'requested' || (j.publish.state === 'publishing' && stale(j.publish)));
    const pubAutoDue = autoPublishDue(j, now) && !authBlocked;
    const shortWaiting = j.short && (j.short.state === 'requested' || (j.short.state === 'making' && stale(j.short)));
    if (['queued', 'approved'].includes(j.status) || quotaRetry(j) || (['analyzing', 'rendering'].includes(j.status) && stale(j))
      || (j.status === 'ready' && (pubWaiting || pubAutoDue || shortWaiting))) n++;
  }
  return n;
}
async function cloudImage(env, prompt) {
  if (!env.AI) throw new HttpError(503, 'AI binding missing');
  const cap = Number(env.IMAGE_DAILY) > 0 ? Number(env.IMAGE_DAILY) : 60;
  const key = `image/usage/${new Date().toISOString().slice(0, 10)}`;
  const used = Number(await kv(env).get(key)) || 0;
  if (used >= cap) throw new HttpError(429, `Free image limit for today reached (${cap})`);
  await kv(env).put(key, String(used + 1), { expirationTtl: 3 * 86400 });
  const r = await env.AI.run(IMAGE_MODEL, { prompt: clean(prompt, 2000), steps: 6 });
  if (!r?.image) throw new HttpError(502, 'Image model returned nothing');
  return new Response(b64u(r.image.replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } });
}

function ping(env, request, msg) {
  const p = push.notify(kv(env), { url: '/#studio', ...msg });
  const c = ctxOf(request);
  if (c?.waitUntil) c.waitUntil(p);
}
const songName = (j) => j.youtube?.title || j.title || 'Your song';

/* ---------------- router ---------------- */
function owner(request, env, pathToken) {
  if (!env.MCP_TOKEN) throw new HttpError(503, 'Server locked: secret MCP_TOKEN is not set on the Worker');
  const h = request.headers.get('authorization') ?? '';
  const tok = pathToken || (h.startsWith('Bearer ') ? h.slice(7) : '');
  if (!tok || !safeEqual(tok, env.MCP_TOKEN)) throw new HttpError(401, 'Missing or invalid token');
}
async function readJson(request, max = 512 * 1024) {
  const t = await request.text();
  if (t.length > max) throw new HttpError(413, 'Body too large');
  try { return t ? JSON.parse(t) : {}; } catch { throw new HttpError(400, 'Body must be JSON'); }
}
async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const seg = path.split('/').filter(Boolean);
  const method = request.method;
  const len = Number(request.headers.get('content-length') ?? 0);

  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'access-control-allow-headers': 'content-type, authorization',
      },
    });
  }

  if (path === '/health') return json({ ok: true, heartbeat: await kv(env).get('system/heartbeat', 'json').catch(() => null), runnerAuth: 'mcp-token or github-oidc', app: 'agentverse', songStudio: true, pranavSignal: true, version: VERSION, kv: Boolean(env.MEDIA), tokenSet: Boolean(env.MCP_TOKEN), instantStart: Boolean(env.GH_DISPATCH_TOKEN), brain: Boolean(env.AI), vaniVoice: vani.config(env).enabled, telegramBot: Boolean(env.TELEGRAM_BOT_TOKEN) }, 200, { 'access-control-allow-origin': '*' });
  if (seg[0] === 'mcp') { owner(request, env, seg[1]); return mcp(request, env); }
  if (seg[0] === 'sv' && seg[1] && seg[2] && method === 'GET') {
    const m = /^(\d{1,2})\.jpg$/.exec(seg[2]);
    const j = m && /^[0-9a-f]{32}$/.test(seg[1]) ? await jobByTicket(env, 'imgTicket', seg[1]) : null;
    const img = j ? await kv(env).get(`sv/img/${j.id}/${Number(m[1])}`, 'stream') : null;
    return img ? new Response(img, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400', 'x-robots-tag': 'noindex' } }) : new Response('Not found', { status: 404 });
  }
  if (seg[0] === 'sv' && seg[1] && seg[2] === 'short.mp4' && method === 'GET') return serveShort(env, seg[1]);
  if (seg[0] === 'sv' && seg[1] && method === 'GET') return serveMedia(env, seg[1], request);
  if (seg[0] === 'u' && seg[1]) {
    const j = /^[0-9a-f]{32}$/.test(seg[1]) ? await jobByTicket(env, 'uploadTicket', seg[1]) : null;
    if (!j) return new Response('This upload link is not valid.', { status: 404 });
    if (method === 'GET') return new Response(uploadPage(j), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
    if (method === 'PUT') { const r = await storeAudio(env, j, request.body, len, request.headers.get('content-type')); kick(env, ctxOf(request)); return json(view(env, request, r)); }
    throw new HttpError(405, 'Use GET or PUT');
  }
  if (seg[0] === 'api' && seg[1] === 'vani') {
    owner(request, env);
    try {
      if (seg[2] === 'config' && method === 'GET') return json(await vani.view(env, kv(env)), 200, { 'cache-control': 'no-store' });
      if (seg[2] === 'tts' && method === 'POST') {
        const r = await vani.tts(env, kv(env), await readJson(request, 16 * 1024));
        const head = new Uint8Array(r.audio instanceof ArrayBuffer ? r.audio : r.audio.buffer ?? r.audio).slice(0, 4);
        const wav = head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46; // "RIFF"
        return new Response(r.audio, { headers: { 'content-type': wav ? 'audio/wav' : 'audio/mpeg', 'cache-control': 'no-store', 'x-vani-cached': String(r.cached), 'x-vani-left-today': String(r.leftToday) } });
      }
    } catch (e) { if (e instanceof vani.VaniError) throw new HttpError(e.status, e.message); throw e; }
    throw new HttpError(404, 'Not found');
  }
  // LITTLELOOP FACTORY (littleloop.mjs). The upload ticket is the credential for one reel; media links are unguessable.
  if (seg[0] === 'api' && seg[1] === 'll') {
    const cors = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' }, k = kv(env), base = url.origin;
    try {
      if (seg[2] === 'media' && (method === 'GET' || method === 'HEAD')) return await ll.video(k, seg[3]);
      if (seg[2] === 'upload' && method === 'PUT') return json(await ll.upload(k, seg[3], request.body, request.headers.get('content-type')), 200, cors);
      if (seg[2] === 'shots') {
        await runner(request, env);
        if (method === 'GET') return json({ reels: ll.needShot(await ll.load(k)) }, 200, cors);
        if (method === 'PUT' && seg[3]) return json(await ll.saveShot(env, k, seg[3], await request.arrayBuffer()), 200, cors);
      }
      owner(request, env);
      if (!seg[2] && method === 'GET') return json(ll.view(await ll.load(k), await k.get('ll/ig', 'json'), base), 200, cors);
      if (seg[2] === 'instagram' && method === 'POST') return json(await ll.connect(k, (await readJson(request)).token), 200, cors);
      if (seg[2] === 'tick' && method === 'POST') return json(await ll.tick(env, k, { base, queue: await llQueue(env, base) }), 200, cors);
    } catch (e) { if (e instanceof ll.LLError) return json({ error: e.message }, e.status, cors); throw e; }
    throw new HttpError(404, 'Not found');
  }
  if (path === '/api/brain' && method === 'POST') { if ((request.headers.get('authorization') ?? '').split('.').length === 3) await runner(request, env); else owner(request, env); return json(await cloudBrain(env, await readJson(request, 64 * 1024))); }
  if (seg[0] === 'api' && seg[1] === 'push') {
    if (seg[2] === 'inbox' && seg[3] && method === 'GET') { const m = await push.inbox(kv(env), seg[3]); if (!m) throw new HttpError(404, 'Unknown inbox'); return json({ messages: m }, 200, { 'cache-control': 'no-store' }); }
    owner(request, env);
    if (seg[2] === 'key' && method === 'GET') return json({ key: await push.publicKey(kv(env)) });
    if (seg[2] === 'subscribe' && method === 'POST') { try { return json(await push.subscribe(kv(env), (await readJson(request)).subscription)); } catch (e) { throw new HttpError(e.status || 500, e.message); } }
    if (seg[2] === 'test' && method === 'POST') return json({ sent: await push.notify(kv(env), { title: 'AGENTVERSE', body: 'Notifications are on ✓', url: '/', tag: 'test' }) });
    throw new HttpError(404, 'Not found');
  }
  if (seg[0] === 'api' && seg[1] === 'telegram') {
    if (seg[2] === 'webhook' && method === 'POST') {
      const update = await readJson(request);
      // LittleLoop schedule commands: only from the owner's own chat, and only when Telegram proves the call is its own.
      if (ll.isCommand(update?.message?.text)) {
        const mine = env.TELEGRAM_CHAT_ID && String(update.message.chat?.id) === String(env.TELEGRAM_CHAT_ID)
          && request.headers.get('x-telegram-bot-api-secret-token') === await tgSecret(env);
        if (mine) {
          let reply; try { reply = await ll.command(kv(env), update.message.text); } catch (e) { reply = `⚠️ ${e.message}`; }
          await telegram.sendTelegramMessage(env, reply.replace(/<(?!\/?b>)/g, '&lt;'));
        }
        return json({ ok: true, handled: !!mine });
      }
      const res = await telegram.handleWebhook(env, update, async (action, type, id) => {
        if (type === 'song') {
          const j = await jobOf(env, id);
          await decide(env, j, action);
          if (action === 'approve') kick(env, ctxOf(request));
          return { message: action === 'approve' ? '🎵 Song job approved & rendering started' : '🎵 Song job rejected' };
        }
        if (type === 'work') {
          if (id.startsWith('sig_')) {
            const sigId = id.replace(/^sig_/, '');
            if (action === 'approve') {
              const r = await signal.approveLinkedInPost(kv(env), env, sigId);
              await work.decide(kv(env), id, action);
              return { message: r.status === 'scheduled' ? `✅ Approved. Goes live on LinkedIn ${r.scheduled_label}` : '✅ Approved' };
            } else {
              const s = await signal.load(kv(env));
              if (s.drafts[sigId]) { s.drafts[sigId].status = 'rejected'; await signal.save(kv(env), s); }
            }
          }
          return work.decide(kv(env), id, action);
        }
        if (action === 'send_latest_signal') {
          try {
            const s = await signal.load(kv(env));
            const latestId = (s.latestRunId && s.runs[s.latestRunId]?.post_id) || null;
            if (latestId && s.drafts[latestId]) {
              const d = s.drafts[latestId];
              await telegram.notifyApproval(env, {
                id: `sig_${latestId}`,
                type: 'work',
                title: `LinkedIn: ${d.hook ? d.hook.split('\n')[0].slice(0, 60) : 'Daily Thought Leadership'}`,
                brand: 'Pranav Signal',
                summary: (d.body || '').slice(0, 220) + '...',
              });
            }
          } catch (e) {
            console.error('send_latest_signal error:', e);
          }
          return { ok: true };
        }
        if (type === 'crm') {
          return crm.decide(kv(env), id, { action });
        }
        if (type === 'signal' || type === 'sig') {
          if (action === 'approve') {
            const r = await signal.approveLinkedInPost(kv(env), env, id);
            return { message: r.status === 'scheduled' ? `✅ Approved. Goes live on LinkedIn ${r.scheduled_label}` : '✅ Approved' };
          } else {
            const s = await signal.load(kv(env));
            if (s.drafts[id]) { s.drafts[id].status = 'rejected'; await signal.save(kv(env), s); }
            return { message: '❌ LinkedIn post rejected' };
          }
        }
        return { message: `${action} applied to ${type} ${id}` };
      });
      return json(res, 200, { 'access-control-allow-origin': '*' });
    }
    owner(request, env);
    if (seg[2] === 'commands') {
      const api = async (m, body) => { const r = await (await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${m}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) })).json(); if (!r.ok) throw new HttpError(502, `Telegram: ${r.description}`); return r.result; };
      const hook = `${LL_BASE}/api/telegram/webhook`, now = await api('getWebhookInfo');
      const where = now.url === hook ? 'agentverse' : now.url ? new URL(now.url).host : null;
      if (method === 'POST') {
        if (where && where !== 'agentverse') throw new HttpError(409, `This bot already sends its messages to ${where}`);
        await api('setWebhook', { url: hook, secret_token: await tgSecret(env), allowed_updates: ['message', 'callback_query'] });
        await api('setMyCommands', { commands: ll.COMMANDS });
        return json({ connected: true, was: where, chat: !!env.TELEGRAM_CHAT_ID });
      }
      return json({ webhook: where, pending: now.pending_update_count, last_error: now.last_error_message || null, chat: !!env.TELEGRAM_CHAT_ID });
    }
    if (seg[2] === 'test' && method === 'POST') {
      const ok = await telegram.sendTelegramMessage(env, '⚡ <b>AGENTVERSE Telegram Bot Connected!</b>\nYou will receive instant 1-click approvals for agent content, song videos, and high-intent leads here.');
      return json({ sent: ok });
    }
    throw new HttpError(404, 'Not found');
  }
  if (seg[0] === 'api' && seg[1] === 'work') {
    const k = kv(env);
    if (method === 'GET' && !seg[2]) {
      return json(await work.load(k), 200, { 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    }
    if (seg[2] === 'upsert' && method === 'POST') {
      if ((request.headers.get('authorization') ?? '').split('.').length === 3) await runner(request, env);
      else owner(request, env);
      const payload = await readJson(request, 1024 * 1024);
      return json(await work.upsert(k, env, payload), 200, { 'access-control-allow-origin': '*' });
    }
    if (seg[2] === 'decide' && method === 'POST') {
      owner(request, env);
      const { id, action } = await readJson(request);
      const res = await work.decide(k, id, action);
      // A LinkedIn draft approved here (VANI / Work board) must reach the scheduler, same as the Signal tab and Telegram.
      if (String(id).startsWith('sig_')) {
        const sigId = String(id).slice(4);
        if (action === 'approve') {
          const r = await signal.approveLinkedInPost(k, env, sigId);
          res.linkedin = r; res.message = r.status === 'scheduled' ? `Approved. Goes live on LinkedIn ${r.scheduled_label}` : res.message;
        } else {
          const st = await signal.load(k);
          if (st.drafts[sigId] && st.drafts[sigId].status !== 'published') { st.drafts[sigId].status = 'rejected'; await signal.save(k, st); }
        }
      }
      return json(res, 200, { 'access-control-allow-origin': '*' });
    }
    throw new HttpError(404, 'Not found');
  }
  // Code Doctor + Automation Control Center
  // Connect YouTube from the dashboard: owner saves the OAuth client, signs in with Google, token stays in KV.
  if (seg[0] === 'api' && seg[1] === 'youtube' && ['status', 'app', 'connect', 'callback', 'disconnect', 'runner'].includes(seg[2])) {
    const k = kv(env), origin = base(env, request);
    try {
      if (seg[2] === 'callback' && method === 'GET') {
        let to = '/?yt=connected#keys';
        try { await ytAuth.callback(k, origin, url.searchParams); await ytAuthRecovered(env); }
        catch (e) { to = `/?yt_error=${encodeURIComponent(e.message)}#keys`; }
        return new Response(null, { status: 302, headers: { location: to, 'cache-control': 'no-store' } });
      }
      if (seg[2] === 'runner' && seg[3] === 'credentials' && method === 'GET') { await runner(request, env); return json(await ytAuth.runnerCredentials(k), 200, { 'cache-control': 'no-store' }); }
      owner(request, env);
      if (seg[2] === 'status' && method === 'GET') return json(await ytAuth.status(k, origin), 200, { 'cache-control': 'no-store' });
      if (seg[2] === 'app' && seg[3] === 'remove' && method === 'POST') return json(await ytAuth.removeApp(k));
      if (seg[2] === 'app' && method === 'POST') return json(await ytAuth.saveApp(k, await readJson(request)));
      if (seg[2] === 'connect' && method === 'POST') return json(await ytAuth.start(k, origin));
      if (seg[2] === 'disconnect' && method === 'POST') return json(await ytAuth.disconnect(k));
    } catch (e) { if (e instanceof ytAuth.YtAuthError) throw new HttpError(e.status, e.message); throw e; }
    throw new HttpError(405, 'Method not allowed');
  }
  if (seg[0] === 'api' && seg[1] === 'platform') {
    owner(request, env);
    const k = kv(env);
    const hooks = {
      cloudBrain: (e, a) => cloudBrain(e, a),
      kick: async (e, wf) => kick(e, null, wf),
      handlers: {
        linkedin_post_generator: async () => ({ note: 'Use POST /api/signal/run (one case per day, saved for approval).', latest_run: (await signal.load(k)).latestRunId ?? null }),
        brand_check: async (c, a) => ({ public: platGuard.checkPublicContent(a?.text ?? ''), injection: platGuard.scanInjection(a?.text ?? '') }),
        schedule: async () => ({ timezone: 'Asia/Kolkata', platforms: postingCalendar(new Date()) }),
        publish_gate: async () => ({ note: 'Publishing happens only from an approved post (Approve in dashboard/Telegram).' }),
        approvals: async () => ({ note: 'Approvals run through Telegram inline buttons and the dashboard.' }),
        vani_status: async (c) => ({ sarvam_key_set: Boolean(c.env.SARVAM_API_KEY) }),
        platform_report: async (c) => ({ today: await platObs.dayStats(c.kv), recent: await platObs.listTraces(c.kv, 10) }),
        cost_report: async (c) => ({ today: await platObs.dayStats(c.kv) }),
        doctor_summary: async (c) => { const d = await doctor.summary(c.env, c.kv); return { health: d.health, status: d.status, counts: d.counts }; },
      },
    };
    try { return await platform.handle(seg, method, request, { kv: k, env, readJson, hooks }); }
    catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(500, `platform: ${String(e?.message ?? e).slice(0, 200)}`); }
  }
  if (seg[0] === 'api' && seg[1] === 'doctor') {
    const k = kv(env);
    if (seg.length === 2 && method === 'GET') { owner(request, env); return json(await doctor.summary(env, k), 200, { 'cache-control': 'no-store' }); }
    if (seg[2] === 'report' && method === 'PUT') { await runner(request, env); return json(await doctor.storeReport(k, await readJson(request, 1024 * 1024))); }
    if (seg[2] === 'repair' && method === 'POST') {
      owner(request, env);
      try { return json(await doctor.repair(env, k, String((await readJson(request)).action || ''))); }
      catch (e) { throw new HttpError(e.status || 500, e.message); }
    }
    if (seg[2] === 'repairs' && method === 'GET') return json({ repairs: doctor.SAFE_REPAIRS });
    if (seg[2] === 'secrets' && method === 'GET') { owner(request, env); return json(await doctor.secretsStatus(env, k), 200, { 'cache-control': 'no-store' }); }
  }
  if (seg[0] === 'api' && seg[1] === 'automations' && method === 'GET') { owner(request, env); return json(await doctor.automations(env, kv(env)), 200, { 'cache-control': 'no-store' }); }
  // Posting calendar (IST) for every platform, with the next slot. Read-only, no secrets.
  if (seg[0] === 'api' && seg[1] === 'schedule' && method === 'GET') return json({ timezone: 'Asia/Kolkata', platforms: postingCalendar(new Date()) }, 200, { 'cache-control': 'no-store' });
  if (seg[0] === 'api' && seg[1] === 'signal') {
    const k = kv(env);

    // Animated GIF of a post's visual (rendered by scripts/signal-gif.mjs on GitHub Actions).
    if (seg[2] === 'hero.jpg' && (method === 'GET' || method === 'HEAD')) {
      const postId = url.searchParams.get('post_id') || '';
      if (!/^[\w-]{1,80}$/.test(postId)) throw new HttpError(400, 'Bad post_id');
      const img = await k.get(`signal/hero/${postId}`, 'arrayBuffer');
      if (!img) return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
      return new Response(method === 'HEAD' ? null : img, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400', 'access-control-allow-origin': '*' } });
    }
    // Runner: make sure the latest post has its illustration before rendering motion versions.
    if (seg[2] === 'visual-refresh' && method === 'POST') {
      await runner(request, env);
      const st = await signal.load(k);
      const postId = url.searchParams.get('post_id') || st.latestDraftId;
      if (!postId || !st.drafts[postId]) return json({ ok: false, status: 'NO_POST' }, 404);
      const out = await signal.ensureHeroImage(k, env, postId, { ai: (system, prompt) => cloudBrain(env, { system, prompt, quick: true }).then((r) => r.text) });
      return json({ ok: true, ...out });
    }
    if ((seg[2] === 'visual.gif' || seg[2] === 'visual.mp4') && (method === 'GET' || method === 'HEAD')) {
      const kind = seg[2].slice(-3);
      const postId = url.searchParams.get('post_id') || (await signal.load(k)).latestDraftId || `post_${signal.todayDate()}`;
      if (!/^[\w-]{1,80}$/.test(postId)) throw new HttpError(400, 'Bad post_id');
      const { value: media, metadata } = await k.getWithMetadata(`signal/${kind}/${postId}`, 'arrayBuffer');
      if (!media) return new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
      return new Response(method === 'HEAD' ? null : media, { headers: {
        'x-design': String(metadata?.design || ''), 'access-control-expose-headers': 'x-design',
        'content-type': kind === 'mp4' ? 'video/mp4' : 'image/gif', 'content-length': String(media.byteLength), 'cache-control': 'public, max-age=300',
        'content-disposition': `inline; filename="pranav-signal-${postId}.${kind}"`, 'access-control-allow-origin': '*' } });
    }
    if ((seg[2] === 'visual-gif' || seg[2] === 'visual-mp4') && method === 'PUT') {
      const kind = seg[2].slice(-3);
      await runner(request, env);
      const postId = url.searchParams.get('post_id') || '';
      if (!/^[\w-]{1,80}$/.test(postId)) throw new HttpError(400, 'Bad post_id');
      const len = Number(request.headers.get('content-length') ?? 0);
      if (!(len > 0 && len <= 20 * 1024 * 1024)) throw new HttpError(413, 'File must be under 20 MB');
      const buf = await request.arrayBuffer();
      const head = new TextDecoder().decode(new Uint8Array(buf, 0, 12));
      const ok = kind === 'gif' ? (head.startsWith('GIF89a') || head.startsWith('GIF87a')) : head.slice(4, 8) === 'ftyp';
      if (!ok) throw new HttpError(415, kind === 'gif' ? 'Not a GIF' : 'Not an MP4');
      const design = String(url.searchParams.get('design') || '').slice(0, 40);
      const out = await signal.attachVisualMedia(k, env, postId, buf, { kind, design });
      return json({ ok: true, ...out });
    }

    // Public JPEG Visual endpoint (direct image/jpeg binary)
    if ((seg[2] === 'visual.jpg' || (seg[2] === 'visual' && (url.searchParams.get('format') === 'jpg' || url.searchParams.get('format') === 'jpeg'))) && (method === 'GET' || method === 'HEAD')) {
      if (method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: {
            'Content-Type': 'image/jpeg',
            'Content-Disposition': 'attachment; filename="pranav-signal-revops-1200x627.jpg"',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=3600',
          },
        });
      }
      // data/visual.jpg is the Case #1 (Kodak) picture only: never serve it as the image of another case.
      const stJpg = await signal.load(k);
      const runJpg = stJpg.latestRunId && stJpg.runs[stJpg.latestRunId];
      if (runJpg && Number(runJpg.case_number) !== 1) return json({ ok: false, error: 'NO_JPEG_FOR_THIS_CASE', use: '/api/signal/visual' }, 404, { 'access-control-allow-origin': '*' });
      if (env.ASSETS) {
        try {
          const assetRes = await env.ASSETS.fetch(new Request(`${url.origin}/data/visual.jpg`));
          if (assetRes && assetRes.ok) return assetRes;
        } catch (_) {}
      }
      const bin = atob(VISUAL_JPG_BASE64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Content-Disposition': 'attachment; filename="pranav-signal-revops-1200x627.jpg"',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }

    // Public SVG Visual preview endpoint (for <img> tags and direct browser view/download)
    if (seg[2] === 'visual' && (method === 'GET' || method === 'HEAD')) {
      const s = await signal.load(k);
      const dateParam = url.searchParams.get('date');
      const draftId = url.searchParams.get('post_id') || (dateParam ? `post_${dateParam}` : null);
      const d = (draftId && s.drafts[draftId]) || s.drafts[`post_${signal.todayDate()}`] || Object.values(s.drafts || {}).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
      if (!d?.visual?.svg) return json({ ok: false, error: 'NO_POST_GENERATED_YET' }, 404, { 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
      // Fonts are embedded on the way out so the file looks the same in any viewer.
      const svg = withFonts(await signal.inlineHero(k, d.visual.svg), await signal.signalFontCss(env));
      return new Response(method === 'HEAD' ? null : svg, {
        status: 200,
        headers: {
          'X-Post-Id': String(d.id || ''),
          'Access-Control-Expose-Headers': 'X-Post-Id',
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=60',
        },
      });
    }

    // Retired: this endpoint used to push a hardcoded IPO message with a Canva link. Telegram now only ever
    // receives the persisted post of a run (POST /api/signal/run resumes the stored run and sends it once).
    if (seg[2] === 'notify-telegram') {
      return json({ ok: false, error: 'RETIRED', message: 'Use POST /api/signal/run; Telegram sends the persisted post once per run.' }, 410, { 'access-control-allow-origin': '*' });
    }

    if (seg[2] === 'engagement' && method === 'GET') { owner(request, env); return json((await engagement.loadReport(k)) ?? { status: 'NEVER_RUN' }, 200, { 'cache-control': 'no-store' }); }

    // Dashboard read endpoint: serves exactly the persisted record of the latest run (no fallbacks, no mock data).
    if (seg[2] === 'draft' && method === 'GET') {
      const freshState = await signal.load(k);
      const run = (freshState.latestRunId && freshState.runs[freshState.latestRunId]) || null;
      const activeDraft = run ? (freshState.drafts[run.post_id] || null) : null;

      const w = await work.load(k);
      const workItem = activeDraft ? (w.items || []).find((x) => x.id === `sig_${activeDraft.id}`) : null;
      const isPublished = activeDraft?.status === 'published';
      const isApproved = workItem?.status === 'ready' || ['ready_for_manual_publish', 'ready', 'approved', 'published'].includes(activeDraft?.status);
      const effStatus = isPublished ? 'published' : (isApproved ? 'approved' : 'waiting_approval');
      const hasLinkedInToken = Boolean(env.LINKEDIN_ACCESS_TOKEN || (await k.get('signal/linkedin_token')));

      const visual = activeDraft?.visual ? {
        svg: activeDraft.visual.svg || null,
        archetype: activeDraft.visual.archetype,
        image_reference: activeDraft.visual.image_reference || run?.image_reference || null,
        image_generation_status: activeDraft.visual.image_generation_status || run?.image_generation_status || null,
        image_generation_error: activeDraft.visual.image_generation_error || null,
        adobe_express_project_id: activeDraft.visual.adobe_express_project_id || null,
        adobe_express_url: activeDraft.visual.adobe_express_url || null,
      } : null;

      const draftObj = activeDraft ? {
        id: activeDraft.id,
        case_number: activeDraft.case_number,
        company: activeDraft.company,
        theme: activeDraft.theme,
        documented_business_problem: activeDraft.documented_business_problem,
        source_url: activeDraft.source_url,
        hook: activeDraft.hook,
        body: activeDraft.body,
        word_count: activeDraft.wordCount,
        question: activeDraft.question,
        tags: activeDraft.tags || [],
        visual,
      } : { id: null, case_number: null, company: null, theme: null, documented_business_problem: null, source_url: null, hook: '', body: '', tags: [], visual: null };

      return json({
        ok: true,
        state: {
          date: activeDraft ? String(activeDraft.createdAt || '').slice(0, 10) : signal.todayDate(),
          status: activeDraft ? effStatus : 'NO_POST_GENERATED_YET',
          topic: activeDraft ? `Case #${activeDraft.case_number}: ${activeDraft.company}` : 'NO_POST_GENERATED_YET',
          category: activeDraft ? activeDraft.theme : 'Ready for Fresh Run',
          run: run ? {
            run_id: run.run_id,
            post_id: run.post_id,
            created_at: run.created_at,
            generation_status: run.generation_status,
            persistence_status: run.persistence_status,
            telegram_status: run.telegram_status,
            dashboard_status: run.dashboard_status,
            image_generation_status: run.image_generation_status,
            error_details: run.error_details,
          } : null,
          case_number: activeDraft?.case_number ?? null,
          company: activeDraft?.company ?? null,
          theme: activeDraft?.theme ?? null,
          documented_business_problem: activeDraft?.documented_business_problem ?? null,
          source_url: activeDraft?.source_url ?? null,
          draft: draftObj,
          visual,
          linkedin_connected: hasLinkedInToken,
          linkedin_member_id: Boolean(env.LINKEDIN_PERSON_URN || (await k.get('signal/linkedin_person_urn'))),
          draft_status: activeDraft?.status ?? null, // the real record: waiting_approval / scheduled / published / publish_failed
          scheduled_for: activeDraft?.scheduledFor ?? null,
          published_url: activeDraft?.publishedUrl ?? null,
          publish_error: activeDraft?.publishError ?? null,
          approval_source: workItem?.status === 'ready' ? 'telegram' : (isApproved ? 'system' : null),
          quality_check: activeDraft?.qualityCheck ? {
            overall_score: activeDraft.qualityCheck.overallScore,
            passed: activeDraft.qualityCheck.passed,
            word_count: activeDraft.qualityCheck.wordCount,
            checks: activeDraft.qualityCheck.list || null,
            passed_count: activeDraft.qualityCheck.passedCount ?? null,
            total_count: activeDraft.qualityCheck.totalCount ?? null,
          } : null,
          sources: [],
          benchmarks: [],
          calendar: [],
          audit_log: (freshState.logs || []).slice(-10).reverse().map((l) => (typeof l === 'string' ? l : `${l.at || ''} ${l.agent || 'Activity'}: ${l.message || ''}`)),
        },
        overview: signal.ownerView(freshState),
      }, 200, { 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    }

    if (!seg[2] && method === 'GET') {
      return json(signal.ownerView(await signal.load(k)), 200, { 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    }

    // LinkedIn OAuth Callback handler
    if (seg[2] === 'auth' && seg[3] === 'callback' && method === 'GET') {
      const code = url.searchParams.get('code');
      const err = url.searchParams.get('error');
      const errDesc = url.searchParams.get('error_description');
      const esc = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

      if (err) {
        return new Response(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#060813;color:#fff;padding:40px;text-align:center;"><h2>LinkedIn Auth Error</h2><p style="color:#f43f5e">${esc(errDesc || err)}</p><a href="/" style="color:#00f0ff">Return to AgentVerse</a></body></html>`, {
          status: 400,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }

      if (!code) {
        return new Response(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#060813;color:#fff;padding:40px;text-align:center;"><h2>No Authorization Code Provided</h2><a href="/" style="color:#00f0ff">Return to AgentVerse</a></body></html>`, {
          status: 400,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }

      const clientId = env.LINKEDIN_CLIENT_ID || '868a0408ew7ql5';
      const clientSecret = env.LINKEDIN_CLIENT_SECRET || (await k.get('signal/linkedin_client_secret'));
      const redirectUri = `${url.origin}/api/signal/auth/callback`;

      if (clientSecret) {
        try {
          const tokenRes = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              grant_type: 'authorization_code',
              code,
              client_id: clientId,
              client_secret: clientSecret,
              redirect_uri: redirectUri,
            }),
          });
          const tokenData = await tokenRes.json();
          if (tokenData.access_token) {
            await k.put('signal/linkedin_token', tokenData.access_token);
            await k.put('signal/linkedin_token_expires', new Date(Date.now() + Number(tokenData.expires_in || 5184000) * 1000).toISOString());
            try {
              const uRes = await fetch('https://api.linkedin.com/v2/userinfo', {
                headers: { 'Authorization': `Bearer ${tokenData.access_token}` },
              });
              const uData = await uRes.json();
              if (uData.sub) {
                const personUrn = `urn:li:person:${uData.sub}`;
                await k.put('signal/linkedin_person_urn', personUrn);
              }
            } catch {}
            // without the member id nothing can be posted: say so instead of claiming success
            if (!(await k.get('signal/linkedin_person_urn')) && !env.LINKEDIN_PERSON_URN) {
              return new Response(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#0b0d14;color:#fff;padding:40px;text-align:center"><h2>LinkedIn connected, but posting isn't possible yet</h2><p style="color:#fbbf24;max-width:560px;margin:12px auto">LinkedIn did not share your member id. In the LinkedIn developer app, add the product <b>Sign In with LinkedIn using OpenID Connect</b>, then tap LinkedIn Auth again.</p><a href="/#signal" style="color:#9fd">Back to AGENTVERSE</a></body></html>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
            }
            await signal.resumeAfterReconnect(k);
            return new Response(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#060813;color:#fff;padding:40px;text-align:center;"><h2>🎉 LinkedIn Connected Successfully!</h2><p style="color:#38bdf8">Your LinkedIn account is now linked to PRANAV SIGNAL for automated publishing.</p><p><a href="/" style="display:inline-block;padding:10px 20px;background:#00f0ff;color:#000;font-weight:bold;text-decoration:none;border-radius:8px">Back to AgentVerse</a></p><script>setTimeout(() => window.location.href='/', 2500);</script></body></html>`, {
              status: 200,
              headers: { 'content-type': 'text/html; charset=utf-8' },
            });
          } else {
            throw new Error(tokenData.error_description || JSON.stringify(tokenData));
          }
        } catch (e) {
          return new Response(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#060813;color:#fff;padding:40px;text-align:center;"><h2>LinkedIn Token Exchange Error</h2><p style="color:#f43f5e">${esc(e.message)}</p><a href="/" style="color:#00f0ff">Return to AgentVerse</a></body></html>`, {
            status: 500,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          });
        }
      } else {
        await k.put('signal/linkedin_auth_code', code);
        return new Response(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#060813;color:#fff;padding:40px;text-align:center;"><div style="max-width:540px;margin:20px auto;background:#0d1127;padding:32px;border-radius:16px;border:1px solid rgba(56,189,248,.3);"><h2>🔑 LinkedIn Authorization Code Received!</h2><p style="color:#94a3b8;font-size:14px;line-height:1.6">Code: <code>${esc(code.slice(0, 16))}...</code></p><p style="color:#38bdf8;font-size:14px;line-height:1.6">Almost done! Paste the <b>Primary Client Secret</b> from your open LinkedIn tab to complete the link:</p><form method="POST" action="/api/signal/auth/exchange" style="margin-top:20px;"><input type="hidden" name="code" value="${esc(code)}"><input type="password" name="client_secret" placeholder="Paste Primary Client Secret" required style="width:100%;padding:12px;border-radius:8px;border:1px solid rgba(56,189,248,.4);background:#070b19;color:#fff;margin-bottom:14px;box-sizing:border-box;font-size:14px;"><button type="submit" style="width:100%;padding:12px 20px;background:#00f0ff;color:#000;font-weight:bold;border:0;border-radius:8px;cursor:pointer;font-size:15px;">Complete LinkedIn Connection &rarr;</button></form><p style="margin-top:16px"><a href="/" style="color:#94a3b8;font-size:13px;text-decoration:none">&larr; Return to AgentVerse (1-click manual publish active)</a></p></div></body></html>`, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
    }

    // Exchange endpoint
    if (seg[2] === 'auth' && seg[3] === 'exchange' && method === 'POST') {
      let code, clientSecret;
      const ct = request.headers.get('content-type') || '';
      if (ct.includes('application/x-www-form-urlencoded')) {
        const formData = await request.formData();
        code = formData.get('code');
        clientSecret = formData.get('client_secret');
      } else {
        const j = await readJson(request);
        code = j.code;
        clientSecret = j.client_secret;
      }
      const clientId = env.LINKEDIN_CLIENT_ID || '868a0408ew7ql5';
      const redirectUri = `${url.origin}/api/signal/auth/callback`;

      if (code && clientSecret) {
        try {
          const tokenRes = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              grant_type: 'authorization_code',
              code: String(code).trim(),
              client_id: clientId,
              client_secret: String(clientSecret).trim(),
              redirect_uri: redirectUri,
            }),
          });
          const tokenData = await tokenRes.json();
          if (tokenData.access_token) {
            await k.put('signal/linkedin_token', tokenData.access_token);
            await k.put('signal/linkedin_token_expires', new Date(Date.now() + Number(tokenData.expires_in || 5184000) * 1000).toISOString());
            await k.put('signal/linkedin_client_secret', String(clientSecret).trim());
            try {
              const uRes = await fetch('https://api.linkedin.com/v2/userinfo', {
                headers: { 'Authorization': `Bearer ${tokenData.access_token}` },
              });
              const uData = await uRes.json();
              if (uData.sub) {
                await k.put('signal/linkedin_person_urn', `urn:li:person:${uData.sub}`);
              }
            } catch {}
            // without the member id nothing can be posted: say so instead of claiming success
            if (!(await k.get('signal/linkedin_person_urn')) && !env.LINKEDIN_PERSON_URN) {
              return new Response(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#0b0d14;color:#fff;padding:40px;text-align:center"><h2>LinkedIn connected, but posting isn't possible yet</h2><p style="color:#fbbf24;max-width:560px;margin:12px auto">LinkedIn did not share your member id. In the LinkedIn developer app, add the product <b>Sign In with LinkedIn using OpenID Connect</b>, then tap LinkedIn Auth again.</p><a href="/#signal" style="color:#9fd">Back to AGENTVERSE</a></body></html>`, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
            }
            await signal.resumeAfterReconnect(k);
            return new Response(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#060813;color:#fff;padding:40px;text-align:center;"><div style="max-width:540px;margin:40px auto;background:#0d1127;padding:32px;border-radius:16px;border:1px solid #10b981;"><h2>🎉 LinkedIn Connected Successfully!</h2><p style="color:#38bdf8">Your LinkedIn account is now linked to PRANAV SIGNAL for automated publishing.</p><p><a href="/" style="display:inline-block;padding:12px 24px;background:#00f0ff;color:#000;font-weight:bold;text-decoration:none;border-radius:8px">Return to AgentVerse Dashboard</a></p><script>setTimeout(() => window.location.href='/', 2000);</script></div></body></html>`, {
              status: 200,
              headers: { 'content-type': 'text/html; charset=utf-8' },
            });
          } else {
            return new Response(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#060813;color:#fff;padding:40px;text-align:center;"><div style="max-width:540px;margin:40px auto;background:#0d1127;padding:32px;border-radius:16px;border:1px solid #ef4444;"><h2>LinkedIn Token Error</h2><p style="color:#f43f5e">${esc(tokenData.error_description || JSON.stringify(tokenData))}</p><p><a href="/" style="color:#00f0ff">Return to AgentVerse</a></p></div></body></html>`, {
              status: 400,
              headers: { 'content-type': 'text/html; charset=utf-8' },
            });
          }
        } catch (e) {
          return new Response(`<!DOCTYPE html><html><body style="font-family:sans-serif;background:#060813;color:#fff;padding:40px;text-align:center;"><h2>Exchange Error</h2><p style="color:#f43f5e">${esc(e.message)}</p><a href="/" style="color:#00f0ff">Return to AgentVerse</a></body></html>`, {
            status: 500,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          });
        }
      }
    }

    // Delete the live post and publish it again with its visual (owner only)
    if (seg[2] === 'repost' && method === 'POST') {
      owner(request, env);
      const { post_id } = await readJson(request);
      try { return json(await signal.repostLinkedIn(k, env, String(post_id || ''))); }
      catch (e) { throw new HttpError(e.status || 500, e.message); }
    }

    // LinkedIn Auth URL generation
    if (seg[2] === 'auth' && seg[3] === 'url' && method === 'GET') {
      const clientId = env.LINKEDIN_CLIENT_ID || '868a0408ew7ql5';
      const callbackUrl = `${url.origin}/api/signal/auth/callback`;
      const redirectUri = encodeURIComponent(callbackUrl);
      const authUrl = `https://www.linkedin.com/oauth/v2/authorization?response_type=code&client_id=${clientId}&redirect_uri=${redirectUri}&scope=${encodeURIComponent('openid profile w_member_social')}`;
      return json({ url: authUrl, redirectUri: callbackUrl, configured: Boolean(env.LINKEDIN_CLIENT_ID || clientId) }, 200, { 'access-control-allow-origin': '*' });
    }

    // Direct token / secret configuration endpoint
    if (seg[2] === 'auth' && seg[3] === 'token' && method === 'POST') {
      owner(request, env);
      const payload = await readJson(request);
      if (payload.token) await k.put('signal/linkedin_token', String(payload.token).trim());
      if (payload.client_secret) await k.put('signal/linkedin_client_secret', String(payload.client_secret).trim());
      if (payload.person_urn) await k.put('signal/linkedin_person_urn', String(payload.person_urn).trim());
      if (payload.person_urn || payload.token) await signal.resumeAfterReconnect(k);
      return json({ ok: true, connected: true }, 200, { 'access-control-allow-origin': '*' });
    }

    // 100 Business Problems Playbook endpoint
    if (seg[2] === 'playbook' && (method === 'GET' || method === 'HEAD')) {
      return json(await signal.readResource(k, 'pranav://100-business-problems'), 200, { 'access-control-allow-origin': '*' });
    }

    // Clean Reset Endpoint — Purge all obsolete LinkedIn generation data
    if (seg[2] === 'reset' && method === 'POST') {
      owner(request, env);
      const cleanState = await signal.resetSignalState(k);
      const w = await work.load(k);
      if (Array.isArray(w.items)) {
        w.items = w.items.filter((item) => !String(item.id).startsWith('sig_') && item.type !== 'signal' && !String(item.id).startsWith('post_'));
        await work.save(k, w);
      }
      return json({
        ok: true,
        status: 'NO_POST_GENERATED_YET',
        message: 'LinkedIn workflow state successfully reset. Ready for fresh execution.',
        state: signal.ownerView(cleanState),
      }, 200, { 'access-control-allow-origin': '*' });
    }

    // Run Pipeline (Runner or Owner) — Linkedin_Post_Generator
    if (seg[2] === 'run' && method === 'POST') {
      await runner(request, env); // owner token, or the GitHub Actions OIDC token; never anonymous
      const payload = await readJson(request).catch(() => ({}));
      const pipelineRes = await signal.runLinkedinPostGenerator(k, env, { ...payload, ai: (system, prompt) => cloudBrain(env, { system, prompt, quick: true }).then((r) => r.text) });
      const s = await signal.load(k);
      const { draft_full, ...runRecord } = pipelineRes;
      return json({
        ok: pipelineRes.generation_status === 'SUCCESS' || pipelineRes.generation_status === 'PARTIAL',
        pipeline: 'Linkedin_Post_Generator',
        run: runRecord,
        draftId: pipelineRes.post_id,
        state: signal.ownerView(s),
        status: pipelineRes.generation_status,
      }, 200, { 'access-control-allow-origin': '*' });
    }

    // Decide (Approve / Reject)
    if (seg[2] === 'decide' && method === 'POST') {
      owner(request, env);
      const payload = await readJson(request);
      const action = payload.decision || payload.action || 'approve';
      const s = await signal.load(k);
      const today = signal.todayDate();
      const draftId = payload.draft_id || payload.id || `post_${today}`;
      if (action === 'approve') {
        const res = await signal.approveLinkedInPost(k, env, draftId, { now: Boolean(payload.now), at: payload.at || null });
        return json(res, 200, { 'access-control-allow-origin': '*' });
      } else {
        if (s.drafts[draftId]) {
          s.drafts[draftId].status = 'rejected';
          s.drafts[draftId].decidedAt = new Date().toISOString();
          await signal.save(k, s);
        }
        return json({ ok: true, status: 'rejected' }, 200, { 'access-control-allow-origin': '*' });
      }
    }

    // MCP Resource Read
    if (seg[2] === 'resource' && method === 'GET') {
      const uri = url.searchParams.get('uri') || 'pranav://voice-card';
      return json(await signal.readResource(k, uri), 200, { 'access-control-allow-origin': '*' });
    }

    owner(request, env);
    if (seg[2] === 'draft' && method === 'POST') {
      const { topic_id } = await readJson(request);
      return json(await signal.draftLinkedInPost(k, topic_id), 200, { 'access-control-allow-origin': '*' });
    }
    if (seg[2] === 'visual' && method === 'POST') {
      const { draft_id, archetype } = await readJson(request);
      return json(await signal.createLinkedInVisual(k, draft_id, archetype), 200, { 'access-control-allow-origin': '*' });
    }
    throw new HttpError(404, 'Not found');
  }
  if (seg[0] === 'api' && seg[1] === 'crm') {
    const k = kv(env);
    if (seg[2] === 'runner') {
      await runner(request, env);
      if (!seg[3] && method === 'GET') return json(await crm.runnerState(k));
      if (seg[3] === 'report' && method === 'POST') {
        const before = crm.ownerView(await crm.load(k), 0).counts;
        const v = crm.ownerView(await crm.runnerReport(k, await readJson(request, 1024 * 1024)), 0);
        if (v.counts.new > before.new) {
          ping(env, request, { title: 'New Foliocraft leads', body: `${v.counts.new - before.new} new lead${v.counts.new - before.new > 1 ? 's' : ''} ready to approve.`, url: '/#leads', tag: 'crm-new' });
          const c = ctxOf(request);
          const t = telegram.sendTelegramMessage(env, `🎯 <b>${v.counts.new - before.new} New Foliocraft Leads Ready</b>\nCheck the Leads page to review and send outreach.`);
          if (c?.waitUntil) c.waitUntil(t);
        }
        if (v.counts.replied > before.replied) ping(env, request, { title: 'A lead replied 💬', body: `${v.counts.replied - before.replied} new repl${v.counts.replied - before.replied > 1 ? 'ies' : 'y'} in the Foliocraft inbox.`, url: '/#leads', tag: 'crm-reply' });
        return json(v);
      }
      throw new HttpError(404, 'Not found');
    }
    owner(request, env);
    if (!seg[2] && method === 'GET') return json(crm.ownerView(await crm.load(k)));
    if (seg[2] === 'settings' && method === 'POST') return json(crm.ownerView(await crm.setSettings(k, await readJson(request))));
    if (seg[2] === 'lead' && seg[3] && method === 'POST') return json(crm.ownerView(await crm.decide(k, decodeURIComponent(seg[3]), await readJson(request))));
    throw new HttpError(404, 'Not found');
  }
  if (seg[0] === 'api' && seg[1] === 'music') {
    owner(request, env);
    const k = kv(env);
    if (!seg[2] && method === 'GET') return json(await musicOwnerView(env), 200, { 'cache-control': 'no-store' });
    if (seg[2] === 'research' && method === 'POST') { await composer.research(k, env); return json(await musicOwnerView(env)); }
    if (seg[2] === 'compose' && method === 'POST') { const b = await readJson(request); return json({ song: await composer.compose(k, env, { pillar: b?.pillar || 'auto', idea: b?.idea || '', theme: b?.theme || '', mood: b?.mood || '', deity: b?.deity || '' }, { ai: composerAi(env) }) }, 201); }
    if (seg[2] === 'settings' && method === 'POST') return json(await composer.settings(k, await readJson(request)));
    if (seg[2] === 'brain' && method === 'POST') {
      const key = String((await readJson(request))?.gemini_key ?? '').trim();
      if (!/^[A-Za-z0-9_\-]{30,60}$/.test(key)) throw new HttpError(400, 'That does not look like a Google AI Studio API key (starts with AIza…)');
      const t = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(key)}`);
      if (!t.ok) throw new HttpError(400, `Google rejected the key (HTTP ${t.status}). Create one free at aistudio.google.com → Get API key`);
      await k.put(MD_GEMINI, key);
      return json(await musicOwnerView(env));
    }
    if (seg[2] === 'brain' && method === 'DELETE') { await k.delete(MD_GEMINI); return json(await musicOwnerView(env)); }
    if (seg[2] === 'song' && seg[3] && !seg[4] && method === 'GET') return json({ song: await composer.get(k, seg[3]) }, 200, { 'cache-control': 'no-store' });
    if (seg[2] === 'song' && seg[3] && !seg[4] && method === 'POST') { const b = await readJson(request); return json(await composer.decide(k, seg[3], b?.action)); }
    if (seg[2] === 'song' && seg[3] && seg[4] === 'studio' && method === 'POST') {
      const s = await composer.get(k, seg[3]);
      const j = await createJob(env, { title: s.title, theme: `${s.concept} ${s.story}`.slice(0, 600), lyrics: s.lyrics });
      await composer.attachStudio(k, s.id, j.id);
      return json({ job: view(env, request, j) }, 201);
    }
    throw new HttpError(404, 'Not found');
  }
  if (seg[0] === 'api' && seg[1] === 'growth') {
    if (seg[2] === 'runner') await runner(request, env); else owner(request, env);
    const k = kv(env);
    if (seg[2] === 'runner' && !seg[3] && method === 'GET') return json(await growth.runnerState(k));
    if (seg[2] === 'runner' && seg[3] === 'report' && method === 'POST') {
      const before = growth.ownerView(await growth.load(k));
      const rep = await readJson(request);
      const v = growth.ownerView(await growth.runnerReport(k, rep));
      if (!rep?.error && rep?.channel) await ytAuthRecovered(env); // the growth run read the channel: the login works
      const ns = v.new_subscribers.filter((x) => !before.new_subscribers.some((y) => y.id === x.id)).length;
      if (v.waiting > before.waiting) ping(env, request, { title: 'Comment replies need your OK', body: `${v.waiting - before.waiting} new repl${v.waiting - before.waiting > 1 ? 'ies' : 'y'} waiting in Growth.`, url: '/', tag: 'growth' });
      else if (ns) ping(env, request, { title: 'New subscribers', body: `${ns} new public subscriber${ns > 1 ? 's' : ''} on Sunverse.`, url: '/', tag: 'subs' });
      return json(v);
    }
    if (!seg[2] && method === 'GET') return json(growth.ownerView(await growth.load(k)));
    if (seg[2] === 'settings' && method === 'POST') return json(growth.ownerView(await growth.setSettings(k, await readJson(request))));
    if (seg[2] === 'reply' && seg[3] && method === 'POST') return json(growth.ownerView(await growth.decideReply(k, decodeURIComponent(seg[3]), await readJson(request))));
    throw new HttpError(404, 'Not found');
  }
  // Owner REST (AGENTVERSE dashboard → Song Studio), same token as MCP
  if (seg[0] === 'api' && seg[1] === 'songvideo' && seg[2] !== 'runner') {
    owner(request, env);
    const v = (j) => view(env, request, j);
    if (seg[2] === 'start' && method === 'POST') {
      // owner pressed "Start now": refresh queued/stuck jobs first so runner claims them immediately
      for (const id of await index(env)) {
        const j = await kv(env).get(jobKey(id), 'json');
        if (!j) continue;
        let changed = false;
        await kv(env).delete('sv/youtube-auth-blocked'); // owner says go: try the login again once
        if (j.status === 'ready' && j.short?.state === 'blocked') { Object.assign(j.short, { state: 'requested', attempts: 0, leaseUntil: null }); changed = true; }
        if (j.status === 'ready' && j.publish && ['failed', 'requested', 'blocked'].includes(j.publish.state)) {
          j.publish.state = 'requested';
          j.publish.attempts = 0;
          j.publish.requestedAt = nowIso();
          j.publish.leaseUntil = null;
          if (j.publish.autoTries !== undefined) j.publish.autoTries = 0;
          changed = true;
        } else if (j.status === 'failed') {
          j.status = j.analysis ? 'approved' : 'queued';
          j.attempts = 0;
          j.leaseUntil = null;
          j.error = null;
          changed = true;
        }
        if (changed) await saveJob(env, j);
      }
      if (!env.GH_DISPATCH_TOKEN) throw new HttpError(409, 'Start now needs the Cloudflare secret GH_DISPATCH_TOKEN (GitHub token with Actions: read and write on Connect-Pranav/agentverse)');
      const repo = env.GH_REPO || 'Connect-Pranav/agentverse';
      const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/songvideo.yml/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }),
        headers: { authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'agentverse-worker', 'content-type': 'application/json' } });
      if (!r.ok) throw new HttpError(502, `GitHub did not start the renderer (${r.status}${r.status === 401 || r.status === 403 || r.status === 404 ? ': check GH_DISPATCH_TOKEN access to the repo' : ''})`);
      return json({ started: true, at: nowIso() });
    }
    if (!seg[2] && method === 'GET') return json(await callTool(env, request, 'list_song_jobs'));
    if (!seg[2] && method === 'POST') return json({ job: v(await createJob(env, await readJson(request))) }, 201);
    const j = await jobOf(env, seg[2]);
    if (!seg[3] && method === 'GET') return json({ job: v(j) });
    if (!seg[3] && method === 'DELETE') { await removeJob(env, j); return json({ deleted: j.id }); }
    const ctx = ctxOf(request);
    if (seg[3] === 'audio' && method === 'PUT') { const r = await storeAudio(env, j, request.body, len, request.headers.get('content-type')); kick(env, ctx); return json({ job: v(r) }); }
    if (seg[3] === 'import' && method === 'POST') { const r = await importFromUrl(env, j, (await readJson(request)).url); kick(env, ctx); return json({ job: v(r) }); }
    if ((seg[3] === 'approve' || seg[3] === 'reject') && method === 'POST') { const r = await decide(env, j, seg[3]); if (seg[3] === 'approve') kick(env, ctx); return json({ job: v(r) }); }
    if (seg[3] === 'own' && seg[4] && method === 'PUT') return json({ job: v(await putOwnImage(env, j, Number(seg[4]), request.body, len, request.headers.get('content-type'))) });
    if (seg[3] === 'own' && !seg[4] && method === 'DELETE') return json({ job: v(await clearOwnImages(env, j)) });
    if (seg[3] === 'schedule' && method === 'POST') return json({ job: v(await setSchedule(env, j, await readJson(request))) });
    if (seg[3] === 'redo' && method === 'POST') { const r = await redoJob(env, j, await readJson(request)); kick(env, ctx); return json({ job: v(r) }); }
    if (seg[3] === 'short' && method === 'POST') { const r = await requestShort(env, j, await readJson(request)); kick(env, ctx); return json({ job: v(r) }); }
    if (seg[3] === 'publish' && method === 'POST') { const r = await requestPublish(env, j, await readJson(request)); kick(env, ctx); return json({ job: v(r) }); }
    throw new HttpError(404, 'Not found');
  }
  if (seg[0] === 'api' && seg[1] === 'songvideo' && seg[2] === 'runner') {
    await runner(request, env);
    if (seg[3] === 'claim' && method === 'POST') return json(await claim(env));
    if (seg[3] === 'pending' && method === 'GET') return json({ pending: await pending(env) });
    const j = await jobOf(env, seg[3]);
    if (seg[4] === 'audio' && method === 'GET') {
      const o = await kv(env).getWithMetadata(`sv/audio/${j.id}`, 'stream');
      if (!o?.value) throw new HttpError(404, 'Song audio not found');
      return new Response(o.value, { headers: { 'content-type': o.metadata?.mime ?? 'audio/mpeg', 'cache-control': 'no-store' } });
    }
    if (seg[4] === 'analysis' && method === 'PUT') {
      const r = await saveAnalysis(env, j, await readJson(request));
      ping(env, request, r.status === 'needs_approval'
        ? { title: 'Approve the images', body: `${songName(r)}: ${r.imageCount} images, est. ${r.estCostInr ? '₹' + r.estCostInr : '$' + r.estCostUsd}. Tap to approve.`, tag: r.id }
        : { title: 'Song analysed', body: `${songName(r)}: ${r.analysis?.mood || ''} — making ${r.imageCount} images and the video now.`, tag: r.id });
      if (r.status === 'needs_approval') {
        const c = ctxOf(request);
        const t = telegram.notifyApproval(env, {
          id: r.id,
          type: 'song',
          title: songName(r),
          estCost: r.estCostInr ? `₹${r.estCostInr}` : `$${r.estCostUsd}`,
          summary: `${r.imageCount} images · ${r.analysis?.mood || ''}`,
        });
        if (c?.waitUntil) c.waitUntil(t);
      }
      return json({ job: runnerView(r) });
    }
    if (seg[4] === 'video' && method === 'PUT') {
      let meta = null;
      try { meta = JSON.parse(url.searchParams.get('meta') ?? 'null'); } catch { throw new HttpError(400, 'meta must be JSON'); }
      const r = await putVideoPart(env, j, { body: request.body, length: len, part: url.searchParams.get('part'), parts: url.searchParams.get('parts'), meta });
      if (r.status === 'ready') ping(env, request, { title: 'Video ready 🎬', body: `${songName(r)} is ready. Tap to watch, download or post to YouTube.`, tag: r.id });
      return json({ job: { id: r.id, status: r.status } });
    }
    if (seg[4] === 'thumb' && method === 'PUT') {
      if (!(len > 0) || len > 2 * 1024 * 1024) throw new HttpError(413, 'Thumbnail must be ≤ 2 MB');
      await kv(env).put(`sv/thumb/${j.id}`, request.body);
      j.thumb = true;
      await saveJob(env, j);
      return json({ ok: true });
    }
    if (seg[4] === 'img' && seg[5] && method === 'PUT') {
      const n = Number(seg[5]);
      if (!(Number.isInteger(n) && n >= 1 && n <= MAX_IMAGES)) throw new HttpError(400, `image number must be 1–${MAX_IMAGES}`);
      if (!(len > 0) || len > 1024 * 1024) throw new HttpError(413, 'Preview image must be ≤ 1 MB');
      await kv(env).put(`sv/img/${j.id}/${n}`, request.body);
      j.imgTicket = j.imgTicket || hex(16);
      const at = nowIso();
      j.images = (j.images ?? []).filter((x) => x.n !== n).concat([{ n, summary: clean(url.searchParams.get('summary'), 300), at }]);
      await saveJob(env, j);
      return json({ ok: true, n });
    }
    if (seg[4] === 'own' && seg[5] && method === 'GET') {
      const o = await kv(env).getWithMetadata(`sv/own/${j.id}/${Number(seg[5])}`, 'stream');
      if (!o?.value) throw new HttpError(404, 'Owner image not found');
      return new Response(o.value, { headers: { 'content-type': o.metadata?.mime ?? 'image/jpeg', 'cache-control': 'no-store' } });
    }
    if (seg[4] === 'image' && method === 'POST') return cloudImage(env, (await readJson(request)).prompt);
    if (seg[4] === 'short-preview' && method === 'PUT') {
      const len = Number(request.headers.get('content-length') ?? 0);
      if (!(len > 0 && len <= 24 * 1024 * 1024)) throw new HttpError(413, 'Short preview must be under 24 MB');
      await kv(env).put(`sv/short/${j.id}`, await request.arrayBuffer(), { expirationTtl: 30 * 86400 });
      j.short = { ...(j.short || {}), preview: true };
      await saveJob(env, j);
      return json({ ok: true });
    }
    if (seg[4] === 'short-done' && method === 'POST') { const r = await markShort(env, j, await readJson(request)); ping(env, request, { title: 'Short is live', body: `${songName(r)} Short is on YouTube.`, url: r.short.url, tag: r.id + 's' }); return json({ job: { id: r.id, short: r.short } }); }
    if (seg[4] === 'progress' && method === 'POST') { const r = await saveProgress(env, j, await readJson(request)); return json({ ok: true, status: r.status }); }
    if (seg[4] === 'published' && method === 'POST') { const r = await markPublished(env, j, await readJson(request)); ping(env, request, { title: 'Live on YouTube', body: `${songName(r)} (${r.publish.privacyEffective}).`, url: r.publish.url, tag: r.id + 'p' }); return json({ job: { id: r.id, publish: r.publish } }); }
    if (seg[4] === 'video' && method === 'GET') { if (j.status !== 'ready') throw new HttpError(409, 'Video not ready'); return streamVideo(env, j, 'video.mp4', request); }
    if (seg[4] === 'thumb' && method === 'GET') { const t = await kv(env).get(`sv/thumb/${j.id}`, 'stream'); if (!t) throw new HttpError(404, 'No thumbnail'); return new Response(t, { headers: { 'content-type': 'image/jpeg' } }); }
    if (seg[4] === 'fail' && method === 'POST') { const fb = await readJson(request); const r = await failJob(env, j, fb.error, fb.stage); if (r.status === 'failed' || r.publish?.state === 'failed' || r.short?.state === 'failed') ping(env, request, { title: 'Song job failed', body: `${songName(r)}: ${String(fb.error || '').slice(0, 140)}`, tag: r.id + 'f' }); return json({ job: { id: r.id, status: r.status } }); }
  }
  // everything else: the AGENTVERSE dashboard (static assets)
  if (env.ASSETS && (method === 'GET' || method === 'HEAD')) return env.ASSETS.fetch(request);
  if (path === '/') return json({ name: 'agentverse', version: VERSION, mcp: '/mcp', ok: true });
  throw new HttpError(404, 'Not found');
}

/* ---------------- Worker heartbeat (Cloudflare Cron Trigger) ----------------
   GitHub's own schedule is best-effort and often skipped for hours. This runs inside Cloudflare every 10 minutes,
   so AGENTVERSE starts its own work: planner, song renderer wake-up, daily LinkedIn draft, hourly agents. */
async function tgSecret(env) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`agentverse-webhook:${env.TELEGRAM_BOT_TOKEN}`));
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
const LL_BASE = 'https://agentverse.aistudio09.workers.dev'; // public origin Instagram downloads the video from
async function llQueue(env, base = LL_BASE) {
  if (!env.ASSETS) return null;
  const r = await env.ASSETS.fetch(new Request(`${base}/data/littleloop/queue.json`));
  if (!r.ok || !/json/.test(r.headers.get('content-type') || '')) return null;
  return (await r.json()).reels ?? null;
}
async function heartbeat(env, when = new Date()) {
  const out = {};
  const hour = when.getUTCHours(), first = when.getUTCMinutes() < 10;
  try {
    const n = await pending(env);
    out.songsWaiting = n;
    if (n > 0) out.songRunner = env.GH_DISPATCH_TOKEN ? await kick(env, null, 'songvideo.yml') : 'GH_DISPATCH_TOKEN missing: renderer waits for the next GitHub schedule';
  } catch (e) { out.songError = String(e?.message ?? e).slice(0, 200); }
  if (first && env.GH_DISPATCH_TOKEN) {
    const wf = ['growth.yml', 'leadgen.yml'];
    if (hour % 2 === 0) wf.push('agents.yml');
    out.dispatched = {};
    for (const w of wf) out.dispatched[w] = await kick(env, null, w);
  }
  // Approved LinkedIn posts go live in their slot (Wed 4:00 PM / Fri 3:30 PM IST).
  try {
    const synced = await signal.syncWorkApprovals(kv(env), env, when.getTime());
    if (synced.length) out.linkedinScheduled = synced.map((x) => `${x.id} -> ${x.missed ? 'now (slot was missed)' : x.scheduled_for}`);
    const done = await signal.publishDueLinkedIn(kv(env), env, when.getTime());
    if (done.length) out.linkedinPublished = done.map((d) => `${d.id}: ${d.ok === false ? d.error : d.status || d.mode || 'ok'}`);
  } catch (e) { out.linkedinPublishError = String(e?.message ?? e).slice(0, 200); }
  try {
    // comments on recent posts: checked and answered every 3 hours, not only before the next draft
    const st = await signal.load(kv(env));
    if (await engagement.engagementDue(kv(env), st, when.getTime())) {
      const rep = await engagement.checkEngagement(kv(env), env, st, { ai: (system, prompt) => cloudBrain(env, { system, prompt, quick: true }).then((r) => r.text) });
      out.engagement = `${rep.status}: ${rep.comments_seen} comment(s), ${rep.replies.filter((r) => r.posted).length} replied`;
    }
  } catch (e) { out.engagementError = String(e?.message ?? e).slice(0, 200); }
  // 09:30 IST on LinkedIn slot days only: the day's draft, so the owner can approve it before the afternoon slot.
  if (first && hour === 4 && isSlotDay('linkedin', when)) {
    try {
      const k = kv(env);
      const st = await signal.load(k);
      const waiting = Object.values(st.drafts || {}).find((d) => ['draft', 'waiting_approval', 'scheduled'].includes(d?.status));
      if (waiting) out.signal = `previous post ${waiting.id} is still ${waiting.status}: no new draft`;
      else if (!st.drafts?.[`post_${signal.todayDate()}`]) {
        const r = await signal.runLinkedinPostGenerator(k, env, { trigger: 'worker_cron', time: when.toISOString(), ai: (system, prompt) => cloudBrain(env, { system, prompt, quick: true }).then((x) => x.text) });
        out.signal = r.generation_status;
      } else out.signal = 'already drafted today';
    } catch (e) { out.signalError = String(e?.message ?? e).slice(0, 200); }
  }
  // LittleLoop: publish the reel of the day, verify it, report on Telegram.
  try { const r = await ll.tick(env, kv(env), { now: when.getTime(), base: env.PUBLIC_ORIGIN || LL_BASE, queue: await llQueue(env).catch(() => null) }); if (Object.keys(r).length) out.littleloop = r; } catch (e) { out.littleloopError = String(e?.message ?? e).slice(0, 200); }
  // MD · Music Director: 06:30 IST daily research + one new draft song (push when ready)
  if (first && hour === 1) {
    try {
      const r = await composer.daily(kv(env), env, { ai: composerAi(env), fetchImpl: fetch, now: when.getTime() });
      out.music = { research: r.research, compose: r.compose };
      if (r.song) await push.notify(kv(env), { url: '/#music', title: 'MD composed a new song', body: `"${r.song.title}" is ready for your review in MD · Music Director.`, tag: 'md' });
    } catch (e) { out.musicError = String(e?.message ?? e).slice(0, 200); }
  }
  try { const gh = await doctor.githubRuns(env, kv(env)); out.github = gh.ok ? 'ok' : gh.error; } catch (_) {}
  try { await kv(env).put('system/heartbeat', JSON.stringify({ at: when.toISOString(), ...out }), { expirationTtl: 7 * 86400 }); } catch (_) {}
  return out;
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(heartbeat(env, new Date(event.scheduledTime)).catch((e) => console.error('heartbeat', e)));
  },
  async fetch(request, env, ctx) {
    if (ctx) CTX.set(request, ctx);
    try {
      return await route(request, env);
    } catch (e) {
      if (e instanceof HttpError || e instanceof growth.GrowthError || e instanceof crm.CrmError || e instanceof composer.MusicError) return json({ error: e.message }, e.status);
      console.error('error', e?.stack ?? e);
      return json({ error: `Internal error: ${String(e?.message ?? e).slice(0, 300)}` }, 500);
    }
  },
};
