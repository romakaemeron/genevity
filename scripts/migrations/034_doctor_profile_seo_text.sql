-- Doctor pages (Оптимізація сторінок лікарів) + service SEO text (task 3).
--
-- doctors.consultation_price  — first-consultation price in UAH, rendered as
--   "Консультація від N грн" next to the booking button. NULL hides it.
-- doctors.work_history        — chronology of workplaces:
--   [{ "period": "2013–2020", "place_uk|ru|en": "...", "role_uk|ru|en": "..." }]
--   (education already lives in doctors.education with the same per-locale shape).
-- services.seo_text_*          — long-form SEO copy the agency supplies per
--   service; rendered as its own block (`seoText`) so it never mixes with the
--   clinic's editorial sections. Light markdown: ## / ### headings, "- " lists,
--   blank-line paragraphs, **bold**, [links](url).
ALTER TABLE doctors ADD COLUMN IF NOT EXISTS consultation_price INTEGER;
ALTER TABLE doctors ADD COLUMN IF NOT EXISTS work_history JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE services ADD COLUMN IF NOT EXISTS seo_text_heading_uk TEXT;
ALTER TABLE services ADD COLUMN IF NOT EXISTS seo_text_heading_ru TEXT;
ALTER TABLE services ADD COLUMN IF NOT EXISTS seo_text_heading_en TEXT;
ALTER TABLE services ADD COLUMN IF NOT EXISTS seo_text_uk TEXT;
ALTER TABLE services ADD COLUMN IF NOT EXISTS seo_text_ru TEXT;
ALTER TABLE services ADD COLUMN IF NOT EXISTS seo_text_en TEXT;
