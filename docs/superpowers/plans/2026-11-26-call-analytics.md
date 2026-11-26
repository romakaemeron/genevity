# Call Analytics ("Дзвінки") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Automatically pull Genevity's answered Binotel calls (line 701, ≥30 s), transcribe them with ElevenLabs, analyse them with an LLM as a sales coach, attribute them to operators, and present it in a clean admin section.

**Architecture:** A Postgres-backed queue: a production-only cron polls Binotel every 10 min, inserts calls, and processes a small batch per run (record → private Blob → ElevenLabs → LLM → attribution → score). Pure logic (mapping, attribution, scoring, conversion) lives in `src/lib/calls/*` with vitest tests. Admin screens are server components under `src/app/(admin)/admin/calls/`, guarded to the `admin` role.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, Neon (`@neondatabase/serverless` tagged `sql`), `@vercel/blob` (private), AI SDK v6 + `@ai-sdk/gateway`, zod v4, vitest, shadcn/ui (`src/components/ui/*`), lucide-react.

**Spec:** `docs/superpowers/specs/2026-11-26-call-analytics-design.md`

## Global Constraints

- Branch `develop`. Before every commit: `git branch --show-current` must print `develop`. Do not touch `src/lib/roapp/*` or `src/components/booking/*`.
- Only Binotel lines from `BINOTEL_LINES` (currently `701`). Never call Binotel `settings/*` endpoints. Never log full Binotel responses.
- Analyse only `disposition === "ANSWER"`, `billsec >= settings.minSeconds` (default `30`) and `direction ∈ settings.analyzeDirections` (default `["in"]`, v1 = incoming only). Everything else is stored as metadata only (`skipped`). Settings come from the `call_settings` DB row (spec §7.9), env only seeds defaults.
- Binotel: `POST https://api.binotel.com/api/4.0/<endpoint>.json`, JSON body incl. `key`, `secret`; ≥1 s between requests; retry `status:"error"` with backoff (3 tries).
- Automatic polling runs only when `process.env.VERCEL_ENV === "production"`. Manual "Синхронізувати зараз" works anywhere.
- Entire section, audio route, CSV and server actions: roles `admin` and `callcenter` only (spec §7.9). `callcenter` is deny-by-default everywhere else.
- **Recordings are NOT copied** (ruling 2026-11-26: project Blob store is public-only): the pipeline downloads the mp3 from Binotel into memory for transcription; the call page plays audio through an auth-checked route that fetches a fresh `getRecordUrl()` from Binotel and streams it. Retention of audio is Binotel's; transcripts and analyses are kept. No audio-retention setting.
- Telegram red-flag message: a link to the call page only, with no patient data or quotes.
- All timestamps in DB as `timestamptz`; shifts and "working day" are evaluated in `Europe/Kyiv`.
- LLM: OpenAI via `@ai-sdk/openai` and existing `OPENAI_API_KEY` (Roman 2026-11-26), model from `CALLS_ANALYSIS_MODEL` env (default: strongest OpenAI model in the installed SDK); store `model`, `prompt_version`, token cost per analysis. No AI gateway key needed.
- Admin UI copy is Ukrainian, added to `src/app/(admin)/admin/_i18n/strings.ts` (uk/ru/en keys like existing ones). Visual language: existing admin shell + Genevity brand (taupe `#8B7B6B`, champagne `#FAF9F6`), conclusion first, details collapsed.
- Env vars: `BINOTEL_API_KEY`, `BINOTEL_API_SECRET`, `BINOTEL_LINES`, `CALL_MIN_SECONDS`, `ELEVENLABS_API_KEY`, `CRON_SECRET`, `BLOB_READ_WRITE_TOKEN` (exists), `AI_GATEWAY_API_KEY` (local only; on Vercel OIDC), optional `CALL_AUDIO_RETENTION_DAYS`.

## Review Focus

1. **Binotel returns `status:"error"` (rate limit / transient) mid-sync**: the sync cursor must not advance; the next run re-covers the window. Test in Task 3.
2. **Two cron runs overlap**: a call must be claimed by exactly one worker (`FOR UPDATE SKIP LOCKED`). Test in Task 6 against the claim query's SQL shape plus an integration check script.
3. **The LLM returns invalid or partial output, or ElevenLabs returns an empty transcript (voicemail, silence)**: the call ends `failed` (with error, `attempts` incremented, max 3) or `skipped`, never stuck in `analyzing`. Test in Task 6.
4. **A shift near midnight or a DST change**: a call at 23:50 Kyiv time belongs to that Kyiv date's shift. A UTC-based check would put it on the wrong day. Test in Task 4.
5. **Re-analysis after the criteria change**: the old analysis is kept (`is_latest=false`), aggregates use only the latest, and a manual operator override survives re-analysis. Test in Task 6.

---

## File Structure

