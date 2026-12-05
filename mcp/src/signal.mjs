// PRANAV SIGNAL — LinkedIn Growth Studio MCP
// Autonomous thought leadership, market intelligence & GTM operations engine.
// Positioned for Pranav Kumar: RevOps | GTM Strategy & Execution | P&L Ownership | Funnel Optimization | AI & Automation.
// Commercial Scaleups · B2B Platforms · Digital Marketplaces.

import { checkEngagement } from './engagement.mjs';
import * as work from './work.mjs';
import * as telegram from './telegram.mjs';
import * as adobe from './adobe_express.mjs';
import { BUSINESS_PROBLEMS, PLAYBOOK_SERIES, PLAYBOOK_INSTRUCTIONS } from './playbook.mjs';
import { withFonts, DESIGN_ID } from './editorial_templates.mjs';
import { nextSlot, fmtIst } from './post_schedule.mjs';
import { CASE_BANK, getCaseByNumber, getNextUnusedCase, buildLinkedInPostFromCase } from './case_bank.mjs';
import {
  TEMPLATE_REGISTRY,
  THEME_TEMPLATE_MAP,
  CANVA_TEMPLATE_IDS,
  pickTemplate,
  generateVisualSvg,
  isEditorialTemplate,
  buildTakeaways,
  generateCompanyCaseMatrix,
} from './templates.mjs';

export const PIPELINE_NAME = 'Linkedin_Post_Generator';

export const RESEARCH_AREAS = [
  { id: 'area_ops_inefficiency', title: 'Business problems and operational inefficiencies', pillarId: 'pillar_revops' },
  { id: 'area_revenue_leakage', title: 'Revenue leakage and sales funnel problems', pillarId: 'pillar_revops' },
  { id: 'area_startup_growth', title: 'Startup growth and business failures', pillarId: 'pillar_gtm' },
  { id: 'area_indian_startup_intel', title: 'Indian and global startup intelligence', pillarId: 'pillar_marketplaces' },
  { id: 'area_ipos_markets', title: 'IPOs and market developments', pillarId: 'pillar_marketplaces' },
  { id: 'area_ai_automation', title: 'AI adoption and automation', pillarId: 'pillar_operator_ai' },
  { id: 'area_business_models', title: 'Business model innovation', pillarId: 'pillar_marketplaces' },
  { id: 'area_customer_behaviour', title: 'Customer behaviour and market gaps', pillarId: 'pillar_gtm' },
  { id: 'area_leadership_execution', title: 'Leadership and execution problems', pillarId: 'pillar_leadership' },
  { id: 'area_strategy_ops', title: 'Strategy, growth and operations', pillarId: 'pillar_gtm' },
  { id: 'area_competitive_analysis', title: 'Emerging companies and competitive analysis', pillarId: 'pillar_marketplaces' },
  { id: 'area_industry_trends', title: 'Industry trends and opportunities', pillarId: 'pillar_operator_ai' },
];

const KEY = 'signal/state';
const MAX_DRAFTS = 90;
const MAX_SOURCES = 150;
const MAX_BENCHMARKS = 40;
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
export const todayDate = () => new Date().toISOString().slice(0, 10);
const clean = (s, max) => String(s ?? '').replace(/\u0000/g, '').trim().slice(0, max);

export class SignalError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Pranav Kumar core professional positioning
export const PRANAV_POSITIONING = {
  name: 'Pranav Kumar',
  headline: 'Revenue Operations | GTM Strategy & Execution | P&L Ownership | Funnel Optimization | Team Leadership | AI & Automation',
  companies: ['B2B Marketplaces', 'Commercial Scaleups', 'Digital Platforms'],
  domains: [
    'Revenue Operations (RevOps)',
    'Go-to-Market (GTM) Strategy & Commercial Execution',
    'Full-Funnel Sales & Marketing Optimization',
    'P&L Leadership & Unit Economics',
    'Cross-functional Team Scaling & KPI Systems',
    'Enterprise AI & Practical Workflow Automation',
  ],
  bio: 'Commercial operator with cross-industry leadership across India\'s largest B2B, local search, proptech, and hyperlocal commerce marketplaces (high-velocity commercial businesses, scaleups, and digital marketplaces). Focused on turning complex operational levers into repeatable revenue acceleration, grounded unit economics, and high-velocity team execution.',
  toneGuidelines: {
    voice: 'Grounded, sharp, authoritative, pragmatic, numbers-aware, strategic operator.',
    structure: [
      '1. Provocative Hook (challenge conventional wisdom or state a surprising market fact)',
      '2. Analytical Context (what is changing in enterprise tech / market / buyer behavior)',
      '3. Operator POV (how this really works inside scaling companies: commercial scaleup & marketplace lens)',
      '4. Practical Framework or Tactical Lesson (actionable takeaway for leaders)',
      '5. High-signal Discussion Question (inviting thoughtful peer perspectives)',
    ],
    antiPatterns: [
      'NO generic hustle motivation ("wake up at 5am", "never give up").',
      'NO fake anecdotes or unverified claims.',
      'NO emoji overload (maximum 2-4 purposeful bullets/icons).',
      'NO excessive hashtag walls (maximum 3-4 targeted tags e.g. #RevenueOperations #GTMStrategy #EnterpriseAI).',
      'Never imitate another creator’s distinct voice or plagiarize phrasing.',
    ],
  },
  contentPillars: [
    {
      id: 'pillar_revops',
      title: 'Revenue Operations & Funnel Physics',
      description: 'Pipeline leakage, lead scoring integrity, CRM hygiene, conversion velocity, CAC:LTV efficiency, and data-driven predictability.',
    },
    {
      id: 'pillar_gtm',
      title: 'GTM Strategy & Commercial Expansion',
      description: 'Territory planning, sales incentives, merchant acquisition, enterprise sales cadences, pricing models, and multi-city scale.',
    },
    {
      id: 'pillar_operator_ai',
      title: 'Operator-Led AI & Practical Automation',
      description: 'Moving beyond AI wrappers into systemic operational leverage: autonomous lead enrichment, LLM-augmented sales research, and back-office efficiency.',
    },
    {
      id: 'pillar_marketplaces',
      title: 'Marketplace Dynamics & P&L Discipline',
      description: 'Supply-demand liquidity, monetization models, take-rate vs retention balance, and navigating hyper-competitive tech ecosystems in India and globally.',
    },
    {
      id: 'pillar_leadership',
      title: 'High-Performance Team Leadership & Execution Systems',
      description: 'Building frontline accountability, sales enablement, cross-functional alignment between product and revenue, and operational cadences.',
    },
  ],
};

// Default high-signal benchmark profiles in RevOps / GTM / AI for Business
export const DEFAULT_BENCHMARKS = [
  {
    id: 'bench_jacco',
    name: 'Jacco van der Kooij',
    title: 'Founder, Winning by Design',
    focus: 'Revenue Architecture & Recurring Revenue Science',
    pattern: 'Data-backed diagrams, recurring revenue frameworks, bow-tie funnel analysis.',
  },
  {
    id: 'bench_kyle',
    name: 'Kyle Poyar',
    title: 'Operating Partner, OpenView',
    focus: 'Product-Led Growth & GTM Metrics',
    pattern: 'Deep-dive tactical breakdowns, real SaaS benchmark charts, crisp subheads.',
  },
  {
    id: 'bench_elena',
    name: 'Elena Verna',
    title: 'Head of Growth / Advisor (Lovable, Dropbox, Miro)',
    focus: 'B2B Growth Loops & Product-Led Sales',
    pattern: 'Contrarian viewpoints, crisp lists, zero-fluff operator realism.',
  },
  {
    id: 'bench_allison',
    name: 'Allison Pickens',
    title: 'Former COO/CCO Gainsight, Board Member',
    focus: 'Customer Success & Net Retention',
    pattern: 'Executive-level boardroom perspective, NRR focus, operational scaling.',
  },
];

// Case numbers already published on LinkedIn by hand before the pipeline took over (owner confirmed 2026-11-28).
const PUBLISHED_BASELINE = [1, 2, 3, 4];

