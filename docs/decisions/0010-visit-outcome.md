# 0010 Visit outcome: follow-up, referral and admission request

Date: 2026-12-16. Status: accepted.

Phase 1, slice 7: the workflows document's **Front office and OPD step 9** ("Outcome") and **Admission step 1** ("Admission request"), with the plan's Phase 1 bridge (the admission desk sees requests but admits on the current process). Simple testing (CLAUDE.md).

## What was built

- **The journey.** During the consultation the visit's own doctor records one outcome: No follow-up needed, Follow-up (a date), Referral (another department, optionally a doctor, a reason) or Admission (department, consultant, ward type, urgency, provisional diagnosis, note). Finishing a visit needs an outcome. Front office sees **Follow-ups** for a date and open **Referrals**, and **Start visit** creates the referred visit linked to its referral. The new **admission desk** role sees **Admission requests** with urgency and waiting time, and records **Admitted** (with the current system's IP number) or **Cancel** with a reason, which stops the waiting clock.
- **Backend.** opd features `outcome`, `referrals`, `follow-ups`; a new `inpatient` module with the `admission-requests` feature (opd → inpatient). The department lookups now also serve doctors (`opd.outcome.write`), without prices.
- **Database.** Migrations `20261216160000_visit_outcome` (`visit_outcome`, `opd_referral`, `admission_request`, `encounter.referral_id`; guards in the new SQLSTATE `HIS16`; the visit guard refuses finishing without an outcome) and `20261216161000_visit_outcome_first_version` (a first outcome is version 1). Rules in [database.md](../database.md).
- **Shared.** [contracts/outcome.js](../../shared/src/contracts/outcome.js); permissions `opd.outcome.write` (doctor), `opd.outcome.read` (doctor, OPD nurse, front office), `opd.followup.read` and `opd.referral.read` (front office), `inpatient.admission_request.read` and `.handle` (admission desk); problem code `outcome_required`.
- **Frontend.** The Outcome panel on the consultation page; the outcome on the visit page and the patient's Visits card; Follow-ups and Referrals pages; a new Admissions area with the request list and detail.
- **Seeds.** Role `admission_desk` (designation `ADMISSION_EXEC`), demo user `demo_admission`; eight finished demo visits covering every outcome (two follow-ups, an open referral, admission requests waiting routine and urgent, admitted outside the portal, cancelled).
- **User guide.** Doctor, OPD nurse, front office, the new admission desk guide, README.

## Decisions

V1–V8 as in the spec, with these differences:

- A referral is listed, and a visit can be started from it, only once the referring visit is finished (until then the doctor may still change the outcome).
- Re-saving the same referral or admission request keeps the row, so the waiting clock does not restart. Once the desk has admitted the patient, or a visit was started from the referral, the outcome can no longer be changed (409).
- The clinical parts of the outcome (reason, diagnosis, notes) are sent only to holders of `opd.note.read`, and only then is an access row written.
- Demo: follow-ups fall tomorrow and in seven days (a follow-up must be after the visit's day, so none can be due today on a fresh seed); only one open referral, to a new Cardiology department, and no visited referral (that needs a second priced department and doctor).

## Final checks

Backend 2237 tests (22 stale expectations in older tests fixed and those 11 files re-run), shared 517, frontend 1062 (and the outcome and admission tests again after one field-name tidy-up), lint, build, `db:check`. The end-to-end journeys that finish visits (`opd-visit.spec.js`, `vitals-consultation.spec.js`) need an outcome step; they are updated in the integration testing at the end of the OPD flow.

## Hospital decisions this slice defaults

1. Every visit needs an outcome before it is finished.
2. One outcome per visit; a referral and a follow-up together are not supported yet.
3. A referred visit is priced like any other visit.
4. Admission requests are handled on the current process; the desk records Admitted (with the old system's IP number) or Cancelled.
5. Ward types: General, Semi-private, Private, ICU, HDU until bed classes exist.
6. Front office sees follow-up dates and referral departments, not reasons or diagnoses.

## Still open

- Beds, admissions, estimates, deposits and consent (Phase 2); appointments and SMS reminders for follow-ups; referrals to other hospitals; the OPD-to-IPD conversion report.
