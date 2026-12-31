# Hospital ERP – complete workflows

> Copy of the hospital's workflows document (PDF, Dec 12, 2026 · Dr. Siddhant Thapliyal), taken 2026-12-15 so it does not need to be attached again. The two figures are described in words. If the original changes, the original wins. Work is planned against its step numbers (for example "Front office 3–4"); [plan.md](plan.md) says in which phase each step lands, and [phase-0-status.md](phase-0-status.md) what is built.

## How to read this

This is the working flow of the whole hospital ERP: every module, from the patient walking in to the president's 9:00 digest. The portal is the hospital's only system, so each step here is done on a portal screen by the person named, and the record it leaves is what billing, stock and the dashboards use next. The design, KPI formulas, roles and rollout are in the companion document, *Hospital ERP – President's dashboard and hospital operations module*.

Each workflow has the same parts:

- **Steps**: who does what, on which screen.
- **Record**: what the portal stores at that step, with a time stamp and the user.
- **Control**: the check that stops a common mistake (wrong patient, missed charge, unsafe dose, lost stock).

Conventions used throughout: every patient carries a UHID from registration; every action is logged with user and time; nothing is deleted, only amended; a red flag is a rule the MS can change; "MS" is the Medical Superintendent, "HOD" a head of department, "TPA" a third-party administrator for an insurer. Wording of clinical steps is a starting point for the hospital's doctors and nurses to correct, not clinical guidance.

## End-to-end flow

The patient journey is the spine of the system: billing, pharmacy, staffing, facilities and quality all act on it, and every step lands in one database that feeds the MIS.

*Figure (one patient journey drives billing, stock and staffing, all in one database):* Patient journey: Front office (registration, UHID) → OPD or emergency (consult, orders, Rx) → Lab and radiology (orders to results) → Admission, beds (bed, wristband) → if admitted, Inpatient care (rounds, medicines, OT) → Discharge (summary, bill, exit) → Medical records (coding, closure) → Feedback (SMS form, complaints). Running the hospital: Billing (claims, cash), Pharmacy (stores, Rx), Hospital HR (staff, rosters), Facilities (beds, machines), Quality (reviews, alerts). Everything writes to one hospital database (every step written once, with user and time), which feeds the MIS: president's scorecard, operations board, department screens, alerts, 9:00 digest. Whole hospital: 8 journey steps, 5 support modules, one database.

An OPD patient who is not admitted leaves from the OPD step after paying and collecting medicines; an emergency patient joins the same journey at the OPD-or-emergency step. Each box is a section below.

## Front office and OPD

A visit is registered once, gets a UHID and a token, and every later OPD step hangs off that visit, so the doctor's admit decision, the lab order and the pharmacy sale all trace back to it.

| # | Step | Who | In the portal | Record | Control |
|---|---|---|---|---|---|
| 1 | Book an appointment (optional) | Patient online or by phone; front office | Appointments: doctor, date, slot | Appointment and its source | Slot limit per doctor; SMS reminder |
| 2 | Find or register the patient | Front office | Search by phone, UHID or ABHA before creating a new record | UHID, demographics, ABHA if the patient has one | Duplicate check on name, phone and age |
| 3 | Choose visit type and pay | Front office, cashier | New, follow-up or free follow-up; consultation fee or panel | Visit, receipt or panel reference | Fee comes from the tariff; a discount needs an approver |
| 4 | Token and queue | Front office | Token printed or sent by SMS; patient joins the doctor's queue | Queue time stamps | Waiting time shows on the operations board |
| 5 | Vitals | OPD nurse | Height, weight, BP, pulse, temperature, SpO2 | Vitals with time | Values outside range are highlighted for the doctor |
| 6 | Consultation | Doctor | Complaints, history, examination, diagnosis (ICD-10), notes | Clinical note | Allergy banner shows before any order |
| 7 | Orders | Doctor | Lab tests, imaging, procedures, with priority | Orders | Each order creates its charge; nothing is done without an order |
| 8 | E-prescription | Doctor | Drug from the formulary, dose, route, frequency, days | Prescription sent to the pharmacy | Allergy, duplicate and dose-range checks |
| 9 | Outcome | Doctor | Follow-up date, referral to another department, or admit | Visit outcome; admission request | An admit request starts the admission workflow and counts toward OPD-to-IPD conversion |
| 10 | Pay, collect, dispense | Cashier, phlebotomist, pharmacist | Payment for orders and medicines; samples collected; medicines dispensed | Bills, samples, dispenses | Unpaid orders stay visible instead of being lost |
| 11 | Close the visit | Portal | Visit closes at day end; reports reach the patient by SMS link | Visit status | Visits left open are listed the next morning |

