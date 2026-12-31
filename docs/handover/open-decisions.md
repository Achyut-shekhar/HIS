# Open decisions and go-live readiness

For the hospital's management. Written 2026-12-18; updated 2026-12-24 for slice 37.

## What this document is

The software was built with answers to many questions the hospital has not yet given. Where a question was open, the software uses a **default** so that work could go on. This document lists every such question in one place: what the default is, who in the hospital should decide, and what the answer holds up.

How to read the tables:

- **Default today** is what the software does now. "None: must be decided" means the software has no answer and something outside the software is needed.
- **Who decides** is a suggested role. The hospital may choose differently.
- **Before first patient** is **Yes** when the question should be settled before the first real patient is registered. "No" means it can wait, but the default stays in force until someone changes it.
- Most defaults can be changed later. Changing one may need the software team, so tell them early.

What was built is summarised in the [system overview](system-overview.md); what is still missing is in the user guide's [Not in the system yet](../user-guide/README.md#not-in-the-system-yet). Step numbers follow the hospital's workflows document. The [handover pack index](README.md) lists the other documents.

The names, logins and data in the demonstration are invented. They are not a decision about real people.

---

## Summary: what must be answered before the first real patient

1. Who owns the project and signs go or no-go (G1).
2. Where the system is hosted, and the recovery targets (G2, G3).
3. The legal position on health data (G5).
4. The web address and certificate (G4).
5. The hospital name printed on receipts and slips (G8).
6. Printers, label printers and scanners (G9).
7. Which roles use two-step login, and idle timeouts on shared PCs (L1, L2, L3).
8. A second IT administrator and the lost-administrator procedure (L5, L8).
9. The department list (L9) and who verifies professional registrations (H1).
10. Patient duplicate matching accepted by the front office (P2).
11. Consultation fees, free follow-up rules, the discount and refund rules (F1, F2, B3, B4).
12. Prices, the tax position and panel rules (B1, B2, B5).
13. Medicines: the formulary, dose rules, stock scope and shelf-life rules (M1 to M5).
14. Laboratory: ranges, which tests need a pathologist, critical-value rules (T1, T2, T3).
15. Radiology: study setups, the contrast rule, booking hours (R1, R2, R4).
16. Who approves each kind of master data (A1 to A3).
17. Vital ranges and the diagnosis code list (F14, F15).
18. Receipt numbering and the accounting hand-off (B12, B13).
19. Emergency: the triage scale, who reads medico-legal records, disposition changes, consent deferral and allergies for an unknown patient (EM1, EM2, EM6, EM8, EM9, EM10, EM11).
20. Patient merge: who approves merges and reversals, and the allergy-status rule (PM1, PM3, PM7).
21. Admission and beds: the minimum deposits and low-balance lines per bed class, which admissions need no deposit, who may waive a deposit, the consent rule for an unconscious patient with no relative, and the wristband label (AD1, AD2, AD3, AD5, AD10).
22. The midnight census: the bed-day rule (what counts as a day), the date the census starts, who may run it again, the deadline for an overdue run, who approves ward, bed and deposit changes (CN1 to CN8).
23. Appointments: who keeps the doctors' schedules and whether that person may search patients, how far ahead a booking can be made, and the queue rule for booked patients (AP1, AP2, AP6).
24. Ward care: the early-warning scale (provisional, to be checked against the published NEWS2 chart), which scores need a doctor's review, the observation intervals, that inpatient orders are never held for payment, who may order and acknowledge critical values for an admitted patient, and that no one is messaged about a high score (WC2 to WC4, WC8, WC10 to WC12).
25. The medication loop: the interaction list (provisional and short: the pharmacy committee must check and extend it), the dose rules for the new inpatient medicines (none), the dose times and shifts, which medicines are high-alert, the scan override rule, whether a high-alert dose needs a second nurse, the credit for returned medicines and the register rule (MD1 to MD3, MD6, MD7, MD9, MD12 to MD15).
26. Nursing handover and diet: the shift times and handover windows, who may accept a handover (never the nurse who wrote it), the date the "Handover not done" flag starts, who writes a diet order, the meal times and cut-offs, what the kitchen sees (initials only), and that the dietician does not read the chart (DT1 to DT9, DT11).
27. OT booking and the OT day: who books and takes the consent, how far ahead and how long, how long a pre-anaesthetic check is valid, the WHO checklist wording (the OT committee confirms it), a reason for a No on a safety item, the check-in and back-entry windows, how OT time is charged, when each charge posts, the OT store as the only source, serial numbers for implants and who records local anaesthesia (OT1 to OT11).
28. The ICU stay: who the ICU doctor is and what they may do, the hourly chart's frequency and grace, the chart fields and bounds, whether the early-warning score is used in the ICU, which devices count, when device days are counted, the late-record window for devices, whether a ventilator day is charged, who sees device days and ICU occupancy, and who records infection events (ICU1 to ICU10).
29. Planned discharge and the inpatient bill: who signs the summary, what a pending order is, the bed-day of the day of departure, who proposes and approves a discharge credit, the nursing clearance ticks, how the deposit left over is refunded, the printouts, discounts on inpatient bills and the stand-in for the insurer's approval (DC1 to DC4, DC6, DC8, DC11, DC14, DC15); how the pharmacist reaches the pharmacy clearance is settled by SE19 (see 11J).
30. The other ways a stay ends and the reviews: the wording of the LAMA form and of the medical certificate of cause of death, who counts as medico-legal and that the body goes only to the police, that a body is never held for dues, the registrar report period, who is told of an absconding, who reviews and the review periods, how a death recorded in error is corrected after the body left, and how a credit is refunded (SE2, SE6, SE7, SE8, SE10, SE11, SE13, SE14, SE16, SE20).
31. Medical records: the retention periods (placeholders), the procedure coding system, loading the full ICD-10 list and its licence, who may be given copies on what legal basis, who approves a release, what an ID proof records, and what closing a record locks (MR5, MR6, MR9, MR11, MR13 to MR15).
32. Billing and insurance: the package contents and prices for each payer, who may change a payer and attach a package, which panels get the tracker (corporate does not), the claim upload days per payer, and who may write money off, including the deduction path (BI2, BI4 to BI9, BI14, BI18).
33. Billing controls: the approval limits (billing head ₹5,000 per OPD discount, ₹25,000 per admission for concessions, ₹25,000 per claim for write-offs and deductions; medical superintendent no limit), whether the limit is per concession or per admission, concessions on insured stays, who changes a limit, the interim bill day, and who sees Not billed (BL1 to BL16).
34. Pharmacy and stores: who holds the store keeper, purchase officer and materials manager roles as three separate people, the purchase and adjustment limits (materials manager ₹2,00,000 and ₹25,000; medical superintendent no limit), the non-formulary rule, the rate and GST position of a contract rate, the blind count, and who may raise indents and needs the Unit stores role (ST1 to ST5, ST13, ST22).
35. Rosters, attendance, leave and swaps: the shifts (WF2), the target number of staff for each shift (WF3), who keeps which roster (WF4), where attendance comes from (WF5), who approves leave (WF14) and who sees a leave reason (WF16) (see section 11O).
36. Training, renewals and exit: the course list and how long each lasts (TE2), what the mandatory list is keyed on (TE1), who clears Accounts until an accounts role exists (TE10), whether clearance should hold back the end of access (TE11), who may end access at once (TE13), who acknowledges an expired registration (TE14), who acknowledges the medical superintendent's own expired registration (TE17) and the head of department's hospital-wide grant (TE18) (see section 11P).
37. Maintenance requests and biomedical equipment: the priority limits (FA2), who signs off (FA5, FA21), whether an overdue or failed device is blocked (FA7, FA8), who is told of an escalation (FA11), how long photos are kept (FA9), what happens to the radiology bookings when a machine is out of service (FA15) and who sits in the three new roles (FA18, FA26) (see section 11Q).
38. Housekeeping, biomedical waste and licences: the waste colours and the 48-hour storage limit (FB6, FB11), who is the waste in-charge (FB10), the operator's authorisation rule (FB13), the cleaning schedule of each area and the risk levels (FB1, FB2), who owns each licence and duty and the renewal lead times (FB14, FB15, FB19), who is told of an expired licence (FB17, FB21), and a second person to inspect rounds and to name when an owner leaves (FB27, FB31) (see section 11R).
39. Incidents and alerts: who sees an incident and the reporter's name (QG5), the quality team of at least two so that a closer is never the investigator or the reporter (QG6), the categories (QG2), what is serious (QG4), the escalation chain and the minutes to acknowledge (QG10, QG11), that nobody is messaged (QG17), where a doctor told of an inpatient or emergency result goes (QG26) and the legal standing of a report (QG20) (see section 11S).
40. Feedback and complaints: which visits and stays get a slip and for how long (FC1, FC2, FC4), what the slip shows (FC5), what counts as a low score and whether it opens a complaint (FC8, FC9), the reply due date and who is alerted (FC11, FC14), who sees the patient's identity (FC18, FC30), how long feedback is kept (FC19), the patient page's hostname and certificate (FC22) and the smallest count for a doctor's score (FC16) (see section 11T).
41. The president's red flags and the 9:00 digest: the twelve starting red flags with their thresholds, levels and owners (RF1), how long the digest stays in shadow before the president reads it (RF4), that the president's login needs two-step login (RF6), and that no patient identity is in the digest (RF7) (see section 11U).
42. The monthly MIS: that every KPI and its definition are provisional until the KPI document is supplied (MM1), that the medical superintendent alone signs (MM2), the 3-day window before release (MM3), the smallest department and feedback counts (MM5), the readings of the quality KPIs (MM6 to MM12, MM18 to MM23), that infection rates have no data source (MM13), that a unit-only head-of-department grant opens none of the monthly MIS (MM24) and that the president, heads of department and quality team read only released packs (MM14) (see section 11V).

---

## 1. Governance and hosting

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| G1 | Who is the full-time product owner? Who chairs the steering committee? Who signs the clinical and financial master data, and who decides go or no-go? | None: must be decided. The plan suggests a committee chaired by the Medical Superintendent (MS). | Management, MS | Go-live. Master data cannot be signed off without named signers. | Yes |
| G2 | Is the system hosted on the hospital's own servers or in the cloud? How many sites? What may depend on the internet (SMS, email, national health systems)? | None: must be decided. | Management, IT, hospital legal | Go-live. The database is the single point of failure, and its high availability and backups depend on this. | Yes |
| G3 | What are the recovery time target (how long may the system be down) and the data-loss target (how much work may be lost)? Who owns high availability and backups? | None: must be decided. | Management, IT | Go-live | Yes |
| G4 | The one web address for the system, and who arranges its security certificate. | None: must be decided. | IT | Go-live | Yes |
| G5 | What does the Digital Personal Data Protection Act 2023 require for patient data, including where it may be stored? The plan says only that hospital legal should confirm. This document does not state the law. | None: must be decided. | Hospital legal | Go-live, and the hosting choice | Yes |
| G6 | The key performance indicators document (the plan's "KPI companion document"), or the person who signs provisional indicators. | Answered with a default (slice 37): **42 provisional KPIs in the software, each signed by the medical superintendent on a quality team proposal** before it shows a number: see MM1 and MM2 (section 11V). The hospital's own document, when supplied, replaces the wording and may add or drop KPIs (a software change). | MS | The monthly pack's numbers: until a KPI is signed it shows **Not signed**. | Yes |
| G7 | Start registration for bulk patient SMS with the regulator (TRAI DLT), and agree the patient consent wording. | None: must be decided. Patient SMS is not built. | Management, hospital legal | Patient SMS (a later phase). It has a long outside lead time, so start early. | No |
| G8 | The exact hospital name printed on receipts, slips and the app header. | The name "GEIMS". The decision record says to confirm it at handover. | Management | The look of printed receipts | Yes |
| G9 | Which printer models (receipts, token slips, labels) and which barcode scanners? | None: must be decided. Sample labels print from the browser on any printer that can. | IT, lab, pharmacy, front office | Go-live. The plan wants a hardware test week. | Yes |

## 2. Logins and access

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| L1 | Which roles besides IT administrators must use two-step login (medical superintendent, billing head, HR)? | Only the IT administrator role. Anyone may switch it on for their own login. | MS, IT, HR | Nothing in the software. A security choice. | Yes |
| L2 | May authenticator apps run on staff's personal phones? | The software does not restrict it. | MS, IT | Nothing | Yes |
| L3 | How long before an unused session ends on each kind of PC (ward, counter, doctor)? | 30 minutes without activity and 12 hours at most, the same for every PC. Different times per kind of PC are not built. | MS, nursing leadership, IT | Nothing. The plan says to tune it in the pilot. | Yes |
| L4 | Does a person's access end at the start or the end of their last working day? | **The end of the day, and it is in force since slice 31:** the login works until 23:59:59 on the last working day and is refused from 00:00:00 the next day, before and without the nightly job (see TE8 in 11P). | HR manager | When a leaver's access stops | No |
| L5 | Does giving a privileged role, or resetting a privileged login, need a second IT administrator? Privileged roles are IT administrator, HR manager, HR executive and billing head. | Yes: built and switched on. The hospital must confirm it. It needs at least two IT administrators. | MS, IT | Go-live: the hospital needs a second IT administrator. | Yes |
| L6 | The separation rules built in: HR makes staff records, and IT makes logins and grants roles; nobody can change their own access; the last IT administrator cannot be removed. | As described. Nobody may hold both an HR staff-management role and an IT login-management role. | MS, HR manager, IT | Nothing. Confirm. | No |
| L7 | Which roles does each job title suggest when IT grants access? | A fixed list built in (for example, Cashier suggests the cashier role). IT still chooses. There is no screen to change the list. | HR manager, IT | Nothing. A change needs the software team. | No |
| L8 | What happens if the only IT administrator loses both the authenticator and the recovery codes? | No hospital procedure. Recovery needs someone with access to the database server. Keeping two IT administrators avoids it. | IT, management | Go-live safety | Yes |
| L9 | Who owns the department list, and what is the list? Is an OPD clinic a department or part of one? Heads of department are not recorded. | IT administrators add departments directly. A fuller plan (HR proposes, an HR manager approves) is written but not built. Each clinical speciality is a department. A deactivated department is not brought back; a new one is made. | MS, HR manager, IT | Staff records, OPD visits and billing all use departments. | Yes |
| L10 | How many days are old login tokens kept after a session ends? They only help investigate a suspected stolen login; the security alert itself is kept separately. | Built in slice 17: a daily job deletes the login tokens of sessions that ended more than **90 days** ago (the setting `refresh_token_retention_days`; the security alert itself is never deleted). 90 days is in use until the hospital has a retention rule for security records. | IT, management | Nothing. Change the number in the setting if the rule differs. | No |

## 3. Professional registrations (HR)

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| H1 | Who verifies a professional registration (doctors, pathologists and radiologists: Medical; OPD nurses: Nursing; pharmacists: Pharmacy) against the council's register? | The HR manager, never the person who entered it. | MS, HR manager | Clinical access: a doctor, OPD nurse, pharmacist, pathologist or radiologist without a current verified registration cannot work in their clinical role. | Yes |
| H2 | When a staff member is renamed, should their clinical access stop until the registration is entered and verified again under the new name? | Yes, it stops. | MS, HR manager | Nothing. Confirm. | No |
| H3 | An expiry at midnight takes up to 30 seconds to take effect. Is that acceptable? | Accepted. | MS | Nothing | No |
| H4 | How are councils written when HR enters a registration? | Typed as on the certificate. The demonstration uses Uttarakhand councils; HR is to confirm the exact names. | HR manager | Nothing | No |

## 4. Patients and front office

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| P1 | UHID format. Should printed numbers be non-sequential so they do not reveal patient volumes? | An 11-digit number: 10 random digits and a check digit, never starting with 0, never reused. A merged patient keeps the number. | Front-office in-charge, MS | Nothing. Confirm. | Yes |
| P2 | Is duplicate matching good enough? The plan requires it measured on at least 200 real, labelled pairs and accepted by the front-office in-charge. | Built and tested on invented names only. Searches with a misspelling and a left-out word can miss (8.4% in the invented test). Not measured on real data. | Front-office in-charge | Go-live. This is a go-live gate in the plan. | Yes |
| P3 | Number format for inpatient numbers. | The system issues the IP number: IP, the financial year and six digits (for example IP-2627-000001), gap-free through the year. The desk's old **Admitted** button still takes the old system's number, for a patient admitted outside the portal. | Admission desk lead, IT | Whether the old system's numbers must be kept | No |
| P4 | Editing identifiers, ABHA, printing, and a scan for duplicates. (Emergency registration is built: see EM5. Merging two records is built: see PM1 to PM9.) | Not built. A person proposes each merge; nothing scans the database. | MS, front-office in-charge | A later phase (the duplicate scan is planned for Phase 5). | No |

## 4A. Appointments (slice 18)

Booking is built with the defaults below, from the plan and the build specification. The hospital must confirm them. "Before first patient" is **Yes** where a wrong default would change how the first day's patients are seen.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| AP1 | Who keeps each doctor's schedule? | The **OPD coordinator** (a new role, usually held by an OPD Coordinator) adds and ends sessions and the days a doctor is not available. The front office reads and books but cannot change a schedule, so the people booking cannot reshape a doctor's day to fit a booking. The coordinator also holds the right to find a registered patient (**patients.patient.read**, as the front office), so it can book registered patients; without that right it could book only callers who are not registered. | MS, OPD heads, HR (the designation) | Who may change when a doctor sees patients; the coordinator's access to patient search | Yes |
| AP2 | How far ahead can an appointment be booked? | From today up to 30 days ahead. Not before today. | MS, OPD heads | The slots offered; a patient who wants a later date is refused | No |
| AP3 | How many patients in one slot? | Set for each session by the coordinator: 1 to 10 places, default 1 on the screen. The database refuses one more than the places. | OPD heads, each doctor | How many patients a doctor sees at the same time | No |
| AP4 | May someone who is not yet registered be booked? | Yes: a caller's name and a 10-digit mobile number are enough; the patient is registered at check-in. If the number belongs to a registered patient the screen offers that patient instead. | Front office head, MS | Whether the first call needs a registration; duplicate records if the number is not checked | No |
| AP5 | Is the fee taken at booking? | No. The fee is taken at check-in, as for a walk-in. An appointment that nobody comes for costs nothing and takes nothing. | Billing head, MS | Advance payment and no-show charges | No |
| AP6 | Are booked patients seen before walk-ins? | No. The queue stays in token order; a booked patient shows a badge "Appointment 10:30" in the doctor's **My queue**. The alternative is to call booked patients at their slot time. | MS, OPD heads, doctors | The doctor's queue order; the wait of a booked patient who arrives late | Yes |
| AP7 | How are patients reminded? | The front office phones tomorrow's booked patients from **Reminder calls** and records the outcome (Reached, No answer, Wrong number, Will not come). Nothing is sent: patient SMS is a later phase (it needs the hospital's SMS provider and DLT registration). | Front office head, management | Who spends time on calls; no reminder is sent when nobody calls | No |
| AP8 | What happens to an appointment nobody came for? | It shows **Did not come** the next day (nothing is stored), cannot be checked in, and can be rescheduled. No penalty, no limit on rebooking. | MS, OPD heads | A repeated no-show is not flagged | No |
| AP9 | What happens to booked appointments when a doctor is away or a session ends? | They stay booked. The coordinator is warned how many are affected, and they appear in **To rebook** for the front office to phone, reschedule or cancel. Nothing is cancelled automatically. | MS, OPD heads, front office head | Who tells the patient; an appointment left in **To rebook** is not noticed otherwise | Yes |
| AP10 | Is part of a session kept for walk-ins? | No share is held back; walk-ins join the queue with no slot. A fully booked session can still have walk-ins. | MS, OPD heads | How many patients a doctor sees in a session | No |

Also found while building, with the behaviour today:

- **Two records of one person.** If the front office has booked both records with the same doctor on the same day, the **merge is refused** until one of the appointments is cancelled. An appointment made for a record that is later merged keeps that record and is read through the merge.
- **A booked caller's phone shows only in two places**: the appointment search and **Reminder calls**. The day view, the doctor's list, the queues and the appointment page do not show it.
- **A doctor who is no longer eligible** (registration lapsed, suspended) is refused at booking and at check-in; an appointment already made is not cancelled by itself (it stays in the list until someone acts).
- **The search of appointments counts against the same per-user lookup limit as patient search** (120 searches per 15 minutes, 2,000 a day; a search that finds nothing counts 3). A desk that searches a lot by phone may reach it sooner; the hospital should confirm the size (it is set in `patients.limits.js`, not a screen setting).

---

## 5. OPD and fees

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| F1 | Consultation fees, free follow-up rules, and different fees for new and follow-up visits. | No rules. Each fee is a price in the price list. A free follow-up is a service with a zero price that the hospital sets up. A follow-up is priced like any service. | MS, billing head | Go-live. A wrong fee is charged to a real patient. | Yes |
| F2 | Which doctors have their own fee? | Only services marked for a doctor-specific price (consultations in the demonstration). The doctor needs a login and a verified registration. A visiting consultant needs a login first. | MS, billing head | Fee set-up | Yes |
| F3 | Token numbering. | Per doctor, per day, from 1. | Front-office in-charge | Nothing. Confirm. | No |
| F4 | Does an OPD patient need a separate numbered bill or GST invoice? | The OPD bill is a statement. The numbered documents are receipts. | Accounts head, billing head | Go-live if the answer is yes. | Yes |
| F5 | A cashier session and the day. | A cashier session belongs to one day. A cashier working past midnight closes and opens a new session. | Billing head | Nothing | No |
| F6 | Cancelling a visit. | Allowed with a reason until a receipt exists or the doctor calls the patient; cancelling reverses an unpaid fee. A paid visit cannot be cancelled: if the patient is not seen, front office closes it as not seen the next morning and billing refunds the fee (proposed by a billing executive, approved by a billing head). | Billing head, front-office in-charge | Nothing. Confirm. | No |
| F7 | Panel (insurer or employer) reference on a visit. | Free text, required. | Billing head | Nothing | No |
| F8 | Who sees prices? | Billing roles and cashiers. Front office and doctors do not. | MS, billing head | Nothing. Confirm. | No |
| F9 | Must every visit have an outcome (no follow-up, follow-up date, referral, or admission request) before it is finished? | Yes, required. One outcome per visit; a referral and a follow-up together are not supported. | MS | Nothing. Confirm. | No |
| F10 | A visit not finished by midnight. | The visit closes at the end of its day. Front office closes an unseen visit as "Not seen" with a reason, reversing an unpaid fee; a paid fee is refunded. A consultation open at midnight stays with the doctor to finish. | MS, front-office in-charge | Nothing. Confirm. | No |
| F11 | Doctors' orders. | Only the visit's doctor orders, during the consultation, and only after the allergy list is reviewed. The same test twice in one visit is refused; duplicates across visits are not checked, except lab tests (see T4). | MS | Nothing. Confirm. | No |
| F12 | Unpaid orders. | They stay listed with no time limit. A patient may pay for some items and not others. | Billing head | Nothing | No |
| F13 | Vitals, allergies and notes. | Vitals are entered by doctors and OPD nurses with a verified nursing registration. Notes, allergies and vitals are visible to doctors and OPD nurses only. Temperature may be entered in either unit and is stored in degrees Celsius. | MS, nursing head | Nothing. Confirm. | No |
| F14 | Vital ranges (normal and abnormal values) and the early-warning scale. | Provisional adult values; none for under 18. They cannot be changed on screen: a change needs the software team. | MS, nursing head, clinical heads | Clinical safety. A "no rule" message is shown where none exists. | Yes |
| F15 | The list of diagnosis codes (ICD-10). | A demonstration subset of 25 codes. The full WHO list is not loaded. | MS, medical records | Doctors cannot record a diagnosis that is not in the subset. | Yes |
| F16 | Referrals and admission requests. | An admission request is started in the system (Admission desk, **Start admission**: see AD1 to AD13) or, as before, recorded as Admitted with the old system's number or Cancelled. Ward types: General, Semi-private, Private, ICU, HDU. Front office sees follow-up dates and referral departments, not reasons or diagnoses. | MS, admission desk lead | Nothing | No |

