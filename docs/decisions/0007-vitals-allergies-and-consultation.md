# 0007 Vitals, patient allergies, allergy review and consultation notes

Date: 2026-12-16. Status: accepted.

Phase 1, slice 4: the workflows document's **Front office and OPD steps 5 and 6**: vitals by the OPD nurse, flagged against the hospital's ranges, and the doctor's consultation (allergies, signed and versioned note, ICD-10 diagnoses). Slice 3 is [decision 0006](0006-opd-visit-fee-token-queue.md).

This slice was the first built partly by Sonnet builders (`.claude/agents/slice-builder.md`), with the review on Opus (`slice-reviewer.md`). A usage limit cut the first builders off; their partial work went into commit `906fbbf`, and the second builders checked it against the spec and finished it.

## What was built

- **The journey.** The OPD nurse records vitals from a worklist of today's visits; each value is flagged LOW, HIGH, NORMAL or NO_RANGE against the range set in force, and the set records the range version it was checked against. The doctor's queue flags out-of-range vitals. On the consultation page the doctor reviews the allergy list (add, entered in error, No known allergies, Mark reviewed), writes the note (complaints, history, examination, advice), picks ICD-10 diagnoses with one principal, signs, and finishes. A signed note is frozen; an amendment is a new version with a reason.
- **Database.** Migrations [`clinical_vitals_consultation`](../../backend/prisma/migrations/20261216123000_clinical_vitals_consultation/migration.sql), [`clinical_trigger_names`](../../backend/prisma/migrations/20261216124000_clinical_trigger_names/migration.sql) and [`fix_version_diag_fn`](../../backend/prisma/migrations/20261216124500_fix_version_diag_fn/migration.sql): the vital range master, vitals, patient allergies and the patient's allergy state, allergy reviews, the ICD-10 master, the consultation note, its versions and diagnoses. Guards raise `HIS11` (the visit, now also "finish needs a signed note") and `HIS14` (the note: only the visit's doctor writes it; signing rules; versions frozen). The rules are in [database.md](../database.md).
- **Shared.** [contracts/clinical.js](../../shared/src/contracts/clinical.js), [vitals.js](../../shared/src/vitals.js) (flag computation, °F to °C, BMI, used by both sides), permissions `opd.vitals.record`, `opd.vitals.read`, `patients.allergy.read`, `patients.allergy.record`, `opd.note.read`, `opd.consult.note`, and problem codes.
- **Roles.** `opd_nurse` ("OPD nurse"), clinical: it needs a current verified **nursing** registration (slice B). Designation `STAFF_NURSE`, department `NURSING`.
- **Screens.** Vitals worklist and form, the patient banner's allergies (only for users who may read them), the consultation page, the vitals flag on My queue, the read-only note and vitals on the visit page.
- **Seeds.** Vital range set version 1, **PROVISIONAL**, adults only. 25 ICD-10 codes for common OPD diagnoses, each checked word for word against the WHO ICD-10 2019 browser. Demo: `demo_nurse` (`DEMO-0010`, verified registration `DEMO-NUR-0010`), allergies on some demo patients. e2e: a nurse login.
- **End-to-end.** [vitals-consultation.spec.js](../../e2e/tests/vitals-consultation.spec.js): nurse records out-of-range vitals → the doctor's queue flags them → finishing is refused before signing → an allergy added, shown in the banner and reviewed → ICD-10 diagnosis, version 1 signed, visit finished → version 2 amended with a reason → front office sees no clinical data.
- **User guide.** New [opd-nurse.md](../user-guide/roles/opd-nurse.md); doctor, front office and README updated.

## Decisions

The spec's C1–C11 stand:

| # | Decision |
|---|---|
| C1 | `opd_nurse` needs a verified nursing registration; doctors may record vitals too. |
| C2 | Vital ranges are a versioned master; version 1 is PROVISIONAL (adults); no range for under 18 shows "No range for this age", never "normal"; every vitals set stores its range version. |
| C3 | Height, weight, BMI (computed), BP, pulse, temperature (stored in °C, entered in °C or °F), SpO2; plausibility limits apart from clinical flags; server time. |
| C4 | Allergies belong to the patient; the state is UNKNOWN, NONE_KNOWN or HAS_ALLERGIES. |
| C5 | The doctor reviews the allergy list in each visit; the review stores a digest of the list as shown. |
| C6 | One note per visit, written only by its doctor; signing needs the review and exactly one principal diagnosis; signed versions never change; amendments are new versions with a reason. |
| C7 | ICD-10 from a master; a verified demo subset until the hospital loads the WHO list. |
| C8 | Finish needs a signed note; a consultation open at midnight can be finished later by its doctor once signed. |
| C9 | Vitals, allergies and notes are read by doctors and OPD nurses only; front office and cashiers see none; opening a note or allergy list writes an ACCESS row. |
| C10 | Clinical tables audited `full` (field names and a digest, never the text). |
| C11 | Allergies follow the surviving patient on a merge; vitals and notes hang off the encounter. |

