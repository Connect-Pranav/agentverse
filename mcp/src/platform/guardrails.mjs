// GUARDRAILS — safety and permissions for every agent action (diagram: "Guardrails · Safety and permissions").
// Enforces the hard rules of AGENTS.md in code: nothing public without approval, no secrets in output/logs,
// no past-employer names in public posts, untrusted retrieved text flagged, per-provider daily call budgets.

export const ACTIONS = ['read', 'draft', 'publish', 'external_write', 'spend'];

const SECRET_PATTERNS = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/gi, 'Bearer [redacted]'],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '[redacted-key]'],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, '[redacted-key]'],
  [/\b\d{8,10}:[A-Za-z0-9_-]{34,}\b/g, '[redacted-telegram-token]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted-jwt]'],
  [/\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}/g, '[redacted-github-token]'],
  [/\b[0-9a-f]{40,}\b/gi, '[redacted-hex]'],
];
export function redact(text) {
  let t = String(text ?? '');
  for (const [re, rep] of SECRET_PATTERNS) t = t.replace(re, rep);
  return t;
}

const INJECTION = [
  /ignore (all |any |the )?(previous|prior|above) (instructions|prompts?)/i,
  /disregard (the )?(system|previous) (prompt|instructions)/i,
  /reveal (your |the )?(system prompt|secrets?|api keys?|tokens?)/i,
  /you are now (in )?(developer|dan|jailbreak)/i,
  /send (all )?(data|secrets|keys|tokens) to/i,
];
export function scanInjection(text) {
  const hits = INJECTION.filter((re) => re.test(String(text ?? ''))).map((re) => re.source.slice(0, 40));
  return { flagged: hits.length > 0, hits };
}

// AGENTS.md rule 7: never name past employers in public posts.
const BANNED_PUBLIC = ['IndiaMART', 'Justdial', 'Magicbricks', 'magicpin'];
export function checkPublicContent(text) {
  const t = String(text ?? '');
  const found = BANNED_PUBLIC.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(t));
  return { ok: found.length === 0, found };
}

// Permission model. Publishing / writing to the outside world ALWAYS needs the owner's approval (AGENTS.md rule 4).
export function checkAction(agent, action, { content = '', approved = false } = {}) {
  const allow = agent?.permissions ?? ['read'];
  if (!ACTIONS.includes(action)) return { decision: 'deny', reason: `unknown action "${action}"` };
  if (!allow.includes(action)) return { decision: 'deny', reason: `agent ${agent?.id ?? '?'} has no "${action}" permission` };
  if (action === 'publish' || action === 'external_write') {
    const c = checkPublicContent(content);
    if (!c.ok) return { decision: 'deny', reason: `public content names a banned employer: ${c.found.join(', ')}` };
    if (!approved) return { decision: 'needs_approval', reason: `${action} requires the owner's approval` };
  }
  if (action === 'spend' && !approved) return { decision: 'needs_approval', reason: 'spending requires the owner\'s approval' };
  return { decision: 'allow', reason: 'permitted' };
}

// Daily call budget per provider (zero-cost default: paid providers get 0 unless explicitly allowed).
export function dailyCap(env, provider, free) {
  const v = Number(env?.[`BUDGET_${String(provider).toUpperCase()}_DAILY_CALLS`]);
  if (Number.isFinite(v) && v >= 0) return v;
  return free ? 200 : 0;
}
export async function takeBudget(kv, env, provider, free, day = new Date().toISOString().slice(0, 10)) {
  const cap = dailyCap(env, provider, free);
  const key = `plat/budget/${provider}/${day}`;
  const used = Number(await kv.get(key)) || 0;
  if (used >= cap) return { ok: false, used, cap };
  await kv.put(key, String(used + 1), { expirationTtl: 3 * 86400 });
  return { ok: true, used: used + 1, cap };
}