## 6. Billing and accounts

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| B1 | Does GST or any tax apply to any service, and are prices inclusive or exclusive? | The software has no tax fields. A price is the amount charged. No screen or bill mentions tax. Adding tax after real prices are loaded is harder. | Accounts head, hospital accountant | Go-live. Decide before real prices are loaded. | Yes |
| B2 | Should a panel (insurer, employer, government scheme) be charged the cash price when it has no price of its own for a service? | No. A missing panel price makes a charge exception that billing prices by hand. The setting cannot be switched on later for an existing panel; a new panel must be created. | Billing head | Panel patients | Yes |
| B3 | The discount approval matrix: who may approve which discounts? | The billing head approves any discount or refund, of any amount. No limits by role. No discount on panel charges or medicines. | MS, billing head, accounts head | Nothing, but it puts all authority on one person. | Yes |
| B4 | The refund policy. | Refunds go through the same approval and are paid by the cashier. A refund cancels the test at approval; the lab is not asked whether it already did the test (see T5). Medicine refunds wait for pharmacy returns, which are not built. | MS, billing head | Nothing. Confirm. | Yes |
| B5 | Who approves price changes, and how large a change needs more than one approver? | One approver (the billing head). Large changes (double, half, zero) are flagged, not blocked. | MS, billing head | Nothing. Confirm. | Yes |
| B6 | May a price change take effect on the same day? May a past price be corrected? | A same-day change is allowed (the form suggests tomorrow). Corrections that start in the past are impossible; wrongly billed charges are corrected on the bill. A change may be scheduled up to 366 days ahead. | Billing head | Nothing | No |
| B7 | Highest price for one line. | 1,00,00,000 rupees, as a typing-error guard. | Billing head | Nothing | No |
| B8 | Are prices whole rupees? | Paise are allowed; more than two decimals are refused. | Billing head | Nothing | No |
| B9 | How long may a price-change request wait? | Until someone rejects or withdraws it. The inbox marks those whose date has passed. | Billing head | Nothing | No |
| B10 | A one-person billing office. The head cannot propose and the executive cannot approve. | Yes, by design. A temporary grant to another person covers absence. | Billing head, MS | Nothing | No |
| B11 | Who may propose new investigations or services in the catalogue? | Billing executives propose; billing heads approve. | Billing head, MS | Nothing | No |
| B12 | Numbering of receipts, refunds and bills: gap-free, resetting each financial year? | Gap-free per financial year, for example RC-2627-000001. | Accounts head | Nothing. Confirm. | Yes |
| B13 | The accounting package's import format, and an accounts role. | None: must be decided. The day close produces a plain CSV file. The billing head closes the day; there is no accounts role. | Accounts head | The day-close hand-off to accounts | Yes |
| B14 | Prices for a charge exception (a service with no price on its day). | Priced at the tariff of its service date, or today's if there was none then. | Billing head | Nothing | No |
| B15 | Importing prices from a spreadsheet. | Not built. Prices are entered with the forms. | Billing head | A large first price load will be slow by form. | No (but plan for it) |

## 7. Pharmacy

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| M1 | The formulary, the schedule classes, and the formats of the H1 and narcotic registers. | A seeded demonstration formulary. The registers are written automatically at hand-over. The hospital must load its own formulary and confirm the register format. | MS (as chair of the drugs and therapeutics committee), chief pharmacist | Go-live | Yes |
| M2 | Which dose checks are hard stops? | None are. An allergy match or an out-of-range dose can be overridden with a reason. Dose rules are provisional adult values; none for children. | MS, chief pharmacist | Clinical safety | Yes |
| M3 | Main store scope. | Vendors deliver straight to the OPD pharmacy; the pharmacist does goods receipts without purchase orders. The main store stays on the old system. There is no store keeper role. | Chief pharmacist, MS | Go-live of the OPD pharmacy | Yes |
| M4 | Shelf-life rules. | A receipt is refused if less than 90 days remain to expiry; the near-expiry list uses 180 days. | Chief pharmacist | Nothing. Confirm. | Yes |
| M5 | How are medicines priced and paid? | The price of a line is the quantity times the pack MRP divided by the pack size, rounded down. Cash patients pay before hand-over; if they do not, the dispense is cancelled. A panel visit's medicines go to the panel. No discount on medicines. | Chief pharmacist, billing head | Nothing. Confirm. | Yes |
| M6 | Changing a signed prescription. | Only by cancelling it and writing a new one. Doctors, OPD nurses and pharmacists can see prescriptions. | MS | Nothing | No |
| M7 | Purchase orders, rate contracts, returns of OPD medicines (ward returns are built: MD12), stock counts, adjustments, reorder levels, label printers. | Not built. | Chief pharmacist | Later phases. The plan wants a full stock count before the OPD pharmacy switches. | No |

## 8. Laboratory

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| T1 | Normal ranges and critical limits for each test. | The seeded definitions are provisional. A pathologist approves changes on the Test setup screen. Results entered after the first approved set no longer print a "provisional" line. | Pathologist | Go-live | Yes |
| T2 | Which tests need a pathologist's release? | Complete blood count, liver function and kidney function. Others (the glucose tests, malaria) do not. | Pathologist, MS | Nothing. Confirm. | Yes |
| T3 | When does an unanswered critical value escalate, and to whom? | After 30 minutes, to the MS. It shows on screen only; there are no push alerts yet. | MS, pathologist | Nothing. Confirm. | Yes |
| T4 | The duplicate lab test window. | 7 days, for every test. | Pathologist, MS | Nothing | No |
| T5 | May a paid test be refunded after its sample is received? | Allowed. The lab shows the test as Cancelled. Refusing it would need billing to ask the lab. | MS, billing head, pathologist | Nothing. Confirm. | No |
| T6 | Sample number format and the label printer. | SM-2627-000001. Any printer that prints from the browser. | Lab head | Printer choice (see G9) | Yes |
| T7 | Adding a parameter to an existing test. | Not possible. Set up a new service instead. | Pathologist | Nothing | No |
| T8 | Analyser interfaces, patient result links, inpatient and emergency samples. | Not built. | Lab head | Later phases | No |

## 9. Radiology

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| R1 | Study definitions and report templates. | Provisional. A radiologist approves changes on Study setup. | Radiologist | Go-live | Yes |
| R2 | The contrast kidney rule, and who may override it. | Creatinine within 30 days of collection and at or below 1.5 mg/dL. Nobody may override. | Radiologist, MS | Contrast studies | Yes |
| R3 | Pay before booking or before the study? | Before booking. | Radiology head, billing head | Nothing. Confirm. | No |
| R4 | Booking hours, how far ahead, and slot lengths. | 08:00 to 20:00; 30 days ahead; X-ray 10 minutes, ultrasound 20, CT 20, MRI 40. | Radiology head | Booking | Yes |
| R5 | The PACS image viewer address, and when the worklist to the machines comes. | Not set. Only the accession number shows. | Radiology head, IT | Nothing | No |
| R6 | Who enters machine downtime? | The radiology desk, until a facilities module exists. | Radiology head | Nothing | No |
| R7 | Who reviews referrals? | Not decided. The plan asks before the next diagnostics phase. | MS | A later phase | No |

## 10. Masters approvers

Each master change is proposed by one person and approved by another, with the approver's password. The defaults below are what the software holds today.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| A1 | Who approves medicines, dose-rule changes and vendors? | The medical superintendent. A purchase head may own vendors later. | MS | Go-live. Without an approver nobody can change the formulary. | Yes |
| A2 | Who approves lab test setups? | A pathologist. | MS, pathologist | Go-live | Yes |
| A3 | Who approves imaging study setups? | A radiologist. | MS, radiologist | Go-live | Yes |
| A4 | Services not set up in the lab or radiology. | They cannot be ordered. A service added in the catalogue can be ordered and billed only after its setup is approved. | MS | Nothing. Confirm. | No |
| A5 | A bulk first load of masters (spreadsheet import). | Not built. Everything is entered through forms. | MS, billing head, pharmacy and lab heads | The first load will be slow by hand. | No (but plan for it) |

## 11. Emergency

