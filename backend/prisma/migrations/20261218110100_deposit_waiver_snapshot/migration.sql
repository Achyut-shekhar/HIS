-- Slice 16: a deposit waiver keeps the bed class and its minimum from the day it was asked for, so what the approver signs never moves
-- (the deposits taken since, and the rule edited later, would change it): the deposits then were minimum_paise - amount_paise.
ALTER TABLE "deposit_waiver" ADD COLUMN "bed_class_id" UUID NOT NULL,
ADD COLUMN "minimum_paise" BIGINT NOT NULL;

-- AddForeignKey
ALTER TABLE "deposit_waiver" ADD CONSTRAINT "deposit_waiver_bed_class_id_fkey" FOREIGN KEY ("bed_class_id") REFERENCES "bed_class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE deposit_waiver ADD CONSTRAINT deposit_waiver_snapshot CHECK (minimum_paise >= amount_paise AND minimum_paise <= 10000000000);

CREATE OR REPLACE FUNCTION deposit_waiver_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'PENDING' THEN
      RAISE EXCEPTION 'a new waiver is pending' USING ERRCODE = 'HIS23';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.admission a WHERE a.id = NEW.admission_id AND a.status = 'STARTED' AND a.payer_kind = 'CASH' AND NOT a.is_emergency) THEN
      RAISE EXCEPTION 'a deposit waiver is for a started cash admission that is not an emergency (waiver_not_allowed)' USING ERRCODE = 'HIS23';
    END IF;
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.admission_id, NEW.bed_class_id, NEW.minimum_paise, NEW.amount_paise, NEW.reason, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.admission_id, OLD.bed_class_id, OLD.minimum_paise, OLD.amount_paise, OLD.reason, OLD.created_at) THEN
    RAISE EXCEPTION 'what a waiver is never changes' USING ERRCODE = 'HIS23';
  END IF;
  IF OLD.status <> 'PENDING' OR NEW.status NOT IN ('APPROVED', 'REJECTED', 'WITHDRAWN') OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a pending waiver is decided once, and the version moves by one' USING ERRCODE = 'HIS23';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.approval_request r WHERE r.kind = 'inpatient.deposit_waiver' AND r.subject_id = NEW.id AND r.status::text = NEW.status::text) THEN
    RAISE EXCEPTION 'a waiver is decided as its approval request says' USING ERRCODE = 'HIS23';
  END IF;
  RETURN NEW;
END $$;
