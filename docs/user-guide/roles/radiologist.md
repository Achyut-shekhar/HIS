> For radiologists (role "Radiologist"). Describes the system as of 2026-12-22.

# Radiologist guide

**The radiologist reports finished studies, verifies and releases the report in one step, amends a released report with a reason, and records who was told of a critical finding.** Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the doctor who reads finished imaging studies and writes the report. You release it yourself, amend it if it must change, and make sure critical findings reach the ordering doctor. This is Radiology step 5 (Report) in the hospital's workflows, with the critical finding control of that step.
- **You are responsible for:**
  - Writing the report (**Technique**, **Findings**, **Impression**) for each finished study, and verifying and releasing it.
  - Amending a released report when it is wrong or incomplete, with a reason.
  - Marking a **Critical finding**, telling the ordering doctor, and recording who was told.
  - Approving imaging study setups proposed by the Radiology desk, a Radiographer or another radiologist.
  - Keeping your professional registration current with HR.
- **Your day:**
  - *Start of the day:* Open **Reporting**, then **To report**, with **Urgent** studies first. Open **Critical values** and clear any entry still waiting. Look in the **Inbox** for study setups to approve.
  - *During the day:* Open each study, check the clinical question, write the report, **Save draft** if you must stop, and **Verify and release**. For a critical finding, phone or tell the doctor, then select **Record who was told**.
  - *End of the day:* Check **Drafts** and **To report** for anything unfinished, and **Critical values** for anything still open.
- **Who you work with:**
  - *Work comes to you from:* the Radiographer (finished studies); the Doctor (the clinical question); the Radiology desk, the Radiographer and other radiologists (study setups to approve); the Billing executive (a new study added to the catalogue shows as **Not set up** in **Study setup**).
  - *Your work goes to:* the Doctor (the released report on the **Imaging** card, impression first, and the call about a critical finding); the Medical superintendent (a critical finding left open 30 minutes shows as **Overdue**); the Radiology desk and the Radiographer (your decision on their study setup proposals).
- **Approvals:** You approve imaging study setups and new versions (**Imaging study setup**). You can also propose them. Nobody can approve their own request, so a setup you propose is approved by another radiologist.
- **What the system records under your name:** Each draft, the release and each amendment (with the version, your name and the time), who was told of a critical finding, and each time you open a released report. A released report is frozen: only an amendment changes it, and earlier versions stay readable. So use only your own login, never share your password, and log out or lock the screen on a shared computer.
- **Rules you must follow:**
  - Fill in all three sections before you release. You verify and release in one step, with no second person, so check the report first.
  - Give a **Reason for the amendment** (at least 5 characters) every time. The doctor sees it.
  - Tick **Critical finding** when there is one, and tell the doctor at once. Record the name and role of the person told, how, and that they read it back.
  - A critical entry not closed within 30 minutes shows **Overdue** to the medical superintendent.
- **Outside the system today:** Viewing the images (the image store is searched by the accession number until it is linked), voice dictation, and sending a critical finding to the doctor automatically (you phone or tell them) are not built.
- **Who to ask:** For login or access problems, an IT administrator. For registration problems, HR. For anything else, your department head.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions, such as approving a study setup, the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.
- The Radiologist role works only while your professional registration is verified and current. HR enters it and an HR manager verifies it.
- You propose and approve study setups, so also read [Approvals](../approvals.md).

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## Before you can use the Radiologist role

The Radiologist role works only while you have a **current, verified Medical (doctor) registration** in the system.

1. Give HR your registration certificate. HR enters your council, registration number and dates on your staff record.
2. An HR manager (never the person who entered it) verifies it.
3. IT then gives your login the Radiologist role.

## What you see

- **Menu:** Home; under "Radiology": **Machine calendar** (read only), **Reporting**, **Critical values** and **Study setup**; under "Approvals": **Inbox** and **My requests**.
- **Home tiles:** **Machine calendar**, **Reporting**, **Critical values** ("Critical imaging findings still to be told to the doctor."), **Study setup**, "Approvals waiting" and **My requests**.

## Reporting

**Reporting** has three tabs, updated every 30 seconds, **Urgent** studies first:

- **To report:** finished studies with no report.
- **Drafts:** reports you have saved and not released.
- **Released:** reports already released, with **Amended** and **Critical** marks and **View report**.

Select **Open** on a study to write its report.

## Write and release a report

