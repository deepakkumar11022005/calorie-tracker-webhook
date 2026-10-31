# Telegram Calorie & Weight Tracker

A personal Telegram bot that logs meals from a **photo or a text message**, tracks **weight** (typed, or read from an **InBody / body-scale photo**), and shows **daily summaries** and **week / month / 3-month trends**.

Nutrition is estimated by **Google Gemini**, data is stored in **Supabase (Postgres)**, and the bot is built with **TypeScript, Express 5 and grammY**.

## Contents

1. [Features](#1-features)
2. [Quick start](#2-quick-start)
3. [Using the bot](#3-using-the-bot)
4. [Architecture](#4-architecture)
5. [Data model](#5-data-model)
6. [AI usage](#6-ai-usage)
7. [Time zones](#7-time-zones)
8. [Reliability](#8-reliability)
9. [Security](#9-security)
10. [Deployment](#10-deployment)
11. [Configuration](#11-configuration)
12. [Development](#12-development)
13. [Limitations](#13-limitations)
14. [Troubleshooting](#14-troubleshooting)

---

## 1. Features

| Area | What you get |
|---|---|
| **Meal logging** | Send a food photo or type what you ate. Gemini estimates items, quantity, calories and macros. You review them on an interactive card before anything is saved. |
| **Card editing** | Select or deselect items, change portions, remove or restore items, add missed food, and choose the meal type (breakfast, lunch, snack, dinner, midnight snack). |
| **Undo** | Every logged item can be undone, as can a whole meal. |
| **Weight log** | `/weight 98.4` on any day, or an InBody photo that is read for weight, skeletal muscle and body-fat %. Photo readings go through a confirm card. |
| **Daily summary** | `/today`: calories against your goal, macros, meals by type, latest weight, body composition and target progress. |
| **Trends** | `/trend`: week, month and 3-month views with averages, days logged, weight changes and paging to earlier periods. |
| **Coach** | Free-text questions are answered by Gemini using only numbers read from your own data. |
| **Settings** | Daily calorie goal, start and target weight, height and timezone. |

**No forecasting.** The bot records and compares data. It does not predict a goal date, estimate maintenance calories or judge your pace. Weight and trend figures are stored values, simple arithmetic on them, or actual-versus-actual comparisons. Meal calories and macros are estimates, which is inherent to photo-based logging.

---

## 2. Quick start

**Prerequisites:** Node.js 22+, a Telegram account, a [Supabase](https://supabase.com) project, and a [Google AI Studio](https://aistudio.google.com) API key.

1. **Create the bot.** Talk to [@BotFather](https://t.me/BotFather), send `/newbot` and copy the bot token. Get your numeric chat ID (for example from @userinfobot). Only that chat will be answered.
2. **Create the tables.** In the Supabase SQL editor, run the `tg_*` tables section of [`schema.sql`](schema.sql). It creates the tables, indexes and Row Level Security settings.
3. **Configure.**
   ```bash
   cp .env.example .env
   ```
   Fill in the values (see [Configuration](#11-configuration)). `SUPABASE_KEY` must be the **service-role** key.
4. **Run locally.** Set `USE_POLLING=true` in `.env` (no public URL needed), then:
   ```bash
   npm install
   npm run dev
   ```
5. **Try it.** Message the bot `/start`, send a meal photo, type `ate 2 idli`, run `/weight 98.4`, then open `/today` and `/trend`.

To run in production, see [Deployment](#10-deployment).

---

## 3. Using the bot

### 3.1 Commands

Only four slash commands exist. Everything else is an inline button. The bot registers the command menu itself at startup.

| Command | Purpose |
|---|---|
| `/start` | Welcome message and the settings hub. |
| `/today` | Detailed summary of today. |
| `/weight` | `/weight 98.4` logs a weight. With no number it asks for one. You can send an InBody photo instead. |
| `/trend` | Week / Month / 3 Months analysis, switched with buttons. |

Sending any slash command cancels a pending prompt. Free text is treated as a meal ("ate…") or a question. A bare number counts as a weight only when the bot has just asked for one.

### 3.2 Logging a meal

Send a food photo, or type something like `ate 2 dosa and chutney`. The bot replies with a card:

```
📸 3 items · 🍛 Lunch

☑ 1. Dosa (2 piece) — 240 kcal
☑ 2. Coconut chutney (3 tbsp) — 90 kcal
☐ 3. Sambar (1 bowl) — 120 kcal

Selected: 330 kcal · P 7g · C 38g · F 16g
```

**Per item**

| Button | Action |
|---|---|
| `☑ / ☐ item` | Select or deselect the item. |
| `✏️` | Edit the portion: `½×`, `−`, `+`, `2×`, or **Type amount** (`3`, `150 g`, `1/2 bowl`). |
| `❌` | Remove the item. **↩ Restore removed** brings removed items back. |

**Whole card**

| Button | Action |
|---|---|
| Select all / Clear | Tick or untick every item not yet logged. |
| 🍽 Meal ▾ | Open the meal-type picker (breakfast, lunch, snack, dinner, midnight snack). |
| ➕ Add food | Add a missed item by text (`rasam 1 cup`) or photo. |
| ✅ Log selected | Save the ticked items. |
| Log all | Save every item not yet logged. |
| 🏁 Done | Close the card and show the meal summary and your day total. |
| ✖ Cancel | Close the card. Anything already logged stays saved. |

Notes:
- Logging does not close the card, so you can log a meal in rounds. **Done** does not log anything itself.
- Logged items show **↩ Undo**. The final summary has **↩ Undo meal**.
- The meal type is guessed from local time: 23:00–03:59 midnight snack, before 11:00 breakfast, before 16:00 lunch, before 19:00 snack, otherwise dinner. Change it any time with the picker.
- A caption on the photo can force the type: words like *meal, food, lunch* mean food; *weight, inbody, scale* mean body scan.
- "How many calories in a banana?" is treated as a question and is not logged.

### 3.3 Logging weight

- **Typed:** `/weight 98.4`. Valid range is 30–300 kg. If the value differs from your last entry by more than 5 kg, the bot asks "Did you mean…?" first.
- **Photo:** send an InBody (or similar) photo. A confirm card shows weight, skeletal muscle and body fat %. You can correct any field with the ✏️ buttons, switch the date between today and yesterday, then **Save**. Unreadable values show as `—`.
- Weigh in on **any day**. There is no schedule.
- **One active entry per local day.** A photo entry replaces the whole day's entry. A typed weight updates the weight only and keeps that day's muscle and fat % from an earlier photo. The replaced row is kept (soft-deleted), so **Undo** can restore it.
- The saved message shows the change against the previous entry, muscle, fat % and fat mass, BMI (if height is set) and progress to your target.
- The photo itself is not stored. Only the extracted numbers are saved.

### 3.4 `/today`

Calories against your goal with a progress bar, macro totals, meals grouped by type with subtotals, your latest weight (with "last weighed N days ago" after 7 days or more), body composition and target progress.

Buttons: **Manage meals** (delete a meal), **Trend**, **Log weight**, **Suggest** (a meal idea that fits your remaining calories), **Settings**.

### 3.5 `/trend`

One command, three views switched with buttons. Windows are rolling and end on the chosen date.

| View | Window | Row granularity |
|---|---|---|
| Week | last 7 days | one row per day |
| Month | last 28 days | one row per 7-day block |
| 3 Months | last 90 days | one row per 30-day block |

Each row shows average kcal, days logged and the average weight of entries in that row (`—` if none). Below the table:

- **Intake:** average kcal and macros per logged day, days logged, days over goal, and the previous period's average.
- **Weight:** entries in the period (with muscle and fat %), the change from first to last and the days between, the change since the last entry before the period, and first → last muscle and body-fat %.

`⬅ Earlier` and `Later ➡` page through periods. **Manage weights** deletes an entry.

A day with no meals is excluded from averages. It is not counted as 0 kcal. The "days logged" count shows how complete the data is.

### 3.6 Settings

`/start` shows your current values and buttons for **daily calorie goal, target weight, start weight, height and timezone**. Each button asks for a value as a normal message, validates it, saves it and confirms.

| Setting | Valid range |
|---|---|
| Daily calories | whole number, 800–10000 |
| Target / start weight | 30–300 kg |
| Height | 100–250 cm |
| Timezone | IANA name, for example `Asia/Kolkata` |

Defaults for a new user (`DEFAULTS` in `src/services/users.ts`): timezone `Asia/Kolkata`, goal 2000 kcal, height 173 cm, start weight 100 kg, target weight 80 kg.

### 3.7 Questions

Text that is a question ("how am I doing?", "what should I eat tonight?") is answered by Gemini using facts from your database only. It never invents totals.

---

## 4. Architecture

### 4.1 Stack

| Area | Technology |
|---|---|
| Runtime | Node.js 22 |
| Language | TypeScript 6 (strict) |
| Bot framework | [grammY](https://grammy.dev) |
| HTTP server | Express 5 (webhook and `/health`) |
| AI | [`@google/genai`](https://www.npmjs.com/package/@google/genai), default model `gemini-2.5-flash` |
| Database | Supabase (Postgres) via `@supabase/supabase-js` |
| Config | dotenv |
| Dev and test | `ts-node`, `nodemon`, Node's built-in `node:test` |

### 4.2 Layers

Lower layers never import from higher ones. The pure logic has no I/O, which is what makes it unit-testable.

```
┌──────────────────────────────────────────────────────────────┐
│ Transport        src/index.ts, src/app.ts                    │
│   webhook (Express) or long polling (grammY)                 │
├──────────────────────────────────────────────────────────────┤
│ Bot layer        src/bot/*                                   │
│   middleware, commands, photo/text/callback handlers,        │
│   rendering of messages and inline keyboards                 │
├──────────────────────────────────────────────────────────────┤
│ Services         src/services/*                              │
│   Supabase data access, Gemini client, Telegram file         │
│   download, per-chat AI rate limit                           │
├──────────────────────────────────────────────────────────────┤
│ Pure logic       src/lib/*                                   │
│   time and timezone maths, nutrition scaling and validation, │
│   weight rules, trend aggregation (fully unit tested)        │
└──────────────────────────────────────────────────────────────┘
```

### 4.3 Design decisions

- **State lives in the database, not in memory.** Cards, pending weight confirmations and "waiting for input" prompts are stored in Supabase, so a restart never breaks a button. Every card is re-rendered from database state on each tap.
- **Acknowledge first, work after.** The webhook returns `200` immediately and processes in the background, because Gemini calls can outlast Telegram's wait and trigger retries.
- **Short button payloads.** Telegram limits `callback_data` to 64 bytes, so buttons carry short IDs (for example `t:42:318`) and the data is looked up server-side.
- **Deterministic numbers.** Totals, averages and changes are computed in code from stored rows. Gemini parses food, reads screens and phrases short replies. It never calculates your totals.

### 4.4 How an update is processed

```
Telegram update
      │
      ▼
[Webhook] secret-token header valid?  ── no ──▶ 403
      │ yes
      ▼
Reply 200 immediately, continue in the background
      │
      ▼
Wait for `ready`  (bot finished starting; matters on a cold start)
      │
      ▼
1. Dedupe       seen this update_id recently?              ── yes ──▶ drop
2. Allow-list   private chat AND id in the allow-list?     ── no  ──▶ ignore
3. Chat queue   wait for this chat's previous update (one at a time per chat)
4. Load user    get or create the user row; a slash command clears any pending prompt
      │
      ▼
Router
  /start /today /weight /trend   → command handlers
  photo or image document        → photo handler
  text                           → text handler (pending prompt first, else AI intent)
  callback_query (button tap)    → callback router
```

Unhandled errors are caught by `bot.catch`, logged, and the user sees a short "something went wrong" message. Button taps are always answered, so a button never keeps spinning.

### 4.5 Startup sequence

```
HTTP server      listens first, so the host sees the port open (GET /health, POST /telegram)
checkDatabase()  all tg_* tables reachable? exits with a clear message if not
bot.init()       validates the bot token
setMyCommands()  registers the 4-command menu
ready            updates that arrived during startup are now processed
setWebhook()     registers <public URL>/telegram with your secret token
```

On redeploy the host sends `SIGTERM`. The app stops accepting requests and exits cleanly. In polling mode the webhook is deleted and the bot fetches updates itself.

### 4.6 Flows

**Photo.** The bot posts a "🔍 Analyzing…" placeholder, downloads the largest photo size (max 10 MB) and makes one Gemini vision call that classifies the image and extracts data:

```
image_type = food       → items (dish, qty, unit, kcal, protein, carbs, fat) → meal card
image_type = body_scan  → weight, skeletal muscle kg, body-fat %, height     → confirm card
image_type = unclear    → "Send it again with the caption 'meal' or 'weight'"
```

**Text.** If a prompt is pending (add food, type amount, weight, setting, correction), the text answers it. Otherwise one Gemini call classifies it:

```
log_food → estimate items → same meal card
question → facts-only context from the database → short Gemini reply
other    → short help message
```

**Portion editing.** `+` and `−` step by unit (1 for pieces, 25 for g/ml, 0.5 for bowls and cups) and rescale calories and macros linearly. `½×` and `2×` halve and double. A typed `3` or `150 g` is scaled locally with no AI. Free phrasing such as `1/2 bowl` is re-estimated by Gemini.

**Saving is all-or-nothing.** Selected items go in one batch insert, so every row is saved or none is. A unique index on the source item stops a double tap from logging the same item twice.

### 4.7 State and button handling

When the bot asks for something typed, it stores the expectation in `tg_users.awaiting`:

| `awaiting.type` | Meaning of your next message |
|---|---|
| `weight` | A weight in kg |
| `weight_fix` | A corrected weight, muscle or fat % for a pending photo reading |
| `setting` | A value for the chosen setting |
| `add_item` | Food to add to a specific card |
| `edit_item` | A new amount for a specific item |

A slash command or **Cancel** clears it.

**Callback payloads** (`sid` = session id, `iid` = item id):

| Payload | Action |
|---|---|
| `t:sid:iid` | Toggle item selection |
| `e:sid:iid` / `b:sid` | Open edit view / back to card |
| `s:sid:iid:h\|m\|p\|d` | Half / minus / plus / double the portion |
| `ty:sid:iid` | Ask for a typed amount |
| `x:sid:iid` / `r:sid` | Remove item / restore removed items |
| `a:sid` / `c:sid` | Select all / clear selection |
| `m:sid` / `mt:sid:type` | Open meal-type picker / choose a type |
| `n:sid` | Add food |
| `l:sid` / `L:sid` | Log selected / log all |
| `u:sid:iid` | Undo a logged item |
| `d:sid` / `k:sid` | Done / cancel |
| `um:sid` | Undo the whole logged meal |
| `wp:s\|w\|m\|f\|y\|x\|r:id` | Pending weight: save / edit weight / edit muscle / edit fat / switch date / cancel / re-enter |
| `wu:id` | Undo a saved weight |
| `tr:period:offset` | Trend view (`w`, `m`, `q`) and page |
| `mw:period:offset` / `wd:id:period:offset` | Manage weights / delete one |
| `td` / `tb` | Today as a new message / back to today in place |
| `mm` / `md:id` | Manage meals / delete a meal |
| `sg` | Suggest a meal |
| `st` / `set:key` | Settings menu / edit one setting |
| `cx` | Cancel a pending prompt |
| `z` | No-op (label-only button) |

Cards expire after 24 hours; tapping an expired card shows a notice. A callback is accepted only if the session belongs to the tapping chat. Redraws that change nothing are skipped, so Telegram's "message is not modified" error is ignored safely.

---

## 5. Data model

Defined in [`schema.sql`](schema.sql). Tables are prefixed `tg_`. Row Level Security is on for every table. The backend uses the Supabase **service-role** key, which bypasses RLS.

| Table | Purpose | Key columns |
|---|---|---|
| `tg_users` | One row per chat | `chat_id` (PK), `tz`, `daily_goal_kcal`, `height_cm`, `start_weight_kg`, `target_weight_kg`, `awaiting` (JSON) |
| `tg_log_sessions` | One interactive meal card | `id`, `chat_id`, `message_id`, `meal_type`, `source` (photo/text), `status` (open/closed), `expires_at` (24 h) |
| `tg_session_items` | Items on a card | `session_id`, `dish`, `qty`, `unit`, `kcal`, macros, `selected`, `status` (pending/logged/removed), `meal_id` |
| `tg_meals` | Logged meals | `dish`, `qty_label`, `kcal`, macros, `meal_type`, `local_date`, `session_item_id`, `deleted_at` |
| `tg_weight_logs` | Weight history | `weight_kg`, `skeletal_muscle_kg`, `body_fat_pct`, `source`, `local_date`, `raw`, `replaces_id`, `deleted_at` |
| `tg_pending_weights` | Unconfirmed photo readings | `weight_kg`, muscle, fat %, `local_date`, `message_id` |

- **Soft deletes** (`deleted_at`) make Undo possible and keep history.
- `tg_meals(session_item_id)` is unique among non-deleted rows, so logging is idempotent.
- `local_date` is stored on meals and weights, computed in the user's timezone at write time.
- Indexes on `(chat_id, local_date)` keep daily and range queries fast.
- `meal_type` is plain text (`breakfast`, `lunch`, `snack`, `dinner`, `midnight_snack`).

---

## 6. AI usage

All Gemini calls live in `src/services/gemini.ts`.

| Purpose | Input | Output |
|---|---|---|
| Classify and analyse a photo | image (+ caption hint) | structured JSON: food items or body-scan values |
| Classify a text message | text | structured JSON: intent and food items |
| Re-estimate one item | item and amount text | structured JSON for that item |
| Answer a question | question and database facts | short text reply |
| Suggest a meal | remaining kcal and today's meals | short text reply |

**Controls**

- **Structured output** (`responseMimeType: application/json` with a `responseSchema`) replaces fragile text parsing.
- **Validation after the model** (`src/lib/nutrition.ts`, `src/lib/weight.ts`): names trimmed, calories a number from 0 to 5000 rounded to an integer, macros clamped to 0–1000, at most 20 items per response, unusable items dropped. Body-scan values are range-checked (weight 30–300 kg, muscle from 5 kg up to below body weight, fat 2–70 %).
- **Reading, not guessing.** The body-scan prompt asks for values exactly as displayed and `null` when not legible.
- **Facts only.** The coach prompt contains database facts and is told never to invent totals.
- **Timeout and retry.** 45-second timeout per call, one retry on transient errors (503, 429, overloaded).
- **Cost control.** 40 AI calls per hour per chat (in-memory sliding window).

---

## 7. Time zones

- Each user has an IANA timezone (default `Asia/Kolkata`).
- "Today", daily totals, meal-type guessing and trend windows use the **user's local date**, computed with `Intl.DateTimeFormat` rather than the server clock.
- `local_date` is saved with each meal and weight, so past days do not shift if the timezone changes later.
- Date arithmetic is plain UTC calendar maths on `YYYY-MM-DD` strings, so daylight saving never interferes.

---

## 8. Reliability

| Situation | Behaviour |
|---|---|
| Telegram retries a webhook | `update_id` dedupe drops repeats, and the webhook answers `200` quickly. |
| Rapid taps or messages | A per-chat queue processes one update at a time. |
| Double tap on **Log** | Items already logged are skipped, and the unique index blocks duplicate rows. |
| Database error while logging | Nothing is saved (single batch insert). The card stays as it was and a notice is shown. |
| Gemini returns bad or empty data | Output is validated, unusable items are dropped, and the user gets a retry message. |
| Gemini overloaded or slow | One retry after a short wait, then a clear error message. |
| Photo cannot be classified or read | The bot says what to do (resend with a caption, or type `/weight`). |
| Button on an expired or missing card | The card is replaced with an "expired" notice. |
| Update arrives during startup | It is acknowledged and held until the bot is ready. Nothing is dropped. |
| Startup failure (bad token, missing tables) | `Failed to start: …` is logged and the process exits, so the host marks the deploy failed. |
| Any unexpected exception | Logged on the server. The user sees a short generic message and the button spinner is cleared. |
| Same-day weight entry | The old row is soft-deleted and linked (`replaces_id`), so Undo restores it. |
| Restart | No in-flight state is lost, because cards and prompts are in the database. |

---

## 9. Security

**In place**

- **Webhook authentication.** Telegram sends a secret in `X-Telegram-Bot-Api-Secret-Token`. A wrong value gets `403`. The comparison is constant-time (`crypto.timingSafeEqual` with a length check).
- **Single-user access.** Only private chats whose ID is in `TELEGRAM_ALLOWED_CHAT_ID` get any response. Everything else is ignored silently and logged.
- **Authorization on every action.** Sessions, pending weights, weight entries and meals are always looked up with the caller's `chat_id`, and card items are reached only through a session that passed that check. Crafted button payloads cannot touch another chat's data.
- **Secrets in the environment.** Keys live in `.env` (git-ignored; `.env.example` is allowed). The app refuses to start if a required variable is missing.
- **Database.** Row Level Security is on, so the public anon key cannot read the tables. The service-role key stays server-side.
- **Input validation.** Weights, calories, macros, goal, height, timezone and button payloads are validated and clamped. Unknown callback actions are ignored.
- **Output escaping.** Model- and user-provided text is HTML-escaped before it is sent.
- **Prompt-injection resistance.** Model output never executes anything. Meal logging goes through validated, bounded JSON, and you still have to tap **Log**. Coach replies are plain text and cannot change stored numbers.
- **Abuse limits.** AI calls are rate-limited per chat, JSON bodies are capped at 1 MB, downloaded images at 10 MB, and items per response at 20.
- **Data minimisation.** Photos are processed in memory and not stored.

**Limits to be aware of**

- **Health data goes to Gemini.** Food photos, body-scan photos and coach facts are sent to Google's API. Review Google's data-use terms for your plan.
- **Data at rest** relies on Supabase's own controls. The app adds no application-level encryption.
- **The service-role key is powerful.** Keep it out of the repo, logs and client code, and rotate it if it leaks.
- **Single-instance assumption.** The dedupe set, per-chat queue and AI rate limiter are in memory. Several instances would need shared storage (for example Redis) for those three. The database-backed parts are already safe across instances.
- **If a secret leaks:** revoke the bot token with `/revoke` in BotFather, or change `TELEGRAM_WEBHOOK_SECRET` and redeploy.
- **No audit trail** beyond soft deletes and server logs.

---

## 10. Deployment

The repo ships a multi-stage `Dockerfile` (compiles TypeScript, then runs a slim image as a non-root user) and a `render.yaml` blueprint. Render and Railway both provide the HTTPS that Telegram webhooks require.

**Run exactly one instance**, because dedupe, the chat queue and the AI rate limit are in memory.

### 10.1 Before you deploy

1. Run the `tg_*` tables section of [`schema.sql`](schema.sql) in the Supabase SQL editor. The app checks all six tables at startup.
2. Have ready: bot token, your chat ID, Gemini key, Supabase URL and service-role key.
3. Generate a webhook secret using only `A-Z a-z 0-9 _ -`:
   ```bash
   openssl rand -hex 32
   ```
4. Push the code to the GitHub repository you will connect. `.env` is git-ignored and never built into the image.

### 10.2 Render (free plan)

1. **New → Blueprint**, select this repo (it reads `render.yaml`, which uses the free plan). Or create a **Web Service** with runtime **Docker** and the Free instance type.
2. Enter the secrets: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`, `GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_KEY`.
3. `PUBLIC_URL` is not needed, because `RENDER_EXTERNAL_URL` is picked up automatically. Health check path: `/health`.
4. Do not set `USE_POLLING` on Render. Polling is outbound traffic only, so the service would still sleep and never wake for new messages.

Free instance limits (from [Render's docs](https://render.com/docs/free); re-check before relying on them):

| Limit | Free instance | Effect on this bot |
|---|---|---|
| Instance hours | 750 per month; sleeping time does not count | Plenty for one small service |
| Sleep | After 15 minutes without inbound traffic | The first message after a quiet period waits for a wake-up |
| Wake-up | About one minute | That reply is slow; later ones are fast |
| Filesystem | Ephemeral | Fine, because all data is in Supabase |
| Restarts | Render may restart at any time | The in-memory dedupe resets, so a rare duplicate is possible |
| Scale | One instance | Matches what the bot needs |
| Bandwidth and builds | Monthly allowance, amount not stated | A personal bot uses very little |

A message that arrives while the service sleeps is posted by Telegram to your URL, Render wakes the service, and the bot holds the update until startup finishes, then processes it. A very slow wake-up can make the reply late.

**Stay awake (optional).** An external monitor such as UptimeRobot that requests `https://<your-service>/health` every 14 minutes prevents sleep. It is a workaround, not a guarantee. For a guaranteed always-on instance, change `plan: free` to `plan: starter` in `render.yaml` (see [render.com/pricing](https://render.com/pricing)).

### 10.3 Railway

1. **New Project → Deploy from GitHub repo**. Railway detects the `Dockerfile`.
2. Add the same six variables.
3. **Settings → Networking → Generate Domain**, then redeploy so it is picked up. `RAILWAY_PUBLIC_DOMAIN` is read automatically.
4. Keep one replica. Optionally set the health check path to `/health`.

### 10.4 Verify

1. In the service logs you should see, in order: `Server is running on port …`, `Bot @<name> ready`, `Webhook set to https://…/telegram`. If the last two never appear, look for a `Failed to start:` line.
2. Open `https://<your-domain>/health`. It returns `{"status":"ok"}`.
3. Optionally ask Telegram what it sees (replace `<TOKEN>`, and do not paste the output anywhere public):
   ```bash
   curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"
   ```
   `url` should be your domain, `pending_update_count` near 0, and `last_error_message` empty.
4. Message the bot `/start`, then `/weight 100`, send a meal photo, and open `/today` and `/trend`.

### 10.5 Updating and rollback

Push to the connected branch. The platform redeploys (`autoDeploy` is on in `render.yaml`). To roll back, redeploy an earlier deployment from the dashboard. Database changes are not rolled back automatically.

---

## 11. Configuration

| Variable | Required | Description |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | yes | Token from BotFather. |
| `TELEGRAM_ALLOWED_CHAT_ID` | yes | Your numeric chat ID. Comma-separate to allow several. All other chats are ignored. |
| `TELEGRAM_WEBHOOK_SECRET` | webhook mode | Random string using `A-Z a-z 0-9 _ -`. Not needed with `USE_POLLING=true`. |
| `GEMINI_API_KEY` | yes | Google AI Studio key. |
| `GEMINI_MODEL` | no | Defaults to `gemini-2.5-flash`. |
| `SUPABASE_URL` | yes | Project URL. |
| `SUPABASE_KEY` | yes | Service-role key (server-side only). |
| `PUBLIC_URL` | webhook mode | Public HTTPS base URL with no trailing slash. Detected automatically from `RENDER_EXTERNAL_URL` or `RAILWAY_PUBLIC_DOMAIN` when hosted there. |
| `USE_POLLING` | no | `true` to use long polling instead of a webhook. |
| `PORT` | no | HTTP port, default `3000`. |

---

## 12. Development

### 12.1 Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Run with `nodemon` and `ts-node` (reloads on change). |
| `npm run build` | Compile TypeScript to `dist/`. |
| `npm start` | Run the compiled app (`node dist/index.js`). |
| `npm test` | Run the unit tests. |

`GET /health` returns `{"status":"ok"}` for uptime checks.

### 12.2 Tests

Unit tests in `test/*.test.ts` use Node's built-in runner and cover the pure logic:

- **time:** timezone-correct local dates, date arithmetic across months and years, formatting, meal-type guessing (including midnight snack).
- **nutrition:** validation of model output, linear scaling, step sizes, amount parsing.
- **weight:** input parsing, range checks, goal progress for losing, gaining and maintaining, arithmetic helpers.
- **stats:** trend buckets, unlogged days not counted as zero, previous-period comparison, weight changes with gaps, body-composition changes.

The database, Telegram and Gemini integrations have no automated tests. Verify them manually after setup.

### 12.3 Project structure

```
.
├── Dockerfile, .dockerignore     Multi-stage production image
├── render.yaml                   Render blueprint (free plan, Docker)
├── schema.sql                    Database schema
├── .env.example                  Environment template
├── src/
│   ├── index.ts                  Entry point: listen, init bot, then webhook or polling
│   ├── app.ts                    Express app: /health and POST /telegram (secret check)
│   ├── config.ts                 Validated environment configuration
│   ├── bot/
│   │   ├── bot.ts                Bot creation, middleware chain, routing, command list
│   │   ├── commands.ts           /start, /today, /trend
│   │   ├── weight.ts             /weight, InBody confirm flow, undo
│   │   ├── photo.ts              Photo handling and classification routing
│   │   ├── text.ts               Free text and pending-prompt handling
│   │   ├── callbacks.ts          All inline-button actions
│   │   ├── card.ts               Meal card and meal-type picker, sessions, logging
│   │   ├── today.ts              /today and manage-meals views
│   │   ├── trend.ts              /trend and manage-weights views
│   │   ├── settings.ts           Settings menu and validation
│   │   ├── coach.ts              Facts handed to Gemini for questions
│   │   ├── util.ts               Safe message edit, cancel keyboard
│   │   └── types.ts              Bot context type
│   ├── services/
│   │   ├── supabase.ts           Client, startup table check, pagination helper
│   │   ├── users.ts              Users and "awaiting" state
│   │   ├── sessions.ts           Meal cards and their items
│   │   ├── meals.ts              Logged meals
│   │   ├── weights.ts            Weight log and pending readings
│   │   ├── gemini.ts             All Gemini calls (schemas, retry, timeout)
│   │   └── telegramFiles.ts      Image download and per-chat AI rate limit
│   └── lib/                      Pure logic (no I/O)
│       ├── time.ts               Timezone and date maths, meal types
│       ├── nutrition.ts          Validation, scaling, amount parsing
│       ├── weight.ts             Weight rules and goal progress
│       ├── stats.ts              Trend aggregation
│       └── format.ts             Escaping and number/bar formatting
└── test/                         Unit tests
```

---

## 13. Limitations

- **Estimates are estimates.** Meal calories and macros come from an AI model reading a photo or a sentence. Portion size is the biggest source of error, so use the edit buttons.
- **Single user by design.** Access is an allow-list. Supporting many users would mean opening it up and adding per-user quotas.
- **Single instance.** Dedupe, the chat queue and the AI rate limit are in memory.
- **Albums.** Each photo in an album is processed separately and creates its own card.
- **No scheduled messages.** There is no automatic end-of-day summary or weigh-in reminder.
- **Rolling windows.** Week, Month and 3 Months are the last 7, 28 and 90 days, not calendar periods.
- **No forecasting** by design: no goal date, maintenance calories or pace advice.
- **English only** for prompts and replies.
- **Not medical advice.** This is a personal tracking tool. Talk to a professional about diet and weight decisions.

---

## 14. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Exits with "Missing required environment variable" | Set the named variable. |
| Errors about missing tables | Run the `tg_*` section of `schema.sql` in the Supabase SQL editor. |
| Everything fails on save | `SUPABASE_KEY` must be the service-role key, not the anon key. |
| `/health` works but the bot is silent | No webhook was registered. The log says "No public URL found". Set `PUBLIC_URL`, or generate the Railway domain and redeploy. |
| Bot never replies | Your chat ID is not in `TELEGRAM_ALLOWED_CHAT_ID` (the log shows "Ignoring update from chat …"), or the webhook URL is wrong. Check `getWebhookInfo`. |
| Telegram reports `403` in `last_error_message` | `TELEGRAM_WEBHOOK_SECRET` changed after the webhook was registered. Redeploy so it is registered again. |
| First reply after a quiet period is slow | The free instance was asleep and is waking (about a minute). Use an uptime monitor on `/health` or the paid plan. |
| Messages arrive twice | More than one instance is running, or the service restarted mid-update. Keep exactly one instance. |
| Command menu missing | It is registered at startup. If `Bot @… ready` never appeared in the logs, fix the startup error first. |
| "I couldn't analyse that photo" | Gemini was overloaded or the image was unreadable. Retry with a sharper, straight-on photo. |
| InBody values read wrongly | Correct them with the ✏️ buttons on the confirm card, or type `/weight 74.4`. |
| Menu says "expired" | Cards last 24 hours. Send the photo or message again. |
| Want to test locally | Set `USE_POLLING=true`. No public URL is needed. |
