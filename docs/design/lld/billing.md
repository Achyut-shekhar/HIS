# LLD: billing (tariffs, charges, receipts, refunds, the inpatient bill, packages, insurance)

Checked against commit `de10916` on 2026-12-24. Route, table, kind, job and screen lists are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md) sections 5 and 7. Shared rules: `billing-limits.js`, `billing-control-rules.js`, `package-rules.js`, `insurance-rules.js`, `discharge-rules.js`, `approval-limit-rules.js` ([shared.md](shared.md)).

## 1. Purpose and workflow steps

Billing owns prices, the service catalogue, every charge, every receipt and refund, the day close, the inpatient account and bill, packages and the cashless-insurance tracker. The rule that governs the whole module: **clinical and front-office writes never accept a price. Prices come only from `resolvePrices`** (`features/pricing`), and every charge is an append-only row (a mistake is a reversal row, never an edit).

| Workflows step | Feature |
|---|---|
| Billing and insurance 1 (tariffs and packages) | `tariffs`, `tariff-changes`, `catalogue`, `catalogue-changes`, `price-lists`, `packages`, `package-attach`, `payer-change` |
| Billing 2 (charge capture) and its control | `charges` (charge exceptions), `not-billed` |
| Billing 3 (deposits) | `deposits` |
| Billing 4 (interim bill) | `ip-bill`, interim job |
| Billing 5 (discounts and concessions) | `discounts`, `concessions`, `limits`, `discount-report` |
| Billing 6 (final bill) | `ip-bill` |
| Billing 7 (payment and refund) | `receipts`, `cashier-sessions`, `refunds`, `dues` |
| Billing 8 (day close) | `day-close` |
| Front office 3 (fee) | `receipts` and `charges` (`postFee`, `collectFee`) used by OPD |
| Cashless insurance and government schemes 1 to 6 | `insurance` |

Decision records: [0003 tariffs and approvals](../../decisions/0003-tariffs-and-approvals.md), [0008 OPD orders and bill](../../decisions/0008-opd-orders-and-bill.md), [0013 discounts, refunds, day close](../../decisions/0013-discounts-refunds-day-close.md), [0016](../../decisions/0016-radiology.md) (charge on study), [0020 admission, beds, deposits](../../decisions/0020-admission-beds.md), [0028 discharge and the inpatient bill](../../decisions/0028-discharge.md), [0029 stay ends](../../decisions/0029-stay-ends.md) (dues), [0031 billing, insurance and packages](../../decisions/0031-billing-insurance.md), [0032 billing controls](../../decisions/0032-billing-controls.md). Mounted at `/api/v1/billing` (`backend/src/modules/billing/index.js`); its public file exports `resolvePrices`, the charge posting functions and the approval kinds other modules call.

## 2. Features

| Feature | What it does | Key service functions |
|---|---|---|
| `pricing` | Resolves the price of a service for a price list on a date (the CASH list or a panel list); the only source of a price for every module | `resolvePrices`, `resolvePrice` |
| `catalogue`, `price-lists`, `tariffs` | Read the services, price lists and dated prices (`billing.tariff.read`, hospital-wide) | `listServices`, `getService`, `listTariffs`, `serviceTariffs` |
| `tariff-changes`, `catalogue-changes` | A maker proposes new prices (by form or CSV) or catalogue changes; a checker approves; the change applies as dated rows (kinds in section 6) | `proposeTariffChange`, `previewTariffChange`, `proposeCatalogueChange` |
| `charges` | One charge per ordered item (OPD fees, orders, medicines, inpatient bed days), reversal on cancel, charge exceptions (an item with no price) | `postFee`, `postMedicineCharge`, `creditMedicineReturn`, `reverseCharge`, `visitStatement`, `listChargeExceptions` |
| `receipts`, `cashier-sessions` | A receipt for a fee, for charges (with the items listed) or for a deposit, with a gap-free number (`RECEIPT_SERIES`); the cashier's own open session | `collectFee`, `collectCharges`, `openSession`, `closeSession` |
| `deposits` | Deposits on an admission, receipt of kind DEPOSIT | `takeDeposit`, `admissionDeposits` |
| `discounts`, `concessions`, `limits`, `discount-report` | OPD discounts and inpatient concessions through approvals; approval limits by role; the monthly discounts report and CSV | `proposeDiscount`, `proposeConcession`, `proposeLimitChange`, `discountReport` |
| `refunds` | Refund proposed, approved, then paid by a cashier (refund number `REFUND_SERIES`); refunds of a deposit left over at discharge | `proposeRefund`, `payRefund`, `searchRefunds` |
| `dues` | The Dues page: unpaid amounts of ended stays | `listDues` |
| `day-close` | Day close for a business date: cash, card and UPI totals matched to receipts; frozen after close; export | `previewDay`, `closeDay`, `exportDay` |
| `ip-bill` | The inpatient account, interim and final bills, settlement, refund of the deposit left over, discharge credit | `getAccount`, `makeBill`, `makeSystemInterim`, `collectSettlement`, `requestRefund`, `proposeCredit` |
| `packages`, `package-attach`, `payer-change` | Package master with dated versions; attach or remove a package on an admission; change of payer before the first charge | `proposePackageChange`, `proposeAttach`, `proposeRemove`, `proposePayerChange` |
| `insurance` | The insurance desk: a manual tracker of the claim in the payer's own portal (eligibility, pre-authorisation, query, enhancement, final approval, claim, payment, deductions, close); reports (outstanding, ageing, deduction reasons) | `getCase`, `saveEligibility`, `recordStep`, `closeClaim`, `outstanding`, `setPayerRule` |
| `not-billed` | Three lists of work done and not billed; the nightly check | `notBilled`, `nightlyCounts` |
| `settings` | Billing settings such as the interim-bill day | `putSettings` |

Design notes:

- **Money** is integer paise everywhere; conversion only through the shared money helpers. Amounts above a role's limit are refused at both approve and reject ("Above your limit", problem `above_approval_limit`).
- **Receipts and refunds** have gap-free numbers from `platform/numbering` (`nextInSeries`, inside the paying transaction, counter row locked last). A cashier has one open session; a payment needs it (`billing.payment.collect`, hospital-wide).
- **Packages**: how much a package covers is worked out in the database by one function, so the final bill and the screens cannot disagree (HIS35).
- **Insurance** is a manual tracker: nothing is sent to a payer (no NHCX or portal link is built).
- The overnight bed-day charges are posted by the inpatient module's midnight census calling billing's public file (see [inpatient.md](inpatient.md)).

## 3. Routes

Mounted at `/api/v1/billing`. Generated from the `*.routes.js` files. "Any of" means the route accepts any one of the listed permissions.


#### cashier-sessions

Source: `backend/src/modules/billing/features/cashier-sessions/cashier-sessions.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/cashier-sessions/current` | billing.payment.collect (hospital-wide) | - | - |
| POST | `/billing/cashier-sessions` | billing.payment.collect (hospital-wide) | - | `billing.cashier_session_open` |
| POST | `/billing/cashier-sessions/:id/close` | billing.payment.collect (hospital-wide) | - | - |

#### catalogue-changes

Source: `backend/src/modules/billing/features/catalogue-changes/catalogue-changes.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/billing/catalogue-changes/check` | billing.catalogue.propose (hospital-wide); billing.tariff.read (hospital-wide) | - | - |
| POST | `/billing/catalogue-changes` | billing.catalogue.propose (hospital-wide); billing.tariff.read (hospital-wide) | - | `billing.catalogue_change` |

#### catalogue

Source: `backend/src/modules/billing/features/catalogue/catalogue.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/services` | billing.tariff.read (hospital-wide) | - | - |
| GET | `/billing/services/:id` | billing.tariff.read (hospital-wide) | - | - |
| GET | `/billing/departments` | billing.tariff.read (hospital-wide) | - | - |

#### charges

Source: `backend/src/modules/billing/features/charges/charges.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/charge-exceptions` | billing.charge.read (hospital-wide) | - | - |
| POST | `/billing/charge-exceptions/:id/price` | billing.exception.price (hospital-wide) | - | `billing.exception_price` |

#### concessions

Source: `backend/src/modules/billing/features/concessions/concessions.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/admissions/:admissionId/concessions` | billing.concession.read (hospital-wide) | - | - |
| POST | `/billing/admissions/:admissionId/concessions` | billing.concession.propose (hospital-wide) | yes | `billing.concession_propose` |
| POST | `/billing/concessions/:id/withdraw` | billing.concession.propose (hospital-wide) | - | - |

#### day-close

Source: `backend/src/modules/billing/features/day-close/day-close.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/day-closes` | billing.day_close (hospital-wide) | - | - |
| GET | `/billing/day-closes/preview/:date` | billing.day_close (hospital-wide) | - | - |
| POST | `/billing/day-closes` | billing.day_close (hospital-wide) | - | `billing.day_close` |
| GET | `/billing/day-closes/:date/export` | billing.day_close (hospital-wide) | - | - |

#### deposits

Source: `backend/src/modules/billing/features/deposits/deposits.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/billing/deposits/search` | billing.deposit.read (hospital-wide) | - | - |
| POST | `/billing/deposits` | billing.deposit.collect (hospital-wide) | - | `billing.deposit_take` |
| GET | `/billing/admissions/:id/deposits` | any of: billing.deposit.read \| inpatient.admission.manage (hospital-wide) | - | - |

#### discount-report

Source: `backend/src/modules/billing/features/discount-report/discount-report.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/discounts/report` | billing.discount.read (hospital-wide) | - | - |
| GET | `/billing/discounts/report.csv` | billing.discount.read (hospital-wide) | - | - |

#### discounts

Source: `backend/src/modules/billing/features/discounts/discounts.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/billing/discounts/search` | billing.discount.read (hospital-wide) | - | - |
| POST | `/billing/discounts` | billing.discount.propose (hospital-wide); billing.discount.read (hospital-wide) | - | `billing.discount_propose` |
| POST | `/billing/discounts/:id/withdraw` | billing.discount.propose (hospital-wide) | - | - |
| GET | `/billing/discount-reasons` | any of: billing.discount.propose \| billing.discount.read \| billing.discount.approve (hospital-wide) | - | - |

#### dues

Source: `backend/src/modules/billing/features/dues/dues.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/dues` | billing.dues.read (hospital-wide) | - | - |

#### insurance

Source: `backend/src/modules/billing/features/insurance/insurance.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/billing/insurance/cases/search` | billing.insurance.read (hospital-wide) | - | - |
| GET | `/billing/insurance/cases/:id` | billing.insurance.read (hospital-wide) | - | - |
| GET | `/billing/admissions/:admissionId/insurance` | billing.insurance.read (hospital-wide) | - | - |
| PUT | `/billing/insurance/cases/:id/eligibility` | billing.insurance.write (hospital-wide) | - | - |
| POST | `/billing/insurance/cases/:id/events` | billing.insurance.write (hospital-wide) | - | `billing.insurance_step` |
| POST | `/billing/insurance/cases/:id/close` | any of: billing.insurance.write \| billing.claim.close.propose | - | `billing.insurance_close` |
| POST | `/billing/insurance/cases/:id/payer-credit` | billing.discharge_credit.propose (hospital-wide) | - | `billing.insurance_payer_credit` |
| GET | `/billing/insurance/cases/:id/preauth-form` | billing.insurance.read (hospital-wide) | - | - |
| GET | `/billing/insurance/outstanding` | billing.insurance.read (hospital-wide) | - | - |
| GET | `/billing/insurance/deductions` | billing.insurance.read (hospital-wide) | - | - |
| GET | `/billing/insurance/deduction-reasons` | billing.insurance.read (hospital-wide) | - | - |
| GET | `/billing/insurance/payer-rules` | billing.insurance.read (hospital-wide) | - | - |
| PUT | `/billing/insurance/payer-rules/:priceListId` | billing.insurance.rules (hospital-wide) | - | - |

#### ip-bill

