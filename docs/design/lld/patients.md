# LLD: patients (registration, identity, allergies, merge)

Checked against commit `de10916` on 2026-12-24. Route, table, kind and screen lists are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md). The shared rules are in [shared.md](shared.md) (`patient-rules.js`, `patient-merge-rules.js`, `uhid.js`).

## 1. Purpose and workflow steps

The patients module owns the patient record: who a patient is, the printed hospital number (UHID), the allergy list, and the joining of two records of one person. Every other module refers to a patient only by the patient's random UUID.

| Workflows step | Where |
|---|---|
| Front office 2 (find or register the patient, duplicate check) | `search`, `registration`, `duplicate-check` |
| Front office 5/6 (allergy list and the allergy banner) | `allergies` |
| Emergency 1 (unknown patient gets a temporary UHID, merged later) | `registration` (emergency path), `identify`, `merge` |

Decision records: [0002 patient registration](../../decisions/0002-patient-registration.md), [0007 vitals, allergies and consultation](../../decisions/0007-vitals-allergies-and-consultation.md) (allergies), [0018 emergency](../../decisions/0018-emergency.md) (identify), [0019 patient merge](../../decisions/0019-patient-merge.md). The module is mounted at `/api/v1/patients` (`backend/src/modules/patients/index.js`).

## 2. Features

| Feature (`features/<name>`) | What it does | Key service functions |
|---|---|---|
| `registration` | Registers a patient and issues a UHID (10 random digits plus a Verhoeff check digit, drawn by `platform/numbering`); runs the duplicate check; accepts a quick emergency registration with a temporary record (`createEmergencyPatient`) | `registerPatient`, `prepareRegistration`, `createPatientRecord`, `applyGate` |
| `search` | `POST /patients/search`: find by name, phone or UHID. A POST so no name or phone number is in a URL; a search by name needs a full word (`keyHasFullWord`); rate-limited | `searchPatients`, `prepareSearch` |
| `duplicate-check` | Candidates on name, phone and age before a record is created; policy decides which are a warning and which block | `findCandidates` |
| `demographics` | Open one patient by id (`GET /patients/:id`); correct registration details with a version check (`editPatient`) | `openPatient`, `editPatient` |
| `allergies` | The persistent allergy list (agent, reaction, severity), "No known allergies", mark an entry entered in error; the snapshot other modules read for the allergy banner and the three safety checks | `addAllergy`, `recordNoneKnown`, `markAllergyInError`, `patientActiveAllergies` |
| `identify` | Gives an unknown emergency patient a real identity (`POST /patients/:id/identify`, needs `ed.patient.identify` and `patients.patient.read`, both hospital-wide) | `identifyPatient` |
| `merge` | Preview, propose and reverse a merge of two records (see 6); `merge.clashes.js` lists what disagrees | `previewMerge`, `proposeMerge`, `proposeReversal`, `searchMerges`, `getMerge` |

Design notes:

- **Identity.** The UHID is random so it reveals nothing about volume or order, and the check digit catches typing errors. Ids in URLs are random UUIDs.
- **Merge** keeps the old record as `MERGED` and read-only, moves its editable rows and allergies to the surviving record, and lets history be read through the merge. Every table that references `patient(id)` must have an entry in `PATIENT_MERGE_RULES` (`backend/src/modules/patients/merge-rules.js`), so a new table cannot be forgotten (a test fails). A merge is a two-person approval (see 6) and every grant is hospital-wide.
- **Allergies** are visible only to doctors and OPD nurses (hospital-wide `patients.allergy.read`); front office and cashiers never see them.
- Other modules reach this module through `backend/src/modules/patients/index.js` (for example `patientAllergySnapshot`).

## 3. Routes

Mounted at `/api/v1/patients`. Generated from the `*.routes.js` files.


#### allergies

Source: `backend/src/modules/patients/features/allergies/allergies.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/patients/:id/allergies` | patients.allergy.read | - | - |
| POST | `/patients/:id/allergies` | patients.allergy.record (hospital-wide) | - | `patients.allergy_add` |
| POST | `/patients/:id/allergies/:allergyId/entered-in-error` | patients.allergy.record (hospital-wide) | - | - |
| POST | `/patients/:id/allergies/none-known` | patients.allergy.record (hospital-wide) | - | - |

#### demographics

Source: `backend/src/modules/patients/features/demographics/demographics.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/patients/:id` | patients.patient.read (hospital-wide) | - | - |
| PATCH | `/patients/:id` | patients.patient.update (hospital-wide); patients.patient.read (hospital-wide) | - | - |

#### identify

Source: `backend/src/modules/patients/features/identify/identify.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/patients/:id/identify` | ed.patient.identify (hospital-wide); patients.patient.read (hospital-wide) | - | `patients.identify` |

#### merge

