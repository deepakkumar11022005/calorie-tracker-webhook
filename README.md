# Telegram Calorie & Weight Tracker

A personal Telegram bot that logs what you eat from a **photo or a text message**, tracks your **weight** (typed or read from an **InBody / body-scale photo**), and shows you **daily summaries and week / month / 3-month trends**.

Nutrition is estimated by **Google Gemini**, data is stored in **Supabase (Postgres)**, and the bot is built with **TypeScript, Express 5 and grammY**.

> The project started as a WhatsApp bot. WhatsApp is blocked, so Telegram is now the only channel. The old WhatsApp code is kept for reference in [`legacy/whatsapp/`](legacy/whatsapp) and is not compiled or used.

---

## Table of contents

1. [What it does](#1-what-it-does)
2. [Commands](#2-commands)
3. [Tech stack](#3-tech-stack)
4. [Architecture](#4-architecture)
5. [How an update is processed](#5-how-an-update-is-processed)
6. [Feature flows](#6-feature-flows)
7. [Data model](#7-data-model)
8. [State and button handling](#8-state-and-button-handling)
9. [How the AI is used](#9-how-the-ai-is-used)
10. [Time zones and "today"](#10-time-zones-and-today)
11. [Error handling and reliability](#11-error-handling-and-reliability)
12. [Security](#12-security)
13. [Setup](#13-setup) · [Deployment on Zoho Catalyst AppSail (free tier)](#deployment-on-zoho-catalyst-appsail-free-tier) · [Deployment (Railway / Render)](#deployment-railway-or-render)
14. [Configuration reference](#14-configuration-reference)
15. [Running, building and testing](#15-running-building-and-testing)
16. [Project structure](#16-project-structure)
17. [Limits and known limitations](#17-limits-and-known-limitations)
18. [Troubleshooting](#18-troubleshooting)

---

## 1. What it does

### Meal logging
- Send a **photo of food** or **type what you ate** ("ate 2 dosa and chutney").
- Gemini identifies each item and estimates quantity, calories, protein, carbs and fat.
- The bot replies with an **interactive card**. For every item you can:
  - **select / deselect** it,
  - **edit the portion** (½×, −, +, 2×, or type an amount like `3`, `150 g`, `1/2 bowl`),
  - **remove** it (and restore removed items),
  - **add food** that was missed (by text or photo),
  - change the **meal type** (breakfast / lunch / snack / dinner; guessed from the time of day).
- **Log selected** or **Log all** saves the chosen items. Items you did not log stay on the card so you can log them later.
- Each logged item has an **Undo** button. **Done** closes the card and shows a summary of the meal plus your progress for the day.

### Weight tracking
- `/weight 98.4` logs a weight. You can weigh yourself **any day**; there is no fixed schedule.
- Send a **photo of an InBody (or similar) screen** and the bot reads **weight, skeletal muscle mass and body-fat %**, shows them on a **confirm card** (you can correct any field), and saves them on tap.
- Every weight is stored in a log. Progress toward your **target weight** is shown as plain arithmetic (start, current, remaining).

### Summaries and trends
- `/today` shows today's calories against your goal, macros, meals grouped by type, your latest weight, body composition and target progress.
- `/trend` is one command with **Week / Month / 3 Months** buttons, showing average intake, days logged, weights, and changes. You can page back through earlier periods.

### Conversational coach
Free-text questions ("how am I doing?", "what should I eat tonight?") are answered by Gemini using **only numbers read from your own database**.

### Design principle: no forecasting
The bot **records and compares** data. It deliberately does **not** predict a goal date, estimate maintenance calories, or judge your pace. Every weight and trend number is either a stored value, simple arithmetic on stored values, or an actual-vs-actual comparison. (The calorie and macro figures for a *meal* are estimates from Gemini, which is inherent to photo-based logging.)

---

## 2. Commands

Only four slash commands exist. Everything else is an inline button.

| Command | Purpose |
|---|---|
| `/start` | Welcome message and the **settings hub** (daily calorie goal, start / target weight, height, timezone). |
| `/today` | Detailed summary of today. |
| `/weight` | `/weight 98.4` logs a weight. With no number it asks for one. You can also send an InBody photo instead. |
| `/trend` | Week / Month / 3 Months analysis (switch with buttons). |

Other actions are buttons: **Undo**, **Manage meals**, **Manage weights**, **Suggest a meal**, **Settings**, **Cancel**.
Sending any slash command cancels a pending prompt (for example "How much?").

Free text is treated as a meal ("ate…") or a question. A bare number is **only** treated as a weight when the bot has just asked for one.

---

## 3. Tech stack

| Area | Technology | Why |
|---|---|---|
| Runtime | **Node.js 22** | Built-in `fetch`, built-in test runner. |
| Language | **TypeScript 6** (strict) | Type safety across handlers and services. |
| Bot framework | **[grammY](https://grammy.dev)** | TypeScript-first Telegram Bot API client with inline-keyboard helpers and middleware. |
| HTTP server | **Express 5** | Receives Telegram webhooks and serves `/health`. |
| AI | **[`@google/genai`](https://www.npmjs.com/package/@google/genai)**, default model `gemini-2.5-flash` | Vision + structured JSON output for meals and body-scan photos; short text replies for the coach. |
| Database | **Supabase** (Postgres) via `@supabase/supabase-js` | Stores users, meals, weights and button state. |
| Config | **dotenv** | Loads `.env`. |
| Dev tooling | `ts-node`, `nodemon` | Run and reload TypeScript during development. |
| Tests | Node's built-in `node:test` | Unit tests for the pure logic, no extra test framework. |

---

## 4. Architecture

The code is split into four layers. Lower layers never import from higher ones, and the pure logic has no I/O, which is what makes it unit-testable.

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
│   time/timezone maths, nutrition scaling + validation,       │
│   weight rules, trend aggregation (no I/O, fully tested)     │
└──────────────────────────────────────────────────────────────┘
```

```
Telegram ──▶ Express  POST /telegram ──▶ grammY Bot ──▶ handlers ──▶ services ──▶ Supabase
 (users)        │                          │                │              └────▶ Gemini API
                └─ secret-token check      └─ middleware    └─ render (HTML + inline keyboards)
```

### Key design decisions

- **All state lives in the database, not in memory.** Menu cards, pending weight confirmations and "waiting for input" prompts are stored in Supabase, so a restart does not break buttons. Every card is **re-rendered from database state** each time, so stale taps cannot show wrong data.
- **Acknowledge first, work after.** The webhook returns `200` immediately and processes the update in the background. Gemini calls can take many seconds and Telegram would otherwise retry.
- **Small buttons, server-side state.** Telegram limits `callback_data` to 64 bytes, so buttons carry short IDs (for example `t:42:318`) and the real data is looked up in the database.
- **Deterministic numbers.** Totals, averages and changes are computed in code from stored rows. Gemini never calculates your totals; it only parses food, reads a screen, and phrases short replies.
- **Pure core.** `src/lib` has no database or network access, so it is covered by unit tests.

---

## 5. How an update is processed

Every Telegram update passes through this middleware chain in `src/bot/bot.ts` before reaching a handler:

```
Telegram update
      │
      ▼
[Webhook only] Secret token header valid?  ── no ──▶ 403
      │ yes
      ▼
Reply 200 immediately, continue in background
      │
      ▼
1. Dedupe        Seen this update_id recently?            ── yes ──▶ drop
      │
      ▼
2. Allow-list    Private chat AND chat id in allow-list?  ── no  ──▶ ignore silently
      │
      ▼
3. Chat queue    Wait for this chat's previous update to finish
      │          (one update at a time per chat, so fast taps cannot race)
      ▼
4. Load user     Get or create the user row (defaults applied on first contact);
      │          a slash command clears any pending prompt
      ▼
Router
  /start /today /weight /trend      → commands
  photo or image document           → photo handler
  text                              → text handler (pending prompt first, else AI intent)
  callback_query (button tap)       → callback router
```

Unhandled errors are caught by `bot.catch`, logged, and the user gets a short "something went wrong" message. Button taps are **always answered**, so the button never keeps spinning.

---

## 6. Feature flows

### 6.1 Photo → logged meal

```
User sends a photo
      │
      ▼
"🔍 Analyzing…" placeholder message
      │
      ▼
Download the largest photo size from Telegram (max 10 MB)
      │
      ▼
ONE Gemini vision call classifies the image and extracts data:
  image_type = food | body_scan | unclear
  food       → list of items (dish, qty, unit, kcal, protein, carbs, fat)
  body_scan  → weight, skeletal muscle kg, body-fat %, height   (null if not legible)
      │
      ├─ food ───────▶ validate items ─▶ create a log session ─▶ card replaces the placeholder
      ├─ body_scan ──▶ weight confirm flow (6.3)
      └─ unclear ────▶ "Send it again with the caption 'meal' or 'weight'"
```

A caption containing words like *weight / inbody / scale* or *meal / food / lunch…* forces the classification, which also helps with hard-to-read photos.

**On the card**, each tap is handled like this (all state is read from and written to the database, then the card is edited in place):

```
☑ toggle item        → flips `selected`
✏️ edit item         → switches the card to the edit view (½× − + 2×, ⌨️ Type amount, ⬅ Back)
🗑 remove            → hides the item (↩ Restore removed brings it back)
➕ Add food          → asks for text or a photo, estimates it, appends it to the same card
🍽 meal type         → cycles breakfast → lunch → snack → dinner
✅ Log selected/all  → validates, saves in ONE batch insert, marks items as logged
↩ Undo (per item)    → soft-deletes the saved meal, item returns to the card
🏁 Done              → closes the session, edits the card into the final meal summary
✖ Cancel             → closes the session; anything already logged stays saved
```

**Editing a portion:**
- `+` / `−` change the quantity by a step that depends on the unit (1 for pieces, 25 for grams/ml, 0.5 for bowls/cups) and rescale calories and macros **linearly**.
- `½×` and `2×` halve or double.
- **Type amount** accepts `3` or `150 g` (scaled locally, no AI) or free phrasing like `1/2 bowl` (re-estimated by Gemini).

**Saving is all-or-nothing.** The selected items are inserted in a single statement, so either every row is saved or none is. A unique index on the source item stops a double tap from logging the same item twice.

### 6.2 Text → logged meal or answer

```
Text message (not a command)
      │
      ├─ A prompt is pending? (add food / type amount / weight / setting / correction)
      │     → handled as the answer to that prompt
      │
      └─ Otherwise ONE Gemini call classifies the message:
            log_food → estimate items → same card as the photo flow
            question → build a facts-only context from the database → short Gemini reply
            other    → short help message
```

"How many calories in a banana?" is classified as a question and is **not** logged. Only a statement of eating (or an explicit "log …") becomes a meal card.

### 6.3 Weight logging

```
/weight 98.4                                  InBody / scale photo
      │                                              │
      │                                  values extracted (weight, muscle, fat %)
      │                                              │
      │                                  validated; unreadable values shown as "—"
      │                                              │
      │                                  CONFIRM CARD  [✅ Save] [✏️ Weight] [✏️ Muscle]
      │                                                [✏️ Fat %] [📅 Use yesterday] [✖ Cancel]
      │                                              │
      ▼                                              ▼
Weight valid (30–300 kg)?                       Save tapped
Differs from last entry by > 5 kg?
   yes → "Did you mean …?" [Yes] [Re-enter]
      │                                              │
      └──────────────────────┬───────────────────────┘
                             ▼
                One active entry per local day:
                  a photo entry replaces the day's whole entry;
                  a typed weight updates the weight only and keeps that day's
                  muscle / fat % from an earlier photo.
                  The replaced row is kept (soft-deleted) so Undo can restore it.
                             │
                             ▼
              "✅ Weight logged" with change vs the previous entry,
              muscle, fat % (and fat mass), BMI (if height is set), target progress
              [↩ Undo] [📈 Trend]
```

Notes:
- The **photo itself is not stored**. Only the extracted numbers (and the raw extraction JSON for debugging) are saved.
- Fat mass (`weight × fat %`) and BMI (`weight ÷ height²`) are plain arithmetic.
- Photo readings always go through a confirm card, because phone shots of dim screens can be misread.

### 6.4 `/today`

Built entirely from the database: total calories vs goal with a progress bar, macro totals, meals grouped by type with subtotals, your latest weight (with "last weighed N days ago" after 7+ days), body composition, and target progress. Buttons: **Manage meals** (delete a meal), **Trend**, **Log weight**, **Suggest** (a meal idea that fits your remaining calories), **Settings**.

### 6.5 `/trend`

One command, three views, switched with buttons. Windows are **rolling** and end on the chosen date:

| View | Window | Row granularity |
|---|---|---|
| Week | last 7 days | one row per day |
| Month | last 28 days | one row per 7-day block |
| 3 Months | last 90 days | one row per 30-day block |

For each row: **average kcal** (over days that have meals), **days logged**, and the **weight average** of entries in that row (`—` if none; a weight is never carried forward into rows without one).

Below the table:
- **Intake:** average kcal and macros per logged day, days logged, days over goal, and the previous period's average for comparison.
- **Weight:** each entry in the period (with muscle / fat % when present), the change from first to last entry and the number of days between, the change since the last entry before the period, and first → last muscle and body-fat %.

`⬅ Earlier` / `Later ➡` page through periods. **Manage weights** lets you delete an entry.

> **A day with no meals is excluded from averages, not counted as 0 kcal.** The "days logged" count tells you how complete the data is.

### 6.6 Settings

`/start` shows current values and buttons for **daily calorie goal, target weight, start weight, height and timezone**. Each button asks for the value as a normal message, validates it, saves it, and confirms.

---

## 7. Data model

All tables are defined in [`schema.sql`](schema.sql) (the Telegram section at the bottom). Table names are prefixed `tg_`; the old WhatsApp tables in the same file are no longer used. Row Level Security is enabled on every table; the backend uses the Supabase **service-role key**, which bypasses RLS.

| Table | Purpose | Key columns |
|---|---|---|
| `tg_users` | One row per Telegram chat | `chat_id` (PK), `tz`, `daily_goal_kcal`, `height_cm`, `start_weight_kg`, `target_weight_kg`, `awaiting` (JSON: what the next message means) |
| `tg_log_sessions` | One interactive meal card | `id`, `chat_id`, `message_id`, `meal_type`, `source` (photo/text), `status` (open/closed), `expires_at` (24 h) |
| `tg_session_items` | Items on a card | `session_id`, `dish`, `qty`, `unit`, `kcal`, macros, `selected`, `status` (pending/logged/removed), `meal_id` |
| `tg_meals` | Logged meals | `dish`, `qty_label`, `kcal`, macros, `meal_type`, `local_date`, `session_item_id`, `deleted_at` |
| `tg_weight_logs` | Weight history | `weight_kg`, `skeletal_muscle_kg`, `body_fat_pct`, `source`, `local_date`, `raw`, `replaces_id`, `deleted_at` |
| `tg_pending_weights` | Unconfirmed weight readings | `weight_kg`, muscle, fat %, `local_date`, `message_id` |

Notable details:
- **Soft deletes** (`deleted_at`) make Undo possible and keep history auditable.
- `tg_meals(session_item_id)` is **unique among non-deleted rows**, which makes logging idempotent.
- `local_date` is stored on meals and weights (computed in the user's timezone at write time), so daily and weekly grouping stays correct.
- Indexes on `(chat_id, local_date)` keep daily and range queries fast.

---

## 8. State and button handling

### "Awaiting" prompts
When the bot asks you for something typed, it stores it in `tg_users.awaiting`:

| `awaiting.type` | Meaning of your next message |
|---|---|
| `weight` | A weight in kg |
| `weight_fix` | A corrected field (weight / muscle / fat %) for a pending photo reading |
| `setting` | A value for the chosen setting |
| `add_item` | Food to add to a specific card |
| `edit_item` | A new amount for a specific item |

Any slash command, or the **Cancel** button, clears it.

### Callback data reference
Button payloads are short IDs. `sid` is a session id, `iid` an item id.

| Payload | Action |
|---|---|
| `t:sid:iid` | Toggle item selection |
| `e:sid:iid` / `b:sid` | Open edit view / back to card |
| `s:sid:iid:h\|m\|p\|d` | Half / minus / plus / double the portion |
| `ty:sid:iid` | Ask for a typed amount |
| `x:sid:iid` / `r:sid` | Remove item / restore removed items |
| `a:sid` / `c:sid` | Select all / clear selection |
| `m:sid` | Cycle meal type |
| `n:sid` | Add food |
| `l:sid` / `L:sid` | Log selected / log all |
| `u:sid:iid` | Undo a logged item |
| `d:sid` / `k:sid` | Done / cancel |
| `um:sid` | Undo the whole logged meal (from the final summary) |
| `wp:s\|w\|m\|f\|y\|x\|r:id` | Pending weight: save / edit weight / edit muscle / edit fat / switch date / cancel / re-enter |
| `wu:id` | Undo a saved weight |
| `tr:period:offset` | Trend view (`w`, `m`, `q`) and page |
| `mw:period:offset` / `wd:id:period:offset` | Manage weights / delete one |
| `td` / `tb` | Send today's summary as a new message / back to today in place |
| `mm` / `md:id` | Manage meals / delete a meal |
| `sg` | Suggest a meal |
| `st` / `set:key` | Settings menu / edit one setting |
| `cx` | Cancel a pending prompt |
| `z` | No-op (label-only button) |

### Stale and repeated taps
- Cards expire after **24 hours**; tapping an expired card shows a notice instead of acting.
- A callback is accepted only if the session belongs to the tapping chat.
- Redraws are skipped when nothing changed, so Telegram's "message is not modified" error is ignored safely.

---

## 9. How the AI is used

Gemini is used in five places, all through `src/services/gemini.ts`:

| Purpose | Input | Output |
|---|---|---|
| Classify + analyse a photo | image (+ caption hint) | structured JSON: food items **or** body-scan values |
| Classify a text message | text | structured JSON: intent + food items |
| Re-estimate one item for a typed amount | item + amount text | structured JSON for that item |
| Answer a question | question + facts from the database | short plain-text reply |
| Suggest a meal | remaining kcal + today's meals | short plain-text reply |

**Controls around the model:**
- **Structured output** (`responseMimeType: application/json` + `responseSchema`) replaces fragile text parsing.
- **Validation after the model** (`src/lib/nutrition.ts`, `src/lib/weight.ts`): names are trimmed, calories must be a number between 0 and 5000 and are rounded to integers, macros are clamped to 0–1000, at most 20 items per response, unusable items are dropped. Body-scan values are range-checked (weight 30–300 kg, muscle 5 kg up to below body weight, fat 2–70 %).
- **No model arithmetic on your data.** The coach prompt contains only database facts and is told never to invent totals.
- **Reading, not guessing.** The body-scan prompt asks for values exactly as displayed and `null` when not legible; it never infers or calculates.
- **Timeout and retry.** Each call has a 45-second timeout and retries once on transient errors (503, 429, overloaded).
- **Cost control.** Each chat is limited to **40 AI calls per hour** (in-memory sliding window).

Meal calorie and macro values are **estimates**. Check them, especially portion sizes.

---

## 10. Time zones and "today"

- Each user has an IANA timezone (default `Asia/Kolkata`, changeable in settings).
- "Today", daily totals, meal-type guessing and trend windows all use the **user's local date**, computed with `Intl.DateTimeFormat`, not the server's clock.
- `local_date` is saved with each meal and weight, so past days do not shift if the timezone is changed later.
- Date arithmetic uses plain UTC calendar maths on `YYYY-MM-DD` strings, so there are no daylight-saving surprises.
- Meal type is guessed from local time: before 11:00 breakfast, before 16:00 lunch, before 19:00 snack, otherwise dinner.

---

## 11. Error handling and reliability

| Situation | Behaviour |
|---|---|
| Telegram retries a webhook | `update_id` dedupe drops repeats; the webhook always returns `200` quickly. |
| Rapid taps / messages | A per-chat queue processes one update at a time. |
| Double tap on **Log** | Items already marked logged are skipped, and the unique index blocks duplicate rows. |
| Database error while logging | Nothing is saved (single batch insert); the card stays as it was and a notice is shown. |
| Gemini returns bad or empty data | Output is validated; unusable items are dropped; the user gets a friendly retry message. |
| Gemini overloaded / slow | One retry after a short wait, then a clear error message. |
| Photo can't be classified or read | The bot explains what to do (resend with a caption, or type `/weight`). |
| Button on an expired or missing card | The card is replaced with an "expired" notice. |
| Any unexpected exception | Logged on the server; the user sees a short generic message; the button spinner is always cleared. |
| Same-day weight entry | The old row is soft-deleted and linked (`replaces_id`), so Undo restores it. |
| Restart | No in-flight state is lost; cards and prompts are in the database. |

---

## 12. Security

### What is in place
- **Webhook authentication.** Telegram is told to send a secret in `X-Telegram-Bot-Api-Secret-Token`. Requests without the right value get `403`. The comparison is **constant-time** (`crypto.timingSafeEqual` with a length check).
- **Single-user access control.** Only **private chats** whose ID is in `TELEGRAM_ALLOWED_CHAT_ID` get any response. All other updates are ignored silently (and logged), so strangers cannot use the bot, spend your Gemini quota or read your data.
- **Authorization on every action.** Sessions, pending weights, weight entries and meals are looked up or modified together with the caller's `chat_id`, and card items are only reached through a session that has passed that check. One chat therefore cannot touch another's records through crafted button payloads.
- **Secrets in the environment.** Tokens and keys live in `.env`, which is git-ignored (`.env`, `.env.*`, with `.env.example` allowed). The app refuses to start if a required variable is missing.
- **Database access.** Supabase **Row Level Security is enabled** on all tables, so the public anon key cannot read them. The server uses the **service-role key** (kept server-side only).
- **Input validation.** Weights, calories, macros, goal, height, timezone and button payloads are validated and clamped. Callback payloads are parsed defensively and unknown actions are ignored.
- **Output escaping.** Any text that comes from the model or the user (dish names and so on) is HTML-escaped before it is sent in Telegram HTML messages.
- **Prompt-injection resistance.** Model output never executes anything. Meal logging goes through structured JSON that is validated and bounded, and the user still has to tap **Log** on the card. Coach replies are plain text, and a user message cannot change your stored numbers.
- **Abuse limits.** AI calls are rate-limited per chat; JSON request bodies are capped at 1 MB; downloaded images are capped at 10 MB; items per response are capped at 20.
- **Data minimisation.** Photos are processed in memory and **not stored**. Only extracted values are saved.
- **Safe failure.** Errors shown to the user are generic; details stay in server logs.

### What you should know (limits of the protection)
- **Health data goes to Gemini.** Food photos, body-scan photos and the facts used for coach answers are sent to Google's API for processing. Review Google's data-use terms for your API plan if this matters to you.
- **Data at rest** is protected by Supabase's own controls (access to your project and keys). The app does not add application-level encryption.
- **The service-role key is powerful.** Keep it out of the repo, logs and client code, and rotate it if it leaks.
- **Single-instance assumptions.** The update dedupe set, per-chat queue and AI rate limiter are in memory. Running several instances would need shared storage (for example Redis) for those three pieces. The database-backed parts (cards, prompts, logging idempotency) are already safe across instances.
- **Webhook secret and bot token.** If either leaks, regenerate it (`/revoke` in BotFather for the token; change `TELEGRAM_WEBHOOK_SECRET` and restart).
- **No audit trail beyond soft deletes** and server logs.

---

## 13. Setup

### Prerequisites
- Node.js 22 or newer
- A Telegram account
- A [Supabase](https://supabase.com) project
- A [Google AI Studio](https://aistudio.google.com) API key for Gemini

### 1. Create the bot
1. In Telegram, talk to **[@BotFather](https://t.me/BotFather)** → `/newbot` and copy the **bot token**.
2. Find **your chat ID** (for example by messaging **@userinfobot**). This is the only chat the bot will respond to.

### 2. Create the database tables
In the Supabase **SQL editor**, run the **"Telegram bot schema"** section at the bottom of [`schema.sql`](schema.sql). It creates the `tg_*` tables, indexes and RLS settings, and leaves the old WhatsApp tables untouched.

### 3. Configure the environment
```bash
cp .env.example .env
```
Fill in the values (see [Configuration reference](#14-configuration-reference)). Use the Supabase **service-role** key for `SUPABASE_KEY`.

### 4. Install and run
```bash
npm install
npm run dev
```

For local development without a public URL, set `USE_POLLING=true` in `.env`. The bot then fetches updates itself.

For production, set `PUBLIC_URL` to your public HTTPS address and a long random `TELEGRAM_WEBHOOK_SECRET`. On start the app registers `<PUBLIC_URL>/telegram` as the webhook. During development you can expose your machine with a tunnel such as `cloudflared` or `ngrok`.

### 5. Try it
Message your bot `/start`, then send a meal photo, type `ate 2 idli`, run `/weight 98.4`, and open `/today` and `/trend`.

---

## Deployment on Zoho Catalyst AppSail (free tier)

[Catalyst AppSail](https://docs.catalyst.zoho.com/en/serverless/help/appsail/appsail-configurations) runs this app as a normal Node.js server and gives it an HTTPS URL, so the Telegram webhook works unchanged. The server reads the port from `X_ZOHO_CATALYST_LISTEN_PORT` and starts listening immediately (AppSail stops an instance that is not listening within 10 seconds). Updates that arrive while the bot is still starting up wait for it instead of being dropped, which matters because a cold start is usually triggered by the first Telegram message.

### Staying inside the free tier
Check Zoho's [pricing page](https://catalyst.zoho.com/pricing.html) for current numbers; at the time of writing the AppSail free allowance is **15 GB-hours per month**, then $0.08 per GB-hour, with a **$5 per project monthly minimum** once any free limit is exceeded. The free tier is account-wide and is only available on the pay-as-you-go model.

How to keep usage low:
- **Set memory to 256 MB** (the minimum). 15 GB-hours is then about 60 instance-hours a month. At 512 MB it is only about 30.
- **Let it scale down.** Idle production instances are scaled down after about 5 minutes without requests, and billing is per instance uptime. A personal bot used a few times a day keeps one instance up for a few minutes per session, which should fit. A bot running 24/7 would not (about 180 GB-hours a month at 256 MB).
- **Do not keep it awake.** Do not point an uptime monitor or a frequent health check at it, because every request resets the idle timer.
- **Keep one instance.** Nothing here needs more, and the free tier is shared across the whole account.
- **Watch usage** in the Catalyst console during the first weeks, and confirm in the console that scaled-down time is not billed.

This is an estimate from the documentation, not a guarantee. Cold starts mean the first message after a quiet period is a little slower.

### Steps
1. **Database and secrets:** do [Setup](#13-setup) steps 1 to 3 first (bot token, Supabase tables, `.env` for local testing).
2. **Build the bundle** (compiled code plus production dependencies only, no secrets):
   ```bash
   npm run package:appsail
   ```
   This creates the git-ignored `appsail-build/` folder.
3. **Install and log in to the Catalyst CLI**, then link a project:
   ```bash
   npm i -g zcatalyst-cli
   catalyst login
   catalyst init
   ```
   Pick your organisation and project when asked.
4. **Deploy** from the project root (the folder containing `catalyst.json`). The build path must be an absolute path:
   ```bash
   catalyst deploy appsail --name calorie-bot --build-path "$(pwd)/appsail-build" --stack node22 --command "node dist/index.js" -ni
   ```
   If the CLI stalls or asks questions, use the Catalyst console instead (AppSail → create a Node.js 22 service → upload the bundle, start command `node dist/index.js`).
5. **Configure the service in the Catalyst console** (AppSail → your service → Configuration):
   - Memory: **256 MB**.
   - Authentication: make sure **Catalyst authentication is off**. If it is on, Catalyst's login layer intercepts Telegram's requests and the bot never receives them.
   - Environment variables: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`, `GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_KEY` (service-role). Enter them in the console, not in an `app-config.json` that could be committed.
6. **Set `PUBLIC_URL`.** Copy the service's URL from the console (it looks like `https://<service>-<id>.catalystappsail.com`; use exactly what the console shows for your data centre) and add it as the `PUBLIC_URL` variable, then restart or redeploy. On start the app registers `<PUBLIC_URL>/telegram` with Telegram.
7. **Verify:** open `<PUBLIC_URL>/health` (expect `{"status":"ok"}`), check the logs for `Webhook set to …`, then message the bot `/start`.

### AppSail problems
| Symptom | Fix |
|---|---|
| Instance is killed right after start | It did not listen in time or used the wrong port. Use the bundle from `npm run package:appsail` and keep the start command `node dist/index.js`. |
| Bot silent, no requests in the logs | Catalyst authentication is on, or `PUBLIC_URL` is missing or wrong. |
| Log says "No public URL found" | Add `PUBLIC_URL` and restart. |
| "Execution failed. Please check the startup command or port." | The build path was relative. Use an absolute path. |
| A message right after a quiet period is slow, or the first one is missed | Cold start. The app holds updates until it is ready, so it should still arrive; check the logs if it does not. |
| Telegram `getWebhookInfo` shows `403` | `TELEGRAM_WEBHOOK_SECRET` differs from the one the app registered. Fix the variable and restart. |

> **Only one host should run the bot at a time.** Every host registers its own URL as the Telegram webhook on start. Stop the old service (Railway, Render, etc.) before using AppSail.

---

## Deployment (Railway or Render)

The repo ships a `Dockerfile` (multi-stage: compile TypeScript, then a slim production image running as a non-root user) and a `render.yaml` blueprint. Both platforms give you HTTPS automatically, which Telegram's webhook requires.

**Use an always-on instance and exactly one replica.** A sleeping or scaled-to-zero service misses messages, and the update dedupe, per-chat queue and AI rate limit are in memory (see [Security](#12-security)). Check each platform's current pricing for the cheapest always-on plan.

### Before you deploy
1. **Database:** run the Telegram section of [`schema.sql`](schema.sql) in the Supabase SQL editor. The app checks all six tables at startup and exits with a clear message if one is missing.
2. **Secrets ready:** bot token, your chat ID, Gemini key, Supabase URL and **service-role** key.
3. **Webhook secret:** generate one that only uses allowed characters (`A-Z a-z 0-9 _ -`):
   ```bash
   openssl rand -hex 32
   ```
4. **Code on GitHub:** commit and push to the repository you will connect (`.env` is git-ignored and is never pushed or built into the image).

### Railway
1. New Project → **Deploy from GitHub repo** → pick this repo. Railway detects the `Dockerfile`.
2. **Variables:** add `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`, `GEMINI_API_KEY`, `SUPABASE_URL`, `SUPABASE_KEY`.
3. **Settings → Networking → Generate Domain.** The app reads `RAILWAY_PUBLIC_DOMAIN` automatically, so `PUBLIC_URL` is not needed. (Redeploy after generating the domain so it is picked up.)
4. Keep **1 replica**. Optionally set the health check path to `/health`.

### Render
1. **New → Blueprint** and select this repo (it reads `render.yaml`), or create a **Web Service** with runtime **Docker**.
2. Enter the secret values when prompted. Choose an **always-on** instance type (not the free one).
3. `RENDER_EXTERNAL_URL` is picked up automatically, so `PUBLIC_URL` is not needed. Health check path: `/health`.

### What happens on start
```
checkDatabase()  → all tg_* tables reachable? (exit with a clear message if not)
bot.init()       → validates the bot token, registers the command menu
HTTP server      → serves GET /health and POST /telegram (secret-checked)
setWebhook()     → registers <public URL>/telegram with your secret token
```
On redeploy the platform sends `SIGTERM`; the app stops accepting new requests and exits cleanly.

### Verify it works
1. Open the service logs. You should see `Bot @<name> ready`, `Server is running on port …` and `Webhook set to https://…/telegram`.
2. Open `https://<your-domain>/health`. It should return `{"status":"ok"}`.
3. Optionally ask Telegram what it sees (replace `<TOKEN>`; do not paste the result anywhere public):
   ```bash
   curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"
   ```
   `url` should be your domain, `pending_update_count` should be near 0, and `last_error_message` should be empty.
4. Message the bot `/start`, then `/weight 100`, send a meal photo, and open `/today` and `/trend`.

### Updating and rollback
Push to the connected branch and the platform redeploys (`autoDeploy` is on in `render.yaml`). To roll back, redeploy a previous deployment from the platform dashboard. Database changes are not rolled back automatically.

### Common deployment problems
| Symptom | Fix |
|---|---|
| Deploy crashes immediately | Read the log: a missing variable or the database check names exactly what to fix. |
| `/health` works but the bot is silent | No webhook registered: the log says "No public URL found". Generate the Railway domain (then redeploy) or set `PUBLIC_URL`. |
| Telegram reports `403` in `last_error_message` | `TELEGRAM_WEBHOOK_SECRET` changed after the webhook was registered. Redeploy so it is re-registered. |
| Messages arrive late or twice after idle periods | The instance is sleeping or has several replicas. Use an always-on plan with 1 replica. |
| Bot ignores you | `TELEGRAM_ALLOWED_CHAT_ID` is not your numeric chat ID. The log shows "Ignoring update from chat …". |

---

## 14. Configuration reference

| Variable | Required | Description |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | yes | Token from BotFather. |
| `TELEGRAM_ALLOWED_CHAT_ID` | yes | Your numeric chat ID. Comma-separate to allow several. All other chats are ignored. |
| `TELEGRAM_WEBHOOK_SECRET` | webhook mode | Random string (`A-Z a-z 0-9 _ -`). Not needed with `USE_POLLING=true`. |
| `GEMINI_API_KEY` | yes | Google AI Studio key. |
| `GEMINI_MODEL` | no | Defaults to `gemini-2.5-flash`. |
| `SUPABASE_URL` | yes | Project URL. |
| `SUPABASE_KEY` | yes | **Service-role** key (server-side only). |
| `PUBLIC_URL` | webhook mode | Public HTTPS base URL, no trailing slash. Auto-detected from `RENDER_EXTERNAL_URL` or `RAILWAY_PUBLIC_DOMAIN` when hosted there. |
| `USE_POLLING` | no | `true` for long polling instead of a webhook. |
| `PORT` | no | HTTP port, default `3000`. |

Defaults applied to a new user (in `src/services/users.ts`): timezone `Asia/Kolkata`, daily goal 2000 kcal, height 173 cm, start weight 100 kg, target weight 80 kg. All can be changed in `/start` settings; edit the `DEFAULTS` constant to change them for new users.

---

## 15. Running, building and testing

| Command | What it does |
|---|---|
| `npm run dev` | Run with `nodemon` + `ts-node` (reloads on changes). |
| `npm run build` | Compile TypeScript to `dist/`. |
| `npm start` | Run the compiled app (`node dist/index.js`). |
| `npm test` | Run the unit tests. |

`GET /health` returns `{"status":"ok"}` for uptime checks.

### Tests
Unit tests (`test/*.test.ts`, Node's built-in runner) cover the pure logic:
- **time:** timezone-correct local dates, date arithmetic across months/years, formatting, meal-type guessing
- **nutrition:** validation of model output, linear scaling, step sizes, amount parsing
- **weight:** input parsing, range checks, goal progress for losing / gaining / maintaining, arithmetic helpers
- **stats:** trend buckets, "unlogged days are not zero", previous-period comparison, weight changes with gaps, body-composition changes

The database and Telegram/Gemini integrations are not covered by automated tests; verify them manually after setup.

---

## 16. Project structure

```
.
├── schema.sql                  Database schema (Telegram section = the one to run)
├── .env.example                Environment template
├── legacy/whatsapp/            Old WhatsApp implementation (reference only, not compiled)
├── src/
│   ├── index.ts                Entry point: starts polling or the webhook server
│   ├── app.ts                  Express app: /health and POST /telegram (secret check)
│   ├── config.ts               Validated environment configuration
│   ├── bot/
│   │   ├── bot.ts              Bot creation + middleware chain + routing
│   │   ├── commands.ts         /start, /today, /trend
│   │   ├── weight.ts           /weight, InBody confirm flow, undo
│   │   ├── photo.ts            Photo handling and classification routing
│   │   ├── text.ts             Free text and pending-prompt handling
│   │   ├── callbacks.ts        All inline-button actions
│   │   ├── card.ts             Meal card rendering, creating sessions, logging
│   │   ├── today.ts            /today and manage-meals views
│   │   ├── trend.ts            /trend rendering and manage-weights view
│   │   ├── settings.ts         Settings menu and validation
│   │   ├── coach.ts            Facts handed to Gemini for questions
│   │   ├── util.ts             Safe message edit, cancel keyboard
│   │   └── types.ts            Bot context type
│   ├── services/
│   │   ├── supabase.ts         Client + pagination helper
│   │   ├── users.ts            Users and "awaiting" state
│   │   ├── sessions.ts         Meal cards and their items
│   │   ├── meals.ts            Logged meals
│   │   ├── weights.ts          Weight log and pending readings
│   │   ├── gemini.ts           All Gemini calls (schemas, retry, timeout)
│   │   └── telegramFiles.ts    Image download + per-chat AI rate limit
│   └── lib/                    Pure logic (no I/O)
│       ├── time.ts             Timezone and date maths
│       ├── nutrition.ts        Validation, scaling, amount parsing
│       ├── weight.ts           Weight rules and goal progress
│       ├── stats.ts            Trend aggregation
│       └── format.ts           Escaping and number/bar formatting
└── test/                       Unit tests
```

---

## 17. Limits and known limitations

- **Estimates are estimates.** Calories and macros for meals come from an AI model looking at a photo or a sentence. Portion size is the biggest source of error; use the edit buttons.
- **Single user by design.** Access is an allow-list. Supporting many users would mean opening the allow-list and adding per-user quotas.
- **Single instance.** Update dedupe, the per-chat queue and the AI rate limit are in memory (see [Security](#12-security)).
- **Albums.** Each photo in an album is processed separately and creates its own card.
- **No scheduled messages yet.** There is no automatic end-of-day summary or weigh-in reminder.
- **Rolling windows.** Week / Month / 3 Months are the last 7 / 28 / 90 days, not calendar weeks and months.
- **No forecasting by design** (no goal date, maintenance calories or pace advice).
- **Language.** Prompts and replies are in English.
- **Not medical advice.** This is a personal tracking tool. Talk to a professional about diet and weight decisions.

---

## 18. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| App exits with "Missing required environment variable" | Fill in the named variable in `.env`. |
| Bot never replies | Your chat ID is not in `TELEGRAM_ALLOWED_CHAT_ID`, or (webhook mode) `PUBLIC_URL` is not set or reachable. Check the server log for "Ignoring update from chat …". |
| Webhook returns 403 | `TELEGRAM_WEBHOOK_SECRET` differs from the one registered with Telegram. Restart so it is re-registered. |
| Want to test locally | Set `USE_POLLING=true` (no public URL needed). |
| Errors mentioning missing tables | Run the Telegram section of `schema.sql` in the Supabase SQL editor. |
| Everything fails on save | `SUPABASE_KEY` must be the **service-role** key, not the anon key. |
| "I couldn't analyse that photo" | Gemini was overloaded or the image was unreadable; retry, or send a sharper straight-on photo. |
| InBody values read wrongly | Correct them with the ✏️ buttons on the confirm card before saving, or type `/weight 74.4`. |
| Menu says "expired" | Cards last 24 hours. Send the photo or message again. |
