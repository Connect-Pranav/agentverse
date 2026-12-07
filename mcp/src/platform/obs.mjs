// OBSERVABILITY — Langfuse/OpenTelemetry-style traces, cost tracking, evaluations and audit log, stored in KV.
// Costs are only computed when a price is configured (PRICE_<PROVIDER>_IN / _OUT, USD per 1M tokens);
// otherwise cost is reported as null ("unpriced"), never guessed.
import { redact } from './guardrails.mjs';

const day = (d = new Date()) => d.toISOString().slice(0, 10);
const rid = (p) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const FREE = new Set(['cloud_brain', 'gemini', 'groq', 'workers_ai']);

export function priceOf(env, provider, tin = 0, tout = 0) {
  const pin = Number(env?.[`PRICE_${provider.toUpperCase()}_IN`]);
  const pout = Number(env?.[`PRICE_${provider.toUpperCase()}_OUT`]);
  if (FREE.has(provider)) return 0;
  if (Number.isFinite(pin) && Number.isFinite(pout)) return Math.round(((tin * pin + tout * pout) / 1e6) * 1e6) / 1e6;
  return null;
}

async function pushIndex(kv, key, item, max) {
  const arr = (await kv.get(key, 'json')) ?? [];
  arr.unshift(item);
  await kv.put(key, JSON.stringify(arr.slice(0, max)), { expirationTtl: 30 * 86400 });
}

export async function audit(kv, { actor = 'system', action, decision = 'allow', reason = '', target = '' }) {
  await pushIndex(kv, 'plat/audit', { at: new Date().toISOString(), actor, action, decision, reason: redact(reason).slice(0, 300), target: redact(target).slice(0, 120) }, 300);
}
export const auditLog = async (kv, n = 50) => ((await kv.get('plat/audit', 'json')) ?? []).slice(0, n);

export function tracer(kv, env, name, attrs = {}) {
  const t = { id: rid('tr'), name, at: new Date().toISOString(), t0: Date.now(), attrs: { ...attrs }, spans: [], generations: [], status: 'ok', score: null };
  return {
    id: t.id,
    async span(spanName, fn, a = {}) {
      const s = { id: rid('sp'), name: spanName, start: Date.now(), attrs: a, status: 'ok' };
      try { return await fn(); } catch (e) { s.status = 'error'; s.error = redact(String(e?.message ?? e)).slice(0, 200); throw e; } finally { s.ms = Date.now() - s.start; t.spans.push(s); }
    },
    generation(g) {
      const cost = priceOf(env, g.provider, g.tokens_in, g.tokens_out);
      t.generations.push({ provider: g.provider, model: g.model, tokens_in: g.tokens_in ?? 0, tokens_out: g.tokens_out ?? 0, ms: g.ms ?? 0, ok: g.ok !== false, cost_usd: cost, error: g.error ? redact(g.error).slice(0, 160) : undefined });
    },
    score(v) { t.score = v; },
    set(a) { Object.assign(t.attrs, a); },
    async end(status = 'ok', output = '') {
      t.status = status; t.ms = Date.now() - t.t0; t.output = redact(String(output)).slice(0, 600);
      const cost = t.generations.reduce((s, g) => (g.cost_usd == null ? s : s + g.cost_usd), 0);
      const unpriced = t.generations.some((g) => g.cost_usd == null);
      const tin = t.generations.reduce((s, g) => s + g.tokens_in, 0), tout = t.generations.reduce((s, g) => s + g.tokens_out, 0);
      try {
        await kv.put(`plat/trace/${t.id}`, JSON.stringify(t), { expirationTtl: 14 * 86400 });
        await pushIndex(kv, 'plat/traces', { id: t.id, name, at: t.at, status, ms: t.ms, score: t.score, cost_usd: unpriced ? null : cost, generations: t.generations.length, agent: t.attrs.agent ?? null }, 200);
        const dk = `plat/day/${day()}`;
        const d = (await kv.get(dk, 'json')) ?? { day: day(), traces: 0, failed: 0, tokens_in: 0, tokens_out: 0, cost_usd: 0, unpriced_calls: 0, by_provider: {} };
        d.traces += 1; if (status !== 'ok') d.failed += 1; d.tokens_in += tin; d.tokens_out += tout; d.cost_usd = Math.round((d.cost_usd + cost) * 1e6) / 1e6;
        for (const g of t.generations) {
          const p = (d.by_provider[g.provider] ??= { calls: 0, failed: 0, tokens_in: 0, tokens_out: 0, ms: 0 });
          p.calls += 1; if (!g.ok) p.failed += 1; p.tokens_in += g.tokens_in; p.tokens_out += g.tokens_out; p.ms += g.ms;
          if (g.cost_usd == null) d.unpriced_calls += 1;
        }
        await kv.put(dk, JSON.stringify(d), { expirationTtl: 60 * 86400 });
      } catch (e) { console.error('[obs] persist failed', e?.message); }
      return t;
    },
  };
}

