-- Slice 22 (O7): the live-serial unique index written as Prisma writes it, so db:check sees no drift (fix forward of 20261219221000).
DROP INDEX "ot_item_use_serial_live";
CREATE UNIQUE INDEX "ot_item_use_serial_live" ON "ot_item_use"("item_id", "serial_no") WHERE (serial_no IS NOT NULL AND status = 'ACTIVE');