```
scripts/migrations/030_call_analytics.sql      schema
scripts/run-migration-030.ts                    runner (copy pattern of run-migration-029.ts)
src/lib/calls/
  config.ts            env parsing: lines, minSeconds, retentionDays, isAutoPollEnabled()
  types.ts             shared types (below)
  binotel.ts           Binotel client + mapBinotelCall()
  sync.ts              computeSyncWindow(), shouldAnalyze(), syncLines()
  transcribe.ts        ElevenLabs client + parseScribeResponse()
  clinic-facts.ts      loadClinicFacts(): doctors, services, prices → compact text
  criteria.ts          DEFAULT_CRITERIA, DEFAULT_WEIGHTS, loadCriteria()
  analysis-schema.ts   zod CallAnalysisSchema
  analyze.ts           buildAnalysisPrompt(), analyzeTranscript()
  attribution.ts       matchAlias(), shiftCandidatesAt(), resolveOperator()
  scoring.ts           computeScore(), isConversionEligible()
  pipeline.ts          claimNext(), processCall(), processQueue()
  metrics.ts           overview / operator / intro-compliance aggregates
  briefing.ts          generateWeeklyBriefing()
  retention.ts         purgeOldAudio()
  notify.ts            notifyRedFlag()
src/lib/db/queries/calls.ts                     all SQL for calls tables
src/app/api/cron/calls-sync/route.ts            every 10 min: sync + processQueue(5)
src/app/api/cron/calls-daily/route.ts           daily: retention; Mondays: weekly briefing
src/app/api/admin/calls/[id]/audio/route.ts     admin-only audio stream
src/app/api/admin/calls/export/route.ts         admin-only CSV
src/app/(admin)/admin/_actions/calls.ts         server actions
src/app/(admin)/admin/calls/
  layout.tsx           admin guard + sub-nav (Огляд · Дзвінки · Оператори · Налаштування)
  page.tsx             Огляд
  list/page.tsx        Дзвінки
  [id]/page.tsx        Дзвінок
  operators/[id]/page.tsx  Оператор
  settings/page.tsx    Налаштування (operators, lines, shifts, criteria, review queue)
  _components/*        cards, transcript player, charts, forms
```

### Shared types (`src/lib/calls/types.ts`)

```ts
export type CallDirection = "in" | "out";
export type CallStatus = "new" | "queued" | "transcribing" | "analyzing" | "done" | "skipped" | "failed";
export type AttributionMethod = "manual" | "line" | "greeting" | "schedule" | "unknown";
export type OperatorRole = "admin" | "nurse" | "other";
export type CallType =
  | "in_booking" | "in_price" | "in_consultation" | "in_reschedule" | "in_results" | "in_complaint" | "in_other"
  | "out_callback" | "out_sales" | "out_reminder" | "out_other" | "wrong_number";
export type CallOutcome = "booked" | "not_booked" | "resolved" | "callback_agreed" | "na";
export interface BinotelCall { generalCallId: string; line: string; direction: CallDirection; disposition: string;
  startedAt: Date; billsec: number; waitsec: number; externalNumber: string; isNewCaller: boolean; whoHungUp: string | null }
export interface Segment { start: number; end: number; speaker: string; text: string }   // seconds
export interface Operator { id: string; name: string; aliases: string[]; role: OperatorRole; active: boolean }
export interface Shift { operatorId: string; weekday: number /*1=Mon..7=Sun*/; start: string /*"09:00"*/; end: string }
export interface ShiftOverride { operatorId: string; date: string /*YYYY-MM-DD Kyiv*/; start: string | null; end: string | null /*null = off*/ }
export interface LineAssignment { line: string; operatorId: string; fromDate: string; toDate: string | null }
```

---

### Task 1: Schema, config and env

**Files:**
- Create: `scripts/migrations/030_call_analytics.sql`, `scripts/run-migration-030.ts`, `src/lib/calls/config.ts`, `src/lib/calls/types.ts`, `src/lib/calls/config.test.ts`

**Interfaces:**
- Produces: tables below; `getCallsConfig(): { lines: string[]; minSeconds: number; retentionDays: number }`; `isAutoPollEnabled(): boolean`.

Tables (all `IF NOT EXISTS`, UUID PKs `gen_random_uuid()`, `created_at/updated_at timestamptz default now()`):
- `call_operators(name, aliases text[], role text check in admin|nurse|other, active bool)`
- `call_line_assignments(line, operator_id fk, from_date date, to_date date null)`
- `call_shifts(operator_id fk, weekday int 1..7, start_time time, end_time time)`; `call_shift_overrides(operator_id fk, date date, start_time time null, end_time time null)`
- `calls(general_call_id text unique, line, direction, disposition, started_at timestamptz, billsec int, waitsec int, external_number, is_new_caller bool, who_hung_up, status text default 'new', attempts int default 0, error text, blob_pathname text, audio_deleted_at timestamptz, operator_id fk null, attribution_method text default 'unknown', manual_operator bool default false, needs_review bool default false, review_reason text, call_type text, graded bool, outcome text, score int, introduced_name bool, heard_name text, missed_intro_by uuid null, red_flag bool default false, verdict text)`; indexes on `(started_at desc)`, `(status)`, `(operator_id, started_at)`.
- `call_transcripts(call_id fk unique, language, channels int, segments jsonb)`
- `call_analyses(call_id fk, is_latest bool, model, prompt_version, result jsonb, input_tokens int, output_tokens int, cost_usd numeric)`; partial unique index `(call_id) where is_latest`.
- `call_criteria(key text unique, title, description, kind text check in checklist|judged|redflag, sort_order int, active bool, weights jsonb /* {CallType: number} */)`
- `call_feedback(call_id fk, target text /* e.g. "criterion:greeting" */, vote smallint check in -1|1, user_name)`
- `call_weekly_briefings(week_start date unique, text, stats jsonb)`
- `call_sync_state(line text pk, last_synced_at timestamptz)`