Source: `backend/src/modules/billing/features/ip-bill/ip-bill.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/billing/ip-accounts/search` | billing.ip_bill.read (hospital-wide) | - | - |
| GET | `/billing/admissions/:id/bill` | billing.ip_bill.read (hospital-wide) | - | - |
| POST | `/billing/admissions/:id/bill/interim` | billing.ip_bill.make (hospital-wide) | - | `billing.ip_bill_make_interim` |
| POST | `/billing/admissions/:id/bill/final` | billing.ip_bill.make (hospital-wide) | - | `billing.ip_bill_make_final` |
| POST | `/billing/admissions/:id/bill/final/again` | billing.ip_bill.make (hospital-wide) | - | `billing.ip_bill_make_final_again` |
| GET | `/billing/ip-bills/:id` | billing.ip_bill.read (hospital-wide) | - | - |
| GET | `/billing/ip-bills/:id/print` | billing.ip_bill.read (hospital-wide) | - | - |
| POST | `/billing/admissions/:id/settlement` | billing.settlement.collect (hospital-wide) | - | `billing.settlement_collect` |
| POST | `/billing/admissions/:id/bill/refund-request` | billing.refund.propose (hospital-wide) | - | `billing.ip_refund_request` |
| POST | `/billing/admissions/:id/bill/discharge-credit` | billing.discharge_credit.propose (hospital-wide) | - | `billing.discharge_credit_propose` |

#### limits

Source: `backend/src/modules/billing/features/limits/limits.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/approval-limits` | billing.approval_limit.read (hospital-wide) | - | - |
| POST | `/billing/approval-limit-changes` | billing.approval_limit.change.propose (hospital-wide) | yes | `billing.approval_limit_change_propose` |

#### not-billed

Source: `backend/src/modules/billing/features/not-billed/not-billed.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/not-billed` | billing.not_billed.read (hospital-wide) | - | - |

#### package-attach

Source: `backend/src/modules/billing/features/package-attach/attach.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/admissions/:admissionId/package` | billing.package.read (hospital-wide) | - | - |
| POST | `/billing/admissions/:admissionId/package` | billing.package.attach.propose (hospital-wide) | - | `billing.package_attach_propose` |
| POST | `/billing/admissions/:admissionId/package/remove` | billing.package.attach.propose (hospital-wide) | - | `billing.package_remove_propose` |

#### packages

Source: `backend/src/modules/billing/features/packages/packages.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/packages` | billing.package.read (hospital-wide) | - | - |
| GET | `/billing/packages/:id` | billing.package.read (hospital-wide) | - | - |
| POST | `/billing/package-changes` | billing.package.change.propose (hospital-wide) | - | `billing.package_change_propose` |

#### payer-change

Source: `backend/src/modules/billing/features/payer-change/payer-change.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/payers` | billing.payer.read (hospital-wide) | - | - |
| POST | `/billing/admissions/:admissionId/payer-change` | billing.payer.change.propose (hospital-wide) | - | `billing.payer_change_propose` |

#### price-lists

Source: `backend/src/modules/billing/features/price-lists/price-lists.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/price-lists` | billing.tariff.read (hospital-wide) | - | - |

#### receipts

Source: `backend/src/modules/billing/features/receipts/receipts.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/receipts/:id` | any of: billing.payment.collect \| billing.deposit.collect \| billing.deposit.read \| billing.settlement.collect \| billing.ip_bill.read (hospital-wide) | - | - |

#### refunds

Source: `backend/src/modules/billing/features/refunds/refunds.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/billing/refunds/search` | billing.refund.read (hospital-wide) | - | - |
| GET | `/billing/refunds/to-pay` | billing.refund.read (hospital-wide) | - | - |
| POST | `/billing/refunds` | billing.refund.propose (hospital-wide); billing.refund.read (hospital-wide) | - | `billing.refund_propose` |
| POST | `/billing/refunds/:id/withdraw` | billing.refund.propose (hospital-wide) | - | - |
| POST | `/billing/refunds/:id/pay` | billing.payment.collect (hospital-wide) | - | `billing.refund_pay` |
| GET | `/billing/refunds/:id` | billing.refund.read (hospital-wide) | - | - |
| GET | `/billing/refund-reasons` | any of: billing.refund.propose \| billing.refund.read \| billing.refund.approve (hospital-wide) | - | - |

#### settings

Source: `backend/src/modules/billing/features/settings/settings.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/settings` | billing.approval_limit.read (hospital-wide) | - | - |
| PUT | `/billing/settings` | billing.approval_limit.change.propose (hospital-wide) | yes | - |

#### tariff-changes

Source: `backend/src/modules/billing/features/tariff-changes/tariff-changes.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/billing/tariff-changes/check` | billing.tariff.propose (hospital-wide); billing.tariff.read (hospital-wide) | - | - |
| POST | `/billing/tariff-changes` | billing.tariff.propose (hospital-wide); billing.tariff.read (hospital-wide) | - | `billing.tariff_change` |

#### tariffs

Source: `backend/src/modules/billing/features/tariffs/tariffs.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/billing/services/:id/tariffs` | billing.tariff.read (hospital-wide) | - | - |
| GET | `/billing/price-lists/:id/tariffs` | billing.tariff.read (hospital-wide) | - | - |


## 4. Tables