## Emergency

Emergency registers in seconds and treats at once; full registration and payment follow care, never come before it. Every case ends in exactly one of five dispositions.

| # | Step | Who | In the portal | Record | Control |
|---|---|---|---|---|---|
| 1 | Arrival | Emergency desk | Quick registration: name, age, sex, contact; "unknown" allowed | Emergency visit, arrival time | An unknown patient gets a temporary UHID, merged with the real one later |
| 2 | Triage | Triage nurse | Priority category, vitals | Triage record and time | Arrival-to-triage and arrival-to-doctor times show on the emergency board |
| 3 | Medico-legal check | Emergency doctor | Mark as MLC; police intimation details | MLC register entry | MLC records are visible only to the MS, the HOD and the quality team, and cannot be deleted |
| 4 | Assess and treat | Emergency doctor, nurse | Notes, urgent orders, medicines given | Notes, orders, medication chart | Urgent orders go to the front of the lab and imaging queues |
| 5 | Deposit or panel | Cashier | Deposit, insurance or scheme check, after the patient is stable | Receipt or panel reference | Treatment is never held for payment |
| 6 | Disposition | Emergency doctor | Admit (ward or ICU), discharge home or to OPD, LAMA, death, or referral | Disposition with reason and time | The case cannot close without one; LAMA and death need reason, age and dues status |
| 7 | Hand-over | Emergency nurse | Admission goes to the admission desk; LAMA form signed; death and referral go to their workflows | Linked records | Each branch continues in its own section below |

The emergency conversion rate counts the first two dispositions (admitted, and sent home or to OPD) against all emergency visits of the day.

## Admission, transfer and beds

A bed is allotted only against an admission request, and every bed is always in exactly one state, so the bed board, occupancy and room charges never disagree.

| # | Step | Who | In the portal | Record | Control |
|---|---|---|---|---|---|
| 1 | Admission request | Doctor (OPD or emergency) | Department, consultant, ward type, provisional diagnosis | Admission request | Starts the "waiting for a bed" clock |
| 2 | Estimate and deposit | Admission desk, cashier | Estimate from package or tariff; deposit, or insurance pre-authorisation | Estimate; receipt or pre-auth request | Insured patients continue in Billing and insurance |
| 3 | Consent | Admission desk, doctor | General consent; procedure consents later | Signed consent, scanned or e-signed | No admission without general consent |
| 4 | Allot a bed | Admission desk | Bed board shows clean vacant beds by ward and type | Bed stay begins | Only a clean vacant bed can be allotted; the bed class sets the room tariff |
| 5 | Wristband | Admission desk | Band with name, UHID and barcode | Band printed | Two identifiers are used for every later order and medicine |
| 6 | Receive in the ward | Ward nurse | Accept the patient; initial nursing assessment | Ward arrival time | Patient appears in the ward census |
| 7 | Transfer | Doctor orders, nurse carries out | Change of bed, ward or ICU | One bed stay ends, the next begins | Charges switch to the new bed class by themselves |
| 8 | Bed turnaround | Housekeeping | After a discharge or transfer: cleaning, then ready | Bed state changes with times | Turnaround time shows on the operations board |

Bed states: **vacant and clean** → **occupied** → **vacant, to clean** → **cleaning** → back to vacant and clean. A bed can also be **reserved** for an expected admission or **blocked** for maintenance; a blocked bed is left out of available beds for occupancy.

## Inpatient care

The medicine loop is the core of inpatient safety: the doctor orders, the pharmacist checks and dispenses, the nurse gives and charts, and every miss is visible the same shift.

