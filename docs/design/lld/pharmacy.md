# LLD: pharmacy (formulary, dispensing, stores, purchasing, stock control)

Checked against commit `de10916` on 2026-12-24. Route, table, kind and screen lists are generated from the code and the migrated database; the prose was checked by reading the files named.

Part of the [design pack](../README.md). Higher level: [HLD](../hld.md) section 7 (the medication loop). Shared rules: `pharmacy-rules.js`, `prescription-rules.js`, `stores-rules.js`, `approval-limit-rules.js` ([shared.md](shared.md)).

## 1. Purpose and workflow steps

The pharmacy module owns the drug formulary and its dose rules, the stores and their stock (an append-only ledger), purchasing, and every way a medicine leaves a store: OPD dispensing, dispensing to a ward, returns, issues to units, write-offs.

| Workflows step | Feature |
|---|---|
| Pharmacy and stores 1 (formulary and reorder levels) | `formulary`, `masters`, `store-setup` (reorder levels, **Below reorder level**), `formulary-review`, `interactions` |
| 2 (indent) | `indents` |
| 3 (purchase order) | `purchasing`, `store-setup` (rate contracts, approval limits) |
| 4 (goods receipt) | `stock` (direct receipt), `purchasing` (receipt against an order) |
| 5 (issue; transfers via an in-transit store) | `indents` (issues) |
| 6 (OPD dispense) | `dispensing` |
| 7 (IPD dispense) | `medication-orders`, `ward-dispensing` (the doctor's and nurse's sides are in [inpatient.md](inpatient.md)) |
| 8 (bounce) | `registers` (the bounce list); the feed of the report is built, the report itself belongs to the digest ([mis.md](mis.md)) |
| 9 (returns) | `medication-returns` (the ward nurse's side is in inpatient) |
| 10 (expiry and stock count) | `counts` (blind stock counts, adjustments, expired write-off, transit loss) |
| Front office 8 (e-prescription) | the formulary and the prescription checks are served here to [opd.md](opd.md) |

Decision records: [0009 e-prescription](../../decisions/0009-e-prescription.md), [0011 OPD dispensing](../../decisions/0011-opd-dispensing.md), [0017 masters](../../decisions/0017-masters.md), [0024 medication loop](../../decisions/0024-medication-loop.md), [0033 pharmacy and stores](../../decisions/0033-pharmacy-stores.md). Mounted at `/api/v1/pharmacy`.

## 2. Features

| Feature | What it does | Key service functions |
|---|---|---|
| `formulary` | Active formulary items for prescribing (no prices, no stock); dose rules by age and weight (provisional until approved) | `searchFormulary`, `prescribableItems`, `doseRulesFor` |
| `interactions` | The current interaction set and drug pairs used by the checks | `currentInteractionSet`, `interactionPairs` |
| `masters` | The formulary, dose rules and vendors, each change proposed by one person and approved by another | `searchFormulary`, `getItem`, `getDoseRules`, `searchVendors` |
| `dispensing` | OPD: a dispense plan from the signed prescription priced from MRP, earliest-expiry batch first, one receipt for the whole dispense at the **Medicine counter**; hand over; cancel; dues | `getDispensePlan`, `createDispense`, `handOver`, `cancelDispense`, `payDispense` |
| `stock` | Goods receipt into the OPD pharmacy (batches, expiry), stock balances, near-expiry list; an append-only `stock_ledger` that never goes below zero | `createGoodsReceipt`, `getStock`, `getNearExpiry` |
| `registers` | The H1 and narcotic registers and the day's bounce list (the bounce list names patients, so it needs `pharmacy.register.read`, which stores roles do not hold) | `getRegister`, `getBounces` |
| `medication-orders` | The pharmacist's inpatient order list; verify or reject; a high-alert order waits for a second pharmacist (kind `pharmacy.high_alert_check`) | `listOrders`, `verifyOrder`, `rejectOrder` |
| `ward-dispensing` | Dispense to a ward against verified orders, print the ward label (label code), cancel a line | `createWardDispense`, `printLabel`, `cancelWardLine` |
| `medication-returns` | The pharmacy's check of medicines the ward returns | `createWardReturn`, `checkReturn` |
| `store-setup` | Stores (kind and unit; a main store and an in-transit store), reorder levels, **rate contracts** (the only source of a purchase price), purchase approval limits by role, non-formulary use | `setReorderLevel`, `proposeContract`, `proposeLimitChange`, `requestNonFormulary` |
| `purchasing` | Purchase orders (number such as `PO/2026-27/000001`) with print, cancel, short-close and Overdue; goods receipt against an order (damaged, excess and short-shelf-life packs recorded, not stocked) | `raiseOrder`, `cancelOrder`, `shortCloseOrder`, `receiveAgainstOrder` |
| `indents` | A unit raises an indent (usual use highlighted); the store keeper issues earliest expiry first; a transfer to another store passes through the in-transit store; the unit acknowledges | `raiseIndent`, `makeIssue`, `acknowledgeIssue`, `receiveTransfer` |
| `counts` | Blind stock counts, adjustments (kind in section 6), **Expired** write-off, transit loss | `startCount`, `recordCount`, `submitCount`, `writeOffExpired` |
| `formulary-review` | A read-only review of the formulary and its use | `formularyReview` |

Design notes:

- **Stock is a ledger.** Receipts, dispenses, issues, returns, write-offs and adjustments are rows in `stock_ledger`; the balance per batch is maintained by the database and the guard (HIS17 for dispensing and stock, HIS38 for pharmacy stores) refuses a negative balance and any edit of a posted row.
- **Document numbers** come from gap-free series: `pharmacy.purchase_order` (financial-year period), `pharmacy.indent`, `pharmacy.issue`, `pharmacy.count`, `pharmacy.adjustment` (the counter is always the last lock taken).
- **Approval limits** for purchase orders and stock adjustments are by role (`approval-limit-rules.js`); an amount above the approver's limit is refused for approve and reject alike.
- **Prices**: the OPD price is MRP from the batch; a purchase price comes only from a rate contract.
- **Dependencies.** Pharmacy imports only billing (the charge on dispense) through its `index.js`; the facts it needs about visits, admissions and patients it reads in its own SQL. Opd, inpatient and facilities call pharmacy's `index.js`.

## 3. Routes

Mounted at `/api/v1/pharmacy`. Generated from the `*.routes.js` files.


#### counts

Source: `backend/src/modules/pharmacy/features/counts/counts.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/pharmacy/counts` | any of: pharmacy.count.do \| pharmacy.adjustment.approve | - | - |
| POST | `/pharmacy/counts` | pharmacy.count.do | - | `pharmacy.count_start` |
| GET | `/pharmacy/counts/:id` | any of: pharmacy.count.do \| pharmacy.adjustment.approve | - | - |
| PUT | `/pharmacy/counts/:id/lines` | pharmacy.count.do | - | - |
| POST | `/pharmacy/counts/:id/unrecorded-batches` | pharmacy.count.do | - | `pharmacy.count_unrecorded` |
| POST | `/pharmacy/counts/:id/submit` | pharmacy.count.do | - | `pharmacy.count_submit` |
| POST | `/pharmacy/counts/:id/cancel` | pharmacy.count.do | - | - |
| GET | `/pharmacy/adjustments` | any of: pharmacy.count.do \| pharmacy.adjustment.approve | - | - |
| GET | `/pharmacy/adjustments/:id` | any of: pharmacy.count.do \| pharmacy.adjustment.approve | - | - |
| GET | `/pharmacy/expired` | any of: pharmacy.stock.read \| pharmacy.count.do | - | - |
| POST | `/pharmacy/expired/write-off` | pharmacy.count.do | - | `pharmacy.expired_write_off` |

#### dispensing

Source: `backend/src/modules/pharmacy/features/dispensing/dispensing.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/pharmacy/prescriptions/:id/dispense-plan` | pharmacy.dispense (hospital-wide) | - | - |
| POST | `/pharmacy/prescriptions/:id/dispenses` | pharmacy.dispense; pharmacy.dispense (hospital-wide) | - | `pharmacy.dispense` |
| GET | `/pharmacy/dispenses` | pharmacy.dispense (hospital-wide) | - | - |
| GET | `/pharmacy/dispenses/:id` | any of: pharmacy.dispense \| billing.payment.collect (hospital-wide) | - | - |
| POST | `/pharmacy/dispenses/:id/hand-over` | pharmacy.dispense (hospital-wide) | - | - |
| POST | `/pharmacy/dispenses/:id/cancel` | pharmacy.dispense (hospital-wide) | - | - |
| GET | `/pharmacy/medicine-dues` | billing.payment.collect (hospital-wide) | - | - |
| POST | `/pharmacy/dispenses/:id/payment` | billing.payment.collect (hospital-wide) | - | `pharmacy.medicine_payment` |

#### formulary-review

Source: `backend/src/modules/pharmacy/features/formulary-review/review.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/pharmacy/formulary-review` | pharmacy.formulary_review.read (hospital-wide) | - | - |

#### formulary

Source: `backend/src/modules/pharmacy/features/formulary/formulary.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/pharmacy/items` | pharmacy.formulary.read | - | - |

#### indents

Source: `backend/src/modules/pharmacy/features/indents/indents.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/pharmacy/indent-units` | pharmacy.indent.create | - | - |
| POST | `/pharmacy/indents/usual-use` | pharmacy.indent.create | - | - |
| POST | `/pharmacy/indents` | pharmacy.indent.create | - | `pharmacy.indent_raise` |
| GET | `/pharmacy/indents` | any of: pharmacy.indent.read \| pharmacy.issue | - | - |
| GET | `/pharmacy/indents/:id` | any of: pharmacy.indent.read \| pharmacy.issue | - | - |
| POST | `/pharmacy/indents/:id/cancel` | pharmacy.indent.create | - | - |
| GET | `/pharmacy/indents/:id/issue-plan` | pharmacy.issue (hospital-wide) | - | - |
| POST | `/pharmacy/indents/:id/issues` | pharmacy.issue (hospital-wide) | - | `pharmacy.issue_make` |
| GET | `/pharmacy/issues` | any of: pharmacy.indent.read \| pharmacy.issue | - | - |
| GET | `/pharmacy/issues/:id` | any of: pharmacy.indent.read \| pharmacy.issue | - | - |
| POST | `/pharmacy/issues/:id/acknowledge` | pharmacy.indent.create | - | - |
| GET | `/pharmacy/transfers` | pharmacy.count.do | - | - |
| GET | `/pharmacy/transfers/:id` | pharmacy.count.do | - | - |
| POST | `/pharmacy/transfers/:id/receive` | pharmacy.count.do | - | `pharmacy.transfer_receive` |

#### masters

Source: `backend/src/modules/pharmacy/features/masters/masters.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| POST | `/pharmacy/masters/formulary/search` | pharmacy.master.read (hospital-wide) | - | - |
| GET | `/pharmacy/masters/generics/:id` | pharmacy.master.read (hospital-wide) | - | - |
| GET | `/pharmacy/masters/items/:id` | pharmacy.master.read (hospital-wide) | - | - |
| GET | `/pharmacy/masters/dose-rules` | pharmacy.master.read (hospital-wide) | - | - |
| POST | `/pharmacy/masters/vendors/search` | pharmacy.master.read (hospital-wide) | - | - |
| POST | `/pharmacy/masters/changes/check` | pharmacy.master.propose (hospital-wide); pharmacy.master.read (hospital-wide) | - | - |
| POST | `/pharmacy/masters/changes` | pharmacy.master.propose (hospital-wide); pharmacy.master.read (hospital-wide) | - | `pharmacy.formulary_change` |

#### medication-orders

Source: `backend/src/modules/pharmacy/features/medication-orders/medication-orders.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/pharmacy/medication-orders` | pharmacy.medication.verify (hospital-wide) | - | - |
| POST | `/pharmacy/medication-orders/:id/verify` | pharmacy.medication.verify (hospital-wide) | - | - |
| POST | `/pharmacy/medication-orders/:id/reject` | pharmacy.medication.verify (hospital-wide) | - | - |

#### medication-returns

Source: `backend/src/modules/pharmacy/features/medication-returns/medication-returns.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/pharmacy/medication-returns` | pharmacy.return.check (hospital-wide) | - | - |
| POST | `/pharmacy/medication-returns/:id/check` | pharmacy.return.check (hospital-wide) | - | - |

#### purchasing

Source: `backend/src/modules/pharmacy/features/purchasing/purchasing.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/pharmacy/purchase-orders` | pharmacy.purchase.read (hospital-wide) | - | - |
| POST | `/pharmacy/purchase-orders` | pharmacy.purchase.create (hospital-wide) | - | `pharmacy.purchase_order_raise` |
| GET | `/pharmacy/purchase-orders/:id` | pharmacy.purchase.read (hospital-wide) | - | - |
| POST | `/pharmacy/purchase-orders/:id/cancel` | pharmacy.purchase.create (hospital-wide) | - | - |
| POST | `/pharmacy/purchase-orders/:id/short-close` | any of: pharmacy.purchase.create \| pharmacy.purchase.approve (hospital-wide) | - | - |
| GET | `/pharmacy/purchase-orders/:id/receipts` | any of: pharmacy.purchase.read \| pharmacy.receipt.create (hospital-wide) | - | - |
| POST | `/pharmacy/purchase-orders/:id/receipts` | pharmacy.receipt.create (hospital-wide) | - | `pharmacy.purchase_order_receipt` |
| GET | `/pharmacy/direct-receipts` | pharmacy.purchase.read (hospital-wide) | - | - |

#### registers

Source: `backend/src/modules/pharmacy/features/registers/registers.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/pharmacy/bounces` | pharmacy.register.read (hospital-wide) | - | - |
| GET | `/pharmacy/registers/h1` | pharmacy.register.read (hospital-wide) | - | - |
| GET | `/pharmacy/registers/narcotic` | pharmacy.register.read (hospital-wide) | - | - |

#### stock

Source: `backend/src/modules/pharmacy/features/stock/stock.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/pharmacy/vendors` | pharmacy.receipt.create (hospital-wide) | - | - |
| GET | `/pharmacy/stores` | pharmacy.receipt.create (hospital-wide) | - | - |
| GET | `/pharmacy/receipt-items` | pharmacy.receipt.create (hospital-wide) | - | - |
| POST | `/pharmacy/goods-receipts` | pharmacy.receipt.create (hospital-wide) | - | `pharmacy.goods_receipt` |
| GET | `/pharmacy/goods-receipts` | pharmacy.stock.read (hospital-wide) | - | - |
| GET | `/pharmacy/goods-receipts/:id` | pharmacy.stock.read (hospital-wide) | - | - |
| GET | `/pharmacy/stock` | pharmacy.stock.read (hospital-wide) | - | - |
| GET | `/pharmacy/near-expiry` | pharmacy.stock.read (hospital-wide) | - | - |

#### store-setup

Source: `backend/src/modules/pharmacy/features/store-setup/store-setup.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/pharmacy/store-directory` | any of: pharmacy.stock.read \| pharmacy.reorder.set \| pharmacy.count.do \| pharmacy.indent.read \| pharmacy.indent.create \| pharmacy.issue \| pharmacy.purchase.read | - | - |
| GET | `/pharmacy/store-items` | any of: pharmacy.rate_contract.read \| pharmacy.purchase.read \| pharmacy.indent.create \| pharmacy.reorder.set \| pharmacy.count.do \| pharmacy.non_formulary.request | - | - |
| GET | `/pharmacy/store-vendors` | any of: pharmacy.rate_contract.read \| pharmacy.purchase.read | - | - |
| GET | `/pharmacy/non-formulary/items` | pharmacy.non_formulary.request | - | - |
| GET | `/pharmacy/reorder-levels` | any of: pharmacy.stock.read \| pharmacy.reorder.set | - | - |
| PUT | `/pharmacy/reorder-levels` | pharmacy.reorder.set (hospital-wide) | - | - |
| GET | `/pharmacy/below-reorder` | pharmacy.stock.read (hospital-wide) | - | - |
| GET | `/pharmacy/rate-contracts` | pharmacy.rate_contract.read (hospital-wide) | - | - |
| POST | `/pharmacy/rate-contracts` | pharmacy.rate_contract.propose (hospital-wide) | - | `pharmacy.rate_contract_propose` |
| POST | `/pharmacy/rate-contracts/:id/end` | pharmacy.rate_contract.propose (hospital-wide) | - | `pharmacy.rate_contract_end` |
| GET | `/pharmacy/approval-limits` | pharmacy.approval_limit.read (hospital-wide) | - | - |
| POST | `/pharmacy/approval-limit-changes` | pharmacy.approval_limit.change.propose (hospital-wide) | yes | `pharmacy.approval_limit_change_propose` |
| POST | `/pharmacy/non-formulary` | pharmacy.non_formulary.request | - | `pharmacy.non_formulary_request` |
| GET | `/pharmacy/non-formulary` | any of: pharmacy.non_formulary.request \| pharmacy.non_formulary.approve | - | - |
| POST | `/pharmacy/non-formulary/:id/withdraw` | pharmacy.non_formulary.request | - | - |

#### ward-dispensing

Source: `backend/src/modules/pharmacy/features/ward-dispensing/ward-dispensing.routes.js`

| Method | Path | Permission | Re-auth | Idempotency key |
|---|---|---|---|---|
| GET | `/pharmacy/ward-dispensing` | pharmacy.ward.dispense (hospital-wide) | - | - |
| GET | `/pharmacy/ward-dispensing/:admissionId` | pharmacy.ward.dispense (hospital-wide) | - | - |
| POST | `/pharmacy/ward-dispenses` | pharmacy.ward.dispense (hospital-wide) | - | `pharmacy.ward_dispense` |
| GET | `/pharmacy/ward-dispenses/:id` | pharmacy.ward.dispense (hospital-wide) | - | - |
| POST | `/pharmacy/ward-dispense-lines/:id/label-prints` | pharmacy.ward.dispense (hospital-wide) | - | - |
| POST | `/pharmacy/ward-dispense-lines/:id/cancel` | pharmacy.ward.dispense (hospital-wide) | - | - |


## 4. Tables


Schema file `backend/prisma/schema/pharmacy.prisma`; ER diagram: [er/pharmacy.md](../er/pharmacy.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `drug_generic` | cols: name, allergy_terms, active, high_alert | full | 2 CHECKs (`drug_generic_name_clean`, `drug_generic_terms_lower`) | SELECT, INSERT, UPDATE(4 columns); his_report SELECT |
| `drug_item` | FK: generic_id→drug_generic; cols: code, brand_name, strength, in_formulary | full | 6 CHECKs (`drug_item_code_shape`, `drug_item_brand_clean`, `drug_item_strength_clean`, …) | SELECT, INSERT, UPDATE(5 columns); his_report SELECT |
| `dose_rule_set` | state: status (pharmacy_rule_set_status); cols: effective_from, note, approval_request_id | full | triggers: `dose_rule_set_guard` (HIS15), `master_set_approval_guard` (HIS20); 3 CHECKs (`dose_rule_set_version_pos`, `dose_rule_set_note_clean`, `dose_rule_set_approved_has_request`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `dose_rule` | FK: rule_set_id→dose_rule_set, generic_id→drug_generic; cols: min_single, max_single, max_daily | full | triggers: `dose_rule_guard` (HIS15); 1 CHECK (`dose_rule_bounds`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `pharmacy_store` | FK: unit_id→unit; state: kind (pharmacy_store_kind); cols: code, name, active | full | 3 CHECKs (`pharmacy_store_code_shape`, `pharmacy_store_name_clean`, `pharmacy_store_kind_unit`) | SELECT, INSERT, UPDATE(1 column); his_report SELECT |
| `vendor` | cols: name, gstin, active | full | 2 CHECKs (`vendor_name_clean`, `vendor_gstin_shape`) | SELECT, INSERT, UPDATE(1 column); his_report SELECT |
| `drug_batch` | FK: item_id→drug_item; cols: batch_no, expiry_date, pack_size, mrp_pack_paise | full | triggers: `drug_batch_guard` (HIS17); 4 CHECKs (`drug_batch_no_shape`, `drug_batch_pack_size`, `drug_batch_mrp`, …) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `goods_receipt` | FK: store_id→pharmacy_store, vendor_id→vendor, order_id→pharmacy_purchase_order; cols: invoice_no, invoice_date, received_at | full | triggers: `goods_receipt_guard` (HIS17/HIS38), `goods_receipt_complete` (HIS17/HIS38); 1 CHECK (`goods_receipt_invoice_shape`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `goods_receipt_line` | FK: receipt_id→goods_receipt, item_id→drug_item, batch_id→drug_batch; cols: quantity, pack_size, mrp_pack_paise, cost_pack_paise | full | triggers: `goods_receipt_line_guard` (HIS17), `goods_receipt_line_complete` (HIS17/HIS38); 4 CHECKs (`goods_receipt_line_quantity`, `goods_receipt_line_pack_size`, `goods_receipt_line_mrp`, …) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `stock_ledger` | FK: store_id→pharmacy_store, batch_id→drug_batch; cols: quantity, source_id | stamp | triggers: `stock_ledger_guard` (HIS17/HIS38); 1 CHECK (`stock_ledger_quantity`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `stock_balance` | FK: store_id→pharmacy_store, batch_id→drug_batch; cols: on_hand | stamp | triggers: `stock_balance_guard` (HIS17); 1 CHECK (`stock_balance_non_negative`) | SELECT, INSERT, UPDATE(1 column); his_report SELECT |
| `dispense` | FK: prescription_id→prescription, encounter_id→encounter, patient_id→patient, store_id→pharmacy_store; state: status (pharmacy_dispense_status); cols: prepared_at, handed_over_at, handed_over_by_id, cancelled_at | full | triggers: `dispense_guard` (HIS17/HIS38), `dispense_complete` (HIS17); 2 CHECKs (`dispense_version_nonneg`, `dispense_state_shape`) | SELECT, INSERT, UPDATE(7 columns) |
| `dispense_line` | FK: dispense_id→dispense, prescription_line_id→prescription_line, item_id→drug_item; cols: quantity | full | triggers: `dispense_line_guard` (HIS17), `dispense_line_drug_only` (HIS30); 1 CHECK (`dispense_line_quantity`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `dispense_line_batch` | FK: line_id→dispense_line, batch_id→drug_batch; cols: quantity | full | triggers: `dispense_line_batch_guard` (HIS17); 1 CHECK (`dispense_line_batch_quantity`) | SELECT, INSERT, no UPDATE; his_report SELECT |
| `dispense_bounce` | FK: dispense_id→dispense, prescription_line_id→prescription_line, item_id→drug_item, prescriber_staff_id→staff; cols: note | full | triggers: `dispense_bounce_guard` (HIS17); 1 CHECK (`dispense_bounce_note_clean`) | SELECT, INSERT, no UPDATE |
| `h1_register` | FK: patient_id→patient, prescriber_staff_id→staff, item_id→drug_item, dispense_line_id→dispense_line +1; cols: dispensed_at, patient_name, uhid, prescriber_name | full | triggers: `register_row_guard` (HIS17); 2 CHECKs (`h1_register_quantity`, `h1_register_one_line`) | SELECT, INSERT, no UPDATE |
| `narcotic_register` | FK: patient_id→patient, prescriber_staff_id→staff, item_id→drug_item, dispense_line_id→dispense_line +1; cols: dispensed_at, patient_name, uhid, prescriber_name | full | triggers: `register_row_guard` (HIS17); 2 CHECKs (`narcotic_register_quantity`, `narcotic_register_one_line`) | SELECT, INSERT, no UPDATE |
| `drug_interaction_set` | state: status (pharmacy_rule_set_status); cols: effective_from, note | full | triggers: `drug_interaction_set_frozen` (HIS08); 1 CHECK (`drug_interaction_set_shape`) | SELECT, no UPDATE; his_report SELECT |
| `drug_interaction` | FK: set_id→drug_interaction_set, generic_a_id→drug_generic, generic_b_id→drug_generic; cols: advice | full | triggers: `drug_interaction_frozen` (HIS08); 2 CHECKs (`drug_interaction_ordered_pair`, `drug_interaction_advice_clean`) | SELECT, no UPDATE; his_report SELECT |
| `ip_dispense` | FK: admission_id→admission, encounter_id→encounter, patient_id→patient, store_id→pharmacy_store; cols: dispense_no, dispensed_at | full | triggers: `ip_dispense_guard` (HIS28/HIS38), `after_death_refuse` (HIS33); 1 CHECK (`ip_dispense_no_shape`) | SELECT, INSERT, no UPDATE |
| `ip_dispense_line` | FK: dispense_id→ip_dispense, order_id→ip_med_order, item_id→drug_item, batch_id→drug_batch; cols: quantity, label_code, cancelled_at, cancelled_by_id | full | triggers: `ip_dispense_line_guard` (HIS28), `ip_dispense_line_complete` (HIS28), `ip_dispense_line_drug_only` (HIS30); 3 CHECKs (`ip_dispense_line_quantity`, `ip_dispense_line_label`, `ip_dispense_line_cancel_whole`) | SELECT, INSERT, UPDATE(4 columns) |
| `ip_med_label_print` | FK: line_id→ip_dispense_line; cols: reprint, printed_at | full | triggers: `ip_med_label_print_guard` (HIS28) | SELECT, INSERT, no UPDATE |
| `ip_med_return` | FK: admission_id→admission, encounter_id→encounter, patient_id→patient, line_id→ip_dispense_line; state: status (ip_return_status); cols: units, note, restocked, discarded | full | triggers: `ip_med_return_guard` (HIS28), `ip_med_return_complete` (HIS28), `aa_mrd_closed` (HIS34); 3 CHECKs (`ip_med_return_units`, `ip_med_return_note`, `ip_med_return_check_shape`) | SELECT, INSERT, UPDATE(7 columns) |

Schema file `backend/prisma/schema/purchasing.prisma`; ER diagram: [er/purchasing.md](../er/purchasing.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `pharmacy_purchase_order` | FK: vendor_id→vendor, store_id→pharmacy_store; cols: number, status, order_date, expected_date | full | triggers: `pharmacy_purchase_order_guard` (HIS38), `pharmacy_purchase_order_complete` (HIS38); 1 CHECK (`pharmacy_purchase_order_shape`) | SELECT, INSERT, UPDATE(4 columns) |
| `pharmacy_purchase_order_line` | FK: order_id→pharmacy_purchase_order, item_id→drug_item, contract_id→pharmacy_rate_contract; cols: packs, pack_size, rate_pack_paise, accepted_packs | full | triggers: `pharmacy_purchase_order_line_guard` (HIS38), `pharmacy_order_line_complete` (HIS38); 1 CHECK (`pharmacy_purchase_order_line_shape`) | SELECT, INSERT, UPDATE(1 column) |
| `pharmacy_receipt_batch` | FK: receipt_id→goods_receipt, order_line_id→pharmacy_purchase_order_line, receipt_line_id→goods_receipt_line; cols: batch_no, expiry_date, mrp_pack_paise, accepted_packs | full | triggers: `pharmacy_receipt_batch_complete` (HIS38), `pharmacy_receipt_batch_guard` (HIS38); 1 CHECK (`pharmacy_receipt_batch_shape`) | SELECT, INSERT, no UPDATE |

Schema file `backend/prisma/schema/stores-masters.prisma`; ER diagram: [er/stores-masters.md](../er/stores-masters.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `pharmacy_reorder_level` | FK: store_id→pharmacy_store, item_id→drug_item; cols: reorder_level, max_level | full | triggers: `pharmacy_reorder_level_guard` (HIS38); 1 CHECK (`pharmacy_reorder_level_shape`) | SELECT, INSERT, UPDATE(3 columns) |
| `pharmacy_rate_contract` | FK: vendor_id→vendor, item_id→drug_item, change_id→pharmacy_rate_contract_change; cols: pack_size, rate_pack_paise, valid_from, valid_to | full | triggers: `pharmacy_rate_contract_guard` (HIS38); EXCLUDE: `pharmacy_rate_contract_one_at_a_time`; 1 CHECK (`pharmacy_rate_contract_shape`) | SELECT, INSERT, UPDATE(1 column) |
| `pharmacy_rate_contract_change` | FK: contract_id→pharmacy_rate_contract, vendor_id→vendor, item_id→drug_item; cols: op, pack_size, rate_pack_paise, valid_from | full | triggers: `pharmacy_rate_contract_change_guard` (HIS38); 1 CHECK (`pharmacy_rate_contract_change_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `pharmacy_approval_limit` | FK: change_id→pharmacy_limit_change; cols: role_code, scope, max_paise, valid_from | full | triggers: `pharmacy_approval_limit_guard` (HIS38); EXCLUDE: `pharmacy_approval_limit_one_at_a_time`; 1 CHECK (`pharmacy_approval_limit_shape`) | SELECT, INSERT, UPDATE(1 column) |
| `pharmacy_limit_change` | cols: role_code, scope, max_paise, valid_from | full | triggers: `pharmacy_limit_change_guard` (HIS38); 1 CHECK (`pharmacy_limit_change_shape`) | SELECT, INSERT, UPDATE(2 columns) |
| `pharmacy_limited_amount` | cols: kind, subject_id, amount_paise | full | triggers: `pharmacy_limited_amount_guard` (HIS38); 1 CHECK (`pharmacy_limited_amount_shape`) | SELECT, INSERT, no UPDATE |
| `pharmacy_non_formulary_use` | FK: patient_id→patient, encounter_id→encounter, item_id→drug_item; cols: encounter_kind, reason, status, decided_at | full | triggers: `pharmacy_non_formulary_use_guard` (HIS38); 1 CHECK (`pharmacy_non_formulary_use_shape`) | SELECT, INSERT, UPDATE(2 columns) |

Schema file `backend/prisma/schema/stores-stock.prisma`; ER diagram: [er/stores-stock.md](../er/stores-stock.md).

| Table | Key columns | Audit | Guards in the database | Runtime grants (`his_app`) |
|---|---|---|---|---|
| `pharmacy_indent` | FK: unit_id→unit; cols: number, status, note, cancel_reason | full | triggers: `pharmacy_indent_guard` (HIS38), `pharmacy_indent_complete` (HIS38); 1 CHECK (`pharmacy_indent_shape`) | SELECT, INSERT, UPDATE(3 columns) |
| `pharmacy_indent_line` | FK: indent_id→pharmacy_indent, item_id→drug_item; cols: requested, issued, close_reason, close_note | full | triggers: `pharmacy_indent_line_guard` (HIS38), `pharmacy_indent_line_complete` (HIS38); 1 CHECK (`pharmacy_indent_line_shape`) | SELECT, INSERT, UPDATE(3 columns) |
| `pharmacy_issue` | FK: indent_id→pharmacy_indent, to_unit_id→unit, to_store_id→pharmacy_store; cols: number, status, short_reason, received_at | full | triggers: `pharmacy_issue_guard` (HIS38), `pharmacy_issue_complete` (HIS38); 1 CHECK (`pharmacy_issue_shape`) | SELECT, INSERT, UPDATE(5 columns) |
| `pharmacy_issue_row` | FK: issue_id→pharmacy_issue, line_id→pharmacy_indent_line, item_id→drug_item, batch_id→drug_batch; cols: units, received_units, leg2_id | full | triggers: `pharmacy_issue_row_guard` (HIS38), `pharmacy_issue_row_complete` (HIS38), `pharmacy_issue_row_line_complete` (HIS38); 1 CHECK (`pharmacy_issue_row_shape`) | SELECT, INSERT, UPDATE(1 column) |
| `pharmacy_stock_count` | FK: store_id→pharmacy_store; cols: number, item_kind, status, cancel_reason | full | triggers: `pharmacy_stock_count_guard` (HIS38); 1 CHECK (`pharmacy_stock_count_shape`) | SELECT, INSERT, UPDATE(3 columns) |
| `pharmacy_count_line` | FK: count_id→pharmacy_stock_count, batch_id→drug_batch; cols: counted_units, counted_at, system_units, reason | full | triggers: `pharmacy_count_line_guard` (HIS38); 1 CHECK (`pharmacy_count_line_shape`) | SELECT, INSERT, UPDATE(6 columns) |
| `pharmacy_count_unrecorded` | FK: count_id→pharmacy_stock_count, item_id→drug_item; cols: batch_no, expiry_date, units, note | full | triggers: `pharmacy_count_unrecorded_guard` (HIS38); 1 CHECK (`pharmacy_count_unrecorded_shape`) | SELECT, INSERT, no UPDATE |
| `pharmacy_stock_adjustment` | FK: store_id→pharmacy_store, count_id→pharmacy_stock_count, issue_id→pharmacy_issue; cols: number, source, status, value_paise | full | triggers: `pharmacy_stock_adjustment_guard` (HIS38), `pharmacy_stock_adjustment_complete` (HIS38), `pharmacy_stock_adjustment_moved` (HIS38); 1 CHECK (`pharmacy_stock_adjustment_shape`) | SELECT, INSERT, UPDATE(3 columns) |
| `pharmacy_adjustment_line` | FK: adjustment_id→pharmacy_stock_adjustment, batch_id→drug_batch, count_line_id→pharmacy_count_line, issue_row_id→pharmacy_…; cols: difference_units, reason, note, value_paise | full | triggers: `pharmacy_adjustment_line_guard` (HIS38); 1 CHECK (`pharmacy_adjustment_line_shape`) | SELECT, INSERT, no UPDATE |


Enumerations:

| Enum type (database) | Values |
|---|---|
| `pharmacy_drug_form` | `TABLET`, `CAPSULE`, `SYRUP`, `SUSPENSION`, `INJECTION`, `CREAM`, `OINTMENT`, `DROPS`, `INHALER`, `OTHER` |
| `pharmacy_dose_unit` | `MG`, `MCG`, `G`, `ML`, `TABLET`, `CAPSULE`, `PUFF`, `DROP`, `APPLICATION`, `UNIT` |
| `pharmacy_route` | `ORAL`, `IV`, `IM`, `SC`, `TOPICAL`, `INHALED`, `EYE`, `EAR`, `NASAL`, `RECTAL`, `SUBLINGUAL` |
| `pharmacy_schedule` | `NONE`, `H`, `H1`, `X`, `NDPS` |
| `pharmacy_rule_set_status` | `PROVISIONAL`, `APPROVED` |
| `pharmacy_dispense_status` | `PREPARED`, `HANDED_OVER`, `CANCELLED` |
| `pharmacy_bounce_reason` | `OUT_OF_STOCK`, `NOT_IN_FORMULARY`, `PATIENT_DECLINED`, `SUBSTITUTE_REFUSED` |
| `pharmacy_ledger_reason` | `RECEIPT`, `DISPENSE`, `DISPENSE_CANCEL`, `IP_DISPENSE`, `IP_DISPENSE_CANCEL`, `IP_RETURN`, `OT_USE`, `OT_USE_CANCEL`, `ISSUE`, `TRANSFER_OUT`, `TRANSFER_IN`, `ADJUSTMENT` |
| `drug_interaction_severity` | `MAJOR`, `MODERATE` |
| `ip_return_reason` | `ORDER_STOPPED`, `DISCHARGE`, `NOT_NEEDED`, `PATIENT_LEFT` |
| `ip_return_status` | `PENDING_CHECK`, `CHECKED` |
| `ip_discard_reason` | `OPENED`, `DAMAGED`, `COLD_CHAIN_BROKEN`, `EXPIRED` |
| `pharmacy_store_kind` | `MAIN`, `PHARMACY`, `OT`, `TRANSIT` |


Guard codes on these tables (read from the migrated database): HIS08 (interaction sets), HIS15 and HIS20 (dose-rule sets: written approved only through their approval), HIS17 (dispensing, batches, goods receipts, the stock ledger, the registers), HIS28 (ward dispensing, labels and returns), HIS38 (pharmacy stores: orders, receipts, reorder levels, rate contracts, approval limits). HIS30, HIS33 and HIS34 appear on dispense and return rows as the guards of OT use, of a stay that has ended and of a closed medical record.

## 5. State machines

**Purchase order** (`stores-rules.js`, `ORDER_TRANSITIONS`):

```mermaid
stateDiagram-v2
  [*] --> WAITING
  WAITING --> APPROVED
  WAITING --> REJECTED
  WAITING --> CANCELLED
  APPROVED --> PARTLY_RECEIVED
  APPROVED --> RECEIVED
  APPROVED --> CANCELLED
  PARTLY_RECEIVED --> PARTLY_RECEIVED
  PARTLY_RECEIVED --> RECEIVED
  PARTLY_RECEIVED --> SHORT_CLOSED
  REJECTED --> [*]
  CANCELLED --> [*]
  RECEIVED --> [*]
  SHORT_CLOSED --> [*]
```


**Indent**:

```mermaid
stateDiagram-v2
  [*] --> SUBMITTED
  SUBMITTED --> PARTLY_ISSUED
  SUBMITTED --> CLOSED
  SUBMITTED --> CANCELLED
  PARTLY_ISSUED --> PARTLY_ISSUED
  PARTLY_ISSUED --> CLOSED
  CLOSED --> [*]
  CANCELLED --> [*]
```


**Issue** (an issue to a store starts `IN_TRANSIT`, to a consuming unit starts `ISSUED`):

```mermaid
stateDiagram-v2
  [*] --> ISSUED
  ISSUED --> ACKNOWLEDGED
  IN_TRANSIT --> RECEIVED
  ACKNOWLEDGED --> [*]
  RECEIVED --> [*]
```


**Stock count** and **stock adjustment**:

```mermaid
stateDiagram-v2
  [*] --> OPEN
  OPEN --> SUBMITTED
  OPEN --> CLOSED
  OPEN --> CANCELLED
  SUBMITTED --> CLOSED
  SUBMITTED --> REJECTED
  CLOSED --> [*]
  CANCELLED --> [*]
  REJECTED --> [*]
```


```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> APPROVED
  PENDING --> REJECTED
  PENDING --> WITHDRAWN
  APPROVED --> [*]
  REJECTED --> [*]
  WITHDRAWN --> [*]
```


**OPD dispense** (`pharmacy_dispense_status`): `PREPARED`, then `HANDED_OVER` or `CANCELLED`. **Rate contract** status is derived from its dates (`CURRENT`, `UPCOMING`, `ENDED`). The inpatient medicine order's states are in [inpatient.md](inpatient.md), section 6.

## 6. Approval kinds

| Kind | Title | Approver permission | Read permission | Lock | Re-auth | Two-step | Source |
|---|---|---|---|---|---|---|---|
| `pharmacy.stock_adjustment` | Stock adjustment | `pharmacy.adjustment.approve` | `pharmacy.count.do` | `pharmacy.stock_adjustment` | yes | no | `backend/src/modules/pharmacy/features/counts/adjustment.kind.js` |
| `pharmacy.formulary_change` | Formulary change | `pharmacy.master.approve` | `pharmacy.master.read` | `pharmacy.master` | yes | no | `backend/src/modules/pharmacy/features/masters/formulary-change.kind.js` |
| `pharmacy.high_alert_check` | High-alert medicine second check | `pharmacy.medication.verify` | `pharmacy.medication.verify` | `pharmacy.medication` | yes | no | `backend/src/modules/pharmacy/features/medication-orders/high-alert-check.kind.js` |
| `pharmacy.purchase_order` | Purchase order | `pharmacy.purchase.approve` | `pharmacy.purchase.read` | `pharmacy.purchase_order` | yes | no | `backend/src/modules/pharmacy/features/purchasing/order.kind.js` |
| `pharmacy.approval_limit_change` | Purchase approval limit change | `pharmacy.approval_limit.change.approve` | `pharmacy.approval_limit.read` | `pharmacy.approval_limit` | yes | no | `backend/src/modules/pharmacy/features/store-setup/limit-change.kind.js` |
| `pharmacy.non_formulary_use` | Non-formulary medicine | `pharmacy.non_formulary.approve` | `pharmacy.non_formulary.approve` | `pharmacy.non_formulary` | yes | no | `backend/src/modules/pharmacy/features/store-setup/non-formulary.kind.js` |
| `pharmacy.rate_contract` | Rate contract | `pharmacy.rate_contract.approve` | `pharmacy.rate_contract.read` | `pharmacy.rate_contract` | yes | no | `backend/src/modules/pharmacy/features/store-setup/rate-contract.kind.js` |


`apply` in short: `pharmacy.formulary_change` writes the approved formulary or dose-rule version; `pharmacy.purchase_order` approves a purchase order (`WAITING` to `APPROVED`); `pharmacy.rate_contract` starts or ends a rate contract; `pharmacy.approval_limit_change` writes a new purchase or adjustment limit; `pharmacy.stock_adjustment` posts the adjustment to the ledger (a count is then `CLOSED`); `pharmacy.non_formulary_use` allows a named non-formulary item for a patient; `pharmacy.high_alert_check` takes a high-alert order from `AWAITING_SECOND_CHECK` to `VERIFIED` (the approver is a second pharmacist; the approval inbox is where it is decided).

## 7. Jobs, signals and measures

No job.

None.


The module has no registered measures at this commit; the bounce and stock numbers reach the digest through other modules' measures (see [mis.md](mis.md)).

## 8. Frontend screens

Pharmacy and stores screens are in two feature folders, `features/pharmacy` and `features/stores`.

| Route | Page component | Menu label | Opens with |
|---|---|---|---|
| `/pharmacy/formulary` | `FormularyPage` | Formulary | `pharmacy.master.read` (hospital-wide) |
| `/pharmacy/vendors` | `VendorsPage` | Vendors | `pharmacy.master.read` (hospital-wide) |
| `/pharmacy/formulary/dose-rules/propose` | `DoseRulesProposePage` | (reached from another page) | `pharmacy.master.read` (hospital-wide) + `pharmacy.master.propose` (hospital-wide) |
| `/pharmacy/dispenses` | `ToHandOverPage` | To hand over | `pharmacy.dispense` (hospital-wide) |
| `/pharmacy/dispenses/:dispenseId` | `DispenseViewPage` | (reached from another page) | `pharmacy.dispense` (hospital-wide) |
| `/pharmacy/prescriptions/:prescriptionId/dispense` | `DispensePage` | (reached from another page) | `pharmacy.dispense` (hospital-wide) |
| `/pharmacy/medicine-orders` | `MedicineOrdersPage` | Medicine orders | `pharmacy.medication.verify` (hospital-wide) |
| `/pharmacy/ward-dispensing` | `WardDispensingPage` | Ward dispensing | `pharmacy.ward.dispense` (hospital-wide) |
| `/pharmacy/ward-dispensing/:admissionId` | `WardDispensePatientPage` | (reached from another page) | `pharmacy.ward.dispense` (hospital-wide) |
| `/pharmacy/returns` | `ReturnsPage` | Returns | `pharmacy.return.check` (hospital-wide) |
| `/pharmacy/goods-receipts` | `GoodsReceiptPage` | Goods receipt | `pharmacy.receipt.create` (hospital-wide) + `pharmacy.formulary.read` (hospital-wide) |
| `/pharmacy/stock` | `StockPage` | Stock | `pharmacy.stock.read` (hospital-wide) |
| `/pharmacy/near-expiry` | `NearExpiryPage` | Near expiry | `pharmacy.stock.read` (hospital-wide) |
| `/pharmacy/expired` | `ExpiredPage` | Expired | guard RequireExpiredAccess |
| `/pharmacy/implants` | `ImplantRegisterPage` | Implant register | guard RequireAnyPermission |
| `/pharmacy/bounces` | `BouncesPage` | Bounces | `pharmacy.register.read` (hospital-wide) |
| `/pharmacy/registers/h1` | `H1RegisterPage` | H1 register | `pharmacy.register.read` (hospital-wide) |
| `/pharmacy/registers/narcotic` | `NarcoticRegisterPage` | Narcotic register | `pharmacy.register.read` (hospital-wide) |
| `/stores/rate-contracts` | `RateContractsPage` | Rate contracts | `pharmacy.rate_contract.read` (hospital-wide) |
| `/stores/purchase-limits` | `PurchaseLimitsPage` | Purchase approval limits | `pharmacy.approval_limit.read` (hospital-wide) |
| `/stores/formulary-review` | `FormularyReviewPage` | Formulary review | `pharmacy.formulary_review.read` (hospital-wide) |
| `/stores/purchase-orders` | `PurchaseOrdersPage` | Purchase orders | `pharmacy.purchase.read` (hospital-wide) |
| `/stores/receipts-without-order` | `DirectReceiptsPage` | Receipts without an order | `pharmacy.purchase.read` (hospital-wide) |
| `/stores/purchase-orders/:orderId` | `OrderPage` | (reached from another page) | `pharmacy.purchase.read` (hospital-wide) |
| `/stores/purchase-orders/:orderId/print` | `PrintOrderPage` | (reached from another page) | `pharmacy.purchase.read` (hospital-wide) |
| `/stores/purchase-orders/new` | `RaiseOrderPage` | (reached from another page) | `pharmacy.purchase.read` (hospital-wide) + `pharmacy.purchase.create` (hospital-wide) |
| `/stores/below-reorder` | `BelowReorderPage` | Below reorder level | `pharmacy.stock.read` (hospital-wide) |
| `/pharmacy/goods-receipts/against-order` | `GoodsReceiptAgainstOrderPage` | Receive goods | `pharmacy.receipt.create` (hospital-wide) |
| `/pharmacy/goods-receipts/against-order/:orderId` | `GoodsReceiptAgainstOrderPage` | (reached from another page) | `pharmacy.receipt.create` (hospital-wide) |
| `/stores/indents` | `IndentsPage` | Indents | guard RequireAny |
| `/stores/indents/:indentId` | `IndentViewPage` | (reached from another page) | guard RequireAny |
| `/stores/issues/:issueId` | `IssueViewPage` | (reached from another page) | guard RequireAny |
| `/stores/indents/new` | `IndentNewPage` | (reached from another page) | guard RequireAny |
| `/stores/issue` | `IssueWaitingPage` | Issue | guard RequireAny |
| `/stores/issue/:indentId` | `IssuePage` | (reached from another page) | guard RequireAny |
| `/stores/transfers` | `ReceiveTransfersPage` | Receive transfers | guard RequireAny |
| `/stores/transfers/:transferId` | `TransferPage` | (reached from another page) | guard RequireAny |
| `/stores/counts` | `CountsPage` | Stock counts | guard RequireAny |
| `/stores/counts/:countId` | `CountPage` | (reached from another page) | guard RequireAny |
| `/stores/adjustments` | `AdjustmentsPage` | Adjustments | guard RequireAny |
| `/stores/adjustments/:adjustmentId` | `AdjustmentPage` | (reached from another page) | guard RequireAny |


## 9. Problem codes

| Code | Meaning (from `shared/src/problems.js`) |
|---|---|
| `above_approval_limit` | 403 { limitPaise, amountPaise }: the amount is above the limit of every role you hold for this kind (approve and reject both) |
| `admission_not_in_ward` | 409: the admission is not received in the ward (not yet, cancelled or ended), so it is read-only |
| `already_dispensed` | 409 { dispenseId }: the prescription has an active dispense |
| `already_paid` | 409 { receiptId }: this visit's fee is already paid |
| `approval_already_decided` | 409 { status, decidedAt, decidedByYou } |
| `approval_limit_change_pending` | 409 { approvalRequestId }: a change for this role and scope already waits for the medical superintendent |
| `approval_limit_unchanged` | 409: the proposed limit is the current one |
| `approval_pending_for_store` | 409 { approvalRequestId }: an adjustment for this count or store already waits for approval |
| `batch_mismatch` | 409 { lines: [index] }: this batch is already in stock with another expiry date, pack size or MRP |
| `code_in_use` | 409: this item code or name is already taken |
| `conflict` | - |
| `count_line_frozen` | 409 { lines: [count line ids] }: a submit already named this line as different from the system quantity, so its counted figure is final (only its reas |
| `count_lines_missing` | 409 { lines: [count line id] }: a count line has no counted quantity yet, or a difference has no reason |
| `count_not_open` | 409: the count is submitted, closed or cancelled |
| `count_open` | 409 { countId }: this store already has an open count |
| `generic_has_active_items` | 409: deactivate its items first |
| `indent_not_open` | 409: the indent is cancelled or closed, or (cancel) already has an issue |
| `insufficient_stock` | 409 { prescriptionLineId, onHand }: not enough unexpired stock; lower the quantity or bounce the line |
| `invalid_state` | 409 { status }: the visit (or session) is not in a state that allows this; reload |
| `issue_over_request` | 409 { lines: [index] }: more units than are still requested on the line |
| `issue_state_changed` | 409: the issue or transfer was already received, acknowledged or changed; reload |
| `item_inactive` | 422: an inactive item cannot be prescribed or received |
| `item_not_a_drug` | 422: only medicines are prescribed, ordered or dispensed; this item is a consumable or an implant |
| `line_already_charted` | 409: a dose was charted from this dispense line, so it cannot be cancelled |
| `line_cancelled` | 409: this dispense line was cancelled; nothing can be returned from it |
| `master_changed` | 409: the change was written against a version that is no longer current; withdraw it and propose again from the new version |
| `no_adjustment_needed` | 409: nothing to write off (no expired stock in the store) |
| `no_rate_contract` | 409 { lines: [index] }: the vendor has no current rate contract for this item on the order date |
| `non_formulary_not_approved` | 409 { lines: [index] }: the item is not in the formulary and has no approved non-formulary use for this patient (prescription, order) or in the last 3 |
| `non_formulary_not_needed` | 409: the item is in the formulary |
| `non_formulary_pending` | 409 { approvalRequestId }: a request for this item and patient already waits for the medical superintendent |
| `not_receivable` | 409: the order is not approved or partly received (or is cancelled, short-closed, received), or a line is over what is still due |
| `order_not_changeable` | 409: cancel or short-close is not allowed in the order's state (cancel: before any receipt; short-close: after a part receipt) |
| `order_not_verified` | 409: only a verified, not stopped order is dispensed or charted |
| `order_state_changed` | 409: the order is no longer in the state this step needs (stopped, verified by someone else, or its version moved) |
| `payment_due` | 409: the dispense is not paid yet, so it cannot be handed over |
| `rate_contract_changed` | 409 { lines: [index] }: a line's contract is no longer the same rate or no longer current; raise the order again |
| `receipt_over_due` | 409 { lines: [index], due: [packs] }: accepted packs are above what is still due on the line (another receipt took them) |
| `return_already_checked` | 409: this return was already checked |
| `return_exceeds_units` | 409 { unitsLeft }: more units than are left on the label |
| `stock_changed` | 409 { lines: [index] }: stock moved since the count so the adjustment would take a batch below zero; count that batch again |
| `store_not_countable` | 409: the in-transit store is never counted, received into, dispensed or issued from |
| `too_close_to_expiry` | 422 { lines: [index] }: a batch expires within 90 days of the receipt date |
| `vendor_inactive` | 422: an inactive vendor cannot be chosen at goods receipt |
| `wrong_medicine` | 409: the scanned label is not a line of this order; never overridable |
| `wrong_patient` | 409: the scanned wristband or label belongs to another patient; never overridable |

