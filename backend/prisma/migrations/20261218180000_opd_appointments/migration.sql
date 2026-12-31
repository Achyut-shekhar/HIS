-- CreateEnum
CREATE TYPE "opd_appointment_status" AS ENUM ('BOOKED', 'CHECKED_IN', 'CANCELLED');

-- CreateEnum
CREATE TYPE "opd_appointment_source" AS ENUM ('PHONE', 'COUNTER', 'FOLLOW_UP', 'REFERRAL');

-- CreateEnum
CREATE TYPE "opd_appointment_cancel_kind" AS ENUM ('PATIENT_ASKED', 'DOCTOR_UNAVAILABLE', 'BOOKED_IN_ERROR', 'RESCHEDULED');

-- CreateEnum
CREATE TYPE "opd_appointment_reminder_outcome" AS ENUM ('REACHED', 'NO_ANSWER', 'WRONG_NUMBER', 'WILL_NOT_COME');

-- CreateTable
CREATE TABLE "opd_schedule_session" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "doctor_staff_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "weekday" SMALLINT NOT NULL,
    "start_time" TIME(0) NOT NULL,
    "end_time" TIME(0) NOT NULL,
    "slot_minutes" SMALLINT NOT NULL,
    "per_slot" SMALLINT NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "ended_at" TIMESTAMPTZ(6),
    "ended_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "opd_schedule_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opd_doctor_unavailable" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "doctor_staff_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "from_time" TIME(0),
    "to_time" TIME(0),
    "reason" VARCHAR(200) NOT NULL,
    "withdrawn_at" TIMESTAMPTZ(6),
    "withdrawn_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "opd_doctor_unavailable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opd_appointment" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "appointment_no" CHAR(9) NOT NULL,
    "doctor_staff_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "slot_start" TIME(0) NOT NULL,
    "slot_capacity" SMALLINT NOT NULL,
    "seat" SMALLINT NOT NULL,
    "patient_id" UUID,
    "contact_name" VARCHAR(80),
    "contact_phone" VARCHAR(10),
    "source" "opd_appointment_source" NOT NULL,
    "source_encounter_id" UUID,
    "referral_id" UUID,
    "status" "opd_appointment_status" NOT NULL DEFAULT 'BOOKED',
    "encounter_id" UUID,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancelled_by_id" UUID,
    "cancel_kind" "opd_appointment_cancel_kind",
    "cancel_reason" VARCHAR(200),
    "rescheduled_from_id" UUID,
    "reminded_at" TIMESTAMPTZ(6),
    "reminded_by_id" UUID,
    "reminder_outcome" "opd_appointment_reminder_outcome",
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_id" UUID NOT NULL DEFAULT his_current_user_id(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "opd_appointment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "opd_schedule_session_doctor_staff_id_weekday_idx" ON "opd_schedule_session"("doctor_staff_id", "weekday");

-- CreateIndex
CREATE INDEX "opd_schedule_session_department_id_idx" ON "opd_schedule_session"("department_id");

