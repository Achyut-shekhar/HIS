# LLD: facilities (maintenance, biomedical equipment, housekeeping, waste, licences)

Checked against commit `de10916` on 2026-12-24. Route, table, job, signal and screen lists are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md). Shared rules: `facilities-rules.js`, `facilities-compliance-rules.js` ([shared.md](shared.md)).

## 1. Purpose and workflow steps

Every request, machine, cleaning job, waste bag and licence has an owner and a due time in the portal. The module is mounted at `/api/v1/facilities`.

| Workflows row (Facilities table) | Feature |
|---|---|
| Maintenance request | `requests` |
| Biomedical equipment (asset register, preventive maintenance, calibration, breakdown with downtime) | `assets`, `upkeep`, `breakdowns` |
| Housekeeping (bed turnaround; area cleaning schedules) | bed turnaround is on the inpatient bed board ([inpatient.md](inpatient.md), section 1); area schedules in `cleaning` |
| Biomedical waste | `waste` |
| Licences and statutory calendar | `compliance` |

Decision records: [0036 maintenance and biomedical equipment](../../decisions/0036-maintenance-biomedical.md), [0037 housekeeping, waste, licences](../../decisions/0037-housekeeping-waste-licences.md).

## 2. Features

| Feature | What it does | Key service functions |
|---|---|---|
| `requests` | **Report a fault** with one photo (JPEG, PNG or WebP by its bytes, metadata removed, stored in PostgreSQL); assign with a priority; start; waiting for parts; work done; sign-off **Fixed** or **Not fixed** by the ward; close without sign-off after 72 hours; cancel. **Priority limits** (Critical 30 minutes to assign and 4 hours to finish, High 2 and 24 hours, Normal 8 and 72 hours, Low 24 hours and 7 days), changed with a reason and kept with history; request numbers from the gap-free series `facilities.request` | `raiseRequest`, `assignRequest`, `startRequest`, `workDoneRequest`, `signOffRequest`, `closeWithoutSignOffRequest`, `cancelRequest` |
| `assets` | The asset register (kind `BIOMEDICAL` or `FACILITY`, criticality, status `IN_SERVICE`, `OUT_OF_SERVICE`, `RETIRED`), contracts (warranty, AMC, CMC), a link to a radiology machine | `createAsset`, `updateAsset`, `retireAsset`, `linkMachine`, `createContract` |
| `upkeep` | Preventive maintenance and calibration records, the due lists, contracts ending | `recordPm`, `recordCalibration`, `searchDue`, `searchEnding` |
| `breakdowns` | A breakdown logged with downtime (an out-of-service asset), back in service, the downtime report | `logBreakdown`, `backInService`, `downtimeReport` |
| `cleaning` | Areas with a risk level and slots; one round per slot and day made by the job at 00:05; a round is done from 30 minutes before its slot, can be late, then inspected Pass or Fail (a redo round on Fail); cancel; extra cleaning (Urgent or Normal); **Cleaning compliance** | `createArea`, `createSlot`, `doneRound`, `inspectRound`, `askForExtra`, `complianceReport` |
| `waste` | Bags by colour category weighed in grams per ward each day (back-dating limited), correction before handover, **Over 48 hours** flag, operators, the handover to the authorised operator with a gap-free number `BMW-<year>-<number>` (series `facilities.waste_handover`), the operator's weight and a 5% difference flag, the printed record, daily and monthly reports and the handover log | `createEntry`, `correctEntry`, `createHandover`, `addOperatorWeight`, `dailyReport`, `monthlyReport` |
| `compliance` | Licences (clinical establishment, fire safety, pollution control, biomedical waste, radiation, drug, NDPS) with terms and renewals (`OPEN`, `RENEWED`, `ABANDONED`), statutory duties with their due dates, the calendar, alerts before expiry, owner change, surrender | `createLicence`, `startRenewal`, `recordTerm`, `createDuty`, `recordDone`, `calendar`, `searchAlerts` |

Design notes:

- **Separation in the service and the database** (guard HIS41; the rule is `actionRefusal` in `shared/src/facilities-rules.js`, repeated by the database): only the assignee starts or finishes a request; the person who did the work (the assignee, or whoever marked it done) cannot sign it off or close it without sign-off; sign-off is by the raiser or a holder of `facilities.request.sign_off` for the unit; closing without sign-off needs the manager permission and waits until strictly more than 72 hours after the work was marked done. A stale screen always hears "reload" (the state is checked first).
- **Escalations are records, not messages.** The job `facilities.escalations` (every 15 minutes) writes **Escalated** records for requests past a limit; the screens show them. Licence and duty alerts are rows in `fac_compliance_alert`, raised by `facilities.compliance_alerts` (00:20). Nothing is sent to a phone or an email.
- **A breakdown has side effects**: opening one (one per asset) sets the asset `OUT_OF_SERVICE` and the linked radiology machine follows in the same transaction; back in service reverses both.
- **Dependencies.** Facilities imports radiology (the machine link) and pharmacy (the vendor picker) only through their `index.js` files.