*Figure (each medicine passes three people, and each step is checked):* Doctor orders (drug, dose, route, frequency; checked for allergy, dose, interactions) → Pharmacist verifies, dispenses (per patient, to the ward; high-alert drugs: second check) → Nurse scans and gives (wristband and drug scanned; warns on wrong patient, drug or time) → Charted in the medication record (given, held or refused, with reason; missed doses listed every shift) → reviewed on the next round. Closed-loop medication: 4 steps, 3 people.

Steps 3 to 5 in the table below are this loop; the rest of the table covers rounds, nursing charts, OT and ICU.

| # | Step | Who | In the portal | Record | Control |
|---|---|---|---|---|---|
| 1 | Doctor's round | Consultant | Round note per patient; plan; new orders | Round time | Patients not seen by the hour the hospital sets are flagged to the HOD |
| 2 | Nursing assessment and charts | Ward nurse | Vitals, intake and output, pain, fall and pressure-sore risk | Nursing charts | An early-warning score (the scale the hospital chooses) flags a deteriorating patient to the doctor |
| 3 | Medication order | Doctor | Drug, dose, route, frequency, start and stop | Medication order | Allergy, duplicate, dose and interaction checks |
| 4 | Pharmacist check and dispense | Pharmacist | Verify the order; dispense to the ward per patient | Dispense, charged to the patient | High-alert drugs need a second check |
| 5 | Give and chart | Ward nurse | Scan the wristband and the drug; chart given, held or refused, with reason | Medication administration record | Wrong patient, drug or time is warned before charting; missed doses are listed per shift |
| 6 | Handover | Ward nurse | Handover note per patient at shift change | Handover record | A handover not accepted by the next shift is flagged |
| 7 | Diet | Nurse, dietician | Diet order | Diet list for the kitchen | Diet changes reach the kitchen list at once |
| 8 | OT booking | Surgeon | Procedure, date, surgeon, anaesthetist, implants needed | OT schedule | The slot confirms only after the pre-anaesthetic check and the procedure consent |
| 9 | OT day | OT nurse, anaesthetist, surgeon | Surgical safety checklist (sign-in, time-out, sign-out); anaesthesia record; operation note; implants and consumables used | OT record with in and out times | The case cannot close with the checklist incomplete; consumables are charged from what was used |
| 10 | ICU stay | ICU doctor, ICU nurse | Hourly chart; ventilator, central line and catheter days | ICU chart | ICU beds feed ICU occupancy; device days feed the infection indicators |

## Diagnostics

No result reaches a doctor until it is verified, and a critical result is not finished until someone has acknowledged it by name.

### Laboratory

| # | Step | Who | In the portal | Record | Control |
|---|---|---|---|---|---|
| 1 | Order | Doctor | Tests, priority (routine or urgent), clinical note | Lab order | Duplicate test within a set period is warned |
| 2 | Payment or charge | Cashier (OPD); automatic (IPD) | OPD pays before collection; IPD is charged to the account | Receipt or charge | Emergency samples never wait for payment |
| 3 | Sample collection | Phlebotomist or ward nurse | Barcode label printed at the bedside or counter; collection time | Sample with barcode | Label printed only after the wristband or patient ID is checked |
| 4 | Receive in the lab | Lab technician | Scan to receive; reject with reason (clotted, haemolysed, mislabelled, too little) | Accession time or rejection | A rejected sample creates a recollection request |
| 5 | Run | Lab technician | Results from the analyser interface, or entered by hand | Raw result | Reference ranges by age and sex; delta check against the last result |
| 6 | Verify and release | Technician, then pathologist where required | Verify; release to the doctor's screen and the patient's SMS link | Verified report with names | An amended report keeps the earlier version |
| 7 | Critical value | Lab technician | Phone the doctor or ward; record who was told and when | Critical value log | Unacknowledged critical values escalate to the MS |

### Radiology

| # | Step | Who | In the portal | Record | Control |
|---|---|---|---|---|---|
| 1 | Order | Doctor | Study, priority, clinical question | Imaging order | Contrast studies need kidney function and consent recorded |
| 2 | Schedule | Radiology desk | Slot on a machine; preparation instructions sent | Appointment | Machine calendar shows booked and free time |
| 3 | Perform | Radiographer | Patient checked in; study started and finished | Start and end times | The machine receives the order from the portal, so names cannot be mistyped |
| 4 | Images | Imaging machine | Images stored in the image store (PACS), linked to the order | Image link | Each report opens its own images |
| 5 | Report | Radiologist | Report from templates; verify and release | Verified report | Critical findings are phoned and logged as in the lab |

