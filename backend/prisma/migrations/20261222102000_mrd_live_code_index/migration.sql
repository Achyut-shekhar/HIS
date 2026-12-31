-- Slice 26: the live-code index of the coded diagnoses written in the form the database stores (so the Prisma schema matches it exactly).
DROP INDEX "mrd_chart_diagnosis_live_code";
CREATE UNIQUE INDEX "mrd_chart_diagnosis_live_code" ON "mrd_chart_diagnosis"("chart_id", "icd10_code") WHERE ((superseded_at IS NULL) AND (((role)::text = 'PRINCIPAL'::text) OR ((role)::text = 'SECONDARY'::text)));