## 3. Routes

Mounted at `/api/v1/facilities`. Generated from the `*.routes.js` files.


#### assets

Source: `backend/src/modules/facilities/features/assets/assets.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/facilities/assets` | facilities.asset.manage | - | `facilities.asset` |
| POST | `/facilities/assets/search` | facilities.asset.read | - | - |
| GET | `/facilities/assets/:id` | facilities.asset.read | - | - |
| PATCH | `/facilities/assets/:id` | facilities.asset.manage | - | - |
| POST | `/facilities/assets/:id/retire` | facilities.asset.manage | - | - |
| GET | `/facilities/assets/:id/machine-options` | facilities.asset.manage | - | - |
| PUT | `/facilities/assets/:id/radiology-machine` | facilities.asset.manage | - | - |
| POST | `/facilities/assets/:id/contracts` | facilities.asset.manage | - | `facilities.contract` |
| PATCH | `/facilities/contracts/:id` | facilities.asset.manage | - | - |
| POST | `/facilities/lookups/vendors` | facilities.asset.manage | - | - |

#### breakdowns

Source: `backend/src/modules/facilities/features/breakdowns/breakdowns.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/facilities/assets/:id/breakdowns` | facilities.maintenance.record | - | `facilities.breakdown` |
| POST | `/facilities/breakdowns/search` | facilities.asset.read | - | - |
| GET | `/facilities/downtime/report` | facilities.asset.read | - | - |
| GET | `/facilities/breakdowns/:id` | facilities.asset.read | - | - |
| PATCH | `/facilities/breakdowns/:id` | facilities.maintenance.record | - | - |
| POST | `/facilities/breakdowns/:id/back-in-service` | facilities.maintenance.record | - | - |

#### cleaning

Source: `backend/src/modules/facilities/features/cleaning/cleaning.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/facilities/cleaning/areas` | any of: facilities.cleaning.read \| facilities.cleaning.manage | - | - |
| POST | `/facilities/cleaning/areas` | facilities.cleaning.manage (hospital-wide) | - | `facilities.clean_area` |
| GET | `/facilities/cleaning/areas/:id` | any of: facilities.cleaning.read \| facilities.cleaning.manage | - | - |
| PATCH | `/facilities/cleaning/areas/:id` | facilities.cleaning.manage (hospital-wide) | - | - |
| POST | `/facilities/cleaning/areas/:id/slots` | facilities.cleaning.manage (hospital-wide) | - | `facilities.clean_slot` |
| PATCH | `/facilities/cleaning/slots/:id` | facilities.cleaning.manage (hospital-wide) | - | - |
| POST | `/facilities/cleaning/rounds/search` | any of: facilities.cleaning.read \| facilities.cleaning.work \| facilities.cleaning.request \| facilities.cleaning.manage | - | - |
| GET | `/facilities/cleaning/rounds/:id` | any of: facilities.cleaning.read \| facilities.cleaning.work \| facilities.cleaning.request \| facilities.cleaning.manage | - | - |
| POST | `/facilities/cleaning/rounds/:id/done` | facilities.cleaning.work | - | - |
| POST | `/facilities/cleaning/rounds/:id/inspect` | facilities.cleaning.manage (hospital-wide) | - | - |
| POST | `/facilities/cleaning/rounds/:id/cancel` | facilities.cleaning.manage (hospital-wide) | - | - |
| POST | `/facilities/cleaning/extra` | any of: facilities.cleaning.request \| facilities.cleaning.manage | - | `facilities.clean_extra` |
| POST | `/facilities/cleaning/compliance/report` | any of: facilities.cleaning.read \| facilities.cleaning.manage | - | - |
| GET | `/facilities/cleaning/counts` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/facilities/cleaning/lookups` | any of: facilities.cleaning.read \| facilities.cleaning.work \| facilities.cleaning.request \| facilities.cleaning.manage | - | - |

#### compliance

Source: `backend/src/modules/facilities/features/compliance/compliance.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/facilities/licences` | facilities.licence.manage | - | `facilities.licence` |
| POST | `/facilities/licences/search` | any of: facilities.licence.read \| facilities.licence.manage | - | - |
| GET | `/facilities/licences/expired` | any of: facilities.licence.read \| facilities.licence.manage | - | - |
| POST | `/facilities/licences/renewals/:id/abandon` | any of: facilities.licence.manage \| facilities.compliance.work | - | - |
| GET | `/facilities/licences/:id` | any of: facilities.licence.read \| facilities.licence.manage \| facilities.compliance.work | - | - |
| PATCH | `/facilities/licences/:id` | facilities.licence.manage | - | - |
| POST | `/facilities/licences/:id/owner` | facilities.licence.manage | - | - |
| POST | `/facilities/licences/:id/renewals` | any of: facilities.licence.manage \| facilities.compliance.work | - | `facilities.licence_renewal` |
| POST | `/facilities/licences/:id/terms` | any of: facilities.licence.manage \| facilities.compliance.work | - | `facilities.licence_term` |
| POST | `/facilities/licences/:id/surrender` | facilities.licence.manage | - | - |
| POST | `/facilities/duties` | facilities.licence.manage | - | `facilities.duty` |
| POST | `/facilities/duties/search` | any of: facilities.licence.read \| facilities.licence.manage | - | - |
| GET | `/facilities/duties/:id` | any of: facilities.licence.read \| facilities.licence.manage \| facilities.compliance.work | - | - |
| PATCH | `/facilities/duties/:id` | facilities.licence.manage | - | - |
| POST | `/facilities/duties/:id/owner` | facilities.licence.manage | - | - |
| POST | `/facilities/duties/:id/done` | any of: facilities.licence.manage \| facilities.compliance.work | - | `facilities.duty_done` |
| POST | `/facilities/duties/:id/deactivate` | facilities.licence.manage | - | - |
| POST | `/facilities/compliance/calendar` | any of: facilities.licence.read \| facilities.licence.manage | - | - |
| POST | `/facilities/compliance/alerts/search` | any of: facilities.licence.read \| facilities.licence.manage \| facilities.compliance.work | - | - |
| GET | `/facilities/compliance/mine` | facilities.compliance.work | - | - |
| GET | `/facilities/compliance/counts` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/facilities/compliance/lookups` | any of: facilities.licence.read \| facilities.licence.manage | - | - |
| POST | `/facilities/compliance/lookups/assets` | facilities.licence.manage | - | - |

