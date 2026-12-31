# LLD: emergency (arrival, triage, medico-legal cases, treatment, disposition, hand-over)

Checked against commit `de10916` on 2026-12-24. Route, table, screen and problem lists are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md). Shared rules: `emergency-rules.js` ([shared.md](shared.md)).

## 1. Purpose and workflow steps

Emergency registers in seconds and treats at once; full registration and payment follow care. Every case ends in exactly one of six dispositions (the workflows document says five groups; the code has `ADMIT`, `HOME`, `OPD`, `LAMA`, `DEATH`, `REFERRED_OUT`).

| Workflows step | Feature |
|---|---|
| Emergency 1 (arrival, quick registration, unknown patient) | `cases` (`registerCase`); the temporary patient record is made through the patients module; real identity later by `POST /patients/:id/identify` ([patients.md](patients.md)) |
| Emergency 2 (triage, the emergency board) | `triage`, `cases` (`board`) |
| Emergency 3 (medico-legal check) | `mlc` |
| Emergency 4 (assess and treat, medicines given) | `treatment` (take-over), `medication` |
| Emergency 5 (deposit or panel; treatment never held for payment) | the dues status on the disposition, from billing (`duesOfVisit`) |
| Emergency 6 (disposition) | `disposition` |
| Emergency 7 (hand-over) | `handover` |

Decision record: [0018 emergency](../../decisions/0018-emergency.md); the control on step 1 is [0019 patient merge](../../decisions/0019-patient-merge.md). Mounted at `/api/v1/ed`.

## 2. Features

| Feature | What it does | Key service functions |
|---|---|---|
| `cases` | Register an arrival (arrival mode `WALK_IN`, `AMBULANCE`, `POLICE`, `REFERRED_IN`) with an existing patient or an unknown one named by sex and age; the **Emergency board** (sorted by triage rank, with arrival-to-triage and arrival-to-doctor minutes and an overdue flag, refreshed every 30 s); late arrival entry for a record already on paper | `registerCase`, `getCase`, `board`, `todayCounts`, `enterLateArrival`, `noteExistingRecord` |
| `triage` | Priority category `RED`, `YELLOW`, `GREEN` with vitals, against a provisional scale (target minutes to a doctor per category) | `triage`, `triageScale` |
| `treatment` | The doctor takes the case (no idempotency key: the case's `version` makes a second click a 409) | `takeCase` |
| `medication` | Medicines given in the emergency room, one record each (`GIVEN` or `NOT_GIVEN`) | `recordMedication` |
| `mlc` | Mark a case medico-legal (nature, police intimation), add versions; the register search | `markMlc`, `addVersion`, `getMlc`, `searchMlc` |
| `disposition` | Record the one disposition with reason and time; `ADMIT` creates an admission request in inpatient, `OPD`/referral create a referral in OPD, `DEATH` marks the patient deceased and `LAMA`/`DEATH`/`REFERRED_OUT` open a review case in quality; the dues status (`SETTLED`, `OUTSTANDING`, `PANEL`) comes from billing | `recordDisposition` |
| `handover` | The nurse hands over after the disposition; a LAMA case needs its form signed, and only a LAMA case; the case is then frozen | `handOver` |

Design notes:

- **The case state is computed, not stored.** `caseState` (`shared/src/emergency-rules.js`) reads timestamps (`departedAt`, `disposedAt`, `doctorFirstSeenAt`, `firstTriagedAt`), so a state can never disagree with the facts.
- **Medico-legal records are protected in the database.** `mlc_record` and `mlc_record_version` have row-level security enabled and forced, with policies for `his_app`: a record is readable by someone holding `ed.mlc.read` for the case's unit (`his_mlc_can_read`, a head of department therefore reads only the own unit's records) or by the case's own doctor, and writable only by the doctor who has the case now, holding `ed.mlc.write` for its unit, while the case is not handed over (`his_mlc_can_write`). A guessed id outside the caller's scope shows no row (a 404). Every open of a record is logged through `his_record_access` (`HIS02` for a bad call). MLC numbers come from the gap-free series `ed.mlc`. Records are never deleted (`his_app` has no DELETE).
- **Dependencies.** Emergency imports billing, inpatient, opd, patients and quality only through their `index.js`.
- Urgent orders go to the front of the lab and radiology queues by the order priority (see [lab.md](lab.md), [radiology.md](radiology.md)).

## 3. Routes

Mounted at `/api/v1/ed`. Generated from the `*.routes.js` files.