The emergency journey (Emergency steps 1 to 7) is built with the defaults below. The first eight are the choices made while building it; EM9 to EM11 were found when it was checked. Clinicians and hospital legal must confirm them before the first real emergency patient.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| EM1 | The triage scale: how many categories, and the target minutes to a doctor. | Three categories: Red (Immediate, 0 minutes), Yellow (Urgent, 30 minutes), Green (Standard, 120 minutes). Shown as **Provisional**. It can be changed only by the software team; there is no approval screen. | Head of the emergency department, MS | The wait-time targets on the board (the red "waiting N min (target M)") | Yes |
| EM2 | Who reads medico-legal (MLC) records? | The medical superintendent and the quality team across the hospital, and the head of department for their own unit; the emergency doctor writes and reads only the case they are treating, while it is open. Every open is logged. There is no emergency (break-glass) access: nobody outside those roles can read one. | MS, hospital legal | Which roles IT may grant; whether other doctors can read an MLC they did not write | Yes |
| EM3 | When is the emergency consultation paid? | It is charged at arrival and paid at the cashier any time; care is never held for it. | MS, billing head | Nothing. Confirm. | Yes |
| EM4 | Where do emergency medicines come from? | The OPD pharmacy. They are handed over before payment (**Pay later**) until an emergency store exists. | MS, chief pharmacist | Nothing. Confirm. Without a store there is no emergency stock count. | Yes |
| EM5 | The name given to an unknown patient. | "Unknown male, about 35", "Unknown female, about 35" or "Unknown person", built by the system, with an ordinary UHID. | MS, front-office in-charge | The wording on the board and on printed documents | No |
| EM6 | May a recorded disposition be changed? | No. A wrong one needs a software change; there is no correction screen. | MS, head of the emergency department | A correction path (for example by the head of department) | Yes |
| EM7 | The LAMA form. | Stays on paper. The nurse ticks that it is signed; the signer's name and the witness are recorded. A scan comes with the attachments feature. | MS, hospital legal | Nothing now | Yes |
| EM8 | May consent be deferred in an emergency? | Switched off (the plan's rule) until hospital legal confirms. | Hospital legal, MS | Any consent step added later | Yes |
| EM9 | An unknown patient must still have allergies recorded. | The system forces the allergy review before ordering or signing, even for a person nobody can ask: the doctor must record "No known allergies" or the allergies seen. This is a limit of the system today. | MS, head of the emergency department | A faster path for the unconscious patient, if the hospital wants one | Yes |
| EM10 | The diagnosis for a patient brought dead. | The demo data adds the ICD-10 code I46.9 titled "Cardiac arrest, unspecified". The title was written from memory of the WHO list and must be checked against it. | MS, medical records | The diagnosis on a brought-dead case; the full ICD-10 list is still not loaded (F15) | Yes |
| EM11 | A patient who leaves before a doctor has seen them. | No path. A disposition needs a doctor who has taken the case and a signed note, so the case stays open on the board. | MS, head of the emergency department | Accurate board counts; the medico-legal and quality reports | Yes |

---

## 11A. Patient merge

Joining two records of one person (a duplicate, or an unknown emergency patient's temporary record) is built with the defaults below. A wrong merge puts one person's allergies and identifiers on another, so the plan treats it as a patient-safety event: a second person approves, and it can be reversed. PM1 to PM6 are the six defaults the hospital must confirm; PM7 to PM9 were found when the merge was checked.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| PM1 | Who approves merges and their reversals? | The medical records officer (a new role, with a suggested designation Medical Records Officer). The front office and the emergency desk propose. The same person never proposes and approves. | MS, medical records lead | Which login IT gives the role to; without a medical records officer nobody can approve a merge (the merge of an unknown emergency patient waits) | Yes |
| PM2 | What does the surviving record keep? | Its own details (name, birth date, mobile, address). The merge changes none of them: a correction is a normal edit by the front office, with a reason. The suggested survivor is the known record, then the older registration, and the proposer may choose the other. | Front-office in-charge, MS | Nothing. Confirm. | No |
| PM3 | The allergy-status rule. | The survivor shows any allergy from either record. Otherwise it keeps its own status, and an unknown status never becomes "No known allergies" through a merge: the temporary record's "No known allergies" was said for a stranger, so it is not a fact about the person. | MS, head of the emergency department, a clinical safety lead | How an unknown patient's merged allergy status reads on the person's page | Yes |
| PM4 | The warning thresholds. | A warning (each needs a tick) for: a different recorded sex; birth dates more than 5 years apart (estimated dates count); a front-office "not the same person" decision on file; and a known record with a visit in the last 24 hours. The thresholds are fixed in the software. | Front-office in-charge, medical records lead | How many merges are slowed by a warning | No |
| PM5 | May a merge be reversed, and when? | At any time, once per merge, with a reason and a second person's approval. The same two records may be merged again later as a new merge. | MS | The length of the window to undo a wrong merge | No |
| PM6 | Automatic duplicate detection. | None. The front office is warned when it registers someone, and anyone may propose a merge; nothing scans the whole database. The plan puts the scan in Phase 5. | Front-office in-charge | Clearing the duplicates that already exist | No |
| PM7 | A reversal while allergies were added to the survivor after the merge. | Refused. If the survivor has an allergy added after the merge, or its allergy status was written after the merge, the reversal is blocked ("Allergies were added, or the allergy status was changed, on the surviving record after the merge...") until a doctor marks the wrongly entered ones as entered in error. The reason: after a merge a visit still open on the merged record can write allergies that land on the surviving record, and a reversal would leave them on the wrong person. A legitimate allergy added after the merge also blocks the reversal. | MS, a clinical safety lead | The reversal of a wrong merge soon after allergies were recorded | Yes |
| PM8 | Who reads a merge's reason? | Everyone who may read the **Merge history**: the medical records officer, the medical superintendent, the front office and the emergency desk. One permission covers the history and the reason; it was not split. | MS, hospital legal | Whether the front office and the emergency desk may read why a merge was made | No |
| PM9 | A merged person's previous lab value. | The lab's check against the previous value, the warning for a repeated test and the creatinine check before contrast read both records. The visits list, the repeat-test warning and the contrast line say "from UHID (number)" when the value came from a merged record; the lab report does not yet (the lab result keeps no record of where the previous value came from, so it needs a software change). | MS, pathologist | Whether the lab report must say it | No |

---

## 11B. Admission, beds and deposits

The admission journey (slice 16) is built with the defaults below, which come from the plan and the build specification. AD1 to AD13 are the thirteen the hospital must confirm. All amounts and bed classes were loaded by the seed; since slice 17 the **Room classes and deposits** screen changes them through approvals (CN6). "Before first patient" is **Yes** where a wrong default would harm a real patient or real money on the first day.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| AD1 | Minimum deposit and low-balance line for each bed class. | Minimum / low-balance line: General ₹5,000 / ₹2,000; Semi-private ₹10,000 / ₹4,000; Private ₹20,000 / ₹8,000; HDU ₹25,000 / ₹10,000; ICU ₹30,000 / ₹15,000. Shown as Provisional. The deposit is checked at allotment against the minimum; the low-balance line marks **Low** on the Deposits list. | MS, billing head, accounts head | The amount a bed needs before it is allotted; which admissions the billing desk chases | Yes |
| AD2 | Which admissions need no deposit? | An emergency admission never needs one. A panel admission needs none either, (slice 27 records the pre-authorisation on the insurance case but does not change this rule). Only a cash admission is held to the minimum. | MS, billing head | Whether a panel patient arrives without money on the first day; the day the panel rule changes | Yes |
| AD3 | Who may waive a deposit? | The admission desk asks with a reason; the billing head approves after password re-entry; never an emergency admission. The waiver covers what is still short when it is decided. | MS, billing head | Who can let a short-deposit cash patient into a bed | Yes |
| AD4 | How long does a reservation hold a bed? | 4 hours. The bed then shows as available again without anyone releasing it; allotting it to anyone else records the hold as expired. Not changeable in the app. | MS, nursing head, admission desk lead | How long a bed can be held for a patient who has not come | No |
| AD5 | The consent rule. | A general consent is recorded from the signed paper form (form number, who signed, language, time) before a bed is allotted. The scan is not stored. There is no deferred consent: an unconscious patient with no relative cannot be allotted a bed until the hospital's legal adviser confirms a two-doctor emergency consent rule. | MS, hospital legal | Admitting an unconscious patient who has nobody with them (the bed cannot be allotted); keeping paper forms | Yes |
| AD6 | When does the bed stay, and so the room charge, start? | At allotment. For a transfer, when the receiving ward receives the patient. (Slice 17 posts the room charge at midnight, from the stay: see CN1.) | MS, billing head | The first bed-day charge; days counted when a patient waits in the ward corridor | Yes |
| AD7 | Where does an unblocked bed go? | To **To clean**, not straight back to Vacant. | Nursing head, housekeeping lead | The time before a bed shows as available | No |
| AD8 | Is the ward bed kept during an ICU stay? | No. A transfer ends the old stay and frees the old bed at once. | MS, nursing head, billing head | Whether the family pays for a bed that is empty; whether the patient can return to the same bed | Yes |
| AD9 | Who blocks a bed? | The ward nurse of the unit blocks and unblocks, with a reason. Housekeeping cannot block. | Nursing head | Who may take a bed out of use | No |
| AD10 | What is on the wristband? | Name (or "Unknown male, about 40"), UHID, IP number, age and sex, birth date when known, admission date, an ALLERGY box when the patient has an active allergy, a Code 128 barcode of the UHID. Not printed: blood group, the ward, the doctor. | MS, nursing head, quality | The label the printers and the ward staff must be set up for | Yes |
| AD11 | Who may request a transfer? | A doctor of the admission's own department, and the admission desk may cancel it. The desk finds the bed; the receiving ward nurse carries it out. | MS, clinical heads | Which doctor can move a patient | No |
| AD12 | May a bed of another class than asked for be used? | Yes, with a recorded reason ("Private room not available; patient agreed to general ward"). The bed stay, and so the room charge, follows the class of the bed the patient is in. | MS, billing head | Whether a lower class may be used silently; which rate applies | No |
| AD13 | When is a deposit refunded? | Only for an admission cancelled before the ward received the patient, as the whole receipt: the billing executive proposes, the billing head approves, the cashier pays. The excess at discharge comes with the final bill, which is not built. | Billing head, accounts head | Returning a deposit before the final bill exists | No |

Also found while building, with the system's behaviour today (not part of the thirteen):

- **The deposit is a receipt in the cashier's session.** It is part of the drawer and the day close, and the accounts file has a **kind** column (CHARGES or DEPOSIT) to tell them apart. Accounts must decide how a deposit is booked (a liability until the final bill) in their package. It belongs with B13.
- **Doctors of any department read the Bed board; the Inpatients list is the doctor's own department.** The hospital may want the bed board limited to some roles.
- **No scan of the consent, no scan of the pre-authorisation form (it is printed and signed on paper).** Each blocks a part of the admission journey that the hospital does on paper today.

---

## 11C. Midnight census, background jobs and setup (slice 17)

The midnight census, the background worker and the setup screens are built with the defaults below, from the plan and the build specification. The hospital must confirm them; a wrong default charges real patients or hides a missed night. "Before first patient" is **Yes** where a wrong default would harm a patient's bill on the first day.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| CN1 | The bed-day rule: what is one day of room charge? | One bed-day for each midnight (00:00 hospital time) a patient is in a bed, charged at the **class of the bed at midnight**. A stay that starts and ends between two midnights gives none. After a transfer the charge follows the new class by itself. No same-day minimum. | MS, billing head | Every room charge; discharge-day rules and the final bill (a later slice) | Yes |
| CN2 | On which date does the census start, and are earlier days charged? | The census never runs for a day before the first date that IT sets (`census_first_date`); until it is set nothing is charged. No room charge for earlier days: a patient admitted before the start date is charged from that date. | MS, billing head, IT | Whether the first patients are charged for days already spent in a bed | Yes |
| CN3 | Who may run a census again, and what does it post? | The billing head only, with a reason of at least 10 characters and the password again. It posts only corrections (credit for a removed or changed line, charge for a new one). | Billing head, MS | Who can change a night's charges after the fact | No |
| CN4 | The deadline for the midnight census, and what happens when it is missed. | 02:00 hospital time on the next day. An overdue run is shown red on **Background jobs** and written to the log. **Nobody is messaged**: there is no SMS, e-mail or escalation yet (the alert engine is not built). | MS, IT | Someone has to look at the screen; a missed night is not noticed otherwise | Yes |
| CN5 | Who approves ward and bed changes? | The admission desk proposes; the medical superintendent approves. Only a vacant or blocked bed can be changed or deactivated. | MS, nursing head | Who can add beds or take beds out of use | No |
| CN6 | Who approves a bed class's name, room service and deposit amounts? | The billing executive proposes; the billing head approves. Approving the provisional deposit rules as they are makes them approved. A bed class's room service must be an active accommodation service. | MS, billing head | The first approved deposit amounts (AD1) | Yes |
| CN7 | How long are login tokens and repeat-protection keys kept? | Tokens of a session that ended more than 90 days ago (L10), repeat-protection keys 30 days. Expired rate-limit counters are deleted an hour after they expire. | IT, management | Nothing; confirm | No |
| CN8 | How soon are lapsed bed holds released? | By the system, within about 5 minutes of the 4-hour hold ending. A transfer's held bed has no expiry. | MS, nursing head, admission desk lead | How soon a bed shows as available again | No |

Also found while building, with the behaviour today:

- **The worker must be running.** If it is stopped overnight it catches up when restarted (at most 31 days back), but until then no bed-day is charged and the balances do not fall.
- **A bed class with no tariff** does not stop the census: the line waits in **Charge exceptions** as a bed-day until billing sets a price.
- **A deposit shown as Low** depends on the class's low-balance line and on the room rate in the price list; the rates in the demo data are placeholders.
- **The census does not know about discharge**, because discharge is not built: a patient in a bed is charged for every midnight, and nothing ends a stay yet except cancelling an admission before the ward received the patient.

---

## 11D. Ward care and inpatient orders (slice 19)

The doctor's round, the nursing charts and the lab and imaging orders of admitted patients are built with the defaults below, from the plan and the build specification. WC1 to WC12 are the twelve the hospital must confirm. **The early-warning scale (WC2) is provisional: it is a default modelled on NEWS2 (Royal College of Physicians, 2017), and the hospital's clinicians must check every band and threshold against the published NEWS2 chart before real patients are scored.** "Before first patient" is **Yes** where a wrong default would harm a patient or a bill on the first day.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| WC1 | By what time must each admitted patient have been seen by a doctor, and who counts? | 12:00 hospital time (the setting `round_due_time`, set by IT with `npm run setting:set -w backend -- round_due_time 12:00`). After that time a patient in the ward who reached it before the due time and has no round note signed that day is **Not seen today**. Any doctor of the department counts; no countersigning. | MS, clinical heads | The **Not seen today** mark on Inpatients and Ward rounds | No |
| WC2 | The early-warning scale: which parameters, bands, points and thresholds. | Version 1, **provisional**: respiratory rate, SpO2 (scale 1 only), air or oxygen, systolic blood pressure, pulse, consciousness and temperature, scored 0 to 3 each, as the NEWS2 chart; bands Zero (0), Low (1 to 4), Low-medium (one parameter at 3), Medium (5 to 6), High (7 or more). SpO2 scale 2 (for patients with hypercapnic respiratory failure) is not offered. Screens say "Provisional scale". There is no screen to approve or change it, and the database refuses a second version until a masters slice adds one. | MS, nursing head, clinical heads (clinicians must check it against the published chart) | Every score, every **Needs review** flag and every observation due time | Yes |
| WC3 | Which scores need a doctor's recorded review? | **Medium and High** need a doctor's review (a note is required); a rise from Medium to High needs a new one; a return to Low clears the flag. **Low-medium** only shows the amber "One sign scores 3: tell the doctor" and needs no review. | MS, clinical heads, nursing head | When the **Needs review** flag shows and clears | Yes |
| WC4 | How soon are the next observations due? | By the band of the latest scored observation: Zero 12 hours, Low 6 hours, Low-medium 1 hour, Medium 1 hour, High 30 minutes. With no scored observation yet: 6 hours after the patient reached the ward. After that time the ward list shows **Observations overdue**. | MS, nursing head | The due and overdue marks on My ward and the chart | Yes |
| WC5 | How late may an observation or a fluid entry be made, and when is it a late entry? | Up to 2 hours after it was taken (the screen refuses an older one); more than 30 minutes after it was taken is marked **Late entry**. An entry cannot be in the future (3 minutes of clock allowance) or before the patient reached the ward. | Nursing head, MS | Whether a nurse can catch up after an emergency; what the late mark means | No |
| WC6 | When does the fluid day start? | Midnight to midnight, hospital date (many wards use 08:00 to 08:00). The chart shows a day's total in, total out and balance, and the last three days. | Nursing head | The daily balance a doctor reads | No |
| WC7 | Fall and pressure-sore risk. | Low or High, no named tool (a nurse may add a score 0 to 100 and name the tool in the note). The admission's nursing assessment counts as the first one. A reassessment is due 24 hours after the latest and after a transfer to another ward. | Nursing head, quality | What **To reassess** shows; whether a named tool (Morse, Braden) is required | No |
| WC8 | Are inpatient orders held for payment? | **No.** A lab or imaging order of an admitted patient is never held: the sample is collected and the study booked unpaid. It is charged to the admission at order time, at the admission's price list and the consultant's price, and lowers the deposit balance at once; it is settled on the final bill (not built). The cashier's **Orders due** never lists it. | MS, billing head, accounts head | Whether the lab ever waits for payment on a ward; how the deposit balance falls | Yes |
| WC9 | How often may one test be ordered for one inpatient? | Once a day (hospital date). A second order of the same test the same day needs the first cancelled: "This test is already ordered today. Cancel it first if it should be done again." An OPD or emergency visit still has one active order of a test for the visit. | MS, pathologist, radiologist | Repeat tests the same day (for example serial lactates) | No |
| WC10 | Who may write round notes and order for an admission? | Any doctor of the admission's department (not only the consultant); no countersigning of a resident's note; a note is amended only by its author. Any doctor of the department may record the allergy review. **Side effect to confirm:** the head of department role holds the new chart and Ward rounds permissions hospital-wide and the system narrows them to the doctor's own department; the same role's existing emergency-case and medico-legal read permissions become hospital-wide as well. | MS, clinical heads | Who can place an order at night; what a head of department can read | Yes |
| WC11 | Who may acknowledge an inpatient's critical lab or imaging value? | The ordering doctor, the admission's consultant, or any doctor of the department who may order for inpatients (a resident on duty at night). The **Critical values** list shows the ward and bed. | MS, pathologist, radiologist | Who can close a critical value for a ward patient | Yes |
| WC12 | How does a deteriorating patient reach the doctor? | Only through the screens (the flags on **Inpatients**, **My ward**, **Ward rounds** and the chart, refreshed every minute). **Nobody is messaged**: there is no push, e-mail or SMS and no escalation, because the alert engine is not built. | MS, nursing head, IT | Whether the hospital can rely on the screens alone in a ward | Yes |

Also found while building, with the behaviour today (not part of the twelve):

- **A score needs all seven measures.** An observation with fewer is saved with "Score not calculated (n of 7 recorded)" and does not count towards the flag or the due time.
- **The Inpatients list sorts within each page**, not across the whole list (needs review first, then not seen today).
- **Nurses never see money**: an inpatient's orders show without prices on the chart. Doctors see no price either.
- **Entries are never deleted.** A wrong observation, fluid entry or reassessment is marked **entered in error** (a reason is required), stays struck through and stops counting.
- **No named tool, no editing screen for the scale or the vital ranges.** The scale is maintained only through the seed; the first signed version has to come with the masters slice.
- **A head of department without an OPD permission** has no department dropdown on **Ward rounds** (the page shows their own department).

---

## 11E. The medication loop (slice 20)

Medicine orders, pharmacist verification, dispensing to the ward, the bedside scan and returns are built with the defaults below, from the plan and the build specification. MD1 to MD15 are the fifteen the hospital must confirm. **The interaction list (MD13) and the missing dose rules of the new drugs (MD14) are provisional: the interaction pairs and severities come from general pharmacology knowledge, not from a cited source, and the hospital's pharmacy committee must check every pair, severity and word against its chosen reference, and extend the list, before real patients are ordered medicines.** "Before first patient" is **Yes** where a wrong default would harm a patient or a bill on the first day.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| MD1 | At what times of day are the doses of each frequency given? | OD 09:00; BD 09:00 and 21:00; TDS 06:00, 14:00 and 22:00; QID 06:00, 12:00, 18:00 and 00:00 (midnight); HS 22:00; SOS none (given when needed); STAT once, at the order's start. Hospital time. There is no screen to change them; they are a small table the software team maintains. | Nursing head, chief pharmacist, MS | The dose grid, Medicines due, and which doses show as overdue or missed | Yes |
| MD2 | How wide is the window in which a dose is "Due"? | 60 minutes before to 60 minutes after the dose time; a STAT dose from its start to 30 minutes after. A dose given outside the window needs a reason (given early or given late). After the window it is Overdue, and Missed at the end of its shift. | Nursing head, MS | The Due, Overdue and Missed states; when a timing reason is asked for | Yes |
| MD3 | What are the nursing shifts? | 08:00 to 14:00, 14:00 to 20:00, 20:00 to 08:00 (hospital time). A dose not charted by the end of its shift is Missed. | Nursing head | **Missed doses** per shift and the counts on Ward rounds | Yes |
| MD4 | How many active orders of one medicine may a patient have? | One active order for each generic medicine for an admission, so two orders of paracetamol are refused ("Already ordered: stop the current order first, or use Change"). A one-off STAT is allowed beside a regular order. A finished course is closed automatically when a new order of the same medicine is placed. | MS, chief pharmacist | Whether a doctor can order the same medicine twice (for example two strengths) | No |
| MD5 | How long may an order run? | 1 to 14 days; then a new order (so every course is looked at again). A STAT order is one dose. A start may be up to 24 hours ahead and not more than 15 minutes in the past. | MS, chief pharmacist | Long-term medicines (a chronic medicine needs a new order every 14 days) | Yes |
| MD6 | Which medicines are high-alert, and what does that need? | Insulin, heparin, potassium chloride and morphine. A high-alert order is verified by one pharmacist and then **second-checked by a different pharmacist** (with the password entered again if the last entry was over 5 minutes ago). The flag is on the generic and is changed through a formulary proposal approved like any other. | MS, chief pharmacist | Which orders wait for a second pharmacist; the hospital needs at least two pharmacists with the role | Yes |
| MD7 | May a nurse give a dose when the scanner or the label does not work? | Yes, with a reason from a short list (scanner not working, wristband unreadable with identity checked another way, label damaged) and a note. **Wrong patient and wrong medicine can never be overridden**: another patient's wristband or another order's label is refused. | Nursing head, MS, chief pharmacist | What the nurse can do when equipment fails; how often overrides happen (they are recorded) | Yes |
| MD8 | Is a dose at the wrong time a block or a warning? | A warning that needs a reason (given early, given late, or too soon after the last when-needed dose); it is charted once a reason is given. | Nursing head, MS | How strictly timing is enforced | No |
| MD9 | Does a high-alert dose need a second nurse at the bedside? | No: one nurse scans and gives. Only the pharmacy's second check is built. | Nursing head, MS | A bedside double check of insulin, heparin and the like | Yes |
| MD10 | Which store serves the wards? | The one pharmacy store that serves the OPD also serves the wards, from the same stock. There are no ward or operation-theatre sub-stores, indents or transfers (not built). | Chief pharmacist, MS | Stock counts, where ward stock is kept, the stores slice | No |
| MD11 | Does the ward confirm receipt of dispensed medicines? | No. A dispensed line is charged, and the label goes with the medicines; there is no receipt step on the ward. | Chief pharmacist, nursing head | Proof that the ward received what the pharmacy sent | No |
| MD12 | What happens to medicines returned from the ward? | The nurse returns a label's unused units (order stopped, discharge, not needed or patient left). The pharmacist checks them: units fit for use go back on the shelf (never into an expired batch), the rest are discarded with a reason (opened, damaged, cold chain broken, expired). **Every returned unit is credited** to the admission at the price charged for that line, never more than was charged. A dose given from a label counts against it. The credit lowers the admission's charges and so raises the deposit balance; **no statement lists it yet**, because there is no inpatient statement. | Chief pharmacist, billing head, accounts head | Credit policy for opened or discarded medicines; the final bill (not built) | Yes |
| MD13 | Which medicines interact, and how seriously? | A **provisional** list (version 1) of five pairs: ibuprofen with diclofenac, heparin with ibuprofen and heparin with diclofenac (major, which need a written reason); azithromycin with ondansetron and insulin with metformin (moderate, shown and saved). Only active orders of the same admission are compared. The screens say "Provisional interaction list". **The list is short and not from a cited source.** There is no screen to edit it. | Pharmacy committee, MS | Every interaction check on an order; a missing pair gives no warning | Yes |
| MD14 | What are the dose ranges of the new inpatient medicines? | None: ceftriaxone, ondansetron, insulin, heparin, potassium chloride, morphine and paracetamol injection have no dose rule, so the dose check says "No dose rule" and the pharmacist checks the dose. The existing provisional rules are adult and cover paracetamol (oral), ibuprofen, amoxicillin and azithromycin only. | Pharmacy committee, MS | The dose check for these medicines, until a rule set is approved on **Pharmacy > Formulary > Dose rules** | Yes |
| MD15 | Are inpatient supplies written in the H1 and narcotic registers? | Yes, like an OPD dispense: a line of a Schedule H1 medicine writes the H1 register; Schedule X or NDPS writes the narcotic register. A cancelled line stays in the register, marked cancelled with its reason. | Chief pharmacist, MS | Register inspections | Yes |

Also found while building, with the behaviour today (not part of the fifteen):

- **A scan override dose is still counted** against a label (the scanned one, else the oldest with units left), so units cannot be returned twice.
- **A dose entered in error does not put units back** on the label.
- **A pharmacist rejection works only before verification**; after it a doctor stops the order. A request stopped or changed while waiting for its second check cannot be approved.
- **A high-alert second check shows the patient** to the second pharmacist and writes an access log row.
- **Nurses and doctors never see money** on the medicine screens; the cashier's **Medicines due** never lists a ward medicine.
- **A "first dose now" verified more than an hour late** is still shown and can be charted with its real state (overdue, then missed), as for a STAT dose.
- **A "first dose now" close to a regular time** (found in Phase 2 testing, decision 0042): both doses show as due, so a twice-daily order (09:00, 21:00) started at 20:30 has its 21:00 dose due 30 minutes later. The nurse decides today. Should the regular dose be skipped when it falls within some hours of the first, and how many?
- **A retried label print counts as a reprint.**
- **No messages.** A rejected order, a missed dose and an overdue dose show on screens only.

---

## 11F. Nursing handover and diet (slice 21)

The shift handover and the diet orders are built with the defaults below, from the plan and the build specification. DT1 to DT12 are the twelve the hospital must confirm. None of them is in the app to change: the times, windows and lists are in the software, so a change is a request to the software team, except the start date of the "Handover not done" flag (DT9), which IT sets with a command.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| DT1 | What are the shift times for the handover? | The same as the medication loop's (MD3): 08:00 to 14:00 (Morning), 14:00 to 20:00 (Afternoon and evening), 20:00 to 08:00 (Night), hospital time. A night shift belongs to the date it starts. | Nursing head | When a handover can be written, handed over and accepted; the flags | Yes |
| DT2 | When may a handover be handed over, when is it late, and how long may an addendum be added? | **Hand over** opens 60 minutes before the shift ends. **Accept handover** opens 30 minutes before the outgoing shift ends. A handover not accepted 30 minutes after its shift ended is flagged "Handover not accepted by the next shift". An addendum can be added until 48 hours after the shift ended. The flags look back 3 days. | Nursing head, MS | How early nurses may close the shift's notes; when the nursing superintendent is warned; how long a correction can be added to a frozen note | Yes |
| DT3 | Who writes a diet order? | Ward nurses (for their ward) and dieticians (every ward). Doctors read the diet on the chart and instruct the nurse; they cannot order it in the system. | MS, nursing head, head dietician | Whether a doctor can change a diet directly | Yes |
| DT4 | What does a handover note contain? | Four fields, SBAR: **Situation** (required, up to 500 characters), **Background**, **Assessment** and **Recommendation** (optional, up to 500 each). The system adds the facts it knows at hand-over (the latest early-warning score and band, missed doses in the shift, the diet in words) and keeps them as they were. | Nursing head | What a nurse must write for each patient | Yes |
| DT5 | What are the meal times and the cut-offs for changes? | Breakfast 08:00 (cut-off 06:30), Lunch 13:00 (11:00), Evening tea 16:30 (15:30), Dinner 19:30 (17:30). An order written after the cut-off and before the meal is marked **Late change** on the kitchen list. | Head dietician, kitchen supervisor | The meal picker, **Late change**, which meal is "next" | Yes |
| DT6 | What does the kitchen see? | Per patient: ward, bed, **initials only**, the diet in words, the food allergies text a nurse or dietician typed for the kitchen, the fluid limit and the instructions. Never a name, UHID, diagnosis or the recorded allergy list. No access log row is written for the kitchen list. | MS, head dietician, kitchen supervisor, whoever answers for patient privacy | Whether the kitchen can match a tray to a patient by bed alone; the privacy position | Yes |
| DT7 | Which diet types, modifiers and food preferences exist? | Types: Normal, Soft, Semi-solid, Full liquid, Clear liquid, Tube feed, Nil by mouth. Modifiers: Diabetic, Low salt, Low fat, Renal, High protein, Bland. Preferences: Vegetarian, Vegetarian with egg, Non-vegetarian, Jain. Fluid limit 100 to 5000 mL a day, energy 500 to 5000 kcal, protein 10 to 300 g; nil by mouth needs a reason and an end time at most 72 hours ahead. There is no screen to change the lists. | Head dietician, MS | What a diet order can say; every list and the kitchen's totals | Yes |
| DT8 | May the nurse who wrote a handover accept it? | No. The nurse who handed it over, and any nurse who wrote or rewrote a note of it, cannot accept it ("You wrote this handover. A nurse of the next shift accepts it."); the database refuses it too. A double shift, or a ward with one nurse, is closed by the nursing superintendent with a reason. | Nursing head, MS | What a ward with a single nurse does at a shift change | Yes |
| DT9 | From when is "Handover not done" shown? | Off. The flag appears only for shifts starting on or after the date in the setting `handover_first_date` (IT sets it with `npm run setting:set -w backend -- handover_first_date YYYY-MM-DD`), so it does not fire for the weeks before go-live. "Handover not accepted by the next shift" is always on. | Nursing head, MS | The flag for wards with patients but no handover | Yes: set the date at go-live |
| DT10 | Does a dietician need a professional registration in the system? | No. The system has registrations for Medical, Nursing and Pharmacy only; the Dietician and Kitchen roles can be given without one. The nursing superintendent needs a verified Nursing registration. | HR manager, MS | Who can be given the Dietician role | No |
| DT11 | Does the dietician read the full chart? | No. The dietician works from the **Diet orders** page of a patient: the banner, the recorded allergies, the current diet and its history. She cannot read observations, results or round notes in the system (a request for the chart or a handover note is refused). | MS, head dietician | Whether a dietician can see results and the early-warning score when planning a diet | Yes |
| DT12 | Is the diet billed? | No. Meals are part of the room charge; the diet order creates no charge. | MS, billing head | Billing of special diets and tube feeds | No |

Also found while building, with the behaviour today (not part of the twelve):

- **Acceptance is a receipt, not an approval.** It does not go through the Approvals inbox and needs no second password entry; the separation of duties is in the same-nurse rule (DT8).
- **A handover with no patients** is handed over empty. A patient who left the ward before hand-over keeps a note marked "Left the unit before hand-over".
- **A draft can be handed over late** while the shift is the previous one. On screen the late hand-over button exists; writing the previous shift's notes on screen does not (the server allows it). A shift with no handover at all, or a draft nobody handed over, is closed by the nursing superintendent with a reason.
- **The kitchen's "New" mark** means written after the kitchen last selected **Mark changes seen**. An order written in the seconds between the kitchen's last refresh and that click is not shown as New: tell the kitchen supervisor, and ask whether "New" should compare with the time of the list the kitchen last read instead.
- **A nil by mouth order that has ended** reads "Nil by mouth ended at (time): diet to confirm" and shows on the kitchen list as "Diet to confirm: ask the ward" until a new order is written. A patient with no diet order shows "No diet order: ask the ward".
- **Nobody is messaged.** A flag, a late change and a diet to confirm show on screens only (the Handovers page, My ward, the kitchen list refresh every minute and every 30 seconds).
- **The "Diet orders" and "Kitchen list" pages are for hospital-wide roles** (the dietician; the kitchen for the list). A ward nurse uses My ward and the chart.

---

## 11G. OT booking and the OT day (slice 22)

Booking, the pre-anaesthetic check, the OT case, the surgical safety checklist and the OT charges are built with the defaults below, from the plan and the build specification. OT1 to OT14 are the fourteen the hospital must confirm. None of them is in the app to change: the windows, the checklist wording and the lists are in the software, so a change is a request to the software team. The prices of the procedures, anaesthesia types and OT time are not in this list: they are set through the catalogue and tariff approvals (the billing questions).

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| OT1 | Who books, reschedules and cancels an operation, and who takes the procedure consent? | A doctor of the admitted patient's department (the surgeon named on the booking must be a doctor of that department). The OT nurse of the theatre can also cancel a booking. Nobody from another department, and not the medical superintendent. | MS, heads of department | Who can change a booking when the surgeon is away | Yes |
| OT2 | How far ahead and how long may a booking be? | From now to 30 days ahead; 15 to 720 minutes; never in the past. A theatre cannot be booked twice at the same time (a booking may start when another ends). | MS, OT committee | The longest case; planned lists further ahead | Yes |
| OT3 | How long is a pre-anaesthetic check valid? | A check counts only if it was signed at or before the start and not more than 7 days before it. An older check does not confirm; a rescheduled operation can fall outside it and goes back to Booked. | Head of anaesthesia, MS | Which bookings are Confirmed | Yes |
| OT4 | Which checklist, and who confirms the wording? | The WHO Surgical Safety Checklist (2009) in three phases (sign-in, time-out, sign-out) with 19 items as built into the software, in the words in the app. **The OT committee must confirm the wording against the WHO form** and the hospital's own additions. Changing the list is a software change. | OT committee, head of anaesthesia, head of surgery | The wording on every case page | Yes |
| OT5 | May a safety item be answered "No"? | Yes, with a reason typed for it: a No on a safety item (for example "Patient has confirmed identity, site, procedure and consent", "Instrument, sponge and needle counts correct") needs a reason before the phase can be completed; the reason is kept. The risk questions (known allergy, difficult airway, risk of more than 500 ml blood loss) are answered Yes or No and need no reason. | OT committee | Whether a No should stop the case instead | Yes |
| OT6 | When can the patient be checked in, and how late may times be entered? | Check-in from 2 hours before the start of a Confirmed booking. A time can be entered up to 2 hours late and never in the future. The incision cannot be earlier than the minute the time-out was completed, nor leaving the theatre earlier than the sign-out. | OT committee, nursing head | How early the patient is brought in; paper-to-screen back-entry | Yes |
| OT7 | How is OT time charged? | `OT-TIME-30` per started 30 minutes from the time in the theatre to the time out of it (at least one block; exactly 30 minutes is one block, 30 minutes and one second is two). The unit price comes from the price list. | MS, billing head | The OT time charge on every case | Yes |
| OT8 | When are the charges posted? | The procedure, anaesthesia and OT time charges when the case is closed; each consumable or implant when its line is recorded, never held for payment and with no discount. A missing tariff makes a charge exception and does not stop the close. Epidural is charged as spinal. If the anaesthesia or OT time service does not exist at all, the case cannot be closed until billing creates it. | Billing head, MS | The timing of the admission account | Yes |
| OT9 | Where do consumables and implants come from? | Only from the OT store, which is filled by **goods receipt** until indents and issues from a main store are built. A line uses units from one batch (the first to expire, or the batch the nurse picks). Drugs with a schedule (controlled drugs) cannot be used this way. | MS, pharmacy head | How the OT store gets its stock | Yes |
| OT10 | Do implants need a serial number? | Yes: one unit and a serial number for each line, unique for the item among lines still standing; a cancelled line frees the number. The serial number is typed at use, not at goods receipt. | MS, head of surgery, pharmacy head | The implant register and any recall tracing | Yes |
| OT11 | Who records local anaesthesia? | The anaesthetist records every type; the booking's own surgeon may record **Local** anaesthesia when no anaesthetist is present. Another doctor of the department may not. | Head of anaesthesia, MS | Local cases with no anaesthetist | Yes |
| OT12 | What is left out of this part? | No recovery-room (PACU) charting, no sterilisation (CSSD) tracking, no surgeon fee split or doctor payout, no blood bank, no operation for an OPD day-care or emergency patient without an admission, no indents from a main store. | MS | Those workflows | No |
| OT13 | Which procedure coding system? | None: the catalogue's own service codes (`OT-PROC-...`) are used. This is the same open question as X6. | MS, medical records | Coding on the record; claims | No |
| OT14 | Is the fasting advice linked to the diet order? | No. The pre-anaesthetic check records fasting advice as text (for example "Nil by mouth from 22:00"); the ward sets Nil by mouth in the diet order itself. | Head of anaesthesia, nursing head, head dietician | Fasting instructions reaching the kitchen automatically | No |

Also found while building, with the behaviour today (not part of the fourteen):

- **Who may complete a checklist phase.** The OT nurse of the theatre, an anaesthetist, or the booking's own surgeon; another doctor of the department may not. The server records the person and the time.
- **Closing a case is one person's act**, the OT nurse's. It is not a second-person approval: the controls are the surgeon's and the anaesthetist's signatures and the complete checklist. Ask whether the hospital wants a second person to close.
- **The anaesthetist and the OT nurse open a patient through the booking or the case**, not the ward chart; they do not read other departments' round notes. The chart's OT tab is for the department's doctors.
- **Every opening of a booking or a case** is written to the access log, once for each person, record and 15 minutes.
- **A booking whose patient leaves the ward** cannot start, but discharge is not built, so no patient can leave yet; the check is at check-in.
- **Nobody is messaged.** A booking that is not yet confirmed shows in the anaesthetist's list and on the schedule; nothing is sent.
- **The Implant register shows patient names** to the readers named in the system overview (hospital-wide schedule readers, narrowed to their department for doctors, and the pharmacist). Ask the hospital's privacy owner whether that is the right circle.
- **The hospital must create its own OT services and prices** (the procedures, `OT-ANAES-GA`, `OT-ANAES-SPINAL`, `OT-ANAES-REGIONAL`, `OT-ANAES-LOCAL`, `OT-ANAES-SEDATION` and `OT-TIME-30`) through the catalogue and tariff approvals, and receive its consumables and implants into the OT store. The demonstration data has made-up ones.

---

## 11H. The ICU stay (slice 23)

The ICU doctor, the hourly chart, the devices, the device days at the midnight census, the ICU board and the report **Device days and ICU occupancy** are built with the defaults below. ICU1 to ICU10 are the ten the hospital must confirm. None of them is in the app to change: the limits, the lists and the roles are in the software, so a change is a request to the software team. Decision record: [0027](../decisions/0027-icu.md).

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| ICU1 | Who is the ICU doctor and what may they do? | A doctor given the **ICU doctor** role for one ICU unit (the Intensive care unit, the High dependency unit): full doctor rights (chart, round notes, orders, medicine orders, critical values, results, the hourly chart, devices) for a patient whose bed is in that unit, ending when the patient leaves it. The admitting consultant and the department keep theirs. The ICU doctor cannot add allergies, request a transfer, or see OT, billing or other units. | MS, the head of anaesthesia or critical care | Which doctors may run the ICU; whether the ICU doctor may record allergies | Yes |
| ICU2 | How often is the hourly chart due, and when is it late? | Every 60 minutes; "Hourly chart overdue since HH:MM" 15 minutes after the hour is up. More than one entry an hour is allowed. Nobody is messaged. | Head of critical care, nursing head | The overdue line on the ICU board | No |
| ICU3 | Which ICU chart fields are recorded and what input limits apply? | Mean arterial pressure and the coma score total (worked out), central venous pressure, coma score (eye, verbal or T, motor), pupils, RASS, ventilation mode, FiO2, PEEP, set rate, tidal volume, peak pressure, blood glucose, up to 10 infusion lines, a note. The limits only stop impossible typing (for example FiO2 21 to 100, RASS minus 5 to plus 4); they are not clinical thresholds. | Head of critical care, anaesthesia | The form's fields and refusals | Yes |
| ICU4 | Is the early-warning score used in the ICU? | Yes, the same **provisional** scale as on the wards (WC2). ICU patients will often show "Needs a doctor's review". | Head of critical care, MS | How many ICU patients are flagged | No |
| ICU5 | Which devices count? | Invasive ventilation (an endotracheal or tracheostomy tube), central lines including PICC, and indwelling urinary catheters. Non-invasive ventilation and high-flow oxygen are **not** ventilator days. | Infection control, head of critical care | The device days and what the ventilator rule accepts | Yes |
| ICU6 | When are device days counted? | At the midnight census: a patient counts once for a kind if they have at least one device of it in place at the census instant. A correction changes a past day only when the billing head runs that census again. | Infection control, MS | The device days report | No |
| ICU7 | How late may a device be recorded? | Up to 48 hours after it was put in; later needs a note ("late record"). A device cannot be put in more than 48 hours before admission unless it was put in outside the hospital or in the emergency. A removal can be back-entered up to 48 hours. | Head of critical care, infection control | Back-entry of devices | No |
| ICU8 | Is a ventilator day charged separately? | No. The ICU bed-day comes from the census at the ICU bed class; medicines, orders and consumables are charged by their own steps. If wanted, a ventilator-day charge posts from the census's device counts. | Billing head, MS | A new charge and its price | No |
| ICU9 | Who sees device days and ICU occupancy? | The medical and nursing superintendents (every unit) and ICU doctors (their own units). No patient name appears. Quality is added when its role exists. | MS, nursing head | The report's readers | No |
| ICU10 | Who records infection events (ventilator-associated, central-line bloodstream, catheter-associated urinary)? | Nobody: not recorded. The report shows device days and ratios, and says "Infection rates need infection events, which are not recorded yet." This is the plan's open decision before the monthly reports. | Infection control committee, MS | Infection rates | No |

Also found while building, with the behaviour today (not part of the ten):

- **The ICU doctor reads allergies but cannot record them.** The allergy list must have been recorded by the department's doctor before an ICU doctor can mark it reviewed. Decide whether the ICU doctor should record allergies (ICU1).
- **Who may name the person who put a device in.** The form offers the signed-in person, the consultant, the unit's staff who may record devices and the department's doctors.
- **A bed move inside the same ICU unit** does not restart the hourly clock or the days in the unit; moving to another unit does.
- **An ICU entry may be back-dated** to before the patient reached the ICU (within the 2-hour rule), as for any observation.
- **Device days from before this slice.** The censuses taken before this slice have no device counts: their days show empty device numbers, not zero. Device counts start with the next midnight census, or when a census is run again.
- **The ICU board menu entry** shows for every ward nurse; a nurse with no ICU unit sees "You have no ICU unit to show. Ask IT if you need one."
- **Nobody is messaged** about an overdue hourly chart, a score or a device; the screens show it (the board refreshes every 60 seconds).
- **The ICU charges** (bed-days, medicines, orders) are not listed on any screen, because there is no inpatient bill screen yet; it comes with discharge.

---

## 11I. Planned discharge and the inpatient bill (slice 24)

The discharge advice, the discharge summary, the two clearances, the interim and final bills, the settlement, the refund of the deposit left over, the discharge credit, the gate pass, **Patient left** and the **Discharges** board are built with the defaults below. DC1 to DC16 are the sixteen the hospital must confirm. None of them is in the app to change: the rules, the roles and the layouts are in the software, so a change is a request to the software team. Decision record: [0028](../decisions/0028-discharge.md).

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| DC1 | Who signs the discharge summary? | The admission's **consultant** (the doctor of the inpatient visit) or the **head of the admission's department**. Another doctor of the department, a resident, may draft but not sign ("Only the patient's consultant or the head of the department signs the summary."). The ICU doctor drafts and never signs; the consultant still signs after the patient moved to an ICU bed. Signing freezes the version; a change is an amendment (a new version, with a reason). | MS, heads of department | Who may release a patient; the gate pass (it needs a signed summary) | Yes |
| DC2 | What is a "pending order" that blocks the final bill? | A lab test ordered for the admission and not yet resulted (no released result); an imaging study ordered and not **finished** (one whose only booking was cancelled or a no-show still blocks); an operation booked, confirmed or in progress and not closed. A charge with no amount yet also blocks, and so does a medicine return waiting for its check. The screen lists every reason at once. | MS, billing head | Making the final bill | Yes |
| DC3 | Is the bed-day of the day of departure charged? | **No, when the final bill is made that day.** The final bill records the date it is billed through; the midnight census posts no bed-day on or before it (a patient billed at 22:00 who leaves at 00:30 is not charged again). Every earlier night was charged by the census, and the final bill is refused until the census has run for every night through yesterday. A bed-day posted for a later date (the patient is still in the bed after the bill) makes the bill not current. A **Run again** of a day already billed through leaves that day's charge as it was. Related to CN1 and X1. | Billing head, MS | The final bill's amount; same-day discharge | Yes |
| DC4 | Who proposes and who approves a discharge credit? | The **billing executive** proposes; the **billing head** or the **medical superintendent** approves, with the password asked again, never the proposer. (The billing head does not hold the propose permission: no role holds both sides of one approval, as for every other approval.) The amount is the amount due on the current final bill, worked out by the system; the reason is **Payer will pay** (a panel admission, with the payer's approval reference) or **Dues accepted** (a note of 20 characters or more). A cash admission can take only Dues accepted. | Billing head, MS | Letting a patient leave with an amount due | Yes |
| DC5 | What are the "medicines on discharge"? | **Advice printed on the summary**, not a prescription: the pharmacy does not dispense from them. **Fill from current orders** pre-fills the lines from the admission's verified, not stopped, medicine orders (the generic name and strength); the doctor edits, adds or removes lines. | MS, pharmacy head | Whether the pharmacy dispenses discharge medicines (not built) | No |
| DC6 | What does the nurse confirm before the nursing clearance? | Three ticks, all needed: **Lines and devices removed** (refused while a ventilator, central line or catheter is recorded in place), **Belongings handed over**, **Medicines sent back to the pharmacy**. The number of ward-dispensed labels still with the patient is shown as a count; it is not a refusal. The wristband stays on until the patient leaves. | Nursing head, MS | The nursing clearance | Yes |
| DC7 | How long is a gate pass valid? | While its final bill is current; there is no time limit. If a charge is posted after the bill, the pass is **void** and a new final bill and a new gate pass are needed. One live pass per admission. | MS, billing head | The gate pass | No |
| DC8 | How is the deposit left over refunded, and does the gate pass wait for it? | A **Request refund** on the final bill (billing executive); the system works out the amount (never typed) and splits it across the deposit receipts, newest first, **one approval for each receipt** (billing head); the cashier pays each from **Refunds to pay**. The gate pass needs the request, not the payment. A refund approved on a bill that is then made again cannot be paid. **Limit (settled by SE20, slice 25: the credit is now split across deposit and settlement receipts, oldest first):** when a settlement was taken earlier and a charge was then reversed, the credit can be larger than the deposit receipts hold; the request then covers only what the deposit receipts can, and the rest is not refunded by the system (see below). | Billing head, MS | The refund of excess money | Yes |
| DC9 | Are interim bills made on a schedule? | **On request only**, by the billing executive or billing head, as often as asked while the patient is in the ward. No automatic bill for a long stay. | Billing head | Billing 4's "on a set day for long stays" | No |
| DC10 | Is feedback collected after departure (Discharge 7)? | **Not built**: patient SMS does not exist yet (the plan's Phase 3) and feedback forms are Phase 5. Departure records nothing for it. | MS, quality head | Discharge 7 | No |
| DC11 | What do the printouts look like? | The discharge summary, the bills and the gate pass print on a plain A4 page: "GEIMS" at the top, no letterhead image, no logo. The summary prints only when signed. | MS, billing head | The look of the printouts (G8 names the hospital) | Yes |
| DC12 | How is the advice-to-departure clock read when the expected time changes? | From the **first advice** of an unbroken chain: changing the expected departure keeps the clock running. Withdrawing the advice and advising again starts a new clock. The board shows "Advice to now" and, once the patient left, "Advice to departure". A monthly report of these times is the MIS's job (not built). | MS, quality head | The discharge time measure | No |
| DC13 | Do package limits show on the interim bill? | **Yes, since slice 27.** The interim bill and the bill page show **Package limits used so far** for the package attached to the admission; with no package the print says "Packages are not set up". See BI4 to BI8. | Billing head, MS | The package limit line of Billing 4 | No |
| DC14 | Are discounts and concessions allowed on inpatient bills? | **No.** A discount on a charge of an admission is refused. Billing 5 covers OPD charges only. | Billing head, MS | Concessions for inpatients | Yes |
| DC15 | What stands in for the insurer's final approval? | The manual **discharge credit** (Payer will pay, with the payer's reference), approved by the billing head or the MS. Since slice 27 an insured admission (insurer, TPA, government scheme) takes Payer will pay **from its insurance case** (BI12); the manual Payer will pay remains for corporate panels (BI9). | Billing head, insurance desk | Panel patients leaving with the insurer's share unpaid | Yes |
| DC16 | What happens to a charge found after the patient left? | Nothing is posted again and no credit or debit note exists. The final bill stays as it was; a charge found afterwards shows as dues on the ended admission's account. | Billing head, MS | Late charges after departure | No |

Also found while building, with the behaviour today (not part of the sixteen):

- **The pharmacist's screen for the pharmacy clearance. Settled by SE19 (slice 25): the pharmacist records it on the Discharge page (opened from the board's Open discharge link), with no chart permission; the text below is the position before slice 25.** The pharmacy clearance is recorded on the chart's **Discharge** tab, and the pharmacist's role holds no chart permission, so the pharmacist can read the **Discharges** board but cannot open the chart. Until this is decided (a pharmacist chart permission for the Discharge tab only, or a button on the board or on **Returns**), the pharmacy clearance cannot be recorded by the pharmacist on screen; the demo data records it through the service. Decide before the first patient.
- **A refund larger than the deposit receipts. Settled by SE20 (slice 25): the whole credit is refunded, deposit receipts first, then settlement receipts, oldest first; the text below is the position before slice 25.** After a settlement and a reversal, the system requests a refund of at most what the deposit receipts hold (a partial amount) and the rest of the credit stays with the patient's account; it is not refunded by the system. The billing head decides how such a credit is paid back (DC8).
- **A medicine return after the pharmacy clearance.** The pharmacy clearance blocks new returns, so the pharmacist undoes it first (allowed until the gate pass).
- **A report ticked in a summary and amended later** drops out of the draft silently (the amended report is a new version); the doctor ticks the new one.
- **Withdrawing the advice** keeps the draft summary, the clearances and the bills; the final bill and the gate pass need a live advice again.
- **A final bill made again** voids an approved discharge credit and an approved refund that were bound to the old bill; they must be proposed again.
- **A signed summary is frozen with what the system listed at that moment** (header, closed OT cases, ticked reports, allergies); changes made afterwards show only in an amendment.
- **No one is messaged** about an advised patient waiting, a void gate pass or a refund waiting; the board refreshes every 60 seconds.
- **The follow-up department and doctor** on the summary cannot be chosen on screen yet (the form shows a saved value read-only; the doctor types the date and the instructions).
- **The ICU charges** (bed-days, medicines, orders) now show on the inpatient bill like any other charge.

---

## 11J. The other ways a stay ends, and the reviews (slice 25)

LAMA, referral out, absconding and death, the certificate, the body's release, the registrar report, the **Deceased** mark, the **Stay ends**, **Reviews** and **Dues** pages and the **Discharge** page for readers without the chart are built with the defaults below. SE1 to SE20 are the twenty the hospital must confirm. None of them is in the app to change: the rules, the roles and the layouts are in the software (`shared/src/stay-end-rules.js` for the lists and limits), so a change is a request to the software team. Decision record: [0029](../decisions/0029-stay-ends.md).

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| SE1 | Which admissions can end these ways? | Only an admission **in the ward**. Before the ward the admission is cancelled as before, and the emergency department's disposition records the event. | MS | Where the event is recorded | No |
| SE2 | What does a LAMA need? | Counselling done and a risks statement of 20 characters or more; a reason; a signed LAMA form: the patient signs, or a relative (name and relation) for a patient under 18 or one who cannot sign; a staff witness other than the recorder. **The wording of the printed LAMA form is the hospital's to confirm** (today a plain A4 page with signature lines). | MS, medical legal adviser | The LAMA form and its legal weight | Yes |
| SE3 | Is a summary needed when the patient leaves? | A LAMA summary is **optional**; a **signed referral summary is required** before **Patient left** for a referral ("Sign the referral summary before the patient leaves"). | MS, clinical heads | The referral departure | No |
| SE4 | When do the medicine orders stop? | At the departure for a LAMA or a referral (doses go on until the patient leaves); at the record for a death or an absconding. | MS, pharmacy head | Medicines after the event | No |
| SE5 | What happens to orders not yet started? | Cancelled when the stay ends (at the record for a death), with the reason "Stay ended: ..." and any charge posted reversed: lab items with no sample, imaging with no booking or a booking not yet started, OT bookings with no case. An item already paid by a receipt is left alone. Orders in progress finish and their results go into the record. | MS, billing head | Charges and results after the event | No |
| SE6 | What does the medical certificate of cause of death contain? | The structure of the standard certificate: immediate cause (a), due to (b) and (c) each with an approximate interval, the underlying cause (the last line filled, never typed), other significant conditions and the manner of death (Natural, Accident, Suicide, Homicide, Pending investigation). **The hospital confirms its form and wording.** | MS, medical records, legal | The printed certificate | Yes |
| SE7 | Medico-legal deaths. | Medico-legal is **automatic** when the admission came from an emergency case marked MLC, or **set by the doctor**; it is never cleared; the body goes **only to the police** (the mortuary first, or handed over to the police). | MS, medico-legal adviser | Body handover | Yes |
| SE8 | Is a body held for dues? | **Never.** The dues are recorded on the end record and the **Dues** page follows them. | MS, billing head | Body handover | Yes |
| SE9 | Is a bed-day charged after the death? | **No bed-day for any midnight at or after the recorded time of death.** The bed still counts as occupied until the body leaves the ward. A night the census counted after the death must be run again before the final bill can be made. | Billing head, MS | The room charge after a death | No |
| SE10 | When is the registrar report due? | **21 days** after the date of death, by the medical records officer (registration reference and whether the certificate copy was sent); the Stay ends page shows due or overdue. **Legal confirms the period and the process.** Online registrar submission is not built. | MS, legal | The registrar step | Yes |
| SE11 | How is absconding handled? | The nurse (or the nursing superintendent) records it; the stay ends at once; the medical superintendent is told by phone and **acknowledges in the portal** (no alerts engine yet); the police are informed "if required" and, if not, a reason of 10 characters or more is recorded. | MS, nursing head | Who is told, and when | Yes |
| SE12 | May unused medicines be returned after the end? | **72 hours** after a LAMA, referral or absconding, by a nurse of the last ward (for a death, while the body is on the bed); the pharmacist checks the return as usual and it is credited. | Pharmacy head, MS | Medicine returns | No |
| SE13 | How long does a review have? | **7 days** after the event for a death and a LAMA (the workflows document), **14 days** for a referral (**the hospital sets this**). A review closed late is recorded as closed late. | MS, quality head | The overdue marks | No |
| SE14 | Who reviews? | The medical superintendent and the quality team see all cases; a **head of department sees its own department's** cases; referrals follow the same rule. | MS | Who can read and close a review | Yes |
| SE15 | What does a review record? | The meeting date (not after today), attendees, findings (30 characters or more) and a classification: for a death Expected, Unexpected not preventable, Possibly preventable or Preventable; for a LAMA the main reason and whether it was preventable; for a referral whether it was appropriate and the gap (A bed, A specialist, A facility, No gap); and actions with an owner and a due date. A review can be closed only after the stay has ended. | MS, quality head | The review form | No |
| SE16 | How is a death recorded in error corrected? | **Only before the body leaves the ward**: a treating doctor or the head of department proposes (reason of 20 characters or more), the medical superintendent approves with a password re-entry. **After the body has left, it is a medical records correction, which is not built.** | MS, medical records | A wrong death after the body left | Yes |
| SE17 | What does a death do to the patient's record? | The patient is marked **Deceased**; a new visit, appointment, admission request and emergency registration are refused; future booked appointments are cancelled ("Patient died"); the database refuses new orders, doses, observations and other clinical entries on the admission. Round notes, the allergy review and the return of unused medicines are still allowed. | MS, medical records | Work after a death | No |
| SE18 | Are emergency brought-dead cases reviewed? | **Yes**: an emergency Death disposition (brought dead included), LAMA and Referred out disposition each opens its review, and a death marks the patient Deceased. | MS, quality head | The emergency reviews | No |
| SE19 | How does the pharmacist record the pharmacy clearance? (settles slice 24's open question) | From the **Discharge** page that shows only the patient, the clearances and the readiness, opened from the Discharges board's **Open discharge** link. **No chart permission is given** (least privilege). The alternative was a chart permission limited to the Discharge tab. | MS, pharmacy head | The pharmacy clearance | Yes |
| SE20 | How is a credit refunded when the deposit receipts do not cover it? (settles slice 24's DCV-2) | The whole credit is refunded: the **deposit receipts first, oldest first, then the settlement receipts, oldest first**, each part up to its receipt's room, one approval for each part. After a death the refund is paid to a **named relative** (name and relation, asked on the request, or by the cashier at payment for a refund approved before the death). | Billing head, MS | The refund of excess money | Yes |

Also found while building, with the behaviour today (not part of the twenty):

- **The death summary** can be written only while the patient is in the ward, so it must be signed before the body leaves; the summary's condition list has no death value yet.
- **Absconding** can be recorded from the chart only, not from the **Stay ends** page. The nursing superintendent holds the permission but no chart permission, so for that role the page serves only existing records (acknowledging, body steps). Decide whether to add the chart permission or a picker on the page.
- **Stay ends** lists a death of any age while its summary is not signed or its certificate, handover or registrar report is missing.
- **The staff pickers** for a witness and a review owner list up to 500 serving staff by name; the screens do not search yet (the server accepts a name search of 2 characters or more and returns up to 50). A hospital with more than 500 serving staff needs the screens to use it.
- **The Reviews page** lists only the people the server offers as owners; an action's owner who lacks the Reviews permission cannot reach the page to mark an action Done.
- **Not messaged:** the medical superintendent is not told of an absconding, a death or an overdue review except on the pages (no alerts engine; the president's red flags and the 9:00 digest are not built).
- **Dues of a death** appear on the **Dues** page only once the body has left the ward.

---

## 11K. Medical records (slice 26)

The completeness check, ICD-10 coding, closure and its lock, reopening, retention and the release of copies are built with the defaults below. MR1 to MR20 are the twenty the hospital must confirm. The rules, the roles and the lists are in the software (`shared/src/records-rules.js`), so a change is a request to the software team, except the **retention rules**, which the medical records officer proposes and the medical superintendent approves on the **Retention** screen (a new rule starts today or later and never moves a record already closed). Decision record: [0030](../decisions/0030-medical-records.md).

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| MR1 | Which records does the MRD code and close? | **Every ended inpatient stay** (discharged, LAMA, death, referred out, absconded). Emergency-only cases and OPD visits are not coded or closed. | MS, medical records | Which stays appear on **Charts** | No |
| MR2 | Who works the records? | The **medical records officer** role; there is no separate coder or MRD head role. | MS, medical records | Who may code and close | No |
| MR3 | Turnaround target | A record is closed **within 7 days of the end**; later ones are shown **overdue** (day 7 is on time, day 8 is overdue). | MS, medical records | The overdue marks | No |
| MR4 | What makes a record complete? | Up to 22 items, those that apply to the stay: general consent, initial nursing assessment, a signed round note, no unsigned drafts, every lab and radiology order resolved, the OT checklist, operation note and consent for each OT case, the item for the way the stay ended (signed discharge summary; LAMA record and Patient left; referral summary and letter; death certificate, death summary, relatives informed, body handed over and registrar report; the medical superintendent's acknowledgement of an absconding), the medico-legal register entry, and two the officer ticks (**Physical file received**, **Paper pages filed**). **Every item can be accepted as missing** by the officer with a reason of 20 characters or more; the coding never can. | MS, medical records, clinical heads | What blocks **Close the record** | Yes |
| MR5 | Procedure coding system | **Open.** A procedure master with a system name; the demo uses a small **LOCAL** list. The hospital loads ICD-10-PCS, ICD-9-CM Vol. 3 or its own list later (through the seed: there is no screen). | MS, medical records | Coding procedures with real codes | No |
| MR6 | The ICD-10 list | **Only the codes the seed loaded.** Loading the full WHO list (and its licence terms) is a hospital task, through a masters import that is not built. With only a few codes the coder cannot code real stays. | MS, medical records, IT | Coding real stays | Yes |
| MR7 | External cause | **Required when any coded diagnosis is an injury or poisoning (S00 to T98):** a code from V01 to Y98. | Medical records | Closing an injury record | No |
| MR8 | Cause of death | The officer codes the **underlying cause of death** from the certificate (required to close a death); the doctor's certificate stays text. | MS, medical records | Closing a death record | No |
| MR9 | What closing locks | The clinical writes the earlier slices left open on an ended stay: summary versions, round notes, the general consent, the nursing assessment, the death steps and end records, medicine returns, the OT case and its records and addenda, handover addenda. **Not locked:** billing (final bill, settlement, refunds, credits, dues), quality reviews, the pharmacist's check of a return, a doctor's cancel of an order item, and **lab and radiology report amendments** (a corrected report is a safety matter; it shows as **Changed after closure**). | MS, medical records, legal | What can still change after closing | Yes |
| MR10 | Reopening | The officer proposes (reason of 20 characters or more); **the medical superintendent approves** with the password asked again. One pending proposal for each record. Approving lifts the lock and keeps the coding as a draft; closing again is a new closure. | MS | Correcting a closed record | No |
| MR11 | Retention periods | **Placeholders to confirm against the rules that apply:** General (adult stay) **10 years** after the end; Minor (under 18) until the **21st birthday or 10 years after the end, whichever is later**; Death **10 years**; Medico-legal **held, no end date**. The rule in force on the closing day is stored with the record. | MS, medical records, legal | The date a record is kept until | Yes |
| MR12 | Destruction | **Never in the system.** The **Due for review** tab lists closed records whose date has passed; what happens to the paper file is the hospital's. | MS, medical records, legal | Disposal | No |
| MR13 | Who may get copies, on what basis | The patient (in person, an adult, living); a relative, an insurer or TPA, or another hospital on the **patient's written consent** (reference and date) or, for a deceased patient, as **legal heir** (document reference); a legal representative or guardian (parent, guardian or court-appointed representative; document reference); police on a **requisition** (number, date, station, officer); a court on an **order** (number, date, court). A patient under 18 or a deceased patient cannot ask in person. | MS, legal, medical records | Who is given copies | Yes |
| MR14 | Who approves a release | **A second medical records officer, or the medical superintendent**, with the password asked again; never the officer who asked. **Only the medical superintendent** decides when any stay is medico-legal or the basis is a police requisition or a court order. | MS, legal | Release of copies | Yes |
| MR15 | ID proof | The **kind and the last 4 characters only**, never the full number; for a release in person the ID shown is checked against the request. | MS, legal | The ID check | Yes |
| MR16 | Fees for copies | **None in the system.** | MS, billing head | A charge for copies | No |
| MR17 | What can be released | **Inpatient stays' documents only:** discharge summary, lab reports, radiology reports, operation notes, death certificate copy (a death), referral letter (a referral), LAMA form (a LAMA) and the full file. A medico-legal stay shows only a flag. OPD and emergency copies are not built. | MS, medical records | Copies of other records | No |
| MR18 | How copies are printed | From the read-only chart's existing prints, with a **release slip** that the person receiving the copies signs ("Release of medical record copies"). | Medical records | The printed slip | No |
| MR19 | Who sees Records to complete | **Doctors, ICU doctors and heads of department:** the doctor and OT items of their department's ended stays. **The nursing superintendent:** the nursing items, hospital-wide. | MS, nursing head | Who is asked to complete what | No |
| MR20 | A death recorded in error after the body left the ward | **Still not built** (SE16): a reopened record does not void a death. | MS, medical records | A wrong death after the body left | Yes |

Also found while building, with the behaviour today (not part of the twenty):

- **The medical records officer reads an ended stay only.** The chart, the Discharge and Diet tabs, the OT booking and case, and the lab and radiology reports open read only once the stay has ended; while the patient is in the ward the officer sees nothing. The restricted medico-legal record is never readable by the officer (only "Medico-legal: yes").
- **The release patient search is a patient lookup**: it counts toward the lookup limit and is logged. The admissions and billing searches do not yet (see decision record 0030).
- **A release is cancelled only by the officer who asked**; the other officer or the medical superintendent refuses.
- **The ICU doctor and the nursing superintendent** see **Records to complete** but have no link from it to the chart, because neither holds the chart permission. Decide whether to give them one.
- **The demo's ICD-10 titles** were written from memory of the WHO list and must be checked before anyone relies on them.
- **No messages:** nobody is told that a record is overdue, that a reopening or a release waits, or that a record is due for review (no alerts engine).

## 11L. Billing and insurance (slice 27)

Packages, the payer at admission and the cashless insurance and government scheme tracker are built with the defaults below. BI1 to BI24 are the twenty-four the hospital must confirm. The rules, the roles and the lists (case statuses and their order, the deduction reasons, the ageing buckets, the document kinds) are in the software (`shared/src/insurance-rules.js`, `shared/src/package-rules.js`), so a change is a request to the software team, except what the billing head sets on screen: **packages and package prices** (proposed by the billing executive, approved by the billing head) and **Claim upload days** per payer. Decision record: [0031](../decisions/0031-billing-insurance.md). Who decides is a suggestion.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| BI1 | Is insurance a tracker or a connection? | **A manual tracker.** The desk works in each payer's portal and records here what it did and when. No connection to an insurer, a TPA or NHCX (a later phase adds partners). | MS, billing head, IT | Whether anything is sent automatically | No |
| BI2 | Who chooses the payer of an admission, and who may change it? | The admission desk chooses at **Start admission** (**As on the visit**, **Cash** or a panel with its reference number). A change is **proposed by the billing executive and approved by the billing head**, with the password asked again. | Billing head, MS | Who may change the payer | Yes |
| BI3 | Until when may the payer change? | **Only before the first charge** (and no charge exception, no bill, no package attached or waiting, and no insurance step recorded). Charges already posted are never repriced; a denied pre-authorisation leaves the bill at the panel's prices, paid by the patient. Repricing is not built. | Billing head, MS | A payer found wrong after a charge or a step | Yes |
| BI4 | Whose price does a package have? | **One price for each payer's price list**, dated. The price in force on the admission date is frozen when the package is attached. | Billing head | Package prices | Yes |
| BI5 | What can a package include? | Services with a quantity, **categories** and **Medicines and OT items** with an amount limit, and **bed days** up to N in the package's class or lower. **Everything else is billed as usual.** A charge is given to the first inclusion with room (service, bed days, medicines, category). | Billing head, MS | What the package covers | Yes |
| BI6 | Does a package fall back to the cash price? | **No.** A panel with no price for the package cannot have it ("Cash prices are not used for packages"). | Billing head | Attaching a package for a panel | Yes |
| BI7 | How many packages on one admission? | **One** (waiting or attached). | Billing head | A second package | No |
| BI8 | Who attaches and removes a package? | The billing executive proposes (a reason of 20 characters or more); **the billing head approves**, each time (robust against a cheaper package being attached to cut a bill; cost: one approval per package patient). A final bill already made has to be made again. | Billing head | Package patients' billing | Yes |
| BI9 | What about corporate panels? | **They keep Payer will pay with no insurance case.** Only INSURER, TPA and GOVT_SCHEME panels open a case. | Billing head | Which panels get the tracker | Yes |
| BI10 | The pre-authorisation form | **Printed and signed on paper by the treating doctor**; the system prints the case's facts. | MS, billing head | The form's content | No |
| BI11 | When is **Enhancement needed** shown? | When the **running bill is above the approved amount**. | Billing head | The flag | No |
| BI12 | How does the payer's part become money owed? | The patient's part is collected first as a settlement; the billing executive then proposes **Payer will pay from the case**, equal to the amount still due and to the payer's part; **the billing head approves**. A TPA, insurer or scheme admission cannot take the generic Payer will pay, even after its case is closed. | Billing head, MS | The gate pass of an insured patient | Yes |
| BI13 | Co-pay and non-payable amounts | **Typed from the payer's final approval letter**; the system does not compute them from policy terms. | Billing head | The patient's part | No |
| BI14 | The claim upload days | **7 days after the gate pass**, per payer (the billing head sets it on **Claim upload days**, with history; 1 to 90). A claim not submitted in time shows **Upload overdue**. | Billing head | The overdue flag | Yes |
| BI15 | Payer payments and the day close | Recorded on the case, **not as cashier receipts, and outside the day close** (they arrive by bank transfer). The accounting export of the day close is a later slice. | Billing head, accounts | The cashier's drawer and the day close | Yes |
| BI16 | Documents sent to a payer | Each pack is logged as a **release of copies** (requester Insurer, basis the patient's consent, origin Insurance claim), **released by the billing desk with no second officer**. Refused without the patient's consent date. A **medico-legal stay** needs an insurer release the medical superintendent approved. | MS, medical records, legal | Who may send which documents | Yes |
| BI17 | The deduction reasons | A seeded list: Non-payable items, Room rent difference, Above package rate, Co-pay, Documents incomplete, Tariff difference, Other (with a note). **There is no screen to change it.** | Billing head | The reports by reason | No |
| BI18 | Closing a claim with money outstanding | A **write-off proposed by the billing executive and approved by the billing head** (**Claim write-off**). Recovering it from the patient is not built. **Found while testing, closed in slice 28 (BL12):** a billing executive could record a **Deduction** for the whole amount outstanding and then close the claim directly, with no approval. Now **any deduction, rejection or amount outstanding needs a proposed close, approved within the WRITE_OFF limit** (the billing head up to ₹25,000 for the write-off plus every deduction of the claim, the medical superintendent above it); **Close claim** is direct only with nothing outstanding and no deduction. | Billing head, MS | Who can write money off | Yes |
| BI19 | Ageing | Counted **from the gate pass date** (or the end of the stay), in the buckets 0-30, 31-60, 61-90, 91-180 and over 180 days. | Billing head | **Outstanding claims** | No |
| BI20 | Pre-authorisation timing | Expected **within 24 hours of admission**; later shows **Pre-authorisation late** on **To act**. | Billing head | The To act list | No |
| BI21 | Policy numbers and ID proofs | The policy number is **stored in full** and shown only with the insurance read permission; the ID proof is its **kind and the last 4 characters only**. Neither is in a URL or a log. | MS, legal, IT | What is kept | Yes |
| BI22 | Step times | A time may be entered **up to 7 days back, never ahead** (the database allows 5 minutes of slack). | Billing head | Late entry of a step | No |
| BI23 | Eligible bed class and room rent | Recorded; a **higher class is flagged** ("Patient may pay the difference"). **Only the bed class is compared** (a room-rent comparison shows unknown: there is no current-rate source); proportionate deductions are not computed. | Billing head | The difference warning | No |
| BI24 | Which patients? | **Inpatients only.** OPD cashless and OPD packages are not built. | Billing head, MS | Cashless OPD | No |

Also found while building, with the behaviour today (not part of the twenty-four):

- **A payer change is refused once the insurance case has any step** (the eligibility check counts): a wrong payer found later cannot be fixed by a payer change.
- **After the claim is submitted, no Payer will pay can be proposed on a final bill made again** (a LAMA, referral, death or absconding stay can be billed again): that bill shows the payer's part as due from the family.
- **A case whose patient pays everything has no way to end** once it has steps.
- **The medico-legal link is reusable without limit** and its requester name is not compared with the case's payer.
- **The pre-authorisation time is not checked against the admission time on the server.**
- **The midnight census and the OT case close do not lock the encounter:** a payer change that commits first makes their insert fail (a census chunk is retried on the next run; an OT close fails once with an error and works when repeated).
- ~~The bill page does not show a pending payer change and the payer dialog does not hide Cash~~ (both done in slice 28).
- **The demo cases need `MIGRATION_DATABASE_URL`**; the demo prices five procedures for the insurer panel so that insurer bills can be made; a real insurer panel needs its own prices through the usual price changes.
- **Hospital decisions that follow from the data:** the real packages and their prices per payer, each payer's claim upload days, the real list of deduction reasons.


## 11M. Billing controls (slice 28)

Approval limits by role, inpatient concessions, the monthly discounts report, Not billed and its nightly check, and interim bills on a set day are built with the defaults below. BL1 to BL16 are the sixteen the hospital must confirm. The rules (the limit choice, the amount checked for each kind, the refusals of a concession, the interim set day, the 93-day and 366-day ranges, the 2 days of a waiting exception) are in the software (`shared/src/billing-control-rules.js`), so a change is a request to the software team, except what is set on screen: **the approval limits** (**Billing > Approval limits**, proposed by the billing head and approved by the medical superintendent) and **the interim bill day N** (the billing head, same page). Decision record: [0032](../decisions/0032-billing-controls.md). The rows below list who decides, what the answer blocks and whether it must be settled before the first real patient.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| BL1 | The approval limits | **Billing head ₹5,000 per OPD discount, ₹25,000 per admission for inpatient concessions, ₹25,000 per claim for write-offs and deductions; the medical superintendent no limit** for all three. A role with no limit for a kind cannot approve it. Set by the migration; changed on screen. | MS, billing head, management | Who may approve how much | Yes |
| BL2 | Inpatient discounts per line or on the bill | **On the bill only** (a **Concession**); a discount on a single inpatient charge line stays refused. | Billing head | Discounts on inpatient lines | No |
| BL3 | Concession reasons | **The OPD discount reasons** (Staff, Senior citizen, Financial hardship, Doctor's request, Management, Other). | Billing head | The list of reasons | No |
| BL4 | Limit per concession or per admission | **Per admission**: a concession counts every concession already approved on the same admission, so a large one cannot be split. | Billing head, MS | Splitting a concession | Yes |
| BL5 | A concession on an insured stay | **Only after the payer's final approval, and only on the patient's part**; it never lowers what the payer pays. | Billing head, MS | Concessions for insured patients | Yes |
| BL6 | Who changes a limit | **The billing head proposes, the medical superintendent approves** (password asked again); nobody changes a limit in place. | MS, management | Who sets the limits | Yes |
| BL7 | Rejecting above your limit | **Not allowed**: the billing head can neither approve nor reject a request above the limit; whoever may approve decides. Cost: a request above the head's limit waits until the medical superintendent acts. | MS | Who may reject | No |
| BL8 | When an open charge exception counts as waiting too long | **More than 2 days.** | Billing head | The third Not billed list | No |
| BL9 | The set day for interim bills | **Every 7 days of the stay, at 06:00** (2 to 30, set by the billing head on **Approval limits**). | Billing head, MS | Interim bills of long stays | No |
| BL10 | Interim bills for a panel stay | **Yes, the same rule.** | Billing head | Panel stays | No |
| BL11 | Who sees Not billed | **Billing executive, billing head, medical superintendent** (hospital-wide; billing has no department scope). | MS, billing head | Who sees the leakage list | No |
| BL12 | Closing a claim with any deduction | **Through approval, within the WRITE_OFF limit** (see BI18). | Billing head, MS | Who can close a claim with a deduction | Yes |
| BL13 | The monthly report's month | **Calendar month in hospital time, by the approval date**; custom dates up to 366 days. | Management, accounts | The report's period | No |
| BL14 | A concession after departure on dues | **Allowed while dues remain**, with the same limits, never more than the dues and never lowering an approved Payer will pay credit. | Billing head, MS | Dues after a patient has left | No |
| BL15 | The accounting package's format | **Unchanged CSV** (the day close file) until the hospital names the package; the discounts CSV is for review, not for import. | Accounts, billing head | The accounting hand-off | Yes |
| BL16 | Concessions printed on the bill | **A Concession line with the reason; the approver's name is not printed.** | Billing head, MS | The bill's layout | No |

Also found while building, with the behaviour today (not part of the sixteen):

- **The approver's limit is the highest limit among the roles the person holds hospital-wide** that also carry the approve permission. A person who holds the billing head role and another role with a higher limit decides up to the higher limit.
- **A limit above which nobody can approve does not exist**: the medical superintendent has no limit. If the hospital wants a ceiling above the superintendent, it is a software change.
- **The report's "above the approver's limit" count must be 0.** It is judged by the limit in force at the moment of approval. A claim deduction is judged at the approval of the close that counted it; until then the report shows the person who recorded it with no role.
- **An interim bill the job could not make is skipped without a warning** (the run still reads Done). The job logs the admission's id and an error code; make the bill by hand with **Make interim bill**. The hospital may want the run to end **Needs review** instead.
- **The nightly Not billed check does not message anyone.** It marks the job **Needs review** on **Background jobs**; someone has to look at the screen or at **Not billed**.
- **Opening the report, its CSV or Not billed is logged as a security event** (the dates only), not as a patient access.
- **The Reviews of the discount, payer change, discharge credit, refund and claim write-off of earlier slices write no ACCESS row** when opened (the concession's Review does).
- **After a concession on a departed stay**, the stored final bill still shows the pre-concession amount due; **Dues** and the balance are right.
- **The demo cases need `MIGRATION_DATABASE_URL`**; the demo's large charges are planted so that the amounts are big enough to cross the limits.
- **Hospital decisions that follow from the data:** the real limits, the real discount reasons, the interim day, and who in the hospital holds the billing head and medical superintendent roles (a limit change needs two different people).

## 11N. Pharmacy and stores (slice 29)

The main store, reorder levels, rate contracts, purchase orders, goods receipt against an order, indents and issue, stock counts and adjustments, approval limits for purchases, non-formulary use and the formulary review are built with the defaults below. ST1 to ST22 are the twenty-two the hospital must confirm. The rules (units and packs, the reorder suggestion, the usual-use highlight, the count reasons, the 90-day shelf life, the 30-day non-formulary validity, the 3-in-30 bounce rule, the order and indent states) are in the software (`shared/src/stores-rules.js`), so a change is a request to the software team, except what is set on screen: **the purchase approval limits** (**Stores > Purchase approval limits**, proposed by the materials manager and approved by the medical superintendent), **reorder levels** (**Below reorder level**, tab **Reorder levels**), **rate contracts** (**Stores > Rate contracts**), and the **essential** mark (a formulary change).

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| ST1 | Who holds the three new roles | **Store keeper, purchase officer and materials manager as three separate people.** The maker and the checker of each request are never one role, and the database refuses the same person on both sides. | MS, the head of stores | Who receives, who orders, who approves | Yes |
| ST2 | Purchase order approval limits | **Materials manager ₹2,00,000 per order; medical superintendent no limit.** A role with no limit row cannot approve. Set by the migration; changed on screen. | MS, management | Who may approve how much | Yes |
| ST3 | Adjustment approval limits | **Materials manager ₹25,000 per adjustment (the absolute value, rounded up per line to a whole paisa); medical superintendent no limit.** | MS, management | Who may write stock off | Yes |
| ST4 | Non-formulary use | **The medical superintendent approves per patient**, valid until the visit or admission ends or 30 days after the approval day, whichever is first; the allergy, duplicate, dose and interaction checks still run. A purchase order or indent for such a medicine needs an approved use in the last 30 days. | MS, the pharmacy committee | Prescribing or ordering a medicine outside the formulary | Yes |
| ST5 | Rates and GST | **The contract rate is the landed cost of a pack, tax included; no GST split.** | Accounts, purchase | Purchase prices and the accounting hand-off | Yes |
| ST6 | Where vendors deliver | **Only to the main store, against an order.** | Materials manager | Receiving | No |
| ST7 | Receipts without an order | **Still allowed into the OPD pharmacy and the OT store, and listed** for the materials manager (**Receipts without an order**). | Materials manager, MS | Direct buying | No |
| ST8 | Minimum shelf life at receipt | **90 days**: a batch with less is rejected and not stocked (as decision 0011). | Pharmacy committee, materials manager | What a receipt accepts | No |
| ST9 | Excess and damaged packs | **Recorded, not stocked, returned to the vendor outside the system.** | Materials manager | Receipts | No |
| ST10 | Usual use | **The average monthly use over the last 90 days; highlight a line above 1.5 times, or with no use.** A highlight never blocks an indent. | Materials manager, pharmacist | The indent's warning | No |
| ST11 | Batches at issue | **Earliest expiry first; only expired batches are skipped.** | Materials manager, pharmacist | Which batch is issued | No |
| ST12 | Transit losses | **Written off with the adjustment approval**, against the in-transit store; a rejected loss stays unresolved (the units remain in transit). | Materials manager, MS | Stock lost between stores | No |
| ST13 | Count method | **Blind counts**: the counter never sees the system quantity. The four stock lists, the OT item search and an adjustment's detail are hidden from the person counting; other screens such as **Issue** are not. | MS, materials manager | How counts are done | Yes |
| ST14 | Difference reasons | **Damaged, Expired, Breakage, Missing, Recording error, Other with a note.** | Materials manager | The reason list | No |
| ST15 | Expired stock | **Written off with the adjustment approval**, one request per store (**Write off expired**). | Materials manager | Expired stock | No |
| ST16 | Reorder levels | **Set by the store keeper, pharmacist or materials manager, with no approval**, recorded under their name. | Materials manager | Who may set levels | No |
| ST17 | Bounced often | **3 or more out-of-stock bounces in 30 days** (counted for the pharmacy stores). | Pharmacist | The mark on Below reorder level | No |
| ST18 | Free goods from vendors | **Not handled.** | Materials manager | Stock that arrives without an order line | No |
| ST19 | Returns to the vendor | **Not built.** | Materials manager | Returning damaged or expired stock | No |
| ST20 | The inpatient pharmacy | **No separate store: the OPD pharmacy serves the wards.** | MS, pharmacist | Ward dispensing | No |
| ST21 | Unit indents and ward stock | **Wards, ICU, ED, laboratory and radiology consume on issue; no ward sub-stores** (a later phase). | Nursing superintendent, materials manager | Ward stock | No |
| ST22 | Who may raise indents | **The unit's nurses or technicians, the pharmacist for the pharmacy, the OT nurse for the OT.** A pharmacist, lab technician, radiographer or emergency nurse needs the **Unit stores** role from IT, for the unit. | Nursing superintendent, materials manager | Who indents | Yes |

Also found while building, with the behaviour today (not part of the twenty-two):

- **The approver's limit is the highest limit among the roles the person holds hospital-wide** that also carry the approve permission, as in billing. Above the limit a request can be neither approved nor rejected by that person. If the hospital wants a ceiling above the superintendent, it is a software change.
- **A waiting order is cancelled only by its raiser** (it withdraws the approval request); an approved one before any receipt by any purchase officer; **short-close** (the rest will not come) only after a part receipt, by a purchase officer or the materials manager.
- **A rejected pack stays due on its order line**; damaged and excess packs never reduce what is due. A receipt that would take more than is due is refused ("enter the extra packs as excess").
- **An order is checked against the contract when it is raised and again when it is approved**; a changed or ended contract, or a deactivated vendor or item, makes the approval refuse ("raise the order again").
- **A stock count of a store cannot be started while another is open or its adjustment waits**, and a counter cannot withdraw their count's adjustment: an approver must reject it, after which the store is counted again. Cost: a typing mistake found after submitting needs an approver.
- **The person who issued a transfer cannot receive it**; the receiving store's own staff do.
- **A medicine not in the formulary** now answers "This medicine is not in the formulary and has no approved non-formulary use. Request it first." (before, a plain refusal).
- **The bounce list and the implant register need the register permission** (the pharmacist); the stores roles have stock access but see no patient data.
- **A non-formulary request is opened only by the doctor who asked and the medical superintendent** (it names the patient); other doctors are refused.
- **Nobody is messaged** when an order, an adjustment, a contract or a limit change waits: the Inbox is the only place.
- **The demo cases need `MIGRATION_DATABASE_URL`** for two planted parts (the expired batch of EXP-A and two extra out-of-stock bounces); the demo has one active vendor.
- **Hospital decisions that follow from the data:** the real vendors and their contracts, the real reorder and maximum levels, the real limits, the pharmacy committee's list of essential medicines, who in the hospital holds the three new roles, and who may count which store.

---

## 11O. Rosters, attendance, leave and swaps (slice 30)

The roster per unit or department, the staffing norms, attendance from a punch file or by hand, leave with a cover check, and shift swaps are built with the defaults below (the workflows document's **Hospital HR** steps 3 to 5; [decision 0034](../decisions/0034-roster-attendance-leave.md)). WF1 to WF16 are the sixteen the hospital must confirm. The numbers behind them (the shift bounds, the target of each shift, the 15- and 30-minute marks, the punch window, the 62-day and 7-day limits, the 180-day cap, the 2-hour lead of a swap) are one set of rules in the code; changing one is a software change.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| WF1 | The roster period and how far ahead | **One week, starting on a Monday; this week and up to 8 weeks ahead.** One roster per unit or department and week. | Nursing superintendent, HR manager | When a roster can be made | No |
| WF2 | The shifts | **Nursing shifts as elsewhere in the system: Morning 08:00 to 14:00, Evening 14:00 to 20:00, Night 20:00 to 08:00; a General shift 09:00 to 17:00 for department rosters.** A shift belongs to the day it starts (a night shift to the day before the morning it ends). | Nursing superintendent, heads of department | The roster grid and the punch matching | Yes |
| WF3 | The target number of staff for each shift (the staffing norm) | **A ward: 1 nurse for 6 beds in the morning and evening, 1 for 8 at night. ICU: 1 per bed. HDU: 1 per 2 beds. Emergency: at least 3, 3 and 2. OT: at least 2, 2 and 1. OPD: at least 2 in the morning. A department: at least 1 doctor at night and 2 general.** The target of a shift is the larger of the least staff and the active beds divided by the ratio, rounded up. The keeper changes a norm on screen (**Staffing norms**); the old one stays in the history. The demo sets the medical ward to at least 2, 2 and 1 because its demo beds are many. | Nursing superintendent, MS, heads of department | Which shifts are flagged short, and the notes publishing asks for | Yes |
| WF4 | Who keeps rosters | **The nursing superintendent keeps every unit roster; a head of department keeps the roster of their own department (the department of the doctor's own staff record); the HR manager and the medical superintendent read all.** A unit's nurses read the published roster of their own unit. | MS, nursing superintendent, HR manager | Who may create, publish and amend | Yes |
| WF5 | Where attendance comes from | **A punch file exported from the attendance devices and imported by HR (as text, up to 2 MB or 20,000 rows), plus a manual mark with a reason. No connection to the devices.** Importing the same file again adds nothing. | HR manager, IT | Attendance at all | Yes |
| WF6 | When someone is Late | **More than 15 minutes after the shift starts** (exactly 15 is still Present). | HR manager, nursing superintendent | The Late status | No |
| WF7 | When someone is Absent | **No punch 30 minutes after the shift starts.** Before that the shift reads **Not yet in**. | HR manager, nursing superintendent | The Absent status and the red mark on the nursing screen | No |
| WF8 | Which punches count for a shift | **From 2 hours before the start to 4 hours after the end; the first is in and the last is out; out more than 15 minutes before the end adds Left early.** A punch belongs to the earliest shift of that person whose window holds it. | HR manager | The in and out times and hours | No |
| WF9 | Leave types and balances | **Casual, sick, earned, maternity, other; at most 180 days a request; no balances and no payroll.** | HR manager, MS | What a leave request offers | No |
| WF10 | Leave in the past | **Sick leave may start up to 7 days back; every other leave starts today or later.** | HR manager | Entering leave after the fact | No |
| WF11 | Cancelling approved leave | **Before its first day, by HR or the roster's keeper, with a reason. The person's shifts are not put back on the roster by themselves; the keeper rosters them again.** | HR manager, nursing superintendent | Changes of plan after approval | No |
| WF12 | Shift swaps | **Within one roster: the person proposes (for a shift starting more than 2 hours ahead), the other person agrees, and the roster's keeper approves.** A swap between two rosters is refused. | Nursing superintendent, heads of department | Swapping a shift | No |
| WF13 | Rest between shifts | **Under 8 hours between two shifts, more than 48 hours in a week, and a registration that is not current on the shift's date are warnings on the roster, never refusals.** | Nursing superintendent, MS | Whether the warnings should block | No |
| WF14 | Who approves leave | **The nursing superintendent for a person with a nursing designation; otherwise the head of the person's department; otherwise the HR manager. Never the person on leave, and never the one who recorded it.** Only holders of the role granted hospital-wide can decide (the approvals engine's rule). | MS, HR manager | Who sees a leave request to decide it | Yes |
| WF15 | Attendance and pay | **Attendance does not feed pay: there is no payroll.** | Management, accounts | Any pay or salary report | No |
| WF16 | Who sees a leave reason | **The person, HR and the one who decides, only.** Never on a roster, the nursing screen, a list another person sees, a log or the approvals inbox's line. | MS, HR manager, hospital legal | What a reason may say | Yes |

Also found while building, with the behaviour today (not part of the sixteen):

- **The approvals inbox lists a waiting leave to every holder of the leave-approve permission who holds it hospital-wide**, with the person's name and the dates (no type, no reason). Only the decider has the buttons; anyone else's attempt is refused, and the database refuses it too. Opening the leave itself, in the Inbox or by its page, is allowed to the person, HR and the decider only. The hospital may want the line limited to the decider; that is a software change.
- **A head of department who holds the role for one unit only cannot decide through the approvals engine**, which accepts hospital-wide grants. The demo's emergency head of department (EMP-1030) was therefore also given the role hospital-wide, which the system narrows to his own department. Without it the emergency doctors' leave goes to the HR manager.
- **Leave recorded by the HR manager for someone the HR manager would decide for needs a second HR person to be the maker**: nobody is both maker and checker.
- **One person is never on two overlapping shifts**, on any roster, even in different units.
- **A shift already worked is not unworked by a later suspension**; a shift that has not started and whose person can no longer be rostered (suspended, moved or left) does not count toward the target and is warned about.
- **A punch is accepted until 12:00 on the day after a person's last working date** (so the night shift of the last day can be closed). Later punches are refused.
- **A cover is offered only from the same roster**: people the roster could take, free of any overlapping shift, not on leave. Someone already on that roster for the same shift is never offered.
- **Cancelling leave does not put the shifts back** (WF11): the person's shifts stay marked On leave until the keeper amends the roster.
- **Nobody is messaged.** A roster published, a leave waiting, a swap agreed, a punch refused: the Inbox, the screens and the lists are the only place. There is no alert for an absent person beyond the red mark on the nursing screen.
- **The demo punch file** is rewritten with yesterday's dates each time the demo seed runs, because the system refuses punches older than 62 days and in the future.
- **Hospital decisions that follow from the data:** the real staffing targets of every ward, ICU, the emergency unit, the OT, the OPD and each department; who is a head of department for which department; the punch devices' export (its columns and device codes); who decides the nursing superintendent's own leave (the person never decides their own, so the next level of WF14 does).

## 11P. Training, renewals and exit (slice 31)

Training with the mandatory list per job title, renewal alerts with the report of an expired registration to the medical superintendent, and exit with clearance and the job that ends a leaver's access are built with the defaults below (the workflows document's **Hospital HR** steps 6 to 8; [decision 0035](../decisions/0035-training-renewals-exit.md)). TE1 to TE18 are the eighteen the hospital must confirm (TE17 and TE18 were found after the final checks, on 2026-12-23). The numbers behind them (the 30-day "expiring soon" mark, the 60, 30 and 7-day thresholds, the 7-day attendance window, the 12-hour session, the 90-day Renewals list, the 10-character notes) are one set of rules in the code; changing one is a software change. The course list and the mandatory list are changed on screen (**Courses**).

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| TE1 | What "the mandatory list per role" is keyed on | **The job title (designation), plus courses for everyone.** A staff member has exactly one job title; a login's access roles can be several and change. | HR manager, nursing superintendent | Who is listed as due for which course | Yes |
| TE2 | The courses and how long each lasts | **BLS 24, ACLS 24, FIRE 12, IPC 12, BMW 12, PSAFETY 24, RADSAFE 24 and POSH 36 months, marked as starting values.** Mandatory: FIRE, IPC and BMW for everyone; BLS for every nursing and medical job title; ACLS for intensivists and anaesthetists; RADSAFE for radiographers; PSAFETY for every nursing, medical and pharmacy job title; POSH for nobody yet. A course can be added, changed or turned off, and a new validity applies to later completions only. | HR manager, nursing superintendent, MS, infection control, fire officer | Who is Not done, Expiring soon or Expired | Yes |
| TE3 | A course with no assessment | **Attending counts as passing:** an attendee marked Attended with no result, or Passed, gets the completion; Failed or Absent gets none. | HR manager, nursing superintendent | Whether a completion needs a result | No |
| TE4 | How late attendance may be recorded | **From the start of the session until 7 days after it ends.** Never for oneself. | HR manager | Recording a session after the week | No |
| TE5 | Certificates from outside | **Recorded by HR or the nursing superintendent with the issuer and the certificate number; no second person checks it** (training does not give access to anything). Never for oneself and never dated in the future. | HR manager, MS | Whether a certificate needs a second check or a scan | No |
| TE6 | When a certificate counts as expiring | **30 days before its last valid day** (**Expiring soon**). | HR manager, nursing superintendent | The Expiring soon status on the lists | No |
| TE7 | When alerts are raised | **Registrations: 60, 30 and 7 days before the last valid day, and when expired. Certificates: 30 days before, and when expired.** Only for people serving or at work, and only for a registration that is verified and not revoked and a certificate of a course that is mandatory for the person. An alert is raised once; it is resolved when the registration or certificate is renewed. | HR manager, MS | How early a renewal starts | No |
| TE8 | When access ends (the plan's "start or end of the last working day", L4) | **At the end of the last working day: 00:00 the next morning (India time).** A login works at 23:59:59 on the last day and is refused from 00:00:00, before and without the nightly job; the 00:01 job then marks the person as having left and removes their roles. | HR manager, MS | When a leaver can still sign in | Yes |
| TE9 | The clearance items | **Five: Handover of duties (the department), Logins devices and tokens (IT), Items issued such as keys, instruments and uniforms (stores), Advances and dues (accounts), ID card documents and exit interview (HR).** | HR manager, MS | What a leaver must hand back | Yes |
| TE10 | Who clears Accounts | **The billing head, until the hospital names an accounts role.** Handover is cleared by the nursing superintendent for nursing staff, otherwise by the head of the person's own department, with no head by HR; stores by a store keeper or the materials manager. | MS, billing head | Who sees and clears the Accounts item | Yes |
| TE11 | Does clearance hold back the end of access | **No.** Access ends on the last working day whatever the clearance; the exit shows "Clearance complete" when every item is cleared, before or after. | MS, HR manager | Whether an uncleared leaver may keep access | Yes |
| TE12 | Taking a person back after they left | **A new staff record.** A record of someone who left is never reopened; the old record, its training and its exit stay as they were. | HR manager | Rehiring | No |
| TE13 | Who may end a person's access at once | **HR (the HR manager and the HR executive), with the password asked again and a reason of at least 10 characters,** for a termination or a death. The login is logged out at once and cannot be used again. The last IT administrator cannot be ended. | MS, HR manager | Emergency removal of access | Yes |
| TE14 | Who acknowledges an expired registration | **The medical superintendent,** with a note of at least 10 characters; never the person themselves. The clinical access of the person has already stopped on the day after the last valid day. | MS | Who sees the report and the menu count | Yes |
| TE15 | Messages for alerts and exits | **None.** The lists, the menu count on **Expired registrations** and **Background jobs** are the only place; nobody is texted or emailed (there is no message engine yet). | MS, IT | Whether anyone is told without opening a screen | No |
| TE16 | Training records of people who left | **Kept; not shown on the Training due list** (it lists people serving or at work only). The record stays on the person's staff page. | HR manager | What the due list shows | No |
| TE17 | Who acknowledges the medical superintendent's **own** expired registration | **Nobody, until the hospital names a second holder** (for example the president or a deputy medical superintendent). Only the medical superintendent holds `hr.renewal.acknowledge`, and nobody may act on their own record (the service and the database refuse it), so the report stays **Waiting for acknowledgement** and keeps counting in the menu. Giving the permission to a second person is a role change, not a code change. | MS, hospital management | Closing the one report no one else can close | No |
| TE18 | Heads of department and clearance: a hospital-wide grant | **A head of department must hold `head_of_department` hospital-wide (not for one unit only)** to clear an exit's Handover of duties item and to see **Clearance**: the route and the database check (`hr_user_clears_item`) need a hospital-wide grant, and a unit-only grant gives no **Clearance** place. The head's training view and the Training due list work with any grant and show only the own department. The hospital must decide whether every head is granted hospital-wide (then the department is still taken from the person's own record) or whether another person clears a unit head's item. | MS, HR manager, IT | Who can clear the department item of a leaver | Yes |

Also found while building, with the behaviour today (not part of the eighteen):

- **The last IT administrator rule applies to leaving:** an exit, a later last working day or End access now is refused ("This is the last IT administrator with access") when no other administrator whose access is not ending would remain, and an administrator who is already serving notice does not count as the one who remains. If the person is the last one when the job runs, access still ends and the run ends **Needs review** on **Background jobs**.
- **Nobody acts on their own record:** no one marks their own attendance at a training, records their own certificate, records or changes their own exit, clears an item of their own exit or acknowledges their own expired registration. The database refuses each as well.
- **The exit's note is private** to the HR manager and the HR executive: it is not on the list of exits, the Clearance page, any other role's screen, a log or the approvals inbox. Clearance notes are words only; no amount is written.
- **A login made for a person who is already serving notice ends with the exit** (it gets the same access end), and **withdrawing an exit** brings the person back to Active and clears the access end.
- **Shifts, training bookings, leave and swaps after the last working day are warnings, not refusals:** the exit shows how many, and the roster keeper and HR change them. A rostered shift after the last working day cannot be added afterwards.
- **An expired registration report stays Waiting until it is acknowledged,** also when the registration was renewed in the meantime.
- **Clearance can be recorded after the person has left,** and HR can reopen a cleared item with a reason.
- **Hospital decisions that follow from the data:** the real course list, who is the head of each department (the department item goes to them), who is on the stores and accounts clearance, which job titles need which course, and who keeps the mandatory list (the nursing superintendent changes it for nursing job titles only).

## 11Q. Maintenance requests and biomedical equipment (slice 32)

Maintenance requests with a photo, priority limits and escalation, repeat-fault flags, the asset register with service contracts, preventive maintenance, calibration, breakdowns with downtime, and the link that takes a radiology machine out of service are built with the defaults below (the workflows document's **Facilities** rows **Maintenance request** and **Biomedical equipment**; [decision 0036](../decisions/0036-maintenance-biomedical.md)). FA1 to FA20 are the twenty questions the spec listed; the later ones (FA21 to FA27) were found while building and testing. Housekeeping area schedules, biomedical waste, licences and the statutory calendar are slice 33.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| FA1 | The categories of requests and of assets | **Requests:** Electrical, Plumbing, Civil, Carpentry, Air conditioning, Lift, Medical gas, Biomedical equipment, Other. **Assets:** a short list per kind (biomedical: ventilator, patient monitor, defibrillator, infusion pump, syringe pump, ECG machine, X-ray, CT, ultrasound, lab analyser, autoclave, other; facility: air conditioner, generator, lift, UPS, medical gas, water system, other). A fixed list in the software; a change is a software change. | Facilities manager, biomedical engineer | What reports can be cut by category | Yes |
| FA2 | The time limits of each priority and who changes them | **Assign within / Done within: Critical 30 minutes / 4 hours, High 2 hours / 24 hours, Normal 8 hours / 72 hours, Low 24 hours / 7 days.** Changed on **Priority limits** by the facilities manager only, with a reason; every value is kept in a history. A request keeps the limit that was in force when it was raised. | MS, facilities manager | When a request counts as overdue and escalates | Yes |
| FA3 | What a repeat fault is | **The same asset has had 2 or more other requests (not cancelled) raised in the 30 days before this one.** Shown on the request, in the list filter and on the asset page. | Facilities manager, biomedical engineer | Which requests are flagged | No |
| FA4 | Does "Waiting for parts" stop the clock | **No.** It is a flag with its own time on an in-progress request; both limits keep running. | Facilities manager | Whether a request waiting for parts can be overdue | No |
| FA5 | Who signs off finished work | **The person who raised the request, or a holder of the sign-off permission for the request's unit (ward nurses, emergency, OT and OPD nurses, the nursing superintendent, a head of department). Never the technician who did or was given the work.** | Nursing superintendent, MS | Who closes a request | Yes |
| FA6 | Close without sign-off | **After more than 72 hours in Waiting for sign-off, by the facilities manager (the biomedical engineer for biomedical requests), with a note.** Marked "Closed without sign-off" in lists. At exactly 72 hours it is still too early. | MS, facilities manager | Requests nobody signs off | No |
| FA7 | Overdue preventive maintenance or calibration | **Flagged only.** The equipment is not blocked from use. | MS, biomedical engineer | Whether an overdue device is stopped | Yes |
| FA8 | A failed calibration | **Takes the asset out of service at once** (a breakdown "Failed calibration" is opened in the same step). The calibration has **no valid-until date** and is due on its own date, so the asset stays flagged until a later passed calibration. (Decided during the checks: before, a failed calibration still showed as valid; confirm this reading.) | MS, biomedical engineer | Whether a failed device is stopped automatically | Yes |
| FA9 | How long a request's photo is kept | **With the request, with no purge.** | MS, IT | Storage growth, privacy | Yes |
| FA10 | The photo | **One per request, 2 MB at most, JPEG, PNG or WebP, recognised by the file's own bytes; metadata removed before it is stored; a file that does not parse cleanly or carries anything unexpected is refused.** The picture's colour profile is dropped. The raiser may add it later while the request is New. The screen says not to photograph patients. | MS, IT | What staff can attach | No |
| FA11 | Who is told of an escalation | **The facilities manager (Escalated tab, every priority) and the medical superintendent (Critical maintenance list, Critical only). Nobody is messaged:** no SMS or email exists yet; the menu counts, the lists and **Background jobs** are the only place. | MS, facilities manager | Whether anyone is told without opening a screen | Yes |
| FA12 | Preventive-maintenance and calibration intervals | **Set per asset by the engineer or the manager, in months (1 to 120), or none.** No national or maker schedule is loaded. | Biomedical engineer | When PM and calibration fall due | Yes |
| FA13 | Contract warnings | **A current contract ending within 60 days is listed (and one that ended in the last 30 days); a life-support or high-criticality asset with no current contract is flagged "No contract".** | MS, biomedical engineer | The Contracts ending list | No |
| FA14 | Back-dating a breakdown | **Up to 24 hours (a breakdown noticed late); never in the future, and never before the asset's last repair.** The database allows 5 more minutes for clock differences. | Biomedical engineer | Downtime accuracy | No |
| FA15 | A radiology machine out of service | **Its linked asset's open breakdown refuses new and rescheduled bookings on that machine; the radiology desk moves the existing bookings by hand** (the calendar and the breakdown page list them). Cancelling and moving off the machine stay possible. | Radiology head | Radiology scheduling during a breakdown | Yes |
| FA16 | Cost of repairs | **Not recorded.** No money field in this slice; the parts note is words only. | Hospital management | Maintenance cost reports | No |
| FA17 | Retiring (condemning) an asset | **One person (the engineer or manager of that kind) with a reason; no second approval. Refused while a breakdown is open.** | MS | Whether condemning needs a second person | No |
| FA18 | Where the maintenance people sit | **Two new departments, Maintenance and engineering and Biomedical engineering, each with one office unit (Maintenance office, Biomedical workshop); which department the facilities manager sits in is for the hospital to confirm.** | MS, HR manager | Staff records and reports by department | Yes |
| FA19 | Lab analysers and OT equipment | **In the register, with PM, calibration and breakdowns, but no machine calendar to block** (only radiology's machines have one). | MS | Booking blocks outside radiology | No |
| FA20 | Statutory inspections of lifts, generators and the like | **None.** A facility asset has the same PM interval field; the statutory calendar and licences are slice 33. | Facilities manager | Statutory compliance tracking | No |
| FA21 | Who may sign off for a unit | **A hospital-wide sign-off grant covers every unit.** The nursing superintendent and a head of department given the role hospital-wide can sign off, and read the requests of, any unit. | Nursing superintendent, MS | Whether sign-off is per unit only | Yes |
| FA22 | The raiser as the assignee | **Never.** Nobody works a request they raised, so a technician who reports a fault in their own area needs a colleague to fix it. | Facilities manager | Who can be assigned | No |
| FA23 | Who sees a request and its photo | **The raiser, the assignee, every holder of request read (facilities manager, biomedical engineer, medical superintendent, quality team) and the sign-off holders of the unit; anyone else gets "not found".** A request's description and photo can show a ward's details, so the wards are told not to write patient names. | MS | Reach of the descriptions | Yes |
| FA24 | Who is a technician for assigning | **An active staff member with an active login and a hospital-wide Maintenance Technician role (a Biomedical Engineer for a biomedical request).** A person on notice still counts. | Facilities manager | The assign picker | No |
| FA25 | Who sees the asset page | **The facilities manager, the biomedical engineer and the medical superintendent see every asset; the radiology desk only assets linked to a radiology machine; each asset's request history only to those who may read requests.** | MS | The radiology desk's view | No |
| FA26 | Staffing of the new roles | **The same person should not hold both the facilities manager and the biomedical engineer role:** each manages one kind, the server refuses the other. IT gives Facilities Manager, Maintenance Technician and Biomedical Engineer hospital-wide. | IT, HR manager | Who does what | Yes |
| FA27 | A PM result of "Needs repair" | **Opens no breakdown by itself;** the engineer logs one from the asset (the screen offers **Log breakdown**). | Biomedical engineer | Whether a failed PM stops the device | No |

Also found while building, with the behaviour today (not part of the twenty-seven):

- **Overdue is judged on read, and the job is a second net.** The lists and the request page decide "overdue" from the same rule as the job, so they are right even when the job is late; the job (**Escalate late maintenance requests**, every 15 minutes) writes each escalation once, and an escalation stays in the request's history after it is answered. Strictly more than the limit has passed: at exactly the minute it is still in time.
- **A priority changed at assignment keeps the raise instant.** The clocks run from when the request was raised; the limits used are those in force at the raise for the priority the request has now.
- **The first Not fixed goes back to the same technician,** the reopen count goes up and the earlier Work done is kept in the history.
- **The 15-minute job only matters if the worker runs** (`npm run dev:worker`). Without it the Escalated and Critical maintenance lists still show what is overdue, but no escalation rows are written until it next runs.
- **A limit change is refused if a request is being raised at that instant;** try again a moment later.
- **A radiology booking racing a breakdown** either lands first (and is listed to move) or is refused.
- **Nothing here records patients.** The facilities tables hold no patient link; the screens say not to write patient names in a place or description, and the system cannot check it.
- **Hospital decisions that follow from the data:** the real asset list and its serial numbers, each asset's PM and calibration intervals, the real contracts, the people in the three new roles, and the unit a ward's sign-off nurse is granted.

---

## 11R. Housekeeping area schedules, biomedical waste, licences and statutory duties (slice 33)

Area cleaning schedules with rounds, inspection and extra cleaning, the cleaning compliance report, biomedical waste bags with their handover to the authorised operator and the waste reports, licences with renewals and alerts, statutory duties and the statutory calendar are built with the defaults below (the workflows document's **Facilities** rows **Housekeeping**, **Biomedical waste** and **Licences and statutory calendar**; [decision 0037](../decisions/0037-housekeeping-waste-licences.md)). FB1 to FB24 are the twenty-four questions the spec listed; FB25 onward were found while building and testing. **This completes the Facilities section.** The president's red flags and the 9:00 digest belong to Quality and governance and are not built: until then an expired licence or an overdue duty shows only on the lists named below. "Before first patient" is a recommendation: rules the hospital must be able to defend at an inspection (the waste colours, the storage limit, the licence list and who owns each) are marked Yes.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| FB1 | Risk levels, and how often each area is cleaned | **High, Moderate and Low are labels only.** Each area's slots (the times and days) are set by the housekeeping supervisor; nothing in the system makes a High area be cleaned more often. | Infection control committee, MS | The schedule of every area | Yes |
| FB2 | Round windows and how early a round may be done | **Routine 60 minutes, deep cleaning 240; a round may be marked done from 30 minutes before it is due;** after its window it can still be done and reads **Done late**. A window is 15 to 720 minutes and is set on each slot. | Infection control committee, housekeeping supervisor | When a round counts as late | No |
| FB3 | When a new or changed slot starts | **The next day.** A slot added, changed or made active again today makes its rounds from tomorrow; rounds already made keep their times. | Housekeeping supervisor | Whether a change can apply the same day | No |
| FB4 | Is inspection of a done round required | **Optional.** A round nobody inspects stays **Done**. A **Fail** makes a redo round due at once with a 60-minute window. | Infection control committee, MS | Whether every round needs a second look | No |
| FB5 | Extra cleaning windows | **Urgent 30 minutes, Normal 2 hours.** | Housekeeping supervisor, nursing superintendent | When an extra cleaning reads Late | No |
| FB6 | The waste colour categories | **Yellow, Red, White (translucent) for sharps, Blue for glassware and metallic implants,** each with its contents shown. The in-charge must confirm the list against the rules in force and the hospital's authorisation. A change is a software change. | Biomedical waste in-charge, MS | What the reports and returns are cut by | Yes |
| FB7 | Weight and bag limits per entry | **1 to 999 bags and 1 g to 200 kg per entry, entered in kilograms with up to 3 decimals** and stored in grams. | Biomedical waste in-charge | The largest entry that can be recorded | No |
| FB8 | Back-dating a waste entry | **Today, or yesterday until 10:00** (the database allows today and yesterday; the 10:00 cut is the application's rule). Never a later day. | Biomedical waste in-charge | Late recording after a collection | No |
| FB9 | A barcode label for each bag | **Not built.** An entry is one collection of one colour for one unit, not one bag. | Biomedical waste in-charge, MS | Tracing a single bag | No |
| FB10 | Who is the waste in-charge | **A role (Biomedical waste in-charge) granted by HR or IT to the person the hospital names;** no designation suggests it. It records for any unit, corrects any entry and keeps the operators and the handover. Give it to one or two people, hospital-wide. | MS, HR manager | Who hands the waste over | Yes |
| FB11 | The storage limit | **48 hours after recording:** a waiting entry older than 48 hours (exactly 48 hours is not flagged) shows **Over 48 hours** and counts beside **Waste handover**. The in-charge confirms it against the rules in force. | Biomedical waste in-charge, MS | When a waiting bag is flagged | Yes |
| FB12 | The operator's weight difference | **Over 5% between our weight and the operator's weight is flagged** on the handover and in the log; it blocks nothing. The operator's weight is added once. | Biomedical waste in-charge, MS | Which handovers are flagged | No |
| FB13 | A handover to an operator whose authorisation has ended | **Refused** (the last day of the authorisation counts as valid), and to an inactive operator. | Biomedical waste in-charge, MS | Whether waste can leave to an expired operator | Yes |
| FB14 | Who may own a licence or duty | **A staff member on duty with a live login holding `facilities.compliance.work` ("Act on the licences and statutory duties you own...") or `facilities.licence.manage` ("Add and edit licences and statutory duties..."), hospital-wide.** The administration head, the facilities manager and the biomedical engineer qualify. Someone who has left cannot be named. | Administration head, MS | Who is picked as owner | Yes |
| FB15 | Renewal lead time | **90 days for a licence (15 to 365, set on each licence); 30 days for a duty (7 to 180).** | Administration head | When "Renewal due" and "Due soon" show | Yes |
| FB16 | Alert thresholds | **For a licence term: the lead time, 30 days, 7 days and the day it expires. For a duty: the lead time and when it is overdue.** Only thresholds within the lead time (30 days only when the lead time is over 30). | Administration head, MS | When an alert row is written | No |
| FB17 | An expired licence | **It stays expired until a new term is recorded and is listed for the administration head (Licences, tab Expired; Licence alerts) and the medical superintendent (Expired licences).** The president's red flags wait for the digest (Quality and governance). | MS, president's office | Who sees it, and when | Yes |
| FB18 | Scans of licences | **Not uploaded.** A licence records **where the paper original is filed** ("Filed at"). Each upload would be a new attack surface and needs the storage and retention decisions (like FA9). | MS, IT | Reading the document on screen | No |
| FB19 | The next due date of a duty | **Per duty, one of two modes: From the date done (the date done plus the frequency) or Fixed dates (the due date plus the frequency, whenever it was done).** Set when the duty is added. | Administration head | Statutory returns on fixed dates | Yes |
| FB20 | Who changes owners and surrenders licences | **The administration head** (the licence manage permission). The owner (or the administration head) acts on their own licence: renewal, term, record done. | MS | Who can end a licence | Yes |
| FB21 | Messages for alerts | **None.** Alerts show on **Licence alerts**, **My licences and duties**, **Expired licences** and as counts on the menu; no SMS or email exists. Late rounds and waiting bags are counts and lists too. | MS, IT | Whether anyone is told without opening a screen | Yes |
| FB22 | Who may ask for an extra cleaning | **The ward, emergency and OT nurses of the unit, and the housekeeping supervisor.** The OPD nurse and other roles do not. | Nursing superintendent | Who can call housekeeping | No |
| FB23 | Who records waste | **Nurses (ward, emergency, OT) and housekeeping of the unit, and the in-charge for any unit.** A correction needs the right to record for that unit. | Nursing superintendent, waste in-charge | Who can enter bags | No |
| FB24 | A cleaning compliance target | **None set.** The report shows the share of rounds done on time, and the sum of due, late, missed, inspected and failed. | MS, infection control committee | Whether a unit is marked above or below a target | No |

Also found while building, with the behaviour today (FB25 onward; each needs an owner for the answer):

| # | Question | Default today | Who decides | Before first patient |
|---|---|---|---|---|
| FB25 | A waste entry with the wrong unit or date | **It cannot be corrected:** a correction changes the colour, the bags and the weight only, and keeps the unit, the date and the recorded time (so the 48-hour clock never restarts). The in-charge hands it over as it is. | Biomedical waste in-charge | Yes |
| FB26 | Who reads the handover log | **A hospital-wide waste read** (the in-charge, the nursing superintendent, the administration head); a unit-only holder reads the daily and monthly reports for their units but not the log, which lists every unit. | MS | No |
| FB27 | A licence or duty owner who leaves | **They keep it until the administration head names someone else;** nothing reassigns it and nobody is told. | Administration head, HR manager | Yes |
| FB28 | A licence added inside its lead time | **No "Renewal due" alert row is written** for a threshold that had already passed when it was added (the flag shows on screen); **Expired** and **Overdue** are always written. | Administration head | No |
| FB29 | A licence whose next period starts after a gap | **Only a period with no later period raises alerts:** a period that is followed by a later one (even after a gap of days) raises none, so the gap is not alerted, and the Expired flag on screen is judged on the day. | Administration head | No |
| FB30 | Surrendering a licence with a renewal open | **The renewal is abandoned first** with the reason "The licence was surrendered". A surrendered licence takes nothing more and leaves every alert list. | Administration head | No |
| FB31 | A supervisor who cleans a round | **Cannot inspect it** (service and database). One supervisor cannot inspect their own rounds; the hospital needs a second person with the cleaning manage permission, hospital-wide. | Housekeeping supervisor, MS | Yes |
| FB32 | A round the nightly job has not closed | **A round of an earlier day that is still due can be marked done** and reads Done late; a night the job missed makes no rounds for that day (the alarm on **Background jobs** still fires). | MS, IT | No |
| FB33 | A failed inspection in an area made inactive | **The Fail is recorded and no redo round is made** (an inactive area takes no new round). | Housekeeping supervisor | No |
| FB34 | Bags left out of a handover | **A handover takes every waiting entry recorded before it starts, except those left out with a reason;** the reason is kept but not shown on the handover. | Biomedical waste in-charge | No |
| FB35 | Statutory calendar | **Shows each licence's valid-until and renewal reminder and each duty's next due date,** not later repeats of a duty; at most 12 months. | Administration head | No |
| FB36 | Where the unit-only grants stop | **Cleaning manage, waste handover, the handover log and every licence permission count only when held hospital-wide;** a unit-only grant of them gives nothing. | MS, IT | Yes |

Also found while building, with the behaviour today (not numbered):

- **The jobs need the worker.** **Make today's cleaning rounds** (00:05) and **Raise licence and statutory duty alerts** (00:20) run only while `npm run dev:worker` (or the worker in production) runs. Without it no round is made or marked Missed and no alert row is written; the lists and the flags still work out lateness and expiry when they are read.
- **Nobody is messaged** about a late or missed round, a waiting or old bag, an operator whose authorisation ends, a licence alert or an overdue duty (FB21).
- **No patient data.** The cleaning, waste and licence tables hold no patient link; the screens say not to write patient names in the reason of an extra cleaning, and the system cannot check it.
- **Hospital decisions that follow from the data:** the real list of areas and their slots, the operators and their authorisation numbers, the licences and their owners, the statutory duties and their frequencies, the people in the three new roles, and which unit each nurse and housekeeping staff member is granted.

## 11S. Incident reporting and the alert engine (slice 34)

Incident reporting (any member of staff reports, the quality team grades, the investigator records findings, actions get owners, the quality team closes with a note the reporter reads) and the alert engine (an alert with recipients level by level, a job every 5 minutes that moves an unacknowledged alert up a level, the bell, **My alerts**, the acknowledgement times and their settings) are built with the defaults below (the workflows document's **Quality and governance** rows **Incident reporting** and **Alerts**; [decision 0038](../decisions/0038-incidents-alerts.md)). Three kinds of alert use the engine: a serious incident, a lab critical value and a radiology critical finding. QG1 to QG20 are the twenty questions the spec listed; QG21 onward were found while building and testing. **Nothing is sent by email or SMS** (QG17): an alert shows in the portal only. "Before first patient" is a recommendation: rules the hospital must be able to defend (who sees an incident, who is told of a critical value and in how many minutes, legal standing) are marked Yes.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| QG1 | Anonymous incident reports | **Not offered.** Every report is named and kept confidential (QG5). True anonymity needs a patient-facing address with no staff login (the plan's open decision, X7), because the audit trail records who wrote the row. Cost: staff who fear blame may report less. | MS, quality head | Whether staff can report without a name | No |
| QG2 | The incident categories | **Fifteen:** Patient fall; Medication error; Patient identification; Pressure injury; Needle-stick or sharps injury; Equipment failure; Infection; Violence or aggression; Procedure or surgery; Blood transfusion; Diet; Documentation; Security or property; Fire or safety; Other. A change is a software change. | Quality head, MS | What the incident lists and later reports are cut by | Yes |
| QG3 | The contributing factors | **Ten:** Communication; Training or competence; Staffing or workload; Policy or procedure; Equipment; Environment; Patient factors; Medication supply or labelling; Documentation; Other. At least one is chosen when findings are recorded. | Quality head | What the findings are classed by | No |
| QG4 | What is a serious incident | **Harm Severe or Death, as the reporter reports it or the quality team grades it.** No list of sentinel events is used. A serious incident alerts the medical superintendent and the quality team. | MS, quality head | Which incidents raise an alert | Yes |
| QG5 | Who sees an incident | **Quality team and medical superintendent: everything, with the reporter's name. The investigator: everything except the reporter ("Confidential"). An action's owner: the incident's number, kind, unit and status and their own actions. The reporter: their own report, its status and the closure note once closed. Heads of department and the nursing superintendent: only as the named investigator or owner.** Anyone else gets "not found". | MS, quality head | Who can read a confidential report | Yes |
| QG6 | Separation of duties | **The reporter never grades, investigates, records findings on, declines or closes their own report; the person who investigated it does not close it.** The service and the database both refuse. Cost: a quality team of one cannot close an incident that person investigated; a second member of the quality team is needed. | MS, quality head | Whether one person can run an incident alone | Yes |
| QG7 | Late reports | **Up to 90 days after the event** (exactly 90 times 24 hours is allowed; the event cannot be in the future). | Quality head | How old an event may be reported | No |
| QG8 | The investigation due date | **7 days after grading for a serious incident, 30 days otherwise;** the quality team may choose any date from today to 90 days ahead. An investigation is overdue the day after its due date. | Quality head, MS | When an investigation reads overdue | No |
| QG9 | Feedback to the reporter | **The closure note only,** written by the quality team without names. The reporter does not see the grading, the investigator, the findings or the actions. | Quality head | What a reporter learns | No |
| QG10 | The escalation chain | **The named person (the ordering doctor), then the heads of the doctor's department, then the medical superintendent.** There is no level above the medical superintendent until a president or director role exists (the digest slice). A serious incident has one level: the medical superintendent and the quality team. | MS | Who is told when nobody acknowledges | Yes |
| QG11 | Minutes to acknowledge | **Lab critical value and radiology critical finding: 30 minutes at level 1, 15 at level 2, no deadline at level 3 (shown Overdue 15 minutes after it starts). Serious incident: 30 minutes.** The medical superintendent changes the minutes on **Alert times** (QG13, QG27). | MS, lab and radiology heads | How long a person has before the next level is told | Yes |
| QG12 | Nobody to tell | **A level with no recipient is skipped at once** (an event "Level skipped: nobody to tell"). An alert with nobody at any level stays open and shows "Nobody to tell" on **All alerts**. | MS | What happens when a role has no holder | No |
| QG13 | A changed acknowledgement time | **It applies to levels that start after the change;** an open alert keeps the deadline it already has. Each change is a dated version with a reason and the name of the person who made it; nothing is overwritten. | MS | Whether a change reaches alerts already open | No |
| QG14 | Who acknowledges | **Any person the alert has reached so far, at any level** (a person told at level 1 can still acknowledge at level 3). Acknowledging stops escalation. It does **not** close the lab or radiology entry: the entry stays open until the ordering doctor acknowledges it there or the lab or radiology staff record who was told, and that settles the alert. Seeing every alert (`alerts.read_all`) gives no right to acknowledge. | MS, lab and radiology heads | Who can stop an escalation | No |
| QG15 | Critical values opened before this slice | **No alert is made for them** (no backfill); closing one still works. | MS | Whether old open entries escalate | No |
| QG16 | The line on the report form | **"Your name is kept confidential: only the quality team and the medical superintendent see it. An incident report is about an event. A complaint about a colleague's conduct goes to HR, not here."** | Quality head, HR manager | What staff are told when they report | No |
| QG17 | Channels | **Portal only** (the bell and **My alerts**). The channel is recorded as PORTAL so email and SMS can be added; both wait for a mail server and the hospital's DLT registration. | MS, IT | Whether anyone is told without opening a screen | Yes |
| QG18 | How often the job runs | **Every 5 minutes,** so an escalation can come up to 5 minutes after its deadline. It runs only while the worker runs. | MS, IT | How exact a deadline is | No |
| QG19 | Retention | **Incidents and alerts are kept; nothing is deleted** (no delete right on any of the tables). | MS, hospital legal | How long a confidential report is held | Yes |
| QG20 | Legal standing of an incident report | **Not decided.** Whether a report is privileged or can be asked for in a case is a legal question; the system treats it as confidential, not as privileged. | Hospital legal, MS | Whether staff should write freely | Yes |

Also found while building, with the behaviour today (QG21 onward; each needs an owner for the answer):

| # | Question | Default today | Who decides | Before first patient |
|---|---|---|---|---|
| QG21 | The reporter as the owner of an action | **Allowed.** Refusing only the reporter would tell an investigator, who must not know, who reported. A reporter who owns an action sees it as an action and may mark it done; the investigator sees the owner's name as for any owner. The reporter is still refused as the **investigator**. | Quality head | No |
| QG22 | Who sees the patient on an incident | **A UHID typed on the form is looked up; the patient is stored when it exists and shown to the quality team and the investigator (opening it writes an access entry).** The reporter's answer never says whether the UHID exists or whose it is, and a UHID of the wrong shape is kept as typed. A holder of `quality.incident.manage` without `quality.incident.read` also sees everything (so the quality team holds both). After a patient merge the incident stays on the record the UHID led to. | MS, quality head, hospital legal | Yes |
| QG23 | Who counts as told at a level | **A named person is told while on the staff list with an active login. A role holder is told with a live grant of the role (hospital-wide, or for the alert's unit), on the staff list, with an active login; a head of department also needs a current verified professional registration and a staff record in the alert's department.** A person told at an earlier level is not asked again. A level that adds nobody new (the ordering doctor is the only head of the department) is skipped at once, so the medical superintendent is told at the first deadline. | MS, HR manager | Yes |
| QG24 | What "minutes to acknowledge" measures | **From the time the alert was raised to the acknowledgement,** not from the start of the level it was acknowledged at. The report shows the median and the 90th percentile in minutes. | MS | No |
| QG25 | The top level | **It has no deadline.** The alert stays open at level 3, shows **Overdue** 15 minutes after it started and is never moved. It shows Overdue on **All alerts** and on the medical superintendent's **My alerts**; nothing else is done. | MS | Yes |
| QG26 | Where the Open button goes | **A critical value or finding opens the Critical values page for a person who holds a critical-value permission, and the outpatient visit for the ordering doctor when the entry belongs to an outpatient visit and the doctor may open visits.** A doctor who was told of an emergency or inpatient result has **no Open button**: only the visit page has the result card with its own Acknowledge, so that doctor acknowledges on the alert and finds the patient through the chart or the emergency board. | MS, lab and radiology heads | Yes |
| QG27 | The range of the acknowledgement times | **5 to 1440 minutes, in steps of 5,** for a level that has a deadline; the top level of a critical value cannot be changed. Only the medical superintendent changes them. | MS | No |
| QG28 | A serious incident graded down | **The alert is not cancelled and the incident stays serious:** a person acknowledges it. A grading that makes an incident serious raises one alert unless one was already raised. | Quality head, MS | No |

Also found while building, with the behaviour today (not numbered):

- **The job needs the worker.** **Escalate alerts nobody acknowledged** (every 5 minutes) runs only while `npm run dev:worker` (or the worker in production) runs. Without it no alert moves up; the lists and the Overdue badge still work out lateness when they are read.
- **Nobody is messaged** about a critical value, a serious incident, an escalation or an overdue incident or action (QG17).
- **Other modules' alert lists stay as they are.** Maintenance escalations, licence and duty alerts, HR renewals, early-warning scores and the missed-job alarm are not in the engine yet.
- **The report role cannot read incidents or alerts.** The report database role is not given the incident or alert tables' reporter, patient or free-text columns, and the audit rows of the incident number counter are left out of its view, so a report cannot tell who reported an incident.
- **Hospital decisions that follow from the data:** who is in the quality team (at least two, QG6), who holds head of department in each department (a department with none skips level 2), the incident categories (QG2), and the legal view (QG20).

## 11T. Feedback and complaints (slice 35)

Feedback and complaints (a QR slip printed at the end of an OPD visit and at discharge, a patient page on its own server, a paper form entered by staff, complaints from the form, from a low score and recorded by staff, routed to the head of department with a reply due date and an alert, reply and close, and the scores by department and doctor) are built with the defaults below (the workflows document's **Quality and governance** row **Feedback and complaints**; [decision 0039](../decisions/0039-feedback-complaints.md)). FC1 to FC24 came with the spec; FC25 onward were found while building. Every default can be changed; a change to the questions, the categories or the windows is a software change. Nothing is sent to a patient or a staff member by SMS or email: the slip and the paper form are the only channels (FC21).

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| FC1 | Which OPD visits get a slip | **A completed visit, for 7 days after its service date.** A visit that is not completed, or older than that, gets no slip and no paper form. | MS, quality head | Who is asked for feedback | Yes |
| FC2 | Which stays get a slip | **A stay that ended as discharged, LAMA or referred, for 7 days after it ended.** Never after a death or an absconding. | MS, quality head, hospital legal | Whether a family is asked after a death | Yes |
| FC3 | One answer per visit or stay | **Yes.** A visit or stay with an answer (online or on paper) gets no new slip and no paper form (409). Printing a slip again makes the earlier slip stop working. | Quality head | Whether one visit can be rated twice | No |
| FC4 | How long a slip works | **14 days from printing, and once.** The link is used up when it is answered. | Quality head | How long a printed slip can be kept | No |
| FC5 | What the slip shows | **The name GEIMS, "How was your visit?" or "How was your stay?", the department, the date, the QR code and its address, and the words "This link works once, until <date>."** No name, UHID or doctor, so a slip lost in a waiting room tells nobody who the patient is. | Quality head, hospital legal | Whether a slip can identify the patient | Yes |
| FC6 | Limits on the patient page | **At most 30 requests and 5 submits from one client in 10 minutes, and 600 requests a minute from everyone together.** A client is an IPv4 address or an IPv6 /64 block. The counts are kept in the server's memory only (FC29). | IT | How hard guessing and flooding are slowed | Yes |
| FC7 | Questions asked | **Overall (required, 1 to 5) and optional 1 to 5 scores. Visit: Doctor's care, Waiting time, Front desk and billing, Cleanliness. Stay: Doctor's care, Nursing care, Food, Cleanliness, Billing and discharge.** A comment (1000 characters), "I want to make a complaint" with its text, and "May we contact you about this?". A change is a software change. | Quality head, MS, clinical heads | What the reports can be cut by | Yes |
| FC8 | What counts as a low score | **Overall 1 or 2.** | Quality head | Which answers open a complaint | Yes |
| FC9 | Does a low score open a complaint | **Yes, with the source "Low score".** Its text is the comment, or "No comment was given". A ticked complaint box opens one with the source "Patient's form". One answer opens at most one complaint. A paper form follows the same rules. | Quality head, MS | How many complaints the heads get | Yes |
| FC10 | The complaint categories | **Eight:** Doctor; Nursing; Waiting; Billing; Cleanliness; Food; Staff behaviour; Other. A complaint from the patient page has the category Other. | Quality head | What the complaint lists and reports are cut by | No |
| FC11 | The reply due date | **7 days after the date received** (a due date of today is not overdue; it turns overdue the next day, Indian dates). | Quality head, MS | When a complaint reads **Overdue** | Yes |
| FC12 | Closing without contact | **Allowed when the patient did not want contact:** the head of the department closes from Open with a note, with no reply. A complaint that wanted contact needs the reply first. | Quality head | Whether a patient who asked for no call is called | No |
| FC13 | Changing the due date | **Quality team only** (`quality.complaint.manage`), with a reason, from the received date to at most 30 days after it. Reassigning and withdrawing are also for the quality team only. | Quality head, MS | Who can move a deadline | No |
| FC14 | Who is alerted | **The heads of the complaint's department, with 24 hours (1440 minutes) to acknowledge, then the medical superintendent and the quality team with no deadline.** A department with no head goes straight to the second level. The alert settles when the complaint is closed or withdrawn; reassigning cancels it and tells the new department. The medical superintendent can change the minutes on **Alert times**. | MS, quality head | Who hears of a complaint | Yes |
| FC15 | The range of the reports | **At most 366 days;** the default shown is the last 30 days. | Quality head | How far back a report looks | No |
| FC16 | The smallest count for a doctor's score | **5 answers.** A doctor with fewer shows "Fewer than 5 answers" and no figure. | MS, clinical heads | Whether a score can be read as fair | Yes |
| FC17 | Doctors seeing their own scores | **Not yet.** A doctor sees no score; a head of department sees the scores and comments of their own department only. | MS, clinical heads | Whether doctors may see how they are rated | No |
| FC18 | The patient's identity | **Hidden in the comments list and the reports; shown on a complaint to those who read or handle it** (the quality team, the medical superintendent, the head of the complaint's department). The patient's phone shows only when contact was wanted. | MS, hospital legal | Who can tell who complained | Yes |
| FC19 | How long feedback and complaints are kept | **For ever:** nothing is deleted, and no login has a delete right. The hospital sets a period. | Hospital legal, MS | How long personal words are held | Yes |
| FC20 | The language of the patient page | **English only** until the hospital supplies checked Hindi wording. The page and the server accept Hindi text in the comment (the body limit is sized for it). | MS, quality head | Who can answer without help | Yes |
| FC21 | SMS links | **Not built.** There is no DLT registration yet, so a link reaches a patient only on a printed slip. | MS, IT | Whether a patient is messaged after the visit | Yes |
| FC22 | The patient page's hostname and certificate | **A separate hostname with its own certificate, behind the reverse proxy,** with no route from it to the staff API (the plan's rule for pages patients reach). In development: the page on port 5175 and its server on 4200. | IT | Whether the page can be reached from outside | Yes |
| FC23 | A complaint about a named staff member's conduct | **Recorded here with the category Staff behaviour; any HR action stays outside the system.** | MS, HR manager | Who looks into conduct | No |
| FC24 | Anonymous complaints from visitors | **Recorded without a patient** (the patient is optional; a complaint recorded by staff needs only a department and the words). | Quality head | Whether a visitor's complaint is kept | No |

Also found while building, with the behaviour today (FC25 onward; each needs an owner for the answer):

| # | Question | Default today | Who decides | Before first patient |
|---|---|---|---|---|
| FC25 | Two number forms | **A complaint recorded by staff or from a paper form is numbered CP-<financial year>-000001; one the patient page made is numbered CP-<financial year>-P000001.** The patient page has its own counter so that the patient login can never hold up the staff numbering. A complaint is found by either number. | Quality head, IT | No |
| FC26 | The OPD coordinator and the slip | **The OPD coordinator has no slip or paper-form button.** The slip lives on the visit page, which the coordinator cannot open; the role may still record a complaint. Giving the coordinator the visit page, or a button on the queue, is a decision. | OPD head | No |
| FC27 | The date on a paper form | **Today, or back to the day of the visit or the day the stay ended** (never before the service, never in the future). Because a paper form is accepted only for 7 days after the service, the 30-day limit never applies to a paper form. A complaint recorded by staff may be dated back 30 days. | Quality head | No |
| FC28 | A recorded complaint and its visit | **A complaint recorded by staff is not linked to a visit or stay,** although the patient is, when a UHID is typed. The screen offers no way to pick a visit. A complaint from a form or a low score is linked to its visit or stay. | Quality head | No |
| FC29 | Limits reset when the patient server restarts | **They are in memory only.** A restart forgets every count; with several copies of the server each has its own. Cost: guessing is slowed, not stopped, and the real defence is the length and randomness of the token. Many client addresses together can still use up the shared 600 a minute. | IT | No |
| FC30 | The patient's phone | **Shown only to a reader or handler of the complaint, and only when contact was wanted.** A recorder who may not read patients does not get the phone of the UHID they typed back; the name and UHID stay. | MS, hospital legal | Yes |
| FC31 | How much a complaint must say | **A ticked complaint on the patient page: at least 10 characters. A low score: any comment, or the standard words. A recorded complaint: 10 to 2000 characters.** | Quality head | No |
| FC32 | A delay before the heads of department are told of a patient-page complaint | **Up to 5 minutes, and only while the worker runs.** The complaint is written by the database function the patient page calls; the job **Alert heads of department to new complaints** (every 5 minutes) raises its alert. A complaint recorded by staff or from a paper form alerts at once. | IT | Yes |
| FC33 | The slip a screen cannot show again | **A slip's address is shown once, when it is printed.** The system keeps only a fingerprint of it, so a refresh or a repeated request cannot print the same slip again; the next press prints a new slip and the earlier one stops working. | Quality head | No |

Also found while building (not numbered):

- **The patient page is the one part of the system anyone on the internet can reach.** It has its own database login, `his_patient`, which can run two functions and read no table; it keeps no cookie and no secret of the staff system. The IT team creates the login by running `npm run db:bootstrap` once (it needs the PostgreSQL superuser), and again after this slice for the restriction on advisory locks and large objects (see the technical handover).
- **The job needs the worker.** Without it a patient-page complaint is made but its heads are not told, and no complaint alert moves up.
- **A stay that ended on an earlier day has no way in for its slip or paper form.** The admission desk and ward nurses reach a stay's **Feedback** card from the **Discharges** board, which lists only the patients who left today. A form brought back two days later, still inside the 7 days, cannot be entered from there. A search of the stays that ended in the last 7 days on that board would close the gap; until then, slips for stays are printed on the day of discharge.
- **Nobody is messaged.** A complaint, a reply or a close sends nothing to the patient or the staff. The reply is recorded in the system after the staff member has phoned, written or met the patient.
- **A reply to the patient is not sent by the system.** The head records how they replied (by phone, in person, by letter, by email, or could not be reached) and what was said.
- **The report role cannot read these tables.** The four new tables and the two complaint number series are left out of the report role's views.
- **Hospital decisions that follow from the data:** who is head of department in each department (a department with none sends its complaints to the medical superintendent and the quality team), a quality team of at least two for reassigning and withdrawing, who prints slips at the front desk and the ward, and the printed wording (FC5).

## 11U. The president's red flags, frozen daily numbers and the 9:00 digest (slice 36)

The president's red flags, the daily numbers frozen after midnight and the digest built at 9:00 (the workflows document's **Quality and governance** row **Daily digest**; [decision 0040](../decisions/0040-red-flags-digest.md); the user guide's [Red flags, daily numbers and the 9:00 digest](../user-guide/red-flags-and-digest.md)) are built with the defaults below. RF1 to RF9 came with the spec; RF10 onward were found while building. The medical superintendent can change any red flag's threshold, level, owner and on or off on **Red-flag rules** without a software change; everything else here is a software change. **Nobody is sent the digest by email or SMS**: it is read in the system (RF8).

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| RF1 | The twelve starting red flags, their thresholds, levels and owners | **Death and LAMA reviews past their limit** (7 days, High, quality team); **Incident investigations and actions overdue** (0 days past due, High, quality team); **Complaints not replied to in time** (0 days, Medium, quality team); **Licences expired** (0 days, High, administration head); **Statutory duties overdue** (0 days, Medium, administration head); **Biomedical waste stored too long** (48 hours, High, waste in-charge); **Clinical staff with an expired registration** (0 days, High, HR manager); **Cash days not closed or not matched** (1 day, Medium, billing head); **Work done and not billed** (2 days, Medium, billing head); **OPD visits left open** (1 day, Low, OPD coordinator); **Alerts nobody acknowledged at the last level** (2 hours, High, medical superintendent); **Required daily jobs not done on time** (0 hours, High, IT administrator). The plan asks for few red flags at the start. | MS, quality head, each owner's head | What the president is told, how loudly and who is asked about it | Yes |
| RF2 | The fifteen daily numbers and the three derived figures | **Fifteen:** OPD visits, new patients registered, emergency arrivals, emergency patients admitted, admissions, admissions from OPD, discharges, deaths, left against medical advice, beds occupied at midnight, beds in service at midnight, surgeries done, lab tests reported, radiology studies reported, collections. **Derived (provisional, tenths of a percent):** OPD to inpatient conversion (admissions from OPD over OPD visits), emergency conversion (emergency patients admitted over emergency arrivals) and bed occupancy (beds occupied over beds in service). Provisional until the hospital signs a KPI dictionary (the monthly MIS, the next slice). | MS, president, quality head | What the president reads as "the numbers", and the monthly pack | No |
| RF3 | When the numbers are frozen and the digest is built | **Numbers frozen at 00:30 for the day before (due by 08:00); the digest built at 09:00 (due by 09:15).** A digest built after 09:15 says "Built late". The census runs at 00:05 and the freeze uses it for the bed counts. | MS, IT | When the president reads it | No |
| RF4 | Shadow before the president | **Every digest is built for the medical superintendent only (shadow) until the medical superintendent sets a date.** The plan suggests two weeks. A digest keeps the audience it was built with. **Going back to shadow is not supported**: the date must be today or later. | MS | When the president first reads it | Yes |
| RF5 | How far back a recount looks for restatements | **7 days.** After freezing yesterday the job counts the 7 dates before it again; a difference from the frozen number (and from the latest restatement of it) is shown on the next digest. A record entered later than 7 days after its date restates nothing. | MS, quality head | Whether a very late entry shows | No |
| RF6 | Two-step login for the president | **Required** (a code from an authenticator app at the first sign-in). The digest holds no patient data, but the account sees every department's position. | IT, MS, president | Who may log in as the president | Yes |
| RF7 | Patient identity in the digest | **None.** A red flag names a record by its number (incident, complaint, licence, staff number), says what and where, and never carries a patient's name, UHID, phone or diagnosis; an alert is listed by its kind, never its title. The president role holds no patient permission. | MS, hospital legal | Whether the digest can be read by someone who may not read patients | Yes |
| RF8 | Delivery | **In the system only** (the bell alert "Yesterday's digest is ready", **Today's digest**, **Print**). No email or SMS until a mail server and DLT registration exist. | MS, IT | Whether the president is told away from the screen | No |
| RF9 | Who besides the president receives the digest | **The medical superintendent, in shadow and live.** The quality team, the owners and the heads of department do not see the digest; the quality team sees **Red flags now** and **Red-flag rules**. | MS | Who else reads the president's page | No |

Also found while building (RF10 onward; each needs an owner for the answer):

| # | Question | Default today | Who decides | Before first patient |
|---|---|---|---|---|
| RF10 | Cash day closes "with a difference" | **Every close that has a difference in cash, UPI or card shows for 7 days.** The spec said "an unexplained difference", but a database check already requires a reason for every difference, so "unexplained" cannot occur. A close with a difference stops showing 7 days after its day. | Billing head, MS | No |
| RF11 | When a death or LAMA review counts as queued | **From the event date** (the review opens in the event's own transaction). Only reviews of deaths and LAMA, not referrals. The threshold is 7 days, so a review shows from 8 days after the death or the departure. | MS, quality head | No |
| RF12 | Expired registrations: staff on notice | **Staff who are on notice are included,** because they still work; the flag counts people with an active login and a live grant of a role that needs a registration, whose verified registration ended and was not renewed. | HR manager, MS | No |
| RF13 | What the count of a grouped red flag is | **Not billed and OPD visits left open count records, one line per department** (so the count can be larger than the number of lines); **biomedical waste counts units**, one line per unit. At most 50 lines are kept; the card says "Showing the first 50 of N". | MS | No |
| RF14 | Collections | **Receipts (deposits included) minus refunds paid, in paise, by hospital date; the number can be negative** and is never blank. | Billing head, MS | No |
| RF15 | Admissions | **By the start time of the admission, cancelled admissions left out.** Referred and absconding stays are not counted as discharges, deaths or LAMA. | MS, medical records | No |
| RF16 | Beds in service | **Every bed in the latest finished census of the date except those blocked;** blank until the census of that date has run (bed occupancy is then blank too). | Nursing superintendent, MS | No |
| RF17 | The owner shown on an overdue complaint | **A head of the complaint's department (the lowest employee number).** This is a second copy of the alert engine's head-of-department rule; if the hospital changes who is alerted (FC14), both places change. A department with no head shows no owner. | Quality head, MS | No |
| RF18 | The demonstration's late emergency entry | **Seed only.** The downtime back-entry screen is not built, so the demonstration's restatement is made by entering a late emergency arrival through the emergency desk's own service; there is no screen yet for the desk to do it. | MS, emergency head | No |
| RF19 | Who may be a red flag's owner | **Any role, or any staff member who is working or serving notice.** A person who leaves stays named in older digests and cannot be chosen for a new version; a role owner is shown with up to three current holders. | MS | No |
| RF20 | A digest built long after its day | **A digest more than one day old when it is built (a long outage's catch-up) raises no bell alert,** though it is still built and kept. | MS, IT | No |

Also found while building (not numbered):

- **The jobs need the worker.** Without it the numbers are not frozen at 00:30 and the digest is not built at 9:00; the sweeper catches both up when the worker next starts, and the digest then says "Built late". **Background jobs** shows both jobs Overdue until then, and the red flag **Required daily jobs not done on time** reports them.
- **A frozen number is never corrected in place.** A wrong record found later appears as a **restatement** (the frozen number stays, the new one is shown beside it). The same holds for a digest and a rule version: only a new one replaces them.
- **A rule change takes effect at once,** for the next digest and **Red flags now**; digests already built keep the version they fired under.
- **Roles named as owners must exist and have holders.** A red flag owned by a role nobody holds shows the role with no names. Who holds each role (quality team, administration head, waste in-charge, HR manager, billing head, OPD coordinator, IT administrator) is a decision of the hospital.
- **No owner follow-up in the system.** The digest says who owns a red flag; asking the owner what is being done, and the answer, happen outside the system.
- **The report role** may read the frozen numbers and the restatements and nothing else of this slice.
- **Not built:** email or SMS delivery, a screen for the downtime back-entry of an emergency arrival, red flags beyond the twelve, and a browser (Playwright) journey. (The monthly MIS pack, the signed KPI dictionary and doctor scorecards are built: see 11V. Since slice 37 the digest's three derived figures show **Not signed** until their KPI is signed.)

---

## 11V. The monthly MIS: KPI dictionary, monthly pack, quality indicators and doctor scorecards (slice 37)

The monthly MIS (the workflows document's **Quality and governance** row **Monthly MIS**; [decision 0041](../decisions/0041-monthly-mis.md); the user guide's [The monthly MIS](../user-guide/monthly-mis.md)) is built with the defaults below. MM1 to MM17 came with the spec; MM18 onward were found while building. **No KPI shows a number until the medical superintendent has signed its definition**; the signing is on screen (**KPI dictionary**, then the **Inbox**), but the list of KPIs, what each counts and the formula version are in the software (`shared/src/kpi-rules.js`), so a new KPI or a different count is a request to the software team. **Nothing is sent by email, SMS or PDF**: the pack is read and printed from the screen.

| # | Question | Default today | Who decides | What it blocks | Before first patient |
|---|---|---|---|---|---|
| MM1 | The KPI list and every definition | **Provisional until the hospital's KPI companion document is supplied.** 42 KPIs: 13 Activity, 1 Finance and 18 Quality indicators in the monthly pack, and 10 on each doctor's scorecard; every one has formula version 1 and shows **Not signed** until signed. | MS, quality head | What the pack and the scorecards show | Yes |
| MM2 | Who signs a definition | **The medical superintendent alone signs; the quality team proposes;** nobody signs their own proposal. A steering committee could replace this. | MS | Who may make a KPI show a number | Yes |
| MM3 | The doctors' window before release | **3 days from the build.** The medical superintendent may release early with a reason (**Release now**). | MS | When the heads of department, the quality team and the president see the pack | No |
| MM4 | Open queries at release | **The release does not wait for open queries.** A doctor can no longer raise a query after the release. | MS | Whether a disputed number is explained before it is shared | No |
| MM5 | The smallest counts shown | **A department figure only with at least 3 doctors that month; a doctor's feedback average only from 5 answers** (FC16). Below that the figure is not stored. | MS, quality head | Whether a small department sees a department figure | Yes |
| MM6 | Readmission | **Any admission within 30 days of a previous stay's end, planned or not** (see also MM21). | MS, quality head | The readmission KPI | No |
| MM7 | Return to emergency | **Any arrival within 72 hours of an earlier arrival of the same patient; exactly 72 hours counts, and the earlier arrival may be in the month before.** | MS, emergency head | The return to emergency KPI | No |
| MM8 | Patient-days | **The beds occupied at the midnight census, added up over the month** (the denominator of the four per-1000 incident KPIs). | Nursing superintendent, quality head | The incident rates | No |
| MM9 | Mortality and LAMA rates | **Over all stays that ended in the month** (the end kind is not narrowed: referrals and absconding stay in the denominator). | MS, quality head | The two rates | No |
| MM10 | Lab and radiology turnaround | **Lab: from receipt of the sample in the lab to the first released version. Radiology: from the booking's finished time to the first released report** (the booked start only if there is no finished time). The first version only; an amended report does not count again. Both are medians in whole minutes. | Lab head, radiology head, MS | The two turnaround KPIs (left **Not signed** in the demo) | No |
| MM11 | OPD waiting | **A median, from the token being issued to the patient being called in,** over completed visits (see MM23). | OPD coordinator, MS | The waiting KPI | No |
| MM12 | "Critical value acknowledged in time" | **Acknowledged before the first level's due time,** for the critical-value alerts of lab and radiology raised in the month. | MS, lab head | The KPI | No |
| MM13 | Infection rates | **No data source:** nobody records infections yet, so the three infection KPIs show **No data source** and never a number, even when signed. Who records infections is X8. | MS, infection control | The three KPIs | No |
| MM14 | Who sees a pack | **A shadow pack is seen by the medical superintendent only; the quality team, the heads of department and the president see a pack after its release.** | MS | Who reads the monthly figures when | No |
| MM15 | The report role | **`his_report` reads the hospital's KPI values and the KPI definitions, never a scorecard, department figure, query or answer.** | MS, IT | What an outside report can read | No |
| MM16 | A pack that was never built | **A pack is never rebuilt, and a month the job missed entirely (the worker down for over a month) has no pack.** A later correction shows in the daily numbers' restatements, not in the pack. | MS, IT | Whether an old month can be recreated | No |
| MM17 | The digest's three derived figures | **They show a number only when their KPI (OPD to inpatient conversion, emergency conversion, bed occupancy) is signed;** until then the digest says **Not signed**. A digest built before slice 37 keeps its number, marked provisional. | MS | What the president reads | No |

Also found while building (MM18 onward; each needs an owner for the answer):

| # | Question | Default today | Who decides | Before first patient |
|---|---|---|---|---|
| MM18 | Incidents in the counts | **An incident reported in the month counts unless it was declined** (declined means not an incident or a duplicate). The category is the graded one when graded, else the one the reporter chose. | Quality head | No |
| MM19 | Reviews that are still open | **A death or LAMA review due in the month counts as due; one still open is never on time.** On time means closed on or before its due date; voided reviews are left out. | Quality head, MS | No |
| MM20 | Complaints in the counts | **Withdrawn complaints are left out. A complaint closed without a reply (the patient wanted no contact) is due but not replied.** Replied on time means replied on or before the due date. | Quality head | No |
| MM21 | The 30 days of a readmission | **A previous stay of any end kind counts, death included, and 30 days is inclusive** (a stay that ended exactly 30 days before the new admission counts). Cancelled admissions are left out of both sides. | MS, quality head | No |
| MM22 | A change of consultant | **A stay is credited to the admission's current consultant: no history of consultants is kept, so a change moves the whole stay, including one that ended earlier in the month.** | MS, medical records | No |
| MM23 | OPD visits without both times | **A completed visit without both a token time and a called-in time is skipped in the median;** a month with none shows **No data**. | OPD coordinator | No |
| MM24 | A head of department's grant for one unit only | **Every part of the monthly MIS needs the role granted hospital-wide** (a pack and a scorecard have no unit). A head of department whose grant is for one unit only (for example the emergency unit's) does not see **Monthly MIS**, **KPI dictionary** or **Scorecards**. Which department a head reads follows their staff record. The same holds for a doctor's **My scorecard**: it needs the doctor role hospital-wide. | MS, IT, HR manager | Yes |
| MM25 | Giving the roles the new permissions | **`npm run db:seed` must be run again on an existing database** (after `npm run db:migrate`) to give the medical superintendent, quality team, head of department, president and doctors their new permissions; the demo seed skips its monthly part with `NO_KPI_ROLES` until then. | IT | Yes |
| MM26 | A KPI reworded while a proposal waits | **A proposal made before the software changed what the KPI counts (its formula version, label, unit or source) cannot be signed:** the medical superintendent rejects it and the quality team proposes again. A KPI whose signed version is older than the formula version shows **Needs re-signing** and no number. | MS, quality head | No |

Also found while building (not numbered):

- **The jobs need the worker.** Without it no pack is built on the 1st and no release is announced; the sweeper catches **Build last month's MIS** up (due 12:00 on the 1st, the pack says **Built late** after that) and the daily **Announce released monthly MIS** when the worker next starts. **Background jobs** shows both.
- **A pack with no signed definitions is still built.** Every KPI then shows **Not signed** and the count line reads, for example, "32 of 32 KPIs have no number". Sign the definitions before the first live month.
- **A month sets its own numbers once.** The pack is built from the daily numbers frozen for that month (a missing day is frozen at the build) and the monthly counts as they stand at the build.
- **Delivery is in the portal only.** The bell tells the doctor "Your monthly scorecard", the medical superintendent "Monthly MIS built" and the heads of department, quality team and president "Monthly MIS released".
- **Who holds each role** (the heads of department, the quality team, the president) and that each doctor has a staff record and a login to see their scorecard are the hospital's to set: a doctor without a login gets a scorecard nobody can read until the release.
- **Not built:** infection rates, rebuilding or restating a pack, email, SMS or PDF export, the accounting export, targets for each department, the hospital's own KPI document, and a browser (Playwright) journey.

---

## 12. Later phases

| # | Question | Default today | Who decides | What it blocks |
|---|---|---|---|---|
| X1 | Bed-day rules: transfer day, same-day discharge, day care. (The ward bed during an ICU stay is AD8.) | Partly answered by CN1: one bed-day for each midnight in a bed, and by DC3 for the day of departure (not charged when the final bill is made that day). A stay that does not cross midnight and day care have no rule yet. | MS, billing head | Discharge and the final bill |
| X2 | What counts as a pending order that blocks the final bill. | Answered with a default: see DC2. | MS, billing head | Inpatient phase |
| X3 | Minimum deposit and who may waive it (never for emergencies). | Answered with a default: see AD1 to AD3. The refund of an excess deposit at the final bill is built: see DC8. | MS, billing head | Confirming the defaults |
| X4 | Break-glass access to a medico-legal record, and the death certificate and body release workflow. | None. (The other parts of this question are EM2, EM8 and EM11.) | MS, hospital legal | A later phase |
| X5 | Formal approval of the paper-chart dispensing bridge and its end date per ward. | None. | MS, nursing head | Inpatient phase |
| X6 | The procedure coding system. | Answered with a default: see MR5 (a procedure master with a LOCAL list; the OT cases still use the catalogue's `OT-PROC-...` service codes, OT13). | MS, medical records | Coding real procedures |
| X7 | May incident reports be anonymous? True anonymity needs a separate patient-facing address with no staff login. | Answered with a default: not offered, see QG1. | MS, quality head | Quality phase |
| X8 | Who records healthcare-associated infections? | None. | MS, infection control | Reporting phase |
| X9 | Staff exit: the last working day, the cut-off and the nightly job. | Built (slice 31): see 11P, above all TE8 (the end of the last working day), TE11 and TE13. | HR manager | Confirming the defaults |
| X10 | Not in the hospital's workflows document, so each needs its own design if wanted: microbiology culture, histopathology, blood bank, payroll, medical device integration. | Not planned. | MS | Nothing now |

---

## Before go-live: readiness checklist

This list comes from the plan and the decision records. It is not a legal or regulatory checklist. Tick each line only when it is done in the real hospital, with a name and a date beside it.

### Master data sign-off

Wrong prices or empty safety checks on the first day cost more trust than missing features. The plan makes sign-off by the owning department a go-live gate. The signers below are suggestions for the hospital to confirm (see G1). In the software, a second person approves each change on screen; that approval does not replace the department's own sign-off.

| Master data | Entered by | Approved in the system by (default) | Suggested sign-off | Done |
|---|---|---|---|---|
| Prices, price lists, panels and consultation fees (F1, B1, B2) | Billing executive | Billing head | Billing head and accounts head | [ ] |
| Service catalogue (what can be charged) | Billing executive | Billing head | Billing head | [ ] |
| Formulary, dose rules and vendors (M1 to M3) | Pharmacist | Medical superintendent | MS and chief pharmacist | [ ] |
| Lab test setups: containers, parameters, ranges, critical limits (T1) | Lab technician | Pathologist | Pathologist | [ ] |
| Imaging study setups, templates, machines, booking hours (R1, R4) | Radiology staff | Radiologist | Radiologist | [ ] |
| Vital ranges, and the early-warning scale of ward care (F14, WC2 to WC4): the scale must be checked against the published NEWS2 chart | Software team (no screen) | Not applicable | MS, nursing head and clinical heads | [ ] |
| Diagnosis codes (F15) | Software team (no screen) | Not applicable | MS and medical records | [ ] |
| Departments (L9), staff records, designations, professional registrations (H1) | HR (IT adds departments) | HR manager (registrations) | HR manager and MS | [ ] |
| Opening stock count for the OPD pharmacy | Pharmacy | Not applicable | Chief pharmacist | [ ] |
| Cleaning areas and their slots (FB1, FB2) | Housekeeping supervisor | Not applicable (no approval step) | Infection control committee and MS | [ ] |
| Waste operators with their authorisation numbers and dates, the waste colours and the storage limit (FB6, FB10, FB11, FB13) | Biomedical waste in-charge | Not applicable (no approval step) | Waste in-charge and MS | [ ] |
| Licences with their periods of validity, owners and renewal lead times, and the statutory duties with their frequencies and modes (FB14, FB15, FB19) | Administration head | Not applicable (no approval step) | Administration head and MS | [ ] |
| The minutes to acknowledge a critical value and a serious incident, and the escalation chain (QG10, QG11, QG27) | Medical superintendent (Alert times) | Not applicable (no approval step; every change is a dated version with a reason) | MS, lab and radiology heads | [ ] |
| The incident categories and the quality team of at least two people (QG2, QG6) | Software team (categories), HR or IT (roles) | Not applicable | MS and quality head | [ ] |

### Hosting, security and backups

- [ ] Hosting decision recorded (G2). Data-protection position confirmed by legal (G5).
- [ ] The database has a standby with tested failover, encrypted backups and a rehearsed restore (plan: before the first patient go-live). Recovery targets agreed (G3).
- [ ] The key that protects two-step login secrets is backed up alongside the database backups but kept in a different place, and is never changed. A database restored without it cannot check two-step codes, and every enrolled person would need their two-step login reset. Ask the software team how it is stored.
- [ ] An outside penetration test of login, request forgery, access to records by guessed identifiers, uploads and PDFs (plan: before the first counter).
- [ ] An on-call rota for the first weeks (plan).
- [ ] A printed downtime kit (registration slips, sample request forms) and an agreed way to enter the work afterwards. A back-entry screen is not confirmed as built.
- [ ] The web address and certificate are in place (G4).
- [ ] The demonstration logins and data are not used in the real system. The demonstration data is for a training copy only. No real patient data goes into a test or training system (plan).

### Printers and scanners

- [ ] Models chosen and bought for receipts, token slips, sample labels and barcode scanners (G9, T6).
- [ ] A hardware test week held at each counter and the lab (plan).

### Staff logins and roles

- [ ] Every user has a staff record (HR), a login (IT) and the right role.
- [ ] Doctors, OPD nurses, pharmacists, pathologists and radiologists have a professional registration entered by one HR person and verified by the HR manager (H1).
- [ ] At least two IT administrators exist, and both have set up two-step login (L5, L8).
- [ ] The roles that need two-step login are decided and enrolled (L1).
- [ ] Idle timeouts are agreed for shared PCs (L3).
- [ ] The mandatory course list per job title and each course's validity are agreed (TE1, TE2), the head of each department is named (the handover item of an exit goes to them), and the people who clear stores and accounts are named (TE9, TE10).
- [ ] The leaving procedure is agreed with HR and IT: **Record exit** with the last working day, the five clearance items, and what happens at 00:00 the next day (TE8, TE11, TE13). The 00:01 job (`hr.staff_exit`) and the 00:15 job (`hr.renewal_alerts`) show on **Background jobs** after the worker has run once.
- [ ] The asset register is loaded and checked by the biomedical engineer and the facilities manager (each asset's make, serial number, unit and place, criticality, PM and calibration intervals and contracts), the priority limits are agreed (FA2), and the three new roles are given to different people (FA26).
- [ ] The nursing superintendent has a verified Nursing registration; the dietician and the kitchen logins are given their roles (DT10), and the date of the "Handover not done" flag is set (DT9).

### Training, per role

- [ ] Each role has read its page in the user guide and has done its steps on the training copy. The roles are: front office, cashier, OPD nurse, doctor, pharmacist, phlebotomist, lab technician, pathologist, radiology desk, radiographer, radiologist, admission desk, ward nurse, housekeeping, anaesthetist, OT nurse, billing executive, billing head, HR executive, HR manager, IT administrator and medical superintendent.
- [ ] The approvers (billing head, MS, pathologist, radiologist, HR manager, IT administrators) have practised the approvals inbox. See [Approvals](../user-guide/approvals.md) in the user guide.
- [ ] The [demonstration script](demo-script.md) has been run end to end with the people the workflow names, not only by the software team (plan).
- [ ] Each phase's exit checks are run on the training copy by front office, nurses, pharmacists and cashiers (plan).
- [ ] Browser (integration) testing of the laboratory, radiology and masters flows is done. It has not been run yet, and the new rule that lab and radiology services that are not set up cannot be ordered may affect earlier journeys (decision 0017).

### Parallel run and pilot

From the plan's first live phase. The sizes and dates are the plan's, for the hospital to agree.

- [ ] A two-week single-counter pilot. The other counters search the system read-only before issuing a number, so no patient gets two UHIDs. Then all registration and cashier counters switch together.
- [ ] The OPD pharmacy switches whole, after a full stock count. The stock record is compared with a physical count.
- [ ] Billing runs in parallel with the current method. Bills are compared and every difference is explained.
- [ ] Consultation starts with two or three doctors, then one department every one to two weeks.
- [ ] The plan's targets are met: day close matches receipts to the rupee on five days in a row; no "done but not billed" mismatches on the first ten pilot days; duplicate matching accepted on at least 200 real labelled pairs (P2).

### Baseline measures

The plan says to measure the current process before go-live. Without a baseline no improvement can be shown. The plan names these:

- [ ] OPD registration time.
- [ ] Waiting time.
- [ ] Charges missed ("done but not billed").
- [ ] Missed doses (an inpatient measure, for a later phase).
- [ ] Bed turnaround (the **Bed operations** screen now measures it from the system's own history; measure the current process the same way: vacated to ready).
- [ ] Day-close variance.

---

## Not built yet

So no one assumes otherwise. These are not decisions; the user guide's "Not in the system yet" is the full list.

- ICU: infection event recording (so no infection rates), scoring systems (APACHE, SOFA), infusion pump and device integration, a ventilator-day charge, alarms by message, the nurse-to-patient ratio.
- Feedback after departure (Discharge 7), discounts on single inpatient lines, the accounting export of the day close, credit and debit notes after departure, and any connection to an insurer or TPA. (Planned discharge, the interim and final bills, settlement and the gate pass are built: see 11I. LAMA, death, referral out and absconding are built: see 11J. Medical records are built: see 11K. Packages and the insurance tracker are built: see 11L. Approval limits, concessions, the monthly discounts report, Not billed and interim bills on a set day are built: see 11M.)
- New bed classes (wards, beds, class names, room services and deposit amounts have setup screens).
- Payroll and final settlement of a leaver, messages for renewal alerts, expired registrations and exits, scanned certificates and an exit interview form (rosters, attendance, leave and swaps are built: see 11O; training, renewals and exit are built: see 11P).
- Patient SMS, email or SMS delivery of the president's digest and of the monthly pack (the digest and the pack are built and read in the system: see 11U and 11V), and email or SMS alerts (the portal alerts, the bell and the escalation of critical values and serious incidents are built: see 11S).
- Booking by the patient online, SMS appointment reminders, spreadsheet import and export of prices and masters, returns of OPD medicines and returns to the vendor (purchase orders, the main store, stock counts and reorder levels are built: see 11N).
- Screens to change vital ranges, the early-warning scale and the diagnosis code list.
- Operation theatre: recovery-room (PACU) charting, sterilisation (CSSD) tracking, surgeon fee splits, blood bank, operations for OPD day-care and emergency patients without an admission, a procedure coding system, adding theatres in the app, and messages about an unconfirmed booking or a case running late. The ICU stay is not built.
- Discharge medicines, ward sub-stores (units indent to the main store since slice 29, see 11N), infusions by rate, children's weight-based doses, an inpatient statement that lists medicines and credits, messages to a doctor when an early-warning score is high or a dose is missed, messages when a handover is not accepted, editing the previous shift's handover notes on screen, and discharge.
- Messages for renewal alerts (the alerts and the report to the medical superintendent are built: see 11P, and show on screen only), certificate scans, and checking the council register online.
- Messages for a late or escalated maintenance request (the requests, the escalation list and the Critical maintenance list are built: see 11Q, and show on screen only), costs of repairs, and thumbnails of photos.
- Messages for a late or missed cleaning round, a waste bag over 48 hours or a licence or duty alert (the rounds, the waste, the licences and the alert lists are built: see 11R, and show on screen only), scans of licences, barcode labels per bag, a correction of the unit or date of a waste entry, (the president's red flags and the 9:00 digest are built: see 11U).
- Alerts and escalation for a missed or failed background job, and the other modules' alert lists in the alert engine (the engine is built for critical values and serious incidents: see 11S; the worker and the Background jobs screen are built; nobody is messaged).
