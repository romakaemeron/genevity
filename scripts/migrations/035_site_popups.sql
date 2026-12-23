-- Site-wide promo pop-ups (gift certificates, seasonal offers). Idempotent.
-- Desktop renders a centred dialog, mobile a bottom drawer (vaul). At most one
-- pop-up shows per visit: the first published one, in sort order, that the
-- visitor has not dismissed recently.
CREATE TABLE IF NOT EXISTS site_popups (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Admin-only label, never rendered.
  name               TEXT NOT NULL DEFAULT '',
  eyebrow_uk         TEXT NOT NULL DEFAULT '',
  eyebrow_ru         TEXT NOT NULL DEFAULT '',
  eyebrow_en         TEXT NOT NULL DEFAULT '',
  title_uk           TEXT NOT NULL DEFAULT '',
  title_ru           TEXT NOT NULL DEFAULT '',
  title_en           TEXT NOT NULL DEFAULT '',
  text_uk            TEXT NOT NULL DEFAULT '',
  text_ru            TEXT NOT NULL DEFAULT '',
  text_en            TEXT NOT NULL DEFAULT '',
  -- Shorter copy for the mobile drawer; blank = reuse text_*.
  text_mobile_uk     TEXT NOT NULL DEFAULT '',
  text_mobile_ru     TEXT NOT NULL DEFAULT '',
  text_mobile_en     TEXT NOT NULL DEFAULT '',
  -- One chip per line ("3 000 грн").
  chips_uk           TEXT NOT NULL DEFAULT '',
  chips_ru           TEXT NOT NULL DEFAULT '',
  chips_en           TEXT NOT NULL DEFAULT '',
  cta_label_uk       TEXT NOT NULL DEFAULT '',
  cta_label_ru       TEXT NOT NULL DEFAULT '',
  cta_label_en       TEXT NOT NULL DEFAULT '',
  -- Internal link; blank = the button opens the booking form.
  cta_href           TEXT NOT NULL DEFAULT '',
  -- Pre-filled "interest" in that booking form; blank = the title.
  interest_uk        TEXT NOT NULL DEFAULT '',
  interest_ru        TEXT NOT NULL DEFAULT '',
  interest_en        TEXT NOT NULL DEFAULT '',
  -- Second button with the clinic phone from site settings.
  show_phone         BOOLEAN NOT NULL DEFAULT true,
  image_url          TEXT,
  image_focal_point  TEXT NOT NULL DEFAULT '50% 50%',
  -- Optional separate crop for the mobile drawer header.
  image_mobile_url   TEXT,
  image_mobile_focal_point TEXT NOT NULL DEFAULT '50% 50%',
  delay_seconds      INTEGER NOT NULL DEFAULT 6,
  -- Days before a dismissed pop-up may show again to the same visitor.
  snooze_days        INTEGER NOT NULL DEFAULT 3,
  valid_from         DATE,
  valid_until        DATE,
  sort_order         INTEGER NOT NULL DEFAULT 0,
  is_published       BOOLEAN NOT NULL DEFAULT true,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