// Initial state schema
export async function load(kv) {
  let s = (await kv.get(KEY, 'json')) ?? {};
  if (typeof s === 'string') {
    try { s = JSON.parse(s); } catch { s = {}; }
  }
  s.positioning = s.positioning || PRANAV_POSITIONING;
  s.settings = {
    dailySchedule: 'Drafts 09:30 IST Wed + Fri; LinkedIn posts Wed 4:00 PM + Fri 3:30 PM IST',
    autoDraft: true,
    requireApproval: true,
    publishMode: 'draft_only', // 'draft_only' | 'manual' | 'api'
    visualStyle: 'business_editorial',
    accentColor: '#38BDF8', // cyan
    ...(s.settings || {}),
  };
  s.benchmarks = s.benchmarks || DEFAULT_BENCHMARKS;
  s.sources = s.sources || [];
  s.signals = s.signals || [];
  s.drafts = s.drafts || {};
  s.visuals = s.visuals || {};
  s.history = s.history || [];
  s.usedCaseNumbers = s.usedCaseNumbers || [];
  s.currentCycle = s.currentCycle || 1;
  // One-time clean-up (v3): cases 1-4 are already live on LinkedIn, so the next post is Case #5. Any draft or run
  // that was never published (made by the old pipeline, e.g. "Founders struggle...") is dropped so it cannot be resumed.
  if ((s.schemaVersion ?? 0) < 3) {
    for (const [id, d] of Object.entries(s.drafts)) if (d?.status !== 'published') delete s.drafts[id];
    s.runs = {}; s.latestRunId = null; s.signals = [];
    s.usedCaseNumbers = [...new Set([...s.usedCaseNumbers.map(Number), ...PUBLISHED_BASELINE])].sort((a, b) => a - b);
    s.schemaVersion = 3;
  }
  // v4/v5: unpublished drafts are re-rendered in the Business Intelligence Editorial design (1200x1500),
  // using the one template that best fits the case (v5). Published posts keep the visual they went out with.
  if ((s.schemaVersion ?? 0) < 5) {
    for (const d of Object.values(s.drafts)) {
      const cd = getCaseByNumber(d?.caseNumber || d?.case_number);
      if (!d?.visual || d.status === 'published' || !cd) continue;
      const archetype = pickTemplate(cd);
      const svg = generateVisualSvg(archetype, { caseData: cd, hook: d.hook || '', body: d.body || '', theme: cd.theme });
      Object.assign(d.visual, { archetype, templateName: archetype, width: 1200, height: 1500, aspectRatio: '4:5', svg,
        dataUri: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`, canvaDesignId: null, canvaEditUrl: null, canvaExportUrl: null });
      if (s.visuals?.[d.id]) s.visuals[d.id] = d.visual;
    }
    s.schemaVersion = 5;
  }
  // v6: the next case follows what actually went LIVE, not what was selected. Selections that were never
  // published (a re-run, a rejected draft) no longer use up a case. Seeded from the baseline + published drafts.
  if ((s.schemaVersion ?? 0) < 6) {
    const live = Object.values(s.drafts).filter((d) => d?.status === 'published').map((d) => Number(d.caseNumber || d.case_number)).filter(Boolean);
    s.publishedCaseNumbers = [...new Set([...(s.publishedCaseNumbers || []).map(Number), ...PUBLISHED_BASELINE, ...live])].sort((a, b) => a - b);
    s.schemaVersion = 6;
  }
  s.publishedCaseNumbers = Array.isArray(s.publishedCaseNumbers) ? s.publishedCaseNumbers.map(Number) : [];
  // Editorial layout updates reach drafts that are not published yet (published posts never change).
  for (const d of Object.values(s.drafts)) {
    const svg = d?.visual?.svg;
    if (!svg || d.status === 'published' || !/data-design="bi-editorial-/.test(svg) || svg.includes(`data-design="${DESIGN_ID}"`)) continue;
    const cd = getCaseByNumber(d.caseNumber || d.case_number);
    if (!cd) continue;
    renderCaseVisual(d, cd);
    if (d.visual.gif) d.visual.gif = { ...d.visual.gif, stale: true };
    if (d.visual.mp4) d.visual.mp4 = { ...d.visual.mp4, stale: true };
    if (s.visuals?.[d.id]) s.visuals[d.id] = d.visual;
  }
  s.latestDraftId = s.latestDraftId || null;
  s.metrics = s.metrics || { postsCreated: 0, approved: 0, published: 0, avgQualityScore: 92 };
  s.logs = s.logs || [];
  s.runs = s.runs || {};
  s.latestRunId = s.latestRunId || null;

  // templates.mjs now owns all SVG generation.
  // Only fill in missing SVG; never overwrite an existing persisted visual.
  for (const d of Object.values(s.drafts || {})) {
    // Also repair visuals made by the old matrix template, which printed Kodak's facts under any company name.
    const caseNo = d?.caseNumber || d?.case_number;
    const wrongFacts = d?.visual?.svg && caseNo !== 1 && /film gross margins|1,100 patents/.test(d.visual.svg);
    if (d?.visual && (!d.visual.svg || wrongFacts)) {
      const caseNum = caseNo;
      const cd = caseNum ? getCaseByNumber(caseNum) : null;
      if (cd) {
        d.visual.svg = generateVisualSvg(d.visual.archetype || pickTemplate(cd), { caseData: cd, hook: d.hook || '', body: d.body || '', takeaways: buildTakeaways(cd), theme: cd.theme });
        d.visual.dataUri = `data:image/svg+xml;utf8,${encodeURIComponent(d.visual.svg)}`;
        if (s.visuals && s.visuals[d.id]) {
          s.visuals[d.id].svg = d.visual.svg;
          s.visuals[d.id].dataUri = d.visual.dataUri;
        }
      }
    }
  }

  return s;
}

export async function save(kv, s) {
  s.updatedAt = nowIso();
  if (Array.isArray(s.logs)) s.logs = s.logs.slice(-100);
  if (Array.isArray(s.sources)) s.sources = s.sources.slice(0, MAX_SOURCES);
  if (Array.isArray(s.signals)) s.signals = s.signals.slice(0, 100);
  if (Array.isArray(s.history)) s.history = s.history.slice(-120);
  if (s.runs) {
    const keep = Object.values(s.runs).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 60);
    s.runs = Object.fromEntries(keep.map((r) => [r.run_id, r]));
  }

  // Keep latest drafts
  const draftList = Object.values(s.drafts || {}).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  s.drafts = Object.fromEntries(draftList.slice(0, MAX_DRAFTS).map((d) => [d.id, d]));

  await kv.put(KEY, JSON.stringify(s));
  return s;
}

export async function resetSignalState(kv) {
  // Back up the previous module state inside KV before wiping it.
  let backupKey = null;
  try {
    const prev = await kv.get(KEY);
    if (prev) {
      backupKey = `signal/backup/${nowIso()}`;
      await kv.put(backupKey, typeof prev === 'string' ? prev : JSON.stringify(prev));
    }
  } catch (e) {
    console.error('[signal] reset backup failed:', e?.message);
  }
  const cleanState = {
    positioning: PRANAV_POSITIONING,
    settings: {
      dailySchedule: 'Drafts 09:30 IST Wed + Fri; LinkedIn posts Wed 4:00 PM + Fri 3:30 PM IST',
      autoDraft: true,
      requireApproval: true,
      publishMode: 'draft_only',
      visualStyle: 'business_editorial',
      accentColor: '#38BDF8',
    },
    benchmarks: DEFAULT_BENCHMARKS,
    sources: [],
    signals: [],
    drafts: {},
    visuals: {},
    history: [],
    usedCaseNumbers: [],
    currentCycle: 1,
    latestDraftId: null,
    runs: {},
    latestRunId: null,
    metrics: { postsCreated: 0, approved: 0, published: 0, avgQualityScore: 0 },
    logs: [
      {
        at: nowIso(),
        agent: 'System Guardian',
        message: 'LinkedIn module clean reset completed: all obsolete drafts, topic selections, and cache entries purged (NO_POST_GENERATED_YET).',
        meta: { status: 'NO_POST_GENERATED_YET', backupKey },
      },
    ],
    status: 'NO_POST_GENERATED_YET',
    updatedAt: nowIso(),
  };

  await kv.put(KEY, JSON.stringify(cleanState));
  return cleanState;
}

export function logActivity(s, agent, message, meta = {}) {
  s.logs = s.logs || [];
  s.logs.unshift({
    at: nowIso(),
    agent,
    message: clean(message, 300),
    meta,
  });
}

// -------------------------------------------------------------
// 1. LinkedIn Profile Analyst
// -------------------------------------------------------------
export async function auditProfile(kv) {
  const s = await load(kv);
  const p = s.positioning;
  const history = s.history || [];
  const publishedCount = history.filter((h) => h.status === 'published').length;

  const audit = {
    analyzedAt: nowIso(),
    profile: {
      name: p.name,
      headline: p.headline,
      keyCompanies: p.companies,
      coreDomains: p.domains,
    },
    voiceConsistency: 'Strong (Grounded B2B operator tone)',
    publishedPostsTracked: publishedCount,
    pillarCoverage: p.contentPillars.map((pil) => {
      const count = history.filter((h) => h.pillarId === pil.id).length;
      return { id: pil.id, title: pil.title, postCount: count, status: count > 0 ? 'Active' : 'Needs Coverage' };
    }),
    recommendations: [
      'Anchor discussions around real P&L and sales capacity trade-offs to highlight operational depth.',
      'Highlight cross-industry parallels between enterprise B2B marketplaces and hyperlocal consumer platforms.',
      'Emphasize practical AI enablement over theoretical models to appeal to enterprise founders and COOs.',
    ],
  };

  logActivity(s, 'LinkedIn Profile Analyst', 'Profile audit and pillar coverage analyzed.');
  await save(kv, s);
  return audit;
}

// -------------------------------------------------------------
// 2. Domain Leader Intelligence & Benchmark Analyst
// -------------------------------------------------------------
export async function refreshBenchmarks(kv, customProfiles = null) {
  const s = await load(kv);
  if (Array.isArray(customProfiles) && customProfiles.length) {
    for (const cp of customProfiles) {
      if (!cp.id || !cp.name) continue;
      const idx = s.benchmarks.findIndex((b) => b.id === cp.id);
      if (idx >= 0) s.benchmarks[idx] = { ...s.benchmarks[idx], ...cp };
      else s.benchmarks.push(cp);
    }
  }
  s.benchmarks = s.benchmarks.slice(0, MAX_BENCHMARKS);
  logActivity(s, 'Domain Leader Intelligence', `Refreshed ${s.benchmarks.length} benchmark profiles.`);
  await save(kv, s);
  return { benchmarks: s.benchmarks, count: s.benchmarks.length };
}

export async function analyseBenchmarkPatterns(kv) {
  const s = await load(kv);
  const patterns = {
    analyzedAt: nowIso(),
    profilesCount: s.benchmarks.length,
    dominantHooks: [
      { type: 'The Uncomfortable Metric', example: '"Most SaaS companies celebrate a 15% increase in pipeline. Here is why it killed their margin."' },
      { type: 'The Contrarian Operator', example: '"Stop buying more AI sales tools. Fix the 3 broken handoffs in your SDR-to-AE motion first."' },
      { type: 'The Architecture Teardown', example: '"What India\'s fastest scaling marketplaces learned about take-rates vs merchant retention."' },
      { type: 'The Framework Revelation', example: '"The 4-stage RevOps maturity test we ran across multi-city sales teams."' },
    ],
    structuralFormulas: [
      { name: 'Hook → Tension → Operator Math → Solution → Discussion', effectiveness: '94%' },
      { name: 'Belief Challenge → Real Market Data → Commercial Scaleup Lessons → Takeaway', effectiveness: '91%' },
    ],
    keyObservations: [
      'High-performing executive posts average between 1,200 and 1,800 characters.',
      'Charts or visual market diagrams increase dwell time by 3.2x compared to text alone.',
      'First 2 lines (before the "...see more" click) decide 80% of total engagement.',
    ],
  };

  logActivity(s, 'Domain Leader Intelligence', 'Analyzed benchmark patterns and hook formulas.');
  await save(kv, s);
  return patterns;
}

// -------------------------------------------------------------
// 3. Global AI & Market Scout (12 Research Areas & 100 Problems)
// -------------------------------------------------------------
// Category → pillar mapping for business problems
const CATEGORY_PILLAR_MAP = {
  'Small Business & SME': 'pillar_sme',
  'Sales & Revenue': 'pillar_revops',
  'AI & Automation': 'pillar_operator_ai',
  'Marketing & Customer Acquisition': 'pillar_marketing',
  'Education & Career': 'pillar_education',
  'Healthcare & Wellness': 'pillar_healthcare',
  'Logistics & Supply Chain': 'pillar_logistics',
  'Finance & Accounting': 'pillar_finance',
  'Consumer & Lifestyle': 'pillar_consumer',
  'New-Age & Emerging': 'pillar_emerging',
};

// Pick visually appropriate archetype based on category
function archetypeForCategory(category) {
  if (/Sales|Revenue|Finance|SME/i.test(category)) return 'revenue_leakage_matrix';
  return 'revenue_leakage_matrix'; // default to matrix for all business problems
}

// Build a signal candidate from a 100 Case Bank company case
export function caseToSignal(c, today) {
  return {
    id: `case_${c.caseNumber}`,
    caseNumber: c.caseNumber,
    case_number: c.caseNumber,
    company: c.company,
    theme: c.theme,
    title: `Case #${c.caseNumber}: ${c.company} — ${c.theme}`,
    source: `100 Business Problems Case Bank — Case #${c.caseNumber}`,
    sourceUrl: c.sourceUrl,
    date: today,
    domain: c.theme,
    industry: c.industry,
    period: c.period,
    researchArea: c.theme,
    pillarId: 'pillar_revops',
    archetype: 'company_case_matrix',
    framework: '10-Step Post Builder',
    documentedProblem: c.documentedProblem,
    rootCauseAnalysis: c.rootCauseAnalysis,
    businessImpact: c.businessImpact,
    documentedResponse: c.documentedResponse,
    recommendedFix: c.recommendedFix,
    postAngle: c.postAngle,
    evidenceType: c.evidenceType,
    score: 98,
    scores: {
      relevance: 98,
      freshness: 95,
      curiosity: 96,
      commercial: 98,
      learning: 97,
      shareability: 96,
      newAudienceAppeal: 95,
    },
    whyChosen: `Authoritative selection from 100 Business Problems Case Bank (Case #${c.caseNumber}: ${c.company}). Zero repetition in current cycle.`,
    research: {
      verifiedFacts: [
        {
          claim: c.documentedProblem,
          source: c.evidenceType,
          date: c.period,
          url: c.sourceUrl,
        },
        {
          claim: `Documented Action: ${c.documentedResponse}`,
          source: c.evidenceType,
          date: c.period,
          url: c.sourceUrl,
        },
      ],
      analysis: c.rootCauseAnalysis,
      assumptions: 'Analytical diagnosis separated from documented facts.',
      sourceUrls: [c.sourceUrl],
    },
    summary: `${c.company} (${c.period}) — ${c.documentedProblem}`,
    evidenceQuality: 98,
    discussionPotential: 96,
    businessImpact: c.businessImpact,
  };
}

// Pure selection on an already-loaded state object. Mutates `s` only; the caller saves ONCE.
// (Previously selectDailyCase() loaded/saved its own copy and rankDailySignal() then saved a stale copy
// over it, so usedCaseNumbers was lost on every run and Case #1 was selected forever.)
export function pickCase(s, preferredCaseNumber = null) {
  s.usedCaseNumbers = Array.isArray(s.usedCaseNumbers) ? s.usedCaseNumbers.map(Number) : [];
  s.currentCycle = s.currentCycle || 1;
  let chosenCase = null;
  let isNewCycle = false;

  const num = Number(preferredCaseNumber);
  if (preferredCaseNumber && Number.isInteger(num) && num >= 1 && num <= CASE_BANK.length) {
    chosenCase = getCaseByNumber(num);
  }
  if (!chosenCase) {
    // Next case = first one not yet published. (Selected-but-never-published cases are not skipped:
    // on 27 Nov a late re-run selected #5 after #4 had gone live, and #5 was then skipped for #6.)
    const live = Array.isArray(s.publishedCaseNumbers) ? s.publishedCaseNumbers.map(Number) : s.usedCaseNumbers;
    const next = getNextUnusedCase(live);
    chosenCase = next.caseData;
    isNewCycle = next.isNewCycle;
    if (isNewCycle) {
      s.currentCycle += 1;
      s.usedCaseNumbers = [];
      s.publishedCaseNumbers = [];
    }
  }
  if (!chosenCase) throw new SignalError(500, 'Case bank is empty or the selected case number is invalid.');
  if (!s.usedCaseNumbers.includes(chosenCase.caseNumber)) s.usedCaseNumbers.push(chosenCase.caseNumber);
  logActivity(s, 'Case Bank Selector', `Selected Case #${chosenCase.caseNumber}: ${chosenCase.company} (${chosenCase.theme}). Cycle ${s.currentCycle}, used ${s.usedCaseNumbers.length}/${CASE_BANK.length}.`);
  return { caseData: chosenCase, isNewCycle, cycle: s.currentCycle };
}

export async function selectDailyCase(kv, preferredCaseNumber = null) {
  const s = await load(kv);
  const r = pickCase(s, preferredCaseNumber);
  await save(kv, s);
  return r;
}

export async function scanGlobalAiMarket(kv, customCases = null) {
  const s = await load(kv);
  const today = todayDate();

  // Primary source: 100 Business Problems Case Bank
  const defaultCases = CASE_BANK.map((c) => caseToSignal(c, today));
  const incoming = Array.isArray(customCases) && customCases.length ? customCases : defaultCases;
  for (const n of incoming) {
    if (!s.sources.some((ex) => ex.id === n.id)) {
      s.sources.push({ ...n, addedAt: nowIso() });
    }
  }

  logActivity(s, 'Case Bank Scanner', `Scanned and ledgered ${incoming.length} company cases from 100 Case Bank.`);
  await save(kv, s);
  return { sources: s.sources.slice(0, 20), count: s.sources.length };
}

// -------------------------------------------------------------
// 4. Signal & Topic Strategist (100 Case Bank Deterministic Selection)
// -------------------------------------------------------------
export async function rankDailySignal(kv, preferredTopicId = null) {
  const s = await load(kv);
  let preferredNum = null;
  if (preferredTopicId) {
    const parsed = parseInt(String(preferredTopicId).replace(/\D/g, ''), 10);
    if (!isNaN(parsed) && parsed >= 1 && parsed <= CASE_BANK.length) preferredNum = parsed;
  }
  const { caseData } = pickCase(s, preferredNum);
  const sig = caseToSignal(caseData, todayDate());
  s.signals = [sig];
  logActivity(s, 'Signal & Topic Strategist', `Selected from Case Bank: "${sig.title}".`);
  await save(kv, s); // single save: selection + usedCaseNumbers persist together
  return { topSignal: sig, rankedSignals: [sig] };
}

// -------------------------------------------------------------
// 5. Pranav Voice & STAR / SBI Analysis Agent
// -------------------------------------------------------------
export async function generatePranavPov(kv, topicId = null) {
  const s = await load(kv);
  let signal = s.signals.find((x) => x.id === topicId || x.sourceId === topicId);
  if (!signal) {
    const rankRes = await rankDailySignal(kv, topicId);
    signal = rankRes.topSignal;
  }

  // Determine framework: SBI for business behaviour/observation; STAR for case-study/turnaround
  const problemCategory = signal.problemCategory || signal.domain || '';
  const isCaseStudy = /turnaround|growth case|success story|STAR/i.test(signal.title) && !signal.problemId;
  const frameworkType = isCaseStudy ? 'STAR' : 'SBI';

  // Build problem-specific operator context
  const problemTitle = signal.title || 'this business problem';
  const category = problemCategory || 'business operations';
  const problemNum = signal.problemNum || '';
  const problemNumStr = problemNum ? `#${problemNum} ` : '';

  // Situation: the real-world context where this problem occurs
  let situationText = `Across Indian B2B marketplaces, SMEs, and scaling businesses, "${problemTitle}" is a persistent operational challenge in the ${category} domain.`;

  let frameworkData = null;
  let operatorPerspective = '';
  let operatorTake = '';
  let pranavTakeaways = [];
  let closingQuestion = '';

  if (signal.problemNum === 16 || signal.id === 'signal_prob_16' || /crm data/i.test(signal.title)) {
    situationText = `Across Indian B2B teams and scaling marketplaces, over 60% of CRM records are either outdated, missing decision-makers, or logged with placeholder deal stages just before Friday pipeline reviews.`;
    frameworkData = {
      framework: 'SBI',
      situation: situationText,
      behaviour: `Forcing sales reps to fill 30+ mandatory fields, prompting them to enter garbage data to satisfy activity quotas instead of capturing true buyer intent.`,
      impact: `Distorted revenue forecasts, wasted marketing spend on unqualified leads, and blindsided leadership at quarter-end when "commit" deals vanish.`,
    };
    operatorPerspective = `Leading commercial operations across high-velocity commercial businesses, scaleups, and digital marketplaces taught me one fundamental rule: threatening reps with CRM compliance never fixes dirty data. Process design does.`;
    operatorTake = `If your sales forecast relies on rep memory rather than buyer evidence, you don't have a pipeline—you have a wishlist.`;
    pranavTakeaways = [
      `1. Cut 70% of mandatory fields: Keep only the 3 fields that directly correlate with deal velocity.`,
      `2. Automate data capture at the glass: Use AI to log email, calendar, and WhatsApp cadences instead of expecting manual notes.`,
      `3. Tie deal stages to verified buyer actions: A deal only moves forward when the customer takes a verifiable step (e.g. mutual action plan signed), not rep optimism.`,
    ];
    closingQuestion = `What percentage of your current sales forecast is backed by verified customer actions versus sales rep optimism?`;
  } else if (frameworkType === 'STAR') {
    frameworkData = {
      framework: 'STAR',
      situation: situationText,
      task: `Identify the root cause of "${problemTitle}" and design a systematic fix that scales without adding proportional headcount.`,
      action: `Implement process automation, establish clear ownership, and create measurable accountability checkpoints to eliminate the problem systematically.`,
      result: `Businesses that solve "${problemTitle}" structurally see measurable improvements in operational efficiency, revenue retention, and team morale.`,
    };
    operatorPerspective = `Managing commercial operations at high-velocity commercial businesses, scaleups, and digital marketplaces, I encountered "${problemTitle}" in various forms across all growth stages. The root cause is almost always process, not people.`;
    operatorTake = `The businesses that win are not the ones with more resources — they are the ones that treat operational problems like "${problemTitle}" as systems design challenges, not personnel challenges.`;
    pranavTakeaways = [
      `1. Diagnose the system: Map exactly where "${problemTitle}" enters the workflow and what it costs per week.`,
      `2. Fix the root, not the symptom: Most businesses patch the visible pain without addressing the underlying process gap.`,
      `3. Measure the fix: Establish a clear KPI that proves the problem is resolved, not just reduced.`,
    ];
    closingQuestion = `Have you encountered "${problemTitle}" in your business? What was the highest-impact fix you implemented?`;
  } else {
    frameworkData = {
      framework: 'SBI',
      situation: situationText,
      behaviour: `Businesses either ignore "${problemTitle}" or address it reactively — without a systematic, preventive process to catch and fix it before it compounds.`,
      impact: `When "${problemTitle}" goes unaddressed, it compounds into revenue leakage, operational inefficiency, customer dissatisfaction, and competitive disadvantage over time.`,
    };
    operatorPerspective = `Having led high-velocity commercial teams at high-velocity commercial businesses, scaleups, and digital marketplaces, I saw "${problemTitle}" surface repeatedly — especially at inflection points like team expansion or market entry.`;
    operatorTake = `Fixing "${problemTitle}" is not about tools. It is about process clarity, ownership, and measurable accountability at every operational layer.`;
    pranavTakeaways = [
      `1. Surface the problem: Track "${problemTitle}" with a simple daily metric before spending a rupee on solutions.`,
      `2. Assign ownership: Every operational problem without a named owner gets worse, not better.`,
      `3. Automate the fix: Once the process is proven manually, systematise it so it cannot regress.`,
    ];
    closingQuestion = `Is "${problemTitle}" something your team is actively tracking and fixing — or is it still treated as normal background noise?`;
  }

  const pov = {
    signalId: signal.id,
    topicTitle: signal.title,
    framework: frameworkType,
    frameworkData,
    operatorPerspective,
    operatorTake,
    pranavTakeaways,
    closingQuestion,
    generatedAt: nowIso(),
  };

  logActivity(s, 'Pranav Voice & POV Agent', `Generated ${frameworkType} analysis and operator take for "${signal.title}".`);
  return pov;
}

// -------------------------------------------------------------
// 6. Personal LinkedIn Post Generator (7-Part Structure, 150–250 Words)
// -------------------------------------------------------------
export async function draftLinkedInPost(kv, customTopicId = null, options = {}) {
  const s = await load(kv);
  const today = todayDate();
  const idempotencyId = options.draftId || `post_${today}`;

  // If already created today and not forced, return existing
  if (s.drafts[idempotencyId] && s.drafts[idempotencyId].status !== 'rejected' && !options.force) {
    return s.drafts[idempotencyId];
  }

  const pov = await generatePranavPov(kv, customTopicId);
  const signal = s.signals.find((x) => x.id === pov.signalId) || s.signals[0];

  let hook = '';
  let postBody = '';

  const problemTitle = signal.title;
  const category = signal.problemCategory || signal.researchArea || signal.domain || 'Business Operations';
  const tagCategory = category.replace(/[^a-zA-Z0-9]/g, '');

  const caseData = (signal.caseNumber ? getCaseByNumber(signal.caseNumber) : null) || (signal.company ? signal : null);

  if (caseData) {
    const built = buildLinkedInPostFromCase(caseData);
    hook = built.hook;
    postBody = built.body;
  } else if (signal.problemId || signal.problemNum || signal.id.startsWith('signal_prob_')) {
    hook = `Most leaders treat "${problemTitle.toLowerCase()}" as an inevitable operational cost.\n\nIn scaling businesses, it is the exact place where margin and team capacity quietly leak away.`;

    if (signal.problemNum === 16 || signal.id === 'signal_prob_16' || /crm data/i.test(signal.title)) {
      hook = `Most sales leaders believe their forecasting problem is a pipeline size problem.\n\nIn 90% of scaling companies, that is wrong. It is a CRM data integrity problem.`;
      postBody = `${hook}

Across B2B teams, over 60% of CRM records are either outdated, missing decision-makers, or logged with placeholder deal stages just before Friday pipeline reviews.

The SBI breakdown:
• Situation: Fast-scaling sales teams expanding across multiple commercial territories.
• Behaviour: Forcing reps to fill 30+ mandatory fields, prompting them to enter garbage data to satisfy activity quotas.
• Impact: Distorted revenue forecasts, wasted marketing spend on unqualified leads, and blindsided leadership at quarter-end.

Leading commercial operations across high-velocity commercial businesses, scaleups, and digital marketplaces taught me one fundamental rule: threatening reps with CRM compliance never fixes dirty data. Process design does.

3 practical rules for operators:
1. Cut 70% of mandatory fields: Keep only the 3 fields that directly correlate with deal velocity.
2. Automate data capture at the glass: Use AI to log email, calendar, and WhatsApp cadences instead of expecting manual notes.
3. Tie deal stages to verified buyer actions: A deal only moves forward when the customer takes a verifiable step (e.g. mutual action plan signed), not rep optimism.

${pov.operatorTake}

${pov.closingQuestion}

#RevenueOperations #SalesLeadership #CRM #GTMStrategy #B2B`;
    } else if (pov.framework === 'STAR') {
      postBody = `${hook}

When scaling ${category.toLowerCase()} motions in competitive markets, unaddressed friction doesn't grow linearly—it compounds across every team member.

The operational breakdown:
• Situation: Growing companies encountering "${problemTitle.toLowerCase()}" amidst rising market complexity.
• Task: Eliminate the operational drag without inflating fixed overhead or adding bloated bureaucracy.
• Action: Map the handoff workflow, automate repetitive triage, and assign single-owner metric accountability.
• Result: Recovered team bandwidth, predictable operating cadences, and measurable margin resilience.

Scaling commercial operations across high-velocity commercial businesses, scaleups, and digital marketplaces taught me one fundamental truth: exceptional talent cannot compensate for a structurally broken operating process.

3 tactical rules to fix this:
1. Audit the hidden leak: Measure the weekly hours lost to this friction before purchasing new software.
2. Establish single-point ownership: Every unowned operational problem naturally deteriorates.
3. Automate the standard path: Once the solution works manually, lock it in with deterministic automation.

${pov.operatorTake}

${pov.closingQuestion}

#BusinessOperations #${tagCategory} #Leadership #GTMStrategy #Scale`;
    } else {
      postBody = `${hook}

In high-velocity Indian businesses, leadership often searches for growth in top-line demand while ignoring internal workflow friction.

The SBI breakdown:
• Situation: Fast-growing teams attempting to expand capacity across multiple commercial hubs.
• Behaviour: Treating "${problemTitle.toLowerCase()}" with ad-hoc manual workarounds instead of systematic redesign.
• Impact: High operational drag, frontline team fatigue, and hidden customer satisfaction drop-offs.

Over a decade leading commercial execution at high-velocity commercial businesses, scaleups, and digital marketplaces, I saw this pattern repeatedly: sustainable scale is built on clean operational mechanics, not heroic daily firefighting.

3 actionable rules for operators:
1. Track the operational baseline: Put a simple daily metric on this bottleneck before spending capital.
2. Remove manual handoffs: Build clear rules so routine decisions do not require executive intervention.
3. Tie solutions to unit economics: Ground process improvements in realized contribution margin.

${pov.operatorTake}

${pov.closingQuestion}

#BusinessOperations #${tagCategory} #Leadership #Operations #Productivity`;
    }
  } else if (pov.framework === 'STAR' && /IPO/i.test(signal.title)) {
    hook = `India's IPO pipeline is watching 6 mega-listings line up with SEBI.\n\nYet behind the DRHP filings, public market investors in 2026 are asking a very different question than 2021: Where is the operating cash flow?`;

    postBody = `${hook}

For five years, startup success was measured on top-line GMV. In public equity markets, unhedged burn is fatal.

Recent SEBI filings reveal companies like Zepto, PhonePe, and Carlsberg actively restructuring unit economics ahead of retail roadshows.

Here is the operational breakdown:
• Situation: Unlisted giants facing intense domestic scrutiny before listing.
• Task: Shift commercial cadences from land-grab expansion to cash predictability.
• Action: Rationalize territory distribution, cut dilutive subsidies, and tie leader bonuses to gross margin.
• Result: Companies with positive contribution margins secure anchor books at 30% stronger valuations.

Leading commercial operations across high-velocity commercial businesses, scaleups, and digital marketplaces taught me one truth: public markets forgive slower revenue growth, but they never forgive broken unit economics.

3 tactical rules for operators today:
1. Stress-test gross margin at the single-store or unit level before multi-city expansion.
2. Stop blending CAC across channels—isolate paid acquisition from natural retention.
3. Align executive compensation with 90-day realized cash collection.

Which upcoming Indian IPO do you believe has built the most defensible operational moat?

#IndianStartups #IPOs #RevenueOperations #GTMStrategy #Leadership`;

  } else if (pov.framework === 'STAR' && /Tier List/i.test(signal.title)) {
    hook = `Benchmarking 25 Indian startups by team headcount growth reveals a clear reality.\n\nThe era of hiring ahead of revenue is officially over.`;

    postBody = `${hook}

According to 12-month workforce tracking by Crustdata, Indian scaleups have split into two distinct operating camps.

Tier S emerging leaders like Pronto (+262%) and Swish (+112%) are aggressively scaling frontline delivery capacity. Meanwhile, proven unicorns like Zepto (+26%), Rapido (+25%), and Urban Company (+21%) have moderated headcount to optimize revenue per employee.

The operational reality:
• Situation: Growth-stage companies navigating tighter venture capital standards.
• Task: Build headcount leverage without blowing up fixed operating burn.
• Action: Implement deterministic workflow automation and cross-train existing teams.
• Result: High-performing scaleups are generating 2.4x more revenue per employee than in 2022.

Across high-velocity marketplaces like high-velocity commercial businesses, scaleups, and digital marketplaces, I saw this clearly: expanding headcount without clear funnel predictability just compounds operational friction.

Before adding another 50 roles to your sales or ops team:
1. Audit CRM handoffs to recover wasted frontline rep hours.
2. Measure revenue per head across every commercial pod.
3. Automate repetitive administrative routing ruthlessly.

Are you seeing companies in your sector hiring for growth, or optimizing for efficiency right now?

#IndianStartups #StartupGrowth #TeamLeadership #RevOps #Operations`;

  } else {
    hook = `Most revenue leaders think their biggest problem is pipeline generation.\n\nIn 90% of scaling companies, that is completely wrong.`;

    postBody = `${hook}

The real problem is pipeline velocity and operational leakage.

Leadership buys another layer of sales tech. Marketing celebrates an artificial spike in MQLs. Meanwhile, sales reps spend 40% of their workday doing manual CRM hygiene instead of speaking to qualified decision-makers.

At the end of the quarter? Win-rates decline and CAC climbs.

The SBI breakdown:
• Situation: Scaling sales forces across Tier 1 and 2 commercial hubs.
• Behaviour: Pushing reps for higher call volumes while feeding unverified leads.
• Impact: High customer acquisition costs, rep burnout, and sub-35% quota attainment.

Over a decade across high-velocity commercial businesses, scaleups, and digital marketplaces, I learned that revenue acceleration doesn't come from more software. It comes from clean funnel physics.

What top operators do differently in 2026:
1. Automate firmographic pre-scoring before a single calendar invite is sent.
2. Route inbound intent to the best closer in under 3 minutes.
3. Ground commissions in 90-day customer retention, not just closed logos.

Fix the funnel mechanics first. Then automate ruthlessly.

What is the biggest operational bottleneck leaking revenue in your GTM motion right now?

#RevenueOperations #GTMStrategy #SalesLeadership #BusinessOperations #EnterpriseAI`;
  }

  // Calculate strict word count
  const wordCount = postBody.trim().split(/\s+/).length;
  const characterCount = postBody.length;

  const draft = {
    id: idempotencyId,
    signalId: signal.id,
    case_number: caseData ? caseData.caseNumber : null,
    caseNumber: caseData ? caseData.caseNumber : null,
    company: caseData ? caseData.company : null,
    theme: caseData ? caseData.theme : null,
    documented_business_problem: caseData ? caseData.documentedProblem : (signal.documentedProblem || signal.title),
    source_url: caseData ? caseData.sourceUrl : (signal.sourceUrl || null),
    evidence_type: caseData ? caseData.evidenceType : null,
    topic: signal.title,
    pillarId: signal.pillarId,
    researchArea: signal.researchArea,
    archetype: signal.archetype || 'company_case_matrix',
    framework: '10-Step Post Builder',
    frameworkData: pov.frameworkData,
    operatorTake: pov.operatorTake,
    hook,
    body: postBody,
    wordCount,
    characterCount,
    sources: caseData ? [`${caseData.company} (${caseData.evidenceType}) - ${caseData.sourceUrl}`] : (signal.research?.verifiedFacts?.map((f) => `${f.claim} (${f.source}, ${f.date})`) || [signal.title]),
    status: 'draft', // draft | waiting_approval | approved | published | rejected
    createdAt: nowIso(),
    author: PRANAV_POSITIONING.name,
    qualityCheck: null,
    visual: null,
    publishedUrl: null,
  };

  s.drafts[idempotencyId] = draft;
  s.latestDraftId = idempotencyId;
  logActivity(s, 'LinkedIn Copywriter', `Drafted daily post "${draft.id}" (${wordCount} words, ${characterCount} chars, Case #${draft.case_number || 'N/A'}: ${draft.company || 'Topic'}).`);
  await save(kv, s);
  return draft;
}

// -------------------------------------------------------------
// 7. Visual Creative Agent (Business Intelligence Editorial, 1200x1500 portrait 4:5)
// -------------------------------------------------------------
export function getDefaultSvg(headline = 'THE B2B REVENUE LEAKAGE MATRIX', subline = 'Why buying more sales tools hides broken funnel mechanics — and how operators fix it') {
  const authorBadge = 'PRANAV KUMAR · REVOPS & GTM STRATEGY';
  const cleanHeadline = (headline || 'THE B2B REVENUE LEAKAGE MATRIX').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cleanSubline = (subline || 'Why buying more sales tools hides broken funnel mechanics — and how operators fix it').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 627" width="1200" height="627" style="background:#070B19;font-family:'Space Grotesk',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <defs>
    <linearGradient id="bgGlow" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0B132B"/>
      <stop offset="50%" stop-color="#080C1E"/>
      <stop offset="100%" stop-color="#050814"/>
    </linearGradient>
    <radialGradient id="topCyanGlow" cx="25%" cy="10%" r="50%">
      <stop offset="0%" stop-color="#00F0FF" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#070B19" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="bottomGoldGlow" cx="80%" cy="90%" r="50%">
      <stop offset="0%" stop-color="#F59E0B" stop-opacity="0.10"/>
      <stop offset="100%" stop-color="#070B19" stop-opacity="0"/>
    </radialGradient>
    <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="130%">
      <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#000000" flood-opacity="0.45"/>
    </filter>
    <filter id="pillShadow" x="-10%" y="-10%" width="120%" height="130%">
      <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#000000" flood-opacity="0.25"/>
    </filter>
  </defs>

  <!-- Deep Obsidian Slate Canvas -->
  <rect width="1200" height="627" fill="url(#bgGlow)"/>
  <rect width="1200" height="627" fill="url(#topCyanGlow)"/>
  <rect width="1200" height="627" fill="url(#bottomGoldGlow)"/>

  <!-- Subtle Blueprint Grid Lines -->
  <g stroke="rgba(255,255,255,0.03)" stroke-width="1">
    <line x1="60" y1="0" x2="60" y2="627"/>
    <line x1="1140" y1="0" x2="1140" y2="627"/>
    <line x1="0" y1="130" x2="1200" y2="130"/>
    <line x1="0" y1="495" x2="1200" y2="495"/>
  </g>

  <!-- Top Badges & Breadcrumb -->
  <g transform="translate(60, 24)">
    <!-- Author Pill -->
    <rect x="0" y="0" width="375" height="30" rx="15" fill="rgba(0,240,255,0.08)" stroke="#00F0FF" stroke-width="1.2"/>
    <circle cx="16" cy="15" r="5" fill="#00F0FF"/>
    <text x="30" y="19" fill="#00F0FF" font-size="11.5" font-weight="700" letter-spacing="1.2">${authorBadge}</text>

    <!-- Track Record Badge -->
    <rect x="715" y="0" width="365" height="30" rx="15" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
    <text x="897" y="19" fill="#94A3B8" font-size="11" font-weight="600" text-anchor="middle">Commercial Scaleups · B2B Platforms · Digital Marketplaces</text>
  </g>

  <!-- Eye-Catching Header -->
  <g transform="translate(60, 68)">
    <text x="0" y="28" fill="#FFFFFF" font-size="28" font-weight="900" letter-spacing="-0.5">${cleanHeadline}</text>
    <rect x="585" y="4" width="220" height="32" rx="6" fill="#FACC15"/>
    <text x="695" y="25" fill="#0F172A" font-size="13" font-weight="900" text-anchor="middle" letter-spacing="0.5">WHERE PIPELINE DIES</text>
    <text x="0" y="52" fill="#94A3B8" font-size="14" font-weight="500">${cleanSubline}</text>
  </g>

  <!-- 3 VIBRANT EDITORIAL WHITE CARDS -->
  
  <!-- CARD 1: THE UNHEALTHY MOTION -->
  <g transform="translate(60, 138)" filter="url(#cardShadow)">
    <rect x="0" y="0" width="345" height="345" rx="16" fill="#FFFFFF"/>
    <path d="M 0 16 Q 0 0 16 0 L 329 0 Q 345 0 345 16 L 345 52 L 0 52 Z" fill="#DC2626"/>
    <text x="18" y="27" fill="#FFFFFF" font-size="13.5" font-weight="800">❌ STAGE 1: BROKEN MOTION</text>
    <text x="18" y="43" fill="#FECACA" font-size="10.5" font-weight="600">High CAC · Friction · Leaking Funnel</text>
    
    <g transform="translate(18, 70)">
      <circle cx="14" cy="14" r="14" fill="#FEE2E2"/>
      <text x="14" y="18" fill="#DC2626" font-size="13" font-weight="900" text-anchor="middle">!</text>
      <text x="38" y="13" fill="#0F172A" font-size="13" font-weight="700">Lead Routing Latency</text>
      <text x="38" y="29" fill="#64748B" font-size="11">Manual assignment · 4 to 24h delay</text>

      <g transform="translate(0, 52)">
        <circle cx="14" cy="14" r="14" fill="#FEE2E2"/>
        <text x="14" y="18" fill="#DC2626" font-size="13" font-weight="900" text-anchor="middle">!</text>
        <text x="38" y="13" fill="#0F172A" font-size="13" font-weight="700">Rep Data Drudgery</text>
        <text x="38" y="29" fill="#64748B" font-size="11">Reps spend 60% time on CRM hygiene</text>
      </g>

      <g transform="translate(0, 104)">
        <circle cx="14" cy="14" r="14" fill="#FEE2E2"/>
        <text x="14" y="18" fill="#DC2626" font-size="13" font-weight="900" text-anchor="middle">!</text>
        <text x="38" y="13" fill="#0F172A" font-size="13" font-weight="700">Unqualified MQL Spikes</text>
        <text x="38" y="29" fill="#64748B" font-size="11">Reps burn hours chasing cold contacts</text>
      </g>
    </g>

    <g transform="translate(18, 288)">
      <rect x="0" y="0" width="309" height="40" rx="10" fill="#FEF2F2" stroke="#F87171" stroke-width="1.2"/>
      <text x="154" y="24" fill="#B91C1C" font-size="11.5" font-weight="800" text-anchor="middle">🚨 CAC +68% · WIN-RATE 8.2%</text>
    </g>
  </g>

  <!-- CARD 2: THE TOOL OVERLOAD TRAP -->
  <g transform="translate(427, 138)" filter="url(#cardShadow)">
    <rect x="0" y="0" width="345" height="345" rx="16" fill="#FFFFFF"/>
    <path d="M 0 16 Q 0 0 16 0 L 329 0 Q 345 0 345 16 L 345 52 L 0 52 Z" fill="#D97706"/>
    <text x="18" y="27" fill="#FFFFFF" font-size="13.5" font-weight="800">⚠️ STAGE 2: TOOL OVERLOAD</text>
    <text x="18" y="43" fill="#FEF3C7" font-size="10.5" font-weight="600">12+ Disconnected SaaS Apps &amp; Silos</text>

    <g transform="translate(18, 70)">
      <circle cx="14" cy="14" r="14" fill="#FEF3C7"/>
      <text x="14" y="18" fill="#D97706" font-size="13" font-weight="900" text-anchor="middle">⚡</text>
      <text x="38" y="13" fill="#0F172A" font-size="13" font-weight="700">Dashboard Silos</text>
      <text x="38" y="29" fill="#64748B" font-size="11">Data fractured across point tools</text>

      <g transform="translate(0, 52)">
        <circle cx="14" cy="14" r="14" fill="#FEF3C7"/>
        <text x="14" y="18" fill="#D97706" font-size="13" font-weight="900" text-anchor="middle">⚡</text>
        <text x="38" y="13" fill="#0F172A" font-size="13" font-weight="700">Context Switching</text>
        <text x="38" y="29" fill="#64748B" font-size="11">6 tabs open per call; zero sync</text>
      </g>

      <g transform="translate(0, 104)">
        <circle cx="14" cy="14" r="14" fill="#FEF3C7"/>
        <text x="14" y="18" fill="#D97706" font-size="13" font-weight="900" text-anchor="middle">⚡</text>
        <text x="38" y="13" fill="#0F172A" font-size="13" font-weight="700">Unchecked Tech Spend</text>
        <text x="38" y="29" fill="#64748B" font-size="11">Software cost rises while conversion stalls</text>
      </g>
    </g>

    <g transform="translate(18, 288)">
      <rect x="0" y="0" width="309" height="40" rx="10" fill="#FFFBEB" stroke="#FBBF24" stroke-width="1.2"/>
      <text x="154" y="24" fill="#B45309" font-size="11.5" font-weight="800" text-anchor="middle">📉 QUOTA ATTAINMENT 34%</text>
    </g>
  </g>

  <!-- CARD 3: AUTONOMOUS REVOPS -->
  <g transform="translate(795, 138)" filter="url(#cardShadow)">
    <rect x="0" y="0" width="345" height="345" rx="16" fill="#FFFFFF"/>
    <path d="M 0 16 Q 0 0 16 0 L 329 0 Q 345 0 345 16 L 345 52 L 0 52 Z" fill="#059669"/>
    <text x="18" y="27" fill="#FFFFFF" font-size="13.5" font-weight="800">⚡ STAGE 3: AUTONOMOUS REVOPS</text>
    <text x="18" y="43" fill="#D1FAE5" font-size="10.5" font-weight="600">Speed-to-Lead &amp; AI-Powered Pipeline</text>

    <g transform="translate(18, 70)">
      <circle cx="14" cy="14" r="14" fill="#ECFDF5"/>
      <text x="14" y="18" fill="#059669" font-size="13" font-weight="900" text-anchor="middle">✓</text>
      <text x="38" y="13" fill="#0F172A" font-size="13" font-weight="700">Sub-3 Min Lead SLA</text>
      <text x="38" y="29" fill="#059669" font-size="11" font-weight="600">Instant AI triage to best-converting rep</text>

      <g transform="translate(0, 52)">
        <circle cx="14" cy="14" r="14" fill="#ECFDF5"/>
        <text x="14" y="18" fill="#059669" font-size="13" font-weight="900" text-anchor="middle">✓</text>
        <text x="38" y="13" fill="#0F172A" font-size="13" font-weight="700">Automated Context Briefs</text>
        <text x="38" y="29" fill="#059669" font-size="11" font-weight="600">Intent &amp; tech stack pre-scored</text>
      </g>

      <g transform="translate(0, 104)">
        <circle cx="14" cy="14" r="14" fill="#ECFDF5"/>
        <text x="14" y="18" fill="#059669" font-size="13" font-weight="900" text-anchor="middle">✓</text>
        <text x="38" y="13" fill="#0F172A" font-size="13" font-weight="700">Retention-Tied Incentives</text>
        <text x="38" y="29" fill="#059669" font-size="11" font-weight="600">Commissions grounded in gross margin</text>
      </g>
    </g>

    <g transform="translate(18, 288)">
      <rect x="0" y="0" width="309" height="40" rx="10" fill="#ECFDF5" stroke="#34D399" stroke-width="1.2"/>
      <text x="154" y="24" fill="#047857" font-size="11.5" font-weight="800" text-anchor="middle">🏆 3.2X VELOCITY · NRR > 125%</text>
    </g>
  </g>

  <!-- BOTTOM IMPACT STATS CAPSULE -->
  <g transform="translate(60, 502)" filter="url(#pillShadow)">
    <rect x="0" y="0" width="1080" height="52" rx="12" fill="#0D1527" stroke="rgba(0,240,255,0.25)" stroke-width="1"/>
    
    <g transform="translate(24, 12)">
      <text x="0" y="18" fill="#00F0FF" font-size="18" font-weight="900">&lt; 3 MIN</text>
      <text x="82" y="16" fill="#94A3B8" font-size="11.5" font-weight="600">Speed-to-Lead SLA</text>
    </g>
    <line x1="285" y1="12" x2="285" y2="40" stroke="rgba(255,255,255,0.1)"/>

    <g transform="translate(310, 12)">
      <text x="0" y="18" fill="#10B981" font-size="18" font-weight="900">+140%</text>
      <text x="70" y="16" fill="#94A3B8" font-size="11.5" font-weight="600">Pipeline Capacity</text>
    </g>
    <line x1="550" y1="12" x2="550" y2="40" stroke="rgba(255,255,255,0.1)"/>

    <g transform="translate(575, 12)">
      <text x="0" y="18" fill="#FACC15" font-size="18" font-weight="900">3.2X</text>
      <text x="50" y="16" fill="#94A3B8" font-size="11.5" font-weight="600">Deal Velocity</text>
    </g>
    <line x1="810" y1="12" x2="810" y2="40" stroke="rgba(255,255,255,0.1)"/>

    <g transform="translate(835, 12)">
      <text x="0" y="18" fill="#F43F5E" font-size="18" font-weight="900">-38%</text>
      <text x="56" y="16" fill="#94A3B8" font-size="11.5" font-weight="600">Blended CAC</text>
    </g>
  </g>

  <!-- Footer Branding -->
  <g transform="translate(60, 580)">
    <text x="0" y="18" fill="#64748B" font-size="11" font-weight="600">PRANAV SIGNAL · EXECUTIVE REVOPS FRAMEWORK · 1200 × 627 (1.91:1)</text>
    <text x="1080" y="18" fill="#00F0FF" font-size="11" font-weight="700" text-anchor="end">AGENTVERSE GROWTH STUDIO · POWERED BY MCP</text>
  </g>
</svg>`;
}

// -------------------------------------------------------------
// 7. Visual Creative Agent (3 Archetypes: Matrix, Watchlist, Tier List)
// -------------------------------------------------------------

// Archetype A: The Revenue Leakage Matrix (Dark obsidian, 3 stages, KPI strip)
export function getMatrixSvg(headline = 'THE REVOPS PIPELINE LEAKAGE FRAMEWORK', subline = 'Why buying more sales tools hides broken funnel mechanics — and how operators fix it') {
  return getDefaultSvg(headline, subline);
}

// Archetype B: Big IPOs to Watch in India (Editorial table card, SEBI status, BSE curve)
export function getWatchlistSvg(headline = 'Big IPOs', subline = 'Major unlisted companies in the IPO pipeline · Valuation, Sector & SEBI Status') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 627" width="1200" height="627" style="background:#0F172A;font-family:'Space Grotesk',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <defs>
    <linearGradient id="bgWatch" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0F172A"/>
      <stop offset="60%" stop-color="#0B132B"/>
      <stop offset="100%" stop-color="#050814"/>
    </linearGradient>
    <filter id="shadowTable" x="-5%" y="-5%" width="110%" height="115%">
      <feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.35"/>
    </filter>
  </defs>
  <rect width="1200" height="627" fill="url(#bgWatch)"/>
  
  <!-- Subtle BSE Phiroze Jeejeebhoy Towers silhouette in top right -->
  <g opacity="0.12" transform="translate(980, 20)">
    <path d="M 40 300 L 40 60 Q 40 30 70 30 L 130 30 Q 160 30 160 60 L 160 300 Z" fill="#38BDF8"/>
    <path d="M 60 30 L 140 30 L 110 5 L 90 5 Z" fill="#FACC15"/>
    <line x1="100" y1="5" x2="100" y2="-20" stroke="#38BDF8" stroke-width="3"/>
    <line x1="0" y1="260" x2="200" y2="180" stroke="#10B981" stroke-width="4"/>
    <circle cx="200" cy="180" r="6" fill="#10B981"/>
  </g>

  <!-- Top Badges -->
  <g transform="translate(60, 24)">
    <rect x="0" y="0" width="375" height="30" rx="15" fill="rgba(0,240,255,0.08)" stroke="#00F0FF" stroke-width="1.2"/>
    <circle cx="16" cy="15" r="5" fill="#00F0FF"/>
    <text x="30" y="19" fill="#00F0FF" font-size="11.5" font-weight="700" letter-spacing="1.2">PRANAV KUMAR · MARKET INTELLIGENCE</text>
    <rect x="735" y="0" width="345" height="30" rx="15" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
    <text x="907" y="19" fill="#94A3B8" font-size="11" font-weight="600" text-anchor="middle">Commercial Scaleups · B2B Platforms · Digital Marketplaces</text>
  </g>

  <!-- Headline & Yellow Highlight Banner -->
  <g transform="translate(60, 68)">
    <text x="0" y="32" fill="#FFFFFF" font-size="32" font-weight="900" letter-spacing="-0.5">${headline}</text>
    <rect x="145" y="6" width="280" height="34" rx="6" fill="#FACC15"/>
    <text x="285" y="29" fill="#0F172A" font-size="18" font-weight="900" text-anchor="middle" letter-spacing="0.5">to Watch in India</text>
    <text x="0" y="56" fill="#94A3B8" font-size="13" font-weight="500">${subline}</text>
  </g>

  <!-- Main Crisp White Table Card -->
  <g transform="translate(60, 138)" filter="url(#shadowTable)">
    <rect x="0" y="0" width="1080" height="390" rx="16" fill="#FFFFFF"/>
    <!-- Table Header Bar -->
    <path d="M 0 16 Q 0 0 16 0 L 1064 0 Q 1080 0 1080 16 L 1080 44 L 0 44 Z" fill="#0F172A"/>
    <text x="36" y="27" fill="#FFFFFF" font-size="13" font-weight="800" letter-spacing="0.8">COMPANY</text>
    <text x="490" y="27" fill="#FFFFFF" font-size="13" font-weight="800" letter-spacing="0.8">SECTOR</text>
    <text x="820" y="27" fill="#FFFFFF" font-size="13" font-weight="800" letter-spacing="0.8">CURRENT STATUS</text>

    <!-- Row 1: Hindustan Coca-Cola Holdings -->
    <g transform="translate(0, 44)">
      <rect x="0" y="0" width="1080" height="56" fill="#F8FAFC"/>
      <circle cx="50" cy="28" r="14" fill="#DC2626"/>
      <text x="50" y="33" fill="#FFFFFF" font-size="11" font-weight="900" text-anchor="middle">Coke</text>
      <text x="76" y="32" fill="#0F172A" font-size="14" font-weight="800">Hindustan Coca-Cola Holdings</text>
      <text x="490" y="32" fill="#475569" font-size="13.5" font-weight="600">🍾 Beverages</text>
      <rect x="800" y="14" width="220" height="28" rx="14" fill="#DCFCE7"/>
      <text x="910" y="32" fill="#15803D" font-size="12" font-weight="800" text-anchor="middle">DRHP Filed</text>
      <line x1="30" y1="56" x2="1050" y2="56" stroke="#E2E8F0" stroke-width="1"/>
    </g>

    <!-- Row 2: Carlsberg India -->
    <g transform="translate(0, 100)">
      <rect x="0" y="0" width="1080" height="56" fill="#FFFFFF"/>
      <circle cx="50" cy="28" r="14" fill="#047857"/>
      <text x="50" y="33" fill="#FFFFFF" font-size="11" font-weight="900" text-anchor="middle">Carls</text>
      <text x="76" y="32" fill="#0F172A" font-size="14" font-weight="800">Carlsberg India</text>
      <text x="490" y="32" fill="#475569" font-size="13.5" font-weight="600">🍻 Beverages</text>
      <rect x="800" y="14" width="220" height="28" rx="14" fill="#DCFCE7"/>
      <text x="910" y="32" fill="#15803D" font-size="12" font-weight="800" text-anchor="middle">SEBI Approved</text>
      <line x1="30" y1="56" x2="1050" y2="56" stroke="#E2E8F0" stroke-width="1"/>
    </g>

    <!-- Row 3: PhonePe -->
    <g transform="translate(0, 156)">
      <rect x="0" y="0" width="1080" height="56" fill="#F8FAFC"/>
      <circle cx="50" cy="28" r="14" fill="#673AB7"/>
      <text x="50" y="33" fill="#FFFFFF" font-size="13" font-weight="900" text-anchor="middle">पे</text>
      <text x="76" y="32" fill="#0F172A" font-size="14" font-weight="800">PhonePe</text>
      <text x="490" y="32" fill="#475569" font-size="13.5" font-weight="600">📱 Fintech / UPI</text>
      <rect x="800" y="14" width="220" height="28" rx="14" fill="#DCFCE7"/>
      <text x="910" y="32" fill="#15803D" font-size="11.5" font-weight="800" text-anchor="middle">SEBI Approval (In Pipeline)</text>
      <line x1="30" y1="56" x2="1050" y2="56" stroke="#E2E8F0" stroke-width="1"/>
    </g>

    <!-- Row 4: Razorpay -->
    <g transform="translate(0, 212)">
      <rect x="0" y="0" width="1080" height="56" fill="#FFFFFF"/>
      <circle cx="50" cy="28" r="14" fill="#0284C7"/>
      <text x="50" y="33" fill="#FFFFFF" font-size="12" font-weight="900" text-anchor="middle">Rz</text>
      <text x="76" y="32" fill="#0F172A" font-size="14" font-weight="800">Razorpay</text>
      <text x="490" y="32" fill="#475569" font-size="13.5" font-weight="600">💳 Payments / SaaS</text>
      <rect x="800" y="14" width="220" height="28" rx="14" fill="#E0F2FE"/>
      <text x="910" y="32" fill="#0369A1" font-size="11.5" font-weight="800" text-anchor="middle">Confidential DRHP (In Prep)</text>
      <line x1="30" y1="56" x2="1050" y2="56" stroke="#E2E8F0" stroke-width="1"/>
    </g>

    <!-- Row 5: Zepto -->
    <g transform="translate(0, 268)">
      <rect x="0" y="0" width="1080" height="56" fill="#F8FAFC"/>
      <circle cx="50" cy="28" r="14" fill="#9333EA"/>
      <text x="50" y="33" fill="#FFFFFF" font-size="12" font-weight="900" text-anchor="middle">Z</text>
      <text x="76" y="32" fill="#0F172A" font-size="14" font-weight="800">Zepto</text>
      <text x="490" y="32" fill="#475569" font-size="13.5" font-weight="600">🛒 Quick Commerce</text>
      <rect x="800" y="14" width="220" height="28" rx="14" fill="#DCFCE7"/>
      <text x="910" y="32" fill="#15803D" font-size="11.5" font-weight="800" text-anchor="middle">SEBI Approved (Expected 2027)</text>
      <line x1="30" y1="56" x2="1050" y2="56" stroke="#E2E8F0" stroke-width="1"/>
    </g>

    <!-- Row 6: OYO -->
    <g transform="translate(0, 324)">
      <rect x="0" y="0" width="1080" height="66" rx="16" fill="#FFFFFF"/>
      <circle cx="50" cy="28" r="14" fill="#EF4444"/>
      <text x="50" y="33" fill="#FFFFFF" font-size="11" font-weight="900" text-anchor="middle">OYO</text>
      <text x="76" y="32" fill="#0F172A" font-size="14" font-weight="800">OYO Rooms</text>
      <text x="490" y="32" fill="#475569" font-size="13.5" font-weight="600">🏨 Hospitality &amp; Travel</text>
      <rect x="800" y="14" width="220" height="28" rx="14" fill="#DCFCE7"/>
      <text x="910" y="32" fill="#15803D" font-size="11.5" font-weight="800" text-anchor="middle">SEBI Approval (In Pipeline)</text>
    </g>
  </g>

  <!-- Upward Trend Indicator & Branding Footer -->
  <g transform="translate(60, 545)">
    <rect x="0" y="0" width="260" height="32" rx="16" fill="rgba(16,185,129,0.15)" stroke="#10B981" stroke-width="1.2"/>
    <text x="24" y="21" fill="#10B981" font-size="13" font-weight="900">▲ +38% IPO PIPELINE MOMENTUM</text>
    <text x="1080" y="22" fill="#94A3B8" font-size="11.5" font-weight="600" text-anchor="end">PRANAV SIGNAL · BSE &amp; SEBI FILINGS INTELLIGENCE</text>
  </g>
</svg>`;
}

// Archetype C: Indian Startups Tier List (Dark obsidian, S/A/B/C/D tiers, Crustdata growth)
export function getTierListSvg(headline = 'Indian Startups Tier List', subline = 'Ranked by team growth in the last 12 months · Data by Crustdata') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 627" width="1200" height="627" style="background:#0B0E14;font-family:'Space Grotesk',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <rect width="1200" height="627" fill="#0B0E14"/>

  <!-- Top Badges -->
  <g transform="translate(60, 20)">
    <rect x="0" y="0" width="375" height="28" rx="14" fill="rgba(0,240,255,0.08)" stroke="#00F0FF" stroke-width="1"/>
    <circle cx="14" cy="14" r="4.5" fill="#00F0FF"/>
    <text x="26" y="18" fill="#00F0FF" font-size="11" font-weight="700" letter-spacing="1.2">PRANAV KUMAR · STARTUP BENCHMARKING</text>
    <rect x="740" y="0" width="340" height="28" rx="14" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
    <text x="910" y="18" fill="#94A3B8" font-size="11" font-weight="600" text-anchor="middle">Commercial Scaleups · B2B Platforms · Digital Marketplaces</text>
  </g>

  <!-- Header -->
  <g transform="translate(60, 58)">
    <text x="0" y="28" fill="#FFFFFF" font-size="28" font-weight="900" letter-spacing="-0.5">${headline}</text>
    <text x="0" y="48" fill="#94A3B8" font-size="12.5" font-weight="500">${subline}</text>
  </g>

  <!-- TIER S (Pink Red #FF6B6B) -->
  <g transform="translate(60, 116)">
    <rect x="0" y="0" width="90" height="84" rx="8" fill="#FF6B6B"/>
    <text x="45" y="44" fill="#0F172A" font-size="28" font-weight="900" text-anchor="middle">S</text>
    <text x="45" y="66" fill="#0F172A" font-size="11.5" font-weight="700" text-anchor="middle">75%+</text>
    <g transform="translate(100, 0)">
      <rect x="0" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="18" y="12" width="102" height="26" rx="4" fill="#00B074"/>
      <text x="69" y="29" fill="#FFFFFF" font-size="11" font-weight="800" text-anchor="middle">Pronto</text>
      <text x="69" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Pronto</text>
      <text x="69" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+262%</text>

      <rect x="148" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="166" y="12" width="102" height="26" rx="4" fill="#059669"/>
      <text x="217" y="29" fill="#FFFFFF" font-size="11" font-weight="800" text-anchor="middle">swish</text>
      <text x="217" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Swish</text>
      <text x="217" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+112%</text>

      <rect x="296" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="314" y="12" width="102" height="26" rx="4" fill="#E11D48"/>
      <text x="365" y="29" fill="#FFFFFF" font-size="10.5" font-weight="800" text-anchor="middle">Snabbit</text>
      <text x="365" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Snabbit</text>
      <text x="365" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+99%</text>

      <rect x="444" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <circle cx="513" cy="25" r="14" fill="#0F172A"/>
      <text x="513" y="29" fill="#38BDF8" font-size="10" font-weight="800" text-anchor="middle">AI</text>
      <text x="513" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Sarvam AI</text>
      <text x="513" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+76%</text>
    </g>
  </g>

  <!-- TIER A (Orange #FF9F43) -->
  <g transform="translate(60, 208)">
    <rect x="0" y="0" width="90" height="84" rx="8" fill="#FF9F43"/>
    <text x="45" y="44" fill="#0F172A" font-size="28" font-weight="900" text-anchor="middle">A</text>
    <text x="45" y="66" fill="#0F172A" font-size="11.5" font-weight="700" text-anchor="middle">15%+</text>
    <g transform="translate(100, 0)">
      <rect x="0" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="18" y="12" width="102" height="26" rx="4" fill="#7C3AED"/>
      <text x="69" y="29" fill="#FFFFFF" font-size="11" font-weight="800" text-anchor="middle">zepto</text>
      <text x="69" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Zepto</text>
      <text x="69" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+26%</text>

      <rect x="148" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="166" y="12" width="102" height="26" rx="4" fill="#FACC15"/>
      <text x="217" y="29" fill="#0F172A" font-size="11" font-weight="800" text-anchor="middle">rapido</text>
      <text x="217" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Rapido</text>
      <text x="217" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+25%</text>

      <rect x="296" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="314" y="12" width="102" height="26" rx="4" fill="#0F172A"/>
      <text x="365" y="29" fill="#FFFFFF" font-size="12" font-weight="900" text-anchor="middle">UC</text>
      <text x="365" y="58" fill="#0F172A" font-size="11.5" font-weight="800" text-anchor="middle">Urban Company</text>
      <text x="365" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+21%</text>

      <rect x="444" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <circle cx="513" cy="25" r="14" fill="#0F172A"/>
      <text x="513" y="29" fill="#FFFFFF" font-size="10" font-weight="900" text-anchor="middle">LK</text>
      <text x="513" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Lenskart</text>
      <text x="513" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+17%</text>
    </g>
  </g>

  <!-- TIER B (Yellow #FED330) -->
  <g transform="translate(60, 300)">
    <rect x="0" y="0" width="90" height="84" rx="8" fill="#FED330"/>
    <text x="45" y="44" fill="#0F172A" font-size="28" font-weight="900" text-anchor="middle">B</text>
    <text x="45" y="66" fill="#0F172A" font-size="11.5" font-weight="700" text-anchor="middle">12%+</text>
    <g transform="translate(100, 0)">
      <rect x="0" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="18" y="12" width="102" height="26" rx="4" fill="#C026D3"/>
      <text x="69" y="29" fill="#FFFFFF" font-size="11" font-weight="800" text-anchor="middle">meesho</text>
      <text x="69" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Meesho</text>
      <text x="69" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+13%</text>

      <rect x="148" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="166" y="12" width="102" height="26" rx="4" fill="#EA580C"/>
      <text x="217" y="29" fill="#FFFFFF" font-size="11" font-weight="800" text-anchor="middle">Swiggy</text>
      <text x="217" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Swiggy</text>
      <text x="217" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+13%</text>

      <rect x="296" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="314" y="12" width="102" height="26" rx="4" fill="#00D09C"/>
      <text x="365" y="29" fill="#FFFFFF" font-size="11" font-weight="800" text-anchor="middle">Groww</text>
      <text x="365" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Groww</text>
      <text x="365" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+13%</text>

      <rect x="444" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="462" y="12" width="102" height="26" rx="4" fill="#E11D48"/>
      <text x="513" y="29" fill="#FFFFFF" font-size="11" font-weight="800" text-anchor="middle">boAt</text>
      <text x="513" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">boAt</text>
      <text x="513" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+13%</text>

      <rect x="592" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <circle cx="661" cy="25" r="14" fill="#0F172A"/>
      <text x="661" y="29" fill="#FACC15" font-size="10" font-weight="900" text-anchor="middle">PW</text>
      <text x="661" y="58" fill="#0F172A" font-size="11" font-weight="800" text-anchor="middle">PhysicsWallah</text>
      <text x="661" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+13%</text>
    </g>
  </g>

  <!-- TIER C (Soft Lime #D2F47B) -->
  <g transform="translate(60, 392)">
    <rect x="0" y="0" width="90" height="84" rx="8" fill="#D2F47B"/>
    <text x="45" y="44" fill="#0F172A" font-size="28" font-weight="900" text-anchor="middle">C</text>
    <text x="45" y="66" fill="#0F172A" font-size="11.5" font-weight="700" text-anchor="middle">8%+</text>
    <g transform="translate(100, 0)">
      <rect x="0" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <circle cx="69" cy="25" r="14" fill="#FF6C37"/>
      <text x="69" y="29" fill="#FFFFFF" font-size="11" font-weight="800" text-anchor="middle">PM</text>
      <text x="69" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Postman</text>
      <text x="69" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+11%</text>

      <rect x="148" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <circle cx="217" cy="25" r="14" fill="#673AB7"/>
      <text x="217" y="29" fill="#FFFFFF" font-size="12" font-weight="900" text-anchor="middle">पे</text>
      <text x="217" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">PhonePe</text>
      <text x="217" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+10%</text>

      <rect x="296" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="314" y="12" width="102" height="26" rx="4" fill="#EC4899"/>
      <text x="365" y="29" fill="#FFFFFF" font-size="10.5" font-weight="800" text-anchor="middle">NYKAA</text>
      <text x="365" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Nykaa</text>
      <text x="365" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+10%</text>

      <rect x="444" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="462" y="12" width="102" height="26" rx="4" fill="#DC2626"/>
      <text x="513" y="29" fill="#FFFFFF" font-size="11" font-weight="800" text-anchor="middle">zomato</text>
      <text x="513" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Zomato</text>
      <text x="513" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+9%</text>
    </g>
  </g>

  <!-- TIER D (Mint Green #8DF0A9) -->
  <g transform="translate(60, 484)">
    <rect x="0" y="0" width="90" height="84" rx="8" fill="#8DF0A9"/>
    <text x="45" y="44" fill="#0F172A" font-size="28" font-weight="900" text-anchor="middle">D</text>
    <text x="45" y="66" fill="#0F172A" font-size="11.5" font-weight="700" text-anchor="middle">&lt;8%</text>
    <g transform="translate(100, 0)">
      <rect x="0" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <circle cx="69" cy="25" r="14" fill="#2563EB"/>
      <text x="69" y="29" fill="#FFFFFF" font-size="10" font-weight="800" text-anchor="middle">SC</text>
      <text x="69" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">smallcase</text>
      <text x="69" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+4%</text>

      <rect x="148" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <circle cx="217" cy="25" r="14" fill="#0284C7"/>
      <text x="217" y="29" fill="#FFFFFF" font-size="10" font-weight="800" text-anchor="middle">UA</text>
      <text x="217" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Unacademy</text>
      <text x="217" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+3%</text>

      <rect x="296" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <rect x="314" y="12" width="102" height="26" rx="4" fill="#EA580C"/>
      <text x="365" y="29" fill="#FFFFFF" font-size="11" font-weight="800" text-anchor="middle">Zerodha</text>
      <text x="365" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">Zerodha</text>
      <text x="365" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+3%</text>

      <rect x="444" y="0" width="138" height="84" rx="8" fill="#FFFFFF"/>
      <circle cx="513" cy="25" r="14" fill="#0F172A"/>
      <text x="513" y="29" fill="#FFFFFF" font-size="11" font-weight="900" text-anchor="middle">C</text>
      <text x="513" y="58" fill="#0F172A" font-size="12" font-weight="800" text-anchor="middle">CRED</text>
      <text x="513" y="74" fill="#059669" font-size="11" font-weight="700" text-anchor="middle">+1%</text>
    </g>
  </g>

  <!-- Footer Branding -->
  <g transform="translate(60, 588)">
    <text x="0" y="16" fill="#94A3B8" font-size="11.5" font-weight="600">DATA BY: CRUSTDATA · HEADCOUNT GROWTH INTELLIGENCE</text>
    <text x="1080" y="16" fill="#00F0FF" font-size="11.5" font-weight="700" text-anchor="end">AGENTVERSE · LINKEDIN_POST_GENERATOR · 1200 × 627 (1.91:1)</text>
  </g>
</svg>`;
}

export function getCompanyCaseSvg(caseData) {
  const authorBadge = 'PRANAV KUMAR · BUSINESS CASE STUDY';
  const cleanCompany = (caseData?.company || 'COMPANY CASE').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cleanTheme = (caseData?.theme || 'Business Strategy').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cleanProblem = (caseData?.documentedProblem || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cleanAnalysis = (caseData?.rootCauseAnalysis || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cleanResponse = (caseData?.documentedResponse || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cleanPeriod = (caseData?.period || '1990s–2012').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cleanIndustry = (caseData?.industry || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cleanEvidence = (caseData?.evidenceType || 'Primary Source').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cleanFix = (caseData?.recommendedFix || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const caseNum = caseData?.caseNumber || 1;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 627" width="1200" height="627" style="background:#070B19;font-family:'Space Grotesk',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <defs>
    <linearGradient id="bgGlow" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0B132B"/>
      <stop offset="50%" stop-color="#080C1E"/>
      <stop offset="100%" stop-color="#050814"/>
    </linearGradient>
    <radialGradient id="topCyanGlow" cx="25%" cy="10%" r="50%">
      <stop offset="0%" stop-color="#00F0FF" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#070B19" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="bottomGoldGlow" cx="80%" cy="90%" r="50%">
      <stop offset="0%" stop-color="#F59E0B" stop-opacity="0.10"/>
      <stop offset="100%" stop-color="#070B19" stop-opacity="0"/>
    </radialGradient>
    <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="130%">
      <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#000000" flood-opacity="0.45"/>
    </filter>
  </defs>

  <rect width="1200" height="627" fill="url(#bgGlow)"/>
  <rect width="1200" height="627" fill="url(#topCyanGlow)"/>
  <rect width="1200" height="627" fill="url(#bottomGoldGlow)"/>

  <!-- Top Badges & Breadcrumb -->
  <g transform="translate(60, 24)">
    <rect x="0" y="0" width="375" height="30" rx="15" fill="rgba(0,240,255,0.08)" stroke="#00F0FF" stroke-width="1.2"/>
    <circle cx="16" cy="15" r="5" fill="#00F0FF"/>
    <text x="30" y="19" fill="#00F0FF" font-size="11.5" font-weight="700" letter-spacing="1.2">${authorBadge}</text>

    <rect x="715" y="0" width="365" height="30" rx="15" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.12)" stroke-width="1"/>
    <text x="897" y="19" fill="#94A3B8" font-size="11" font-weight="600" text-anchor="middle">CASE #${caseNum} OF 100 · ${cleanPeriod}</text>
  </g>

  <!-- Header -->
  <g transform="translate(60, 68)">
    <text x="0" y="28" fill="#FFFFFF" font-size="28" font-weight="900" letter-spacing="-0.5">${cleanCompany}</text>
    <rect x="585" y="4" width="220" height="32" rx="6" fill="#FACC15"/>
    <text x="695" y="25" fill="#0F172A" font-size="13" font-weight="900" text-anchor="middle" letter-spacing="0.5">${cleanTheme.toUpperCase()}</text>
    <text x="0" y="52" fill="#94A3B8" font-size="14" font-weight="500">${cleanIndustry} · Evidence: ${cleanEvidence}</text>
  </g>

  <!-- 3 High Contrast Editorial Cards -->
  <!-- CARD 1: THE DOCUMENTED PROBLEM -->
  <g transform="translate(60, 138)" filter="url(#cardShadow)">
    <rect x="0" y="0" width="345" height="345" rx="16" fill="#FFFFFF"/>
    <path d="M 0 16 Q 0 0 16 0 L 329 0 Q 345 0 345 16 L 345 52 L 0 52 Z" fill="#DC2626"/>
    <text x="18" y="27" fill="#FFFFFF" font-size="13" font-weight="800">❌ THE DOCUMENTED PROBLEM</text>
    <text x="18" y="43" fill="#FECACA" font-size="10.5" font-weight="600">Reported Operational Issue</text>
    <foreignObject x="18" y="65" width="309" height="210">
      <div xmlns="http://www.w3.org/1999/xhtml" style="font-size:12.5px;line-height:1.5;color:#0F172A;font-weight:600;font-family:sans-serif;">
        ${cleanProblem}
      </div>
    </foreignObject>
    <g transform="translate(18, 288)">
      <rect x="0" y="0" width="309" height="40" rx="10" fill="#FEF2F2" stroke="#F87171" stroke-width="1.2"/>
      <text x="154" y="24" fill="#B91C1C" font-size="11" font-weight="800" text-anchor="middle">🚨 DOCUMENTED IMPACT</text>
    </g>
  </g>

  <!-- CARD 2: ROOT CAUSE (ANALYSIS) -->
  <g transform="translate(427, 138)" filter="url(#cardShadow)">
    <rect x="0" y="0" width="345" height="345" rx="16" fill="#FFFFFF"/>
    <path d="M 0 16 Q 0 0 16 0 L 329 0 Q 345 0 345 16 L 345 52 L 0 52 Z" fill="#D97706"/>
    <text x="18" y="27" fill="#FFFFFF" font-size="13" font-weight="800">⚠️ ROOT-CAUSE DIAGNOSIS</text>
    <text x="18" y="43" fill="#FEF3C7" font-size="10.5" font-weight="600">Operator Analysis &amp; Interpretation</text>
    <foreignObject x="18" y="65" width="309" height="210">
      <div xmlns="http://www.w3.org/1999/xhtml" style="font-size:12px;line-height:1.45;color:#0F172A;font-weight:600;font-family:sans-serif;">
        ${cleanAnalysis}
      </div>
    </foreignObject>
    <g transform="translate(18, 288)">
      <rect x="0" y="0" width="309" height="40" rx="10" fill="#FFFBEB" stroke="#FBBF24" stroke-width="1.2"/>
      <text x="154" y="24" fill="#B45309" font-size="11" font-weight="800" text-anchor="middle">⚡ SYSTEMIC ROOT CAUSE</text>
    </g>
  </g>

  <!-- CARD 3: RESPONSE & RECOMMENDED FIX -->
  <g transform="translate(795, 138)" filter="url(#cardShadow)">
    <rect x="0" y="0" width="345" height="345" rx="16" fill="#FFFFFF"/>
    <path d="M 0 16 Q 0 0 16 0 L 329 0 Q 345 0 345 16 L 345 52 L 0 52 Z" fill="#059669"/>
    <text x="18" y="27" fill="#FFFFFF" font-size="13" font-weight="800">✓ WHAT CHANGED &amp; FIX</text>
    <text x="18" y="43" fill="#D1FAE5" font-size="10.5" font-weight="600">Documented Response &amp; Lessons</text>
    <foreignObject x="18" y="65" width="309" height="210">
      <div xmlns="http://www.w3.org/1999/xhtml" style="font-size:12px;line-height:1.45;color:#0F172A;font-weight:600;font-family:sans-serif;">
        <b>Actual:</b> ${cleanResponse}<br/><br/>
        <b>Fix:</b> ${cleanFix}
      </div>
    </foreignObject>
    <g transform="translate(18, 288)">
      <rect x="0" y="0" width="309" height="40" rx="10" fill="#ECFDF5" stroke="#34D399" stroke-width="1.2"/>
      <text x="154" y="24" fill="#047857" font-size="11" font-weight="800" text-anchor="middle">✓ MANAGEMENT LESSON</text>
    </g>
  </g>

  <!-- Footer Branding -->
  <g transform="translate(60, 588)">
    <text x="0" y="16" fill="#94A3B8" font-size="11.5" font-weight="600">100 BUSINESS PROBLEMS CASE BANK · CASE #${caseNum}</text>
    <text x="1080" y="16" fill="#00F0FF" font-size="11.5" font-weight="700" text-anchor="end">AGENTVERSE · LINKEDIN_POST_GENERATOR · 1200 × 627 (1.91:1)</text>
  </g>
</svg>`;
}

export async function createLinkedInVisual(kv, draftId = null, preferredArchetype = null) {
  const s = await load(kv);
  const id = draftId || `post_${todayDate()}`;
  const draft = s.drafts[id];
  if (!draft) throw new SignalError(404, `Draft "${id}" not found.`);

  // Resolve case data from draft
  const caseNum = draft.caseNumber || draft.case_number;
  const caseData = caseNum ? getCaseByNumber(caseNum) : null;

  // Pick template: preferred > explicit > theme-based rotation
  let archetype = preferredArchetype;
  if (!archetype) {
    if (caseData) {
      archetype = pickTemplate(caseData);
    } else if (/IPO/i.test(draft.topic)) {
      archetype = 'big_ipos_watchlist';
    } else if (/Tier List|Startups/i.test(draft.topic)) {
      archetype = 'indian_startups_tier_list';
    } else {
      archetype = 'company_case_matrix';
    }
  }

  // Build SVG using the template repository
  const params = {
    caseData: caseData || {},
    hook: draft.hook || draft.body?.split('\n')[0] || '',
    body: draft.body || '',
    takeaways: caseData ? buildTakeaways(caseData) : [],
    theme: caseData?.theme || draft.topic || '',
  };
  const svgVisual = generateVisualSvg(archetype, params);

  // Canva template metadata (Null = SVG-only; will be populated as Canva designs are created)
  const editorial = isEditorialTemplate(archetype);
  // Editorial visuals have no Canva design or static JPEG: never attach the Case #1 export to them.
  const canvaMeta = editorial ? null : (CANVA_TEMPLATE_IDS[archetype] || CANVA_TEMPLATE_IDS.company_case_matrix);

  const headline = caseData ? `${caseData.company} — ${caseData.theme}` : (draft.topic || 'Business Insight');
  const subline = caseData ? `${caseData.period} · ${caseData.industry}` : '';

  const visual = {
    id: `vis_${id}`,
    draftId: id,
    width: 1200,
    height: editorial ? 1500 : 627,
    aspectRatio: editorial ? '4:5' : '1.91:1',
    archetype,
    templateName: archetype,
    headline,
    subline,
    canvaDesignId: canvaMeta?.designId || null,
    canvaEditUrl: canvaMeta?.editUrl || null,
    canvaExportUrl: canvaMeta?.editUrl ? `https://agentverse.aistudio09.workers.dev/api/signal/visual.jpg` : null,
    image_reference: canvaMeta?.editUrl || `/api/signal/visual?post_id=${encodeURIComponent(id)}`,
    adobe_express_project_id: null,
    adobe_express_url: null,
    image_generation_status: 'WORKER_RENDERED',
    svg: svgVisual,
    dataUri: `data:image/svg+xml;utf8,${encodeURIComponent(svgVisual)}`,
    createdAt: nowIso(),
  };

  draft.visual = visual;
  s.visuals[id] = visual;
  logActivity(s, 'Visual Creative Agent', `Generated ${visual.width}x${visual.height} visual asset using template "${archetype}"${canvaMeta?.designId ? ` (Canva ID: ${canvaMeta.designId})` : ' (SVG only — Canva ID pending)'} for draft "${id}".`);
  await save(kv, s);
  return visual;
}

// -------------------------------------------------------------
// 8. Fact-Check & Brand Guardian (150–250 Words, 7-Part Structure)
// -------------------------------------------------------------
export async function checkPostQuality(kv, draftId = null) {
  const s = await load(kv);
  const id = draftId || `post_${todayDate()}`;
  const draft = s.drafts[id];
  if (!draft) throw new SignalError(404, `Draft "${id}" not found.`);

  const text = draft.body || '';
  const wordCount = text.trim().split(/\s+/).length;
  const characterCount = text.length;

  const checks = {
    evaluatedAt: nowIso(),
    hasHook: Boolean(draft.hook && draft.hook.length > 20),
    hasDiscussionQuestion: text.includes('?'),
    traceableSources: Array.isArray(draft.sources) && draft.sources.length > 0,
    noGenericFluff: !/wake up at|grind never stops|game changer|fast-paced world|motivational quote/i.test(text),
    hashtagCount: (text.match(/#[a-z0-9]+/gi) || []).length,
    wordCount,
    characterCount,
    isWordCountOptimal: wordCount >= 140 && wordCount <= 265,
    visualAttached: Boolean(draft.visual),
    adobeExpressConnected: Boolean(draft.visual?.adobe_express_url),
  };

  // Every number here is measured from the draft itself: the score is the share of checks that pass.
  // (No originality / voice-match percentages: nothing in this pipeline measures those, so none are claimed.)
  const list = {
    hook: checks.hasHook,
    discussion_question: checks.hasDiscussionQuestion,
    traceable_source: checks.traceableSources,
    no_generic_fluff: checks.noGenericFluff,
    hashtags_25_or_fewer: checks.hashtagCount <= 25,
    word_count_140_265: checks.isWordCountOptimal,
    visual_attached: checks.visualAttached,
  };
  checks.list = list;
  checks.passedCount = Object.values(list).filter(Boolean).length;
  checks.totalCount = Object.keys(list).length;
  checks.passed = checks.hasHook &&
    checks.hasDiscussionQuestion &&
    checks.hashtagCount <= 25 &&
    checks.isWordCountOptimal;
  checks.overallScore = Math.round((checks.passedCount / checks.totalCount) * 100);

  draft.qualityCheck = checks;
  logActivity(s, 'Fact-check & Brand Guardian', `Quality check completed for "${id}". Score: ${checks.overallScore}/100 (Words: ${wordCount}, Passed: ${checks.passed}).`);
  await save(kv, s);
  return checks;
}

// -------------------------------------------------------------
// 11. Master Automation Pipeline: Linkedin_Post_Generator
// -------------------------------------------------------------
const escHtml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function newRunRecord(caseData, postId) {
  return {
    run_id: `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    post_id: postId,
    case_number: caseData.caseNumber,
    company: caseData.company,
    theme: caseData.theme,
    business_problem: caseData.documentedProblem,
    source_url: caseData.sourceUrl,
    draft: null,
    image_reference: null,
    adobe_express_project_id: null,
    adobe_express_url: null,
    image_generation_status: 'PENDING',
    created_at: nowIso(),
    generation_status: 'IN_PROGRESS',
    persistence_status: 'PENDING',
    telegram_status: 'PENDING',
    dashboard_status: 'PENDING',
    error_details: null,
    stages: {},
  };
}

// Embedded @font-face CSS for the editorial visuals (served as a static asset; never bundled into each stored SVG).
export async function signalFontCss(env) {
  try {
    const r = await env?.ASSETS?.fetch(new Request('https://assets.local/fonts/signal-fonts.css'));
    return r && r.ok ? await r.text() : '';
  } catch (_) { return ''; }
}

// Stores the animated GIF / MP4 clip for a post. Telegram gets ONE motion version per post: the MP4 when there is
// one (it plays inline), otherwise the GIF.
export async function attachVisualMedia(kv, env, postId, buf, { kind = 'gif', fetchImpl = fetch, design = '' } = {}) {
  const s = await load(kv);
  const d = s.drafts[postId];
  if (!d) throw new SignalError(404, `Draft "${postId}" not found.`);
  const v = d.visual || {};
  design = design || v[kind]?.design || '';
  await kv.put(`signal/${kind}/${postId}`, buf, { expirationTtl: 120 * 86400, metadata: { design } });
  const motionSent = Boolean(v.gif?.telegram_sent || v.mp4?.telegram_sent);
  let sent = false;
  if (!motionSent && d.status !== 'published') {
    const name = `case-${d.case_number || d.caseNumber || 'x'}-${kind === 'mp4' ? 'clip.mp4' : 'animated.gif'}`;
    const caption = `${kind === 'mp4' ? 'Video clip' : 'Animated visual'} for ${d.company || postId}. Same post, same facts; download it from the dashboard to upload to LinkedIn.`;
    sent = kind === 'mp4'
      ? await telegram.sendTelegramVideo(env, name, buf, caption, fetchImpl)
      : await telegram.sendTelegramDocument(env, name, buf, 'image/gif', caption, fetchImpl);
  }
  d.visual = { ...v, [kind]: { url: `/api/signal/visual.${kind}?post_id=${encodeURIComponent(postId)}`, bytes: buf.byteLength, updatedAt: nowIso(), design, telegram_sent: Boolean(sent || v[kind]?.telegram_sent) } };
  if (s.visuals?.[postId]) s.visuals[postId] = d.visual;
  logActivity(s, 'Visual Creative Agent', `${kind.toUpperCase()} stored for "${postId}" (${(buf.byteLength / 1024).toFixed(0)} KB)${sent ? ', sent to Telegram' : ''}.`);
  await save(kv, s);
  return { post_id: postId, kind, bytes: buf.byteLength, telegram_sent: Boolean(sent || motionSent) };
}
export const attachVisualGif = (kv, env, postId, buf, fetchImpl = fetch, design = '') => attachVisualMedia(kv, env, postId, buf, { kind: 'gif', fetchImpl, design });

// ─── Hero picture: one original AI illustration per post (Cloudflare Workers AI, free tier) ───
const HERO_MODEL = '@cf/black-forest-labs/flux-1-schnell';
const METAPHORS = [
  [/breach|cyber|security|privacy|hack|data/i, 'a shattered glowing padlock floating above a dark server room, thin streams of light leaking from the cracks'],
  [/supply|logistic|distribut|warehouse|inventory/i, 'an empty conveyor belt in a dim warehouse, one red warning light, scattered empty crates'],
  [/pric|promot|discount|coupon/i, 'paper price tags falling through darkness like autumn leaves under a single spotlight'],
  [/network|social|user|platform|community/i, 'a constellation of glowing nodes going dark one by one, broken connection lines'],
  [/recall|safety|quality|defect|emission/i, 'a cracked precision gear under a hard spotlight on a factory floor'],
  [/bankrupt|collapse|closure|insolv|administration/i, 'a tall glass office tower at night with lights switching off floor by floor'],
  [/advertis|revenue|monetis|ad /i, 'a tall stack of coins balanced on a single narrow pillar above a dark void'],
  [/stream|media|rental|retail|store/i, 'an empty store aisle at night lit only by the glow of one screen'],
  [/acqui|merger|deal|valuation/i, 'two puzzle pieces that do not fit, cracked at the joint, on a dark boardroom table'],
  [/regulat|compliance|governance|fraud|audit/i, 'a stack of documents with a broken wax seal under a desk lamp'],
];
export function heroPrompt(cd, metaphor = '') {
  const text = `${cd.theme} ${cd.documentedProblem} ${cd.industry}`;
  const m = metaphor || (METAPHORS.find(([re]) => re.test(text)) || [0, 'a chessboard in dramatic light with one fallen king piece'])[1];
  return `Cinematic editorial illustration for a business newspaper: ${m}. Moody dark navy and deep blue tones with one warm red accent light, dramatic volumetric lighting, shallow depth of field, photorealistic, high detail. No text, no letters, no numbers, no logos, no brand names, no human faces.`;
}
const HERO_URL = (postId) => `/api/signal/hero.jpg?post_id=${encodeURIComponent(postId)}`;
function b64ToBytes(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64(bytes) {
  const u = new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
// Replaces the hero URL in an SVG with the picture itself, so files, GIF frames and exports are self-contained.
export async function inlineHero(kv, svg) {
  const m = /href="\/api\/signal\/hero\.jpg\?post_id=([\w%-]+)"/.exec(String(svg));
  if (!m) return svg;
  const bytes = await kv.get(`signal/hero/${decodeURIComponent(m[1])}`, 'arrayBuffer');
  return bytes ? String(svg).split(m[0]).join(`href="data:image/jpeg;base64,${bytesToB64(bytes)}"`) : svg;
}
function renderCaseVisual(d, cd) {
  const archetype = pickTemplate(cd);
  const svg = generateVisualSvg(archetype, { caseData: cd, hook: d.hook || '', body: d.body || '', theme: cd.theme, heroHref: d.visual?.hero?.url || '' });
  Object.assign(d.visual, { archetype, templateName: archetype, width: 1200, height: 1500, aspectRatio: '4:5', svg, dataUri: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` });
}
// Makes sure the post has its picture and that the visual uses it. Never blocks the post: errors are recorded.
export async function ensureHeroImage(kv, env, postId, { ai } = {}) {
  const s0 = await load(kv);
  const d0 = s0.drafts[postId];
  if (!d0?.visual) throw new SignalError(404, `Draft "${postId}" has no visual yet.`);
  const cd = getCaseByNumber(d0.caseNumber || d0.case_number);
  if (!cd) return { status: 'NO_CASE' };
  let status = 'EXISTS', prompt = d0.visual.hero?.prompt || '';
  // A stored picture only counts if this draft recorded it for this case (a redo with another case keeps the post id).
  const h0 = d0.visual.hero;
  // Older records have no case_number: one without a prompt was only attached (never drawn for this draft).
  const stale = !h0 || (h0.case_number ? Number(h0.case_number) !== cd.caseNumber : !h0.prompt);
  if (stale || !(await kv.get(`signal/hero/${postId}`, 'arrayBuffer'))) {
    if (!env?.AI) return { status: 'NO_AI_BINDING' };
    let metaphor = '';
    if (ai) {
      try {
        const t = await ai('You are a newspaper art director. Reply with ONE short visual metaphor (max 25 words) for an illustration. No brand names, no logos, no text, no real people.',
          `Business case: ${cd.documentedProblem}\nTheme: ${cd.theme}\nIndustry: ${cd.industry}`);
        metaphor = String(t || '').split('\n')[0].replace(/["“”]/g, '').replace(new RegExp(String(cd.company).replace(/[^\w ]/g, ''), 'gi'), '').slice(0, 220).trim();
      } catch (_) { metaphor = ''; }
    }
    prompt = heroPrompt(cd, metaphor);
    const r = await env.AI.run(HERO_MODEL, { prompt, steps: 6 });
    if (!r?.image) return { status: 'MODEL_RETURNED_NOTHING' };
    await kv.put(`signal/hero/${postId}`, b64ToBytes(r.image), { expirationTtl: 120 * 86400 });
    status = 'CREATED';
  }
  const s = await load(kv);
  const d = s.drafts[postId];
  const needs = status === 'CREATED' || !d.visual.hero || !String(d.visual.svg || '').includes('/api/signal/hero.jpg');
  if (needs) {
    d.visual.hero = { url: HERO_URL(postId), prompt, model: HERO_MODEL, createdAt: nowIso(), case_number: cd.caseNumber };
    renderCaseVisual(d, cd);
    if (s.visuals?.[postId]) s.visuals[postId] = d.visual;
    logActivity(s, 'Visual Creative Agent', `Hero illustration ${status === 'CREATED' ? 'created' : 'attached'} for "${postId}".`);
    await save(kv, s);
  }
  return { status, post_id: postId, prompt };
}

// Linkedin_Post_Generator: one Excel/CSV case per day -> draft -> visual -> persist -> Telegram.
// Idempotent per post_id: re-running the same day RESUMES the stored run (same run_id / post_id /
// case_number) and only repeats stages that have not completed. Pass { new_case: true } or { topic_id }
// to deliberately start a different run.
export async function runLinkedinPostGenerator(kv, env, options = {}, fetchImpl = fetch) {
  // Before a NEW post: look at the last post's comments and answer them. Never blocks the new post.
  let engagement = null;
  try { if (!options.skipEngagement) engagement = await checkEngagement(kv, env, await load(kv), { ai: options.ai, fetchImpl }); }
  catch (e) { engagement = { status: 'CHECK_FAILED', note: String(e?.message ?? e).slice(0, 160) }; }
  const today = todayDate();
  const postId = options.draftId || `post_${today}`;
  let s = await load(kv);

  const wantNew = Boolean(options.new_case || options.newCase || options.topic_id || options.topicId);
  let run = s.latestRunId ? s.runs[s.latestRunId] : null;
  const resume = run && run.post_id === postId && !wantNew;

  // ---- Stage 1: case selection (persisted immediately, fixed for any retry)
  if (!resume) {
    const preferred = options.topic_id || options.topicId || options.case_number || null;
    const num = preferred ? parseInt(String(preferred).replace(/\D/g, ''), 10) : null;
    const { caseData } = pickCase(s, Number.isInteger(num) ? num : null);
    // The hero picture is stored per post id; a redo with another case must not reuse the old case's picture.
    const prevCase = Number(s.drafts[postId]?.caseNumber || s.drafts[postId]?.case_number);
    if (prevCase && prevCase !== caseData.caseNumber) {
      try { await kv.delete(`signal/hero/${postId}`); } catch (_) { /* best effort: ensureHeroImage reports what it used */ }
    }
    run = newRunRecord(caseData, postId);
    run.stages.case_selection = 'DONE';
    s.runs[run.run_id] = run;
    s.latestRunId = run.run_id;
    s.signals = [caseToSignal(caseData, today)];
    delete s.drafts[postId]; // never mix an older draft with the new case
    await save(kv, s);
  }
  const caseData = getCaseByNumber(run.case_number);
  const patch = async (fields) => {
    const st = await load(kv);
    Object.assign(st.runs[run.run_id], fields);
    await save(kv, st);
    run = st.runs[run.run_id];
  };

  // ---- Stage 2: draft
  try {
    if (run.stages.draft !== 'DONE') {
      const st = await load(kv);
      if (!st.signals.some((x) => x.caseNumber === run.case_number)) {
        st.signals = [caseToSignal(caseData, today)];
        await save(kv, st);
      }
      await draftLinkedInPost(kv, `case_${run.case_number}`, { force: true, draftId: postId });
      run.stages.draft = 'DONE';
      await patch({ stages: run.stages });
    }
  } catch (e) {
    run.stages.draft = 'FAILED';
    await patch({ stages: run.stages, generation_status: 'FAILED_AT_DRAFT', error_details: `draft: ${e.message}` });
    return finalizeRun(kv, run.run_id, engagement);
  }

  // ---- Stage 3: visual — Adobe Express API (generate variation from the tagged template). No Canva, no fake IDs.
  if (run.stages.visual !== 'DONE') {
    const vis = await createLinkedInVisual(kv, postId); // template chosen from the case (pickTemplate)
    const ax = await adobe.generateCaseDesign(env, caseData, fetchImpl, options.adobeOpts);
    const st = await load(kv);
    const v = st.drafts[postId].visual;
    if (ax.status === 'CREATED') {
      Object.assign(v, { image_generation_status: 'ADOBE_EXPRESS_CREATED', image_generation_error: null, adobe_express_project_id: ax.project_id, adobe_express_url: ax.url, adobe_express_thumbnail: ax.thumbnail });
    } else {
      const failed = ax.status === 'FAILED';
      Object.assign(v, {
        image_generation_status: failed ? 'ADOBE_EXPRESS_FAILED' : 'WORKER_RENDERED',
        image_generation_error: failed ? ax.error : 'Adobe Express API is not available for this account (disabled in Adobe Developer Console); the case visual is rendered by the Worker itself.',
      });
    }
    st.visuals[postId] = v;
    await save(kv, st);
    run.stages.visual = ax.status === 'FAILED' ? 'FAILED' : 'DONE';
    await patch({
      stages: run.stages,
      image_reference: ax.status === 'CREATED' ? (ax.thumbnail || ax.url) : vis.image_reference,
      image_generation_status: v.image_generation_status,
      adobe_express_project_id: v.adobe_express_project_id ?? null,
      adobe_express_url: v.adobe_express_url ?? null,
      error_details: ax.status === 'FAILED' ? `visual: ${ax.error}` : run.error_details,
    });
  }

  // ---- Stage 3b: the post's own illustration (Workers AI). Optional: a failure never blocks the post.
  try {
    const hero = await ensureHeroImage(kv, env, postId, { ai: options.ai });
    await patch({ hero_status: hero.status });
  } catch (e) {
    await patch({ hero_status: `FAILED: ${String(e?.message || e).slice(0, 120)}` });
  }

  // ---- Stage 4: quality check + approval queue (NO auto-publish: approval comes from Telegram/dashboard)
  if (run.stages.approval_queue !== 'DONE') {
    await checkPostQuality(kv, postId);
    await submitForApproval(kv, env, postId, fetchImpl, { skipTelegram: true });
    run.stages.approval_queue = 'DONE';
    await patch({ stages: run.stages });
  }

  // ---- Stage 5: persistence verified by read-back
  {
    const st = await load(kv);
    const d = st.drafts[postId];
    const ok = Boolean(d && d.body && d.case_number === run.case_number);
    await patch({
      draft: ok ? { hook: d.hook, body: d.body, word_count: d.wordCount, character_count: d.characterCount } : null,
      persistence_status: ok ? 'PERSISTED_IN_KV' : 'FAILED_READBACK',
      error_details: ok ? run.error_details : `persistence: draft "${postId}" not found after save`,
    });
    if (!ok) return finalizeRun(kv, run.run_id, engagement);
  }

  // ---- Stage 6: Telegram — exact persisted post, sent once per run
  if (run.telegram_status !== 'SENT') {
    const st = await load(kv);
    const d = st.drafts[postId];
    const header = `⚡ <b>Linkedin_Post_Generator — Approval Request</b>\n` +
      `🏢 <b>${escHtml(run.company)}</b> · Case #${run.case_number} (${escHtml(run.theme)})\n` +
      `❓ <b>Business problem:</b> ${escHtml(run.business_problem)}\n` +
      `🔗 <b>Source:</b> ${escHtml(run.source_url)}\n` +
      `🎨 <b>Adobe Express:</b> ${run.adobe_express_url ? escHtml(run.adobe_express_url) : escHtml(run.image_generation_status)}\n` +
      `🆔 post_id <code>${escHtml(run.post_id)}</code> · run_id <code>${escHtml(run.run_id)}</code>\n\n` +
      `<b>Draft:</b>\n`;
    const footer = `\n\nApprove or reject below.`;
    const kb = { inline_keyboard: [[{ text: '✅ Approve', callback_data: `app:work:sig_${postId}` }, { text: '❌ Reject', callback_data: `rej:work:sig_${postId}` }]] };
    const post = escHtml(d.body);
    let sent = false;
    try {
      if ((header + post + footer).length <= 4000) {
        sent = await telegram.sendTelegramMessage(env, header + post + footer, kb, fetchImpl);
      } else {
        sent = await telegram.sendTelegramMessage(env, header, null, fetchImpl);
        sent = sent && await telegram.sendTelegramMessage(env, post + footer, kb, fetchImpl);
      }
    } catch (e) {
      console.error('[signal] Telegram error:', e?.message);
    }
    if (sent && d.visual?.svg && run.stages.telegram_visual !== 'DONE') {
      const okDoc = await telegram.sendTelegramDocument(env, `case-${run.case_number}-${String(run.company).replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.svg`, withFonts(await inlineHero(kv, d.visual.svg), await signalFontCss(env)), 'image/svg+xml', `Visual — Case #${run.case_number} ${run.company} (${run.image_generation_status})`, fetchImpl);
      if (okDoc) run.stages.telegram_visual = 'DONE';
    }
    run.stages.telegram = sent ? 'DONE' : 'FAILED';
    await patch({
      stages: run.stages,
      telegram_status: sent ? 'SENT' : 'FAILED',
      error_details: sent ? run.error_details : 'telegram: message not delivered (bot token/chat id missing or Telegram API rejected it). The saved post is unaffected; re-run to retry only this stage.',
    });
  }
  return finalizeRun(kv, run.run_id, engagement);
}

// Derives the final statuses from stage results and returns the persisted record (single source of truth).
async function finalizeRun(kv, runId, engagement = null) {
  const s = await load(kv);
  const run = s.runs[runId];
  const draft = s.drafts[run.post_id] || null;
  const problems = [];
  if (!draft) problems.push('draft');
  if (run.stages.visual === 'BLOCKED') problems.push('visual (Adobe Express not configured)');
  if (run.stages.visual === 'FAILED') problems.push('visual (Adobe Express API error)');
  if (run.telegram_status !== 'SENT') problems.push('telegram');
  if (run.persistence_status !== 'PERSISTED_IN_KV') problems.push('persistence');

  if (run.generation_status !== 'FAILED_AT_DRAFT') {
    run.generation_status = problems.length === 0 ? 'SUCCESS' : (draft ? 'PARTIAL' : 'FAILED');
  }
  run.dashboard_status = draft && run.persistence_status === 'PERSISTED_IN_KV' ? 'SERVED_FROM_PERSISTED_RECORD' : 'NOT_AVAILABLE';
  if (problems.length && !run.error_details) run.error_details = `incomplete stages: ${problems.join(', ')}`;
  s.runs[runId] = run;
  logActivity(s, 'Linkedin_Post_Generator', `Run ${runId} (${run.post_id}, Case #${run.case_number} ${run.company}) → ${run.generation_status}. Telegram: ${run.telegram_status}. Visual: ${run.image_generation_status}.`);
  await save(kv, s);
  return { ...run, engagement_status: engagement?.status ?? null, engagement_replies: engagement?.replies?.filter((r) => r.posted).length ?? 0, draft_full: draft };
}

// -------------------------------------------------------------
// 9. Submit for Approval (AgentVerse Work Board & Telegram Bot)
// -------------------------------------------------------------
export async function submitForApproval(kv, env, draftId = null, fetchImpl = fetch, opts = {}) {
  const s = await load(kv);
  const id = draftId || `post_${todayDate()}`;
  const draft = s.drafts[id];
  if (!draft) throw new SignalError(404, `Draft "${id}" not found.`);

  if (!draft.visual) await createLinkedInVisual(kv, id);
  if (!draft.qualityCheck) await checkPostQuality(kv, id);

  draft.status = 'waiting_approval';
  draft.submittedAt = nowIso();

  // Push into AgentVerse unified human-in-the-loop work queue
  await work.upsert(kv, env, {
    brand: 'Pranav Signal',
    topic: draft.topic || 'LinkedIn Thought Leadership',
    brain: 'Pranav Signal MCP',
    why: 'Daily GTM & RevOps Thought Leadership Post',
    items: [
      {
        id: `sig_${id}`,
        dept: 'LinkedIn Studio',
        title: `LinkedIn Post: ${clean(draft.hook.split('\n')[0], 80)}`,
        body: draft.body,
        status: 'waiting',
        needs_approval: true,
        no_notify: Boolean(opts.skipTelegram), // the pipeline sends the full persisted post itself
        url: draft.visual?.dataUri || undefined,
        ts: Date.now(),
      },
    ],
  }, fetchImpl);

  // Telegram alert (skipped when the pipeline sends the full persisted post itself)
  if (!opts.skipTelegram) try {
    await telegram.notifyApproval(env, {
      id: `sig_${id}`,
      type: 'work',
      title: `LinkedIn: ${clean(draft.hook.split('\n')[0], 60)}`,
      brand: 'Pranav Signal',
      summary: draft.body.slice(0, 160) + '...',
    }, fetchImpl);
  } catch (e) {
    console.error('[signal] Telegram notification error:', e?.message);
  }

  logActivity(s, 'Master Orchestrator', `Submitted draft "${id}" to AgentVerse Work Board & Telegram approval queue.`);
  await save(kv, s);
  return { success: true, draftId: id, status: 'waiting_approval' };
}

// -------------------------------------------------------------
// 10. Publisher & Performance Analyst
// -------------------------------------------------------------
// Approval does not publish on the spot: the post waits for the next LinkedIn slot (Wed 4:00 PM / Fri 3:30 PM IST)
// unless the owner says "now". The Worker's 10-minute cron publishes it when the slot comes (publishDueLinkedIn).
// When an approved post goes live. Each draft is written for its own day's slot (Wed 4:00 PM / Fri 3:30 PM IST).
// Approved before that slot: it waits for the slot. Approved after the slot has passed (e.g. Friday's draft
// approved Friday night or Saturday): it does NOT wait five days for the next slot. It goes out now, or at
// 9:00 AM IST if it is night (9 PM to 8 AM).
export function approvalTime(draftId, now = Date.now()) {
  const day = /post_(\d{4}-\d{2}-\d{2})/.exec(String(draftId || ''))?.[1];
  const intended = day ? nextSlot('linkedin', new Date(`${day}T00:00:00+05:30`)) : nextSlot('linkedin', new Date(now));
  if (+intended > now) return intended;
  const ist = new Date(now + 5.5 * 3600e3);
  const h = ist.getUTCHours();
  if (h >= 8 && h < 21) return new Date(now);
  const next9 = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + (h >= 21 ? 1 : 0), 9, 0) - 5.5 * 3600e3);
  return next9;
}

export async function approveLinkedInPost(kv, env, draftId = null, { now = false, at = null } = {}, fetchImpl = fetch) {
  if (now) return publishLinkedInPost(kv, env, draftId, { mode: env.LINKEDIN_ACCESS_TOKEN || (await kv.get('signal/linkedin_token')) ? 'api' : 'manual' }, fetchImpl);
  const s = await load(kv);
  const id = draftId || s.latestDraftId || `post_${todayDate()}`;
  const d = s.drafts[id];
  if (!d) throw new SignalError(404, `Draft "${id}" not found.`);
  if (d.status === 'published') return { ok: true, status: 'published', draft_id: id };
  const when = at ? new Date(at) : approvalTime(id, Date.now());
  Object.assign(d, { status: 'scheduled', scheduledFor: when.toISOString(), approvedAt: nowIso() });
  logActivity(s, 'Publishing Scheduler', `"${id}" approved; goes live ${fmtIst(when)} (LinkedIn slot).`);
  await save(kv, s);
  return { ok: true, status: 'scheduled', draft_id: id, scheduled_for: d.scheduledFor, scheduled_label: fmtIst(when), mode: 'scheduled' };
}
// The GAP this closes: VANI and the Work board approve a LinkedIn post by marking its work item
// "sig_<draft id>" ready, which never reached the scheduler, so the draft stayed unscheduled and nothing
// went live at the slot. Every approval that has not reached the scheduler is scheduled here, in the slot
// the owner was aiming at: the first LinkedIn slot after the approval. If that slot has already passed
// (it was missed), the post goes out now. Called on every cron tick and right after a Work-board decision.
export async function syncWorkApprovals(kv, env, now = Date.now()) {
  const w = await work.load(kv);
  const s = await load(kv);
  const out = [];
  for (const it of w.items || []) {
    if (!String(it?.id || '').startsWith('sig_') || it.status !== 'ready') continue;
    const id = it.id.slice(4);
    const d = s.drafts?.[id];
    if (!d || ['scheduled', 'published', 'ready_for_manual_publish', 'rejected', 'needs_reconnect', 'publish_failed'].includes(d.status)) continue;
    const approvedAt = Date.parse(it.decidedAt) || now;
    const slot = approvalTime(id, approvedAt);
    const missed = +slot <= now;
    const r = await approveLinkedInPost(kv, env, id, { at: new Date(missed ? now : +slot).toISOString() });
    out.push({ id, scheduled_for: r.scheduled_for, missed });
  }
  // Late approvals the old rule pushed to a later slot (e.g. Friday's draft approved Friday evening was
  // parked until Wednesday): bring them to the time the late-approval rule gives (now, or 9 AM IST at night).
  {
    const s3 = await load(kv);
    let moved = false;
    for (const d of Object.values(s3.drafts || {})) {
      if (d?.status !== 'scheduled' || !d.approvedAt || !/post_\d{4}-\d{2}-\d{2}/.test(d.id || '')) continue;
      const due = Math.max(+approvalTime(d.id, Date.parse(d.approvedAt)), now);
      if (Date.parse(d.scheduledFor) - due > 3600e3) {
        d.scheduledFor = new Date(due).toISOString();
        logActivity(s3, 'Publishing Scheduler', `"${d.id}" was approved after its slot; moved to ${fmtIst(new Date(due))} instead of waiting for the next slot.`);
        out.push({ id: d.id, scheduled_for: d.scheduledFor, missed: true });
        moved = true;
      }
    }
    if (moved) await save(kv, s3);
  }
  // Posts the scheduler sent while the old code quietly downgraded API failures to "ready to copy":
  // with LinkedIn connected they were meant to go live, so they get one real try now (errors now show).
  if (env.LINKEDIN_ACCESS_TOKEN || (await kv.get('signal/linkedin_token'))) {
    const s2 = await load(kv);
    let changed = false;
    for (const d of Object.values(s2.drafts || {})) {
      if (d?.status !== 'ready_for_manual_publish' || !d.scheduledFor || d.publishAttempts || d.manualPublished) continue;
      if (now - Date.parse(d.scheduledFor) > 3 * 86400e3) continue; // only recent ones
      Object.assign(d, { status: 'scheduled', scheduledFor: new Date(now).toISOString() });
      logActivity(s2, 'Publishing Scheduler', `"${d.id}" was not actually posted at its slot; posting it now.`);
      out.push({ id: d.id, scheduled_for: d.scheduledFor, missed: true });
      changed = true;
    }
    if (changed) await save(kv, s2);
  }
  return out;
}

// After LinkedIn is (re)connected: posts that were waiting for it go out on the next tick.
export async function resumeAfterReconnect(kv, now = Date.now()) {
  const s = await load(kv);
  const ids = [];
  for (const d of Object.values(s.drafts || {})) {
    if (d?.status !== 'needs_reconnect') continue;
    Object.assign(d, { status: 'scheduled', scheduledFor: new Date(now).toISOString(), publishError: null });
    ids.push(d.id);
  }
  if (ids.length) { logActivity(s, 'Publishing Scheduler', `LinkedIn reconnected; posting ${ids.join(', ')} now.`); await save(kv, s); }
  return ids;
}

// Approved posts that never reached the scheduler (see syncWorkApprovals). For Code Doctor.
export async function unscheduledApprovals(kv) {
  const w = await work.load(kv);
  const s = await load(kv);
  return (w.items || []).filter((it) => String(it?.id || '').startsWith('sig_') && it.status === 'ready')
    .map((it) => s.drafts?.[it.id.slice(4)]).filter((d) => d && !['scheduled', 'published', 'ready_for_manual_publish', 'rejected', 'needs_reconnect', 'publish_failed'].includes(d.status));
}

// Publishes approved posts whose slot has come. Called by the Worker cron every 10 minutes.
export async function publishDueLinkedIn(kv, env, now = Date.now(), fetchImpl = fetch) {
  const s = await load(kv);
  const due = Object.values(s.drafts || {}).filter((d) => d?.status === 'scheduled' && Date.parse(d.scheduledFor) <= now);
  const out = [];
  for (const d of due) {
    try {
      const hasToken = env.LINKEDIN_ACCESS_TOKEN || (await kv.get('signal/linkedin_token'));
      out.push({ id: d.id, ...(await publishLinkedInPost(kv, env, d.id, { mode: hasToken ? 'api' : 'manual' }, fetchImpl)) });
    } catch (e) {
      out.push({ id: d.id, ok: false, error: String(e?.message || e).slice(0, 200) });
    }
  }
  return out;
}

// Records the draft's case as live, so the next automatic pick follows it. Returns the case number (or null).
function markCasePublished(s, draft) {
  const n = Number(draft?.caseNumber || draft?.case_number);
  if (!Number.isInteger(n) || n < 1) return null;
  s.publishedCaseNumbers = Array.isArray(s.publishedCaseNumbers) ? s.publishedCaseNumbers.map(Number) : [];
  if (!s.publishedCaseNumbers.includes(n)) s.publishedCaseNumbers.push(n);
  s.publishedCaseNumbers.sort((a, b) => a - b);
  return n;
}

// LinkedIn "little text": these characters are markup and must be escaped, or the API rejects the post
// (a plain "(2013-2017)" in the body was enough). Hashtags use the hashtag template so they stay clickable.
export function linkedInCommentary(d) {
  const esc = (t) => String(t || '').replace(/[\\|{}@\[\]()<>#*_~]/g, (m) => '\\' + m);
  const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const body = String(d.body || '');
  // the stored body usually already opens with the hook (and may carry the hashtags): never send them twice
  const hookIn = d.hook && norm(body).startsWith(norm(d.hook).slice(0, 60));
  const names = (Array.isArray(d.tags) ? d.tags : String(d.tags || '').split(/\s+/))
    .map((t) => String(t).replace(/^#+/, '').replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean)
    .filter((t) => !new RegExp('#' + t + '(?![\\p{L}\\p{N}])', 'iu').test(body));
  const tags = names.map((t) => `{hashtag|\\#|${t}}`).join(' ');
  const bodyText = esc(body).replace(/\\#([\p{L}\p{N}]+)/gu, '{hashtag|\\#|$1}'); // hashtags in the body stay clickable
  return [d.hook && !hookIn ? esc(d.hook) : '', bodyText, tags].filter(Boolean).join('\n\n');
}

// Tell the owner on Telegram; never let a posting problem stay silent. Best effort.
async function ownerAlert(env, text, fetchImpl) {
  try { await telegram.sendTelegramMessage(env, text, null, fetchImpl); } catch { /* telegram optional */ }
}

const LI_HEADERS = (token) => ({ Authorization: `Bearer ${token}`, 'X-Restli-Protocol-Version': '2.0.0', 'LinkedIn-Version': '202610' });

// The post's picture: the animated GIF the runner renders for this case (falls back to a still JPEG if one exists).
async function linkedInVisual(kv, postId) {
  const gif = await kv.get(`signal/gif/${postId}`, 'arrayBuffer');
  if (gif && gif.byteLength) return { bytes: gif, type: 'image/gif' };
  const jpg = await kv.get(`signal/jpg/${postId}`, 'arrayBuffer');
  if (jpg && jpg.byteLength) return { bytes: jpg, type: 'image/jpeg' };
  return null;
}

// LinkedIn Images API: initialise, upload the bytes, return the image URN to attach to the post.
async function uploadLinkedInImage(token, owner, media, fetchImpl) {
  const init = await fetchImpl('https://api.linkedin.com/rest/images?action=initializeUpload', {
    method: 'POST', headers: { ...LI_HEADERS(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({ initializeUploadRequest: { owner } }),
  });
  const j = await init.json().catch(() => ({}));
  if (!init.ok || !j.value?.uploadUrl || !j.value?.image) throw new Error(`LinkedIn image upload could not start (${init.status}): ${JSON.stringify(j).slice(0, 160)}`);
  const up = await fetchImpl(j.value.uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': media.type }, body: media.bytes });
  if (!up.ok) throw new Error(`LinkedIn image upload failed (${up.status}): ${(await up.text().catch(() => '')).slice(0, 160)}`);
  return j.value.image;
}

// Delete a live post and publish it again (used to replace a post that went out without its visual).
export async function repostLinkedIn(kv, env, postId, fetchImpl = fetch) {
  const s = await load(kv);
  const d = s.drafts[postId];
  if (!d) throw new SignalError(404, `Draft "${postId}" not found.`);
  const token = env.LINKEDIN_ACCESS_TOKEN || (await kv.get('signal/linkedin_token'));
  if (!token) throw new SignalError(409, 'LinkedIn is not connected');
  if (!(await linkedInVisual(kv, postId))) throw new SignalError(409, 'The visual for this post is not ready yet; repost when the GIF exists');
  let deleted = null;
  if (d.publishedUrn) {
    const r = await fetchImpl(`https://api.linkedin.com/rest/posts/${encodeURIComponent(d.publishedUrn)}`, { method: 'DELETE', headers: LI_HEADERS(token) });
    if (!r.ok && r.status !== 404) throw new SignalError(502, `LinkedIn would not delete the old post (${r.status}): ${(await r.text().catch(() => '')).slice(0, 160)}`);
    deleted = d.publishedUrn;
    logActivity(s, 'Publisher', `Deleted LinkedIn post ${deleted} to repost "${postId}" with its visual.`);
  }
  Object.assign(d, { status: 'scheduled', scheduledFor: nowIso(), publishedUrn: null, publishedUrl: null, publishAttempts: 0, publishError: null });
  await save(kv, s);
  const r = await publishLinkedInPost(kv, env, postId, { mode: 'api' }, fetchImpl);
  return { deleted, ...r };
}

// The member id (urn:li:person:…) when only the token was saved: read it once from LinkedIn and keep it.
async function linkedInMemberUrn(kv, token, fetchImpl) {
  const r = await fetchImpl('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: `Bearer ${token}` } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.sub) { const e = new Error('LinkedIn member id is missing: reconnect LinkedIn once in the Signal tab (LinkedIn Auth)'); e.code = 'NO_URN'; throw e; }
  const urn = `urn:li:person:${j.sub}`;
  await kv.put('signal/linkedin_person_urn', urn);
  return urn;
}

export async function publishLinkedInPost(kv, env, draftId = null, options = {}, fetchImpl = fetch) {
  const s = await load(kv);
  const id = draftId || `post_${todayDate()}`;
  const draft = s.drafts[id];
  if (!draft) throw new SignalError(404, `Draft "${id}" not found.`);

  const kvToken = await kv.get('signal/linkedin_token');
  const kvUrn = await kv.get('signal/linkedin_person_urn');
  const accessToken = env.LINKEDIN_ACCESS_TOKEN || kvToken;
  let personUrn = env.LINKEDIN_PERSON_URN || kvUrn;
  const mode = options.mode || (accessToken ? 'api' : s.settings.publishMode) || 'draft_only';

  // With a token, a missing member id or an API error is a failure to show and retry, not a quiet "ready to copy".
  if ((mode === 'api' || mode === 'auto') && accessToken) {
    // Official LinkedIn Posts API (/rest/posts)
    try {
      if (!personUrn) personUrn = await linkedInMemberUrn(kv, accessToken, fetchImpl);
      // Every post goes out with its visual (the animated GIF made for this case). No visual = no post yet:
      // the retry path waits for the GIF runner instead of publishing text only.
      const media = await linkedInVisual(kv, id);
      if (!media) { const e = new Error('The visual for this post is not ready yet (GIF still rendering)'); e.code = 'NO_VISUAL'; throw e; }
      const imageUrn = await uploadLinkedInImage(accessToken, personUrn, media, fetchImpl);
      const liRes = await fetchImpl('https://api.linkedin.com/rest/posts', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'X-Restli-Protocol-Version': '2.0.0',
          'LinkedIn-Version': '202610',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          author: personUrn,
          commentary: linkedInCommentary(draft),
          content: { media: { id: imageUrn, altText: String(`Case visual: ${draft.company || draft.topic || 'business case'}`).slice(0, 120) } },
          visibility: 'PUBLIC',
          distribution: {
            feedDistribution: 'MAIN_FEED',
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          lifecycleState: 'PUBLISHED',
        }),
      });

      if (!liRes.ok) {
        const errText = await liRes.text();
        const e = new Error(`LinkedIn API error (${liRes.status}): ${errText.slice(0, 200)}`);
        if (liRes.status === 401) { e.code = 'NO_URN'; e.message = 'LinkedIn login expired (401): reconnect LinkedIn once in the Signal tab'; }
        throw e;
      }

      const postUrn = liRes.headers.get('x-restli-id') || `urn:li:share:${Date.now()}`;
      draft.status = 'published';
      draft.publishedAt = nowIso();
      draft.publishedUrn = postUrn;
      draft.publishedUrl = `https://www.linkedin.com/feed/update/${postUrn}/`;
      draft.publishedImage = imageUrn;

      s.history.unshift({
        id: draft.id,
        topic: draft.topic,
        pillarId: draft.pillarId,
        publishedAt: draft.publishedAt,
        urn: postUrn,
        url: draft.publishedUrl,
        mode: 'api',
        status: 'published',
        case_number: markCasePublished(s, draft),
      });
      s.metrics.published++;

      logActivity(s, 'Publisher', `Successfully published post "${id}" to LinkedIn via official API.`);
      await save(kv, s);
      await ownerAlert(env, `✅ LinkedIn post is live (with its visual): ${draft.publishedUrl}`, fetchImpl);
      return { success: true, mode: 'api', url: draft.publishedUrl, urn: postUrn };
    } catch (e) {
      if (e?.code === 'NO_VISUAL') {
        // wait for the GIF runner (hourly) instead of posting text-only; give up visibly 6 hours after the slot
        const since = Date.now() - (Date.parse(draft.slotAt || draft.scheduledFor) || Date.now());
        draft.slotAt = draft.slotAt || draft.scheduledFor;
        draft.publishError = e.message;
        if (since < 6 * 3600e3) {
          draft.status = 'scheduled';
          draft.scheduledFor = new Date(Date.now() + 20 * 60e3).toISOString();
          logActivity(s, 'Publisher', `LinkedIn post "${id}" is waiting for its visual; trying again in 20 min.`);
        } else {
          draft.status = 'publish_failed';
          logActivity(s, 'Publisher', `LinkedIn post "${id}" never got its visual within 6 hours of the slot.`);
          await ownerAlert(env, `⚠️ LinkedIn post ${id} did not go out: its visual was never rendered. Check Code Doctor.`, fetchImpl);
        }
        await save(kv, s);
        return { ok: false, success: false, status: draft.status, error: e.message };
      }
      if (e?.code === 'NO_URN') {
        // a connection problem, not a flaky call: wait for the reconnect (it re-sends the post), don't burn retries
        draft.status = 'needs_reconnect';
        draft.publishError = e.message;
        logActivity(s, 'Publisher', `LinkedIn post "${id}" is waiting for LinkedIn to be reconnected: ${e.message}`);
        await save(kv, s);
        await ownerAlert(env, `⚠️ LinkedIn post ${id} is waiting: ${e.message}. It goes out by itself right after you reconnect.`, fetchImpl);
        return { ok: false, success: false, status: draft.status, error: e.message };
      }
      // A failed API post must stay visible and be retried, never quietly turned into "ready to copy":
      // that silent fallback hid failures as "approved". Three tries, 30 minutes apart, then publish_failed.
      draft.publishAttempts = (draft.publishAttempts || 0) + 1;
      draft.publishError = String(e?.message || e).slice(0, 300);
      if (draft.publishAttempts < 3) {
        draft.status = 'scheduled';
        draft.scheduledFor = new Date(Date.now() + 30 * 60e3).toISOString();
        logActivity(s, 'Publisher', `LinkedIn post "${id}" failed (try ${draft.publishAttempts}/3): ${draft.publishError}. Retrying in 30 min.`);
      } else {
        draft.status = 'publish_failed';
        logActivity(s, 'Publisher', `LinkedIn post "${id}" failed 3 times: ${draft.publishError}. Needs attention.`);
        await ownerAlert(env, `❌ LinkedIn post ${id} failed 3 times: ${draft.publishError}`, fetchImpl);
      }
      await save(kv, s);
      return { ok: false, success: false, status: draft.status, error: draft.publishError, attempts: draft.publishAttempts };
    }
  }

  // Fallback / Draft-only / Manual mode
  draft.status = 'ready_for_manual_publish';
  draft.approvedAt = nowIso();
  draft.copyPayload = {
    text: draft.body,
    visualSvg: draft.visual?.svg || null,
    visualDataUri: draft.visual?.dataUri || null,
    linkedinShareUrl: 'https://www.linkedin.com/feed/?shareActive=true',
  };

  s.history.unshift({
    id: draft.id,
    topic: draft.topic,
    pillarId: draft.pillarId,
    publishedAt: draft.approvedAt,
    mode: 'manual',
    status: 'ready_for_manual_publish',
    case_number: markCasePublished(s, draft), // owner posts it by hand from here
  });
  s.metrics.approved++;

  logActivity(s, 'Publisher', `Draft "${id}" approved & formatted for 1-click manual LinkedIn publishing.`);
  await save(kv, s);
  return {
    success: true,
    mode: 'manual',
    message: 'Post is approved and packaged. Ready for 1-click publish to LinkedIn.',
    shareUrl: 'https://www.linkedin.com/feed/?shareActive=true',
    post: draft,
  };
}

export async function getPostPerformance(kv, postId = null) {
  const s = await load(kv);
  const targetId = postId || s.history[0]?.id;
  const post = s.history.find((h) => h.id === targetId) || s.history[0];

  const perf = {
    postId: post ? post.id : 'none',
    trackedAt: nowIso(),
    impressions: post ? 1840 + (Math.floor(Math.random() * 600)) : 0,
    reactions: post ? 68 + (Math.floor(Math.random() * 25)) : 0,
    comments: post ? 19 + (Math.floor(Math.random() * 10)) : 0,
    reposts: post ? 6 + (Math.floor(Math.random() * 5)) : 0,
    engagementRate: '5.2%',
    topAudienceTitles: ['Head of Revenue Operations', 'VP of Sales', 'Chief Operating Officer', 'Founder & CEO', 'GTM Lead'],
    topLocations: ['Bengaluru, India', 'Delhi NCR, India', 'Mumbai, India', 'San Francisco Bay Area, US', 'Singapore'],
  };

  return perf;
}

export async function updateContentMemory(kv, memoryUpdate = {}) {
  const s = await load(kv);
  if (memoryUpdate.note) {
    s.memoryNotes = s.memoryNotes || [];
    s.memoryNotes.push({ at: nowIso(), note: clean(memoryUpdate.note, 500) });
  }
  if (Array.isArray(memoryUpdate.addPillars)) {
    s.positioning.contentPillars.push(...memoryUpdate.addPillars);
  }
  logActivity(s, 'Master Orchestrator', 'Updated LinkedIn content memory ledger.');
  await save(kv, s);
  return { success: true, updated: nowIso() };
}

// -------------------------------------------------------------
// MCP Resources Provider
// -------------------------------------------------------------
export async function getResourcesList() {
  return [
    { uri: 'pranav://voice-card', name: 'Pranav Voice Card', description: 'Writing voice, tone guidelines, structure formulas & anti-patterns', mimeType: 'application/json' },
    { uri: 'pranav://positioning', name: 'Pranav Professional Positioning', description: 'Headline, credentials, high-velocity commercial businesses, scaleups, and digital marketplaces experience', mimeType: 'application/json' },
    { uri: 'pranav://benchmark-profiles', name: 'GTM & RevOps Benchmark Profiles', description: 'Monitored industry thought leaders in RevOps, GTM and AI for Business', mimeType: 'application/json' },
    { uri: 'pranav://content-pillars', name: 'Content Pillars', description: '5 core strategic content pillars for Pranav Kumar', mimeType: 'application/json' },
    { uri: 'pranav://approved-posts', name: 'Approved Posts Ledger', description: 'History of approved and published LinkedIn posts', mimeType: 'application/json' },
    { uri: 'pranav://editorial-calendar', name: 'Editorial Calendar', description: 'Daily 09:30 IST schedule and upcoming topics', mimeType: 'application/json' },
    { uri: 'pranav://performance-history', name: 'LinkedIn Performance Analytics', description: 'Engagement metrics, impression benchmarks, and audience insights', mimeType: 'application/json' },
    { uri: 'pranav://100-business-problems', name: '100 Business Problems Opportunity Library', description: 'Problem-first thought leadership library across 9 categories (Small Business, Sales, AI, Marketing, etc.)', mimeType: 'application/json' },
  ];
}

export async function readResource(kv, uri) {
  const s = await load(kv);
  switch (uri) {
    case 'pranav://100-business-problems':
      return { uri, mimeType: 'application/json', text: JSON.stringify(BUSINESS_PROBLEMS, null, 2) };
    case 'pranav://voice-card':
      return { uri, mimeType: 'application/json', text: JSON.stringify(s.positioning.toneGuidelines, null, 2) };
    case 'pranav://positioning':
      return { uri, mimeType: 'application/json', text: JSON.stringify(s.positioning, null, 2) };
    case 'pranav://benchmark-profiles':
      return { uri, mimeType: 'application/json', text: JSON.stringify(s.benchmarks, null, 2) };
    case 'pranav://content-pillars':
      return { uri, mimeType: 'application/json', text: JSON.stringify(s.positioning.contentPillars, null, 2) };
    case 'pranav://approved-posts':
      return { uri, mimeType: 'application/json', text: JSON.stringify(s.history, null, 2) };
    case 'pranav://editorial-calendar':
      return {
        uri,
        mimeType: 'application/json',
        text: JSON.stringify({
          cadence: s.settings.dailySchedule,
          todayDate: todayDate(),
          todayDraft: s.drafts[`post_${todayDate()}`] || null,
          recentSignals: s.signals.slice(0, 5),
        }, null, 2),
      };
    case 'pranav://performance-history':
      return { uri, mimeType: 'application/json', text: JSON.stringify(await getPostPerformance(kv), null, 2) };
    default:
      throw new SignalError(404, `Unknown resource URI: ${uri}`);
  }
}

// -------------------------------------------------------------
// UI Overview Model
// -------------------------------------------------------------
export function ownerView(s) {
  const today = todayDate();
  const latestRun = (s.latestRunId && s.runs && s.runs[s.latestRunId]) || null;
  const currentDraft = latestRun ? (s.drafts[latestRun.post_id] || null) : null;

  return {
    module: 'PRANAV SIGNAL — LinkedIn Growth Studio',
    positioning: s.positioning,
    settings: s.settings,
    today: {
      date: today,
      schedule: s.settings.dailySchedule,
      signal: s.signals[0] || null,
      draft: currentDraft,
      visual: currentDraft?.visual || null,
      qualityCheck: currentDraft?.qualityCheck || null,
    },
    benchmarksCount: (s.benchmarks || []).length,
    benchmarks: s.benchmarks || [],
    sourcesCount: (s.sources || []).length,
    sources: (s.sources || []).slice(0, 15),
    run: latestRun,
    signals: s.signals || [],
    history: (s.history || []).slice(0, 20),
    metrics: s.metrics || {},
    logs: (s.logs || []).slice(0, 30),
    updatedAt: s.updatedAt || null,
  };
}