- [ ] **Step 1: Write failing tests** in `config.test.ts`: `getCallsConfig()` with `BINOTEL_LINES="701, 702"` → `lines` equals `["701","702"]`; with `CALL_MIN_SECONDS` unset → `minSeconds` is `30`; with `CALL_AUDIO_RETENTION_DAYS` unset → `90`. `isAutoPollEnabled()` is `true` only when `VERCEL_ENV==="production"` (assert false for `"preview"` and unset).
- [ ] **Step 2: Run** `npx vitest run src/lib/calls/config.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `config.ts` and `types.ts` (types verbatim above). Write the migration SQL and runner (same structure as `run-migration-029.ts`, printing created tables).
- [ ] **Step 4: Run** the tests (expected PASS), then `npx tsx scripts/run-migration-030.ts`. Expected: prints all 11 `call_*`/`calls` tables.
- [ ] **Step 5:** Add `AI_GATEWAY_API_KEY=` and `CALL_AUDIO_RETENTION_DAYS=90` placeholders to `.env.local` (gitignored, so don't commit them). Commit: `feat(calls): schema, config`.

### Task 2: Binotel client

**Files:** Create `src/lib/calls/binotel.ts`, `src/lib/calls/binotel.test.ts`

**Interfaces:**
- Produces: `mapBinotelCall(raw: Record<string, unknown>, line: string): BinotelCall`; `listCallsForLine(line: string, start: Date, stop: Date): Promise<BinotelCall[]>` (endpoint `stats/list-of-calls-by-internal-number-for-period`, params `internalNumber`, `startTime`, `stopTime` in unix seconds); `getRecordUrl(generalCallId: string): Promise<string>` (endpoint `stats/call-record`, param `generalCallID`, returns `url`). Throws `BinotelError` (with `code`) after 3 failed tries.

- [ ] **Step 1: Write failing tests:** `mapBinotelCall` on fixture `{generalCallID:"123", callType:"1", disposition:"ANSWER", startTime:"1795690002", billsec:"64", waitsec:"5", externalNumber:"0671234567", isNewCall:"1", whoHungUp:"client"}` → `direction:"out"`, `billsec:64`, `startedAt.getTime()===1795690002000`, `isNewCaller:true`. `callType:"0"` → `"in"`. `callDetails` given as an object map or as an array both yield a list (test via an exported `normalizeCallDetails`). With `fetch` mocked to return `{status:"error",code:"104"}` three times, `listCallsForLine` rejects with `BinotelError` and `fetch` is called 3 times.
- [ ] **Step 2: Run** `npx vitest run src/lib/calls/binotel.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Module-level `lastRequestAt` enforces ≥1000 ms spacing; backoff 2 s, 4 s. Tests inject a no-op sleeper via an optional param.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(calls): binotel client`.

### Task 3: Sync (Binotel → `calls`) + admin-editable settings

**Amendment (spec §7.9):** also create `scripts/migrations/031_call_settings.sql` + `scripts/run-migration-031.ts` (single-row table `call_settings(id int primary key default 1 check (id=1), lines text[], min_seconds int, analyze_directions text[], auto_poll bool, audio_retention_days int, updated_at, updated_by)`), and `src/lib/calls/settings.ts` exporting `type CallsSettings = { lines: string[]; minSeconds: number; analyzeDirections: CallDirection[]; autoPoll: boolean; audioRetentionDays: number }`, `getCallsSettings(): Promise<CallsSettings>` (row if present, else defaults from `getCallsConfig()` + `analyzeDirections: ["in"]`, `autoPoll: true`) and `saveCallsSettings(s: CallsSettings, by: string)`. `shouldAnalyze` becomes `shouldAnalyze(c: BinotelCall, s: Pick<CallsSettings,"minSeconds"|"analyzeDirections">): boolean`; `syncLines` uses `getCallsSettings().lines`. Skipped-by-direction rows get `error = 'напрямок вимкнено'` as the skip reason. Extra tests: an `out` call with `billsec:120` and `analyzeDirections:["in"]` → false; same with `["in","out"]` → true; `getCallsSettings()` with no row → `{lines:["701"], minSeconds:30, analyzeDirections:["in"], …}` (mock sql).

**Files:** Create `src/lib/calls/sync.ts`, `src/lib/calls/sync.test.ts`, `src/lib/db/queries/calls.ts` (start it here)

**Interfaces:**
- Consumes: `listCallsForLine` (Task 2), `getCallsConfig` (Task 1).
- Produces: `computeSyncWindow(lastSyncedAt: Date | null, now: Date): { start: Date; stop: Date }`; `shouldAnalyze(c: BinotelCall, minSeconds: number): boolean`; `syncLines(now?: Date): Promise<{ line: string; fetched: number; inserted: number; queued: number }[]>`. Queries: `upsertCall(c: BinotelCall, status: "queued" | "skipped"): Promise<boolean /*inserted*/>`, `getSyncState(line)`, `setSyncState(line, at)`.

Rules: first sync (null) → `start = now − 30 days`. Otherwise `start = lastSyncedAt − 2 h`. Windows longer than 24 h are chunked into 24 h slices. `upsertCall` uses `ON CONFLICT (general_call_id) DO NOTHING`. The cursor is set to `stop` only after every slice for that line succeeded.

- [ ] **Step 1: Write failing tests:** `computeSyncWindow(null, now)` → start is 30 days before `now`. `computeSyncWindow(t, now)` → start is `t − 2h`. `shouldAnalyze` is false for `disposition:"CANCEL"`, false for `billsec:29` with min 30, true for `billsec:30`. `syncLines` with mocked `listCallsForLine` throwing on the 2nd slice → `setSyncState` is not called for that line (mock the queries module).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS. Then a smoke run: `npx tsx -e "import('./src/lib/calls/sync').then(m=>m.syncLines())"` (with env loaded via `dotenv -e .env.local` or the runner pattern). Expected: line 701, `fetched` > 0, rows in `calls`.
- [ ] **Step 5: Commit** `feat(calls): binotel sync into calls table`.

### Task 4: Operator attribution

**Files:** Create `src/lib/calls/attribution.ts`, `src/lib/calls/attribution.test.ts`

**Interfaces:**
- Produces:
  - `matchAlias(heardName: string | null, operators: Operator[]): Operator | null`. Case-insensitive, trims, compares the first word against `name` and `aliases`, normalises `і/и`, `ї/и`, `є/е`, `ё/е`.
  - `shiftCandidatesAt(at: Date, shifts: Shift[], overrides: ShiftOverride[]): string[]`. Returns operator ids. Evaluated in Europe/Kyiv; an override for that date replaces the weekday shift (`start=null` means off).
  - `resolveOperator(input: { manualOperatorId: string | null; line: string; at: Date; heardName: string | null; speakerIsAdmin: boolean; operators: Operator[]; assignments: LineAssignment[]; shifts: Shift[]; overrides: ShiftOverride[] }): { operatorId: string | null; method: AttributionMethod; needsReview: boolean; reviewReason: string | null; missedIntroBy: string | null }`

Algorithm (spec §7.2), first hit wins:
1. manual → method `manual`.
2. active line assignment covering the Kyiv date → `line`.
3. greeting alias match → `greeting`. If shift candidates are non-empty and don't include that operator → `needsReview`, reason `"greeting≠schedule"`.
4. no name said:
   - `speakerIsAdmin === false` → `unknown`, needsReview, reason `"non-admin speaker"`.
   - exactly one admin-role candidate and no nurse candidate → `schedule`, `missedIntroBy = that id`.
   - otherwise → `unknown`, needsReview, reason `"ambiguous shift"`, `missedIntroBy = null`.

Also set `missedIntroBy` when the method is `line` and no name was said.

- [ ] **Step 1: Write failing tests:**
  - `matchAlias("Іра", [{name:"Ірина", aliases:["Іра","Ира"]}])` → Ірина; `matchAlias("ирина")` → Ірина; `matchAlias("Олена")` → null.
  - shift Mon 09:00–18:00. A call at `2026-11-30T16:50:00Z` (18:50 Kyiv) → `[]`. `2026-11-30T07:30:00Z` → `[id]`.
  - DST: a call at `2026-03-29T06:30:00Z` (09:30 Kyiv, EEST) with a Sunday 09:00–18:00 shift → `[id]`.
  - Override with `start=null` on that date → `[]`.
  - `resolveOperator`: greeting beats schedule; greeting ≠ schedule → `needsReview` true; no name + `speakerIsAdmin:false` → `unknown`, `missedIntroBy` null; no name + one admin on shift → `schedule`, `missedIntroBy` = that admin; two admins on shift → `unknown`, `"ambiguous shift"`; admin + nurse on shift → `unknown`; manual wins over everything.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Kyiv local date/time via `Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", … })`. No new date library.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(calls): operator attribution chain`.

