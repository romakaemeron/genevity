# Call Analytics ("Дзвінки") — Design

Date: 2026-11-26 · Status: approved by Roman 2026-11-26 · Branch: `develop` (admin-only tooling, may ship to `main` via cherry-pick PR with confirmation)

## 1. Intent

Genevity's administrators (Ірина and Софія on line 701, plus a nurse who sometimes answers) take ~25 answered calls a day. Management (Roman, Nastya, Elena) wants to know **why patients don't book, what mistakes were made, and how to fix them**, and to grow bookings and revenue from the phone.

A reference exists: the Helyos call-analytics tool (screenshots in conversation). It is a starting point only. Its problems, per Roman and the Helyos contact-centre lead:
- looks technical/dev-style, no hierarchy, "безлад і багато зайвого"
- analysis is shallow and reads like a pre-programmed checklist, not an AI that understands the call
- recommendations are poor; no real advice on conversion and selling
- operator attribution failed (every call "Не визначено")

**This tool must read calls like a strong sales manager**: find the moment a call was won or lost, explain why, and give a concrete better phrasing, then roll that up into clear per-operator coaching and team-level patterns.

## 2. Goals

1. Automatically ingest every answered Genevity call from Binotel, transcribe it (ElevenLabs), analyse it (LLM), with no manual upload.
2. Attribute each call to an operator via a fallback chain; make the attribution method visible.
3. Per-call analysis that is coaching, not grading: verdict, turning point, patient intent, missed revenue, better phrasings.
4. Operator profiles (Ірина, Софія, nurse) with side-by-side comparison, recurring mistakes, coaching plan, trend.
5. **Introduction compliance per person per working day**: who skips saying her name, and how often (explicit request).
6. Team analytics: refusal reasons, objections and how well they were handled, conversion, weekly AI briefing, best/worst calls.
7. Clean, hierarchical, Genevity-styled UI: conclusion first, detail on demand.

## 3. Non-goals (v1)

- Helyos contact-centre calls. Only Genevity lines are pulled; the shared Binotel account is never written to.
- Verifying real bookings/visits in RoApp. `src/lib/roapp/*` must not ship to `main` yet. v1 judges the outcome from the transcript. RoApp outcome matching is **phase 2**.
- Operator self-service view (operators seeing their own calls). Management-only in v1; the data model should not preclude it.
- Manual file upload. Optional fallback, only if cheap (see §9).
- Real-time / live call monitoring.

## 4. Anti-goals

- A checklist robot: scores without reasons, generic advice ("будьте ввічливішими").
- Penalising an operator for a call she didn't take (nurse calls, wrong attribution).
- Penalising steps that make no sense in this call (e.g. "identify needs" when the patient called to reschedule).
- Dashboards full of numbers with no conclusion.
- Leaking patient data: recordings and transcripts are sensitive medical data.

## 5. Constraints and facts (verified 2026-11-26)

**Binotel** (REST API v4.0, `POST https://api.binotel.com/api/4.0/<endpoint>.json`, JSON body with `key` + `secret`)
- One Binotel account is shared by Helyos and Genevity (131 employees). Genevity = department "Genevity", internal lines **701–707**. Only **701** has traffic: 221 calls in the last 7 days, 172 answered (65 in / 107 out), avg 64 s, all `recordingStatus: uploaded`.
- Genevity calls rarely carry a Genevity pbx number (9 of 221 had "CallTracking genevity.com.ua"). **Filter by internal number, not pbx number.**
- Useful endpoints: `stats/list-of-calls-by-internal-number-for-period` (`internalNumber`, `startTime`, `stopTime`), `stats/call-record` (`generalCallID` → `url` of mp3), `stats/call-details`. Rapid consecutive requests return `status: error` (rate-limit); space requests ≥1 s apart and retry with backoff. Period queries cap at ~2000 rows.
- The account-wide "API CALL COMPLETED" webhook is likely already used by Helyos. **Use polling, not the webhook.**
- `settings/list-of-employees` returns SIP passwords for every line. **Never call it from the app**; never log Binotel responses wholesale.
- Call fields available: `generalCallID`, `callType` (0 in / 1 out), `disposition`, `billsec`, `waitsec`, `startTime`, `externalNumber`, `internalNumber`, `employeeData`, `historyData`, `whoHungUp`, `customerData`, `pbxNumberData`.

