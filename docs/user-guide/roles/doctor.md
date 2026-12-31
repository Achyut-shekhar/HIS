> For doctors (role "Doctor (OPD)"). Describes the system as of 2026-12-22.

# Doctor guide

In the system today a doctor sees their OPD queue (including out-of-range vitals flags), calls patients in, records vitals, updates and reviews patient allergies, writes and signs versioned ICD-10 consultation notes (and amends signed notes with a reason), orders tests and procedures during the consultation (a lab test or imaging study that has not been set up cannot be ordered), reads released lab results and imaging reports and acknowledges critical findings on their own patients, prescribes drugs from the hospital formulary with allergy, duplicate and dose-range checks (and prints the patient's prescription), records the outcome of each visit (no follow-up needed, a follow-up date, a referral or an admission request), and finishes visits once the note is signed and the outcome is recorded. For the patients admitted to their department a doctor also opens the **Chart**, writes and amends round notes, orders lab tests, imaging and medicines on the admission (with allergy, duplicate, dose and interaction checks), stops or changes a medicine order, sees which doses the nurses have given, held, refused or missed, reads the results and reviews a high early-warning score. A doctor also books an operation for an admitted patient of the department (**Book OT** on the chart's **OT** tab), records the procedure consent, reschedules or cancels the booking, completes the checklist phases when she is the booking's surgeon, and writes and signs the operation note. A doctor can also read (not change) the formulary, the dose rules, the vendors and today's prescriptions. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the doctor who sees the patient in the OPD. You examine the patient, decide what tests and medicines they need, and decide how the visit ends. The steps of the hospital's workflows that are yours are Front office and OPD steps 6 to 9 (consultation, orders, e-prescription, outcome), Laboratory step 1 and Radiology step 1 (the order), Admission, transfer and beds step 1 (the admission request), and Inpatient care steps 1 to 4 (the round and the orders on an admitted patient, the doctor's side of the nursing observations, and the medicine order; step 5, giving the dose, is the nurse's, and you read it on the **Medicines** tab), and Inpatient care steps 8 and 9 as the surgeon (OT booking, the procedure consent, the operation note; the pre-anaesthetic check and the anaesthesia record are the anaesthetist's, and running the case is the OT nurse's).
- **You are responsible for:**
  - Seeing your own patients in token order, and calling them in.
  - Checking the patient's vitals and allergies, and marking the allergy list reviewed for each visit.
  - Writing the consultation note with its diagnoses (ICD-10), signing it, and amending it with a reason if it must change.
  - Ordering lab tests, imaging studies and procedures, with priority and a note (a clinical question for imaging).
  - Reading released lab results and imaging reports of your own patients, and acknowledging a critical value or finding when you are told (it reaches you as an alert on your bell: see [Critical value alerts](#critical-value-alerts)).
  - Prescribing from the hospital's formulary and deciding on every allergy or dose warning.
  - Recording how every visit ends (no follow-up, follow-up date, referral or admission request) and finishing the visit.
  - Seeing every admitted patient of your department each day and writing a round note (the round is due by 12:00).
  - Marking the allergy list reviewed for the admission before the first round note and before any order.
  - Ordering lab tests and imaging for an admitted patient, and cancelling an order that is not yet in progress.
  - Ordering the medicines of an admitted patient on the **Medicines** tab, reading every check and giving a reason for each override, and stopping or changing an order when the patient's treatment changes.
  - Reading what the pharmacy did with your order (verified, rejected) and what the nurses did with each dose (given, held, refused, missed), and ordering again when the pharmacy rejected an order you still want.
  - Recording a review of every observation scored Medium or High (a flag **Needs review**), saying what was done.
  - Asking for a transfer when an admitted patient of your department needs another ward.
  - Recording the devices (ventilator, central line, urinary catheter) of an admitted patient on the **Devices** tab, and, when your patient is in the ICU, working with the ICU doctor of the unit (see [Devices, and patients in the ICU](#devices-and-patients-in-the-icu)).
  - Reading a patient's diet on the **Diet** tab and the handover notes on the **Handover** tab of the chart, and telling the ward nurse (in words, outside the system) when the diet must change: you read the diet, the ward nurse or the dietician writes the order.
  - Booking an operation for an admitted patient of your department on the chart's **OT** tab: the procedure, the side, the surgeon, the theatre, the date and time, the duration and the implants needed.
  - Recording the **procedure consent** from the signed paper form, and voiding it (with a reason) if it was recorded wrongly or withdrawn.
  - Rescheduling or cancelling a booking, with a reason, and watching that it becomes confirmed: it needs the anaesthetist's pre-anaesthetic check (fit) and your consent.
  - Completing the checklist phases when you are the surgeon of the booking, and writing and signing the **Operation note** of each case, with an addendum if something must be added later.
  - Keeping your professional registration current with HR.
  - Advising discharge when an admitted patient is fit to leave, drafting the discharge summary, and, when you are the patient's consultant or the head of the department, signing it (see [Discharge: advice, summary and signing](#discharge-advice-summary-and-signing)).
- **Your day:**
  - *Start of the day:* Log in, look at the bell for critical values, open **My queue**, and check whether a consultation from an earlier day is still open under **With you**.
  - *During the day:* **Call in** the next patient, check **Vitals** and **Allergies**, write and sign the note, place orders, write the prescription, save the **Outcome**, and select **Finish visit**. Check the **Lab results** and **Imaging** cards, and acknowledge critical findings on your patients.
  - *End of the day:* Make sure nobody is left under **With you**: sign any open note and finish the visit.
  - *Ward round:* Open **Inpatients**. A patient with **Missed doses: N** or **Rejected by pharmacy: N** in the **Ward care** column needs a look at the **Medicines** tab. Patients marked **Needs review** come first, then those marked **Not seen today**. Select **Chart** on a patient, read the **Diet** and the **Handover** tab, write the round note, place orders and record any review. The list updates every 60 seconds.
  - *Discharge:* When a patient is fit to leave, open the chart's **Discharge** tab and give the **Discharge advice**; write the **Discharge summary** the same day, so that the nurse, the pharmacist, billing and the cashier are not waiting for it. The consultant (or the head of the department) signs it. The **Discharges** page shows every patient advised for discharge and which steps are still open.
  - *Operation days:* Open **OT schedule** (or the **OT** tab of the chart) to see your bookings and what each still lacks (**Pre-anaesthetic check: waiting**, **Procedure consent: waiting**). After the operation, open the case and write the **Operation note**.
  - *Next morning:* A consultation you left open is still with you, marked **Started (date)**, and you finish it. A patient left **Waiting** is closed by the front office as **Not seen**.
- **Who you work with:**
  - *Work comes to you from:* the Front office (a patient booked with you, checked in on the day, joins your queue with an **Appointment** badge; you read your bookings under **My appointments**); the OPD coordinator (your sessions and days off decide your slots); the Admission desk (after your admission request it starts the admission, allots the bed and the patient reaches the ward: you see this on **Inpatients**); the Front office and the Cashier (the patient gets a token and joins your queue); the Medical records officer (after a merge, a patient's earlier visits and results from the merged record appear with the patient's own); the OPD nurse (vitals); the Lab technician and the Pathologist (released lab results, and the call about a critical value); the Radiologist (released imaging reports, and the call about a critical finding); the Admission desk (your admission request shows as **Admitted** or **Cancelled** on the visit's outcome); the Ward nurse (the observations, the early-warning score and the intake and output on the **Chart**, and the flag **Needs review**; the dose slots, given, held, refused or missed, on the **Medicines** tab); the Pharmacist (verifies or rejects your medicine order, with the reason on the **Medicines** tab); the Anaesthetist (records the pre-anaesthetic check on your booking and writes the anaesthesia record: their check, with your consent, confirms your booking); the OT nurse (checks the patient in, keeps the times and the checklist, and records the implants and consumables used, which are listed on your operation note); the Lab technician, the Pathologist and the Radiologist (results and reports of your inpatient orders; a critical value of your patient). On discharge, the Billing executive and the Cashier tell you in words (the system sends nothing) when the final bill or the gate pass is waiting for your advice or your signature; the **Discharges** page shows it too.
  - *Your work goes to:* the Medical records officer (the record of every stay you write in; what is missing shows on **Records to complete** until you fix it; ask them to reopen a closed record); the Admission desk (your admission request, and a transfer request, for which it holds a bed) and the Ward nurse (receives the patient in the new ward, and writes the diet order after your instruction and the handover notes you read on the chart); the Dietician (may change the diet you see on the **Diet** tab); the Cashier (your orders create charges the patient pays); the Billing executive (an order with no price is followed up by billing); the Phlebotomist and the Lab technician (your lab tests, once paid); the Radiology desk, the Radiographer and the Radiologist (your imaging orders, with the clinical question); the Ward nurse (your round notes and orders are on the **Chart**, and your recorded review clears **Needs review**); the Phlebotomist (an inpatient's lab test is collected on the ward, never held for payment); the Radiology desk (an inpatient's imaging order is booked, never held for payment); the Cashier and the Billing executive (an inpatient order is charged on the admission's account, not on **Orders due**); the Anaesthetist (your booking appears on **Pre-anaesthetic checks**, with your planned anaesthesia and your procedure text); the OT nurse (your confirmed booking is on **Today's cases**); the Ward nurse (tell her the fasting advice: the pre-anaesthetic check's fasting advice does not change the diet order); the Cashier and the Billing executive (the procedure charge posts to the admission's account when the OT nurse closes the case; you never see a price); the Pharmacist (your signed prescription; and your inpatient medicine order, which the pharmacist verifies or rejects, and which a high-alert medicine also needs a second pharmacist to check; the pharmacist then dispenses it to the ward); the Ward nurse (gives each dose from your order and charts it, and returns what is not needed); the Front office (follow-ups and referrals, which they can book an appointment for); the OPD coordinator (tell them of leave or a changed timetable); the Admission desk (admission requests). For a patient in the ICU: the ICU doctor and the ICU nurse (the same chart: your round notes and orders, the devices; the ICU doctor and nurse record the hourly entries and devices you read). On discharge: the Ward nurse (reads your advice, records the nursing clearance and, when the patient leaves, **Patient left**), the Pharmacist (the pharmacy clearance), the Billing executive (the final bill needs your advice) and the Cashier (the gate pass needs your signed summary).
- **Approvals:** You approve nothing. You propose one kind: a **Non-formulary medicine** request for one patient (**Request non-formulary medicine**), which the medical superintendent decides. You cannot order or change a diet. The pharmacist proposes new medicines for the formulary and the medical superintendent approves them; you only read the formulary.
- **What the system records under your name:** Every note and its amendments, every round note and each of its versions (with the reason of each amendment), every inpatient order and cancellation, every medicine order with the checks as they stood and each reason you gave for an override, every change and stop of a medicine order with its reason, every review you record, every OT booking, reschedule, cancellation and procedure consent (and void) with the time, every operation note you save, sign or add to, every booking and case you open, every chart you open, orders and cancellations, signed and cancelled prescriptions, outcomes, critical acknowledgements, and every patient search or record you open, with the time. So use only your own login, never share your password, and log out or lock the computer when you leave it. Each discharge advice, change and withdrawal, each version of the discharge summary you draft, sign or amend, and each time you open or print one.
- **Rules you must follow:**
  - Review the allergy list in each visit before you order or prescribe.
  - Give a reason when you prescribe despite an allergy match or a dose outside the range. **No dose rule** means the system did not check the dose: you must.
  - Sign the note and record the outcome before you finish a visit. Finishing cannot be undone.
  - Give a reason when you cancel an order or a prescription, and when you amend a signed note.
  - Open only the records of patients you are caring for.
  - A round note is signed when you save it and cannot be deleted. Only its author can amend it, with a reason; the earlier versions stay.
  - Review the allergy list of the admission before the first round note and before any order.
  - Do not leave a **Needs review** flag unanswered: the system does not message anyone.
  - Press **Check** before you place a medicine order, read every line, and give a true reason for an allergy match, a dose outside the range or a major interaction. Never type a price: the system prices a medicine itself, and you see none.
  - Stop a medicine order when it is no longer needed: nothing stops it before its last day. Give the reason.
  - A rejected order is dead: the pharmacy did not accept it. Order it again, changed, if it is still needed.
  - Record a procedure consent only from a form the patient (or the relative named) has signed. The booking is not confirmed without it.
  - An operation note is final when you sign it: later additions are addenda.
  - Never type a price on a booking, a note or a case.
  - Advise discharge only when the patient is fit to leave. The advice starts the clock the hospital watches (advice to departure); withdraw it, with the reason, if the patient is not fit after all.
  - Sign the summary only when it is complete and true: signing freezes that version. Only the patient's consultant or the head of the department signs; a resident drafts.
  - A medicine on the summary is advice for the patient, printed on the summary. The pharmacy does not dispense it, so write a prescription the usual way if the patient needs one.
- **Outside the system today:** Recovery-room charting, the instrument sterilisation (CSSD) record, a surgeon's fee split, and the pre-anaesthetic check's fasting advice reaching the diet order (tell the ward nurse). Referrals to other hospitals; SMS reminders for appointments; booking or moving an appointment yourself (the front office and the OPD coordinator do it); dose rules for children (a child's prescription says **No dose rule**); the pharmacy committee's approval of the interaction list (the list is provisional and short: a missing pair is not a safe pair); medicines to take home as a pharmacy prescription (the medicines on the summary are advice that is printed, not dispensed), the other ways a stay ends (LAMA, death, referral out, absconding), and any message to you when a score is high (nothing is sent: look at **Inpatients**).
- **Who to ask:** For login or access problems, an IT administrator. For registration problems, HR. For anything else, your department head.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.
- The Doctor (OPD) role works only while your professional registration is verified and current. HR enters it and an HR manager verifies it.

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## Before you can use the Doctor role

The Doctor (OPD) role works only while you have a **current, verified Medical (doctor) registration** in the system.

1. Give HR your registration certificate. HR enters your council, registration number and dates on your staff record.
2. An HR manager (never the person who entered it) checks it against the council's register or the original certificate, and verifies it.
3. IT then gives your login the Doctor (OPD) role.

You cannot enter or verify your own registration, and nobody can give you the role before the registration is verified.

The registration is recorded under your name as it is on your staff record. Make sure HR has your name exactly as on the certificate before it is entered.

## What you see

- **Menu:** Home; under "Front office": **Find a patient**; under "OPD": **My queue**, **My appointments**, **Doctor schedules** (read only) and **Vitals**; under "Wards and beds": **Inpatients**, **Bed board** (read only) and **Records to complete**; under "Operation theatre": **OT schedule** (your department's bookings, read only); under "Pharmacy": **Prescriptions**, **Formulary** and **Vendors** (all read only for a doctor). There is no **OPD queues** screen for a doctor: **My queue** shows your own patients only. **Discharges** also appears under "Wards and beds": every patient of your department who is advised for discharge or left today. Under your name: **My alerts**, **Report an incident** and **My incidents**; the bell at the top right counts the alerts that reached you.
- **Home tiles:** **My queue** ("Today's patients waiting for you, in token order: call in, then finish."), **My appointments** ("Patients booked with you over the next 7 days, by date and time."), **Doctor schedules** ("Each doctor's weekly sessions and the days a doctor is not available; the OPD coordinator changes them."), **Vitals** ("Waiting OPD patients: record vitals and check out-of-range flags."), **Prescriptions** ("Today's signed prescriptions: open one to read its lines."), **Formulary**, **Vendors**, **OT schedule** and **Find a patient**. The **Formulary** and **Vendors** tiles say "propose": only a pharmacist can propose. A doctor only reads.
- **The search box at the top of every screen** ("Find a patient: UHID, mobile, or name + age"). Press **Alt+S** to jump to it.

## My appointments

Open **My appointments** (menu "OPD") to see the patients booked with you. The page says "Patients booked with you. The next 7 days are shown; change the dates to look further (at most 31 days)."

1. Read the table **My appointments**: Date, Time, Patient or caller ("(not registered)" for a caller who has no UHID yet), UHID, Appointment (the number), Booked as and Status. It shows no phone number, and only your own appointments; cancelled ones are not listed.
2. Change **From** and **To** to look at other days (select **Next 7 days** to return). More than 31 days shows "Choose at most 31 days" and nothing is asked.
3. "No appointment booked with you from (date) to (date)." means none.

You do not book, move or cancel appointments: the front office and the OPD coordinator do, and the OPD coordinator sets the sessions your slots come from. To change your timetable or tell the hospital you will be away, tell the OPD coordinator: **Doctor schedules** is read only for you.

When a booked patient arrives, the front office checks the appointment in and the patient gets a token like any other. In **My queue** that patient's row carries the badge **Appointment 10:30** (the booked time) beside the name. It does not change the order: the queue is still in token order.

## My queue

Open **My queue** from the menu or Home. It shows today's patients who have a token for you: "Today, (date). Patients with a token for you. The list updates every 15 seconds." You do not need to reload it.

It has three parts:

- **With you:** the patient you called in, with Token, Patient, Consultation, Called in (the time) and **Finish**. "Nobody is with you. Call in the next patient." when it is empty.
- **Waiting (N):** patients with a token who have not been called in, in token order: Token, Patient (name, UHID, age and sex), Consultation (with New or Follow-up), **Waiting for** (how long since the token was given, for example "12 min" or "1 h 5 min") and **Call in**. The next patient's **Call in** is highlighted. "Nobody is waiting." when it is empty.
- **Finished today (N):** Token, Patient and the time it was Finished. "None yet." at the start of the day.

Select a patient's name to open the visit.

A patient appears here only once they have a token: a cash patient after paying at the cashier; a panel patient, or a visit without a fee, as soon as the front office creates the visit. Tokens start from 1 for each doctor every day. If the front office cancels a waiting patient's visit (for example a panel visit booked to the wrong doctor), the patient leaves your queue; a visit cannot be cancelled once you have called the patient in.

A visit's day ends at midnight. A patient still **Waiting** from an earlier day cannot be called in: the front office closes that visit as **Not seen** the next morning, and the patient starts a new visit today. If you cannot call in, you see "This visit's day has ended. Front office closes it as not seen; the patient starts a new visit today." A consultation you had already started stays with you: it shows its date, **Left open** on the visit page, and you finish it as usual.

### Call in, consult, sign and finish

1. When you are ready for the next patient, select **Call in** on their row (usually the first in **Waiting**; any out-of-range vitals show an **Out of range** badge; a grey **No range** badge means a recorded value has no reference range for this patient's age, so it could not be checked, and you should read those values yourself). The patient moves to **With you**. Call them by their token number.
2. Select **Consultation** on their row to open the consultation screen:
   - Check the **Vitals** section (or select **Record vitals** if needed).
   - Check **Allergies**: add any allergy, or confirm **No known allergies** if the list has not been recorded yet, then select **Mark reviewed** for this visit.
   - Write the consultation note sections (**Complaints**, **History**, **Examination**, **Advice**) and search/add **Diagnoses (ICD-10)**, marking one as **Principal**.
   - Select **Save draft** at any time (your draft is private to you until signed), or select **Sign note** when ready. If the draft was changed on another screen, you see "This note was changed on another screen just now. It has been read again. Your text is still here: check it, then save again." What you typed stays in the boxes; select **Save draft** again to save it over the newer draft. If it happens when you select **Sign note** (or sign an amendment), the note is not signed and you see "This note was changed on another screen just now. It has been read again: check it, then try again." The boxes now show the newer text: check it, then sign again.
3. If a consultation stays open past midnight, it stays under **With you** the next day with a **Started (date)** badge, so you can still sign the note and finish it.
4. Order any tests or procedures (see [Order tests and procedures](#order-tests-and-procedures)) and write the prescription (see [Prescribe drugs](#prescribe-drugs)).
5. Record the outcome of the visit (see [Record the outcome of the visit](#record-the-outcome-of-the-visit)). Once the note is signed **and** the outcome is saved, select **Finish visit** (or **Finish** on **My queue**).
6. If you need to change a signed note later (even after finishing), select **Amend note**, update the draft, and select **Sign version N** (the next version number) with your amendment reason. Earlier versions stay in the record. If vitals were recorded by mistake, **Entered in error** stays available on the visit's **Record vitals** screen even after the visit is finished; new vitals cannot be added to a finished visit.

You can call in a patient out of token order (for example an elderly patient or an emergency), but try to keep to the order: the front office sees how long each queue waits.

Rules, and why:

- **Only your own patients.** You see, call in and finish only visits booked to you. Another doctor's patient is not in your queue and cannot be called in by you.
- **One step at a time.** A patient is called in only while waiting, and finished only while with you. If the visit changed on another screen (for example you finished it on another computer), you see "This visit has moved on (for example it was paid, cancelled or called in on another screen). It has been read again." and the list is read again.
- **Finishing cannot be undone** in the system.

<!-- screenshot: My queue with one patient With you and three Waiting -->

## Order tests and procedures

Orders are placed on the **Orders** panel of the consultation screen. Each order creates its charge at once, and nothing is done without an order.

1. Review the allergy list first (**Mark reviewed** in the Allergies panel). Until you do, **Place orders** is off and the panel says "Review the allergy list before ordering." If the allergy list changes after you reviewed it, review it again.
2. In **Search tests and procedures**, type part of a name or code (at least two letters), for example "blood" or "X-ray". Each result shows its department (for example Pathology or Radiology). Select **Add**.
3. For each added item, choose the **Priority**: **Routine** (the default) or **Urgent**, and type a **Note** for the lab or imaging desk (up to 500 characters). For an **imaging** study the box is called **Clinical question for ...** and is required (at least 5 characters, for example "Headache for two weeks, rule out a mass"): **Place orders** says what is missing and sends nothing until it is filled in. For a **contrast** study the form also shows the patient's kidney function: the latest creatinine and its date, or "No creatinine in the last 30 days: order kidney function tests first". The order still goes through; the radiology department will not start the study until a released creatinine from the last 30 days, at or below 1.5 mg/dL, exists. **Remove** takes an item out before you place it. You can place up to 20 items at once.
4. Select **Place orders**. The items move to the list of placed orders, each with its status in words: **Payment due** (the patient pays at the cashier), **Paid**, **Panel** (billed to the panel; no payment at the cashier), **No charge**, **Price pending** (the service has no price yet: the order still goes ahead, and billing follows up), or **Cancelled**. You never see an amount: only the cashier and billing do.
5. Select **Print requisition** to print the list for the lab or imaging desk: the patient, the visit, each item with its priority and note, and its payment status. It never shows prices, and cancelled items are left out.

To cancel an order, select **Cancel** on the item, write **Why is it cancelled?** and select **Cancel order**. Its charge is reversed, so the patient is not charged. Only an unpaid item can be cancelled: once the patient has paid, the order stays (the system says "This item has been paid, so it cannot be cancelled here. A refund comes later.").

Rules, and why:

- **Only the visit's own doctor, only while the patient is with you.** After you finish the visit, a new order needs a new visit. Another doctor's visit says "Only the visit's own doctor can order or cancel here."
- **The allergy list must be reviewed in this visit,** so no order is placed without the allergy banner having been checked.
- **The same test twice in one visit is refused** ("One of these is already ordered in this visit.").
- **A lab test ordered in the last 7 days warns you, and does not stop you.** After you add a lab test the patient already had ordered (and not cancelled) on any visit in the last 7 days, a line under it says, for example, "Ordered on 12 Dec (5 days ago). Ordering it again is allowed: check that it is needed." The warning also looks at a merged record of the same person: then it ends "(from UHID (number), a merged record)". Place it, or **Remove** it.
- **You never type or see a price.** Billing sets it from the visit's price list. A patient who pays does it at the cashier, and may decline an item you ordered: it stays on the cashier's Orders due list until it is paid or you cancel it.
- **Urgent does not change payment** in OPD: the patient pays for an urgent test the same way.
- The **Orders** card also shows on the visit page (read-only).

<!-- screenshot: the Orders panel with two items to place and one placed with Payment due -->

### A test or study that is not set up

A lab test or imaging study that the laboratory or radiology has not set up yet cannot be ordered. In the search results it is greyed, with the reason ("Not set up in the laboratory yet" or "Not set up in radiology yet"), and its button says **Not set up** and cannot be selected. Order something else, or ask the lab or radiology to set it up (**Test setup** and **Study setup** in their menus; billing adds a missing service first). If an order is refused with "a test or study you picked is not set up in the laboratory or radiology yet", remove that item and search again. Orders placed earlier are not changed.

## Lab results

The **Lab results** card appears on the consultation screen and on the visit's page once a lab test is ordered. It lists each ordered lab test with its status in words:

| Status | What it means |
|---|---|
| **Waiting for payment** | The patient has not paid yet. |
| **Waiting for collection** | Paid; the sample is not taken yet. |
| **Collected** | The sample is taken and on its way to the lab. |
| **In the lab** | Received; being tested or checked. |
| **Sample rejected – recollection due** | The lab could not use the sample (for example haemolysed); it will be collected again. |
| **Result ready** | Released: the values are on the card. |
| **Amended** | A released report was corrected; the card shows the reason, and the earlier versions stay on record. |
| **Cancelled** | The order was cancelled. |

- **A released result** shows each value with its unit, **Reference range** and **Flag** (**Normal**, **Low**, **High**, **Critical low**, **Critical high**, **No range**), and **Delta** with the previous value when it changed more than expected since the patient's last result. **No range** means no range exists for this age or sex: it never means normal. The ranges are provisional until the pathologists approve them.
- **You never see an unverified value.** The one exception is a **critical value**: as soon as the lab verifies one, a red banner says, for example, "Haemoglobin 6.1 (critical low). Verified by the lab, not yet released."
- **Acknowledge.** On a critical value you ordered, select **Acknowledge** to record that you were told. It records you by name, closes the entry and settles its alert (see [Critical value alerts](#critical-value-alerts)); acknowledging only the alert on **My alerts** stops it going up but does not close the entry. Another doctor's patient shows the banner without the button. (An emergency case is not yours to acknowledge: after any take-over its critical values go to the case's current emergency doctor.) If nobody is told within 30 minutes the lab's list shows it as overdue.
- **Print report** prints the patient's copy: hospital, patient, UHID, age and sex, sample number and times, values, ranges and flags, who entered, verified and released it, the version, any amendment reason, and the line about provisional ranges.
- **Reload** reads the card again (it does not update by itself). Opening a released report is recorded with your name.

## Imaging

The **Imaging** card appears on the consultation screen and on the visit's page once an imaging study is ordered. Each study shows its status in words:

| Status | What it means |
|---|---|
| **Waiting for payment** | The patient has not paid yet. |
| **To be booked** | Paid; the radiology desk has not booked it yet. |
| **Booked for 18 Dec, 10:20 (CT scanner)** | Booked: the day, time and machine. |
| **Checked in** | The patient is at the radiology department. |
| **In progress** | The study is being done. |
| **Done, report pending** | Finished; the radiologist has not released the report. |
| **Report ready** | Released: the report is on the card. |
| **Amended** | The report was corrected; the card shows the reason, and earlier versions stay on record. |
| **Cancelled** | The order was cancelled. |

- A booked or later study shows its **accession number**. **Open images** appears when the hospital has linked its image viewer; otherwise the card says "Search the PACS for accession RD-...".
- A contrast study shows its kidney-function status and the latest creatinine. The creatinine of a record merged into the patient's counts too, and the line then adds "from UHID (number)".
- **A released report** shows the **Impression** first, then **Findings** and **Technique**. **Print report** prints the patient's copy.
- **You never see an unreleased report.** The one exception is a **critical finding**: a red banner says the radiologist has recorded one and the report is not released yet, without any text. On a study you ordered, select **Acknowledge** to record that you were told; it records you by name, closes the entry and settles its alert.
- **Reload** reads the card again. Opening a released report is recorded with your name.

## Prescribe drugs

Prescriptions are written on the **Prescription** panel of the consultation screen, below **Orders**. The system checks every drug for you, but the decision is yours.

1. Review the allergy list first (**Mark reviewed** in the Allergies panel). Until you do, **Sign and send** is off and the panel says "Review the allergy list before prescribing." If the allergy list changes after you reviewed it, review it again.
2. In **Search the formulary**, type part of a drug name, its strength or its form (at least two letters), for example "paracetamol 500". Select **Add** beside the drug. Only drugs in the hospital's formulary, or a non-formulary medicine the medical superintendent approved for this patient (see [Request non-formulary medicine](#a-medicine-that-is-not-in-the-formulary-request-non-formulary-medicine)), can be prescribed (otherwise the system says "A drug here is not in the formulary and has no approved non-formulary use for this patient. Use Request non-formulary medicine first, then prescribe it once it is approved."). You can add up to 20 lines.
3. For each line fill in **Dose** (a number, up to three decimal places), **Unit** and **Route** (both start from the drug's own setting; change them if needed), **Frequency** (OD once a day, BD twice, TDS three times, QID four times, HS at bedtime, SOS when needed, STAT once now), **Days** (1 to 90) and optional **Instructions** (up to 200 characters, for example "after food"). **Remove** takes a line out.
4. Select **Check**. Nothing is saved. Each line shows, in words:
   - **Allergy: no match**, or **Allergy: matches** and the allergy it matches (needs a reason);
   - **Dose: in range**, **Dose above the range (max ...)**, **Dose below the range (min ...)**, **Daily dose above the range (max ...)** (needs a reason), or **No dose rule**. **No dose rule is not the same as safe:** there is no rule for that drug, route or unit, or the patient is under 18 (the dose rules are for adults only), so the system has not checked the dose and you must;
   - **Already prescribed: ... (twice in this prescription / in an earlier prescription of this visit)**: a duplicate is refused. **Remove** that line.
   A **Provisional dose rules** badge means the dose ranges are the system's starting values until the hospital's clinicians approve their own.
5. For an allergy match write **Reason for the allergy match on ...**, and for a dose outside the range write **Reason for the dose outside the range on ...** (3 to 200 characters). The reason is saved with the prescription. **Sign and send** stays off until every line has the reasons it needs. If you change a line after **Check**, select **Check** again.
6. Select **Sign and send**. The system checks again before saving. The prescription is then signed and frozen, and listed above with its lines in plain words, for example "Paracetamol 500 mg tablet: 1 tablet by mouth three times a day for 3 days". The pharmacist sees it in **Prescriptions**.
7. Select **Print** on a signed prescription to print the patient's copy: the patient, the date, you as the doctor and each line in plain words. It never shows prices, and a cancelled prescription cannot be printed.

To change a signed prescription, select **Cancel** on it, write **Why is it cancelled?** and select **Cancel prescription**, then write a new one. You can cancel while the patient is with you and after you finish the visit. Once the pharmacy has prepared the medicines you cannot cancel it: the system says the prescription has already been dispensed, and you ask the pharmacist to cancel the dispense first (only possible while the patient has not paid). A visit can have several signed prescriptions.

Rules, and why:

- **Only the visit's own doctor, only while the patient is with you.** Another doctor's visit says "Only the visit's own doctor can prescribe or cancel here."
- **An allergy match or a dose outside the range is allowed with a reason, not blocked.** The reason stays in the record for the pharmacist and for review.
- **A duplicate is refused,** in the same prescription or an earlier one of the same visit. Cancel the earlier prescription if you really mean to replace it.
- **You never type or see a price.** Dispensing, quantities and charges come later.
- The **Prescriptions** card also shows on the visit page (read-only).

<!-- screenshot: the Prescription panel after Check, with an allergy match and its reason box -->

### A medicine that is not in the formulary: Request non-formulary medicine

A drug the hospital keeps in its item list but not in the formulary cannot be prescribed or ordered until the **medical superintendent** approves it for this patient. If you try, the system refuses and tells you to use **Request non-formulary medicine** first. The request is for one medicine, one patient and the visit or admission you are working on.

1. In the **Prescription** panel (OPD) or in the **Order medicine** box (inpatient), select **Request non-formulary medicine**, shown under **Search the formulary** when you may prescribe or order for this patient. (When you change an existing inpatient order the button is not shown.)
2. The dialog "Request non-formulary medicine" opens. In **Medicine** type part of its name or code, search, and choose it. In **Why this medicine is needed** write the clinical reason (at least 10 characters).
3. Select **Send for approval**. You see "The request was sent to the medical superintendent. Search for the medicine again once it is approved."
4. The medical superintendent decides it in **Approvals** (the request is titled "Non-formulary medicine" and shows the medicine, your reason, the patient and you). You can see it in **My requests** and withdraw it there while it waits.
5. When it is approved, search the formulary again: the medicine now shows the badge **Non-formulary, approved**, and you can add or order it as any other. All the other checks (allergy, duplicate, dose, interaction) still run.

Rules, and why:

- The approval covers **that patient only**, and only until the visit or admission ends or 30 days have passed, whichever comes first. A new visit or admission needs a new request.
- Only the doctor of the patient's visit (OPD) or a doctor who may order for the admission can request it. A request for a medicine that is in the formulary is refused ("This medicine is in the formulary: no request is needed."), and a second request for the same medicine and patient while one waits is refused ("A request for this medicine and patient already waits for the medical superintendent.").
- If the visit or admission ends, or the medicine is changed, before it is decided, the request cannot be approved ("Cannot be approved: visit or admission ended", "Cannot be approved: medicine changed"). Ask again.
- Approval does not make the pharmacy stock the medicine. The pharmacy and the medical superintendent see what doctors ask for in the **Formulary review**, to decide what to add to the formulary.

## Record the outcome of the visit

Every visit ends with an outcome, and **Finish visit** works only once you have saved one. On the consultation screen, the **Outcome** card asks "How does this visit end?". Choose one:

| Choice | What you give | What happens next |
|---|---|---|
| **No follow-up needed** | Nothing more (an optional note) | Nothing. |
| **Follow-up with a date** | **Follow-up date**: after today's visit date and at most 365 days ahead | The front office sees the patient on their **Follow-ups** list for that date. |
| **Referral to another department** | **Refer to department** (not your own), **Doctor (optional)** (leave "Any doctor of the department" if it does not matter), **Reason for the referral** | The front office sees it under **Referrals** and starts the patient's visit in that department with **Start visit**. |
| **Admission** | **Admit under department**, **Consultant** (a doctor of that department), **Ward type** (General, Semi-private, Private, ICU or HDU), **Urgency** (Routine or Urgent), **Provisional diagnosis**, and an optional **Note (optional)** | The admission desk sees it under **Admission requests**, with how long it has waited. |

1. Select your choice. The fields for it appear.
2. For an admission, the provisional diagnosis starts as the principal diagnosis of your consultation note. Select **Remove** to change it, search under **Search ICD-10 diagnoses** and select **Use**, or type free text under **Or type the diagnosis** (at least 3 characters) if the code is not known yet.
3. Select **Save outcome**. The card shows **Outcome saved**.

Rules, and why:

- **Only the visit's own doctor** records the outcome, and only while the patient is with you. Another doctor, the OPD nurse and the front office see it but cannot change it.
- **You can change it until you finish the visit.** Changing a referral or an admission to another choice **cancels** the referral or the admission request that was started: the card warns you ("Saving this cancels the referral that was started." or "...the admission request that was started."). After you finish the visit the outcome is fixed.
- **One outcome per visit.** A follow-up and a referral together are not supported yet: choose the one that matters most and say the rest in the note.
- **The admission desk starts the admission in the portal.** After your request it makes the estimate, takes the consent, sees to the deposit and allots a bed; you can follow the patient under **Inpatients**. A request that is already admitted in the portal cannot be cancelled by changing the outcome: the system refuses. Ask the admission desk to cancel the admission first.
- **The front office never sees your referral reason or provisional diagnosis.** They see only the kind of outcome, the follow-up date, and a referral's department and doctor. The admission desk sees the provisional diagnosis because it is needed to place the patient. Reading and changing the outcome is recorded with your name.

## Inpatients and Request transfer

**Inpatients** (menu group "Wards and beds"; Home tile: Admitted patients of your department: bed, ward, day of stay, and Request transfer.) lists the admissions of your own department. Choose **Show** (**In progress**, **In ward**, **All**) or search with **Find by IP number, UHID or name** and **Search**. Each row shows IP number, Patient, UHID, Department, Consultant, Ward and bed, Stay (for example "Day 3") and Status (**Started**, **Bed allotted**, **In ward**, **Cancelled**). Select the patient to open the admission page (breadcrumb **Inpatients**). You see the bed, the markers **ALLERGY**, **MLC** and **Emergency**, and no money beyond the deposit status.

To move a patient to another ward (once the patient is **In ward**):

1. On the admission page, on the **Transfer** card, select **Request transfer**. The box "Request a transfer" opens.
2. Choose **Ward type**, optionally a **Ward (optional)** ("Any ward of that type"), and **Urgency** (**Routine** or **Urgent**).
3. Write **Why is the patient moved?** and select **Request transfer**. (**Cancel** changes nothing.)

The card shows the transfer as **Waiting for a bed**; when the admission desk holds a bed it shows **Bed held**, and when the ward nurse of the new ward receives the patient it is **Done**. Until then, **Cancel transfer** (with **Why is it cancelled?**) withdraws it. A patient can have one transfer at a time ("This patient already has a transfer waiting."). Only a doctor of the patient's department can ask. The **Bed board** shows every bed, read only.

## The chart, round notes and inpatient orders

**Inpatients** now has the column **Ward care** (badges **Needs review**, the band, **Not seen today**, "Scored (time)", and the amber text "One sign scores 3: tell the doctor") and a link **Chart** on each patient who is In ward. The list header says "Patients needing a review first, then those not seen today. The list updates every 60 seconds." The admission page has the button **Open chart**. The chart is titled "Chart of (name)" and shows the card **Patient** (**Ward and bed**, **Consultant**, **Department**, **Stay**, **Allergies**, **Latest early-warning score**, **Observations due**, **Last round**, **Fluid balance today**). A doctor who can write rounds opens on **Rounds**. The banner also shows the field **Diet** (the diet in words, or "No diet order") and a red badge **Nil by mouth**. The tabs are **Rounds**, **Observations**, **Intake and output**, **Risks**, **Medicines**, **Orders and results**, **Diet** and **Handover**. You see only admissions of your own department; another department's gives "There is no chart at this address, or the patient is not in your ward or department. Open it from the list." Opening a chart is recorded under your name.

### Mark the allergies reviewed

On **Rounds**, the row **Allergy review for this admission** says "Reviewed in this admission (time) · (name)" or "Not marked reviewed in this admission yet." Read the allergy list (red badges "(substance): (reaction)", or **No known allergies**), then select **Mark reviewed** (it becomes **Reviewed**). Any doctor of the department may do it. The first round note needs a current review ("Allergies not reviewed" badge in orange until then). If the list changed after you reviewed it, review it again.

### Write a round note

1. On **Rounds** select **Write round note**. The panel **In view while you write** shows the **Latest observations** (the last three, with score, band and measures), **Fluid balance today** and **Orders and results**.
2. Fill **Findings** (optional), **Assessment** and **Plan**. The messages "Write the assessment" and "Write the plan" appear when empty. Line breaks are saved as spaces.
3. Select **Sign round note** (**Cancel** closes the form). The note is signed when saved. If you see "Not sure the note was saved", select the button again: it will not save twice.

Any doctor of the department who writes a round note counts as having seen the patient that day; there is no countersigning of a resident's note. A note shows the time and the author. **Show more** loads older notes. "No round note has been written for this admission yet." means there is none.

### Amend a round note

Only the author sees the button **Amend** on a note. The form has the same three fields and **Why is it amended?** ("Say why the note is amended"); select **Save amendment**. The note then shows the badge **Amended** and "Amended: (reason) · (time), (name)". Select **Earlier versions (n)** to read each earlier version ("Version N · (time), (name) · Amended: (reason)"); **Hide earlier versions** closes them. If someone else changed the note first, the system says it changed and reads it again: check it and try again.

### Order tests and imaging for an admitted patient

On the tab **Orders and results** the card **Place orders** is the same picker as in the OPD (**Search tests and procedures**, **Add (name)**, **Priority for (name)** Routine or Urgent, **Note for (name)**, **Clinical question for (name)** for imaging, at least 5 characters, **Remove**) with the button **Place orders**, which stays off until the allergies are reviewed ("Review the allergy list before ordering."). A test already ordered today shows **Ordered** and cannot be added again: a test may be ordered once a day for a patient, and "This test is already ordered today. Cancel it first if it should be done again." appears otherwise. You never type a price. An inpatient order is never held for payment: the phlebotomist collects it and the radiology desk books it at once, and the charge goes on the admission's account.

The table **Orders and results** shows each order with its progress (**Ordered**, **Collected**, **In the lab**, **Released**, **Booked**, **Done**, **Reported**, **Cancelled**), a red **Critical value** badge when there is one, the time and doctor in **Ordered**, and **Open report** (when you may read reports). The table updates every minute. Select **Cancel** to withdraw an order: write **Why is it cancelled?** (at least 3 characters), then **Cancel order** (**Keep the order** closes the box). The charge is reversed. An order cannot be cancelled once the sample is collected or the patient is checked in for the study ("too late"); a cancelled order shows "Cancelled: (reason)".

### Order medicines for an admitted patient

Open the tab **Medicines** on the chart. It lists every medicine ordered on this admission, the ones still in play first. If there is none it says "No medicine has been ordered on this admission yet." The list updates every 60 seconds.

**Order a medicine.**

1. Select **Order medicine** (shown only while the patient is **In ward** and you may order). The box "Order medicine" opens. If the allergy list is not reviewed, the box says "Review the allergy list before ordering", the search box is off and a row **Allergy review for this admission** with **Mark reviewed** is shown: read the list and mark it first.
2. In **Search the formulary** type a drug name, strength or form and select **Choose** on the result (**Choose another medicine** changes it). Only a medicine of the hospital's formulary, or one approved for this patient as non-formulary, can be ordered (see [Request non-formulary medicine](#a-medicine-that-is-not-in-the-formulary-request-non-formulary-medicine)).
3. Fill **Dose** (the unit shows beside the box), **Route**, **How often** (**OD**, **BD**, **TDS**, **QID**, **HS**, **SOS (when needed)**, **STAT (once, now)**) and **Days** (1 to 14; not asked for STAT). The dose times of each frequency are fixed by the hospital; you cannot choose a clock time. **Start** is optional: leave it empty to start now (up to 24 hours ahead). Tick **Give the first dose now** if the first dose should not wait for the next dose time (not offered for STAT and SOS). For an SOS order also write **When it may be given (indication)** and **Least hours between doses** (1 to 24). **Instructions** are optional.
4. Select **Check**. Nothing is saved yet. The block **Checks** shows:
   - **Allergy:** "no match" or "matches (substances)";
   - **Dose:** "in range", "No dose rule" or "Dose outside the range (single a to b, up to c a day)". **No dose rule** means the system did not check the dose: you must. The newer inpatient medicines have no dose rules until the hospital approves a rule set;
   - **Already ordered:** the same medicine (generic) is already active on this patient: "stop the current order first, or use Change". A second order of the same generic cannot be saved (except a one-off **STAT**);
   - **Interactions** with the patient's other active orders: **Major** or **Moderate**, with the advice, or "none found with the other active orders". The badge **Provisional interaction list** means the pharmacy committee has not yet approved the list: it is short and may miss a pair;
   - "Stops on (time)": the end of the course.
5. A reason box appears for each check that needs one: **Reason for the allergy match**, **Reason for the dose outside the range**, **Reason for the major interaction with (other medicine)**, at least 3 characters each. A **Moderate** interaction needs no reason. Until they are given the box says "Give each reason above (at least 3 characters) before saving."
6. Select **Place order** (**Cancel** closes the box). **Place order** stays off until you have pressed **Check** on what is in the form, the allergies are reviewed, the reasons are given and there is no duplicate. Changing any field makes the checks stale: press **Check** again. If the screen says "Not saved: a check needs a reason. Run Check again…", the checks changed while you wrote (for example the allergy list): press **Check** again.

Your reasons are saved with the order and the pharmacist reads them. They do not stop the pharmacist from rejecting the order.

**What the card shows.** Each order is a card titled with the drug, a sentence such as "1000 mg, IV, BD", a red badge **High alert** for a high-alert medicine (the hospital's default: insulin, heparin, potassium chloride and morphine), and a status badge:

| Status | Meaning |
|---|---|
| **Waiting for the pharmacist** | Saved; the pharmacist has not verified it. Nothing is dispensed. |
| **Waiting for the second check** | A high-alert order the first pharmacist verified; a different pharmacist must check it too. |
| **Verified** | The pharmacy accepted it. The nurse can give doses once the pharmacy has sent the medicine to the ward. |
| **Rejected by pharmacy** | The pharmacist did not accept it. The card says "Rejected by pharmacy: (reason). Order it again if it is still needed." It cannot be changed; place a new order. |
| **Stopped** | A doctor stopped it: "Stopped (time) by (doctor): (reason)". |
| **Completed** | The last day of the course has passed. |

The card also shows who ordered it and when, who verified it ("Verified by X, second check by Y"), the checks as they were saved with your reasons, and the supply: "Supplied N, given N, returned N, left N. Covers the next 24 hours." or "Does not cover the next 24 hours." You see no price. Under the card is the grid of dose slots for the day; the buttons **Yesterday**, **Today** and **Tomorrow** switch the day ("Doses of (date). Times are hospital time."). Each slot reads "(time) · (state)": **Not due**, **Due**, **Overdue**, **Missed**, **Given**, **Held**, **Refused** or **Missed, closed**; a charted slot also shows who charted it and when ("(late entry)" if it was entered more than 30 minutes after the dose). A dose entered in error is shown struck through, with "Entered in error: " in front. An SOS order has no slots: it shows "When needed: (indication), at least N h apart", the last dose and "Next allowed (time)". You only read the slots; the nurse charts them.

**Stop an order.** Select **Stop** on the card, write **Why is it stopped?** (at least 3 characters) and select **Stop order** (**Keep the order** closes the box). A stopped order gives no more doses after the stop. Medicine already on the ward can be returned by the nurse.

**Change an order.** Select **Change**: the same box opens with the order's values and keeps the same medicine (to change the medicine, stop it and order again). Run **Check**, then select **Save the change**. The old order is stopped and the new one replaces it; the pharmacist must verify the new order. If the order was changed on another screen first, the box says so: read it again.

**Missed doses and rejections.** A dose the nurse did not chart shows **Missed**; the nurse then closes it with the reason (**Missed, closed**). **Inpatients** (column **Ward care**) shows **Missed doses: N** and **Rejected by pharmacy: N**. The head of department sees the same counts in **Ward rounds**. Look at them on your round: a missed dose of an important medicine, or a rejected order, is yours to act on. Nobody is messaged.

### A critical value of your patient

A critical value of an admitted patient reaches the ordering doctor as an alert on the bell (see [Critical value alerts](#critical-value-alerts)): acknowledge it there, which stops it going up a level. The chart has no **Acknowledge** button for it and doctors have no **Critical values** page: the entry itself is closed when the lab technician or the radiologist records who was told.

### Review a high early-warning score

The early-warning score is worked out by the system from the nurse's observations; the band (a badge) and **Needs review** are never typed. When the score is Medium or High and no review is recorded, the patient shows **Needs review** on **Inpatients**, **My ward** and the chart, with the alert "A doctor's review is needed". Open the tab **Observations**; on the flagged row select **Record review**, write **What was done** (3 to 500 characters) and select **Record review** (**Cancel** closes the box). The row then shows "Reviewed by (name), (time): (note)". A score where only one sign scores 3 (amber "One sign scores 3: tell the doctor") is a flag; it needs no review. A row marked **Entered in error** does not count. The scale is provisional until the hospital's clinicians approve it ("Provisional scale: ...").

### Read the diet and the handover notes

- **Diet tab.** The card **Current diet** shows the diet in words (for example "Soft, diabetic, vegetarian"), the badge **Nil by mouth**, or the badge **Diet to confirm** once a nil by mouth time has passed without a new order. Its lines show **Fluid limit N mL a day**, **Energy N kcal**, **Protein N g**, **Food allergies for the kitchen**, **Nil by mouth reason**, **Instructions** and "Ordered by (name) (Ward nurse or Dietician), (time)". The card **History** lists earlier diets with who ordered them and when. With no order it says "No diet order. Order the diet so the kitchen knows." There is no **Order diet** or **Change diet** button for you: tell the ward nurse what the patient may eat, or ask the dietician. A **Nil by mouth** badge is also a reason the nurse may hold a dose as **Nil by mouth**.
- **Handover tab.** "Handover notes" lists the nurses' handover notes about this patient from the last 3 days, as "(ward): (shift)" with a status badge (for example **Accepted**), the note in four parts (**Situation**, **Background**, **Assessment**, **Recommendation**) and any addenda. They are read only. "No handover note since (date)." means none. Read them before your round: they say what the night or evening nurse thinks you should know.

### Not seen today

A patient with no round note written by a doctor of the department since midnight (hospital time) shows **Not seen today**. The head of department sees the whole department in **Ward rounds**.

## Critical value alerts

When the lab verifies a critical value, or the radiologist releases a critical finding, for a test or study **you ordered**, the system raises an **alert** and tells **you** first: the number on the **bell** at the top right goes up and the alert is in **My alerts** (menu under your name). If the doctor who ordered is away, the alert goes up as below. Nobody is sent an email or SMS: look at the bell.

1. Open **My alerts** (the **Open** tab) or select the bell. The row shows the kind (**Lab critical value** or **Radiology critical finding**), the badge **Critical**, the title (for example "Critical value: HB critical low"), the patient as "name (UHID)", **Level** 1 and **Due** (30 minutes after it was raised). Select the title to see who it has reached and its timeline.
2. Select **Acknowledge**, write an optional **Note** ("Optional: what you did or will do") and select **Acknowledge**. This records you by name and **stops the alert going up**. If you do nothing, after **30 minutes** it goes to the heads of your department, and after **15 more minutes** to the medical superintendent (the alert shows **Overdue** when its time passes; the check runs every 5 minutes).
3. Acknowledging the alert does **not** close the lab or radiology entry. The entry is closed when the technician or radiologist records who was told, or, for an outpatient visit, when you select **Acknowledge** on the red banner of the **Lab results** or **Imaging** card of that visit. Either of these **settles** the alert (status **Settled by its source**), and it leaves your **Open** tab. **Open** on a row takes you to the visit when the test was ordered in an outpatient visit; for an admitted patient or an emergency case there is no screen to open, so the row has only **Acknowledge**.

Only a person the alert has reached can acknowledge it: "Only a person the alert has reached can acknowledge it. Seeing every alert does not give that right." If the lab or radiology already closed the entry you see "This alert was just acknowledged, settled or cancelled. Reload the list."

## Devices, and patients in the ICU

**Devices on any patient.** The chart of every admitted patient of your department, in a ward or in the ICU, has the tab **Devices**. Select **Record a device** to record a **Ventilator**, a **Central line** or a **Urinary catheter** you or someone else put in: the **Type** (for a central line, the **Site**), the **Side** (**Left** or **Right**), **Put in at** (up to 48 hours ago; older needs the note **Why is it recorded late?**), **Where** and **Put in by**, then **Save device**. When it comes out, select **Remove** on its row (**Taken out at**, **Why**, then **Remove device**). Only one ventilator and one urinary catheter can be in place at a time; several central lines can. A removal is recorded once and cannot be changed, except with **Mark as entered in error** (with the reason). The tables are **Devices in place** (badge "Day N", day 1 being the day it went in), **Removed devices** and **Entered in error**. Device days for the hospital's infection surveillance are counted from these records at the midnight census: a wrong or missing record gives a wrong count, so keep them true.

**When your patient is in the ICU.** The patient stays under you (the consultant) and your department while in an ICU bed. The chart then also has the tab **ICU** (the hourly flowsheet of the last 24 hours: MAP, CVP, the Glasgow coma score "GCS 9T", "RASS +1", pupils, ventilation, infusions, intake and output, the early-warning score). You read it; the ICU nurse and the **ICU doctor** record the hourly entries (the role of a department doctor does not include them; see [the ICU doctor guide](icu-doctor.md#the-icu-tab)). The **ICU doctor** of the unit is a second doctor of the same patient: he reads the chart, writes round notes (which count as the patient being seen today), orders tests, imaging and medicines, reviews a high early-warning score and acknowledges a critical value, and records the devices. You remain the consultant: you can still write, order and record on the patient, and you are the one who requests a transfer (the ICU doctor cannot). When the patient leaves the ICU for a ward the ICU doctor no longer sees the patient; the **ICU** tab stays on your chart as history. The ICU doctor cannot add to the allergy list: you do. Nobody is messaged when a patient is moved: look at **Inpatients**.

## OT bookings and the operation note

An operation for an admitted patient is booked from the chart, then confirmed, then run by the OT nurse on the day. You book and write the note; the anaesthetist records the pre-anaesthetic check; the OT nurse runs the case.

### The OT tab of the chart

Open the chart of a patient of your department and select the tab **OT**. It lists the patient's bookings, each with its status (**Booked**, **Confirmed**, **In theatre**, **Closed** or **Cancelled**) and the links **Open the booking** and, once the patient has been checked in, **Open the case**. The button **Book OT** books a new one. You can book only for a patient who is in a bed of the ward and belongs to your department.

### Book OT

1. Select **Book OT**. Choose the **Procedure** (the hospital's list of operations) and write **What exactly will be done**. Choose the **Side** (left, right, both sides or not applicable).
2. Choose the **Surgeon** (a doctor of the department), optionally an **Assistant (optional)** and an **Anaesthetist (optional)**, and the **Planned anaesthesia (optional)**.
3. Choose the **Theatre**, the **Date** and the **Duration (minutes)** (15 to 720). **Free times of this theatre** lists the gaps as buttons such as "09:00 to 14:00"; select one to fill **Start time**, or type the start time. The operation must fit in one gap, cannot be in the past, and can be booked at most 30 days ahead.
4. If an implant is needed, search for it with **Find an implant** and **Search implants**, then select **Add implant** and choose it in **Implant n** with **Quantity of implant n**. **Remove implant n** takes one off. **Implants note (optional)** and **Notes (optional)** are free text. The implants listed are a request: they are not taken from stock until the OT nurse records them.
5. Select **Book** (**Cancel** closes the dialog). The booking is **Booked**.

"That theatre is already booked at that time. Choose another time or theatre." means someone else got the slot first: a theatre is never held by two bookings at the same time.

### Confirm the booking

The **OT booking** page (**Open the booking**) has the card **Booking** and the card **Pre-anaesthetic check and consent**, with the badges **Pre-anaesthetic check: fit** or **waiting** and **Procedure consent: recorded** or **waiting**. While the booking is not confirmed, "The booking is confirmed when:" lists what is missing. The booking becomes **Confirmed** by itself when both are done: the anaesthetist's latest check says fit (or fit with conditions) and was signed no more than 7 days before the operation, and your consent is recorded. Nobody can check the patient in before that.

**Procedure consent.** In the card **Procedure consent** fill in **Form number (from the paper form)**, choose **The patient** or **A relative** (then **Relative's name**, **Relationship to the patient** and **Relative's mobile number**), **Language it was explained in** and **Signed on** (not in the future and at most 7 days ago), and tick **The consent includes anaesthesia** if it does. Select **Record consent**. A booking has one live consent. **Void consent** opens "Void this consent?": write **Why is it voided?** and select **Void consent** (**Keep it** backs out). Voiding sends the booking back to **Booked**, and a new consent can then be recorded.

**Reschedule** (a button on the booking) changes the theatre, the date, the start time or the duration while the booking is **Booked** or **Confirmed**: fill **Why is it rescheduled?** and select **Reschedule** (**Keep the time** backs out). The check and the consent stay. **Cancel booking** asks "Cancel this booking?" and **Why is it cancelled?**; the theatre is free again. A booking already in theatre cannot be rescheduled or cancelled. "This booking was changed on another screen just now (cancelled, started or already updated). It has been read again..." means someone else changed it first.

**OT schedule** (menu "Operation theatre") shows your department's bookings for a **Date** (**Previous day**, **Next day**, **Today**), one table per theatre, with the columns **Time**, **Patient**, **Procedure**, **Surgeon**, **Anaesthetist**, **Status**, **Check** and **Consent**.

### On the day: the case and the operation note

The OT nurse checks the patient in with the wristband and runs the case. You open it with **Open the case** (on the booking or the OT tab). The case page has the cards **Times**, **Surgical safety checklist**, **Anaesthesia record**, **Operation note**, **Consumables and implants used** and **Close case**.

- **Checklist.** If you are the booking's surgeon, you may complete a phase with **Complete sign-in**, **Complete time-out** or **Complete sign-out** (the nurse and the anaesthetist may too). A doctor of your department who is not the booking's surgeon cannot. A **No** on a safety item needs a reason.
- **Anaesthesia record.** You can write it only when the anaesthesia is **Local anaesthesia** and you are the booking's surgeon. Otherwise it is the anaesthetist's.
- **Operation note.** Fill **Procedure performed**, **Side**, **Findings**, **Steps of the operation**, **Specimens sent (optional)**, **Estimated blood loss in ml (optional)**, **Complications (optional)** and **Post-operative instructions (optional)**. "The implants used are listed on the note by themselves, from the lines recorded under Consumables and implants used." Select **Save note** as often as you like. When it is final, select **Sign**: the dialog "Sign the operation note?" says it is signed in your name, now, and cannot be changed afterwards. After signing, the box **Addendum to the operation note** and **Save addendum** let you add to it, also after the case is closed. The signed note shows "Implants: (item), batch (no), serial (sn)". "Someone saved this record while you were writing..." means another doctor saved it: read it and save again.
- **Close case.** The OT nurse closes the case once your note and the anaesthetist's record are signed. The procedure, anaesthesia and theatre time are then charged to the patient's account; you see no price.

## Discharge: advice, summary and signing

The chart has a tab **Discharge** (it shows when your login may read discharge). A patient of another department is not found. The tab has four cards: **Discharge advice**, **Discharge summary**, **Clearances** and **Bill and gate pass**. The last two belong to the nurse, the pharmacist, billing and the cashier: you only read them, and they show no money. The tab reads again every minute. A patient whose stay has ended shows "The stay has ended; the steps below can still be recorded. It can still be read and printed." Below these cards is **Other ways the stay ends** (see [Other ways a stay ends](#other-ways-a-stay-ends-lama-referral-out-death)).

### Advise discharge

1. In **Discharge advice**, fill **Expected departure** (the date and time the patient is expected to leave; not more than 7 days ahead). **Note (optional)** is for anything the others should know.
2. Select **Advise discharge**. The card shows the badge **Fit for discharge**, "Advised (time) by (name). Expected departure (time)." and "Advice to now: (clock)". The system sets the advice time itself: you cannot type it. After the patient has left the clock reads "Advice to departure".

If the expected time changes, select **Change expected departure**, enter the new time (and, if you wish, **Reason (optional)**), then **Save the new time** (or **Cancel**). The advice time does not move: the clock keeps counting from the first advice. If the patient is not fit after all, select **Withdraw advice**, write the reason in **Why is the patient not fit to leave?** (at least 10 characters) and select **Withdraw advice** again (or **Cancel**). You can withdraw only until the gate pass is issued. Withdrawn advice stays under **Earlier advice**, struck through. A withdrawal cancels nothing else: the summary draft, the clearances and the bills stay, but the final bill, the gate pass and the signing of the summary all need a live advice, so advise again when the patient is fit.

### Write the discharge summary

Any doctor of the department may start it (and, for a patient in the ICU, the ICU doctor of the unit). There is one summary for each admission, with versions.

1. In **Discharge summary** select **Start the summary**. The editor opens with the title "Summary draft (version 1)".
2. The system fills in by itself, and you cannot type over: the header (patient, UHID, age and sex, IP number, admission date, department, consultant, ward and bed, discharge date), the provisional diagnosis (the reason on the admission request), the closed operations of the stay and the patient's allergies. Under **Key results to include** it lists the released lab and imaging reports of the stay: tick the ones to print. You never type a result value.
3. You write: **Final diagnoses** (**Add a diagnosis**), **Bedside procedures** (**Add a procedure**), **Course in hospital**, **Condition at discharge** (Improved, Stable, Unchanged or Deteriorated) with **Condition notes**, the medicines, **Follow-up date** and **Follow-up instructions**, and the advice: **Advice: diet**, **Advice: activity** and **Advice: warning signs to return for**. Blank lines are dropped.
4. For the medicines select **Fill from current orders**: it replaces the lines with the patient's verified medicine orders that are not stopped (the medicine name and strength), and you edit them. **Add a medicine** adds a line (**Medicine**, **Dose**, **Route**, **How often**, **Days**, **Instructions**); **Remove medicine** takes one away. These lines are advice printed on the summary, not a prescription the pharmacy dispenses.
5. The follow-up date must be after today ("The follow-up date must be after today"). No price appears anywhere on the summary.
6. Select **Save draft**. You can come back to it later.

### Sign the summary

Only the patient's consultant or the head of the department signs ("Only the patient's consultant or the head of the department signs the summary."). A resident and the ICU doctor draft only: they do not see **Sign summary**.

1. Save the draft first ("Save the draft before signing."). **Sign summary** stays off until you do.
2. The list **Needed before signing** shows what is missing: "Add at least one final diagnosis", "Write the course in hospital", "Choose the condition at discharge", and "Advise discharge before signing the summary".
3. Select **Sign summary**. The dialog **Sign the summary** says "Signing freezes this version. To change it afterwards you amend it, which makes a new version." Select **Sign summary** in it.
4. The card shows the badge **Signed** and "Version N, signed by (name) (time)". The system fills the header and the allergies as they are at that moment and freezes them with the version.

If the system answers "The summary cannot be signed yet:", it lists every reason at once.

### Amend a signed summary

1. Select **Amend summary**, write the reason in **Why is the summary amended?** (at least 10 characters) and select **Start the amendment**.
2. Edit the new draft and **Save draft**, then sign it as above. Until the amendment is signed, the earlier signed version stays in force ("This version stays in force until the amendment is signed.") and the gate pass does not wait for it.

The table **Summary versions** (**Version**, **Status**, **Drafted by**, **Signed**) lists them all. **View version N** opens an older one, and **Print version N** prints it. Only one draft can be open at a time ("A summary draft is open already. The tab has been read again.").

### Print the summary

Select **Print summary** (it is offered for a signed version only: "Only a signed summary can be printed."). The page is plain A4: "GEIMS", "Discharge summary", "Version N", the sections, "Signed by (name) on (time)" and "Printed (time) by (name)". Opening and printing are recorded under your name.

### What happens after you advise discharge

1. The ward nurse records the **Nursing clearance** and the pharmacist the **Pharmacy clearance**.
2. The billing desk makes the **final bill** once those are done and nothing is pending (a lab test not yet reported, an imaging study not yet done, an operation not yet closed, a returned medicine waiting for the pharmacist's check, a charge with no price, or a night not yet counted). If a test you ordered is still pending, the bill waits for it: cancel what is no longer needed.
3. The cashier takes what is due (or the billing head approves a **discharge credit**) and issues the **gate pass**, which also needs your signed summary.
4. The ward nurse records **Patient left** when the patient shows the gate pass at the ward. The bed goes to cleaning, and the medicine orders that were still active are stopped with the reason "Discharged".

You can follow every step on the **Discharges** page.

## Other ways a stay ends: LAMA, referral out, death

A stay can end in other ways than a discharge. On the chart's **Discharge** tab, below the readiness panel, the card **Other ways the stay ends** records them. It is shown to the treating doctors (a doctor of the patient's department, or the ICU doctor of the patient's unit; see also [the ICU doctor's guide](icu-doctor.md)). While nothing is recorded it says "Nothing is recorded: the stay has not ended in any other way (LAMA, referral out, absconding or death)." and offers the buttons **Record LAMA**, **Refer out**, **Record death** and **Record absconding** (the last is the ward nurse's: you will see it only if your login holds it). Only one record can be live for a patient. The system sets the time of the record itself; the time of the event (death, the form signed) you enter, never in the future and never before the patient reached the ward.

Recording any of these ends the live **Discharge advice** ("Stay ended: ..."), voids a gate pass that was valid, and stops the medicine orders and cancels the orders not started (a lab test with no sample, a study not booked or still only booked, an operation with no case) with the reason "Stay ended: ...". Tests already in progress finish and their results still reach the record. **Dues never stop any of these**: the card shows "Dues when recorded: Settled", "Dues outstanding" or "Panel: billed to the payer", worked out by the system, and billing follows them up. A record shows a table **Steps** (**Step**, **Done**, **When and by whom**) with the badges **Done**, **Not yet** and **Overdue**, and its status: **Recorded**, **Stay ended**, **Withdrawn** or **Voided**.

### Record LAMA (left against medical advice)

1. Select **Record LAMA**. Tick "The patient or relatives were counselled about the risks of leaving" (required). **Counselled by** is blank for you; choose another doctor if they did it.
2. Write **Risks explained** (at least 20 characters). Choose the **Reason for leaving** (Financial, Wants another hospital, Not satisfied with the care, Family reasons, Feels better, Other) and write **Reason in words**.
3. **Who signed the LAMA form**: **The patient** or **A relative**. A relative must sign for a patient under 18, or tick "The patient is not able to sign (a relative signs)"; then fill **Relative's name** and **Relation to the patient**.
4. Choose the **Witness** (a member of staff other than you), **Form signed at**, and, if the paper form is numbered, **Paper form number (optional)**. Select **Record LAMA**.

The patient is still in the ward until the nurse records **Patient left**; medicine doses go on until then. **Print LAMA form** prints "Left against medical advice (LAMA) form" with the reason, the risks and the signature lines (opening it is logged). If the patient decides to stay, select **Withdraw**, write **Why (at least 10 characters)** and select **Withdraw**: the record is withdrawn and its review is voided (medicine orders were not stopped yet). After the patient has left, a withdrawal is refused ("not in the ward"). A discharge summary for a LAMA may be written and signed ("LAMA summary"), but it is not required.

### Refer out

1. Select **Refer out**. Choose **Reason for referral** (no bed, no ICU bed, no specialist, no facility, the patient's wish, other) and write **Reason in words**.
2. Fill **Receiving hospital**, **Accepted by (name)**, **Accepting department** and, if known, **Their phone (optional)**. Tick **Acceptance is confirmed** (then **Acceptance confirmed at**).
3. Choose **How the summary is sent**, the **Transport** (hospital ambulance, another ambulance, own), the **Escort** (doctor, nurse, none) and the **Condition at referral** (stable, serious, critical). Select **Refer out**.

The **referral summary** (the discharge summary, printed as "Referral summary") must be signed, as in [Sign the summary](#sign-the-summary), before the nurse can record **Patient left**: otherwise it says the referral summary is not signed. **Print referral letter** prints the "Referral letter". **Withdraw** works as for a LAMA.

### Record death

1. Select **Record death**. Fill **Time of death**, tick **Resuscitation was attempted** if so (with **Resuscitation note**).
2. Fill the cause as on the certificate: **(a) Immediate cause** (required), **(b) Due to (antecedent cause)** and **(c) Due to (antecedent cause)** (optional), each with **Approximate interval**. The line "Underlying cause (the last line filled): ..." shows what the system will take as the underlying cause; you never type it. Add **Other significant conditions (optional)** and the **Manner of death**.
3. Tick **This is a medico-legal death** for a sudden, unnatural or suspicious death (a **Medico-legal note (optional)** may follow). A case already marked medico-legal in the emergency department stays marked, and the mark can never be removed.
4. Select **Record death**.

At that moment the system stops the medicine orders ("Died"), ends the diet, cancels orders not started, closes the discharge advice, marks the patient **Deceased** (the banner and the registration search show a dark badge "Deceased" with the date; no new visit, appointment, admission or clinical entry is possible, and future appointments are cancelled with the reason "Patient died"), and opens the death review for the review committee. The patient stays in the bed until the nurse records **Body left the ward**. Round notes, the allergy review, a medicine return and the discharge summary can still be written.

Then: **Sign certificate** (the dialog lists the cause; select **Sign certificate**). A signed certificate cannot change: **Amend certificate** asks **Why the certificate is amended (at least 10 characters)** and the cause lines, and makes a new version. **Print certificate** prints "Medical certificate of cause of death". The consultant or the head of the department signs the discharge summary, which for a death is printed as "Death summary" (**Print death summary**); write and sign it **before the body leaves the ward**, because the summary cannot be started afterwards. **Relatives informed**: you or the nurse may record it. Choose the name, **Relation**, **Phone (optional)** and **Told at**; or tick "No relative is known" and write the **Note (what was tried, at least 10 characters)**. The ward nurse records **Body left the ward** and **Body handover**; medical records records the registrar report. The **Steps** table shows each as **Done**, **Not yet** or **Overdue** (the registrar report is due 21 days after the date of death).

### Propose correction (a death recorded in error)

Only until the body has left the ward. Select **Propose correction**, write **Why the death was recorded in error (at least 20 characters)** and select **Send for approval** (you may have to confirm your password). The medical superintendent decides in the **Inbox** ("Death recorded in error"; see [the medical superintendent's guide](medical-superintendent.md)). The card says "A correction of this death is waiting for approval." If approved, the death record becomes **Voided** ("Recorded in error. Voided by approval ..."), the **Deceased** mark goes, and the review is voided. Medicine orders stop and cancelled orders stay stopped and cancelled: order again what is needed, and advise discharge again if the patient is to go home. If the body has left the ward it says the correction is too late; tell the medical superintendent in words. Only the recording doctor or the head of the department may propose, never the one who approves.

### What the nurse and the others do next

- LAMA and referral: the ward nurse records **Patient left** (no gate pass); billing makes the final bill and the cashier takes the settlement or a refund is requested without a gate pass.
- Death: the ward nurse records **Relatives informed** (if you did not), **Body left the ward** and **Body handover**; the body is never held for dues. A medico-legal body goes to the mortuary or is handed only to the police.
- Medical records: the registrar report. The medical superintendent and the quality team: the review (a **Death**, **LAMA** or **Referral out** review, due 7 days after the event for a death or LAMA, 14 days for a referral). The head of your department sees the reviews of its own department.
- A deceased patient's cause of death and the certificate are shown only to the staff concerned; opening or printing them is logged.

## Prescriptions, Formulary and Vendors (read only)

- **Prescriptions** (under "Pharmacy") lists today's signed prescriptions of every doctor, newest first, with **Open** to read the lines. A doctor has no **Dispense** button: dispensing is the pharmacist's. To write or cancel your own prescription use the consultation screen. Opening a prescription is recorded with your name: open only your own patients' prescriptions.
- **Formulary** has the tabs **Medicines**, **Generics** and **Dose rules** (the version the prescription checks use, with a **Provisional** or **Approved** badge). You can search and read them. You have no **Propose a new medicine** or **Propose a change** button: the pharmacist proposes and the medical superintendent approves. If a medicine you need is missing, ask the pharmacy. A medicine with a change waiting shows **Waiting for approval**.
- **Vendors** lists the suppliers with **Active** or **Inactive**. There is nothing for a doctor to do there.

## Find a patient

Search by UHID, mobile number, # and the old hospital number, or name and age (for example "asha rao 34 f"). See [Find a patient](front-office.md#find-a-patient) in the front office guide for the details and messages.

Open a patient to see the **registration details** and the **Patient** banner (including recorded allergies).

A record that says "This record was merged into UHID (number) on (date). It takes no new work: open the surviving record." is a duplicate or a temporary record that was joined to the person's own. Open the surviving record. Its allergies, including those that were recorded on the merged record, are on the survivor's list, and the card **Merged records** names each merged UHID. If you were already seeing a patient on the merged record, the visit carries on to its end. Report a merge you think is wrong to the medical records officer: a merge can be reversed, but only with a second person's approval.

The **Visits** card on the record lists the patient's OPD visits of the last 90 days (Date, Department, Doctor, Visit type, Token, Status). If the patient's record had a duplicate or a temporary emergency record that was merged into it, the visits of that record are listed too, with "from UHID (number)" under the date. Select a date to open the visit: department, doctor, consultation, payer, token, the fee's status (not its amount) and the times it was created, called in and finished.

You cannot register patients, correct their details, or make or cancel visits: the front office does that.

<!-- screenshot: a patient's record as a doctor sees it, with the banner and Registration details -->

Every search, and every patient record you open, is recorded with your name. Open only the records of patients you are caring for.

## Your own price for a service

For some services (for example a consultation), the hospital can set a price for a particular doctor. Billing staff do this, with a billing head's approval, using your employee number. It works only while you are Active (or On notice), have a working login, hold the Doctor role and have a current verified Medical (doctor) registration. You do not need to do anything in the system for it.

## When your registration expires, is revoked, or your name changes

Your Doctor role stops working at once when:

- your registration reaches the end of its **last valid day**;
- HR **revokes** it (for example if the council suspends it); or
- HR **changes your name** on your staff record (for example after marriage). A registration counts only under the name it was entered with, so HR must enter it again under the new name and an HR manager must verify it.

When the page next loads, the menu shows only Home, Home says "No tasks yet", and My queue and Find a patient say "You do not have access to this screen." The role is not removed: it starts working again, without IT doing anything, as soon as HR enters your **renewed** (or re-entered) registration and an HR manager verifies it. Until then, "Your roles" in the menu under your name no longer lists Doctor (OPD).

HR sees a warning 30 days before your registration's last valid day. Give HR your renewed certificate before then, so there is no gap.

## Records to complete

After a stay ends, the medical records officer checks that its record is complete and closes it within 7 days of the end. Whatever is still missing and is yours to fix appears on **Records to complete** (menu, group "Wards and beds"). You see the ended stays of your own department that have items owned by the doctor (a signed round note, no unsigned draft such as a discharge summary or an operation note, every lab and radiology order finished, the signed discharge, referral or death summary, the referral letter, the death certificate, the medico-legal register entry).

1. Open **Records to complete**. The line says: "Ended stays with something still missing from the record. Medical records closes a record within 7 days of the end; later ones are overdue."
2. The table **Records to complete** has **Patient** (name, UHID, IP number), **Department**, **Ended** (the date, "N days since the end", and ", overdue" in red) and **Missing**: each missing item, who owns it (a badge: **Doctor**, **Nursing**, **Operation theatre team**, **Medical superintendent** or **Medical records**) and where it is fixed. **Show more** loads the next page.
3. Select **Open the chart** to read the stay's chart, or **Open Stay ends** where the item is fixed on that page.
4. Fix each item where it says. Examples: sign the discharge summary on the chart's **Discharge** tab; sign the certificate of cause of death on **Stay ends**; write a round note on the chart; ask the laboratory or radiology to release a pending report, or cancel the order. The chart and the **Stay ends** page of an ended stay still accept the entries that the record lists as missing (for example a signature on a summary or certificate). A lab or radiology report is released by its own department.
5. An item that can no longer be fixed shows "Only medical records can accept this as missing". Tell the officer; they accept it with a reason.

When nothing is waiting the page says "Nothing is waiting for you: every ended stay of yours is complete."

**A closed record refuses changes.** Once the officer closes the record, the stay's clinical entries (round notes, orders, medicines, the discharge and stay-end records, the OT records and the handover addenda) cannot be added or changed. You see "This medical record is closed, so this cannot change." To change it, ask the medical records officer to propose a **reopening**; the medical superintendent approves it, you make the entry, and the officer closes the record again. Ask early: a reopening needs a reason of at least 20 characters. A lab or radiology amendment is not locked.

## My scorecard

Once a month the system builds your **scorecard** for the month before, if you saw outpatients, were consultant of an admission or a stay that ended, or operated. You see it first. The whole subject is in [The monthly MIS](../monthly-mis.md).

1. The bell says "Your scorecard for November 2026 is ready". Under your name select **My scorecard**, and choose the **Month** if you have more than one.
2. Read **Your numbers**. A badge instead of a number (**Not signed**, **Needs re-signing**, **No data source**, **No data**) says why there is none. The feedback average shows from 5 answers.
3. The department figure shows only when your department has at least 3 doctors with a scorecard; otherwise "Not shown: fewer than 3 doctors in the department". You never see a colleague's numbers.
4. The page says "Shared with your head of department and the president on …". Until then, if a number looks wrong, write in **Your query** (5 to 500 characters; **do not write patient names or numbers**) and select **Raise a query**. You may raise up to 3 queries. The medical superintendent's answer appears under the query. An answer does not change a number.
5. After the scorecard is shared, no more queries can be raised: "This scorecard was released, so queries can no longer be raised on it."

## Messages you may see

| Message | What to do |
|---|---|
| No tasks yet: Your login has no screens to work in yet. Ask IT to give you the access your job needs. | If you had the Doctor role, your registration may have expired, been revoked, or stopped counting after a name change: ask HR. Otherwise ask IT. |
| You do not have access to this screen. Ask IT if you need it. | As above. |
| This patient is not in your queue any more. The list has been read again. | The visit is not yours (or no longer exists). Check the list. |
| This visit has moved on (for example it was paid, cancelled or called in on another screen). It has been read again. | Someone (perhaps you, on another screen) already did this step. Check the list. |
| Someone else changed this visit just now. It has been read again: check it, then try again. | Check the list, then select the button again if still needed. |
| Write and sign the consultation note before finishing the visit. | Open **Consultation**, review allergies, add at least one Principal diagnosis, sign the note, and then select Finish. |
| Record the outcome before finishing | Open the **Outcome** card, choose how the visit ends and select **Save outcome**, then select Finish. |
| Choose the outcome of this visit / Choose the follow-up date / Choose the department / Choose the consultant / Choose the ward type | Fill in the field shown, then select **Save outcome**. |
| The follow-up date must be after the visit date / The follow-up date can be at most 365 days ahead | Pick a date in range. |
| Choose another department than this visit's own | A referral goes to a different department. Choose another. |
| Say why the patient is referred | Write the reason for the referral. |
| Choose a diagnosis from the list or type one | Give the admission's provisional diagnosis. |
| The outcome was changed on another screen just now. It has been read again: check it, then save again. | Check the outcome that was read again, then select **Save outcome**. |
| Only the visit's own doctor can record its outcome. Reload the page. | The visit is not yours, or it is not with you now. |
| Not sure this was saved | Select **Retry**: it will not create a duplicate. |
| Review the allergy list before ordering | Select **Mark reviewed** in the Allergies panel, then place the orders. |
| Not placed: the allergy list changed after it was reviewed. Review it again, then place the orders. | Review the allergy list again. |
| One of these is already ordered in this visit. | Remove it from your selection. |
| Not sure the orders were placed | Select **Retry**: it will not place them twice. |
| Allergies not reviewed (on the chart) | Select **Mark reviewed** on the **Rounds** tab, then write the note or place the orders. |
| This test is already ordered today. Cancel it first if it should be done again. | Leave it; or cancel today's order with a reason and order again. |
| Already ordered: stop the current order first, or use Change. (the medicine), on the order form; "... or use Change on it. The list has been read again." if the order was sent anyway | The patient already has an active order of the same generic. Stop it or use **Change**. |
| This order was changed on another screen just now… | The pharmacist verified or rejected it, or another doctor changed or stopped it. Read the card again and repeat if still needed. |
| Not saved: a check needs a reason. Run Check again… | Press **Check** again, give the reasons, and place the order. |
| Not sure the note was saved | Select **Sign round note** again: it will not save twice. |
| Say why the note is amended / Say why the order is cancelled (at least 3 characters) | Write the reason. |
| The note was changed on another screen | Read it again, then amend. Only the author can amend. |
| This item has been paid, so it cannot be cancelled here. A refund comes later. | Leave the order: it is paid. |
| Only the visit's own doctor can order or cancel here. | Orders are placed only by the visit's doctor. |
| Review the allergy list before prescribing | Select **Mark reviewed** in the Allergies panel, then check and sign. |
| Select Check to run the allergy, duplicate and dose checks. | Select **Check** (a changed line needs it again). |
| Give the reason for prescribing ... despite the allergy. / Give the reason for the dose of ... outside the range. | Write the reason in the box under that line. |
| Remove the duplicate line: the same drug cannot be prescribed twice. | Select **Remove** on the duplicate line. |
| Not signed: the checks found a problem ... | The checks changed since you selected **Check** (for example the allergy list). Select **Check** again and read each line. |
| Not sure the prescription was signed | Select **Retry**: it will not sign it twice. |
| That theatre is already booked at that time. Choose another time or theatre. | Choose another time from **Free times of this theatre**, or another theatre. |
| A procedure consent is already recorded for this booking. | Void it first (with a reason) to record another. |
| This record is signed and cannot be changed. Add an addendum instead. | Use **Save addendum**. |
| Only the visit's own doctor can prescribe or cancel here. | Prescriptions are written only by the visit's doctor. |
| The expected departure cannot be more than 5 minutes in the past / The expected departure cannot be more than 7 days ahead | Choose a time in range. |
| Discharge is already advised for this patient. The tab has been read again. | A live advice exists. Use **Change expected departure**, or withdraw it first. |
| Advise discharge first: this step needs a live discharge advice. | Give the discharge advice, then sign the summary or ask for the clearance. |
| This was changed on another screen just now. It has been read again: check it, then try again. | Someone saved the draft or the advice first. Read it, then repeat if still needed. |
| This summary version is signed and cannot change. Amend it instead. | Select **Amend summary**. |
| Only the patient's consultant or the head of the department signs the summary. | Ask the consultant or the head to sign. |
| The summary cannot be signed yet: (reasons) | Do each thing listed under **Needed before signing**. |
| A summary draft is open already. The tab has been read again. | Carry on with the open draft. |
| A gate pass is already issued, so this can no longer change. The final bill and the gate pass come first. | Advice cannot be withdrawn once a gate pass exists. Tell the billing desk and the cashier in words. |
| The patient is not in the ward any more (the stay has ended or was cancelled). | Nothing to do: the stay is not open. |
| This patient has died: no new visit, appointment, admission or clinical entry is possible. | Nothing can be ordered or charted for a deceased patient. |
| This admission already has a record of how the stay ended. The section has been read again. | Read the card; withdraw the LAMA or referral first if it is to be replaced. |
| Sign the referral summary before the patient leaves: the Referral summary is on the Summary part above. | Write and sign the summary, then the nurse records **Patient left**. |
| The certificate is not signed yet, so it cannot be printed. | Select **Sign certificate** first. |
| The witness must be someone other than you. Choose another witness. | Choose another member of staff as **Witness**. |
| The body has left the ward: a death can no longer be voided here. / A correction of this death is already waiting for approval. | Tell the medical superintendent in words, or wait for the decision. |
| The patient is under 18: a relative signs the LAMA form. / The patient cannot sign: a relative signs the LAMA form. | Fill the relative's name and relation. |
| That time is in the future. / That time is before the patient reached the ward. | Correct the time. |

For patient search messages, see the [front office guide](front-office.md#messages-you-may-see).

## Not in the system yet

- SMS reminders for appointments. (Appointments are built: you read yours under **My appointments**; the front office books them.)
- Medicines to take home as a pharmacy prescription (the medicines on the discharge summary are advice that is printed, not dispensed), ICD-10 coding of the summary's diagnoses; and messages to you when a score is high or a patient is not seen (the flags show on the screens only).
- Email or SMS for critical values (they reach you only as the bell and **My alerts**).
- A way to correct a death after the body has left the ward, and alerts to the review committee (the **Reviews** page shows what is overdue).
- Dose rules for children: a child's prescription always says **No dose rule**. The interaction list for ward medicines is provisional and short; the pharmacy committee has to check and extend it. You cannot choose the clock time of a dose, and there is no second nurse check at the bedside for a high-alert dose.
- Merging or separating patient records: the front office or the emergency desk proposes it and the medical records officer approves it.
- Adding or changing a medicine yourself: the pharmacist proposes it and the medical superintendent approves. Importing the formulary from a file is not built.
- Sending lab or imaging results to patients by SMS.
- Recovery-room charting, the CSSD record and a surgeon's fee split for operations.
- Ordering a diet yourself (the ward nurse or the dietician does), and a message to the ward when you change your instruction.

See [Not in the system yet](../README.md#not-in-the-system-yet).