#### requests

Source: `backend/src/modules/facilities/features/requests/requests.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/facilities/requests` | signed in only at route level (own records, or checked in the service; see the file header) | - | `facilities.request` |
| POST | `/facilities/requests/search` | facilities.request.read (hospital-wide) | - | - |
| POST | `/facilities/requests/mine/search` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/facilities/requests/work/search` | facilities.request.work | - | - |
| POST | `/facilities/requests/sign-off/search` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/facilities/requests/counts` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/facilities/requests/:id` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| PUT | `/facilities/requests/:id/photo` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/facilities/requests/:id/photo` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/facilities/requests/:id/assign` | facilities.request.manage | - | - |
| POST | `/facilities/requests/:id/reassign` | facilities.request.manage; facilities.request.work | - | - |
| POST | `/facilities/requests/:id/start` | facilities.request.work; facilities.request.manage; facilities.request.read (hospital-wide) | - | - |
| POST | `/facilities/requests/:id/waiting-parts` | facilities.request.work; facilities.request.manage; facilities.request.read (hospital-wide) | - | - |
| POST | `/facilities/requests/:id/done` | facilities.request.work; facilities.request.manage; facilities.request.read (hospital-wide) | - | - |
| POST | `/facilities/requests/:id/sign-off` | facilities.request.manage; facilities.request.read (hospital-wide) | - | - |
| POST | `/facilities/requests/:id/close` | facilities.request.manage; facilities.request.read (hospital-wide) | - | - |
| POST | `/facilities/requests/:id/cancel` | facilities.request.read (hospital-wide) | - | - |
| POST | `/facilities/escalations/search` | facilities.request.read (hospital-wide) | - | - |
| GET | `/facilities/limits` | any of: facilities.request.read \| facilities.limits.manage | - | - |
| PUT | `/facilities/limits/:priority` | facilities.limits.manage (hospital-wide) | - | - |
| GET | `/facilities/lookups` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/facilities/lookups/assets` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| POST | `/facilities/lookups/staff` | any of: facilities.maintenance.record \| facilities.request.manage | - | - |

#### upkeep

Source: `backend/src/modules/facilities/features/upkeep/upkeep.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/facilities/assets/:id/pm` | facilities.maintenance.record | - | `facilities.pm` |
| POST | `/facilities/assets/:id/calibrations` | facilities.maintenance.record | - | `facilities.calibration` |
| POST | `/facilities/upkeep/due/search` | facilities.asset.read | - | - |
| POST | `/facilities/contracts/ending/search` | facilities.asset.read | - | - |
| GET | `/facilities/upkeep/counts` | facilities.asset.read | - | - |

#### waste