#### cases

Source: `backend/src/modules/emergency/features/cases/cases.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/ed/cases` | ed.case.register | - | `ed.case_register` |
| POST | `/ed/board` | ed.case.read | - | - |
| GET | `/ed/today` | ed.case.read | - | - |
| GET | `/ed/options` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/ed/departments/:id/doctors` | ed.disposition.record | - | - |
| GET | `/ed/witnesses` | ed.disposition.record | - | - |
| GET | `/ed/cases/:id` | ed.case.read | - | - |

#### disposition

Source: `backend/src/modules/emergency/features/disposition/disposition.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/ed/cases/:id/disposition` | ed.disposition.record | - | `ed.disposition` |

#### handover

Source: `backend/src/modules/emergency/features/handover/handover.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/ed/cases/:id/handover` | ed.handover.record | - | `ed.handover` |

#### medication

Source: `backend/src/modules/emergency/features/medication/medication.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/ed/cases/:id/medication` | ed.medication.record | - | `ed.medication` |

#### mlc

Source: `backend/src/modules/emergency/features/mlc/mlc.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/ed/cases/:id/mlc` | ed.mlc.write | - | `ed.mlc_mark` |
| POST | `/ed/mlc/search` | ed.mlc.read | - | - |
| POST | `/ed/mlc/:mlcId/versions` | ed.mlc.write | - | `ed.mlc_version` |
| GET | `/ed/mlc/:mlcId` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |

#### treatment

Source: `backend/src/modules/emergency/features/treatment/treatment.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/ed/cases/:id/take` | ed.treatment.take | - | - |

#### triage

Source: `backend/src/modules/emergency/features/triage/triage.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/ed/triage-scale` | ed.case.read | - | - |
| POST | `/ed/cases/:id/triage` | ed.triage.record | - | `ed.triage` |


## 4. Tables


Schema file `backend/prisma/schema/emergency.prisma`; ER diagram: [er/emergency.md](../er/emergency.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `ed_case` | FK: encounter_id→encounter, patient_id→patient, unit_id→unit; cols: arrived_at, brought_by_name, brought_by_phone, brought_by_relation | full | triggers: `ed_case_guard` (HIS21), `ed_case_mlc_record_exists` (HIS21); 3 CHECKs (`ed_case_version_nonneg`, `ed_case_text`, `ed_case_time_order`) | SELECT, INSERT, UPDATE(7 columns) |
| `ed_triage_scale_version` | state: status (ed_scale_status); cols: version_no, note | full | 1 CHECK (`ed_scale_version_no`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `ed_triage_scale_category` | FK: scale_version_id→ed_triage_scale_version; cols: name, target_minutes, rank | full | 1 CHECK (`ed_scale_category_shape`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `ed_triage` | FK: ed_case_id→ed_case, scale_version_id→ed_triage_scale_version; cols: chief_complaint, triaged_at, triaged_by_id | full | triggers: `ed_triage_guard` (HIS21), `aa_ed_frozen_by_case` (HIS21); 1 CHECK (`ed_triage_complaint`) | SELECT, INSERT, no UPDATE |
| `ed_doctor_assignment` | FK: ed_case_id→ed_case, doctor_staff_id→staff, previous_staff_id→staff; cols: reason, assigned_at | full | triggers: `ed_doctor_assignment_guard` (HIS21), `aa_ed_frozen_by_case` (HIS21); 1 CHECK (`ed_assignment_shape`) | SELECT, INSERT, no UPDATE |
| `ed_medication_given` | FK: ed_case_id→ed_case, prescription_line_id→prescription_line; state: outcome (ed_medication_outcome); cols: given_at, dose_given, route, not_given_reason | full | triggers: `ed_medication_given_guard` (HIS21), `aa_ed_frozen_by_case` (HIS21); 1 CHECK (`ed_medication_shape`) | SELECT, INSERT, no UPDATE |
| `ed_disposition` | FK: ed_case_id→ed_case, patient_id→patient, disposed_by_staff_id→staff, admission_request_id→admission_request +2; state: kind (ed_disposition_kind), dues_status (ed_dues_status); cols: reason, disposed_at, disposed_by_id, age_years_at_disposition | full | triggers: `ed_disposition_guard` (HIS21), `aa_ed_frozen_by_case` (HIS21); 1 CHECK (`ed_disposition_shape`) | SELECT, INSERT, no UPDATE |
| `ed_handover` | FK: ed_case_id→ed_case, handed_over_by_staff_id→staff; cols: departed_at, handed_over_by_id, note, lama_form_signed | full | triggers: `ed_handover_guard` (HIS21); 1 CHECK (`ed_handover_note`) | SELECT, INSERT, no UPDATE |

Schema file `backend/prisma/schema/mlc.prisma`; ER diagram: [er/mlc.md](../er/mlc.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `mlc_record` | cols: mlc_no, ed_case_id, unit_id | full | triggers: `mlc_record_guard` (HIS21), `mlc_record_has_version` (HIS21); 1 CHECK (`mlc_record_no_shape`) | SELECT, INSERT, no UPDATE |
| `mlc_record_version` | FK: mlc_record_id→mlc_record; cols: version_no, history_as_told, injuries_noted, police_station | full | triggers: `mlc_record_version_guard` (HIS21); 2 CHECKs (`mlc_version_no_positive`, `mlc_version_text`) | SELECT, INSERT, no UPDATE |


Enumerations:

| Enum type (database) | Values |
|---|---|
| `ed_arrival_mode` | `WALK_IN`, `AMBULANCE`, `POLICE`, `REFERRED_IN` |
| `ed_triage_category` | `RED`, `YELLOW`, `GREEN` |
| `ed_scale_status` | `PROVISIONAL`, `APPROVED` |
| `ed_disposition_kind` | `ADMIT`, `HOME`, `OPD`, `LAMA`, `DEATH`, `REFERRED_OUT` |
| `ed_dues_status` | `SETTLED`, `OUTSTANDING`, `PANEL` |
| `ed_medication_outcome` | `GIVEN`, `NOT_GIVEN` |
| `mlc_nature` | `ROAD_TRAFFIC`, `ASSAULT`, `BURNS`, `POISONING`, `FALL`, `HANGING`, `SEXUAL_ASSAULT`, `ANIMAL_BITE`, `OTHER` |
| `mlc_intimation_mode` | `PHONE`, `IN_PERSON`, `WRITTEN` |


Guard codes: HIS21 (emergency tables), HIS22 (patient merge touching emergency rows).

## 5. State machines

The case state is derived (see design notes). In order of the timestamps:

```mermaid
stateDiagram-v2
    [*] --> WAITING_FOR_TRIAGE : arrival
    WAITING_FOR_TRIAGE --> WAITING_FOR_DOCTOR : triaged
    WAITING_FOR_DOCTOR --> WITH_DOCTOR : doctor takes the case
    WITH_DOCTOR --> DISPOSED : disposition recorded
    DISPOSED --> HANDED_OVER : nurse hands over
    HANDED_OVER --> [*]
