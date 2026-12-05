---
name: agentverse-ship
description: Safe change → test → deploy → live-verify loop for AGENTVERSE. Use for every code change.
---

# Ship a change

1. **Read first.** Read `AGENTS.md` and the skill for the area (linkedin / youtube). Reproduce the problem with real data before changing code:
   - live API,
   - `node scripts/dev-server.mjs`,
   - or the latest GitHub run log: `gh api repos/Connect-Pranav/agentverse/actions/runs?per_page=10`.
2. **Write down the root cause in one sentence.** No symptom patches, no hiding errors.
3. **Change the code.** Add a test in `mcp/test/` that fails before the fix and passes after it.
4. **Run the checks.**
   - `node --test mcp/test/*.mjs` → 0 failures.
   - Inline scripts in `index.html` parse.
   - For UI changes: dev-server + browser at 1440 / 390.
5. **Commit and push to `main`.** The message says what broke, why, and what changed.
6. **Wait for the GitHub checks** on the commit: `deploy`, `build` and `scan` must all be `success`.
7. **Verify live.** Read the same live record that showed the bug (e.g. `/api/signal/draft`, `/api/songvideo`, Code Doctor) and confirm it is now correct.
   - If the fix needs the next cron tick, wait for it (cron runs every 10 min) and check again.
8. **If a step needs the owner** (a password, an OAuth consent, a paid action, a public post or delete they didn't ask for): stop there and ask once, in one sentence.
