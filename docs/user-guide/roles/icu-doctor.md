> For ICU doctors (role "ICU doctor"). Describes the system as of 2026-12-22.

# ICU doctor guide

**An ICU doctor looks after the patients in the beds of the intensive care unit (or the high-dependency unit) IT gave the login: reads the chart, writes the round note, orders tests, imaging and medicines, records the hourly ICU entry and the devices (ventilator, central line, urinary catheter), and watches the ICU board.** The role is given **per unit**: a patient is yours only while the patient's bed is in your unit. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the intensivist in the hospital's Inpatient care workflow, step 10 (the ICU stay), and you work with the consultant of the patient's department on the same patient (Inpatient care steps 1 to 4: the round, the orders and the medicines).
- **You are responsible for:**
  - Reading the **ICU board** for your unit: who is on a ventilator, which hourly charts are overdue, which patients **Needs a doctor's review** or have **No round note today**.
  - Writing a round note for each patient of your unit every day (it counts as the patient being seen), and reviewing a Medium or High early-warning score (see [the doctor guide](doctor.md#review-a-high-early-warning-score)).
  - Ordering tests, imaging and medicines for the patient, and acknowledging the alert of a critical lab or imaging value you ordered (see [Critical value alerts](#critical-value-alerts)).
  - Recording the hourly ICU entry when the nurse asks you to or when you take the measures yourself (the **ICU** tab), and marking a wrong entry as entered in error.
  - Recording each ventilator, central line and urinary catheter (the **Devices** tab): when it went in, where, who put it in, and when it came out and why. A ventilation mode on the hourly entry needs a ventilator recorded as in place.
  - Reading **Device days** for your unit, and following up long-standing devices.
  - Advising discharge for a patient of your unit who is fit to leave, and drafting the discharge summary (the consultant or the head of the department signs it).
- **Your day:**
  - *Start of the day:* Log in, look at the bell for critical values, and open **ICU board**. Read each bed: devices and their day, the hourly chart line, the score, **Needs a doctor's review**, **No round note today**.
  - *During the day:* Open the **Chart** of each patient, write the round note, place orders, review a score marked **Needs review**. Record a device when you put one in and its removal when it comes out. The board updates every 60 seconds.
  - *End of the day:* Open **ICU board** again: no patient should be left with **No round note today** or **Needs a doctor's review**. Log out.
- **Who you work with:**
  - *Work comes to you from:* the ICU nurse (the hourly entries, devices she records, the early-warning score and the **Needs review** flag); the consultant and the Doctor of the patient's department (the patient arrives in your unit while still admitted under the consultant's department); the Operation theatre (a patient may go to the ICU after an operation, the OT nurse records it).
  - *Your work goes to:* the Medical records officer (the record of every stay you write in; what is missing shows on **Records to complete** until you fix it; ask them to reopen a closed record); the consultant of the department (your round notes, orders and the devices are on the same chart he reads; he stays the doctor of the admission and may write, order and record devices on it as before); the ICU nurse (your orders and medicine orders, which she gives); the Pharmacist (your medicine orders go to verification as any inpatient medicine order); the Laboratory and Radiology (your orders); the Medical superintendent (the ICU board and **Device days** are his too). On discharge: the consultant of the department signs the summary you draft; the ward nurse of the unit records the nursing clearance.
- **Approvals:** None. You neither propose nor approve anything.
- **What the system records under your name:** Each round note, order and medicine order you place, each early-warning review, each hourly entry, device and removal you record, each entry or device you mark as entered in error (with the reason), and every chart, ICU board and flowsheet you open (the system records who read which patient). Use only your own login, never share your password, and log out on a shared computer. Each discharge advice, change and withdrawal and each summary draft you save, and each summary you open.
- **Rules you must follow:**
  - You see only patients whose bed is in your own unit. When the patient is moved to another unit or a ward, the patient leaves your list at once and the chart is no longer yours to open. Ask the consultant.
  - You cannot request a transfer (the consultant does), and you cannot add to a patient's allergy list or record "none known" (the department's doctor does). You can read the allergies.
  - You cannot type MAP, the Glasgow coma total or the early-warning score: the system works them out.
  - A device is recorded once and removed once. A wrong record is marked as entered in error, never deleted.
  - Never type a price.
  - You cannot sign a discharge summary: only the patient's consultant or the head of the department does. You draft it and say so in words.
- **Outside the system today:** Handover between ICU doctors (the nursing handover is in the system; a doctors' handover is not), the ICU's paper flowsheet if the hospital keeps one, family counselling, consent for procedures in the unit, and recording infections linked to devices (the system counts device days; infection events are not recorded). Nobody is messaged when a score is high or an hourly entry is overdue: look at the board.
- **Who to ask:** For login or access problems, an IT administrator. For your registration, HR. For anything else, the Medical superintendent.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.
- The ICU doctor role works only while your professional registration is verified and current. HR enters it and an HR manager verifies it.

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## Before you can use the ICU doctor role

The role works only while you have a **current, verified Medical (doctor) registration**. HR enters it, an HR manager (never the same person) verifies it, and IT then gives your login the ICU doctor role **for an ICU unit** (for example the ICU or the HDU). IT cannot give it for a ward or for the whole hospital: the system refuses.

## What you see

- **Menu:** Home; under "Wards and beds": **Inpatients**, **Ward rounds**, **ICU board**, **Device days** and **Records to complete**. You have no **Bed board**, **My ward** or **Handovers**. Under your name: **My alerts**, **Report an incident** and **My incidents**. The bell at the top right counts the alerts that reached you. **Discharges** appears under "Wards and beds" too: the patients of your unit that are advised for discharge or left today.
- **Home tiles:** The tiles of the places you may open. The ICU board and **Device days** have no tile: open them from the menu.
- You see the admissions, charts and reports of the patients in the beds of **your units** only. Anything else gives "There is no chart at this address, or the patient is not in your ward or department. Open it from the list." You never see a price or a bill.

## The ICU board

Open **ICU board**. The page says "The beds of an intensive care unit with the devices in place, the hourly chart and the latest score. It updates every 60 seconds." If you have more than one ICU unit, the **Unit** box chooses it. The line "(unit name) · as of (time)" says when it was read. The table **ICU beds** has the columns **Bed**, **Patient**, **Devices**, **Hourly chart**, **Score and ventilator**, **Round** and **Open**.

- **Patient:** the name, then "(age) · (sex) · (UHID)", then "(consultant) · (department) · Day N in the unit".
- **Devices:** lines such as "Ventilator day 3 (endotracheal tube)", or "No device".
- **Hourly chart:** a red "Hourly chart overdue since HH:MM", or "Next due HH:MM", with "Last entry (time)" or "No hourly entry yet". An entry is due every hour and is marked overdue 15 minutes after that.
- **Score and ventilator:** the early-warning band, the badge **Needs a doctor's review**, and "Ventilator: (mode), FiO2 40%" from the last entry that has one.
- **Round:** the badge **No round note today**.
- **Open:** the links **Hourly entry** and **Chart** (both open the patient's chart).
- An empty bed shows its state in words: Vacant, Reserved, To clean, Cleaning or Blocked. "This unit has no beds." and "You have no ICU unit to show. Ask IT if you need one." are the empty answers. Opening the board is recorded for each patient shown.

## The patient's chart

Open **Chart** from the board or from **Inpatients**. A patient in an ICU bed has two tabs the ward does not have: **ICU** and **Devices**. The other tabs (**Rounds**, **Observations**, **Intake and output**, **Risks**, **Medicines**, **Orders and results**, **Diet**, **Handover**) work as in [the doctor guide](doctor.md#the-chart-round-notes-and-inpatient-orders). A patient who has left the ICU keeps the **ICU** tab as history, read only.

### The ICU tab

The heading is "ICU · (unit name)", with the badge **Provisional scale** until the hospital approves the early-warning scale. The table **ICU flowsheet** shows the last 24 hours, oldest first, with the columns **Time**, **Pulse, breathing, SpO2**, **BP**, **Temperature**, **Neuro**, **Ventilation**, **Glucose and infusions**, **Intake and output**, **Score** and **Recorded**. A row shows the MAP, the CVP, "GCS 9T" (T means the verbal score cannot be tested because the patient is intubated), "RASS +1", the pupils ("L 3 mm brisk, R 3 mm brisk"), the ventilation line, the infusions, the intake and output lines, and the score with its band. Badges: **Late entry** and **Entered in error** (the row is struck through and says "Entered in error: (reason) · (person), (time)"). Under the table: "In 500 mL · Out 200 mL · Balance +300 mL" for the window. "Show the 24 hours before" adds the earlier day (up to 14 days back). The page says "Next hourly entry due at HH:MM" or the red "Hourly chart overdue since HH:MM".

If the patient is not in an ICU bed now: "The patient is not in an ICU bed now, so no new hourly entry can be added. The earlier entries stay here."

**Add hourly entry** (needs your permission and a patient in an ICU bed):

1. Select **Add hourly entry**. Set **Time taken** (up to 2 hours ago; an entry made more than 30 minutes after it was taken is marked **Late entry**).
2. Fill what you measured: **Respiratory rate**, **SpO2**, **Air or oxygen**, **Systolic BP**, **Diastolic BP**, **Pulse**, **Temperature**, **Consciousness**, **Pain score**. The line "Mean arterial pressure (MAP): 73 mmHg" is worked out from the two pressures: you do not type it.
3. Under **ICU measures**: **Central venous pressure (cmH2O)**, **RASS (-5 to +4)**, **Blood glucose (mg/dL)**.
4. **Glasgow coma score**: **Eye opening (1 to 4)**, **Verbal response (1 to 5, or T)** (the option **T (intubated)**), **Motor response (1 to 6)**. All three or none: "GCS total: 9T" is worked out.
5. **Pupils**: **Left pupil (mm)**, **Left reaction**, **Right pupil (mm)**, **Right reaction** (**Brisk**, **Sluggish**, **Fixed**).
6. **Ventilation**: **Ventilation mode**, **FiO2 (%)**, **PEEP (cmH2O)**, **Set rate (a minute)**, **Tidal volume (mL)**, **Peak pressure (cmH2O)**. A mode of VC, PC, SIMV, PSV or CPAP needs a ventilator recorded as in place on the **Devices** tab; the settings need a mode; FiO2 alone is allowed.
7. **Infusions**: **Add infusion**, then the drug and its rate, for example Noradrenaline 6 mL/h (up to 10). **Intake and output**: **Add intake or output line** (**In or out**, **Route**, **Volume (mL)**, **Line note**).
8. Add a **Note** if needed and select **Save entry** (**Cancel** closes the form). "Record at least one measure" means the entry is empty. If the screen says "Not sure the entry was saved", select **Save entry** again: it will not save twice.

To correct a wrong entry select **Mark as entered in error**, give the reason and confirm: the entry, its ICU measures and its intake and output lines all stay on the chart, struck through, and no longer count. Nothing is changed or deleted. Mark an ICU entry in error on the **ICU** tab; the **Observations** tab says "Entered on the ICU tab; mark it as entered in error there."

### The Devices tab

The heading is "Devices". The tables are **Devices in place** (columns **Device**, **Put in**, **Status**, **Recorded**; the badge "Day N", where day 1 is the day it went in), **Removed devices** and **Entered in error**. "No device recorded for this admission." means none.

1. Select **Record a device** (card "Record a device").
2. Choose the **Device** (**Ventilator**, **Central line**, **Urinary catheter**) and its **Type** (for a central line, the **Site**), and the **Side** (**Left** or **Right**; not needed for "other site": "Choose left or right").
3. Set **Put in at** (up to 48 hours ago; later than that needs the note **Why is it recorded late?**), **Where** it was put in, and **Put in by** (not needed when it was put in outside the hospital or in the emergency; the list has you, the consultant and the staff of the unit).
4. Select **Save device**.

Only one ventilator and one urinary catheter can be in place at once ("A ventilator is already in place. Remove it first; only one at a time."), but several central lines. To record that a device came out, select **Remove** on its row, set **Taken out at** (up to 48 hours ago), the **Why** (and **Say why** when it is Other) and select **Remove device** (**Keep it in place** cancels). The removal is recorded once, and the device cannot be changed afterwards, except to mark it as entered in error (**Mark as entered in error**, with the reason). The footer says "Day 1 is the day the device was put in. Ventilator, central line and urinary catheter days are counted at the midnight census."

## Critical value alerts

When the lab verifies a critical value, or the radiologist releases a critical finding, for a test or study **you ordered**, the system raises an **alert** and tells **you** first: the number on the **bell** at the top right goes up and the alert is in **My alerts** (menu under your name). An ICU patient's critical value is the one most likely to need a fast answer: acknowledge it at once, then act. Nobody is sent an email or SMS: look at the bell.

1. Open **My alerts** (the **Open** tab) or select the bell. The row shows the kind (**Lab critical value** or **Radiology critical finding**), the badge **Critical**, the title (for example "Critical value: HB critical low"), the patient as "name (UHID)", **Level** 1 and **Due** (30 minutes after it was raised). Select the title to see who it has reached and its timeline.
2. Select **Acknowledge**, write an optional **Note** ("Optional: what you did or will do") and select **Acknowledge**. This records you by name and **stops the alert going up**. If you do nothing, after **30 minutes** it goes to the heads of your department, and after **15 more minutes** to the medical superintendent (the alert shows **Overdue** when its time passes; the check runs every 5 minutes).
3. Acknowledging the alert does **not** close the lab or radiology entry. The entry is closed when the technician or radiologist records who was told, or, for an outpatient visit, when you select **Acknowledge** on the red banner of the **Lab results** or **Imaging** card of that visit. Either of these **settles** the alert (status **Settled by its source**), and it leaves your **Open** tab. **Open** on a row takes you to the visit when the test was ordered in an outpatient visit; for an admitted patient or an emergency case there is no screen to open, so the row has only **Acknowledge**.

Only a person the alert has reached can acknowledge it: "Only a person the alert has reached can acknowledge it. Seeing every alert does not give that right." If the lab or radiology already closed the entry you see "This alert was just acknowledged, settled or cancelled. Reload the list."

## Device days

**Device days** (menu group "Wards and beds") is titled "Device days and ICU occupancy": "From the midnight census: the beds occupied and the patients with a ventilator, a central line or a urinary catheter on each day of the month." Choose the **Month** and **ICU units** or **All units**; you see your own units only. One table per unit, "Device days of (unit name)", with **Date**, **Occupied**, **Beds in service**, **Occupancy**, **Ventilator**, **Central line**, **Urinary catheter**. A day with no census says "No census for this day". The footer rows give the **Total** (**Patient days** and **Device days**) and **Device days per patient day** (the device utilisation ratio, to two decimals). **Download CSV** saves the table without any patient name. It says that infection rates need infection events, which are not recorded yet. A device recorded or corrected afterwards changes a past day only when the billing head runs that night's census again (**Run again**).

## Discharge advice and the summary draft

A patient who is fit to leave while still in a bed of your unit can be advised for discharge by you or by the consultant. On the chart, open the tab **Discharge**.

1. In **Discharge advice** fill **Expected departure** (not more than 7 days ahead) and, if you wish, **Note (optional)**, then select **Advise discharge**. The card shows **Fit for discharge** and the clock "Advice to now". **Change expected departure** and **Withdraw advice** (with the reason in **Why is the patient not fit to leave?**, at least 10 characters) work as in the [doctor guide](doctor.md#discharge-advice-summary-and-signing).
2. In **Discharge summary** select **Start the summary** and fill the editor "Summary draft (version N)" (**Final diagnoses**, **Course in hospital**, **Condition at discharge**, the medicines (**Fill from current orders**), **Follow-up date** and the advice), then **Save draft**. The header, the operations, the allergies and the list of released reports are filled by the system.
3. You do not see **Sign summary**. Tell the consultant (or the head of the department) in words that the draft is ready: they read it, change it if needed and sign it.

Once the patient has left your unit for a ward bed, the chart is no longer yours to open; the consultant continues. After the stay has ended the steps of a LAMA, a referral or a death can still be recorded; nothing else changes.

## Records to complete

After a stay ends, the medical records officer checks that its record is complete and closes it within 7 days of the end. Whatever is still missing and is yours to fix appears on **Records to complete** (menu, group "Wards and beds"). You see the ended stays of your own department that have items owned by the doctor, as the Doctor does.

1. Open **Records to complete**. The line says: "Ended stays with something still missing from the record. Medical records closes a record within 7 days of the end; later ones are overdue."
2. The table **Records to complete** has **Patient** (name, UHID, IP number), **Department**, **Ended** (the date, "N days since the end", and ", overdue" in red) and **Missing**: each missing item, who owns it (a badge: **Doctor**, **Nursing**, **Operation theatre team**, **Medical superintendent** or **Medical records**) and where it is fixed. **Show more** loads the next page.
3. Where a stay has a link, use it. If a row has none, ask the stay's consultant or the Head of department to open the chart or **Stay ends**.
4. Fix each item where it says. Examples: sign a summary or a certificate, or finish an order. The chart and the **Stay ends** page of an ended stay still accept the entries that the record lists as missing (for example a signature on a summary or certificate). A lab or radiology report is released by its own department.
5. An item that can no longer be fixed shows "Only medical records can accept this as missing". Tell the officer; they accept it with a reason.

When nothing is waiting the page says "Nothing is waiting for you: every ended stay of yours is complete."

**A closed record refuses changes.** Once the officer closes the record, the stay's clinical entries (round notes, orders, medicines, the discharge and stay-end records, the OT records and the handover addenda) cannot be added or changed. You see "This medical record is closed, so this cannot change." To change it, ask the medical records officer to propose a **reopening**; the medical superintendent approves it, you make the entry, and the officer closes the record again. Ask early: a reopening needs a reason of at least 20 characters. A lab or radiology amendment is not locked.

## Messages you may see

| Message | What to do |
|---|---|
| There is no chart at this address, or the patient is not in your ward or department. Open it from the list. | The patient is not in a bed of your unit now (moved, or another unit). Ask the consultant. |
| The patient's bed is not in an ICU unit now, so no hourly ICU entry can be added. The earlier entries stay on the chart. | The patient left the ICU. |
| Not saved: a ventilation mode needs a ventilator recorded as in place. Record it on the Devices tab first, or choose Not ventilated or a non-invasive mode. | Record the ventilator first, with the time it went in. |
| This device is already in place, or its time overlaps another one of the same kind ... | Remove the other first, or put the time after its removal. |
| This was put in more than 48 hours ago. Add a note saying why it is recorded late. | Fill **Why is it recorded late?**. |
| This device was already removed or marked as entered in error, so it cannot change. The list has been read again. | Read the list. |
| You do not have access to do this. Ask IT if you need it. | Ask IT: the role is for ICU units only. |

## Other ways a stay ends

For a patient in a bed of your unit you may also **Record LAMA**, **Refer out** and **Record death**, and sign the **certificate** of the death, from the card **Other ways the stay ends** on the chart's **Discharge** tab. The steps, the fields and the prints are the same as for the consultant: see [Other ways a stay ends](doctor.md#other-ways-a-stay-ends-lama-referral-out-death). Points that matter in the unit:

- The ICU nurse (or the ward nurse of the unit) records **Patient left** after a LAMA or a referral (no gate pass), and **Body left the ward** and **Body handover** after a death. A referral from the ICU needs the referral summary signed by the consultant or the head of the department first: you draft it, and tell the consultant in words.
- After a death is recorded the unit's chart accepts no new hourly entry, device or order; round notes can still be written.
- You may **Propose correction** (a death recorded in error) only for a death that you recorded; the medical superintendent approves it. **Withdraw** a LAMA or referral you recorded while the patient is still in the unit.

## Not in the system yet

Email or SMS for critical values (they reach you only as the bell and **My alerts**); infection events linked to devices (ventilator-associated, central-line and catheter-associated infections), so no infection rates; a doctors' handover; stock of the OT store on the **Stock** screen; a screen listing the OT charges, and the money side of the stay (the inpatient bill is the billing desk's); and a separate ventilator-day charge (the ICU bed-day comes from the midnight census as for any bed). See [Not in the system yet](../README.md#not-in-the-system-yet).
