-- The "one live discount / refund per charge" indexes, written without IN lists (PostgreSQL prints an IN list as
-- = ANY (ARRAY[...]), which Prisma's drift check cannot match). The same rows are covered: a discount is live
-- while PENDING or APPROVED, a refund while PENDING, APPROVED or PAID, i.e. not REJECTED and not WITHDRAWN.
DROP INDEX "billing_discount_one_live";
DROP INDEX "billing_refund_one_live";
CREATE UNIQUE INDEX "billing_discount_one_live" ON "billing_discount"("charge_id") WHERE (status <> 'REJECTED' AND status <> 'WITHDRAWN');
CREATE UNIQUE INDEX "billing_refund_one_live" ON "billing_refund"("charge_id") WHERE (status <> 'REJECTED' AND status <> 'WITHDRAWN');
