-- Call analytics (Binotel -> transcripts -> AI analysis). Idempotent.
CREATE TABLE IF NOT EXISTS call_operators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  aliases text[] NOT NULL DEFAULT '{}',
  role text NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','nurse','other')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS call_line_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line text NOT NULL,
  operator_id uuid NOT NULL REFERENCES call_operators(id) ON DELETE CASCADE,
  from_date date NOT NULL,
  to_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS call_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES call_operators(id) ON DELETE CASCADE,
  weekday int NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time time NOT NULL,
  end_time time NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS call_shift_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES call_operators(id) ON DELETE CASCADE,
  date date NOT NULL,
  start_time time,
  end_time time,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  general_call_id text NOT NULL UNIQUE,
  line text NOT NULL,
  direction text NOT NULL,
  disposition text NOT NULL,
  started_at timestamptz NOT NULL,
  billsec int NOT NULL DEFAULT 0,
  waitsec int NOT NULL DEFAULT 0,
  external_number text,
  is_new_caller boolean NOT NULL DEFAULT false,
  who_hung_up text,
  status text NOT NULL DEFAULT 'new',
  attempts int NOT NULL DEFAULT 0,
  error text,
  blob_pathname text,
  audio_deleted_at timestamptz,
  operator_id uuid REFERENCES call_operators(id) ON DELETE SET NULL,
  attribution_method text NOT NULL DEFAULT 'unknown',
  manual_operator boolean NOT NULL DEFAULT false,
  needs_review boolean NOT NULL DEFAULT false,
  review_reason text,
  call_type text,
  graded boolean,
  outcome text,
  score int,
  introduced_name boolean,
  heard_name text,
  missed_intro_by uuid,
  red_flag boolean NOT NULL DEFAULT false,
  verdict text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS calls_started_at_idx ON calls (started_at DESC);
CREATE INDEX IF NOT EXISTS calls_status_idx ON calls (status);
CREATE INDEX IF NOT EXISTS calls_operator_started_idx ON calls (operator_id, started_at);

CREATE TABLE IF NOT EXISTS call_transcripts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL UNIQUE REFERENCES calls(id) ON DELETE CASCADE,
  language text,
  channels int,
  segments jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS call_analyses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  is_latest boolean NOT NULL DEFAULT true,
  model text,
  prompt_version text,
  result jsonb,
  input_tokens int,
  output_tokens int,
  cost_usd numeric,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS call_analyses_latest_uidx ON call_analyses (call_id) WHERE is_latest;

CREATE TABLE IF NOT EXISTS call_criteria (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  title text NOT NULL,
  description text,
  kind text NOT NULL CHECK (kind IN ('checklist','judged','redflag')),
  sort_order int NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  weights jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS call_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  target text NOT NULL,
  vote smallint NOT NULL CHECK (vote IN (-1, 1)),
  user_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS call_weekly_briefings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start date NOT NULL UNIQUE,
  text text NOT NULL,
  stats jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS call_sync_state (
  line text PRIMARY KEY,
  last_synced_at timestamptz
);