Source: `backend/src/modules/facilities/features/waste/waste.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/facilities/waste/entries` | facilities.waste.record | - | `facilities.waste_entry` |
| POST | `/facilities/waste/entries/search` | any of: facilities.waste.read \| facilities.waste.record | - | - |
| POST | `/facilities/waste/entries/:id/correct` | facilities.waste.record | - | `facilities.waste_correction` |
| GET | `/facilities/waste/waiting` | any of: facilities.waste.read \| facilities.waste.record | - | - |
| GET | `/facilities/waste/counts` | signed in only at route level (own records, or checked in the service; see the file header) | - | - |
| GET | `/facilities/waste/lookups` | any of: facilities.waste.read \| facilities.waste.record \| facilities.waste.handover | - | - |
| GET | `/facilities/waste/operators` | facilities.waste.handover (hospital-wide) | - | - |
| POST | `/facilities/waste/operators` | facilities.waste.handover (hospital-wide) | - | `facilities.waste_operator` |
| PATCH | `/facilities/waste/operators/:id` | facilities.waste.handover (hospital-wide) | - | - |
| POST | `/facilities/waste/handovers` | facilities.waste.handover (hospital-wide) | - | `facilities.waste_handover` |
| POST | `/facilities/waste/handovers/search` | facilities.waste.read (hospital-wide) | - | - |
| GET | `/facilities/waste/handovers/:id` | facilities.waste.read (hospital-wide) | - | - |
| POST | `/facilities/waste/handovers/:id/operator-weight` | facilities.waste.handover (hospital-wide) | - | - |
| POST | `/facilities/waste/report/daily` | facilities.waste.read | - | - |
| POST | `/facilities/waste/report/monthly` | facilities.waste.read | - | - |


## 4. Tables


