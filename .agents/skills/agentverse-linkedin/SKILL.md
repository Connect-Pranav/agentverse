---
name: agentverse-linkedin
description: How the LinkedIn pipeline works (Linkedin_Post_Generator, visuals, approval, publishing, comments) and the traps already fixed. Use for any LinkedIn change or incident.
---

# LinkedIn pipeline

## Flow
1. **Draft (Wed/Fri 09:30 IST).**
   - Worker cron, or `signal.yml`, runs `runLinkedinPostGenerator` in `mcp/src/signal.mjs`.
   - The case comes from `case_bank.mjs`. The next case = the first one not yet *published* (`publishedCaseNumbers`).
2. **Visual.**
   - The SVG editorial template rotates daily (`editorial_templates.mjs`, `PRINT_ROTATION`).
   - `signal-gif.yml` renders the GIF and MP4 → KV `signal/gif/<postId>`, `signal/mp4/<postId>`.
   - The AI hero comes from `ensureHeroImage`.
3. **Approval.** Any of these must end in `approveLinkedInPost`:
   - Signal tab, Telegram, Work board / VANI (`/api/work/decide` for `sig_<postId>`).
   - The cron also runs `syncWorkApprovals` to catch any approval that didn't reach the scheduler.
4. **Schedule.** `approvalTime()`:
   - Each draft targets its own day's slot (Wed 4:00 PM, Fri 3:30 PM IST).
   - Approved after that slot → posts now, or 9 AM IST if it's between 9 PM and 8 AM.
5. **Publish.** `publishDueLinkedIn` → `publishLinkedInPost` on the cron:
   - upload the GIF (Images API),
   - send commentary through `linkedInCommentary()` (little-text escaping, hook not repeated, hashtags as templates),
   - POST `/rest/posts`.
6. **Outcome:**
   - `published` + `publishedUrl` + Telegram alert;
   - or `scheduled` retry: no visual yet = up to 6 h; API error = 3 tries 30 min apart;
   - or `needs_reconnect` (no member id / 401 — resumes itself after LinkedIn Auth);
   - or `publish_failed`.
7. **Comments.** `engagement.mjs` runs every 3 h on posts from the last 7 days.
   - Reading needs `r_member_social`, which this app does not have. That is a LinkedIn approval (Community Management API), so the status is `READ_NOT_ALLOWED`.

## Credentials
- **OAuth.** Signal tab → LinkedIn Auth asks for `openid profile w_member_social`. The app needs the product "Sign In with LinkedIn using OpenID Connect".
- **KV keys:**
  - `signal/linkedin_token`
  - `signal/linkedin_person_urn`
  - `signal/linkedin_token_expires` (60 days; Code Doctor warns 7 days before it expires)

## Traps already fixed (don't reintroduce)
- Work board / VANI approvals were not scheduled.
- API errors silently became `ready_for_manual_publish`.
- Member URN never saved (the scope was missing openid).
- Posts went out text-only.
- The hook appeared twice.
- Parentheses made LinkedIn reject the post.
- A late approval waited 5 days.

## Tools
- `POST /api/signal/decide {decision:'approve', now:true, draft_id}` publishes now.
- `POST /api/signal/repost {post_id}` deletes the live post and publishes it again with its visual.
