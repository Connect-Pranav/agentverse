// CONNECTIVITY & INFRASTRUCTURE inventory — what each box in the diagram really is on this deployment.
// state: live (verified from bindings/secrets present) | partial | substituted (a free equivalent is used) | planned (not built).
import { status as modelStatus } from './gateway.mjs';
import { AGENTS, DEPARTMENTS } from './registry.mjs';

const has = (env, k) => Boolean(env?.[k] && String(env[k]).trim());

export function inventory(env, hooks = {}) {
  const items = [
    { group: 'Execution & Integration', name: 'Cloudflare Worker (API + dashboard)', state: 'live', note: 'This request is being served by it.' },
    { group: 'Execution & Integration', name: 'GitHub Actions (long jobs, video, scans)', state: has(env, 'GH_DISPATCH_TOKEN') ? 'live' : 'partial', note: has(env, 'GH_DISPATCH_TOKEN') ? 'Worker can dispatch workflows.' : 'Workflows run on their own schedule; instant start needs GH_DISPATCH_TOKEN.' },
    { group: 'Execution & Integration', name: 'Telegram (approvals)', state: has(env, 'TELEGRAM_BOT_TOKEN') ? 'live' : 'partial', note: has(env, 'TELEGRAM_BOT_TOKEN') ? 'Secret set.' : 'Using the built-in default token; move it to the TELEGRAM_BOT_TOKEN secret.' },
    { group: 'Execution & Integration', name: 'LinkedIn publishing', state: has(env, 'LINKEDIN_ACCESS_TOKEN') ? 'live' : 'partial', note: has(env, 'LINKEDIN_ACCESS_TOKEN') ? 'Token present (publish still needs approval).' : 'Not connected; drafts only.' },
    { group: 'Execution & Integration', name: 'YouTube', state: 'live', note: 'OAuth handled in Keys → YouTube.' },
    { group: 'Execution & Integration', name: 'Adobe Express', state: has(env, 'ADOBE_CLIENT_ID') && has(env, 'ADOBE_CLIENT_SECRET') ? 'partial' : 'planned', note: 'API access is blocked for the personal Adobe account; Worker-rendered visuals are used instead.' },
    { group: 'Execution & Integration', name: 'n8n / Make workflow automation', state: 'substituted', note: 'GitHub Actions + Worker cron replace it at zero cost.' },
    { group: 'Execution & Integration', name: 'API gateway & webhooks', state: 'live', note: 'Cloudflare Worker routes; Telegram callback webhook.' },
    { group: 'Data & Infrastructure', name: 'Database (PostgreSQL)', state: 'substituted', note: 'Cloudflare KV holds all state (single source of truth).' },
    { group: 'Data & Infrastructure', name: 'Cache / queue (Redis)', state: 'substituted', note: 'KV with TTL + cron heartbeat.' },
    { group: 'Data & Infrastructure', name: 'Object storage (S3)', state: 'substituted', note: 'KV binary values for media; no R2 bucket attached.' },
    { group: 'Data & Infrastructure', name: 'Vector store', state: has(env, 'AI') && env.RAG_EMBEDDINGS === 'on' ? 'partial' : 'substituted', note: 'BM25 lexical search in KV; embeddings optional via RAG_EMBEDDINGS=on (capped free Workers AI).' },
    { group: 'Data & Infrastructure', name: 'Hosting', state: 'live', note: 'Cloudflare Workers.' },
    { group: 'Data & Infrastructure', name: 'Secrets manager', state: 'live', note: 'Worker secrets + GitHub secrets; checked in Keys.' },
    { group: 'Monitoring & Governance', name: 'Traces, evals, audit log', state: env?.MEDIA ? 'live' : 'planned', note: 'Stored in KV; OTLP/JSON export per trace.' },
    { group: 'Monitoring & Governance', name: 'Cost tracking', state: 'live', note: 'Tokens always counted; USD only where PRICE_<PROVIDER>_IN/OUT is set.' },
    { group: 'Monitoring & Governance', name: 'Guardrails (permissions, redaction, injection scan)', state: 'live', note: 'Enforced in the orchestrator.' },
    { group: 'Monitoring & Governance', name: 'Langfuse / Grafana dashboards', state: 'planned', note: 'Not connected; use /api/platform/trace/:id/otlp to feed any OTel collector.' },
  ];
  const models = modelStatus(env, hooks);
  const modes = AGENTS.reduce((m, a) => ((m[a.mode] = (m[a.mode] ?? 0) + 1), m), {});
  return { items, models, agents: { total: AGENTS.length, departments: DEPARTMENTS.length, by_mode: modes } };
}