## The independent review

One review (Opus), each finding proved by a probe test in an isolated copy. Eleven findings, fixed in migration `slice4_review_fixes` and the screens unless noted:

| # | Finding | Fix |
|---|---|---|
| 1 | A diagnosis could be added to an already-signed version in a later transaction, by any user. | The diagnosis guard accepts rows only in the signing transaction, from the signer. |
| 2 | A new note started at version 0, the number a client sends for "no note yet", so a second tab's stale save overwrote the first tab's draft. | A note starts at version 1; the stale save gets 409. |
| 3 | After a 409 on Save draft the page replaced the doctor's typed text while saying it was kept. | The typed text stays; the next save uses the new version. |
| 4 | Range sets already used by vitals could be changed, and marked APPROVED directly, by the app role. | Ranges are insert-only into a set made in the same transaction; sets start PROVISIONAL; the app role cannot change a set's status until the approval kind exists. |
| 5 | Renaming an ICD-10 code changed what signed notes said. | The app role cannot change a code's title. |
| 6 | Opening the note or the allergy list wrote no access row of its own (it reused the visit's and patient's 15-minute key). | Each has its own access key. |
| 7 | A child's dangerous vitals (no range) looked the same as normal ones in My queue and the worklist. | A grey "No range" badge. |
| 8 | A wrong vitals set could not be marked entered in error once the visit was finished. | Allowed on finished visits; new sets still are not. |
| 9 | A consultation still open at midnight dropped off My queue. | Earlier-day consultations stay on My queue, marked with their date. |
| 10 | Demo code A09 is an ICD-10 category, not a leaf code. | A09.9; A09 is set inactive where it exists. |
| 11 | The allergy merge rule says "repoint", but the guards refuse any patient change and the per-patient state would collide. | Not fixed: merging is Phase 2. The merge slice defines the combining rule (allergies if either record has any; "none known" only if both say so). |

Checked and sound: only the visit's doctor writes, signs, amends or reviews the note (404 in the API, HIS14 in the database); signed text is frozen; an amendment needs a reason; one principal diagnosis at commit; finishing needs a signed note (HIS11 and 409); front office and cashiers get 403 on every clinical read; the allergy review digest is recomputed on the server and re-checked at signing; the vitals arithmetic (band edges, °F to °C, BMI against the database check) matches; request logs carry no search terms.

## Final checks

On the final code, each run once: backend 2114 tests, shared 463, frontend 969, lint clean, frontend build, `db:check` (migrations replay to the schema; `his_dev` matches). Mutation checks on findings 1, 4 and 6 (diagnosis freeze, range freeze, access rows): 9 mutants, all killed. The slice's end-to-end journey passed 3 of 3 before the review fixes; from here on end-to-end journeys run once the whole OPD flow is built (testing simplified on 2026-12-16), so it was not re-run.

## Hospital decisions this slice defaults

1. Vital ranges are provisional adult values until the hospital's clinicians approve a version; none for under 18 yet.
2. Temperature entered in °C or °F, stored in °C.
3. OPD nurses (with a verified nursing registration) and doctors record vitals.
4. Vitals, allergies and notes are visible to doctors and OPD nurses only, hospital-wide until units exist.
5. Signing needs the allergy list reviewed in the visit and one principal diagnosis.
6. A consultation open at midnight can be finished after signing.
7. Amendments are new versions with a reason.
8. ICD-10: a verified demo subset of 25 codes until the hospital loads the WHO list.

## Still open

- The screen to propose and approve a new range version (maker-checker, approved by a clinical head); paediatric ranges.
- The full ICD-10 import; note templates and favourites; printing the note.
- Orders and their charges (slice 5) will need the same allergy review.
- Patient merge (Phase 2): define how two allergy lists combine (finding 11).
- Draft notes made in `his_dev` before migration `slice4_review_fixes` keep version 0; reseeding the demo data clears them.
