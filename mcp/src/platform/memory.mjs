// MEMORY ENGINE — short-term (expires) and long-term (kept) context per scope, stored in KV. Secrets are redacted before saving.
import { redact } from './guardrails.mjs';

const MAX = 200;
const key = (scope) => `plat/mem/${String(scope).replace(/[^a-z0-9_.-]/gi, '_').slice(0, 60)}`;
const toks = (s) => String(s ?? '').toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];

export async function remember(kv, { scope = 'global', text, tags = [], kind = 'long', ttlHours = 24 }) {
  const clean = redact(String(text ?? '')).trim().slice(0, 1200);
  if (!clean) throw new Error('text is required');
  const arr = (await kv.get(key(scope), 'json')) ?? [];
  const item = { id: `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, at: new Date().toISOString(), text: clean, tags: tags.slice(0, 8).map(String), kind: kind === 'short' ? 'short' : 'long' };
  if (item.kind === 'short') item.exp = Date.now() + Math.max(1, ttlHours) * 3600e3;
  arr.unshift(item);
  await kv.put(key(scope), JSON.stringify(arr.slice(0, MAX)));
  return item;
}

export async function recall(kv, { scope = 'global', q = '', limit = 8 } = {}) {
  const now = Date.now();
  const arr = ((await kv.get(key(scope), 'json')) ?? []).filter((m) => !m.exp || m.exp > now);
  if (!q) return arr.slice(0, limit);
  const qt = new Set(toks(q));
  return arr.map((m) => ({ m, s: toks(m.text + ' ' + m.tags.join(' ')).filter((x) => qt.has(x)).length })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || b.m.at.localeCompare(a.m.at)).slice(0, limit).map((x) => x.m);
}

export async function forget(kv, { scope = 'global', id }) {
  const arr = (await kv.get(key(scope), 'json')) ?? [];
  const next = arr.filter((m) => m.id !== id);
  await kv.put(key(scope), JSON.stringify(next));
  return arr.length - next.length;
}