-- CreateIndex
CREATE INDEX "opd_doctor_unavailable_doctor_staff_id_date_idx" ON "opd_doctor_unavailable"("doctor_staff_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "opd_appointment_appointment_no_key" ON "opd_appointment"("appointment_no");

-- CreateIndex
CREATE UNIQUE INDEX "opd_appointment_encounter_id_key" ON "opd_appointment"("encounter_id");

-- CreateIndex
CREATE UNIQUE INDEX "opd_appointment_rescheduled_from_id_key" ON "opd_appointment"("rescheduled_from_id");

-- CreateIndex
CREATE INDEX "opd_appointment_doctor_staff_id_date_idx" ON "opd_appointment"("doctor_staff_id", "date");

-- CreateIndex
CREATE INDEX "opd_appointment_date_status_idx" ON "opd_appointment"("date", "status");

-- CreateIndex
CREATE INDEX "opd_appointment_patient_id_idx" ON "opd_appointment"("patient_id");

-- CreateIndex
CREATE INDEX "opd_appointment_department_id_idx" ON "opd_appointment"("department_id");

-- CreateIndex
CREATE INDEX "opd_appointment_session_id_idx" ON "opd_appointment"("session_id");

-- CreateIndex
CREATE INDEX "opd_appointment_source_encounter_id_idx" ON "opd_appointment"("source_encounter_id");

-- CreateIndex
CREATE INDEX "opd_appointment_referral_id_idx" ON "opd_appointment"("referral_id");

-- CreateIndex
CREATE INDEX "opd_appointment_contact_phone_idx" ON "opd_appointment"("contact_phone");

-- CreateIndex
CREATE UNIQUE INDEX "opd_appointment_seat_unique" ON "opd_appointment"("doctor_staff_id", "date", "slot_start", "seat") WHERE (status <> 'CANCELLED');

-- CreateIndex
CREATE UNIQUE INDEX "opd_appointment_one_per_doctor_day" ON "opd_appointment"("patient_id", "doctor_staff_id", "date") WHERE (patient_id IS NOT NULL AND status <> 'CANCELLED');

-- AddForeignKey
ALTER TABLE "opd_schedule_session" ADD CONSTRAINT "opd_schedule_session_doctor_staff_id_fkey" FOREIGN KEY ("doctor_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_schedule_session" ADD CONSTRAINT "opd_schedule_session_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_doctor_unavailable" ADD CONSTRAINT "opd_doctor_unavailable_doctor_staff_id_fkey" FOREIGN KEY ("doctor_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_appointment" ADD CONSTRAINT "opd_appointment_doctor_staff_id_fkey" FOREIGN KEY ("doctor_staff_id") REFERENCES "staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_appointment" ADD CONSTRAINT "opd_appointment_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_appointment" ADD CONSTRAINT "opd_appointment_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "opd_schedule_session"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_appointment" ADD CONSTRAINT "opd_appointment_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patient"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_appointment" ADD CONSTRAINT "opd_appointment_source_encounter_id_fkey" FOREIGN KEY ("source_encounter_id") REFERENCES "encounter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_appointment" ADD CONSTRAINT "opd_appointment_referral_id_fkey" FOREIGN KEY ("referral_id") REFERENCES "opd_referral"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_appointment" ADD CONSTRAINT "opd_appointment_encounter_id_fkey" FOREIGN KEY ("encounter_id") REFERENCES "encounter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opd_appointment" ADD CONSTRAINT "opd_appointment_rescheduled_from_id_fkey" FOREIGN KEY ("rescheduled_from_id") REFERENCES "opd_appointment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =====================================================================
-- Slice 18, appointments (spec A3, A4). Hand-written SQL: shape CHECKs, the
-- session overlap exclusion, audit, privileges and the guards (HIS26).
-- Prisma models none of the exclusion constraint (it ignores them both ways),
-- so test/opd-appointments-db.test.js asserts it. Nothing is deleted.
-- =====================================================================

-- 1. Shape. The API checks each first and explains it; these are the backstop.
ALTER TABLE opd_schedule_session
  ADD CONSTRAINT opd_schedule_session_weekday CHECK (weekday BETWEEN 1 AND 7),
  ADD CONSTRAINT opd_schedule_session_times CHECK (start_time < end_time
                                                   AND extract(second FROM start_time) = 0 AND extract(second FROM end_time) = 0),
  ADD CONSTRAINT opd_schedule_session_slot CHECK (slot_minutes BETWEEN 5 AND 60
                                                  AND (extract(epoch FROM end_time - start_time)::int % (slot_minutes * 60)) = 0),
  ADD CONSTRAINT opd_schedule_session_per_slot CHECK (per_slot BETWEEN 1 AND 10),
  ADD CONSTRAINT opd_schedule_session_valid_order CHECK (valid_to IS NULL OR valid_to >= valid_from),
  ADD CONSTRAINT opd_schedule_session_ended_shape CHECK ((ended_at IS NULL) = (valid_to IS NULL) AND (ended_at IS NULL) = (ended_by_id IS NULL)),
  ADD CONSTRAINT opd_schedule_session_version_nonneg CHECK (version >= 0),
  -- A doctor's sessions never overlap on a weekday while both are valid, in any department.
  -- The time of day is carried on a fixed date, as a timestamp range.
  ADD CONSTRAINT opd_schedule_session_no_overlap EXCLUDE USING gist (
    doctor_staff_id WITH =,
    weekday WITH =,
    daterange(valid_from, valid_to, '[]') WITH &&,
    tsrange(date '2000-01-01' + start_time, date '2000-01-01' + end_time) WITH &&);

ALTER TABLE opd_doctor_unavailable
  ADD CONSTRAINT opd_doctor_unavailable_window CHECK ((from_time IS NULL) = (to_time IS NULL) AND (from_time IS NULL OR from_time < to_time)),
  ADD CONSTRAINT opd_doctor_unavailable_reason CHECK (his_is_clean_text(reason) AND char_length(reason) BETWEEN 3 AND 200 AND reason !~ '  '),
  ADD CONSTRAINT opd_doctor_unavailable_withdrawn CHECK ((withdrawn_at IS NULL) = (withdrawn_by_id IS NULL)),
  ADD CONSTRAINT opd_doctor_unavailable_version_nonneg CHECK (version >= 0);

ALTER TABLE opd_appointment
  ADD CONSTRAINT opd_appointment_no_shape CHECK (appointment_no ~ '^[0-9]{9}$'),
  ADD CONSTRAINT opd_appointment_capacity CHECK (slot_capacity BETWEEN 1 AND 10),
  ADD CONSTRAINT opd_appointment_seat CHECK (seat BETWEEN 1 AND slot_capacity),
  ADD CONSTRAINT opd_appointment_slot_start CHECK (extract(second FROM slot_start) = 0),
  -- The contact is a caller not yet registered: name and phone together, and one of them or a patient is always known.
  ADD CONSTRAINT opd_appointment_contact_pair CHECK ((contact_name IS NULL) = (contact_phone IS NULL)),
  ADD CONSTRAINT opd_appointment_contact_known CHECK (patient_id IS NOT NULL OR contact_name IS NOT NULL),
  ADD CONSTRAINT opd_appointment_contact_name CHECK (contact_name IS NULL OR (his_is_clean_text(contact_name) AND char_length(contact_name) BETWEEN 2 AND 80 AND contact_name !~ '  ')),
  ADD CONSTRAINT opd_appointment_contact_phone CHECK (contact_phone IS NULL OR contact_phone ~ '^[6-9][0-9]{9}$'),
  ADD CONSTRAINT opd_appointment_source_links CHECK (CASE source
    WHEN 'FOLLOW_UP' THEN source_encounter_id IS NOT NULL AND referral_id IS NULL
    WHEN 'REFERRAL' THEN referral_id IS NOT NULL AND source_encounter_id IS NULL
    ELSE source_encounter_id IS NULL AND referral_id IS NULL END),
  ADD CONSTRAINT opd_appointment_status_shape CHECK (CASE status
    WHEN 'BOOKED' THEN encounter_id IS NULL AND cancelled_at IS NULL AND cancelled_by_id IS NULL AND cancel_kind IS NULL AND cancel_reason IS NULL
    WHEN 'CHECKED_IN' THEN patient_id IS NOT NULL AND encounter_id IS NOT NULL AND cancelled_at IS NULL AND cancelled_by_id IS NULL AND cancel_kind IS NULL AND cancel_reason IS NULL
    WHEN 'CANCELLED' THEN encounter_id IS NULL AND cancelled_at IS NOT NULL AND cancelled_by_id IS NOT NULL AND cancel_kind IS NOT NULL
                          AND cancel_reason IS NOT NULL AND his_is_clean_text(cancel_reason) AND char_length(cancel_reason) BETWEEN 3 AND 200 AND cancel_reason !~ '  '
    ELSE false END),
  ADD CONSTRAINT opd_appointment_reminder_shape CHECK ((reminded_at IS NULL) = (reminder_outcome IS NULL) AND (reminded_at IS NULL) = (reminded_by_id IS NULL)),
  ADD CONSTRAINT opd_appointment_not_own_successor CHECK (rescheduled_from_id IS NULL OR rescheduled_from_id <> id),
  ADD CONSTRAINT opd_appointment_version_nonneg CHECK (version >= 0);

-- 2. Audit and privileges. Nothing is deleted. A session moves once (ended), an unavailability moves once
-- (withdrawn), an appointment moves once (checked in or cancelled) after any number of reminder calls while
-- BOOKED. Reports count and total: never a caller's name or phone, a reason or a note.
SELECT his_enable_audit('opd_schedule_session', 'full');
SELECT his_enable_audit('opd_doctor_unavailable', 'full');
SELECT his_enable_audit('opd_appointment', 'full');

REVOKE ALL ON opd_schedule_session, opd_doctor_unavailable, opd_appointment FROM PUBLIC, his_app, his_report;
GRANT SELECT, INSERT ON opd_schedule_session, opd_doctor_unavailable, opd_appointment TO his_app;
GRANT UPDATE (valid_to, ended_at, ended_by_id, version) ON opd_schedule_session TO his_app;
GRANT UPDATE (withdrawn_at, withdrawn_by_id, version) ON opd_doctor_unavailable TO his_app;
GRANT UPDATE (status, patient_id, encounter_id, cancelled_at, cancelled_by_id, cancel_kind, cancel_reason,
              reminded_at, reminded_by_id, reminder_outcome, version) ON opd_appointment TO his_app;
GRANT SELECT (id, doctor_staff_id, department_id, weekday, start_time, end_time, slot_minutes, per_slot, valid_from, valid_to, ended_at, created_at, created_by_id)
  ON opd_schedule_session TO his_report;
GRANT SELECT (id, doctor_staff_id, date, from_time, to_time, withdrawn_at, created_at, created_by_id) ON opd_doctor_unavailable TO his_report;
GRANT SELECT (id, appointment_no, doctor_staff_id, department_id, session_id, date, slot_start, slot_capacity, seat, patient_id, source, status,
              encounter_id, cancelled_at, cancel_kind, reminder_outcome, reminded_at, created_at, created_by_id) ON opd_appointment TO his_report;

-- 3. The session (HIS26). INSERT: starts today or later, open-ended, not ended, version 0. UPDATE: only ending it, once
-- (valid_to on or after yesterday, ended_at = now(), ended_by_id = the acting user, version +1); what the session is never changes.
CREATE FUNCTION opd_schedule_session_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.valid_from < public.hospital_today() THEN
      RAISE EXCEPTION 'a session cannot start in the past' USING ERRCODE = 'HIS26';
    END IF;
    IF NEW.valid_to IS NOT NULL OR NEW.ended_at IS NOT NULL OR NEW.ended_by_id IS NOT NULL THEN
      RAISE EXCEPTION 'a new session is open-ended' USING ERRCODE = 'HIS26';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.department d WHERE d.id = NEW.department_id AND d.active) THEN
      RAISE EXCEPTION 'a session is in an active department' USING ERRCODE = 'HIS26';
    END IF;
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.doctor_staff_id, NEW.department_id, NEW.weekday, NEW.start_time, NEW.end_time, NEW.slot_minutes, NEW.per_slot, NEW.valid_from, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.doctor_staff_id, OLD.department_id, OLD.weekday, OLD.start_time, OLD.end_time, OLD.slot_minutes, OLD.per_slot, OLD.valid_from, OLD.created_at) THEN
    RAISE EXCEPTION 'a session is never edited: end it and add another' USING ERRCODE = 'HIS26';
  END IF;
  IF OLD.ended_at IS NOT NULL OR NEW.valid_to IS NULL THEN
    RAISE EXCEPTION 'a session is ended once' USING ERRCODE = 'HIS26';
  END IF;
  IF NEW.valid_to < public.hospital_today() - 1 THEN
    RAISE EXCEPTION 'a session cannot end before yesterday' USING ERRCODE = 'HIS26';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of a session moves its version by one' USING ERRCODE = 'HIS26';
  END IF;
  NEW.ended_at := now();
  NEW.ended_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION opd_schedule_session_guard() FROM PUBLIC;
CREATE TRIGGER opd_schedule_session_guard BEFORE INSERT OR UPDATE ON opd_schedule_session
  FOR EACH ROW EXECUTE FUNCTION opd_schedule_session_guard();

-- 4. The unavailability (HIS26). INSERT: today or later, in force, version 0. UPDATE: only withdrawing it, once, while its
-- date has not passed (withdrawn_at = now(), withdrawn_by_id = the acting user, version +1).
CREATE FUNCTION opd_doctor_unavailable_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.date < public.hospital_today() THEN
      RAISE EXCEPTION 'an unavailability cannot be in the past' USING ERRCODE = 'HIS26';
    END IF;
    IF NEW.withdrawn_at IS NOT NULL OR NEW.withdrawn_by_id IS NOT NULL THEN
      RAISE EXCEPTION 'a new unavailability is in force' USING ERRCODE = 'HIS26';
    END IF;
    NEW.version := 0;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.doctor_staff_id, NEW.date, NEW.from_time, NEW.to_time, NEW.reason, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.doctor_staff_id, OLD.date, OLD.from_time, OLD.to_time, OLD.reason, OLD.created_at) THEN
    RAISE EXCEPTION 'what an unavailability is never changes' USING ERRCODE = 'HIS26';
  END IF;
  IF OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NULL THEN
    RAISE EXCEPTION 'an unavailability is withdrawn once' USING ERRCODE = 'HIS26';
  END IF;
  IF OLD.date < public.hospital_today() THEN
    RAISE EXCEPTION 'a past unavailability is not withdrawn' USING ERRCODE = 'HIS26';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of an unavailability moves its version by one' USING ERRCODE = 'HIS26';
  END IF;
  NEW.withdrawn_at := now();
  NEW.withdrawn_by_id := public.his_current_user_id();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION opd_doctor_unavailable_guard() FROM PUBLIC;
