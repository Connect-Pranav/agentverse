// RAG ENGINE — knowledge retrieval with citations. Zero-cost default: BM25 lexical ranking in the Worker.
// Optional hybrid mode: set RAG_EMBEDDINGS=on to add Workers AI embeddings (uses the free AI allowance, so it is capped).
import { redact, scanInjection } from './guardrails.mjs';

const MAX_DOCS = 80;
const toks = (s) => String(s ?? '').toLowerCase().match(/[a-z0-9]{2,}/g) ?? [];

export function chunkText(text, words = 110, overlap = 20) {
  const w = String(text ?? '').split(/\s+/).filter(Boolean);
  const out = [];
  for (let i = 0; i < w.length; i += words - overlap) { out.push(w.slice(i, i + words).join(' ')); if (i + words >= w.length) break; }
  return out;
}

async function embed(env, texts) {
  if (env?.RAG_EMBEDDINGS !== 'on' || !env?.AI) return null;
  try {
    const r = await env.AI.run('@cf/baai/bge-small-en-v1.5', { text: texts });
    return Array.isArray(r?.data) ? r.data : null;
  } catch (e) { console.error('[rag] embed failed', e?.message); return null; }
}
const cos = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return d / (Math.sqrt(x * y) || 1); };

export async function ingest(kv, env, { id, title, source = '', text, tags = [] }) {
  const body = redact(String(text ?? '')).trim();
  if (!body) throw new Error('text is required');
  const docs = (await kv.get('plat/rag/docs', 'json')) ?? [];
  const docId = String(id || `d_${Date.now().toString(36)}`).replace(/[^a-z0-9_.-]/gi, '_').slice(0, 60);
  if (!docs.some((d) => d.id === docId) && docs.length >= MAX_DOCS) throw new Error(`knowledge base is full (${MAX_DOCS} documents); remove one first`);
  const chunks = chunkText(body);
  const vecs = await embed(env, chunks);
  await kv.put(`plat/rag/doc/${docId}`, JSON.stringify({ id: docId, title: String(title || docId).slice(0, 120), source: String(source).slice(0, 300), tags: tags.slice(0, 8), chunks, vecs: vecs ? vecs.map((v) => v.map((n) => Math.round(n * 1e4) / 1e4)) : null }));
  const next = [{ id: docId, title: String(title || docId).slice(0, 120), source, chunks: chunks.length, embeddings: Boolean(vecs), at: new Date().toISOString() }, ...docs.filter((d) => d.id !== docId)];
  await kv.put('plat/rag/docs', JSON.stringify(next));
  return { id: docId, chunks: chunks.length, embeddings: Boolean(vecs) };
}

export async function remove(kv, id) {
  const docs = (await kv.get('plat/rag/docs', 'json')) ?? [];
  await kv.put('plat/rag/docs', JSON.stringify(docs.filter((d) => d.id !== id)));
  await kv.delete(`plat/rag/doc/${String(id).replace(/[^a-z0-9_.-]/gi, '_')}`);
}
export const listDocs = async (kv) => (await kv.get('plat/rag/docs', 'json')) ?? [];

export async function query(kv, env, q, { k = 4 } = {}) {
  const docs = await listDocs(kv);
  const loaded = (await Promise.all(docs.map((d) => kv.get(`plat/rag/doc/${d.id}`, 'json')))).filter(Boolean);
  const all = loaded.flatMap((d) => d.chunks.map((text, i) => ({ doc: d.id, title: d.title, source: d.source, i, text, vec: d.vecs?.[i] ?? null, tf: null })));
  if (!all.length) return { hits: [], mode: 'empty' };
  const qt = toks(q);
  const N = all.length; const avg = all.reduce((s, c) => s + toks(c.text).length, 0) / N || 1;
  const df = new Map();
  for (const c of all) { c.tf = new Map(); for (const t of toks(c.text)) c.tf.set(t, (c.tf.get(t) ?? 0) + 1); for (const t of c.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1); }
  const bm25 = (c) => { const len = [...c.tf.values()].reduce((a, b) => a + b, 0); let s = 0; for (const t of new Set(qt)) { const f = c.tf.get(t) ?? 0; if (!f) continue; const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5)); s += idf * ((f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (len / avg)))); } return s; };
  let mode = 'bm25';
  const qv = all.some((c) => c.vec) ? (await embed(env, [q]))?.[0] : null;
  const scored = all.map((c) => { const lex = bm25(c); const sem = qv && c.vec ? cos(qv, c.vec) : 0; return { c, lex, sem }; });
  if (qv) mode = 'hybrid';
  const maxLex = Math.max(...scored.map((s) => s.lex), 1e-9);
  const ranked = scored.map((s) => ({ ...s, score: qv ? 0.5 * (s.lex / maxLex) + 0.5 * Math.max(0, s.sem) : s.lex })).filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
  return { mode, hits: ranked.map((s) => ({ doc: s.c.doc, title: s.c.title, source: s.c.source, chunk: s.c.i, score: Math.round(s.score * 1000) / 1000, text: s.c.text, untrusted: true, injection: scanInjection(s.c.text).flagged })) };
}