Schema file `backend/prisma/schema/facilities-assets.prisma`; ER diagram: [er/facilities-assets.md](../er/facilities-assets.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `fac_priority_limit` | cols: assign_within_minutes, done_within_minutes | full | triggers: `fac_priority_limit_guard` (HIS41); 2 CHECKs (`fac_priority_limit_range`, `fac_priority_limit_order`) | SELECT, INSERT, UPDATE(3 columns); his_report SELECT |
| `fac_priority_limit_history` | cols: assign_within_minutes, done_within_minutes, effective_from, reason | full | triggers: `fac_priority_limit_history_guard` (HIS41); 3 CHECKs (`fac_priority_limit_history_range`, `fac_priority_limit_history_order`, `fac_priority_limit_history_reason`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `fac_asset` | FK: unit_id→unit; state: kind (fac_asset_kind), status (fac_asset_status); cols: code, name, category, make | full | triggers: `fac_asset_guard` (HIS41), `fac_asset_downtime_check` (HIS41); 6 CHECKs (`fac_asset_category_of_kind`, `fac_asset_code_shape`, `fac_asset_text`, …) | SELECT, INSERT, UPDATE(15 columns); his_report SELECT |
| `fac_asset_contract` | FK: asset_id→fac_asset, vendor_id→vendor; state: kind (fac_contract_kind); cols: vendor_name, contract_number, starts_on, ends_on | full | triggers: `fac_asset_contract_guard` (HIS41); 2 CHECKs (`fac_asset_contract_vendor_present`, `fac_asset_contract_dates`) | SELECT, INSERT, UPDATE(8 columns); his_report SELECT |
| `fac_asset_move` | FK: asset_id→fac_asset; cols: from_unit_id, to_unit_id, from_place, to_place | full | triggers: `fac_asset_move_guard` (HIS41); 2 CHECKs (`fac_asset_move_reason`, `fac_asset_move_changes`) | SELECT, INSERT, no UPDATE; his_report SELECT |

Schema file `backend/prisma/schema/facilities-requests.prisma`; ER diagram: [er/facilities-requests.md](../er/facilities-requests.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `fac_request` | FK: unit_id→unit, asset_id→fac_asset, raised_by_id→staff, assignee_id→staff +2; state: state (fac_request_state); cols: number, place, description, raised_at | full | triggers: `fac_request_guard` (HIS41); 10 CHECKs (`fac_request_number_shape`, `fac_request_text`, `fac_request_assigned_whole`, …) | SELECT, INSERT, UPDATE(15 columns); his_report SELECT |
| `fac_request_event` | FK: request_id→fac_request, by_id→staff; state: kind (fac_request_event_kind), from_state (fac_request_state); cols: at, note | full | triggers: `fac_request_event_guard` (HIS41); 1 CHECK (`fac_request_event_note`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `fac_request_photo` | FK: request_id→fac_request; cols: media_type, bytes, byte_size, sha256 | stamp | triggers: `fac_request_photo_guard` (HIS41); 1 CHECK (`fac_request_photo_shape`) | SELECT, INSERT, no UPDATE |
| `fac_request_escalation` | FK: request_id→fac_request; state: kind (fac_overdue_kind); cols: escalated_at | full | triggers: `fac_request_escalation_guard` (HIS41) | SELECT, INSERT, no UPDATE; his_report SELECT |

Schema file `backend/prisma/schema/facilities-upkeep.prisma`; ER diagram: [er/facilities-upkeep.md](../er/facilities-upkeep.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `fac_pm_record` | FK: asset_id→fac_asset, done_by_staff_id→staff; state: done_by_kind (fac_done_by_kind), result (fac_pm_result); cols: done_on, vendor_name, notes | full | triggers: `fac_pm_record_guard` (HIS41); 2 CHECKs (`fac_pm_record_done_by`, `fac_pm_record_notes`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `fac_calibration` | FK: asset_id→fac_asset; state: result (fac_calibration_result); cols: done_on, agency, certificate_no, valid_until | full | triggers: `fac_calibration_guard` (HIS41); 2 CHECKs (`fac_calibration_text`, `fac_calibration_valid_until`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `fac_breakdown` | FK: asset_id→fac_asset, request_id→fac_request, calibration_id→fac_calibration, done_by_staff_id→staff; state: done_by_kind (fac_done_by_kind); cols: started_at, description, expected_back_at, repaired_at | full | triggers: `fac_breakdown_guard` (HIS41), `fac_breakdown_downtime_check` (HIS41); 4 CHECKs (`fac_breakdown_text`, `fac_breakdown_times`, `fac_breakdown_repaired_whole`, …) | SELECT, INSERT, UPDATE(8 columns); his_report SELECT |

Schema file `backend/prisma/schema/facilities-cleaning.prisma`; ER diagram: [er/facilities-cleaning.md](../er/facilities-cleaning.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `fac_clean_area` | FK: unit_id→unit; cols: name, active | full | triggers: `fac_clean_area_guard` (HIS41); 1 CHECK (`fac_clean_area_name`) | SELECT, INSERT, UPDATE(4 columns); his_report SELECT |
| `fac_clean_slot` | FK: area_id→fac_clean_area; state: kind (fac_clean_slot_kind); cols: time_of_day, weekday_mask, window_minutes, active | full | triggers: `fac_clean_slot_guard` (HIS41); 3 CHECKs (`fac_clean_slot_time`, `fac_clean_slot_mask`, `fac_clean_slot_window`) | SELECT, INSERT, UPDATE(7 columns); his_report SELECT |
| `fac_clean_round` | FK: slot_id→fac_clean_slot, area_id→fac_clean_area, done_by_id→staff, inspected_by_id→staff +3; state: kind (fac_clean_round_kind), state (fac_clean_round_state); cols: round_on, due_at, window_minutes, done_at | full | triggers: `fac_clean_round_guard` (HIS41); 7 CHECKs (`fac_clean_round_window`, `fac_clean_round_kind_slot`, `fac_clean_round_kind_redo`, …) | SELECT, INSERT, UPDATE(11 columns); his_report SELECT |

Schema file `backend/prisma/schema/facilities-waste.prisma`; ER diagram: [er/facilities-waste.md](../er/facilities-waste.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `fac_waste_operator` | cols: name, authorisation_no, authorised_until, phone | full | triggers: `fac_waste_operator_guard` (HIS41); 1 CHECK (`fac_waste_operator_shape`) | SELECT, INSERT, UPDATE(6 columns); his_report SELECT |
| `fac_waste_handover` | FK: operator_id→fac_waste_operator, handed_over_by_id→staff; cols: number, handover_date, handed_over_at, vehicle_no | full | triggers: `fac_waste_handover_guard` (HIS41), `fac_waste_handover_balanced` (HIS41); 1 CHECK (`fac_waste_handover_shape`) | SELECT, INSERT, UPDATE(1 column); his_report SELECT |
| `fac_waste_handover_line` | FK: handover_id→fac_waste_handover; cols: bags, grams | full | triggers: `fac_waste_handover_line_guard` (HIS41), `fac_waste_line_balanced` (HIS41); 1 CHECK (`fac_waste_handover_line_shape`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `fac_waste_entry` | FK: unit_id→unit, recorded_by_id→staff, voided_by_id→staff, replaces_id→fac_waste_entry +1; cols: entry_date, bags, grams, recorded_at | full | triggers: `fac_waste_entry_balanced` (HIS41), `fac_waste_entry_guard` (HIS41); 1 CHECK (`fac_waste_entry_shape`) | SELECT, INSERT, UPDATE(4 columns); his_report SELECT |
| `fac_waste_left_out` | FK: handover_id→fac_waste_handover, entry_id→fac_waste_entry; cols: reason | full | triggers: `fac_waste_left_out_guard` (HIS41); 1 CHECK (`fac_waste_left_out_shape`) | SELECT, INSERT, no UPDATE; his_report SELECT |

Schema file `backend/prisma/schema/facilities-compliance.prisma`; ER diagram: [er/facilities-compliance.md](../er/facilities-compliance.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `fac_licence` | FK: unit_id→unit, asset_id→fac_asset, owner_id→staff, surrendered_by_id→staff; state: kind (fac_licence_kind), state (fac_licence_state); cols: name, authority, lead_days, surrendered_at | full | triggers: `fac_licence_guard` (HIS41); 1 CHECK (`fac_licence_shape`) | SELECT, INSERT, UPDATE(12 columns); his_report SELECT |
| `fac_licence_term` | FK: licence_id→fac_licence, recorded_by_id→staff; cols: licence_number, valid_from, valid_until, no_expiry_reason | full | triggers: `fac_licence_term_guard` (HIS41); EXCLUDE: `fac_licence_term_no_overlap`; 2 CHECKs (`fac_licence_term_near_dates`, `fac_licence_term_shape`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `fac_licence_renewal` | FK: licence_id→fac_licence, started_by_id→staff, closed_by_id→staff, term_id→fac_licence_term; state: status (fac_renewal_status); cols: applied_on, application_ref, note, started_at | full | triggers: `fac_licence_renewal_guard` (HIS41); 1 CHECK (`fac_licence_renewal_shape`) | SELECT, INSERT, UPDATE(5 columns); his_report SELECT |
| `fac_statutory_duty` | FK: unit_id→unit, asset_id→fac_asset, owner_id→staff, deactivated_by_id→staff; state: kind (fac_duty_kind); cols: name, lead_days, frequency_months, first_due_on | full | triggers: `fac_statutory_duty_guard` (HIS41); 2 CHECKs (`fac_statutory_duty_shape`, `fac_statutory_duty_near_dates`) | SELECT, INSERT, UPDATE(15 columns); his_report SELECT |
| `fac_statutory_done` | FK: duty_id→fac_statutory_duty, recorded_by_id→staff; cols: done_on, reference, note, filed_at | full | triggers: `fac_statutory_done_guard` (HIS41); 1 CHECK (`fac_statutory_done_shape`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `fac_compliance_alert` | FK: licence_id→fac_licence, duty_id→fac_statutory_duty; state: subject_kind (fac_alert_subject); cols: due_on, raised_on | full | triggers: `fac_compliance_alert_guard` (HIS41); 1 CHECK (`fac_compliance_alert_shape`) | SELECT, INSERT, no UPDATE; his_report SELECT |


Enumerations:

| Enum type (database) | Values |
|---|---|
| `fac_priority` | `CRITICAL`, `HIGH`, `NORMAL`, `LOW` |
| `fac_asset_kind` | `BIOMEDICAL`, `FACILITY` |
| `fac_criticality` | `LIFE_SUPPORT`, `HIGH`, `NORMAL` |
| `fac_asset_status` | `IN_SERVICE`, `OUT_OF_SERVICE`, `RETIRED` |
| `fac_contract_kind` | `WARRANTY`, `AMC`, `CMC` |
| `fac_request_state` | `NEW`, `ASSIGNED`, `IN_PROGRESS`, `DONE`, `CLOSED`, `CANCELLED` |
| `fac_request_category` | `ELECTRICAL`, `PLUMBING`, `CIVIL`, `CARPENTRY`, `AIR_CONDITIONING`, `LIFT`, `MEDICAL_GAS`, `BIOMEDICAL`, `OTHER` |
| `fac_request_event_kind` | `RAISED`, `ASSIGNED`, `REASSIGNED`, `STARTED`, `WAITING_FOR_PARTS`, `PARTS_RECEIVED`, `WORK_DONE`, `SIGNED_OFF`, `NOT_FIXED`, `CLOSED_WITHOUT_SIGN_OFF`, `CANCELLED`, `PHOTO_ADDED`, `ESCALATED`, `BREAKDOWN_LOGGED` |
| `fac_overdue_kind` | `NOT_ASSIGNED`, `NOT_DONE` |
| `fac_done_by_kind` | `INTERNAL`, `VENDOR` |
| `fac_pm_result` | `OK`, `NEEDS_REPAIR` |
| `fac_calibration_result` | `PASS`, `FAIL` |
| `fac_risk_level` | `HIGH`, `MODERATE`, `LOW` |
| `fac_clean_slot_kind` | `ROUTINE`, `DEEP` |
| `fac_clean_round_kind` | `ROUTINE`, `DEEP`, `EXTRA`, `REDO` |
| `fac_clean_round_state` | `DUE`, `DONE`, `PASSED`, `FAILED`, `MISSED`, `CANCELLED` |
| `fac_clean_urgency` | `URGENT`, `NORMAL` |
| `fac_waste_category` | `YELLOW`, `RED`, `WHITE`, `BLUE` |
| `fac_licence_kind` | `CLINICAL_ESTABLISHMENT`, `FIRE_SAFETY`, `POLLUTION_CONTROL`, `BIOMEDICAL_WASTE`, `RADIATION`, `DRUG`, `NDPS`, `PCPNDT`, `BLOOD_BANK`, `LIFT`, `FOOD_SAFETY`, `TRADE`, `OTHER` |
| `fac_licence_state` | `ACTIVE`, `SURRENDERED` |
| `fac_renewal_status` | `OPEN`, `RENEWED`, `ABANDONED` |
| `fac_duty_kind` | `INSPECTION`, `DRILL`, `TEST`, `RETURN`, `AUDIT`, `OTHER` |
| `fac_duty_mode` | `FROM_DONE`, `FIXED` |
| `fac_alert_subject` | `LICENCE`, `DUTY` |
| `fac_alert_threshold` | `LEAD`, `DAYS_30`, `DAYS_7`, `EXPIRED`, `OVERDUE` |


Guard code: HIS41 (all facilities tables).

## 5. State machines

**Maintenance request** (`shared/src/facilities-rules.js`, `REQUEST_TRANSITIONS`; the database guard also refuses other moves; each move is written as a `fac_request_event`). "Waiting for parts" is a mark on an assigned or in-progress request, not a state:

```mermaid
stateDiagram-v2
  [*] --> NEW
  NEW --> ASSIGNED
  NEW --> CANCELLED
  ASSIGNED --> ASSIGNED
  ASSIGNED --> IN_PROGRESS
  ASSIGNED --> CANCELLED
  IN_PROGRESS --> ASSIGNED
  IN_PROGRESS --> DONE
  IN_PROGRESS --> CANCELLED
  DONE --> CLOSED
  DONE --> ASSIGNED
  CANCELLED --> [*]
  CLOSED --> [*]
```


**Cleaning round** (`ROUND_TRANSITIONS` in `facilities-compliance-rules.js`):

```mermaid
stateDiagram-v2
  [*] --> DUE
  DUE --> DONE
  DUE --> MISSED
  DUE --> CANCELLED
  DONE --> PASSED
  DONE --> FAILED
  MISSED --> [*]
  CANCELLED --> [*]
  PASSED --> [*]
  FAILED --> [*]
```


**Asset**: `IN_SERVICE` and `OUT_OF_SERVICE` move both ways as breakdowns open and close; `RETIRED` is final. **Licence**: `ACTIVE` or `SURRENDERED`; a renewal is `OPEN`, then `RENEWED` or `ABANDONED`.

## 6. Approval kinds

None. (The sign-off of a fixed fault is a role action, not an approval request.)

## 7. Jobs, signals and measures

| Job (queue name) | Label on the Background jobs screen | Schedule (hospital time) | Key kind | Deadline / staleness | Registered by |
|---|---|---|---|---|---|
| `facilities.escalations` | Escalate late maintenance requests | `*/15 * * * *` (every 15 min) | TICK | overdue after 60 min without a success | module `/facilities` |
| `facilities.cleaning_rounds` | Make today's cleaning rounds | `5 0 * * *` (daily 00:05) | DATE | 02:00 on the key's day | module `/facilities` |
| `facilities.compliance_alerts` | Raise licence and statutory duty alerts | `20 0 * * *` (daily 00:20) | DATE | 03:00 on the key's day | module `/facilities` |


| Kind | Code |
|---|---|
| red-flag signal | `facilities.licence_expired` |
| red-flag signal | `facilities.duty_overdue` |
| red-flag signal | `facilities.waste_stored_long` |


## 8. Frontend screens

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/facilities/requests/new` | `ReportFaultPage` | (reached from another page) | any signed-in login |
| `/facilities/requests/mine` | `MyRequestsPage` | My maintenance requests | any signed-in login |
| `/facilities/requests/:id` | `RequestPage` | (reached from another page) | any signed-in login |
| `/facilities/requests` | `RequestsPage` | Maintenance requests | `facilities.request.read` (hospital-wide) |
| `/facilities/critical` | `CriticalPage` | Critical maintenance | `facilities.request.read` (hospital-wide) |
| `/facilities/requests/work` | `MyWorkPage` | My work | `facilities.request.work` |
| `/facilities/requests/sign-off` | `SignOffPage` | Sign off | `facilities.request.sign_off` |
| `/facilities/limits` | `LimitsPage` | Priority limits | guard RequireAnyPermission |
| `/facilities/assets` | `AssetsPage` | Assets | `facilities.asset.read` |
| `/facilities/assets/:assetId` | `AssetPage` | (reached from another page) | `facilities.asset.read` |
| `/facilities/assets/new` | `RegisterAssetPage` | (reached from another page) | `facilities.asset.manage` |
| `/facilities/upkeep/due` | `DuePage` | PM and calibration due | `facilities.asset.read` |
| `/facilities/upkeep/contracts-ending` | `ContractsEndingPage` | Contracts ending | `facilities.asset.read` |
| `/facilities/breakdowns` | `BreakdownsPage` | Breakdowns | `facilities.asset.read` |
| `/facilities/breakdowns/:breakdownId` | `BreakdownPage` | (reached from another page) | `facilities.asset.read` |
| `/facilities/downtime` | `DowntimeReportPage` | (reached from another page) | `facilities.asset.read` |
| `/facilities/cleaning/rounds` | `RoundsPage` | Cleaning rounds | guard RequireAnyPermission |
| `/facilities/cleaning/schedules` | `SchedulesPage` | Cleaning schedules | guard RequireAnyPermission |
| `/facilities/cleaning/compliance` | `CompliancePage` | Cleaning compliance | guard RequireAnyPermission |
| `/facilities/cleaning/extra` | `ExtraPage` | Extra cleaning | `facilities.cleaning.request` |
| `/facilities/waste/bags` | `WasteBagsPage` | Waste bags | `facilities.waste.record` |
| `/facilities/waste/handover` | `WasteHandoverPage` | Waste handover | `facilities.waste.handover` (hospital-wide) |
| `/facilities/waste/report` | `WasteReportPage` | Waste report | `facilities.waste.read` |
| `/facilities/waste/handovers/:handoverId` | `HandoverPage` | (reached from another page) | `facilities.waste.read` (hospital-wide) |
| `/facilities/licences` | `LicencesPage` | Licences | guard RequireAnyPermission |
| `/facilities/duties` | `DutiesPage` | Statutory duties | guard RequireAnyPermission |
| `/facilities/calendar` | `CalendarPage` | Statutory calendar | guard RequireAnyPermission |
| `/facilities/expired-licences` | `ExpiredLicencesPage` | Expired licences | guard RequireAnyPermission |
| `/facilities/licences/:licenceId` | `LicencePage` | (reached from another page) | guard RequireAnyPermission |
| `/facilities/duties/:dutyId` | `DutyPage` | (reached from another page) | guard RequireAnyPermission |
| `/facilities/licence-alerts` | `AlertsPage` | Licence alerts | guard RequireAnyPermission |
| `/facilities/my-compliance` | `MyCompliancePage` | My licences and duties | `facilities.compliance.work` (hospital-wide) |


## 9. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `area_inactive` | 409: an inactive area takes no new slot and no extra cleaning |
| `area_slot_limit` | 409 { limit }: an area has at most 24 active slots |
| `asset_not_biomedical` | 422: only a biomedical asset can be linked to a radiology machine |
| `asset_retired` | 409: a retired asset takes no new request, PM, calibration, breakdown or contract |
| `assignee_not_allowed` | 422 { reason: ASSIGNEE_REFUSALS }: this person cannot be assigned this request |
| `breakdown_open` | 409 { breakdownId }: the asset already has an open breakdown (also: an asset with one cannot be retired) |
| `close_too_early` | 409 { opensAt }: a request waits 72 hours for sign-off before it can be closed without it |
| `duty_done_not_allowed` | 422 { reason: DUTY_DONE_PROBLEMS }: the date done is in the future or before the previous record |
| `duty_inactive` | 409: an inactive or complete duty takes no record done |
| `facility_time_not_allowed` | 422 { reason: TIME_PROBLEMS }: a PM, calibration or breakdown time is in the future, too long ago, or before the breakdown started |
| `handover_empty` | 409: no waiting entries to hand over |
| `inspect_own_round` | 403: nobody inspects a round they marked done |
| `licence_surrendered` | 409: a surrendered licence takes no term, renewal or change |
| `machine_linked` | 409: that machine is already linked to another asset |
| `no_open_breakdown` | 409: the asset has no open breakdown to put back in service |
| `no_staff_record` | 403: this login is not linked to an active staff record, so there are no shifts or leave of its own |
| `not_owner` | 403: only the owner or the administration head acts on this licence or duty |
| `not_your_request` | 403: only the assigned technician starts, pauses or finishes a request |
| `operator_authorisation_ended` | 409 { authorisedUntil }: the operator's authorisation had ended on the handover date |
| `operator_inactive` | 409: the operator is not active |
| `operator_weight_recorded` | 409: the operator's measured weight is already recorded for this handover |
| `owner_not_allowed` | 422: the person named as owner does not hold the permission to own licences and duties, or is not on active duty |
| `photo_exists` | 409: the request already has its one photo |
| `photo_not_image` | 415: the bytes are not a JPEG, PNG or WebP (the Content-Type header is not trusted), or the file does not parse cleanly |
| `photo_too_large` | 413 { limit }: the photo is over 2 MB |
| `renewal_not_open` | 409: the renewal was closed or abandoned already |
| `renewal_open` | 409 { renewalId }: the licence already has a renewal open |
| `request_not_open` | 409: the request is not in a state that allows this (another person moved it first); reload |
| `round_not_due` | 409: the round is not in a state that allows this (done, inspected, missed or cancelled already); reload |
| `round_window_not_open` | 409 { opensAt }: a round can be marked done from 30 minutes before it is due |
| `serial_number_in_use` | 409: this make already has an asset with this serial number |
| `sign_off_not_allowed` | 403: nobody signs off, or closes without sign-off, work they were assigned or marked done |
| `term_overlaps` | 409: this period overlaps another term of the same licence |
| `waste_date_not_allowed` | 422 { reason: WASTE_DATE_PROBLEMS }: today, or yesterday until 10:00; never in the future |
| `waste_entry_handed_over` | 409: the entry is already on a handover, so it cannot be corrected |
| `waste_entry_not_yours` | 403: only the person who recorded an entry or the waste in-charge corrects it |