**Project**
- Next.js 16 admin at `src/app/(admin)/admin`, roles in `src/lib/auth/roles.ts`, sidebar nav in `_components/admin-sidebar.tsx`, admin i18n in `_i18n`.
- Neon Postgres via `@neondatabase/serverless` (`src/lib/db/client.ts`), SQL migrations in `scripts/migrations/NNN_*.sql` (next: `030`).
- Vercel Blob available; AI SDK (`ai` v6) + `@ai-sdk/gateway` installed; Telegram notify in `src/lib/telegram.ts`; crons in `vercel.json` authenticated with `CRON_SECRET`.
- Genevity confirmed only **line 701** is in use for now: `BINOTEL_LINES=701` (comma list, so more lines can be added via env).
- **Data processing accepted (Roman, 2026-11-26):** sending recordings and transcripts to ElevenLabs and to the LLM provider (US) is accepted; use zero-retention where the plan offers it.
- Env (already in `.env.local`): `BINOTEL_API_KEY`, `BINOTEL_API_SECRET`, `BINOTEL_LINES=701`, `ELEVENLABS_API_KEY` (user pastes), `CRON_SECRET`. All must also be added to Vercel (develop preview + production). If production already has a `CRON_SECRET`, reuse it rather than replacing it.
- The Binotel key will be rotated later: read it only from env.

## 6. Approaches considered

- **A. Inside Genevity's admin (chosen by Roman).** New, self-contained "Дзвінки" section on `admin.genevity.com.ua`, reusing auth, roles, DB, Blob, AI gateway. Ships independently of RoApp booking.
- B. Separate multi-clinic app (Genevity + Helyos). Rejected for now: second auth and hosting, no current need.
- C. Upgrade the Helyos tool. Rejected: the critique covers design, analysis depth and hierarchy, so little would survive.

## 7. Design

### 7.1 Pipeline

```
schedule (every 10 min) ─▶ poll Binotel per Genevity line (window: last sync − 2 h overlap)
   └▶ upsert calls (dedupe on generalCallID), status=queued for answered calls ≥ CALL_MIN_SECONDS (30 s)
queued ─▶ fetch record url ─▶ download mp3 ─▶ store in private Blob
       ─▶ ElevenLabs Scribe (speech-to-text: Ukrainian/Russian mix, timestamps;
          per-channel if the recording is stereo, else diarization)
       ─▶ label speakers (operator / patient)
       ─▶ LLM analysis (structured output, §7.4)
       ─▶ attribution (§7.2) ─▶ status=done
       └▶ on red flag: Telegram ping (a link to the call page only; no patient data or quotes in the group chat)
```

- Each step is idempotent and retried with backoff; a call records `status` (`queued|transcribing|analyzing|done|skipped|failed`) plus last error. Admin can "re-analyse" one call or a date range (e.g. after criteria change).
- Builder's choice how to run the steps durably: Vercel Workflow, or a cron-driven queue table with a per-run batch limit. Must fit the Vercel function time limit and survive failures.
- Backfill: on first run, import the last 30 days.
- Calls shorter than 30 s (`CALL_MIN_SECONDS`, default 30; Roman 2026-11-26), or not answered, are stored as metadata only (they still count toward missed/lost-call stats) and are not transcribed.
- Schedule cadence of every 10 min assumes a plan that allows it. If not, use the tightest allowed cadence; daily is acceptable as a fallback.
- **Where it runs (decided):** automatic polling runs **only in production** (guard on `VERCEL_ENV === "production"`; previews and local never poll on their own), because preview and production share one Neon DB and double polling would double-process calls. While building on `develop`, a manual "Синхронізувати зараз" admin action (and a local script) pulls a small date range for testing; dedupe on `generalCallID` makes repeats harmless. Since it's admin-only tooling, ship to `main` early (with Roman's per-merge confirmation) to start the backfill, and iterate after.

### 7.2 Operator attribution (fallback chain)

Operators table: name, display name, aliases ("Ірина, Іра, Ира"), role (`admin|nurse|other`), active.

Order, first hit wins, and the method is stored on the call:
1. **Manual** override by a manager (always wins).
2. **Line**: dated assignment "line X → operator from date". Not used today (701 is shared); kept for the future.
3. **Greeting**: the AI extracts the name the operator says and matches it to aliases. Expected to cover ~85%.
4. **Schedule**: who was on shift at `startTime` (schedule from Elena, to be entered in the admin as recurring weekly shifts plus per-date overrides). If exactly one admin was on shift, assign with method `schedule`.
5. Otherwise **Не визначено**.

Nurse and safety rules:
- The AI also judges "is this an administrator or medical staff" (style, answering medical questions as staff). If it judges non-admin and no admin name was said, the call goes to **Не підтверджено**, never to the shift admin.
- If the greeting name and the schedule disagree, assign by greeting and flag the call for review (this also catches schedule mistakes).
- Unconfirmed calls count in team stats, never in an individual's scores. A review queue lets a manager confirm with one click.