Machine hours used come from the start and end times in step 3; machine downtime comes from the facilities workflow.

## Discharge, death, LAMA and referral

Every inpatient stay ends in one of five ways (discharged, LAMA, death, referred, absconded), and each way has its own record so the counts and reviews are never guessed.

### Planned discharge

| # | Step | Who | In the portal | Record | Control |
|---|---|---|---|---|---|
| 1 | Discharge advice | Consultant | Mark "fit for discharge"; expected time | Advice time | Starts the advice-to-departure clock |
| 2 | Discharge summary | Resident or consultant | Drafted from the record: diagnoses, procedures, results, medicines, follow-up | Signed summary | Consultant signs before it is printed |
| 3 | Clearances | Nurse, pharmacist | Lines removed, unused medicines returned and credited, belongings | Clearance ticks | Returned medicines are credited before the final bill |
| 4 | Final bill or insurer approval | Billing desk | Final bill; insurer final approval for cashless patients | Final bill | Cannot finalise while orders are still pending |
| 5 | Settlement and gate pass | Cashier | Payment or approved amount; gate pass printed | Gate pass, departure time | Gate pass only after the bill is settled or approved |
| 6 | Bed released | Portal, housekeeping | Bed moves to "vacant, to clean" | Bed state | Starts bed turnaround |
| 7 | Feedback | Portal | SMS link to the feedback form | Feedback | Low scores open a complaint (Quality and governance) |

### Other ways a stay ends

