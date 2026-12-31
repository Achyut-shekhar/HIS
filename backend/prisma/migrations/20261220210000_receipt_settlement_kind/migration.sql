-- Slice 24 (planned discharge), D7: the receipt kind SETTLEMENT, the amount due on a current final bill collected before the gate pass.
-- ALTER TYPE ... ADD VALUE stands alone in its migration (the value is used by the next ones, never in this transaction).
-- AlterEnum
ALTER TYPE "billing_receipt_kind" ADD VALUE 'SETTLEMENT';
