-- Slice 22 (O7): the live-serial index by cancelled_at (a predicate Prisma reads back as it wrote it), fix forward of 20261219222000.
DROP INDEX "ot_item_use_serial_live";
CREATE UNIQUE INDEX "ot_item_use_serial_live" ON "ot_item_use"("item_id", "serial_no") WHERE (serial_no IS NOT NULL AND cancelled_at IS NULL);