CREATE TRIGGER opd_doctor_unavailable_guard BEFORE INSERT OR UPDATE ON opd_doctor_unavailable
  FOR EACH ROW EXECUTE FUNCTION opd_doctor_unavailable_guard();

-- 5. The appointment (HIS26). INSERT: BOOKED, version 0, today or later, on a slot its session offers that day (the doctor,
-- department, weekday, validity, the slot grid and the places agree), the contact only for a caller not yet registered, a rescheduled
-- one replacing a RESCHEDULED cancellation, a referral booking for an open referral of this patient to this department.
-- UPDATE: what the appointment is never changes (slot, doctor, date, seat, contact, source). From BOOKED only: a reminder
-- call (today or later, the database's now() and the acting user), CHECKED_IN (on its date, with the visit of its patient made with
-- its doctor and department on that date, the patient set when the appointment had none), or CANCELLED (the database's now() and
-- the acting user). CHECKED_IN and CANCELLED do not move again. A merged patient's appointment keeps its patient_id: the visit
-- may be of the survivor (the family), so the appointment is read through the merge.
CREATE FUNCTION opd_appointment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  s record;
  enc record;
  old_row record;
  r record;
  today date := public.hospital_today();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'BOOKED' OR NEW.encounter_id IS NOT NULL OR NEW.cancelled_at IS NOT NULL OR NEW.reminded_at IS NOT NULL THEN
      RAISE EXCEPTION 'a new appointment is BOOKED' USING ERRCODE = 'HIS26';
    END IF;
    IF NEW.date < today THEN
      RAISE EXCEPTION 'an appointment cannot be booked in the past' USING ERRCODE = 'HIS26';
    END IF;
    SELECT * INTO s FROM public.opd_schedule_session WHERE id = NEW.session_id;
    IF NOT FOUND
       OR s.doctor_staff_id <> NEW.doctor_staff_id OR s.department_id <> NEW.department_id
       OR s.weekday <> extract(isodow FROM NEW.date)::int
       OR s.valid_from > NEW.date OR (s.valid_to IS NOT NULL AND s.valid_to < NEW.date)
       OR NEW.slot_start < s.start_time
       OR extract(epoch FROM NEW.slot_start) + s.slot_minutes * 60 > extract(epoch FROM s.end_time)
       OR (extract(epoch FROM NEW.slot_start - s.start_time)::int % (s.slot_minutes * 60)) <> 0
       OR NEW.slot_capacity <> s.per_slot THEN
      RAISE EXCEPTION 'an appointment is on a slot its session offers that day' USING ERRCODE = 'HIS26';
    END IF;
    IF NEW.patient_id IS NOT NULL AND NEW.contact_name IS NOT NULL THEN
      RAISE EXCEPTION 'the contact is kept for a caller not yet registered only' USING ERRCODE = 'HIS26';
    END IF;
    IF NEW.rescheduled_from_id IS NOT NULL THEN
      SELECT status, cancel_kind INTO old_row FROM public.opd_appointment WHERE id = NEW.rescheduled_from_id;
      IF NOT FOUND OR old_row.status <> 'CANCELLED' OR old_row.cancel_kind <> 'RESCHEDULED' THEN
        RAISE EXCEPTION 'a rescheduled appointment replaces one cancelled as RESCHEDULED' USING ERRCODE = 'HIS26';
      END IF;
    END IF;
    IF NEW.source = 'REFERRAL' THEN
      SELECT patient_id, to_department_id, status INTO r FROM public.opd_referral WHERE id = NEW.referral_id;
      IF NOT FOUND OR r.status <> 'OPEN' OR r.to_department_id <> NEW.department_id
         OR NEW.patient_id IS NULL OR r.patient_id <> ALL (public.patient_family_ids(NEW.patient_id)) THEN
        RAISE EXCEPTION 'a referral booking is for an open referral of this patient to this department' USING ERRCODE = 'HIS26';
      END IF;
    END IF;
    NEW.version := 0;
    RETURN NEW;
  END IF;

  IF (NEW.id, NEW.appointment_no, NEW.doctor_staff_id, NEW.department_id, NEW.session_id, NEW.date, NEW.slot_start, NEW.slot_capacity, NEW.seat,
      NEW.contact_name, NEW.contact_phone, NEW.source, NEW.source_encounter_id, NEW.referral_id, NEW.rescheduled_from_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.appointment_no, OLD.doctor_staff_id, OLD.department_id, OLD.session_id, OLD.date, OLD.slot_start, OLD.slot_capacity, OLD.seat,
      OLD.contact_name, OLD.contact_phone, OLD.source, OLD.source_encounter_id, OLD.referral_id, OLD.rescheduled_from_id, OLD.created_at) THEN
    RAISE EXCEPTION 'what an appointment is never changes: a reschedule is a new appointment' USING ERRCODE = 'HIS26';
  END IF;
  IF OLD.status <> 'BOOKED' THEN
    RAISE EXCEPTION 'a checked-in or cancelled appointment does not change' USING ERRCODE = 'HIS26';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change of an appointment moves its version by one' USING ERRCODE = 'HIS26';
  END IF;

  IF NEW.status = 'BOOKED' THEN
    -- a reminder call: nothing but the reminder fields moves
    IF (NEW.patient_id, NEW.encounter_id, NEW.cancelled_at, NEW.cancelled_by_id, NEW.cancel_kind, NEW.cancel_reason)
       IS DISTINCT FROM (OLD.patient_id, OLD.encounter_id, OLD.cancelled_at, OLD.cancelled_by_id, OLD.cancel_kind, OLD.cancel_reason)
       OR NEW.reminder_outcome IS NULL THEN
      RAISE EXCEPTION 'a booked appointment changes only by a reminder call' USING ERRCODE = 'HIS26';
    END IF;
    IF OLD.date < today THEN
      RAISE EXCEPTION 'a reminder call is for today or a later day' USING ERRCODE = 'HIS26';
    END IF;
    NEW.reminded_at := now();
    NEW.reminded_by_id := public.his_current_user_id();
  ELSIF NEW.status = 'CHECKED_IN' THEN
    IF (NEW.reminded_at, NEW.reminded_by_id, NEW.reminder_outcome) IS DISTINCT FROM (OLD.reminded_at, OLD.reminded_by_id, OLD.reminder_outcome)
       OR NEW.cancelled_at IS NOT NULL OR NEW.cancel_kind IS NOT NULL THEN
      RAISE EXCEPTION 'checking in changes nothing else' USING ERRCODE = 'HIS26';
    END IF;
    IF OLD.date <> today THEN
      RAISE EXCEPTION 'an appointment is checked in on its own day' USING ERRCODE = 'HIS26';
    END IF;
    IF OLD.patient_id IS NOT NULL AND NEW.patient_id IS DISTINCT FROM OLD.patient_id THEN
      RAISE EXCEPTION 'check-in does not change the appointment''s patient' USING ERRCODE = 'HIS26';
    END IF;
    IF NEW.patient_id IS NULL OR NEW.encounter_id IS NULL THEN
      RAISE EXCEPTION 'check-in needs the patient and the visit' USING ERRCODE = 'HIS26';
    END IF;
    SELECT e.patient_id, e.doctor_staff_id, e.department_id, e.service_date, e.type INTO enc FROM public.encounter e WHERE e.id = NEW.encounter_id;
    IF NOT FOUND OR enc.type <> 'OPD' OR enc.doctor_staff_id IS DISTINCT FROM OLD.doctor_staff_id OR enc.department_id <> OLD.department_id
       OR enc.service_date <> OLD.date OR enc.patient_id <> ALL (public.patient_family_ids(NEW.patient_id)) THEN
      RAISE EXCEPTION 'check-in links the visit of this patient with this doctor on this day' USING ERRCODE = 'HIS26';
    END IF;
  ELSIF NEW.status = 'CANCELLED' THEN
    IF (NEW.patient_id, NEW.encounter_id, NEW.reminded_at, NEW.reminded_by_id, NEW.reminder_outcome)
       IS DISTINCT FROM (OLD.patient_id, OLD.encounter_id, OLD.reminded_at, OLD.reminded_by_id, OLD.reminder_outcome) THEN
      RAISE EXCEPTION 'cancelling changes nothing else' USING ERRCODE = 'HIS26';
    END IF;
    NEW.cancelled_at := now();
    NEW.cancelled_by_id := public.his_current_user_id();
  ELSE
    RAISE EXCEPTION 'an appointment moves only from BOOKED to CHECKED_IN or CANCELLED' USING ERRCODE = 'HIS26';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION opd_appointment_guard() FROM PUBLIC;
CREATE TRIGGER opd_appointment_guard BEFORE INSERT OR UPDATE ON opd_appointment
  FOR EACH ROW EXECUTE FUNCTION opd_appointment_guard();
