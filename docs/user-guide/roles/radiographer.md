> For radiographers (role "Radiographer"). Describes the system as of 2026-12-22.

# Radiographer guide

**The radiographer checks booked patients in, records consent for contrast, and starts and finishes each study.** You do not book or report. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You perform the imaging studies. You check each booked patient in, make sure a contrast study is safe to start, and start and finish it on the machine. This is Radiology step 3 (Perform) in the hospital's workflows.
- **You are responsible for:**
  - Checking the right patient is in front of you: name and UHID against the slip.
  - For a contrast study, recording the patient's written consent and making sure kidney function is cleared.
  - Starting and finishing each study in the system, so the start and end times (and machine hours) are true.
  - Not starting a study whose order was cancelled or refunded.
  - Proposing the setup of imaging studies for a radiologist to approve.
- **Your day:**
  - *Start of the day:* Open **Today's studies** and look at the day's list in time order. Note any contrast studies and their kidney status.
  - *During the day:* For each patient, select **Check in** and confirm name and UHID. For a contrast study, record consent. Type the accession number into the machine. Select **Start**, and **Finish** when the study is done. The study then goes to the radiologist.
  - *End of the day:* Check that no study is left **In progress** or **Checked in** that is finished.
- **Who you work with:**
  - *Work comes to you from:* the Radiology desk (booked studies, the accession number and the slip); the Doctor and the Emergency doctor (the clinical question; an admitted patient's study shows "Ward (name), bed (code)" on its card and is never held for payment; an emergency patient's urgent study is booked before the patient pays, so you may start it while the patient's payment is still due at the cashier); the Billing executive (a new study added to the catalogue shows as **Not set up** in **Study setup**); the Radiologist (the decision on each of your setup proposals). A released creatinine result from the laboratory decides whether a contrast study can start.
  - *Your work goes to:* the Radiologist (finished studies go to **To report**, and your study setup proposals); the Store keeper (you raise indents for the radiology unit's stock, such as contrast and consumables, and the store keeper issues against them).
- **Approvals:** You propose study setups and new versions. A Radiologist approves them. An indent to the main store is not an approval: the store keeper issues against it. You approve nothing. Nobody can approve their own request. You can withdraw a waiting request in **My requests**.
- **What the system records under your name:** The check-in (with your name and the time), contrast consent, and the start and finish times of each study. So use only your own login, never share your password, and log out or lock the screen on a shared computer.
- **Rules you must follow:**
  - Ask the patient to say their name and UHID and tick **Name and UHID confirmed with the patient** before check-in.
  - For contrast, you need written consent and a released creatinine from the last 30 days at or below 1.5 mg/dL. Nobody can override this. Ask the doctor to order kidney function tests.
  - Do not start a study marked **Order cancelled**.
  - An admitted patient's study (ward and bed shown on the card) is never held for payment; check the patient's name and UHID against the wristband as for any patient. A doctor cannot cancel an inpatient's order once the patient is checked in.
- **Outside the system today:** The unit's own stock after an issue is acknowledged, the machine does not receive the study from the system (you type the accession number into it), viewing the images, and your own radiation dose records are not built.
- **Who to ask:** For login or access problems, an IT administrator. For anything else, your department head.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.
- You propose study setups, so also read [Approvals](../approvals.md).

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## What you see

- **Menu:** Home; under "Radiology": **Machine calendar** (read only), **Today's studies** and **Study setup**; under "Stores": **Indents**; under "Approvals": **My requests**.
- **Home tiles:** **Machine calendar**, **Today's studies**, **Study setup** and **My requests** (your proposals, waiting or decided).

## Today's studies

**Today's studies** lists today's booked studies in time order, updated every 30 seconds. Use **Machine** to show one machine only. Each card shows the study, its **state** (**Booked**, **Checked in**, **In progress**, **Done**), **Urgent** when it is, the machine and time, the patient, the doctor's **Clinical question** and the **Accession number**. **Type the accession number into the machine**: the machine does not receive the study from the system yet.

## Check a patient in

1. Select **Check in** on the patient's card.
2. Ask the patient to say their name and UHID, and check them against the slip.
3. Tick **Name and UHID confirmed with the patient**. **Check in** stays off until you do. Your name and the time are recorded.

## Contrast studies

A contrast study (for example "CT abdomen with contrast") shows **Contrast:** its kidney-function status and the latest creatinine. To start it, two things must be true:

1. **Kidney function.** The patient has a released serum creatinine from the lab within the last 30 days (a creatinine released on a record merged into the patient's own counts: the line then adds "from UHID (number)"), at or below 1.5 mg/dL. Otherwise the card says "No creatinine in the last 30 days: order kidney function tests first" or "Creatinine above the limit: contrast cannot be given". **Start** stays off. Nobody can override this: the patient needs a new creatinine, or the doctor changes the order.
2. **Consent.** Select **Record contrast consent**, tick **Written consent for contrast taken** and select **Record consent**. Your name and the time are recorded.

The limits (30 days, 1.5 mg/dL) are the system's starting values until the hospital decides.

## Start and finish

1. After check-in (and consent and a good creatinine for a contrast study), select **Start**. The start time is recorded.
2. When the study is done, select **Finish**. The end time is recorded. Machine hours are the time between them, and the study goes to the radiologist's **To report** list.

**Order cancelled** (red) means the doctor's order was cancelled or refunded: do not start it. The radiology desk cancels the booking.

## Study setup

**Study setup** (Radiology) lists every imaging study the hospital charges for and whether radiology has set it up. A study that is **Not set up** cannot be ordered by a doctor (it shows greyed in the order form, "Not set up in radiology yet"), so it is never charged without radiology being able to book and report it.

States: **Not set up** (marked **Cannot be ordered**), **Waiting for approval**, **Provisional** (set up with the values it was loaded with, not yet approved by a radiologist) and **Approved**. Type part of a name in **Study**, or choose a **State** or **Modality**, and select **Search**.

**A study missing from the list is added by billing first** (a billing executive's **Propose a catalogue change**). Then it appears here as Not set up.

**Set up a study** (you propose; a radiologist approves):

1. On a study that is Not set up, select **Set up**.
2. Choose the **Modality** (X-ray, Ultrasound, CT or MRI; it never changes afterwards), the **Slot length (minutes)** (how long the machine is booked, 5 to 240) and tick **Uses contrast** if it does (the radiographer is then stopped at Start without a recent creatinine).
3. Write the **Preparation** if the patient needs any (printed on the appointment slip; for example fasting).
4. Write the **Report template**: **Technique**, **Findings** and **Impression**. The radiologist sees these sections filled in when a report is opened, and edits them. Line breaks are kept; any section may be empty.
5. Add a **Note for the approver** if you want, select **Check**, then **Send setup for approval**. Until a radiologist approves, doctors still cannot order it.

**Open** shows a set-up study: modality, slot length, contrast, preparation and the report template as the radiologist sees it, with the version and a **Provisional** or **Approved** badge. **Propose a new version** opens the form filled in with the current version (the modality is shown and cannot change). Change what you need and select **Send version for approval**. To have a radiologist **approve the provisional version as it is**, change nothing: the note is filled in with "Approve as they are". Bookings keep the version they were made with.

If another version is approved before yours, yours is refused at approval and you propose again from the new version. You can withdraw a waiting request in **My requests**.

## Indents: ask the main store for stock

When the radiology unit needs stock from the main store (consumables, dressings, gloves, medicines kept in the unit), raise an **indent**. The store keeper issues against it, and you acknowledge what arrives.

1. Open **Indents** (menu "Stores") and select **Raise an indent**.
2. Choose the **Unit** (only the units you may raise for are listed).
3. Under **Find an item to add**, type a word and select **Search items**, then **Add (name)**. Type **Units of (name)** for each line, and a **Note (optional)** if you want. **Remove (name)** takes a line off.
4. Select **Check usual use**. Beside each line the page shows "Usual use N a month" (what the unit was issued, averaged over the last 90 days). A line with **No use in the last 90 days** or **Above 1.5 times the usual use** is highlighted, with the alert "Some lines are above the usual use": "The store keeper sees the same mark. It does not stop the indent: check the units, then raise it." Any change after the check asks for the check again.
5. Select **Raise the indent**. It gets a number like IND/... and the state **Submitted**.

A medicine that is not in the formulary can be asked for only if the medical superintendent approved a non-formulary use of it in the last 30 days.

Open an indent in the list (filter **Status**: Submitted, Partly issued, Closed, Cancelled) to see, for each line, **Requested**, **Issued** and **Usual use**, and "Issued in full" or "Closed: (reason)" (the store keeper closes a line **Out of stock**, **Not needed any more**, **Another item was issued** or with another reason). **Cancel indent** (with **Why (optional)**) is possible only while nothing has been issued. You see only the indents of your own units.

**Acknowledge what arrives.** Your login needs the **Unit stores** role for your unit (IT gives it, for that unit only): without it you do not see **Indents**. When the store keeper issues, the section **Issues to acknowledge** on **Indents** lists the issue ("Waiting for the unit to acknowledge"). Open it (**Issue ISS/...**), count what really arrived, check **Received of (item)** (it starts at everything issued), and select **Acknowledge**. If you type less, **Why was less received?** is required (at least 3 characters): "Say why less was received (at least 3 characters)" and "no more than the N issued can be received". A shortfall is shown to the materials manager under **Shortfalls only** on **Issue**, so give the true reason.

Nothing you type here carries a price.

## Messages you may see

| Message | What to do |
|---|---|
| Another change was approved after this was written. Withdraw this request and propose it again from the current version. | Shown when you send: a newer version of the study was approved while you were editing, so nothing was sent. Open the study again and propose from the version as it is now. |
| This already has a setup. Reload the page. | Someone set it up, or proposed its setup, after you opened the page. Reload: it shows **Waiting for approval** or its setup. |
| Not sent: check the fields marked below. | Fix the field named beside the message, then **Check** again. |
| Confirm the patient's name and UHID with the patient first. | Tick the box in the Check in dialog. |
| This study is not paid yet ... | Send the patient to the cashier. |
| Record the patient's written consent for contrast first. | Record the consent. |
| Contrast cannot be given: the patient needs a released creatinine ... | Ask the doctor to order kidney function tests. |
| The order for this study was cancelled ... | Do not start it. Tell the radiology desk. |
| Someone else changed this just now. It has been read again ... | Check the card and try again. |

## Not in the system yet

The DICOM worklist to the machines (you type the accession number into the machine), viewing the images, and your own radiation dose records are not built. See [Not in the system yet](../README.md#not-in-the-system-yet).
