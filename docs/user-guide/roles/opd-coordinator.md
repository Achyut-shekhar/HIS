> For the OPD coordinator (role "OPD coordinator"). Describes the system as of 2026-12-24.

# OPD coordinator guide

The OPD coordinator keeps each doctor's weekly sessions and the days a doctor is not available, which decide the slots patients can be booked into, and may book, reschedule and cancel appointments. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You shape the doctors' OPD day. You say, for each doctor, which weekdays and hours they see patients, how long a slot is and how many patients a slot takes, and you record the days a doctor is away. Front office books patients into the slots you make. The hospital's workflows document calls this Front office and OPD step 1 (appointments). You are not clinical and you never see or type a price.
- **You are responsible for:**
  - Recording a complaint made to you (you do not print feedback slips: front office and the OPD nurse do).
  - Adding a session when a doctor starts seeing OPD patients on a weekday, and ending it when that stops.
  - Adding **Add unavailability** for a leave, a conference or any part of a day, and withdrawing it if the doctor is back.
  - Reading the impact warning before you end a session or add unavailability: it tells you how many booked appointments will need rebooking.
  - Seeing that the front office rebooks those appointments (**To rebook**).
  - Booking, rescheduling and cancelling appointments when you take a call yourself.
- **Your day:**
  - *Start of the day:* Log in. Open **To rebook** to see whether any appointment lost its slot since yesterday.
  - *During the day:* When a doctor tells you of leave or a changed timetable, open **Doctor schedules** and make the change. Read the impact warning and tell the front office. Book or reschedule appointments you handle.
  - *End of the day:* Open **To rebook** once more. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Doctor and the Head of department (their timetable and leave); HR (a doctor who has left or is suspended stops being offered, which shows as appointments to rebook); the Front office (they ask you to change a doctor's day, because they cannot).
  - *Your work goes to:* the Front office (the slots they book into, and the appointments left to rebook after your change, which they phone about); the Doctor (the doctor's **My appointments** follows your sessions); the Medical superintendent (reads **Doctor schedules** and **Appointments**).
- **Approvals:** None. You neither propose nor approve anything: a session or unavailability is saved at once and recorded under your name.
- **What the system records under your name:** Every session you add or end, every unavailability you add or withdraw, every appointment you book, move or cancel (with the reason), and every appointment search and patient record you open. Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - Read the impact warning before you go on, and tell the front office that appointments will need rebooking.
  - Never end a session or add unavailability just to hide a full day: booked patients are not cancelled by the system, and somebody has to phone each of them.
  - Give a real reason for an unavailability (3 to 200 characters).
  - Do not double up: a doctor has one session at a time on a weekday.
- **Outside the system today:** Sending SMS to patients, a waiting list for full slots, doctors' leave approval (the leave itself is HR's, you record only what it means for OPD), and deciding which doctor sees which department (HR and the department). Keep doing these as the hospital does today.
- **Who to ask:** For login or access problems, an IT administrator. For a doctor's registration or staff record, HR. For anything else, your supervisor.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## What you see

- **Menu:** Home; under "OPD": **Doctor schedules**; under "Front office": **Appointments**, **Reminder calls** and **To rebook**; and **Find a patient**.
- **Home tiles:** "Doctor schedules" (Each doctor's weekly sessions and the days a doctor is not available; the OPD coordinator changes them.), "Appointments" (Book a doctor's slot, see the day's slots and who is booked, check a patient in, reschedule or cancel.), "Reminder calls" and "To rebook".
- You cannot **Check in** a patient: that is the front office's step, when the patient arrives. You can book, reschedule and cancel, but you cannot start OPD visits.

## Doctor schedules

Open **Doctor schedules** (menu "OPD"). The intro says "Each doctor's weekly sessions and the days a doctor is not available. Appointments are booked in the slots these give." Choose the **Department** ("All departments") and the **Doctor** ("All doctors") to narrow the list; both are built from what is listed.

- The table **Sessions** has the columns Doctor (with the department under it), Day, Time ("09:00 to 13:00"), Slots ("16 of 15 minutes", "2 patients per slot" or "1 patient per slot"), From and Until ("No end date" when none). "No session in force or planned." means nothing is set.
- The table **Not available** has the columns Doctor, Date, Time ("Whole day" or "14:00 to 16:00") and Reason. "No doctor is marked unavailable." means none.
- Your buttons are **Add a session**, **Add unavailability**, **End session** (on a session row) and **Withdraw** (on an unavailability row).

### Add a session

1. Select **Add a session**. In the box "Add a session" choose the **Department** and the **Doctor** (only doctors who can see patients are listed), and the **Weekday**.
2. Fill in **Starts** (09:00 is suggested), **Ends** (13:00), **Slot length (minutes)** (15), **Patients per slot** (1) and **First day** (the day the session begins; today or later).
3. Select **Add session**.

The session runs every week from **First day** until you end it. The system refuses:

- a slot length that does not divide the session exactly ("The slot length must divide the session exactly");
- a session that overlaps another of the same doctor on that weekday ("This doctor already has a session on that weekday at overlapping times and dates. End the other one first, or choose other times.");
- a doctor who cannot see patients now (the reason is given).

Adding a session cannot leave any appointment to rebook, so there is no impact step. To change a session's hours, end the old one and add the new one starting the day after.

### End a session

1. On the session's row select **End session**. (The button is shown only on a session with no end date.)
2. The box "End session" shows the doctor, weekday, times and department. Choose the **Last day of the session** ("The session still runs on this day and stops after it.").
3. Select **Check and continue**. The box "Before you go on" says "N booked appointments will need rebooking." ("1 booked appointment will need rebooking." or "No booked appointment is affected."). With more than 0 it adds "They stay booked; the front office finds them under To rebook and phones each patient."
4. Select **End session**, or **Back** to change the day.

The last day cannot be earlier than yesterday. Appointments after the last day are not cancelled: they become **To rebook**.

### Add unavailability

1. Select **Add unavailability**. Choose the **Department**, the **Doctor** and the **Date**.
2. **Whole day** is ticked. Untick it to give **From** and **To** for part of a day.
3. Write the **Reason** (3 to 200 characters).
4. Select **Check and continue**. "Before you go on" shows how many booked appointments will need rebooking, with the date, times and reason. Select **Add unavailability**, or **Back**.

No new booking can be made in that time. Appointments already booked in it stay booked and appear under **To rebook**.

### Withdraw an unavailability

On the row select **Withdraw**. The box "Withdraw unavailability" says "The doctor offers these slots again." Select **Withdraw** (or **Keep it**). Appointments that were left to rebook stop being so; there is no impact step.

## Appointments and rebooking

You use **Appointments**, **Reminder calls** and **To rebook** as the front office does. The steps for booking (by phone or at the counter), the appointment slip, searching, rescheduling, cancelling, reminder calls and **To rebook** are in the [front office guide](front-office.md#appointments). Differences for you: you cannot **Check in**, and you can read patients' records with **Find a patient** to choose the patient a booking is for.

After you end a session or add unavailability, tell the front office how many appointments to rebook: **To rebook** shows them, but nobody is sent a message.

## Complaints

**Record a complaint.** (You hold the right to record, but not the right to print a feedback slip or enter a paper form: ask front office or the OPD nurse.) When a patient, a relative or a visitor makes a complaint to you in person, by phone, by letter or by email, select your name at the top right and choose **Record a complaint**. Choose the **Department** the complaint is about, the **Kind of complaint**, how it was **Received**, write **The complaint** in their words (10 to 2000 characters), tick **The complainant wants to be contacted** if they asked for a reply, and select **Record complaint**. The head of that department is told at once and has 7 days to reply. Type the **Patient UHID** only if the complaint is about one patient; you never see the patient's name afterwards. Do not promise an outcome. The steps are in [Feedback and complaints](../feedback-and-complaints.md).

**Hand-offs.** You record it; the head of the department replies and closes it; the quality team can move it or withdraw it. You do not see the reply.

## Messages you may see

| Message | What to do |
|---|---|
| This session or unavailability already ended, was withdrawn or changed meanwhile. It has been read again. | Look at the list again and repeat only if it is still needed. |
| This doctor already has a session on that weekday at overlapping times and dates. End the other one first, or choose other times. | End the other session first, or change the times. |
| The slot length must divide the session exactly | Choose a slot length that divides the hours (for example 15 minutes for 09:00 to 13:00). |
| Not sure this was saved | Select **Retry**: it will not add a second session. |
| You do not have access to this list. Ask IT if you need it. | Ask IT for the OPD coordinator role. |

## Not in the system yet

Sending SMS reminders to patients, a waiting list for full slots, and a separate approval for a change to a doctor's day are not built. A doctor's leave itself is kept by HR outside this system. See [Not in the system yet](../README.md#not-in-the-system-yet). Feedback by SMS or email link (the slip and the paper form are the only ways), the patient page in Hindi, and a way to choose a visit or stay when you record a complaint.
