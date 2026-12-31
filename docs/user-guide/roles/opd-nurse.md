> For OPD nurses (role "OPD nurse"). Describes the system as of 2026-12-24.

# OPD nurse guide

In the system today an OPD nurse sees today's waiting and active OPD patients on the **Vitals** worklist, records vitals (height, weight, blood pressure, pulse, temperature in °C or °F, SpO2), corrects mistaken vitals as entered in error, watches every doctor's queue and the visits left open, reads (never changes) the orders, lab and imaging status, prescriptions, signed notes and outcome of a visit, prints a visit's token, and finds patients to view their registration details. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the nurse who prepares the OPD patient for the doctor. The step of the hospital's workflows that is yours is Front office and OPD step 5 (vitals).
- **You are responsible for:**
  - Printing the **Feedback slip** (or entering the **Paper feedback form**) for a completed visit, and recording a complaint made to you.
  - Recording each waiting patient's height, weight, blood pressure, pulse, temperature and SpO2, on the right patient.
  - Telling the doctor when a value shows **No range** (for example a child's), so it is not read as normal. An **Out of range** value is flagged on the doctor's queue by itself.
  - Correcting a mistaken set by marking it **Entered in error** with a reason, and recording the right values as a new set.
  - Passing on any allergy a patient tells you about: you cannot record it on a screen yourself.
  - Watching the doctors' queues and the visits left open, and telling patients how long to expect.
  - Keeping your nursing registration current with HR.
  - Reporting a fault in your unit (**My maintenance requests**, **Report a fault**) and signing off the repair when the work is done (**Sign off**), looking at the place first: see [Faults: report them and sign off the work](#faults-report-them-and-sign-off-the-work-facilities-1).
- **Your day:**
  - *Start of the day:* Log in and open **Vitals** to see who is waiting, by doctor.
  - *During the day:* Select **Record vitals** for each patient in token order, check the banner (name, UHID, age, sex, allergies), enter the values and save. Look at **OPD queues** to see the longest wait. Read the status cards on a visit to answer a patient's question.
  - *End of the day:* Check **Vitals** for any patient still waiting without vitals.
  - *Next morning:* Open **Visits left open** to read the visits still open from earlier days. Closing them is for the front office.
- **Who you work with:**
  - *Work comes to you from:* the Front office and the Cashier (the patient has a token and is waiting); the Nursing superintendent (publishes the OPD roster). The Maintenance technician (a fault you reported is repaired, and the work is marked done).
  - *Your work goes to:* the Doctor (the vitals and the **Out of range** flag, and any allergy you pass on). The Facilities manager and the Biomedical engineer (a fault you report under **My maintenance requests** reaches their queue); the raiser and the technician (your sign-off closes the request or sends it back).
- **Approvals:** None. You neither propose nor approve anything.
- **What the system records under your name:** Each set of vitals with the time, each **Entered in error** with your reason, and every patient search, record, prescription or outcome you read. So use only your own login, never share your password, and log out or lock the computer when you leave it.
- **Rules you must follow:**
  - Check the patient's name and UHID on the banner before you save vitals.
  - Never edit vitals: mark a mistaken set **Entered in error**, write why, and record a new set.
  - If the message says no vital ranges are in force, read each value yourself and tell the clinical head.
  - Open only the records of patients you are caring for.
- **Outside the system today:** Recording allergies from a nurse's screen; reading lab values, imaging reports or printed prescriptions; reference ranges for patients under 18.
- **Who to ask:** For login or access problems, an IT administrator. For registration problems, HR. For anything else, your department head.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.
- The OPD nurse role works only while your professional registration is verified and current. HR enters it and an HR manager verifies it.

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## Before you can use the OPD nurse role

The **OPD nurse** role works only while you have a **current, verified Nursing registration** in the system.

1. Give HR your nursing registration certificate. HR enters your council, registration number and dates on your staff record.
2. An HR manager (never the person who entered it) checks it against the register or the original certificate, and verifies it.
3. IT then gives your login the OPD nurse role.

## What you see

- **Menu:** Home; under "Staff": **Rosters** (read only); under "Front office": **Find a patient**, **OPD queues**, **Visits left open** (read only: the nurse cannot close a visit as not seen); under "OPD": **Vitals**. Under "Facilities": **Sign off** (work done in the OPD). Under your name: **My maintenance requests**.
- **Home tiles:** **Vitals** ("Waiting OPD patients: record vitals and check out-of-range flags."), **Find a patient** ("By UHID, mobile number, old hospital number, or name and age."), **OPD queues** ("Every doctor's queue today: waiting, with the doctor, finished.") and **Visits left open** ("Visits from earlier days still open: close the ones whose patient was never seen."). The nurse cannot close a visit, so **Visits left open** is a list to read.
- **Orders on a visit:** on a visit's page (open it from **OPD queues** or a patient's **Visits** card) the **Orders** card lists the tests and procedures the doctor ordered, with priority, note and status in words (Payment due, Paid, Panel, No charge, Price pending, Cancelled). You never see an amount, and you cannot place or cancel orders: only the visit's doctor does.
- **Lab results on a visit:** the **Lab results** card on the same page lists each lab test the doctor ordered with its status in words: **Waiting for payment**, **Waiting for collection**, **Collected**, **In the lab**, **Sample rejected – recollection due**, **Result ready**, **Amended** or **Cancelled**. You see the status only: never a value, a flag or a report. Use it to tell a patient where their test stands.
- **Imaging on a visit:** the **Imaging** card lists each imaging study the doctor ordered with its status in words: **Waiting for payment**, **To be booked**, **Booked for 18 Dec, 10:20 (CT scanner)**, **Checked in**, **In progress**, **Done, report pending**, **Report ready**, **Amended** or **Cancelled**. You see the status only: never a report or an image link.
- **Prescriptions on a visit:** the **Prescriptions** card on the same page lists what the doctor prescribed, each line in plain words (for example "Paracetamol 500 mg tablet: 1 tablet by mouth three times a day for 3 days"), whether it is **Signed** or **Cancelled** (with the reason), and any allergy or dose reason the doctor gave. It is read-only: you cannot write, print or cancel a prescription. Reading a visit's prescriptions is recorded with your name.
- **Outcome on a visit:** while the patient is **With the doctor** or the visit is **Finished**, the **Outcome** card on the visit's page says in words how the doctor ended the visit: **No follow-up needed**, **Follow-up on (date)**, **Referred to (department)** with the reason and status, or **Admission requested to (department)** with the ward type, urgency, provisional diagnosis and status. "No outcome recorded yet." means the doctor has not saved one. It is read-only: only the visit's doctor records it. Reading it is recorded with your name.
- **Consultation note on a visit:** the **Consultation note** card shows the doctor's signed note (all its versions). "No signed consultation note yet." means none is signed. It is read-only: the nurse has no **Consultation** button and cannot open the doctor's consultation screen.
- **Allergies:** the patient banner on the **Record vitals** screen and on the patient's record shows the recorded allergies. The nurse role holds the right to record allergies, but the only screen with **Add allergy** and **No known allergies** is the doctor's consultation screen, which the nurse cannot open. Tell the doctor of any allergy a patient reports.
- **The search box at the top of every screen:** Press **Alt+S** to jump to it.

## Your roster

(Hospital HR steps 3 to 5.) The nursing superintendent makes the roster of each OPD unit and publishes it. Under "Staff" the menu has **Rosters**: choose "Unit: (the OPD unit)" and select **Open** to read the grid of published weeks (**M** morning 08:00 to 14:00, **E** evening, **N** night; a shift belongs to the day it starts). You see only published rosters of OPD units, never a draft, and you cannot change them. The card **Staff this shift** is not on the OPD screens: it is shown on **My ward**, the **ICU board** and the **Emergency board**. Your own shifts, your leave and swaps with a colleague are in [My shifts and leave](../my-shifts-and-leave.md). Punches are imported by HR; the superintendent reads attendance against the roster and marks a missing punch by hand.

## OPD queues and Visits left open

- **OPD queues** ("Today, (date). Every doctor with a visit today. The list updates every 15 seconds.") has one row for each doctor: **Doctor**, **Department**, **Waiting**, **With the doctor**, **Finished** and **Longest wait now**, with a total row **All doctors**. If earlier days have visits still open, a line above the table leads to **Visits left open**. Use it to see which queue is longest and tell a patient how long to expect.
- **Visits left open** lists visits from earlier days that were not finished: **Day**, **Token**, **Patient**, **Doctor**, **Department**, **Status** and **Fee paid**. A visit still with the doctor shows "Doctor to finish". The **Close as not seen** button is for the front office only: you do not see it.

## Recording vitals

1. Open **Vitals** from the menu or Home. "Patients waiting for a doctor or with one, by doctor, in token order. The list updates every 15 seconds." Each doctor has a table of **Token**, **Patient**, **Status** and **Vitals**. "Nobody is waiting for a doctor now." means the list is empty. Each row shows **Not yet**, **Recorded**, or **Out of range**. A grey **No range** badge beside it means a recorded value (for example a child's) has no reference range for that age, so it could not be checked: tell the doctor and do not read it as normal.
2. Select **Record vitals** on a patient's row (or on their OPD visit page, while the patient is waiting or with the doctor).
3. Check the patient banner at the top (name, UHID, age, sex, and known allergies).
4. Enter at least one measurement:
   - **Height (cm)** and **Weight (kg)**: BMI is calculated automatically while you type.
   - **Systolic BP (mmHg)** and **Diastolic BP (mmHg)**: both are needed together, and diastolic must be below systolic.
   - **Pulse (/min)**
   - **Temperature**: switch between **°C** and **°F**. Values entered in °F are converted and saved in °C.
   - **SpO2 (%)**
5. As you type, adult measurements (age 18 and above) are checked against the hospital's reference bands (marked **Provisional ranges** until clinicians approve them). Patients under 18 show **No range for this age** rather than a false "In range".
6. Press **Ctrl+Enter** or select **Save vitals (Ctrl+Enter)**. You see "Vitals saved. They are listed below, and the doctor sees them now." Select **Back to the list** to return. If any value is out of range, the saved set is marked **HIGH** or **LOW**, and the patient's row on the doctor's **My queue** immediately shows an **Out of range** badge.

### Correcting mistaken vitals

Saved vitals cannot be edited or deleted. If a measurement was typed for the wrong patient or with faulty equipment:

1. Under **Vitals of this visit** on the **Record vitals** screen, select **Entered in error** beside that set.
2. In "Mark these vitals entered in error?" write the reason under **Why were they entered in error?** and select **Entered in error** again to confirm (**Keep them** closes the box). This also works after the doctor has finished the visit; new vitals cannot be added to a finished visit.
3. The set stays in the visit record struck through with your name and reason, and any out-of-range flag on the doctor's queue clears if no other active set is out of range. Record the correct measurements as a new set.

## Faults: report them and sign off the work (Facilities 1)

A broken socket, a leaking tap or a bed that will not move is reported in the system, so the facilities manager can send a technician and the work can be signed off afterwards. You take part twice.

### Report a fault

Select your name at the top right, choose **My maintenance requests**, then **Report a fault**. Choose the **Unit**, write the **Exact place** and **What is wrong** (no patient names), choose the **Kind of work** and a **Suggested priority**, add a photo if it helps and select **Raise request**. Photograph only the fault, never a patient. The full steps, the photo rules and what the states mean are in [My maintenance requests](../my-maintenance-requests.md). For faults in medical equipment, choose the equipment under **Asset**: it goes to the biomedical engineer.

### Sign off the work ("Sign off")

When a technician marks work done, the request shows **Waiting for sign-off**. Your login can sign off the work of the units it is granted on (a login granted for the whole hospital covers every unit; sign off only a fault you have seen yourself).

1. Open **Sign off** (menu "Facilities"). The page lists **Requests to sign off**; the select **Unit** (option "All my units") narrows it. The menu shows how many are waiting. "No work is waiting for your sign-off." means the list is empty.
2. Go and look at the place. Open the request (select its number) and read **Work done** (what the technician says they did).
3. Select **Sign off**. In **Sign off the work**, **Is it fixed?**: choose **Fixed** and select **Sign off** (the request is **Closed**), or choose **Not fixed**, write **Why it is not fixed** (at least 10 characters) and select **Sign off** (it goes back to the same technician, who sees your reason).
4. You can also sign off a request **you raised yourself**, from **My maintenance requests**.

Rules: **nobody signs off work they did or were assigned**: the system says "Nobody signs off work they did or were assigned. Ask the person who raised the request, or the ward in-charge." A request nobody signs off for 72 hours can be closed by the facilities manager **without sign-off**, and is marked so: so do not leave work waiting. Nobody is messaged when work is done: look at **Sign off** at the start of each shift.

## Feedback and complaints

**Feedback slip and Paper feedback form (OPD).** On the page of a **Completed** visit the card **Feedback** says where feedback stands. Select **Feedback slip** to print a slip with a QR code (no name, no UHID) for the patient to answer on their own phone: it works once, for 14 days, and a slip can be made until 7 days after the visit. If the patient has no phone, or filled in a paper form, select **Paper feedback form**, enter the **Date on the form**, the **Overall** score and the other scores, the **Comment**, and the two boxes **The patient wants to make a complaint** and **The patient may be contacted about this**, then **Save paper form**. A visit is answered once: after that it gets neither. A low score or a ticked complaint opens a complaint for the head of the department. See [Feedback and complaints](../feedback-and-complaints.md).

**Record a complaint.** When a patient, a relative or a visitor makes a complaint to you in person, by phone, by letter or by email, select your name at the top right and choose **Record a complaint**. Choose the **Department** the complaint is about, the **Kind of complaint**, how it was **Received**, write **The complaint** in their words (10 to 2000 characters), tick **The complainant wants to be contacted** if they asked for a reply, and select **Record complaint**. The head of that department is told at once and has 7 days to reply. Type the **Patient UHID** only if the complaint is about one patient; you never see the patient's name afterwards. Do not promise an outcome. The steps are in [Feedback and complaints](../feedback-and-complaints.md).

**Hand-offs.** The patient (or a relative) gives you the complaint or the paper form; you record it, and the head of the department replies and closes it. The quality team can move it or withdraw it. You do not see the reply.

## Messages you may see

| Message | What to do |
|---|---|
| Enter both the systolic and the diastolic pressure / The diastolic pressure must be below the systolic | Check and enter both BP numbers cleanly. |
| Enter a temperature from ... | Check whether °C or °F is selected. |
| Say why the set was entered in error | Write the reason before confirming **Entered in error**. |
| No vital ranges are in force: no value is flagged. Tell the clinical head. | No range set is loaded, so nothing can be flagged. Read each value yourself and tell the clinical head. |
| Not sure this was saved | Select **Retry**: it will not record the same vitals twice. |

## Not in the system yet

- Recording allergies from a nurse's screen: only the doctor's consultation screen has **Add allergy** today.
- Reference ranges for patients under 18: a child's vitals show **No range for this age**, so you must judge them yourself.
- Reading lab values, imaging reports or the printed prescription: a nurse sees the status only.
- Appointments, SMS reminders, and beds and admissions in the portal.
- The connection to the punch devices (HR imports a file), leave balances and payroll.

See [Not in the system yet](../README.md#not-in-the-system-yet). Feedback by SMS or email link (the slip and the paper form are the only ways), the patient page in Hindi, and a way to choose a visit or stay when you record a complaint.