| Event | Who records it | What must be recorded | Then |
|---|---|---|---|
| LAMA (left against medical advice) | Treating doctor | Counselling done, reason, signed LAMA form, patient's age, dues cleared or not | Death and LAMA review queue |
| Death | Treating doctor | Time of death, cause, death summary, medical certificate of cause of death, dues status, MLC flag | Relatives informed; body handover or police for MLC; report to the registrar of births and deaths; review queue |
| Referral out | Treating doctor | Reason (no bed, no specialist, patient's wish), receiving hospital, summary sent, transport | Referral review |
| Absconded | Ward nurse | Time noticed, search done, who was informed | MS informed; police if required |

### Medical records

After departure the medical records department checks the file is complete, codes the diagnoses and procedures in ICD-10, and closes the record. Copies are released only with the patient's consent or a legal request, and each release is logged. The retention period is set by the MRD in line with applicable rules.

## Billing and insurance

Every charge comes from something that happened (an order done, a bed-day at midnight, a dispense, OT minutes), so the bill builds itself during the stay instead of being typed at discharge.

| # | Step | Who | In the portal | Record | Control |
|---|---|---|---|---|---|
| 1 | Tariffs and packages | Billing head | Price per service by bed class and panel; packages with what they include | Tariff master | Changes are dated and approved; old bills keep old prices |
| 2 | Charge capture | Portal | Charges posted from orders done, midnight bed census, dispenses, OT use | Charges on the patient account | A "done but not billed" report catches leakage |
| 3 | Deposits | Cashier | Advance at admission; top-ups when the balance runs low | Receipts | Low-balance alerts go to the billing desk, not the bedside |
| 4 | Interim bill | Billing desk | On request, or on a set day for long stays | Interim bill | Shows package limits used so far |
| 5 | Discounts and concessions | Billing desk, approver | Amount, reason, approver | Discount record | Approval limit by role; all discounts reported monthly |
| 6 | Final bill | Billing desk | After discharge advice, with pharmacy returns credited | Final bill | Cannot finalise with pending orders |
| 7 | Payment and refund | Cashier | Cash, card or UPI; refund of excess deposit | Receipts, refunds | A refund needs approval |
| 8 | Day close | Cashier, accounts | Cash and digital totals matched to receipts; posted to the accounting package | Day-close record | Any difference must be explained before closing |

### Cashless insurance and government schemes

1. **Eligibility** at admission: insurer or scheme card, policy, ID proof; panel and bed class checked.
2. **Pre-authorisation**: estimate and the doctor's notes sent on the insurer's or TPA's portal (or the National Health Claims Exchange where the insurer uses it); time sent is logged.
3. **Approval or query**: approved amount recorded; a query is answered from the record; an **enhancement** is requested if the stay or cost grows.
4. **Discharge**: final bill and documents sent for final approval; the patient pays co-pay and items the policy does not cover.
5. **Claim submission**: claim file with documents uploaded; upload date logged.
6. **Settlement**: amount received, deductions with reason, or rejection; the balance stays in outstanding and ages until closed.

Controls: claims not uploaded within the days the billing head sets are flagged; deductions are grouped by reason each month so recurring ones can be fixed at the source.

## Pharmacy and stores

Stock moves only by a document (purchase order, receipt, issue, dispense, return, adjustment), batch by batch, so the portal always knows what is on each shelf and when it expires.

| # | Step | Who | In the portal | Record | Control |
|---|---|---|---|---|---|
| 1 | Formulary and reorder levels | Pharmacy committee, pharmacist | Items, generics, essential list, reorder level per store | Item master | A non-formulary item needs approval |
| 2 | Indent | Ward, OT, pharmacy, departments | Request stock from the main store | Indent | Indents above usual use are highlighted |
| 3 | Purchase order | Purchase officer | Order from an approved vendor at the contracted rate | Purchase order | Approval limit by amount; rate taken from the contract |
| 4 | Goods receipt | Store keeper | Receive against the order: batch, expiry, quantity, MRP | Goods receipt; stock up | Short, excess or damaged items recorded; items too close to expiry rejected |
| 5 | Issue | Store keeper | Issue to pharmacy, wards and OT against indents | Stock transfer | First-expiry-first-out by batch |
| 6 | OPD dispense | Pharmacist | Dispense from the e-prescription; bill the patient | Sale; stock down | Schedule H1 register filled automatically; narcotics need their register entry |
| 7 | IPD dispense | Pharmacist | Dispense per patient per order to the ward | Charge on the patient account | Only verified orders can be dispensed |
| 8 | Bounce | Pharmacist | Item not dispensed, with reason: out of stock, not in formulary, patient declined, substitute refused | Bounce record with prescriber | Bounces feed reorder and formulary review |
| 9 | Returns | Ward nurse, pharmacist | Unused medicines returned at discharge or on stopping | Credit to the bill; stock back | Returned items are checked before going back on the shelf |
| 10 | Expiry and stock count | Pharmacist, store keeper | Near-expiry list; periodic physical count | Adjustment with approval | Every difference needs a reason |

## Hospital HR

Portal access follows the staff record: no active record, no login, and access ends the day a person leaves.

| # | Step | Who | In the portal | Record | Control |
|---|---|---|---|---|---|
| 1 | Onboarding | HR | Staff record, department, designation; documents; professional registration for doctors and nurses | Staff record | Registration number and expiry are required for clinical staff |
| 2 | Portal access | HR, IT | Role and unit assigned from the designation | User account | Clinical roles only after registration is verified |
| 3 | Roster | HOD, Nursing Superintendent | Shifts per ward or department, weeks ahead | Roster | Roster below the ward's target ratio is flagged before it is published |
| 4 | Attendance | Biometric devices, portal | Punches matched to the roster; first punch of the day is in, last is out | Attendance per shift | Absent against roster shows on the nursing screen in the shift |
| 5 | Leave and swaps | Staff, approver | Request, approve, roster updated | Leave record | Approval checks cover for the shift |
| 6 | Training | HR, Nursing Superintendent | Calendar, attendance, mandatory list per role | Training record | Mandatory training due is listed per person |
| 7 | Renewals | HR | Registration and certificate expiry dates | Renewal alerts | Alert before expiry; expired clinical registration is reported to the MS |
| 8 | Exit | HR | Clearance; last working day | Exit record | Portal access removed on the last working day |

## Facilities

Every request, machine, cleaning job, waste bag and licence has an owner and a due time in the portal, so nothing waits on a phone call being remembered.

| Workflow | Steps | Who | Control |
|---|---|---|---|
| Maintenance request | Raise with photo and location → assign with priority → work done → ward in-charge signs off → closed | Any staff; admin; technician; ward in-charge | Critical requests open past the set hours escalate; repeat faults on one asset are flagged |
| Biomedical equipment | Asset register → preventive maintenance schedule → calibration → breakdown logged with downtime → repaired and back in service | Biomedical engineer | Overdue maintenance or calibration is flagged; service contracts ending are listed ahead of time |
| Housekeeping | Bed released → cleaning started → cleaning done → bed ready; area cleaning schedules | Housekeeping supervisor | Bed turnaround time on the operations board |
| Biomedical waste | Bags by colour category weighed per ward each day → handed to the authorised operator with a record | Ward staff; waste in-charge | Daily weight by category and handover log kept for inspection |
| Licences and statutory calendar | Each licence with its renewal date and owner → renewal started → renewed and filed | Admin head | Alerts before expiry; expired licences go to the president's red flags |

## Quality and governance

Every adverse event, death, LAMA and complaint lands in a queue with an owner and a deadline, and the president sees what is overdue, not just what happened.

| Workflow | Steps | Who | Control |
|---|---|---|---|
| Incident reporting | Any staff reports (named or anonymous, as the hospital decides) → quality team grades severity → investigation → actions with owners → closed | Any staff; quality coordinator | Serious incidents alert the MS at once; overdue actions are listed |
| Death and LAMA review | Each case queued automatically → committee reviews within 7 days → findings and actions → closed | MS, HOD, quality team | Reviews past 7 days show on the president's red flags |
| Feedback and complaints | SMS or QR form at OPD and discharge → a low score or a complaint goes to the department head → reply to the patient → closed | Patients; department heads | Reply due date tracked; scores by department and doctor |
| Alerts | Event happens → the named person is told in the portal, by email or SMS → acknowledged | Portal | An alert not acknowledged in its time goes one level up |
| Daily digest | Midnight census and day close → digest built → sent to the president at 9:00 | Portal | Digest lists red flags with their owners |
| Monthly MIS | Month closes → MIS pack, quality indicators and doctor scorecards built the next day → each doctor sees their own scorecard first → shared with HODs and the president | Portal; MS; HODs | Numbers follow the signed KPI dictionary |

## Status reference and daily cycle

Each record type moves through a fixed set of states, and each change is stamped with user and time; these are the states developers build and the dashboards count. The last state in each row is where the record closes; the line under it lists the other ways it can move or end.

| Record | States | Other ways it moves or ends |
|---|---|---|
| OPD visit | Registered → Waiting → In consultation → **Completed** | or: admission requested, which opens an admission |
| Admission | Requested → Bed allotted → In ward → Discharge advised → **Discharged** | other ends: LAMA, death, referred, absconded |
| Bed | Vacant, clean → Occupied → To clean → Cleaning | loops back to vacant, clean; may be reserved or blocked |
| Lab order | Ordered → Collected → Received → Resulted → Verified → **Released** | rejected sample: back to collected; amended report keeps the old version |
| Bill | Open → Interim → Final → **Settled** | excess deposit: refund due, then settled |
| Insurance claim | Pre-auth sent → Approved → Final approval → Submitted → **Settled** | may pass through query or enhancement; may end short-paid or rejected |

### Daily and monthly cycle

| When | What happens | Who |
|---|---|---|
| All day | Alerts as events happen; escalation if not acknowledged | Portal |
| Every shift change | Nursing handover; roster checked against punches | Ward nurses, Nursing Superintendent |
| Midnight | Bed census taken; bed-day charges posted; the day's counts frozen | Portal |
| After cash counters close | Day close: cash and digital matched to receipts and posted to accounts | Cashiers, accounts |
| Morning | MS runs the operations meeting from the operations board | MS, HODs |
| 9:00 | Yesterday's digest with red flags and owners sent to the president | Portal |
| Day 1 of each month | MIS pack, quality indicators and doctor scorecards for the month just closed | Portal, MS |
| Within 7 days of each death or LAMA | Case review closed with findings and actions | Review committee |
