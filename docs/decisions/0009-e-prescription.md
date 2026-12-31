# 0009 E-prescription with allergy, duplicate and dose-range checks

Date: 2026-12-16. Status: accepted.

Phase 1, slice 6: the workflows document's **Front office and OPD step 8** ("E-prescription"). Simple testing (CLAUDE.md): unit tests only, no review, mutation checks or e2e. From this slice the OPD slices follow the workflows table step by step (8, 9, 10, 11), and the billing steps (day close, discounts, refunds) come after step 11.

## What was built

- **The journey.** During the consultation the visit's own doctor searches the formulary and adds lines (dose in the drug's own unit, route, frequency, days, instructions). **Check** runs the allergy, duplicate and dose-range checks on the server; a duplicate is refused, and an allergy match or an out-of-range dose needs an override reason on that line. **Sign and send** re-runs the checks and saves the prescription signed and frozen, with each line's results and reasons. The doctor prints the patient's copy or cancels a prescription with a reason and writes a new one. The pharmacist sees today's signed prescriptions in **Prescriptions** (read-only until dispensing); the OPD nurse reads them on the visit.
- **Backend.** New `pharmacy` module ([backend/src/modules/pharmacy/](../../backend/src/modules/pharmacy/)): formulary search, dose rules, `seedPharmacy`. New opd feature `prescriptions`. Dependencies run opd → pharmacy.
- **Database.** Migration `20261216150000_pharmacy_prescriptions`: `drug_generic`, `drug_item`, `dose_rule_set`, `dose_rule`, `prescription`, `prescription_line`; guards in the new SQLSTATE `HIS15` (only the visit's doctor, in consultation, with an allergy review; lines only with their prescription; frozen once signed; the stored dose result must match the rule; the same generic twice in a visit's signed prescriptions refused). Rules in [database.md](../database.md).
- **Shared.** [prescription-rules.js](../../shared/src/prescription-rules.js) (the lists and the pure checks: allergy matching, single and daily dose in whole thousandths) and [contracts/prescriptions.js](../../shared/src/contracts/prescriptions.js); permissions `pharmacy.formulary.read` (doctor, pharmacist), `opd.prescription.write` (doctor), `opd.prescription.read` (doctor, OPD nurse, pharmacist); problem codes `prescription_checks`, `not_in_formulary`.
- **Frontend.** The Prescription panel on the consultation page, a Prescriptions card on the visit page, the pharmacist's Prescriptions page, and the patient's prescription slip.
- **Seeds.** Twelve generics with allergy terms and their items; provisional adult dose rules marked as demo values; demo prescriptions: a clean one with a no-rule line, an allergy override (penicillin allergy, amoxicillin), a dose override, and a cancelled one.
- **User guide.** Doctor, OPD nurse, pharmacist and the README.

## Decisions

P1–P9 as in the spec, with these differences:

- A line's dose unit is the drug's own unit (the database enforces it); the screen shows it fixed. Dose rules exist in milligrams and in the item's unit (tablets, capsules), so a tablet prescription finds its rule.
- Check needs the visit in consultation but not the allergy review; signing needs the review.
- A reason sent where none is needed is dropped, not stored.
- The formulary and dose rules are seeded by `npm run db:seed` and the demo seed, not by the test template; tests seed what they need.
- After an allergy refusal on signing, the screen reads the allergy list again so the panel shows it needs reviewing.

## Final checks

Each run once: backend 2203 tests (7 failures in 5 files from stale permission lists in older tests and a unit slip in the demo seed, fixed and those files re-run), shared 504, frontend 1022, lint, build, `db:check`.

## Hospital decisions this slice defaults

1. Allergy matches and out-of-range doses are overridable with a reason, not hard stops.
2. Dose rules are provisional demo values for adults until the hospital's clinicians approve their own; none for children yet.
3. A signed prescription is changed only by cancelling it and writing a new one.
4. Prescriptions are visible to doctors, OPD nurses and pharmacists.
5. The formulary is seeded; editing it and approving non-formulary items come with dispensing.

## Still open

- Dispensing, quantities, stock, charges and the H1 and narcotic registers (step 10).
- Drug interaction checks (Phase 4); paediatric dosing; formulary editing; a screen to approve dose rules.
