-- Slice 29 (E12), part 3: the new reasons of a stock movement. ALTER TYPE ... ADD VALUE stands alone (a new value cannot be used in the transaction that adds it); the guard that checks each one
-- against its document is in 20261225122000_stores_stock_guards. IF NOT EXISTS: the values are the schema's (prisma/schema/pharmacy.prisma) and a database that already has them is left as it is.
ALTER TYPE "pharmacy_ledger_reason" ADD VALUE IF NOT EXISTS 'ISSUE';
ALTER TYPE "pharmacy_ledger_reason" ADD VALUE IF NOT EXISTS 'TRANSFER_OUT';
ALTER TYPE "pharmacy_ledger_reason" ADD VALUE IF NOT EXISTS 'TRANSFER_IN';
ALTER TYPE "pharmacy_ledger_reason" ADD VALUE IF NOT EXISTS 'ADJUSTMENT';
