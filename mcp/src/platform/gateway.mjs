// MODEL GATEWAY — one call, many models (diagram: "GPT · Claude · Gemini"). Free providers first; paid providers
// (Anthropic / OpenAI) are used only when ALLOW_PAID_MODELS=true AND a key is set, so nothing can bill by surprise.
// Every call is budget-checked, traced (obs) and falls through to the next provider on failure.
import { takeBudget, redact } from './guardrails.mjs';

const j = async (url, opt = {}, ms = 60000) => {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await (opt.fetchImpl ?? fetch)(url, { ...opt, fetchImpl: undefined, signal: ctl.signal });
    const txt = await r.text();
    if (!r.ok) throw new Error(`HTTP ${r.status} ${txt.slice(0, 120)}`);
    return JSON.parse(txt);
  } finally { clearTimeout(t); }
};
const msgs = (system, prompt) => [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }];
const approxTok = (s) => Math.ceil(String(s ?? '').length / 4);

// Each provider: { id, free, enabled(env, hooks), run(env, {system, prompt, max}, hooks) -> { text, model, tokens_in?, tokens_out? } }
export const PROVIDERS = [
  { id: 'cloud_brain', free: true, label: 'AGENTVERSE cloud brain (free)', enabled: (env, h) => typeof h.cloudBrain === 'function',
    run: async (env, a, h) => { const r = await h.cloudBrain(env, { system: a.system, prompt: a.prompt, quick: a.quick }); return { text: r.text, model: r.model }; } },
  { id: 'gemini', free: true, label: 'Google Gemini (free tier)', enabled: (env) => Boolean(env.GEMINI_API_KEY),
    run: async (env, a, h) => {
      let model = env.GEMINI_MODEL;
      if (!model) {
        const m = await j(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${env.GEMINI_API_KEY}`, { fetchImpl: h.fetchImpl }, 15000);
        model = (m.models ?? []).map((x) => x.name.replace('models/', '')).filter((n) => /^gemini-[\d.]+-flash$/.test(n)).sort().pop();
        if (!model) throw new Error('no gemini flash model available');
      }
      const r = await j(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`, { method: 'POST', headers: { 'content-type': 'application/json' }, fetchImpl: h.fetchImpl,
        body: JSON.stringify({ ...(a.system ? { systemInstruction: { parts: [{ text: a.system }] } } : {}), contents: [{ role: 'user', parts: [{ text: a.prompt }] }], generationConfig: { maxOutputTokens: a.max } }) });
      const text = r.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') ?? '';
      return { text, model, tokens_in: r.usageMetadata?.promptTokenCount, tokens_out: r.usageMetadata?.candidatesTokenCount };
    } },
  { id: 'groq', free: true, label: 'Groq (free tier)', enabled: (env) => Boolean(env.GROQ_API_KEY),
    run: async (env, a, h) => {
      const model = env.GROQ_MODEL || 'llama-3.3-70b-versatile';
      const r = await j('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${env.GROQ_API_KEY}`, 'content-type': 'application/json' }, fetchImpl: h.fetchImpl, body: JSON.stringify({ model, messages: msgs(a.system, a.prompt), max_tokens: a.max }) });
      return { text: r.choices?.[0]?.message?.content ?? '', model, tokens_in: r.usage?.prompt_tokens, tokens_out: r.usage?.completion_tokens };
    } },
  { id: 'openrouter', free: true, label: 'OpenRouter (set a :free model)', enabled: (env) => Boolean(env.OPENROUTER_API_KEY && env.OPENROUTER_MODEL),
    run: async (env, a, h) => {
      const r = await j('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${env.OPENROUTER_API_KEY}`, 'content-type': 'application/json' }, fetchImpl: h.fetchImpl, body: JSON.stringify({ model: env.OPENROUTER_MODEL, messages: msgs(a.system, a.prompt), max_tokens: a.max }) });
      return { text: r.choices?.[0]?.message?.content ?? '', model: env.OPENROUTER_MODEL, tokens_in: r.usage?.prompt_tokens, tokens_out: r.usage?.completion_tokens };
    } },
  { id: 'anthropic', free: false, label: 'Anthropic Claude (paid, opt-in)', enabled: (env) => env.ALLOW_PAID_MODELS === 'true' && Boolean(env.ANTHROPIC_API_KEY),
    run: async (env, a, h) => {
      const model = env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
      const r = await j('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, fetchImpl: h.fetchImpl,
        body: JSON.stringify({ model, max_tokens: a.max, ...(a.system ? { system: a.system } : {}), messages: [{ role: 'user', content: a.prompt }] }) });
      return { text: (r.content ?? []).map((c) => c.text ?? '').join(''), model, tokens_in: r.usage?.input_tokens, tokens_out: r.usage?.output_tokens };
    } },
  { id: 'openai', free: false, label: 'OpenAI GPT (paid, opt-in)', enabled: (env) => env.ALLOW_PAID_MODELS === 'true' && Boolean(env.OPENAI_API_KEY && env.OPENAI_MODEL),
    run: async (env, a, h) => {
      const r = await j('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, 'content-type': 'application/json' }, fetchImpl: h.fetchImpl, body: JSON.stringify({ model: env.OPENAI_MODEL, messages: msgs(a.system, a.prompt), max_completion_tokens: a.max }) });
      return { text: r.choices?.[0]?.message?.content ?? '', model: env.OPENAI_MODEL, tokens_in: r.usage?.prompt_tokens, tokens_out: r.usage?.completion_tokens };
    } },
];

export function status(env, hooks = {}) {
  return PROVIDERS.map((p) => ({ id: p.id, label: p.label, free: p.free, enabled: Boolean(p.enabled(env, hooks)) }));
}

// call(): returns { text, provider, model } or throws with every provider's reason.
export async function call(kv, env, { system = '', prompt, max = 900, quick = false, prefer = null, trace = null }, hooks = {}) {
  if (!String(prompt ?? '').trim()) throw new Error('prompt is required');
  const order = [...PROVIDERS].filter((p) => p.enabled(env, hooks)).sort((a, b) => (a.id === prefer ? -1 : b.id === prefer ? 1 : 0));
  if (!order.length) throw new Error('no model provider is enabled (cloud brain missing and no API keys set)');
  const errs = [];
  for (const p of order) {
    const b = await takeBudget(kv, env, p.id, p.free);
    if (!b.ok) { errs.push(`${p.id}: daily budget ${b.cap} reached`); continue; }
    const t0 = Date.now();
    try {
      const r = await p.run(env, { system, prompt, max, quick }, hooks);
      if (!String(r.text ?? '').trim()) throw new Error('empty response');
      trace?.generation({ provider: p.id, model: r.model, tokens_in: r.tokens_in ?? approxTok(system + prompt), tokens_out: r.tokens_out ?? approxTok(r.text), ms: Date.now() - t0 });
      return { text: String(r.text).replace(/<think>[\s\S]*?<\/think>/g, '').trim(), provider: p.id, model: r.model };
    } catch (e) {
      const msg = redact(String(e?.message ?? e)).slice(0, 140);
      trace?.generation({ provider: p.id, model: '-', ms: Date.now() - t0, ok: false, error: msg });
      errs.push(`${p.id}: ${msg}`);
    }
  }
  throw new Error(`every model provider failed — ${errs.join(' | ')}`);
}
