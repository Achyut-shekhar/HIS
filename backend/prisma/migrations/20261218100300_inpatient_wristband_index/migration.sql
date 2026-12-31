-- The one-FIRST-print index, written in the form PostgreSQL prints for a varchar column (the drift check compares the printed form).
DROP INDEX "wristband_print_one_first";
CREATE UNIQUE INDEX "wristband_print_one_first" ON "wristband_print"("admission_id") WHERE ((kind)::text = 'FIRST'::text);
