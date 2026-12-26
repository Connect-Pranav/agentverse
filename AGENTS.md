# AGENTVERSE: rules for every coding agent (Antigravity, Claude, Codex)

Read this file and `.agents/skills/` before touching anything. These rules override defaults.

## What this is
One Cloudflare Worker serves everything:
- `index.html`: the dashboard (single file, ES5 vanilla JS, no build step).
- `mcp/src/index.mjs`: the API (`/api/*`), the MCP server (`/mcp`), and the cron `*/10 * * * *` (`heartbeat()`).

Storage is KV binding `MEDIA`, and AI is Workers AI binding `AI`. Live at https://agentverse.aistudio09.workers.dev. Every push to `main` deploys through Cloudflare Workers Builds.

GitHub Actions do the heavy work. Every workflow authenticates to the Worker with OIDC (audience `agentverse`):

| Workflow | When | Job |
|---|---|---|
| `songvideo.yml` | every 15 min | Sunverse song → video render, YouTube post and Shorts |
| `signal.yml` | Wed/Fri 04:00 UTC | LinkedIn draft (Linkedin_Post_Generator) |
| `signal-gif.yml` | hourly :25 | LinkedIn animated GIF/MP4 |
| `growth.yml` | hourly :27 | YouTube growth: stats, comment replies |
| `leadgen.yml` | hourly :07 | Foliocraft leads and approved emails |
| `agents.yml` | every 2 h :41 | agent team cycle |
| `littleloop-shot.yml` | every 30 min | screenshot of the live LittleLoop post, sent by Vani |
| `doctor.yml` | every push + daily | Code Doctor scan |
| `leads.yml` | manual only | Reddit leads, paused |

## Hard rules
1. Never put a secret in code, logs, screenshots or git.
   - Secrets live in Worker secrets, GitHub Actions secrets, or KV (OAuth tokens).
   - The dashboard shows presence only (Keys page).
2. Never fake a result. No hard-coded percentages, scores or "RUNNING" badges.
   - Every status must come from a real record (KV, GitHub run, API response).
   - If something can't be verified, say "unverified".
3. Never hide a failure.
   - No silent fallbacks: a failed publish must become a visible state (`publish_failed`, `needs_reconnect`, `blocked`) and send a Telegram alert.
4. Never publish without the owner's approval.
   - Approval can come from the Signal tab, Telegram, the Work board or VANI, and all four must reach the same scheduler.
   - Exception, given by the owner on 26 Dec 2026: LittleLoop reels in `data/littleloop/queue.json` post to @little_loop09 daily without a per-reel approval (`mcp/src/littleloop.mjs`). Every reel must be a new story with new characters.
5. Every LinkedIn post carries its visual (`signal/gif/<postId>`). Never post text-only.
6. Posting slots (IST) are in `mcp/src/post_schedule.mjs`. Change them only there.
   - A draft approved after its own slot goes out at once (or 9 AM IST at night). It never waits days for the next slot.
7. Never write past employers in public posts: IndiaMART, Justdial, Magicbricks, magicpin.
8. Keep `Linkedin_Post_Generator` spelled exactly like that.
9. Don't clear LocalStorage or IndexedDB, and don't silently change their formats.
10. Zero cost. No paid APIs or services unless the owner asks.
11. Keep the dashboard ES5: no arrow functions, no `let`/`const` in loops, single `index.html`.
12. Make small, reversible changes. Commit with a message that states the root cause.

## Definition of done (every change)
- `node --test mcp/test/*.mjs` → 0 failures.
- Every inline `<script>` in `index.html` still parses.
- `node scripts/dev-server.mjs`, then open http://localhost:8787 (token `dev`) and check the changed page in a browser at 1440 and 390 px: no console errors, nothing under the sidebar, no sideways scroll.
- Push to `main`, then confirm the commit's GitHub checks (`deploy`, `build`, `scan`) passed.
- Confirm on the live site: either the Code Doctor run log (`doctor.yml`) or the dashboard (Code Doctor (+) → Health / Automations).
- Report what was verified and what was not.
