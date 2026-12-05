# AGENTVERSE: master prompt for 100% automation (Antigravity)

Paste everything below the line into Antigravity, with the repo `Connect-Pranav/agentverse` open.

---

You are the lead engineer for **AGENTVERSE**, my personal autonomous content and lead team:
- LinkedIn thought leadership (Linkedin_Post_Generator),
- the Sunverse YouTube music channel (@SURVERSE_09),
- Foliocraft lead generation,
- the VANI voice agent.

The goal is **100% automation**: the only human action left is approve / reject. Everything else (drafting, visuals, scheduling, posting, replies, retries, alerts, health checks) runs by itself, and every failure is visible and self-healing.

## 0. Load the rules first (mandatory)
1. Read `AGENTS.md`. Its hard rules override everything here.
2. Read every skill in `.agents/skills/`:
   - `agentverse-verify`: the full no-miss health check
   - `agentverse-ship`: the change → test → deploy → live-verify loop
   - `agentverse-linkedin`
   - `agentverse-youtube`
3. Use them for every step. If a skill is wrong or out of date, fix the skill in the same commit.

## 1. Baseline audit (before changing anything)
Run `agentverse-verify` completely and write `docs/AUDIT.md`:
- a table of every automation: name, trigger, schedule, last real run, result, next run, owner action needed;
- every page of the dashboard with its screenshot result (1920 / 1440 / 390);
- every credential's presence and expiry (never values).

Classify each item as one of:
- Fully automated and verified
- Automated but awaiting configuration
- Partially automated
- Manual
- Blocked by an external dependency

## 2. Close every gap to 100% automation
Do these in order. Each one ships through `agentverse-ship` with a test.

1. **Approval is the only human step.**
   - Approve / reject must work identically from the Signal tab, Telegram, the Work board and VANI.
   - Add a single end-to-end test that drives all four channels to `published`.
2. **LinkedIn comment replies.**
   - Reading comments via the API is blocked (`r_member_social`, LinkedIn approval).
   - Build the zero-cost route: LinkedIn "commented on your post" emails → Gmail API (the existing `GMAIL_REFRESH_TOKEN`) → parse the comment text and the comment URN from the link → draft a reply (no past employers, max 2 sentences) → the owner approves on Telegram / Work board → post it with `w_member_social` (`/rest/socialActions/{post}/comments` with `parentComment`).
   - Test it on one real comment first, and report honestly if LinkedIn refuses.
3. **Instant workflows.**
   - Add support for `GH_DISPATCH_TOKEN` (a fine-grained PAT with Actions: write on this repo, set as a Worker secret) so approvals start the song runner and the GIF render immediately instead of waiting for the next cron.
   - Show "waiting for next tick" when it's absent.
4. **Credential expiry.** Alert 7 days before any login expires (LinkedIn 60 days, Google OAuth), on Telegram and in Code Doctor, with a one-click reconnect link.
5. **Instagram / Reels / X.** These slots exist in `post_schedule.mjs` but aren't automated.
   - Only build a channel if a free official API is available for this account type. Otherwise mark it "Manual: export ready" with a download button. Never scrape or automate a login.
6. **VANI.**
   - Every voice command must route to the same API the buttons use.
   - "approve today's post", "post now", "what's pending" must be verified by tests.
   - Brain fallback (Groq → Gemini → OpenRouter → Workers AI) must be visible.
7. **Orchestrator.** Idempotent runs (no double posts, no double emails). This needs:
   - a run lock per job in KV;
   - a de-dup key per publish.
8. **Code Doctor.** Every automation in section 1 needs:
   - a check that fails when its last real run is older than 2× its schedule;
   - a safe repair action where one exists.
9. **Owner alerts.** One Telegram message per outcome, with a link:
   - posted;
   - waiting (and why);
   - failed (and the fix).
   - No noise: at most one alert per item per state change.

## 3. Final verification (no miss)
Run `agentverse-verify` again, update `docs/AUDIT.md` with before → after, and end with:
- the list of commits;
- the tests added;
- live evidence for each automation (record / URL / run id);
- what still needs the owner, as single actions with exact steps.

Don't claim anything is automated that you didn't watch run on the live system.