### Task 5: Transcription and AI analysis

**Files:** Create `transcribe.ts`, `transcribe.test.ts`, `clinic-facts.ts`, `criteria.ts`, `analysis-schema.ts`, `analyze.ts`, `analyze.test.ts`, `scoring.ts`, `scoring.test.ts` (all in `src/lib/calls/`)

**Interfaces:**
- `transcribeAudio(audio: Blob | ArrayBuffer, filename: string): Promise<{ language: string; channels: number; segments: Segment[] }>`. ElevenLabs `POST https://api.elevenlabs.io/v1/speech-to-text` (header `xi-api-key`), multipart with `model_id` (latest Scribe; check the ElevenLabs docs via context7), word timestamps, `diarize=true`, and `use_multi_channel=true`. If the API rejects multi-channel for mono audio, retry once without it. Before choosing defaults, verify against one real 701 recording whether the files are stereo.
- `parseScribeResponse(json: unknown): { language; channels; segments: Segment[] }`. Groups consecutive words of the same speaker (`channel_index` → `"ch0"`/`"ch1"` when multichannel, else `speaker_id`) into segments. Empty words → `segments: []`.
- `loadClinicFacts(): Promise<string>`. Compact text of visible doctors (`name_uk`, `role_uk`, `specialties_uk`), services, and `price_items` (`name_uk`, `price`, `currency`, only `is_visible`). Cached per process for 10 min.
- `DEFAULT_CRITERIA` holds the 8 criteria of spec §7.4 with keys `greeting, needs, matching, recap, value, objections, next_step, safety`. `greeting`/`needs`/`matching`/`recap` are `checklist` with sub-steps; `value`/`objections`/`next_step` are `judged`; `safety` is `redflag`. Default weights: every gradable type uses greeting 15, needs 15, matching 15, recap 15, value 15, objections 15, next_step 10. `in_reschedule`/`in_results`/`in_complaint`: value 0, matching 10, needs 20, recap 20. `loadCriteria(): Promise<CriterionDef[]>` reads `call_criteria` and seeds the defaults if the table is empty.
- `CallAnalysisSchema` (zod) fields:
  - `operatorSpeaker` (string), `speakerIsAdmin` (bool), `heardOperatorName` (string|null), `introducedName` (bool)
  - `callType` (CallType), `graded` (bool), `outcome` (CallOutcome), `verdict` (string ≤ 2 sentences)
  - `patient {intent, readiness: hot|warm|cold, returning: bool|null}`
  - `turningPoint {at: number, quote, whyItMattered, betterPhrase} | null`
  - `refusalReason {category: price|time|thinking|wrong_service|competitor|no_need|other, detail} | null`
  - `objections[] {category, patientAt, operatorAt|null, handled: bool, quality: 0-100, betterAnswer}`
  - `missedRevenue[] {kind: upsell|cross_sell|package|slot_not_offered|no_next_step, detail, suggestion}`
  - `improvements[] (max 3) {issue, phrase, impact: high|medium|low}`, `strengths[] (max 2)`
  - `criteria[] {key, score: 0-100|null, steps?: {label, done: bool|null}[], evidence: number[] /*segment indices*/, comment}`
  - `redFlags[] {kind, at, detail}`
  - `facts[] {claim, at, status: correct|wrong|unverified, note}`
