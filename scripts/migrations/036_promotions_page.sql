-- /promotions page: the pop-up's extra fields on offers, plus a homepage switch. Idempotent.
ALTER TABLE promotions
  -- One chip per line ("30–40 хв").
  ADD COLUMN IF NOT EXISTS chips_uk     TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS chips_ru     TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS chips_en     TEXT NOT NULL DEFAULT '',
  -- Pre-filled "interest" in the booking form; blank = the title.
  ADD COLUMN IF NOT EXISTS interest_uk  TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS interest_ru  TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS interest_en  TEXT NOT NULL DEFAULT '',
  -- Every published offer is on /promotions; this one also puts it on the homepage.
  ADD COLUMN IF NOT EXISTS show_on_home BOOLEAN NOT NULL DEFAULT true;