**Introduction compliance**: every call stores `introduced_name: bool`. When no name is said, the schedule still attributes the miss to the shift admin (unless the call is judged non-admin). *(Builder call)* If two admins overlap on shift and no name is said, nobody is blamed: the call is "Не визначено", goes to the review queue, and is shown on the overview as "без імені, оператор невідомий" so the total number of unnamed calls stays visible. The nurse may have shifts in the schedule too. If she does, her shift counts as a third candidate, which makes the call ambiguous rather than assigning it to an admin. This powers a per-person, per-working-day view: "Ірина: 14 calls, introduced 12 (86%)". It is shown as a calendar/heatmap on the profile and as a comparison on the team page.

### 7.3 Call types and what gets graded

The AI first classifies the call:
- **Inbound**: booking, price question, consultation about a procedure, reschedule/cancel, results/medical question, complaint, other.
- **Outbound**: callback on a site request, sales/reactivation, reminder/confirmation, other.

Reminders, confirmations and wrong numbers get a short summary and **no grade**. Everything else gets the full analysis. Criteria weights vary by call type (as in Helyos, but editable).

### 7.4 Criteria (v1 draft, editable in admin; Elena to approve later)

Base, from Tanya's contact-centre criteria, adapted for Genevity admins:
1. **Привітання**: "Добрий день", the clinic name and **own name** (the name is mandatory; it also feeds attribution).
2. **Виявлення потреби**: "Чим я можу Вам допомогти?" on inbound; clarifying questions before quoting a price or offering a slot.
3. **Підбір фахівця/послуги та дати**: matches the request to a specialist or service; agrees date and time.
4. **Підсумок домовленості**: full recap: name, doctor (full name), date, time, address. "Отже, Іване Івановичу, я записала Вас до лікаря … на 1.12 о 12:15 за адресою …"

Added sales layer for an aesthetic clinic:
5. **Презентація цінності**: explains what the procedure gives, what's included, why Genevity (not just the price).
6. **Робота із запереченнями**: price, "я подумаю", "передзвоню", no convenient time: was each heard, clarified and answered with an argument or alternative?
7. **Наступний крок**: if no booking, a concrete next step was agreed (callback time, messenger info, a held slot).
8. **Медична безпека** (pass/fail red flags): diagnosing by phone, mishandling an urgent case, confidentiality. A red flag caps the call score and triggers a Telegram ping.

Per-criterion scoring: checklist items are yes/no/not-applicable; judged items are 0–100 or null (not applicable). Null criteria drop out of the weighted average. Every judgement cites transcript segments.

**Accuracy check**: prices, doctors and services that the operator states are compared with Genevity's own DB (doctors, services, prices). A fact that isn't in the DB is "не перевірено" and is not penalised.

### 7.5 Per-call analysis output (what the AI produces)

- **Verdict** (1–2 sentences, top of page): what happened and the outcome.
- **Outcome**: booked / not booked / resolved / callback agreed / n/a.
- **Patient**: intent, readiness (hot/warm/cold), new vs returning (from Binotel `isNewCall` + transcript).
- **Turning point**: the single moment the call was won or lost, with timestamp, what was said, and the better phrasing in Genevity's tone.
- **Refusal reason** (if not booked), from a normalised taxonomy (price, time, thinking, wrong service, competitor, …) plus free text.
- **Objections**: each with patient timestamp, operator response, handled yes/no, quality, better answer.
- **Missed revenue**: missed upsell/cross-sell/package, unoffered slot, no next step.
- **What to improve**: max 3 items, ranked by impact on conversion, each with an exact phrase to use.
- **What went well**: max 2, so coaching isn't only negative.
- **Criteria scores** (§7.4) with evidence.
- **Facts check** (§7.4).
- Attribution result: name heard, admin-or-staff judgement.

Model: **OpenAI via the project's existing `OPENAI_API_KEY`** (`@ai-sdk/openai`, Roman 2026-11-26; replaces the earlier gateway/Claude pick), model id from env `CALLS_ANALYSIS_MODEL` with the strongest available OpenAI model as default; structured output with a zod schema. Cost is negligible at ~25 calls/day. The prompt includes Genevity's clinic facts (services, doctors, prices) and brand tone. Store the model, prompt version and token cost per call.

**Booking conversion** *(builder call)* = calls with outcome `booked` ÷ graded calls where a booking was possible (inbound: booking, price, consultation; outbound: site-request callback, sales/reactivation). Reschedule, results, complaint and reminder calls are excluded. "Callback agreed" is shown as its own secondary rate, not counted as a booking. Inbound and outbound conversion are also shown separately.

### 7.6 Screens (roles `admin` and `callcenter` only, see §7.9; marketing/support see nothing, since transcripts contain medical details)

New sidebar section **"Дзвінки"**:

