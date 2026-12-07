// AGENT MANAGER — registry of the 31 specialist agents. Honest by construction:
//   mode "native"   = runs real Worker code (handler key)
//   mode "workflow" = runs a real GitHub Actions workflow (needs GH_DISPATCH_TOKEN)
//   mode "llm"      = a prompt-driven specialist that works through the Model Gateway (drafts only, never publishes)
// Nothing is listed as live unless one of these three execution paths exists.

const R = 'read', D = 'draft', P = 'publish';
const a = (id, name, dept, role, mode, extra = {}) => ({ id, name, dept, role, mode, permissions: extra.permissions ?? [R, D], ...extra });

export const AGENTS = [
  // Market Radar
  a('trend_scout', 'Trend Scout', 'Market Radar', 'Finds trending topics in the owner\'s niches and ranks them for relevance.', 'llm', { system: 'You are a market trend analyst for an Indian B2B sales-leadership and creator brand. Return concise, sourced-or-flagged-unverified observations. Never invent statistics.' }),
  a('competitor_watcher', 'Competitor Watcher', 'Market Radar', 'Summarises what competing creators/brands are doing, from material the owner supplies.', 'llm', { system: 'You analyse competitor content supplied in the prompt. Do not claim facts that are not in the supplied text.' }),
  a('lead_signal_scanner', 'Lead Signal Scanner', 'Market Radar', 'Scans public posts for buying signals (Foliocraft leads).', 'workflow', { workflow: 'leadgen.yml' }),
  a('industry_news_analyst', 'Industry News Analyst', 'Market Radar', 'Turns supplied news/article text into a short, factual brief with the angle for the owner.', 'llm', { system: 'You write short factual briefs from supplied text only. Mark anything not in the text as unverified.' }),
  // Search Visibility
  a('seo_keyword_researcher', 'SEO Keyword Researcher', 'Search Visibility', 'Proposes keyword and hashtag sets for a topic.', 'llm', { system: 'You propose search keywords and hashtags for a topic. No volume numbers unless supplied.' }),
  a('meta_optimizer', 'Meta Optimizer', 'Search Visibility', 'Rewrites titles/descriptions for click-through without clickbait.', 'llm', { system: 'You rewrite titles and descriptions. Keep claims accurate to the source text.' }),
  a('youtube_seo_agent', 'YouTube SEO Agent', 'Search Visibility', 'YouTube growth loop: stats, titles, tags, comment replies.', 'workflow', { workflow: 'growth.yml' }),
  // Content Engine
  a('linkedin_case_writer', 'LinkedIn Case Writer', 'Content Engine', 'Runs Linkedin_Post_Generator: one case-bank post per run, with visual, saved for approval.', 'native', { handler: 'linkedin_post_generator', permissions: [R, D] }),
  a('hook_writer', 'Hook Writer', 'Content Engine', 'Writes 5 distinct opening hooks for a post idea.', 'llm', { system: 'You write LinkedIn hooks for an experienced sales leader. Specific, no clichés, no fake personal stories, no past-employer names.' }),
  a('reel_script_writer', 'Reel Script Writer', 'Content Engine', 'Writes a 30-second 3-scene reel script from an idea.', 'llm', { system: 'You write 30-second vertical reel scripts in 3 scenes with exact narration. No invented facts.' }),
  a('caption_agent', 'Caption & Hashtag Agent', 'Content Engine', 'Writes captions and hashtags per platform.', 'llm', { system: 'You write platform-appropriate captions and a few relevant hashtags. No spam tactics.' }),
  a('repurposing_agent', 'Repurposing Agent', 'Content Engine', 'Turns one approved post into LinkedIn / Reel / YouTube Short variants.', 'llm', { system: 'You repurpose supplied approved content into other formats without adding new claims.' }),
  // Creative Studio
  a('visual_designer', 'Visual Designer', 'Creative Studio', 'Renders the case visual (editorial templates, SVG/JPG) for a post.', 'native', { handler: 'linkedin_post_generator', permissions: [R, D] }),
  a('signal_gif_agent', 'Signal GIF Agent', 'Creative Studio', 'Builds the animated GIF/MP4 each LinkedIn post carries.', 'workflow', { workflow: 'signal-gif.yml' }),
  a('song_video_producer', 'Song Video Producer', 'Creative Studio', 'Sunverse song → video render pipeline.', 'workflow', { workflow: 'songvideo.yml' }),
  a('brand_consistency_checker', 'Brand Consistency Checker', 'Creative Studio', 'Checks copy against owner rules (banned employer names, tone).', 'native', { handler: 'brand_check' }),
  // Reviews & Reputation
  a('review_responder', 'Review Responder', 'Reviews & Reputation', 'Drafts replies to supplied reviews.', 'llm', { system: 'You draft polite, specific replies to reviews. Never promise refunds or outcomes.' }),
  a('comment_replier', 'Comment Replier', 'Reviews & Reputation', 'Drafts replies to audience comments; the owner approves each one.', 'workflow', { workflow: 'growth.yml' }),
  a('sentiment_analyst', 'Sentiment Analyst', 'Reviews & Reputation', 'Classifies supplied comments/reviews by sentiment and theme.', 'llm', { system: 'You classify supplied text by sentiment and theme and return JSON only.' }),
  // Publishing & Social
  a('publishing_scheduler', 'Publishing Scheduler', 'Publishing & Social', 'Posting slots (IST) and the next free slot per platform.', 'native', { handler: 'schedule' }),
  a('linkedin_publisher', 'LinkedIn Publisher', 'Publishing & Social', 'Publishes an APPROVED post to LinkedIn. Never without approval.', 'native', { handler: 'publish_gate', permissions: [R, P] }),
  a('youtube_publisher', 'YouTube Publisher', 'Publishing & Social', 'Uploads approved videos and Shorts.', 'workflow', { workflow: 'songvideo.yml', permissions: [R, P] }),
  a('approval_agent', 'Approval Agent', 'Publishing & Social', 'Telegram / dashboard approve-reject loop.', 'native', { handler: 'approvals' }),
  // Leads & Conversations
  a('lead_qualifier', 'Lead Qualifier', 'Leads & Conversations', 'Scores supplied leads against the ideal customer profile.', 'llm', { system: 'You score leads from supplied text against stated criteria and explain briefly. No invented company facts.' }),
  a('outreach_drafter', 'Outreach Drafter', 'Leads & Conversations', 'Drafts one-to-one outreach (never bulk) for owner approval.', 'llm', { system: 'You draft short, human, one-to-one messages that answer the person\'s need first. No placeholders left in, no bulk templates.' }),
  a('reply_assistant', 'Reply Assistant', 'Leads & Conversations', 'Drafts replies in existing conversations.', 'llm', { system: 'You draft short replies that answer the question first.' }),
  a('vani_voice_agent', 'VANI Voice Agent', 'Leads & Conversations', 'Hindi/English voice assistant (Sarvam TTS).', 'native', { handler: 'vani_status' }),
  // Results & Reporting
  a('analytics_reporter', 'Analytics Reporter', 'Results & Reporting', 'Summarises traces, costs and run outcomes from the platform records.', 'native', { handler: 'platform_report' }),
  a('weekly_digest_agent', 'Weekly Digest Agent', 'Results & Reporting', 'Drafts the owner\'s weekly digest from supplied facts.', 'llm', { system: 'You write a short weekly digest from supplied facts only; flag gaps.' }),
  a('cost_monitor', 'Cost Monitor', 'Results & Reporting', 'Reports model calls, tokens and (when priced) cost per provider.', 'native', { handler: 'cost_report' }),
  // Platform
  a('code_doctor', 'Code Doctor', 'Platform', 'Scans runs, secrets and automations; proposes safe repairs.', 'native', { handler: 'doctor_summary' }),
];

export const DEPARTMENTS = [...new Set(AGENTS.map((x) => x.dept))];
export const byId = (id) => AGENTS.find((x) => x.id === id) ?? null;
