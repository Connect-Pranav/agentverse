# LittleLoop weekly factory

LittleLoop (@little_loop09) is an all-age Indian 3D cartoon comedy page. One new 10-second reel a day. It is not a kids page.

## Who does what

| Role | Runs in | Output |
|---|---|---|
| Trend Scout | batch run in Claude | last 14 days of trends, 20+ creators, 15+ ranked concepts with links |
| Story and Creative Director | batch run in Claude, stories drafted in ChatGPT | 7 stories, scripts, full Flow prompts, captions |
| Video Producer | batch run in Claude, Google Flow in the owner's Chrome | 7 checked MP4s |
| Publishing Manager | this Worker (`mcp/src/littleloop.mjs`), every 10 min | Instagram post, live check, Vani report, screenshot |
| Performance Analyst | this Worker | numbers per reel, Sunday 9 pm report |

## Story rules

- Read every past title in `data/littleloop/queue.json` first. Never repeat a plot, punchline, character set, composition or format.
- Seven reels means seven casts, places, story formats and endings. Kismat appears at most once a week.
- Mix: relatable, office, family, friendship, relationship, fantasy or animal, one emotional.
- 0 to 1 s hook, 1 to 4 s situation, 4 to 7 s escalation, 7 to 9 s punchline, 9 to 10 s reaction that loops. At most four short Hindi lines.
- Characters are adults. Flow blocks scenes that put a child, or a small child-like mascot, together with an adult at night or undressing.
- No real people, copyrighted characters, brand names, politics or religion jokes.

## Making the videos

1. Google Flow, account that owns project "Dec 22 - 11:07", Omni 1.2 Flash, 9:16, 10 s, 1 output, 30 credits each. Never spend more than 300 credits in one run. If credits are short, make as many as fit and say so.
2. One full prompt per reel. No text in the video.
3. Check ten frames of every video: one consistent cast, no extra limbs, no stray text, right ending. Retry a failed one once with a corrected prompt. Record any story change and its reason in the research file.
4. Never overwrite a final video. A new version gets a new id.

## Adding a week

1. Add the reels to `data/littleloop/queue.json`: `id` (`LL_YYYYMMDD_StoryTitle`), `title`, `category`, `day`, `publish_at` with +05:30, `caption` (at most 5 hashtags), `cover_text`, `thumb_ms`, `trend_url`. One per day, starting the day after the last queued one. Keep the old entries.
2. `node --test mcp/test/*.mjs`, then push to `main`.
3. In the dashboard, LittleLoop page, press Check now. Each new reel gets a one-time upload address (`data-up` on its row). Send the MP4 there with PUT from the Flow tab. The Worker refuses anything that is not a 9:16, 10-second MP4.
4. The row must say Scheduled.
5. Drive: `IG_Reel_Little_Loop/LittleLoop/<year>/Week_<ISO week>/` with `01_Research`, `02_Stories`, `03_Flow_Prompts`, `04_Final_Reels`, `05_Captions`, `06_Published_Screenshots`, `07_Analytics`. Then put each video's Drive link in `drive_url` in the queue.

## Posting

The Worker prepares the post 40 minutes early, publishes at `publish_at`, confirms it is live on Instagram and only then tells Vani. It never posts twice, tries three times, and gives up on a slot that is 12 hours late. The Instagram login is pasted once by the owner on the LittleLoop page and renews itself.

## Schedule from Telegram (Vani)

No computer is needed for posting. The owner runs the schedule from the Vani bot: `/reels` shows it, `/time 2 20:30` moves a reel, `/skip 2` leaves one out, `/roko` pauses, `/chalu` resumes. A time set there wins over the queue file. Vani warns daily when fewer than four days of reels are left and sends the numbers and the plan every Sunday at 9 pm.

Only making new videos needs a browser, because Google Flow has no free API. That is done in batches when the owner has Chrome open, never on a timer.

## Browser notes that worked on 26 Dec 2026

- Flow tab: open a video's edit page, `fetch()` the `<video>` source into a Blob, draw ten seeks on a canvas for the check, then PUT the Blob to the upload address. No download needed.
- Drive tab: the media address of a queued reel can be fetched there too. Keep the hidden folder input that New, Folder upload creates (override `HTMLInputElement.prototype.click` first), give it a `files` list whose File objects carry `webkitRelativePath` such as `LittleLoop/2026/Week_53/04_Final_Reels/x.mp4`, and dispatch `change`. Drive builds the whole folder tree in one go.
- A page call times out after 45 seconds, so start long downloads without awaiting them and look at the result later.