Schema file `backend/prisma/schema/billing.prisma`; ER diagram: [er/billing.md](../er/billing.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `billable_service` | FK: department_id→department; cols: code, name, doctor_pricing, active | full | triggers: `billable_service_before_write` (HIS06); 3 CHECKs (`billable_service_code_shape`, `billable_service_name_clean`, `billable_service_version_nonneg`) | SELECT, INSERT, UPDATE(6 columns); his_report SELECT |
| `price_list` | state: payer_type (billing_payer_type); cols: code, name, fallback_to_cash, active | full | triggers: `price_list_before_write` (HIS06); 4 CHECKs (`price_list_code_shape`, `price_list_name_clean`, `price_list_cash_shape`, …) | SELECT, INSERT, UPDATE(2 columns); his_report SELECT |
| `tariff` | FK: price_list_id→price_list, service_id→billable_service, doctor_id→staff, change_line_id→tariff_change_line; cols: amount_paise, valid_from, valid_to | full | triggers: `tariff_before_write` (HIS05); EXCLUDE: `tariff_no_overlap`; 4 CHECKs (`tariff_amount_range`, `tariff_doctor_not_nil`, `tariff_valid_order`, …) | SELECT, INSERT, UPDATE(1 column); his_report SELECT |
| `tariff_change` | cols: effective_from, note, file_name, file_sha256 | full | 4 CHECKs (`tariff_change_effective_window`, `tariff_change_line_count`, `tariff_change_note`, …) | SELECT, INSERT, no UPDATE |
| `tariff_change_line` | FK: tariff_change_id→tariff_change, price_list_id→price_list, service_id→billable_service, doctor_id→staff +1; cols: line_no, source_row, amount_paise, basis_amount_paise | stamp | triggers: `tariff_change_line_frozen` (HIS05); 3 CHECKs (`tariff_change_line_numbers`, `tariff_change_line_amount`, `tariff_change_line_doctor_not_nil`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `catalogue_change` | cols: note, file_name, file_sha256, line_count | full | 3 CHECKs (`catalogue_change_line_count`, `catalogue_change_note`, `catalogue_change_source_shape`) | SELECT, INSERT, no UPDATE |
| `catalogue_change_line` | FK: catalogue_change_id→catalogue_change, service_id→billable_service, price_list_id→price_list, department_id→department; state: payer_type (billing_payer_type); cols: line_no, source_row, code, basis_version | stamp | triggers: `catalogue_change_line_frozen` (HIS06); 3 CHECKs (`catalogue_change_line_numbers`, `catalogue_change_line_name`, `catalogue_change_line_shape`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `charge` | FK: patient_id→patient, encounter_id→encounter, service_id→billable_service, doctor_staff_id→staff +2; state: source_type (billing_charge_source), entry_type (billing_charge_entry); cols: source_id, amount_paise, service_date, description | full | triggers: `charge_exception_priced` (HIS12), `charge_guard` (HIS12); 3 CHECKs (`charge_amount_range`, `charge_source_is_visit`, `charge_source_shape`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `charge_exception` | FK: patient_id→patient, encounter_id→encounter, service_id→billable_service, doctor_staff_id→staff +3; state: source_type (billing_charge_source); cols: source_id, service_date, resolved_at, quantity | full | triggers: `charge_exception_guard` (HIS12); 4 CHECKs (`charge_exception_source_is_visit`, `charge_exception_resolved_together`, `charge_exception_quantity_shape`, …) | SELECT, INSERT, UPDATE(3 columns); his_report SELECT |
| `cashier_session` | FK: cashier_user_id→app_user; state: status (billing_cashier_session_status); cols: counter_name, business_date, opening_float_paise, opened_at | full | triggers: `cashier_session_guard` (HIS12), `billing_closed_day_session` (HIS12); 5 CHECKs (`cashier_session_counter_name`, `cashier_session_version_nonneg`, `cashier_session_close_shape`, …) | SELECT, INSERT, UPDATE(5 columns) |
| `receipt` | FK: cashier_session_id→cashier_session, patient_id→patient, encounter_id→encounter; state: kind (billing_receipt_kind); cols: receipt_no, amount_paise, reference | full | triggers: `receipt_guard` (HIS12/HIS23/HIS32), `receipt_balanced` (HIS12), `billing_closed_day_receipt` (HIS12); 3 CHECKs (`receipt_no_shape`, `receipt_amount_range`, `receipt_reference`) | SELECT, INSERT, no UPDATE |
| `receipt_allocation` | FK: receipt_id→receipt, charge_id→charge; cols: amount_paise | full | triggers: `receipt_allocation_guard` (HIS12), `receipt_allocation_balanced` (HIS12); 1 CHECK (`receipt_allocation_amount_range`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `billing_discount_reason` | cols: code, name, note_required, active | none (reference lookup, seeded by migration; the hospital edits it later through the owner role) | 2 CHECKs (`billing_discount_reason_code`, `billing_discount_reason_name`) | SELECT, no UPDATE; his_report SELECT |
| `billing_refund_reason` | cols: code, name, note_required, active | none (reference lookup, seeded by migration; the hospital edits it later through the owner role) | 2 CHECKs (`billing_refund_reason_code`, `billing_refund_reason_name`) | SELECT, no UPDATE; his_report SELECT |
| `billing_discount` | FK: charge_id→charge, reason_code→billing_discount_reason; state: status (billing_discount_status); cols: amount_paise, note | full | triggers: `billing_discount_guard` (HIS12), `billing_discount_limit_guard` (HIS36); 3 CHECKs (`billing_discount_amount`, `billing_discount_version_nonneg`, `billing_discount_note_clean`) | SELECT, INSERT, UPDATE(2 columns) |
| `billing_refund` | FK: charge_id→charge, receipt_id→receipt, reason_code→billing_refund_reason, cashier_session_id→cashier_session +1; state: status (billing_refund_status); cols: amount_paise, note, refund_no, reference | full | triggers: `billing_refund_guard` (HIS12/HIS23/HIS33), `billing_refund_applied` (HIS12), `billing_closed_day_refund` (HIS12); 8 CHECKs (`billing_refund_version_nonneg`, `billing_refund_amount`, `billing_refund_note_clean`, …) | SELECT, INSERT, UPDATE(9 columns) |
| `billing_day_close` | cols: business_date, session_count, receipt_count, refund_count | full | triggers: `billing_day_close_guard` (HIS12); 2 CHECKs (`billing_day_close_amounts`, `billing_day_close_reason`) | SELECT, INSERT, no UPDATE |
| `charge_credit` | FK: charge_id→charge, patient_id→patient, encounter_id→encounter, return_id→ip_med_return; cols: units, amount_paise | full | triggers: `charge_credit_guard` (HIS28); 1 CHECK (`charge_credit_shape`) | SELECT, INSERT, no UPDATE |
| `ip_bill` | FK: admission_id→admission, patient_id→patient, encounter_id→encounter, price_list_id→price_list +2; cols: number, kind, status, made_at | full | triggers: `ip_bill_guard` (HIS32), `ip_bill_balanced` (HIS32), `ip_bill_superseded_has_successor` (HIS32); 1 CHECK (`ip_bill_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `ip_bill_line` | FK: bill_id→ip_bill, charge_id→charge, credit_id→charge_credit, concession_id→ip_concession; cols: line_no, service_date, category, kind | full | triggers: `ip_bill_line_guard` (HIS32); 1 CHECK (`ip_bill_line_shape`) | SELECT, INSERT, no UPDATE |
| `ip_discharge_credit` | FK: admission_id→admission, patient_id→patient, final_bill_id→ip_bill, case_id→ins_case; cols: amount_paise, reason, payer_reference, note | full | triggers: `ip_discharge_credit_guard` (HIS32/HIS35); 2 CHECKs (`ip_discharge_credit_shape`, `ip_discharge_credit_case_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `billing_approval_limit` | FK: change_id→billing_limit_change; cols: role_code, scope, max_paise, valid_from | full | triggers: `billing_approval_limit_guard` (HIS36); EXCLUDE: `billing_approval_limit_one_at_a_time`; 1 CHECK (`billing_approval_limit_shape`) | SELECT, INSERT, UPDATE(1 column) |
| `billing_limit_change` | cols: role_code, scope, max_paise, reason | full | triggers: `billing_limit_change_guard` (HIS36); 1 CHECK (`billing_limit_change_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `ip_concession` | FK: admission_id→admission, encounter_id→encounter, patient_id→patient, reason_code→billing_discount_reason; cols: amount_paise, note, status, decided_at | full | triggers: `ip_concession_guard` (HIS36); 1 CHECK (`ip_concession_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `billing_setting` | cols: singleton, interim_every_days | full | triggers: `billing_setting_guard` (HIS36), `billing_setting_no_delete` (HIS36); 1 CHECK (`billing_setting_shape`) | SELECT, UPDATE(2 columns) |

Schema file `backend/prisma/schema/packages.prisma`; ER diagram: [er/packages.md](../er/packages.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `billing_package` | cols: code, name, description, status | full | triggers: `billing_package_guard` (HIS35); 1 CHECK (`billing_package_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `billing_package_version` | FK: package_id→billing_package; cols: version_no, valid_from, bed_days, bed_class | full | triggers: `billing_package_version_guard` (HIS35); 1 CHECK (`billing_package_version_shape`) | SELECT, INSERT, no UPDATE |
| `billing_package_inclusion` | FK: version_id→billing_package_version, service_id→billable_service; cols: kind, category, limit_value | full | triggers: `billing_package_inclusion_guard` (HIS35); EXCLUDE: `billing_package_inclusion_no_duplicate`; 1 CHECK (`billing_package_inclusion_shape`) | SELECT, INSERT, no UPDATE |
| `billing_package_price` | FK: package_id→billing_package, price_list_id→price_list; cols: price_paise, valid_from, valid_to | full | triggers: `billing_package_price_guard` (HIS35); EXCLUDE: `billing_package_price_no_overlap`; 3 CHECKs (`billing_package_price_amount`, `billing_package_price_valid_order`, `billing_package_price_valid_from_not_past`) | SELECT, INSERT, UPDATE(1 column) |
| `billing_package_change` | FK: package_id→billing_package; cols: op, code, package_version, body | full | triggers: `billing_package_change_guard` (HIS35); 1 CHECK (`billing_package_change_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `ip_payer_change` | FK: admission_id→admission, patient_id→patient, from_price_list_id→price_list, to_price_list_id→price_list; cols: reason, status, decided_at | full | triggers: `ip_payer_change_guard` (HIS35); 1 CHECK (`ip_payer_change_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `ip_admission_package` | FK: admission_id→admission, patient_id→patient, package_id→billing_package, package_version_id→billing_package_version +1; cols: price_paise, status, reason, activated_at | full | triggers: `ip_admission_package_guard` (HIS35); 1 CHECK (`ip_admission_package_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `ip_package_change` | FK: admission_id→admission, patient_id→patient, admission_package_id→ip_admission_package; cols: operation, reason, status, decided_at | full | triggers: `ip_package_change_guard` (HIS35); 1 CHECK (`ip_package_change_shape`) | SELECT, INSERT, UPDATE(2 columns) |

Schema file `backend/prisma/schema/insurance.prisma`; ER diagram: [er/insurance.md](../er/insurance.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `ins_case` | FK: admission_id→admission, patient_id→patient, price_list_id→price_list; cols: status, status_since, query_from, requested_paise | full | triggers: `ins_case_guard` (HIS35); 1 CHECK (`ins_case_shape`) | SELECT, INSERT, UPDATE(11 columns) |
| `ins_case_eligibility` | FK: case_id→ins_case, price_list_id→price_list; cols: policy_number, member_name, relationship, policy_valid_until | full | triggers: `ins_case_eligibility_guard` (HIS35); 1 CHECK (`ins_case_eligibility_shape`) | SELECT, INSERT, no UPDATE |
| `ins_deduction_reason` | cols: code, label | full | triggers: `ins_deduction_reason_guard` (HIS35); 1 CHECK (`ins_deduction_reason_shape`) | SELECT, no UPDATE |
| `ins_case_event` | FK: case_id→ins_case, deduction_reason→ins_deduction_reason, release_id→record_release, close_id→ins_claim_close; cols: seq, kind, occurred_at, received_on | full | triggers: `ins_case_event_follow`, `ins_case_event_guard` (HIS35); 1 CHECK (`ins_case_event_shape`) | SELECT, INSERT, no UPDATE |
| `ins_claim_close` | FK: case_id→ins_case; cols: write_off_paise, reason, status, decided_at | full | triggers: `ins_claim_close_guard` (HIS35), `ins_claim_close_limit_guard` (HIS36); 1 CHECK (`ins_claim_close_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `ins_payer_rule` | FK: price_list_id→price_list; cols: claim_upload_days, note | full | triggers: `ins_payer_rule_guard` (HIS35); 1 CHECK (`ins_payer_rule_shape`) | SELECT, INSERT, no UPDATE |


Enumerations:

| Enum type (database) | Values |
|---|---|
| `billing_payer_type` | `CASH`, `CORPORATE`, `INSURER`, `TPA`, `GOVT_SCHEME` |
| `billing_service_category` | `CONSULTATION`, `INVESTIGATION`, `PROCEDURE`, `ACCOMMODATION`, `OTHER` |
| `billing_tariff_action` | `SET`, `END` |
| `billing_tariff_change_reason` | `NEW_SERVICE`, `REVISION`, `PANEL_AGREEMENT`, `CORRECTION`, `DISCONTINUE`, `OTHER` |
| `billing_change_source` | `FORM`, `CSV` |
| `billing_catalogue_op` | `SERVICE_CREATE`, `SERVICE_UPDATE`, `SERVICE_DEACTIVATE`, `PRICE_LIST_CREATE`, `PRICE_LIST_DEACTIVATE` |
| `billing_charge_source` | `OPD_CONSULTATION`, `OPD_ORDER_ITEM`, `PHARMACY_DISPENSE_LINE`, `IPD_BED_DAY`, `PHARMACY_IP_DISPENSE_LINE`, `OT_PROCEDURE`, `OT_ANAESTHESIA`, `OT_TIME`, `OT_ITEM_USE` |
| `billing_charge_entry` | `CHARGE`, `REVERSAL` |
| `billing_no_tariff_reason` | `NOT_IN_LIST`, `NOT_IN_LIST_OR_CASH` |
| `billing_cashier_session_status` | `OPEN`, `CLOSED` |
| `billing_payment_mode` | `CASH`, `CARD`, `UPI` |
| `billing_discount_status` | `PENDING`, `APPROVED`, `REJECTED`, `WITHDRAWN` |
| `billing_refund_status` | `PENDING`, `APPROVED`, `PAID`, `REJECTED`, `WITHDRAWN` |
| `billing_receipt_kind` | `CHARGES`, `DEPOSIT`, `SETTLEMENT` |


Guard codes seen on these tables (read from the migrated database): HIS12 (cash tables: charges, receipts, sessions, refunds, day close), HIS23 and HIS32 (receipts and refunds tied to admissions and discharge), HIS33 (refund and stay-end rules), HIS35 (packages, payer change, insurance case order), HIS36 (billing controls: limits, concessions).

## 5. State machines

**Refund** (database guard `billing_refund`):

```mermaid
stateDiagram-v2
  [*] --> PENDING
  APPROVED --> PAID
  PENDING --> APPROVED
  PENDING --> REJECTED
  PENDING --> WITHDRAWN
  PAID --> [*]
  REJECTED --> [*]
  WITHDRAWN --> [*]
```


The discount follows the generic approval states (`PENDING`, `APPROVED`, `REJECTED`, `WITHDRAWN`, see [platform.md](platform.md), section 5) with its own status enum in the table above.

**Inpatient bill.** A bill has a kind (`INTERIM` or `FINAL`) and a status (`LIVE` or `SUPERSEDED`; a final bill only). A final bill made before a concession or a package change is shown as "Not current" and is made again; the earlier one becomes `SUPERSEDED`. The account moves Open, Interim, Final, Settled (workflows status reference); a deposit left over is refunded (refund due, then settled).

**Insurance case** (`shared/src/insurance-rules.js`, `ALLOWED_STEPS` and `statusAfterStep`; the database refuses any other order, HIS35):

```mermaid
stateDiagram-v2
    [*] --> ELIGIBILITY
    ELIGIBILITY --> PREAUTH_SENT : pre-authorisation sent
    PREAUTH_SENT --> QUERY : query received
    PREAUTH_SENT --> APPROVED : approved
    PREAUTH_SENT --> DENIED : denied
    DENIED --> PREAUTH_SENT : sent again
    QUERY --> PREAUTH_SENT : answered (back to where it was)
    APPROVED --> ENHANCEMENT_SENT : enhancement sent
    ENHANCEMENT_SENT --> APPROVED : approved or refused
    APPROVED --> FINAL_SENT : final approval sent
    FINAL_SENT --> FINAL_APPROVED : final approval received
    FINAL_APPROVED --> CLAIM_SUBMITTED : claim submitted
    CLAIM_SUBMITTED --> SETTLED : outstanding reaches 0
    CLAIM_SUBMITTED --> CLOSED : write-off approved by the billing head
    DENIED --> CLOSED : closed
    SETTLED --> CLOSED : closed
    ELIGIBILITY --> CANCELLED : admission cancelled
    CLOSED --> [*]
    CANCELLED --> [*]
```

A query (`QUERY`) can also come on an enhancement or the final request and returns to `ENHANCEMENT_SENT` or `FINAL_SENT` when answered. Payments, deductions and rejections keep the case in `CLAIM_SUBMITTED` until the outstanding amount is 0.

## 6. Approval kinds

| Kind | Title | Approver permission | Read permission | Lock | Re-auth | Two-step | Source |
|---|---|---|---|---|---|---|---|
| `billing.catalogue_change` | Catalogue change | `billing.catalogue.approve` | `billing.tariff.read` | `billing.tariff` | no | no | `backend/src/modules/billing/features/catalogue-changes/catalogue-change.kind.js` |
| `billing.ip_concession` | Inpatient concession | `billing.concession.approve` | `billing.concession.read` | `billing.ip_concession` | yes | no | `backend/src/modules/billing/features/concessions/concession.kind.js` |
| `billing.discount` | Discount | `billing.discount.approve` | `billing.discount.read` | `billing.discount` | yes | no | `backend/src/modules/billing/features/discounts/discount.kind.js` |
| `billing.claim_close` | Claim write-off | `billing.claim.close.approve` | `billing.insurance.read` | `billing.claim_close` | yes | no | `backend/src/modules/billing/features/insurance/claim-close.kind.js` |
| `billing.discharge_credit` | Discharge credit | `billing.discharge_credit.approve` | `billing.ip_bill.read` | `billing.discharge_credit` | yes | no | `backend/src/modules/billing/features/ip-bill/discharge-credit.kind.js` |
| `billing.approval_limit_change` | Approval limit change | `billing.approval_limit.change.approve` | `billing.approval_limit.read` | `billing.approval_limit` | yes | no | `backend/src/modules/billing/features/limits/limit-change.kind.js` |
| `billing.package_attach` | Package on an admission | `billing.package.attach.approve` | `billing.package.read` | `billing.package_attach` | yes | no | `backend/src/modules/billing/features/package-attach/package-attach.kind.js` |
| `billing.package_change` | Package change | `billing.package.change.approve` | `billing.package.read` | `billing.package_change` | yes | no | `backend/src/modules/billing/features/packages/package-change.kind.js` |
| `billing.payer_change` | Change of payer | `billing.payer.change.approve` | `billing.payer.read` | `billing.payer_change` | yes | no | `backend/src/modules/billing/features/payer-change/payer-change.kind.js` |
| `billing.refund` | Refund | `billing.refund.approve` | `billing.refund.read` | `billing.refund` | yes | no | `backend/src/modules/billing/features/refunds/refund.kind.js` |
| `billing.tariff_change` | Tariff change | `billing.tariff.approve` | `billing.tariff.read` | `billing.tariff` | no | no | `backend/src/modules/billing/features/tariff-changes/tariff-change.kind.js` |


`apply` in short: `billing.tariff_change` and `billing.catalogue_change` write the dated tariff and catalogue rows (they share the lock `billing.tariff`); `billing.discount`, `billing.ip_concession` and `billing.refund` record the approved amount (a refund is then paid by a cashier); `billing.package_change` writes a new package version; `billing.package_attach` attaches a package to an admission; `billing.payer_change` sets the admission's payer; `billing.discharge_credit` and `billing.claim_close` post a credit or a write-off; `billing.approval_limit_change` writes a new approval limit. Limits by role apply to approve and reject alike.

## 7. Jobs, signals and measures

| Job (queue name) | Label on the Background jobs screen | Schedule (hospital time) | Key kind | Deadline / staleness | Registered by |
|---|---|---|---|---|---|
| `billing.not_billed_check` | Check for work done and not billed | `0 2 * * *` (daily 02:00) | DATE | 08:00 on the key's day | module `/billing` |
| `billing.interim_bills` | Interim bills on the set day | `0 6 * * *` (daily 06:00) | DATE | 10:00 on the key's day | module `/billing` |


| Kind | Code |
|---|---|
| red-flag signal | `billing.day_close_pending` |
| red-flag signal | `billing.not_billed` |
| daily measure | `billing.collections` |


`billing.not_billed_check` counts work done and not billed; a count above 0 ends the run as `NEEDS_REVIEW` (a job-run status, shown on the Background jobs screen) instead of `SUCCEEDED`. `billing.interim_bills` makes a system interim bill for each admission whose interim day has come.

## 8. Frontend screens

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/opd/visits/:visitId/bill` | `BillPage` | (reached from another page) | guard RequireAnyPermission |
| `/billing/cashier` | `CashierPage` | Cashier | `billing.payment.collect` (hospital-wide) |
| `/billing/cashier/receipts/:receiptId` | `ReceiptPage` | (reached from another page) | `billing.payment.collect` (hospital-wide) |
| `/billing/cashier/refunds/:refundId` | `RefundVoucherPage` | (reached from another page) | `billing.payment.collect` (hospital-wide) |
| `/billing/deposits` | `DepositsPage` | Deposits | `billing.deposit.read` (hospital-wide) |
| `/billing/deposits/:admissionId` | `DepositPage` | (reached from another page) | `billing.deposit.read` (hospital-wide) |
| `/billing/deposits/receipts/:receiptId` | `ReceiptPage` | (reached from another page) | guard RequireAnyPermission |
| `/billing/inpatient-bills` | `IpBillsPage` | Inpatient bills | `billing.ip_bill.read` (hospital-wide) |
| `/billing/inpatient-bills/:admissionId` | `IpBillPage` | (reached from another page) | `billing.ip_bill.read` (hospital-wide) |
| `/billing/inpatient-bills/:admissionId/bills/:billId` | `IpBillSnapshotPage` | (reached from another page) | `billing.ip_bill.read` (hospital-wide) |
| `/billing/packages` | `PackagesPage` | Packages | `billing.package.read` (hospital-wide) |
| `/billing/packages/:packageId` | `PackagePage` | (reached from another page) | `billing.package.read` (hospital-wide) |
| `/billing/dues` | `DuesPage` | Dues | `billing.dues.read` (hospital-wide) |
| `/billing/insurance` | `InsuranceCasesPage` | Insurance cases | `billing.insurance.read` (hospital-wide) |
| `/billing/insurance/outstanding` | `OutstandingPage` | Outstanding claims | `billing.insurance.read` (hospital-wide) |
| `/billing/insurance/deductions` | `DeductionsPage` | Deductions by reason | `billing.insurance.read` (hospital-wide) |
| `/billing/insurance/upload-days` | `PayerRulesPage` | Claim upload days | `billing.insurance.read` (hospital-wide) |
| `/billing/insurance/:caseId` | `InsuranceCasePage` | (reached from another page) | `billing.insurance.read` (hospital-wide) |
| `/billing/charge-exceptions` | `ChargeExceptionsPage` | Charge exceptions | `billing.charge.read` (hospital-wide) |
| `/billing/orders-due` | `UnpaidOrdersPage` | Unpaid orders | `billing.charge.read` (hospital-wide) |
| `/billing/discounts` | `DiscountsPage` | Discounts | `billing.discount.read` (hospital-wide) |
| `/billing/approval-limits` | `ApprovalLimitsPage` | Approval limits | `billing.approval_limit.read` (hospital-wide) |
| `/billing/not-billed` | `NotBilledPage` | Not billed | `billing.not_billed.read` (hospital-wide) |
| `/billing/day-close` | `DayClosePage` | Day close | `billing.day_close` (hospital-wide) |
| `/billing/refunds` | `RefundsPage` | Refunds | `billing.refund.read` (hospital-wide) |
| `/billing` | `CataloguePage` | Catalogue and prices | `billing.tariff.read` (hospital-wide) |
| `/billing/services/:serviceId` | `ServicePage` | (reached from another page) | `billing.tariff.read` (hospital-wide) |
| `/billing/changes/new` | `ProposeChangePage` | Propose a price change | `billing.tariff.read` (hospital-wide) + `billing.tariff.propose` (hospital-wide) |
| `/billing/catalogue/changes/new` | `CatalogueChangePage` | Propose a catalogue change | `billing.tariff.read` (hospital-wide) + `billing.catalogue.propose` (hospital-wide) |


## 9. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `above_approval_limit` | 403 { limitPaise, amountPaise }: the amount is above the limit of every role you hold for this kind (approve and reject both) |
| `admission_not_in_ward` | 409: the admission is not received in the ward (not yet, cancelled or ended), so it is read-only |
| `already_paid` | 409 { receiptId }: this visit's fee is already paid |
| `already_priced` | 409 { chargeId }: this exception is already priced |
| `already_refunded` | 409 { refundId, status }: this line already has a refund |
| `amount_changed` | 409 { amountPaise }: the amount due is not the one on your screen; check it and collect again |
| `approval_already_decided` | 409 { status, decidedAt, decidedByYou } |
| `approval_limit_change_pending` | 409 { approvalRequestId }: a change for this role and scope already waits for the medical superintendent |
| `approval_limit_unchanged` | 409: the proposed limit is the current one |
| `bill_not_current` | 409: charges were posted after the final bill (or it was superseded): make it again |
| `case_closed` | 409: the case is closed or cancelled; nothing more is recorded |
| `case_step_not_allowed` | 409 { status, allowed: [step kinds] }: the step does not follow the case's current status |
| `case_step_time_invalid` | 422 { reason: STEP_TIME_PROBLEMS }: the time of the step is in the future, more than 7 days back or before admission |
| `catalogue_change_stale` | 409 { lines: [{ line, code }] }: the catalogue moved since the proposal |
| `catalogue_lines_invalid` | 422 { errors: LineError[] } |
| `claim_close_pending` | 409 { approvalRequestId }: a close with a write-off already waits for the billing head |
| `claim_not_closable` | 409 { outstandingPaise }: close directly only at outstanding 0; otherwise propose a write-off |
| `concession_not_allowed` | 409 { reason: CONCESSION_REFUSALS, maxPaise? }: the concession cannot be proposed or approved now |
| `concession_pending` | 409 { approvalRequestId }: a concession for this admission already waits for approval |
| `conflict` | - |
| `consent_missing` | 409: contrast consent is not recorded |
| `credit_not_matching_case` | 409 { payerPartPaise, duePaise }: a Payer will pay credit from a case must equal the payer's part and the amount still due |
| `day_closed` | 409 { businessDate }: that business day is already closed |
| `day_not_closable` | 409 { businessDate, openSessions }: the day is not before today, or a cashier session of it is still open |
| `deposit_not_allowed` | 409: a deposit is taken only for a live admission, a refund only for a cancelled one |
| `discharge_credit_exists` | 409 { approvalRequestId }: a credit is proposed or approved for this final bill |
| `discount_pending` | 409 { discountId }: a discount on this line awaits approval; wait, or the billing executive withdraws it |
| `discount_too_large` | 422 { chargeAmountPaise }: a discount is at most the line's amount |
| `doctor_not_eligible` | 409 { lines: [{ line, employeeNo, reason }] } at approval; 409 { reason } on a new OPD visit |
| `effective_date_passed` | 409 { effectiveFrom, today }: reject or withdraw; the maker proposes again |
| `final_bill_blocked` | 409 { reasons: [{ code, text, count?, dates? }] }: the final bill cannot be made yet (FINAL_BILL_REASON_CODES) |
| `final_bill_exists` | 409 { billId }: a current final bill exists; use "make it again" only when it is not current |
| `invalid_state` | 409 { status }: the visit (or session) is not in a state that allows this; reload |
| `item_cancelled` | 409: the item is cancelled, so nothing can be paid for it (or it is already cancelled) |
| `medico_legal_release_required` | 409: a medico-legal stay sends documents to a payer only with an approved release for requester Insurer |
| `no_credit_to_refund` | 409: the current final bill leaves no deposit to refund (or it is requested already) |
| `no_open_session` | 409: open your cashier session first |
| `no_tariff` | 409: no price is in force for this service yet; add the price first (a billing head approves it) |
| `not_refundable` | 409: only a paid test, or the paid fee of a visit closed as not seen, is refunded |
| `nothing_due` | 409: the current final bill leaves no amount due, so no credit is needed |
| `package_code_exists` | 409: that package code is in use |
| `package_not_allowed` | 409 { reason: PACKAGE_ATTACH_REFUSALS }: the package cannot be attached or removed now (gate pass given, stay ended, already attached, none attached,  |
| `package_not_priced` | 409: the payer has no price for this package on the admission date (no cash fallback, BI6) |
| `package_pending` | 409 { approvalRequestId }: a package change or an attach or remove for this admission or package already waits for approval |
| `payer_change_not_allowed` | 409 { reason: PAYER_CHANGE_REFUSALS }: a charge is posted, a bill exists, the stay is not in the ward, or the payer is not active / the same |
| `payer_change_pending` | 409 { approvalRequestId }: a payer change for this admission already waits for the billing head |
| `payment_above_credit` | 409 { outstandingPaise }: payments plus deductions would go above the credit |
| `refund_payee_required` | 422: after a death the refund goes to a named relative: enter the payee's name and relation |
| `session_open` | 409 { sessionId }: you already have an open cashier session |
| `session_stale` | 409 { sessionId, businessDate }: your open session is of an earlier day; close it and open today's |
| `settlement_exceeds_due` | 409 { duePaise }: the amount is more than the amount due |
| `settlement_not_allowed` | 409: no current final bill, nothing is due, or the gate pass is issued |
| `tariff_change_stale` | 409 { lines: [{ line, code }] }: prices moved since the proposal |
| `tariff_lines_invalid` | 422 { errors: LineError[] }: fix the lines, then submit again |
| `tariff_overlap` | 409: two prices for one key and day (the exclusion constraint) |