```

The overdue flag on the board is true only while no doctor has seen a triaged patient and the wait is longer than the category's target.

## 6. Approval kinds

None. (A disposition needs no second person; patient merge for an unknown patient is the patients module's kind, [patients.md](patients.md).)

## 7. Jobs, signals and measures

No job.

| Kind | Code |
|---|---|
| daily measure | `ed.arrivals` |
| daily measure | `ed.admitted` |
| monthly measure | `ed.arrivals_month` (hospital) |
| monthly measure | `ed.returns_72h` (hospital) |


## 8. Frontend screens

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/ed/board` | `BoardPage` | Emergency board | `ed.case.read` |
| `/ed/cases/:encounterId` | `CasePage` | (reached from another page) | `ed.case.read` |
| `/ed/arrival` | `ArrivalPage` | New arrival | `ed.case.register` |
| `/ed/mlc` | `MlcRegisterPage` | MLC register | `ed.mlc.read` |
| `/ed/mlc/:mlcId` | `MlcPage` | (reached from another page) | `ed.mlc.read` |


## 9. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `conflict` | - |
| `ed_case_closed` | 409: the case is handed over; nothing about it changes any more (HIS21) |
| `ed_case_open_exists` | 409 { encounterId }: this patient already has an open emergency case |
| `ed_disposition_exists` | 409: the case already has its one disposition |
| `ed_line_not_signed` | 409: medicines given are recorded only against a signed prescription line of this case |
| `ed_no_disposition` | 409: hand-over needs a disposition first |
| `ed_not_taken` | 409: no doctor has taken the case yet |
| `ed_note_not_signed` | 409: the consultation note must be signed before a disposition |
| `invalid_state` | 409 { status }: the visit (or session) is not in a state that allows this; reload |
| `mlc_not_open_for_you` | 403: medico-legal details are written only by the case's current doctor while the case is open |