- `buildAnalysisPrompt(args: { segments: Segment[]; facts: string; criteria: CriterionDef[]; meta: { direction; startedAt; billsec; isNewCaller } }): { system: string; prompt: string }`. The system prompt states the coach role, Genevity tone, the rule "steps that don't fit this call are null, not 0", Ukrainian output, and that segments are referenced by index and `[mm:ss]`.
- `analyzeTranscript(...)`: `Promise<{ result: CallAnalysis; usage: { input: number; output: number }; model: string; promptVersion: string }>`. Uses AI SDK v6 structured output (check `node_modules/ai/docs` for the current `generateText` + `Output.object` API) with model `"anthropic/claude-sonnet-5-5"`. `PROMPT_VERSION = "2026-11-26.1"`.
- `computeScore(criteria: { key: string; score: number | null }[], weights: Record<string, number>, redFlag: boolean): number | null`. Weighted mean over non-null criteria with weight > 0, renormalised. `null` if nothing is gradable. Red flag caps at 40.
- `isConversionEligible(t: CallType): boolean`. True for `in_booking`, `in_price`, `in_consultation`, `out_callback`, `out_sales`.

- [ ] **Step 1: Write failing tests:**
  - `parseScribeResponse` with a 2-channel fixture (words with `channel_index` 0/1, interleaved) → segments alternate speakers `ch0`/`ch1` with correct `start`/`end`. Empty `words` → `[]`.
  - `computeScore([{key:"a",score:100},{key:"b",score:null},{key:"c",score:50}], {a:20,b:30,c:20}, false)` → `75`. Same with `redFlag:true` → `40`. All null → `null`.
  - `isConversionEligible("out_reminder")` → false; `"in_price"` → true.
  - `buildAnalysisPrompt` output contains the clinic facts string, every active criterion key, and the line `[00:23]` for a segment starting at 23 s.
  - `CallAnalysisSchema.safeParse` rejects `improvements` of length 4.
- [ ] **Step 2: Run** `npx vitest run src/lib/calls`. Expected: new tests FAIL.
- [ ] **Step 3: Implement** all modules.
- [ ] **Step 4: Run.** Expected: PASS. Then a manual smoke script `scripts/calls-smoke.ts`: take one real queued call, fetch the record, transcribe, analyse, and print the verdict and score. Don't write to the DB. Check that the transcript is coherent Ukrainian/Russian, the verdict is specific, and the turning point quotes real text.
- [ ] **Step 5: Commit** `feat(calls): transcription, analysis schema, scoring`.

### Task 6: Pipeline, crons and red-flag notify

**Files:** Create `pipeline.ts`, `pipeline.test.ts`, `notify.ts`, `retention.ts`, `briefing.ts`, `src/app/api/cron/calls-sync/route.ts`, `src/app/api/cron/calls-daily/route.ts`. Modify `vercel.json` (crons), `src/lib/db/queries/calls.ts`.

**Interfaces:**
- Queries:
  - `claimNextCall(): Promise<CallRow | null>`: `UPDATE calls SET status='transcribing', attempts=attempts+1 WHERE id = (SELECT id FROM calls WHERE status='queued' AND attempts < 3 ORDER BY started_at DESC LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`.
  - `saveTranscript`, `saveAnalysis(callId, a)` (sets the previous `is_latest=false` in the same transaction).
  - `finishCall(callId, fields)`, `failCall(callId, error)` (status `queued` if attempts < 3, else `failed`).
  - `requeueCalls(filter: { ids?: string[]; from?: Date; to?: Date })`: status `queued`, attempts 0.
  - `loadAttributionContext()`.
