-- =====================================================================
-- Add optional relative_phone and email columns to patient, with CHECK
-- constraints and his_app column-level UPDATE grants (no his_report grant).
-- =====================================================================

ALTER TABLE "patient"
  ADD COLUMN "relative_phone" CHAR(10),
  ADD COLUMN "email" VARCHAR(254);

ALTER TABLE "patient"
  ADD CONSTRAINT "patient_relative_phone_shape" CHECK ("relative_phone" IS NULL OR "relative_phone" ~ '^[6-9][0-9]{9}$'),
  ADD CONSTRAINT "patient_email_shape" CHECK (
    "email" IS NULL OR (
      his_is_clean_text("email")
      AND char_length("email") <= 254
      AND "email" = lower("email")
      AND "email" ~ '^[^ @]+@[^ @]+\.[^ @]+$'
    )
  );

GRANT UPDATE ("relative_phone", "email") ON "patient" TO his_app;