1. **Огляд (overview)**, the landing page. Conclusion first:
   - an AI weekly briefing card (3–5 sentences: what changed, top reasons patients didn't book, one action for each operator)
   - KPI row: answered calls, booking conversion, average score, lost/missed calls, each with change vs the previous period
   - Ірина vs Софія side-by-side: conversion, score, introduction rate, top weakness
   - top refusal reasons and objections (each with % handled, click → calls)
   - best and worst calls of the week
   - Period filter: week (default), month, custom.
2. **Дзвінки (call list)**: compact rows: time, operator (with attribution badge), type, outcome, score, one-line verdict. Filters: period, operator, type, outcome, score range, red flag, "needs review". CSV export.
3. **Дзвінок (call page)**: top: verdict, outcome, score, operator. Then turning point and "what to improve". Audio player with transcript (click a timestamp to seek; speaker colours). Details collapsed: criteria breakdown, objections, facts check, technical/cost. Actions: change operator, re-analyse, thumbs up/down on any AI judgement (stored, to tune prompts).
4. **Оператор (profile)**: summary and coaching plan (2–3 recurring habits that cost bookings, with example calls), score and conversion trend, introduction-compliance calendar by working day, criteria strengths and weaknesses vs team average, calls list.
5. **Налаштування**: operators and aliases, line assignments, shift schedule, criteria and weights by call type, review queue for unconfirmed calls.

Visual direction: Genevity brand (taupe/champagne, Cormorant headings, Montserrat body) inside the existing admin shell; generous whitespace; one primary insight per card; colour only for meaning (good/warn/bad). No raw technical data on primary screens.

### 7.7 Data model (sketch; builder finalises)

- `call_operators` (id, name, aliases[], role, active)
- `call_line_assignments` (line, operator_id, from_date, to_date)
- `call_shifts` (operator_id, weekday, start, end) + `call_shift_overrides` (operator_id, date, start, end | off)
- `calls` (binotel general_call_id unique, line, direction, disposition, started_at, duration, wait, external_number, is_new_caller, status, error, blob_url, operator_id, attribution_method, needs_review, type, graded, outcome, score, introduced_name, red_flag, …)
- `call_transcripts` (call_id, language, channels, segments jsonb)
- `call_analyses` (call_id, version, model, prompt_version, result jsonb, cost; latest flag)
- `call_criteria` (+ weights by type), `call_feedback` (thumbs on judgements), `call_weekly_briefings`
- `call_sync_state` (line, last_synced_at)

Score and outcome are denormalised on `calls` for fast lists and aggregates.

### 7.8 Privacy and security

- **Recordings are not copied** (amended 2026-11-26): the project's Blob store is public-only, and keeping a second copy of patient audio adds risk. Audio is pulled from Binotel in memory for transcription and streamed to the call page through an auth-checked route on demand. Audio retention = Binotel's; transcripts and analyses are kept.
- ElevenLabs: enable zero-retention if the plan allows.
- The whole section, audio and CSV: roles `admin` and `callcenter` only (no masking logic needed).
- Never persist or log raw Binotel settings responses.

## 7.9 Amendment 2026-11-26 (Roman): v1 scope and the call-centre role

- **v1 analyses incoming calls only** (≥ 30 s). Outgoing calls are synced and stored as metadata (status `skipped`, reason "напрямок вимкнено") so they can be enabled later without re-polling Binotel.
- **Pipeline settings live in the admin, not env**: `call_settings` (single row): `lines text[]` (default `{701}`), `min_seconds int` (default 30), `analyze_directions text[]` (default `{in}`), `auto_poll bool` (default true), `audio_retention_days int` (default 90). Env values are only seed defaults. Changes apply to newly synced calls; a "Переаналізувати за період" action re-queues past calls that now qualify.
- **New role `callcenter` (Адміністратор колл-центру)**: may use only the Дзвінки section (all screens incl. Налаштування, server actions, audio, CSV) and log out; everything else in the admin is denied (deny-by-default, same mechanism as `frontdesk`). `admin` keeps full access. After login a `callcenter` user lands on `/admin/calls`. The role can be assigned in Super → Users.

## 8. Phase 2 (not now)

- RoApp outcome matching: did the patient actually book and come, revenue per operator.
- Operator self-view with softer coaching tone.
- Prompt tuning from thumbs feedback; Elena's final criteria.

## 9. Left to the builder

- Durable execution mechanism (Workflow vs queue table) and batch sizes.
- ElevenLabs model and parameters (stereo-channel split vs diarization: check a real recording).
- Exact schemas, indexes, zod schemas, chart library (reuse whatever the admin uses).
- Manual upload fallback: include only if it costs little once the pipeline exists.
- Admin UI copy in Ukrainian, consistent with existing admin i18n.
