> For the radiology desk (role "Radiology desk"). Describes the system as of 2026-12-23.

# Radiology desk guide

**The radiology desk books paid imaging studies onto machines, keeps the machine calendar, enters machine downtime and prints the appointment slip.** You do not check patients in or report: that is the radiographer and the radiologist. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You run the imaging schedule. You turn paid imaging orders into appointments on the machines and keep the machine calendar true. This is Radiology step 2 (Schedule) in the hospital's workflows.
- **You are responsible for:**
  - Booking each paid imaging study (and each study ordered for an admitted patient, which is never held for payment) onto a machine of the right kind, once, at a free time.
  - Giving the patient the appointment slip with the preparation instructions.
  - Moving, cancelling or marking "Did not come" on bookings, with a reason where the screen asks for one.
  - Keeping the list of machines right: adding them, marking them in use or not in use, and entering and ending downtime.
  - Proposing the setup of imaging studies (modality, slot length, contrast, preparation, report template) for a radiologist to approve.
  - Moving the bookings off a machine that is out of service for a breakdown (see [A machine out of service](#a-machine-out-of-service-for-a-breakdown-facilities-2)).
- **Your day:**
  - *Start of the day:* Open **Machine calendar** for today and check the machines. Enter any downtime (for example a tube replacement) in **Machines** and move or cancel bookings that fall in it.
  - *During the day:* Work through **To book**, **Urgent** studies first. Book **Ready to book** studies, print the slip for the patient, and answer changes (reschedule, cancel). Tell a patient or doctor when a study is **Waiting for payment**.
  - *End of the day:* On the calendar, select **Did not come** for patients whose time has ended and who never arrived, so the studies return to **To book**. Make sure tomorrow's bookings and any downtime are right.
- **Who you work with:**
  - *Work comes to you from:* the Doctor (imaging orders with the clinical question, including those on an admitted patient: the row shows "Ward (name), bed (code)") and the Emergency doctor (urgent studies for emergency patients, booked before the patient pays); the Cashier (payment, which makes a study ready to book); the Billing executive (a new study added to the catalogue shows as **Not set up** in **Study setup**); the Radiologist (the decision on each of your setup proposals). The Biomedical engineer (a breakdown on a linked machine: the machine is **Out of service** and you move the bookings by hand; nobody is messaged, so look at the calendar).
  - *Your work goes to:* the Radiographer (today's booked studies and the accession number); the patient (the slip); the Radiologist (your study setup proposals). The Biomedical engineer (you tell them in person when a machine misbehaves; they log the breakdown).
- **Approvals:** You propose study setups and new versions. A Radiologist approves them. You approve nothing. Nobody can approve their own request. You can withdraw a waiting request in **My requests**.
- **What the system records under your name:** Each booking, move, cancellation and "Did not come", each machine you add or change, each downtime you enter or end, and each setup you propose, with the time. So use only your own login, never share your password, and log out or lock the screen on a shared computer.
- **Rules you must follow:**
  - Book a study only when it is paid or needs no payment. The patient pays at the cashier first. An admitted patient's study (ward and bed shown on the row) is never held for payment: it goes on the admission's account and you book it. Tell the ward which day and time.
  - Never double book a machine. Book only between 08:00 and 20:00, up to 30 days ahead, and not on a machine in downtime.
  - Write a real reason (at least 5 characters) when you cancel a booking.
  - When a booking shows **Order cancelled**, cancel the booking: the study cannot be started.
  - For a contrast study, tell the doctor if the kidney status is not cleared. The radiographer cannot start it without a recent creatinine.
- **Outside the system today:** Sending the preparation instructions to the patient (the slip is printed; SMS reminders are not built), and sending the study to the machine (the radiographer types the accession number into the machine).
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

- **Menu:** Home; under "Radiology": **To book**, **Machine calendar**, **Machines** and **Study setup**; under "Approvals": **My requests**. Under "Facilities": **Assets**, **PM and calibration due**, **Contracts ending** and **Breakdowns**, read only and only for the assets linked to your machines. Under your name: **My maintenance requests**.
- **Home tiles:** **To book**, **Machine calendar**, **Machines**, **Study setup** ("Every imaging study and whether it is set up: modality, slot, contrast and the report template.") and **My requests** (your proposals, waiting or decided).

## To book

**To book** lists the imaging studies doctors ordered that have no booking yet, **Urgent** ones first. It updates every 30 seconds. Each row shows the study, its kind (X-ray, Ultrasound, CT or MRI) and how long it takes, the patient, the doctor, the **clinical question** the doctor wrote, and a status:

| Status | What it means |
|---|---|
| **Ready to book** | Paid (or no payment is needed: panel, no charge). Select **Book**. |
| **Waiting for payment** | The patient has not paid. A study is booked only after it is paid; the patient pays at the cashier first. |
| **Pay later** (orange) | An emergency patient's study that is not paid yet. Select **Book**: nothing in the emergency waits for payment. The row also has a red **Emergency** badge. |
| **Contrast: checked at Start** | A paid contrast study. You can **Book** it. The row shows the kidney status, for example "Contrast: No creatinine in the last 30 days: order kidney function tests first". The check is enforced when the radiographer selects Start, not when you book: if the status is not cleared, tell the doctor to order kidney function tests so the patient is cleared by the study day. |

If an earlier booking was cancelled, the row says "An earlier booking was cancelled:" with the reason, and the study is ready to book again.

For an emergency patient the row shows an **Emergency** badge and the doctor as "No doctor yet" until a doctor takes the case. The study is **Urgent** and the patient pays at the cashier later.

## Studies for admitted patients

An imaging study ordered by a doctor for an admitted patient appears in **To book**, on the **Machine calendar** and in the radiographer's list with the line "Ward (name), bed (code)" under the patient's name. It is booked like any other, from **To book**; it needs no payment first. If the doctor cancels the order before the patient is checked in the row shows **Order cancelled**: cancel the booking. Tell the ward nurse the time so the patient is brought to the department.

## Book a study

1. On **To book**, select **Book** on a **Ready to book** or **Contrast: checked at Start** study (not on **Waiting for payment**; an emergency study shows **Pay later** and can be booked). (On the **Machine calendar** you can instead select **Book** on a free time: a time that has already passed, or a gap shorter than the shortest waiting study, shows no Book.)
2. In **Study**, check the study. **Machine** lists only machines of the right kind that are in use.
3. Choose the **Date** (today up to 30 days ahead) and the **Time** (08:00 to 20:00). The length of the booking is the study's own slot length: you do not type it.
4. Select **Book**. The page shows **Booked:** with the **accession number** (for example RD-2627-000001), the machine, the day and the time, and the slip. Select **Print slip** and give it to the patient: it carries the preparation instructions (for example "Fast for 6 hours before the scan").

Rules, and why:

- **No double booking.** A machine cannot be booked twice for the same time, even by two desks at once. If someone just took the slot you get "That time was just taken or is not free. Choose another time."
- **Hours.** A study must start between 08:00 and 20:00 hospital time, and not earlier than today. "Studies are booked between 08:00 and 20:00" and "Bookings are open for the next 30 days only" say which rule applied.
- **Down machines.** A machine cannot be booked while it is in downtime.
- If the answer to Book does not arrive, the dialog says "Not sure the booking was made" and **Retry** will not book twice.

## Machine calendar

1. Open **Machine calendar**. It shows today with one column per machine. Choose another **Day**, or use **Machines** to show only some; **Today** comes back to today.
2. In time order each column shows: **Free** times, with a **Book** button; **bookings** with the accession number, the patient, the study and its state; and **Down** periods in grey with their reason.
3. **Machine hours** on each column are the minutes from **Start** to **Finish** of the studies done that day. You can look at earlier days to see them.
4. It updates every 30 seconds.

Select a booking to open its dialog:

- **Reschedule**, then **Move booking**: choose a machine of the same kind, a new date and time. It is refused once the study has started.
- **Cancel booking**, then the red **Cancel booking**: write the **Reason for cancelling** (at least 5 characters). The slot is freed and the study goes back to **To book**.
- **Did not come**: offered only after the booked time has ended, for a patient who never arrived. The study goes back to **To book**, marked "Did not come on" with the date, and can be booked again.
- **Print slip** prints the appointment slip again.
- **Order cancelled** (red) means the doctor's order was cancelled or refunded after the booking was made. The study cannot be started: cancel the booking.

## Machines

1. Open **Machines**. Each machine shows its code, kind and **In use** or **Not in use**.
2. **Add machine**: **Code** (like CT-2; it cannot be changed later), **Name** and **Kind of machine**. A code already used gives "Another machine already has this code."
3. **Edit**: change the **Name** or untick **In use** (a machine not in use cannot be booked). The code and kind never change.
4. **Add downtime**: choose the start and end (at most 30 days) and write the **Reason**, for example "Tube replacement". The machine cannot be booked in that period. If bookings fall inside it you get "Some bookings fall in that period. Move or cancel them first."
5. **End downtime** (on the machine, or on the calendar) ends a running downtime early. **Machines** shows only today's downtime: downtime entered for another day appears on the **Machine calendar** once you choose that **Day**, and is ended there.

## A machine out of service for a breakdown (Facilities 2)

The biomedical engineer links each imaging machine to its asset in the register. When that asset has an **open breakdown**, the machine is **Out of service**, and the system changes three things for you.

- **Machine calendar:** the machine's column shows a red notice "Out of service since (time)" with "Nothing new can be booked on this machine." and "N bookings on this day to move to another machine." (or "No booking on this day needs moving."). The button **Book** is not offered on that machine. Each booking still on it, from the time the machine went out of service, carries the tag "Move to another machine". A booking that is not booked or checked in any more, or that was over before the breakdown began, is not tagged.
- **Machines:** the machine shows a badge **Out of service** and the note "Out of service since (time) for a breakdown. Nothing new can be booked on it. Studies already booked stay: move each to another machine on the Machine calendar."
- **Booking:** a new booking, or a move of a booking onto that machine, is refused: "This machine is out of service for a breakdown, so nothing can be booked on it. Choose another machine." The study stays in **To book** until you book it on a machine that works.

What you do:

1. Open **Machine calendar** at the start of the day, and again when you hear a machine has stopped. A machine in red is out of service.
2. For each booking tagged "Move to another machine", select it, choose **Reschedule**, choose another machine of the same kind, a date and a time, and select **Move booking**. Where there is no other machine of the kind, cancel the booking with a **Reason for cancelling** and book it when a machine is free. Tell the ward or the patient the new time yourself (the slip is reprinted with **Print slip**).
3. Look at **Breakdowns** (menu "Facilities") to see when the engineer expects the machine back: the breakdown page shows **Expected back** and, under **Bookings to move**, the bookings (times and study only). You cannot change a breakdown.
4. When the engineer records **Back in service**, the notice and the badge go away and the machine can be booked again.

This is different from **Add downtime** on **Machines**, which you enter yourself for a planned stop such as a tube replacement. A breakdown is entered by the biomedical engineer, and nobody is messaged: look at the calendar.

The **Assets** pages show the asset of each linked machine, with its flags (**PM overdue**, **Calibration due soon** and so on) and its **Breakdowns** history, read only. You see no other asset. For a fault in the building (a socket, an air conditioner) use **Report a fault** under **My maintenance requests**; see [My maintenance requests](../my-maintenance-requests.md).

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

## Messages you may see

| Message | What to do |
|---|---|
| Another change was approved after this was written. Withdraw this request and propose it again from the current version. | Shown when you send: a newer version of the study was approved while you were editing, so nothing was sent. Open the study again and propose from the version as it is now. |
| This already has a setup. Reload the page. | Someone set it up, or proposed its setup, after you opened the page. Reload: it shows **Waiting for approval** or its setup. |
| Not sent: check the fields marked below. | Fix the field named beside the message, then **Check** again. |
| That time was just taken or is not free. | Choose another time. |
| The machine is down at that time. | Choose another time or machine. |
| This study cannot be done on that machine. | Choose a machine of the right kind. |
| This study is not paid yet. | The patient pays at the cashier first. |
| This order cannot be booked ... | The order may be cancelled or already booked. The list has been read again. |
| Someone else changed this just now. It has been read again ... | Check it and try again. |

## Not in the system yet

Sending the study to the machine (the DICOM worklist: the radiographer types the accession number into the machine), SMS reminders to patients, and the engineer's own breakdown records for you to edit (you only read them) are not built. See [Not in the system yet](../README.md#not-in-the-system-yet).