export const listTraces = async (kv, n = 30) => ((await kv.get('plat/traces', 'json')) ?? []).slice(0, n);
export const getTrace = (kv, id) => kv.get(`plat/trace/${String(id).replace(/[^a-z0-9_]/gi, '')}`, 'json');
export const dayStats = async (kv, d = day()) => (await kv.get(`plat/day/${d}`, 'json')) ?? { day: d, traces: 0, failed: 0, tokens_in: 0, tokens_out: 0, cost_usd: 0, unpriced_calls: 0, by_provider: {} };

// OpenTelemetry-compatible export (OTLP/JSON resourceSpans) so any OTel collector can ingest a trace.
export function toOtlp(t) {
  const ns = (ms) => String(BigInt(Math.round(ms)) * 1000000n);
  const t0 = Date.parse(t.at);
  const attr = (k, v) => ({ key: k, value: typeof v === 'number' ? { doubleValue: v } : { stringValue: String(v) } });
  return { resourceSpans: [{ resource: { attributes: [attr('service.name', 'agentverse')] }, scopeSpans: [{ scope: { name: 'agentverse.platform' }, spans: [
    { traceId: t.id.replace(/[^a-f0-9]/gi, '').padEnd(32, '0').slice(0, 32), spanId: '0000000000000001', name: t.name, startTimeUnixNano: ns(t0), endTimeUnixNano: ns(t0 + (t.ms ?? 0)), status: { code: t.status === 'ok' ? 1 : 2 }, attributes: Object.entries(t.attrs ?? {}).map(([k, v]) => attr(k, v)) },
    ...(t.spans ?? []).map((s, i) => ({ traceId: t.id.replace(/[^a-f0-9]/gi, '').padEnd(32, '0').slice(0, 32), spanId: String(i + 2).padStart(16, '0'), parentSpanId: '0000000000000001', name: s.name, startTimeUnixNano: ns(s.start), endTimeUnixNano: ns(s.start + (s.ms ?? 0)), status: { code: s.status === 'ok' ? 1 : 2 } })),
  ] }] }] };
}

// Rule-based evaluations (no model needed, so they cost nothing).
export function evaluate(output, { expectJson = false, minChars = 1, maxChars = 100000, mustInclude = [], mustNotInclude = [], requireSource = false } = {}) {
  const t = String(output ?? '');
  const checks = [];
  const add = (name, pass, detail = '') => checks.push({ name, pass: Boolean(pass), detail });
  add('length', t.length >= minChars && t.length <= maxChars, `${t.length} chars`);
  if (expectJson) { let ok = false; try { const a = t.indexOf('{'), z = t.lastIndexOf('}'); JSON.parse(t.slice(a, z + 1)); ok = true; } catch { /* not json */ } add('valid_json', ok); }
  for (const m of mustInclude) add(`includes:${m}`, t.toLowerCase().includes(String(m).toLowerCase()));
  for (const m of mustNotInclude) add(`excludes:${m}`, !t.toLowerCase().includes(String(m).toLowerCase()));
  if (requireSource) add('has_source', /https?:\/\//.test(t));
  add('no_secrets', redact(t) === t);
  const passed = checks.filter((c) => c.pass).length;
  return { score: checks.length ? Math.round((passed / checks.length) * 100) / 100 : 1, passed: passed === checks.length, checks };
}
