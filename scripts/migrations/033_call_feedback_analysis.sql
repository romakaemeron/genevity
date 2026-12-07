-- Call analytics: tie each 👍/👎 to the analysis it judged (a re-analysis produces new judgements).
-- Additive and idempotent. Earlier votes keep analysis_id NULL (NULLs never conflict in the new index).
ALTER TABLE call_feedback ADD COLUMN IF NOT EXISTS analysis_id uuid REFERENCES call_analyses(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS call_feedback_unique_vote_analysis
  ON call_feedback (call_id, analysis_id, target, user_name);
DROP INDEX IF EXISTS call_feedback_unique_vote;