Source: `backend/src/modules/patients/features/merge/merge.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/patients/merge-preview` | patients.merge.propose (hospital-wide); patients.patient.read (hospital-wide) | - | - |
| POST | `/patients/merges` | patients.merge.propose (hospital-wide); patients.patient.read (hospital-wide) | - | `patients.merge_propose` |
| POST | `/patients/merges/search` | patients.merge.read (hospital-wide) | - | - |
| GET | `/patients/merges/:id` | patients.merge.read (hospital-wide) | - | - |
| POST | `/patients/merges/:id/reversal` | patients.merge.propose (hospital-wide); patients.merge.read (hospital-wide) | - | `patients.unmerge_propose` |

#### registration

Source: `backend/src/modules/patients/features/registration/registration.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/patients` | patients.patient.register (hospital-wide); patients.patient.read (hospital-wide) | - | - |

#### search

Source: `backend/src/modules/patients/features/search/search.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/patients/search` | patients.patient.read (hospital-wide) | - | - |


## 4. Tables


Schema file `backend/prisma/schema/patients.prisma`; ER diagram: [er/patients.md](../er/patients.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `patient` | FK: merged_into_id→patient; state: status (patient_status); cols: uhid, full_name, name_key, birth_date | full | triggers: `patient_before_write`, `patient_unknown_guard` (HIS21), `patient_identified_revision` (HIS21), `patient_merge_pointer_guard` (HIS22) +2; 14 CHECKs (`patient_uhid_valid`, `patient_relative_name_shape`, `patient_relative_pair`, …) | SELECT, INSERT, UPDATE(19 columns) |
| `patient_identifier` | FK: patient_id→patient; state: kind (patient_identifier_kind); cols: value, revoked_at, revoked_reason | full | triggers: `patient_merge_log_check` (HIS22), `patient_identifier_merge_guard` (HIS22); 4 CHECKs (`patient_identifier_legacy_shape`, `patient_identifier_revoked_pair`, `patient_identifier_free_text`, …) | SELECT, INSERT, UPDATE(1 column) |
| `patient_duplicate_decision` | FK: patient_id→patient, candidate_id→patient; cols: score, scorer_version, reasons, note | stamp | 5 CHECKs (`patient_duplicate_decision_not_self`, `patient_duplicate_decision_score`, `patient_duplicate_decision_reasons`, …) | SELECT, INSERT, no UPDATE |
| `patient_revision` | FK: patient_id→patient; cols: from_version, changed_fields, previous, note | stamp | 5 CHECKs (`patient_revision_fields`, `patient_revision_field_names`, `patient_revision_previous_object`, …) | SELECT, INSERT, no UPDATE |
| `patient_allergy` | FK: patient_id→patient; state: status (patient_allergy_status); cols: substance, reaction, error_reason | full | triggers: `patient_allergy_guard` (HIS14/HIS22), `patient_allergy_state_sync` (HIS14), `patient_merge_log_check` (HIS22); 4 CHECKs (`patient_allergy_substance_clean`, `patient_allergy_reaction_clean`, `patient_allergy_error_shape`, …) | SELECT, INSERT, UPDATE(4 columns) |
| `patient_allergy_state` | FK: patient_id→patient; state: state (patient_allergy_state_kind) | full | triggers: `patient_allergy_state_guard` (HIS14/HIS22), `patient_allergy_state_consistency` (HIS14); 1 CHECK (`patient_allergy_state_version_nonneg`) | SELECT, INSERT, UPDATE(2 columns) |
| `patient_merge_proposal` | FK: survivor_id→patient, merged_id→patient; cols: survivor_version, merged_version, reason, acknowledged_warnings | full | 1 CHECK (`patient_merge_proposal_shape`) | SELECT, INSERT, no UPDATE |
| `patient_merge` | FK: survivor_id→patient, merged_id→patient; cols: reason, merge_request_id, merged_at, reversal_request_id | full | triggers: `patient_merge_guard` (HIS22); 1 CHECK (`patient_merge_shape`) | SELECT, INSERT, UPDATE(4 columns) |
| `patient_merge_moved_row` | FK: merge_id→patient_merge; cols: seq, table_name, row_id, column_name | full | triggers: `patient_merge_moved_row_guard` (HIS22); 1 CHECK (`patient_merge_moved_row_shape`) | SELECT, INSERT, no UPDATE |
| `patient_unmerge_proposal` | FK: merge_id→patient_merge; cols: reason | full | 1 CHECK (`patient_unmerge_proposal_shape`) | SELECT, INSERT, no UPDATE |


Enumerations:

| Enum type (database) | Values |
|---|---|
| `patient_sex` | `FEMALE`, `MALE`, `OTHER`, `UNKNOWN` |
| `patient_status` | `ACTIVE`, `MERGED` |
| `patient_relation` | `FATHER`, `MOTHER`, `HUSBAND`, `WIFE`, `GUARDIAN` |
| `patient_identifier_kind` | `LEGACY_MRN` |
| `patient_duplicate_band` | `LIKELY`, `POSSIBLE` |
| `patient_not_duplicate_reason` | `DIFFERENT_RELATIVE`, `DIFFERENT_BIRTH_DATE`, `FAMILY_MEMBER`, `TWIN`, `OTHER` |
| `patient_change_reason` | `SPELLING_CORRECTION`, `ENTRY_ERROR`, `DOCUMENT_SEEN`, `NAME_CHANGE`, `CONTACT_UPDATE`, `OTHER`, `IDENTIFIED` |
| `patient_allergy_severity` | `MILD`, `MODERATE`, `SEVERE`, `UNKNOWN` |
| `patient_allergy_status` | `ACTIVE`, `ENTERED_IN_ERROR` |
| `patient_allergy_state_kind` | `UNKNOWN`, `NONE_KNOWN`, `HAS_ALLERGIES` |


## 5. State machines

The patient record is `ACTIVE` or `MERGED` (a merged record is read-only; a reversal returns it to `ACTIVE`). The allergy list has a list-level state (`patient_allergy_state_kind`: `UNKNOWN`, `NONE_KNOWN`, `HAS_ALLERGIES`) and each entry is active or entered in error. A merge request follows the generic approval states (see [platform.md](platform.md), section 5).

## 6. Approval kinds

| Kind | Title | Approver permission | Read permission | Lock | Re-auth | Two-step | Source |
|---|---|---|---|---|---|---|---|
| `patients.merge` | Patient merge | `patients.merge.approve` | `patients.merge.read` | `patients.merge` | yes | no | `backend/src/modules/patients/features/merge/merge.kinds.js` |
| `patients.unmerge` | Reversal of a patient merge | `patients.merge.approve` | `patients.merge.read` | `patients.merge` | yes | no | `backend/src/modules/patients/features/merge/merge.kinds.js` |


`apply` of `patients.merge` runs the merge in the approver's transaction (moves rows by `PATIENT_MERGE_RULES`, marks the old record `MERGED`); `patients.unmerge` reverses a merge. The merge lock (`patients.merge`) makes two merges touching one record queue one behind the other.

## 7. Jobs, signals and measures

No job. Measures registered with the digest (see [mis.md](mis.md)):

| Kind | Code |
|---|---|
| daily measure | `patients.registrations` |


## 8. Frontend screens

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/patients/merges` | `MergeHistoryPage` | Merge history | `patients.merge.read` (hospital-wide) |
| `/patients/merges/:mergeId` | `MergeDetailPage` | (reached from another page) | `patients.merge.read` (hospital-wide) |
| `/patients` | `PatientSearchPage` | Find a patient | `patients.patient.read` (hospital-wide) + guard PatientSectionsOutlet |
| `/patients/:patientId` | `PatientPage` | (reached from another page) | `patients.patient.read` (hospital-wide) + guard PatientSectionsOutlet |
| `/patients/new` | `RegisterPatientPage` | Register a patient | `patients.patient.read` (hospital-wide) + `patients.patient.register` (hospital-wide) |
| `/patients/:patientId/edit` | `EditPatientPage` | (reached from another page) | `patients.patient.read` (hospital-wide) + `patients.patient.update` (hospital-wide) |


Patient-page sections other modules add (OPD new visit, identify, visits, appointments) are in [frontend.md](frontend.md), section 3.

## 9. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `active_allergy_exists` | 409: "No known allergies" while an ACTIVE allergy is listed; mark it entered in error first |
| `duplicate_review_required` | 409 { candidates }: review them, then resubmit with the same key |
| `identifier_in_use` | 409 { candidates }: an active old hospital number belongs to another patient |
| `invalid_state` | 409 { status }: the visit (or session) is not in a state that allows this; reload |
| `merge_already_reversed` | 409: this merge was already reversed (at most once), or is not an applied merge |
| `merge_blocked` | 409 { clashes: [{ code, blocking, detail }] }: blocking clashes must be resolved first |
| `merge_pending_exists` | 409: a merge or reversal involving this record already waits for approval |
| `merge_same_record` | 409: the two ids are the same record |
| `merge_stale` | 409: a record changed after the proposal; preview and propose again |
| `merge_survivor_unknown` | 409: the record that stays cannot be an unknown patient |
| `merge_warnings_not_acknowledged` | 422 { warnings: [code] }: tick each warning to confirm it was checked |
| `patient_deceased` | 409: the patient has died: no new visit, appointment, admission request, emergency registration or clinical entry |
| `patient_merged` | 409 { mergedInto: { id, uhid } }: the record was merged into another; it takes no new work, read the survivor |
| `patient_not_unknown` | 409: only an unknown patient, not yet identified, can be identified |