- `processCall(call: CallRow): Promise<"done" | "skipped" | "failed">`. Steps:
  1. If no `blob_pathname`: `getRecordUrl` → fetch mp3 → `put("calls/<general_call_id>.mp3", …, { access: "private" })`.
  2. If no transcript: transcribe and save. Empty segments → `skipped`, reason "порожній запис".
  3. Status `analyzing` → `analyzeTranscript` → save the analysis.
  4. Status `done`: `resolveOperator` (keep `operator_id` if `manual_operator`), `computeScore` with weights for `callType` (null if `!graded`), denormalise `call_type, graded, missed_intro_by, outcome, score, introduced_name, heard_name, red_flag, verdict, needs_review, review_reason`.
  5. Red flag on first analysis → `notifyRedFlag(callId)`.

  Any throw → `failCall`.
- `processQueue(limit: number, deadlineMs: number): Promise<{ processed: number; failed: number }>`: stops early when there's less than 90 s before the deadline.
- `notifyRedFlag(callId: string)`: `sendTelegram({ text: "⚠️ Червоний прапорець у дзвінку: <a href=\"https://admin.genevity.com.ua/calls/<id>\">відкрити</a>" })`. Link only. Use the host the admin rewrite expects (check `src/proxy.ts` for whether `/calls/*` on the `admin.` host maps to `/admin/calls/*`); fall back to `https://genevity.com.ua/admin/calls/<id>`.
- `purgeOldAudio(now: Date)`: `del()` blobs where `started_at < now − retentionDays` and `audio_deleted_at IS NULL`; set `audio_deleted_at`.
- `generateWeeklyBriefing(weekStart: Date)`: aggregates the previous Mon–Sun (Kyiv) via `metrics.ts` (Task 7 provides `getOverview`; if Task 7 isn't done yet, implement briefing after it), asks the LLM for a 3–5 sentence Ukrainian briefing with one action per operator, and upserts `call_weekly_briefings`.
- Cron `calls-sync` (`*/10 * * * *`, `export const maxDuration = 300`): `CRON_SECRET` bearer check (same as `refresh-reviews`). If `!isAutoPollEnabled()`, return `{ skipped: "not production" }`; if `!(await getCallsSettings()).autoPoll`, return `{ skipped: "disabled in settings" }`. Retention uses `settings.audioRetentionDays`. Otherwise `syncLines()` then `processQueue(5, start + 280_000)`.
- Cron `calls-daily` (`0 3 * * *`): `purgeOldAudio`; on Mondays (Kyiv) `generateWeeklyBriefing`.

- [ ] **Step 1: Write failing tests** (mock queries, binotel, transcribe, analyze, blob):
  - Happy path → `finishCall` is called with `score` computed and the method from `resolveOperator`.
  - `transcribe` returns `[]` → `skipped`, `analyzeTranscript` not called.
  - `analyzeTranscript` throws → `failCall` called, result `"failed"`.
  - `manual_operator:true` → the `operator_id` passed to `finishCall` is unchanged.
  - `out_reminder` with `graded:false` → `score` is null.
  - Red flag → `notifyRedFlag` called once, with a text containing no `quote` or phone.
  - The `claimNextCall` SQL string contains `FOR UPDATE SKIP LOCKED` (assert on the query text via the mocked `sql`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Check the Vercel plan (`vercel project ls` / dashboard). If the plan disallows a 10-minute cron, use the tightest allowed cadence and note it in the commit message.
- [ ] **Step 4: Run** the tests (expected PASS). Then a local run: `curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/calls-sync` → `{skipped:"not production"}`. A manual `processQueue(2, …)` via tsx → 2 calls `done` in the DB.
- [ ] **Step 5: Commit** `feat(calls): processing pipeline, crons, red-flag alert`.

### Task 7: Metrics

**Files:** Create `src/lib/calls/metrics.ts`, `src/lib/calls/metrics.test.ts`; extend `src/lib/db/queries/calls.ts`

**Interfaces:**
- `periodRange(kind: "week" | "month" | "custom", now: Date, from?: string, to?: string): { from: Date; to: Date; prevFrom: Date; prevTo: Date }`. Kyiv-aligned; a week runs Mon 00:00 to next Mon 00:00 Kyiv.
- `getOverview(r): Promise<{ answered; analysed; conversion: { all: number|null; in: number|null; out: number|null }; callbackRate; avgScore; missed; prev: same-shape; operators: OperatorSummary[]; refusalReasons: { category; count; callIds: string[] }[]; objections: { category; count; handledPct; callIds }[]; best: CallListItem[]; worst: CallListItem[]; unnamedUnknown: number; briefing: string | null }>`
- `getOperatorProfile(operatorId, r)`: summary, `trend[]` (weekly avg score and conversion), `criteria[]` (operator avg vs team avg per key), `habits[]` (top 3 most frequent improvement issues, each with up to 3 example call ids), `calls`.
- `getIntroCompliance(operatorId | null, r): { date: string; operatorId: string; calls: number; introduced: number }[]`. Per Kyiv working day. A missed intro counts against `missedIntroBy`. Read from `calls.missed_intro_by` (set by the pipeline from `resolveOperator`).
- Conversion = `booked / eligible` where eligible = `isConversionEligible(call_type) && graded`, aggregates over `status='done'` only, individual stats exclude `attribution_method='unknown'`.

- [ ] **Step 1: Write failing tests** for the pure helpers (`periodRange`, and a `summariseConversion(rows)` helper used by the SQL layer):
  - Rows `[in_booking booked, in_price not_booked, out_reminder na, in_reschedule resolved]` → `all: 0.5`. No eligible rows → `null`.
  - `periodRange("week", Wed 2026-11-25 12:00 Kyiv)` → from Mon 2026-11-23 00:00 Kyiv (`2026-11-22T22:00:00Z`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** SQL aggregates in `queries/calls.ts`; pure shaping in `metrics.ts`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(calls): metrics and aggregates`.

### Task 8: Admin section, shared pieces, server actions and the `callcenter` role

**Amendment (spec §7.9):** add role `callcenter` (UI label "Адміністратор колл-центру"):
- `src/lib/auth/roles.ts`: `Role` gains `"callcenter"` (ROLE_LEVEL 0, not a full role). `canAccessPath("callcenter", p)` allows `/admin/login`, `/admin/logout`, `/admin/calls` and `/admin/calls/**`, `/api/admin/calls/**`; the same path-hygiene rejections (`..`, `//`, `\`, `%`) apply. `frontdesk` behaviour unchanged.
- `src/proxy.ts` `roleGate`: for `callcenter`, allow non-GET methods and server actions (`next-action`) only when the effective path is within `/admin/calls` (actions post to the page path) or `/admin/logout`; otherwise unchanged deny. Server actions still enforce role themselves.
- Login lands a `callcenter` user on `/admin/calls` (find where `frontdesk` is redirected to `/scan` after login and mirror it). Sidebar shows only the Дзвінки item for this role (`minRole` can't express this; add an explicit `roles` allow-list on the item or a special case, following existing code).
- Super → Users: `callcenter` selectable (`users-panel.tsx` both selects; `_actions/super.ts` role allow-lists at lines ~31 and ~90).
- Every calls action/route uses one guard `requireCallsAccess()` (roles `admin` | `callcenter`) instead of `requireAdmin()`. Add a "Налаштування пайплайну" form in Task 9 settings backed by a new action `saveCallsSettingsAction(input)` (zod: lines = non-empty list of digit strings; minSeconds 0–600; analyzeDirections ⊆ {in,out}, non-empty; retention 7–3650).
- Tests: extend `src/lib/auth/roles.test.ts`: `canAccessPath("callcenter","/admin/calls/list")` true, `("callcenter","/admin/services")` false, `("callcenter","/admin/calls/../services")` false, `("callcenter","/api/admin/calls/x/audio")` true, `("callcenter","/api/admin/forms")` false; existing frontdesk tests still pass. Action test: `setCallOperator` as `callcenter` succeeds, as `marketing` rejects.
- `voteOnJudgement` upserts on `(call_id, target, user_name)`; add that unique index in migration 031 (from Task 1 review).

**Files:** Create `src/app/(admin)/admin/calls/layout.tsx`, `src/app/(admin)/admin/_actions/calls.ts`, `src/app/(admin)/admin/_actions/calls.test.ts`, `src/app/api/admin/calls/[id]/audio/route.ts`, `src/app/api/admin/calls/export/route.ts`. Modify `_components/admin-sidebar.tsx` (new item `{ key: "calls", href: "/admin/calls", icon: PhoneCall, minRole: "admin" }` in its own section `sectionKey: "calls"` above "website") and `_i18n/strings.ts`.

**Interfaces:**
- Actions (each starts with `requireAdmin()` like `_actions/loyalty.ts` and logs via `logChange`):
  - `syncNow(): Promise<{ ok: boolean; inserted: number; error?: string }>`: runs `syncLines()` then `processQueue(3, …)`.
  - `reanalyze(input: { callId?: string; from?: string; to?: string })`.
  - `setCallOperator(callId, operatorId | null)`: sets `manual_operator=true`, method `manual`, clears `needs_review`.
  - `confirmReview(callId)`, `voteOnJudgement(callId, target, vote: 1 | -1)`.
  - `saveOperator(input)`, `archiveOperator(id)`, `saveLineAssignment`, `deleteLineAssignment`, `saveShift`, `deleteShift`, `saveShiftOverride`, `deleteShiftOverride`, `saveCriterion(input)`.
  - Validate inputs with zod; aliases are split on commas and trimmed.
- Audio route: session with role `admin`|`callcenter`, else 403. Look up the call's `general_call_id`, call `getRecordUrl()`, fetch it server-side and stream it back with `Content-Type: audio/mpeg`; forward the client's `Range` header and the upstream status/`Content-Range`/`Content-Length`/`Accept-Ranges` so seeking works. If Binotel no longer has the record → 410.
- CSV route: admin only. Columns: date (Kyiv), direction, operator, attribution method, type, outcome, score, introduced name, verdict, phone.
- `layout.tsx`: admin guard (copy `loyalty/layout.tsx`) plus a sub-nav: Огляд `/admin/calls`, Дзвінки `/admin/calls/list`, Налаштування `/admin/calls/settings`, and a "Синхронізувати зараз" button.

- [ ] **Step 1: Write failing tests** in `calls.test.ts` (mock `requireSession` like `loyalty.test.ts` does): `setCallOperator` as role `marketing` rejects "Forbidden"; as `admin` it calls the query with `manual_operator: true`; `saveOperator({aliases:"Іра, Ира ,"})` stores `["Іра","Ира"]`.
- [ ] **Step 2: Run** `npx vitest run "src/app/(admin)/admin/_actions/calls.test.ts"`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS. Then `npm run lint` with no new errors. Log in as a `marketing` user → `/admin/calls` redirects to the dashboard and `/api/admin/calls/<id>/audio` returns 403. Log in as a `callcenter` test user (name it `TEST callcenter`, delete afterwards) → lands on `/admin/calls`, can open settings and change an operator, gets 403/redirect on `/admin/services`.
- [ ] **Step 5: Commit** `feat(calls): admin section shell, actions, audio and CSV routes`.

### Task 9: Screens

**Files:** Create `calls/page.tsx`, `calls/list/page.tsx`, `calls/[id]/page.tsx`, `calls/operators/[id]/page.tsx`, `calls/settings/page.tsx`, `calls/_components/*`

Use the `frontend-design` skill for this task. Server components fetch via `metrics.ts`/queries. Client components only for the player, filters and forms. Hierarchy rules (spec §7.6): one primary insight per card, conclusion text before numbers, details in collapsibles, colour only for meaning (good ≥75 green, 50–74 amber, <50 red), Cormorant for page headings, Montserrat body. Charts: plain inline SVG components (no new chart dependency). Attribution badge text: `за голосом` / `за графіком` / `за лінією` / `вручну` / `не визначено`.

Screens and what each must show, top to bottom:
1. **Огляд** (`/admin/calls`): period switch (тиждень default / місяць / свій); AI briefing card; KPI row (відповіли, конверсія з Δ vs previous, середня оцінка, пропущені) with deltas; Ірина vs Софія comparison card (конверсія, оцінка, % представилась, головна слабкість); "Чому не записались" (refusal reasons with counts, linking to filtered list); "Заперечення" (count, % відпрацьовано); best and worst calls; a small line "N дзвінків без імені — оператор невідомий" linking to the review queue.
2. **Дзвінки** (`/admin/calls/list`): filters in the URL query (period, operator, type, outcome, score from–to, red flag, needs review); rows: time, direction icon, operator + badge, type, outcome pill, score bar, one-line verdict; CSV button; pagination of 50.
3. **Дзвінок** (`/admin/calls/[id]`): header (score, verdict, outcome, operator select → `setCallOperator`, re-analyse); "Переломний момент" card (quote with timestamp, why it mattered, better phrase); "Що покращити" (≤3, with phrases) and "Що вийшло добре"; player + transcript (click `[mm:ss]` to seek, operator/patient colours, active segment highlight); collapsed: criteria with steps and evidence links, objections, missed revenue, facts check, technical (model, tokens, cost, attribution method, review reason). 👍/👎 on criteria and objections → `voteOnJudgement`. Audio no longer available in Binotel (410) → "Запис більше недоступний у Binotel".
4. **Оператор** (`/admin/calls/operators/[id]`): coaching plan (habits with example calls); trend chart (weekly score and conversion); intro-compliance calendar (one cell per working day, coloured by % introduced, tooltip "12 з 14"); criteria vs team average; their calls list.
5. **Налаштування** (`/admin/calls/settings`): tabs: Оператори (name, aliases, role) · Графік (weekly grid per operator + overrides by date) · Лінії · Пайплайн (lines, min seconds, incoming/outgoing, auto-poll → `saveCallsSettingsAction`) · Критерії (title, description, kind, weights per call type; editing shows "Переаналізувати за період" hint) · На перевірку (needs_review queue with one-click confirm or reassign).

- [ ] **Step 1:** Build Огляд and Дзвінки against real synced data. Verify in the browser (`npm run dev`, log in as admin): the numbers match a manual SQL count for the same week.
- [ ] **Step 2:** Build the Дзвінок page. Verify: clicking a timestamp seeks the audio; changing the operator persists and survives `reanalyze`.
- [ ] **Step 3:** Build Оператор. Verify: the compliance calendar for a day matches `getIntroCompliance` output.
- [ ] **Step 4:** Build Налаштування. Seed Ірина (aliases Іра, Ира, Ирина), Софія (Соня, София), and the nurse (role `nurse`) via the UI. Run `reanalyze` for the last 7 days. Verify attribution badges appear.
- [ ] **Step 5:** `npm run build`. Expected: success. Commit `feat(calls): overview, list, call, operator and settings screens`.

### Task 10: Ship

- [ ] **Step 1:** Add env vars to Vercel (production and preview): `BINOTEL_API_KEY`, `BINOTEL_API_SECRET`, `BINOTEL_LINES=701`, `CALL_MIN_SECONDS=30`, `ELEVENLABS_API_KEY`, `CALL_AUDIO_RETENTION_DAYS=90`. Reuse the existing production `CRON_SECRET` if one is set (`vercel env ls`). Values come from `.env.local`; never echo them.
- [ ] **Step 2:** Run migration 030 against the (shared) production DB, `npx tsx scripts/run-migration-030.ts`. Expected: tables listed.
- [ ] **Step 3:** **Ask Roman for confirmation**, then cherry-pick the call-analytics commits onto `feat/call-analytics` cut from `origin/main`, `npm run build`, `gh pr create --base main`. After merging, check on `admin.genevity.com.ua/calls`: the first cron run (≤10 min) inserts calls and the 30-day backfill progresses at 5 calls per run.
- [ ] **Step 4:** Save a memory file `project_call_analytics.md` (Binotel shared account, line 701, polling not webhook, prod-only cron) and add it to the MEMORY.md index.
