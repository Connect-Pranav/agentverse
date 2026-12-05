---
name: agentverse-verify
description: Full health check of AGENTVERSE (code, tests, every page, every automation, live state). Use before and after any change, and whenever the owner asks "is everything working".
---

# AGENTVERSE verify (no miss)

Run every step. Report each one as PASS / FAIL / UNVERIFIED with the evidence (command output, URL, record). Never mark PASS from reading code alone.

## 1. Code
- Run `node --test mcp/test/*.mjs` and expect 0 failures.
- Run `node --check` on every file in `mcp/src/*.mjs` and `scripts/*.mjs`.
- Run `python3 -m py_compile scripts/*.py`.
- Check that every inline `<script>` in `index.html` parses (`new Function(body)` per script).
- Secret scan: `git grep -nE "(AKIA|ghp_|gsk_|sk-|AIza|GOCSPX|xox[bp]-)[A-Za-z0-9_-]{10,}"` must return nothing.

## 2. Every page, in a real browser
1. Start `node scripts/dev-server.mjs` and set the dashboard token to `dev`.
2. Open each page: `overview, agents, work, leads, studio, signal, keys`.
3. Open each panel: Code Doctor (+) with its Health / Automations / History tabs, plus Settings, VANI and Memory.
4. Check each at 1920, 1440 and 390 px:
   - no console errors,
   - no failed requests except external ones the dev server refuses,
   - nothing under the fixed sidebar,
   - no horizontal scroll,
   - no large empty band.

## 3. Every automation, on the live system
For each row in Code Doctor → Automations (from `mcp/src/doctor.mjs` `automations()`):
- Confirm the last real run (GitHub run or KV record), its result, and when it runs next.
- Never accept "running" from a component merely existing.

Then check each pipeline end to end:
- **LinkedIn:** draft exists on Wed/Fri → approval from any channel schedules it → GIF exists (`/api/signal/visual.gif?post_id=…` returns 200) → it publishes at the slot (`draft_status: published`, `published_url` set) → Telegram alert sent.
  - Live state: `GET /api/signal/draft`, fields `draft_status`, `scheduled_for`, `published_url`, `publish_error`.
- **YouTube:** Keys → YouTube shows "Connected to SURVERSE" → due songs post → Shorts are scheduled.
  - `GET /api/songvideo` jobs: no `publish.state` stuck in `blocked` or `requested` for more than 1 hour.
- **Growth / leadgen / agents:** latest GitHub run succeeded, and the KV report is fresh.
- **Comments:** `GET /api/signal/engagement` must not be `READ_FAILED` repeatedly. `READ_NOT_ALLOWED` is a known LinkedIn limit; report it, don't hide it.

## 4. Credentials
On the Keys page every required Worker secret must say "set", plus:
- the LinkedIn member id is saved and the LinkedIn login expiry is more than 7 days away;
- YouTube is connected;
- GitHub secrets show presence from the last doctor scan.

## 5. Report
List FAIL items first, each with: root cause, fix applied (or why it is blocked), and how it was re-verified.