1. The page shows the patient, the study, the **accession number** and the doctor's **clinical question**. The first time, the three sections are the study's template ("This draft is the study's template"): edit each one for this patient.
2. Fill in **Technique**, **Findings** and **Impression**. Tick **Critical finding** if there is one.
3. **Save draft** saves your text; you can save as often as you like. A draft can be saved with empty sections.
4. **Verify and release** saves any unsaved edits, then releases. All three sections must be filled in ("Impression cannot be empty"). This is **one step by one person**: unlike the lab there is no second person.
5. Release writes **version 1**. It is frozen: the database refuses any change to it. The doctor sees it on the **Imaging** card with the impression first.

## Critical findings

If you ticked **Critical finding**, releasing opens a critical entry and the page says "Critical finding: tell the ordering doctor". Tell the doctor (by phone or in person), then open **Critical values** and select **Record who was told**:

1. Enter the **Name of the person told** and **Their role**.
2. Choose **How they were told**: **By phone** or **In person**.
3. Tick **They read the finding back to me** and select **Record**. The time told is now.

The entry is closed only by naming who was told, or when the ordering doctor selects **Acknowledge** (on an emergency case, the case's current doctor after any take-over). After **30 minutes** without either it shows **Overdue** to the medical superintendent. Releasing a critical finding also raises an **alert** that tells the ordering doctor on their bell; without an acknowledgement it goes, after 30 minutes, to the heads of that doctor's department and, 15 minutes later, to the medical superintendent (see [My incidents and alerts](../my-incidents-and-alerts.md)). **Record who was told** closes the entry **and settles its alert** (**Settled by its source**), and so does the doctor's **Acknowledge** on the **Imaging** card of an outpatient visit. The doctor's acknowledgement of the alert alone only stops it going up. A finding that you amend into a new critical finding opens a new entry and a new alert. Nobody is sent an email or SMS. Radiology entries are marked **Radiology** on the page (the lab's are marked **Lab**).

## Amend a released report

1. Open the study from the **Released** tab, then **Open**.
2. Edit the text. Every section must be filled in, and you say again whether there is a **Critical finding**.
3. Write the **Reason for the amendment** (at least 5 characters). The doctor sees it.
4. Select **Amend**. This writes the next version (2, 3, ...). Earlier versions stay readable: **Versions** lists them, and each opens on the report page.

## Reports

**View report** opens the **Radiology report** page: the impression first, then findings and technique, who released it, the amendment reason and every version, with **Print report**. Opening a report is recorded with your name.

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

## Approve a study setup

Open the **Inbox**: requests titled **Imaging study setup** are waiting for you. The person who proposed (the desk, a radiographer or another radiologist) can never decide their own. General steps are in [Approvals](../approvals.md).

- **A new setup** shows the modality, slot length, contrast, preparation and the three template sections.
- **A new version** shows, field by field, **Before** and **After** (slot length, uses contrast, preparation and each template section in full); changed fields are highlighted and marked **Changed**. It says which version it was written from. The modality never changes.

Check it, then **Approve** and **Confirm approval**; the system asks for your password again ("Confirm it is you"). **Reject** needs a note. Approving writes the next version as **Approved**; new bookings use it, and bookings already made keep theirs. If a newer version was approved first, the page warns "Approving would now be refused": reject it with a note and the proposer writes it again.

## Messages you may see

| Message | What to do |
|---|---|
| Another change was approved after this was written. Withdraw this request and propose it again from the current version. | Shown when you send: a newer version of the study was approved while you were editing, so nothing was sent. Open the study again and propose from the version as it is now. |
| This already has a setup. Reload the page. | Someone set it up, or proposed its setup, after you opened the page. Reload: it shows **Waiting for approval** or its setup. |
| Not sent: check the fields marked below. | Fix the field named beside the message, then **Check** again. |
| Fill in Technique, Findings and Impression first. | Complete every section. |
| The study is not finished yet, so it cannot be reported. | The radiographer must select Finish. |
| This report is released and frozen. Use Amend to change it. | Use **Amend**. |
| Someone else changed this just now. It has been read again ... | Check it and try again. |

## Not in the system yet

Viewing the images (the PACS is searched by the accession number until it is linked), importing studies from a file, changing a study's modality, voice dictation, and sending a critical finding to the doctor automatically (you tell them) are not built. See [Not in the system yet](../README.md#not-in-the-system-yet).
