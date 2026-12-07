// /api/platform/* router. Owner-token only. Added additively: any failure here is isolated to these routes.
import * as obs from './obs.mjs';
import * as memory from './memory.mjs';
import * as rag from './rag.mjs';
import * as gateway from './gateway.mjs';
import * as guard from './guardrails.mjs';
import * as orchestrator from './orchestrator.mjs';
import { AGENTS, DEPARTMENTS } from './registry.mjs';
import { inventory } from './connectivity.mjs';

const J = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

// deps: { kv, env, readJson, hooks } — the caller has already verified the owner token.
export async function handle(seg, method, request, deps) {
  const { kv, env, readJson, hooks = {} } = deps;
  const ctx = { kv, env, hooks };
  const s1 = seg[2];
  if (!s1 && method === 'GET') {
    const [inv, today, traces] = [inventory(env, hooks), await obs.dayStats(kv), await obs.listTraces(kv, 10)];
    return J({ ok: true, ...inv, today, recent_traces: traces });
  }
  if (s1 === 'agents' && method === 'GET') return J({ ok: true, departments: DEPARTMENTS, agents: AGENTS.map(({ system, ...a }) => a) });
  if (s1 === 'run' && method === 'POST') return J(await orchestrator.run(ctx, await readJson(request, 64 * 1024)));
  if (s1 === 'traces' && method === 'GET') return J({ ok: true, traces: await obs.listTraces(kv, 50) });
  if (s1 === 'trace' && seg[3]) {
    const t = await obs.getTrace(kv, seg[3]);
    if (!t) return J({ ok: false, error: 'NOT_FOUND' }, 404);
    return seg[4] === 'otlp' ? J(obs.toOtlp(t)) : J({ ok: true, trace: t });
  }
  if (s1 === 'cost' && method === 'GET') return J({ ok: true, today: await obs.dayStats(kv) });
  if (s1 === 'audit' && method === 'GET') return J({ ok: true, audit: await obs.auditLog(kv, 100) });
  if (s1 === 'models' && method === 'GET') return J({ ok: true, models: gateway.status(env, hooks) });
  if (s1 === 'memory') {
    if (method === 'GET') return J({ ok: true, items: await memory.recall(kv, { scope: new URL(request.url).searchParams.get('scope') || 'global', q: new URL(request.url).searchParams.get('q') || '', limit: 30 }) });
    if (method === 'POST') { const b = await readJson(request, 16 * 1024); return J({ ok: true, item: await memory.remember(kv, b) }, 201); }
    if (method === 'DELETE') { const b = await readJson(request, 4 * 1024); return J({ ok: true, removed: await memory.forget(kv, b) }); }
  }
  if (s1 === 'rag') {
    if (seg[3] === 'query' && method === 'POST') { const b = await readJson(request, 8 * 1024); return J({ ok: true, ...(await rag.query(kv, env, String(b.q ?? ''), { k: Number(b.k) || 4 })) }); }
    if (method === 'GET') return J({ ok: true, docs: await rag.listDocs(kv) });
    if (method === 'POST') { try { return J({ ok: true, ...(await rag.ingest(kv, env, await readJson(request, 256 * 1024))) }, 201); } catch (e) { return J({ ok: false, error: String(e.message) }, 400); } }
    if (method === 'DELETE') { const b = await readJson(request, 4 * 1024); await rag.remove(kv, String(b.id ?? '')); return J({ ok: true }); }
  }
  if (s1 === 'eval' && method === 'POST') { const b = await readJson(request, 128 * 1024); return J({ ok: true, ...obs.evaluate(b.output, b.rules ?? {}) }); }
  if (s1 === 'check' && method === 'POST') { const b = await readJson(request, 64 * 1024); return J({ ok: true, public: guard.checkPublicContent(b.text), injection: guard.scanInjection(b.text) }); }
  return J({ ok: false, error: 'NOT_FOUND' }, 404);
}
