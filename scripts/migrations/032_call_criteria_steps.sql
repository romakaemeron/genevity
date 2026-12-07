-- Call analytics: admin-editable checklist steps per criterion (spec §7.4). NULL = use the code defaults. Idempotent.
ALTER TABLE call_criteria ADD COLUMN IF NOT EXISTS steps jsonb;
