-- Call analytics: admin-editable settings (single row) + review follow-ups. Idempotent.
CREATE TABLE IF NOT EXISTS call_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  lines text[] NOT NULL DEFAULT '{}',
  min_seconds int NOT NULL DEFAULT 30,
  analyze_directions text[] NOT NULL DEFAULT '{in}',
  auto_poll boolean NOT NULL DEFAULT true,
  audio_retention_days int NOT NULL DEFAULT 90,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);
CREATE UNIQUE INDEX IF NOT EXISTS call_feedback_unique_vote ON call_feedback (call_id, target, user_name);
CREATE INDEX IF NOT EXISTS call_analyses_call_id_idx ON call_analyses (call_id);
