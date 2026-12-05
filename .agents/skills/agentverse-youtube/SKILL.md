---
name: agentverse-youtube
description: Sunverse song → video → YouTube → Shorts → growth pipeline, its states and credentials. Use for any Song Studio / YouTube change or incident.
---

# Sunverse YouTube pipeline

## Flow
1. **Upload.** In Studio, upload an MP3 (plus optional lyrics and images) → `POST /api/songvideo` → job in KV.
2. **Render.** `songvideo.yml` runs every 15 min with `scripts/songvideo-runner.py`: analysis → scenes → images → video.
   - The video must open with the dramatic Sunverse logo intro and be YouTube-ready.
   - Without `GH_DISPATCH_TOKEN` the Worker can't start the runner at once, so it waits for the next 15-min tick.
3. **Publish.** The schedule (Sunday 10:00 AM IST weekly planner) or Post now → `publish.state` `requested` → the runner uploads.
   - `setSchedule` refuses a time more than 5 min in the past.
4. **Shorts.** Scheduled `private + publishAt` at the next Shorts slot (Thu 7 PM, Fri 6:30 PM, Sat 7:30 PM IST).
5. **Growth.** `growth.yml` runs hourly: stats, comment replies, new subscribers → `/api/growth`.

## Credentials (order the runner tries)
1. Keys → YouTube → Connect YouTube.
   - Web OAuth client; the refresh token is kept in KV `yt/oauth-token` and given to runners via `/api/youtube/runner/credentials`.
   - The Google app must be "In production", otherwise the token expires after 7 days.
2. Fallback: GitHub secrets `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`.
   - The same client id/secret also send Foliocraft Gmail, so don't change them.

## Failure states
- `invalid_grant` → KV `sv/youtube-auth-blocked` → the job is `blocked` with a clear message.
  - A successful growth run, or Connect YouTube, lifts the block and re-arms paused posts (`ytAuthRecovered`).
- Bounded retries in `autoPublishDue`. Never loop silently.
