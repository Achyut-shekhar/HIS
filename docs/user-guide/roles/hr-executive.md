> For HR executives (role "HR executive"). Describes the system as of 2026-12-23.

# HR executive guide

Your job in the system: keep the record of everyone who works at the hospital, and enter the professional registrations of doctors, nurses, pharmacists, pathologists and radiologists. HR keeps the records; IT creates the logins and gives the roles. Logging in and out is in [Getting started](../getting-started.md). How requests are approved is in [Approvals](../approvals.md).

## Your role and responsibilities

- **Your role:** You keep the hospital's staff records and enter the professional registrations of clinical staff. In the hospital's workflows, Hospital HR steps 1 (Onboarding) and 2 (Portal access, the HR part) are yours: you add the person and their registration, and IT then creates the login and gives the roles. HR manager colleagues verify the registrations you enter.
- **You are responsible for:**
  - Adding each new staff member with the right employee number, name, designation, department and joining date, before they start.
  - Keeping each record correct: name, designation, department and status (Active, On notice, Suspended).
  - Entering the registration of doctors, OPD nurses, pharmacists, pathologists and radiologists exactly as on the council's certificate, and handing the certificate to an HR manager to check.
  - Entering renewed registrations before the old ones expire, and revoking a registration that was entered in error or that the council has suspended or removed.
  - Telling IT when a person needs a login. When a person leaves you record the exit and its last working day, and the system ends the login itself (see [Exits](#exits)).
  - Keeping the hospital's courses and the mandatory list, running the training sessions and recording who attended and certificates from outside (see [Training](#training)).
  - Watching **Renewals** so that no registration or certificate expires unnoticed, and entering the renewed registration (see [Renewals](#renewals)).
  - Clearing the HR item of every leaver (ID card, documents, exit interview) under **Clearance**.
  - Importing the punch file of the attendance devices (**Import punches**) and recording or cancelling leave for someone (**Record leave for someone**), see [Import punches, and record leave for someone](#import-punches-and-record-leave-for-someone).
- **Your day:**
  - *Start of the day:* Open **My requests** and read any registration that was rejected: correct it and enter it again.
  - *During the day:* Add new staff (**New staff**) and tell IT; update records; enter registrations (**Add registration**) and pass the certificates to an HR manager; enter renewals when a registration shows "Expires in N days".
  - *End of the day:* Check **My requests** (**Waiting**) for registrations an HR manager has not verified yet. Log out.
- **Who you work with:**
  - *Work comes to you from:* the hospital's managers and departments (who joins, changes or leaves); the punch devices' file; staff who cannot ask for their own leave; staff who need a professional registration (their certificates); the HR manager (a registration rejected with a reason, to correct and enter again).
  - *Your work goes to:* the nursing superintendent and the heads of department (the punches you import appear on their **Attendance**, and the leave you record waits for them to decide); the HR manager (verifies the registrations you enter); the IT administrator (creates the login and gives the roles from the staff record you made, and disables the login of someone who has left).
- **Approvals:** You propose: every professional registration you enter is a request that an HR manager approves (verifies). You approve nothing. Nobody can approve their own request, and you cannot change your own staff record or registrations.
- **What the system records under your name:** Every staff record you add or change, and every registration you enter or revoke, is stamped with your name and the time; a registration you enter shows you as **Entered by**. So use only your own login, never share your password, and log out or lock the computer when you leave it.
- **Rules you must follow:**
  - Check the employee number before you save: it cannot be changed later.
  - Enter the name on the staff record exactly as on the certificate, and check it before you add a registration.
  - Change the name of someone with a clinical role only when you can enter the registration again straight away.
  - Give a reason (and a note for "Other reason") when you revoke a registration, and confirm it is you.
  - Never enter or revoke a registration on your own record.
- **Outside the system today:** Keeping documents and certificate scans (step 1), a message to anyone about a training session, an expiring registration or a leaver (nothing is sent: the lists are read in the system), the leaver's final pay and settlement, and the exit interview itself (the system records only that the item is cleared). Keep doing these as the hospital does today. Rosters are kept by the nursing superintendent and the heads of department; the punch devices are not connected (you import a file); leave balances and payroll are not built.
- **Who to ask:** For login or access problems, an IT administrator. For anything else, your department head.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions, such as revoking a registration, the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.
- An HR manager verifies each registration you enter, so also read [Approvals](../approvals.md).

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## What you see

- **Menu:** Home; under "Approvals": **My requests**; under "Administration": **Staff**; under "Staff": **Import punches**, **Leave**, **Training calendar**, **Training due**, **Courses**, **Renewals**, **Exits** and **Clearance**. In the menu under your name: **My shifts and leave** and **My training**.
- **Home tiles:** "My requests" (Your proposals, waiting or decided.), "Staff" (Staff records: who works here, their designation and department.) and "New staff" (Add a staff member before IT creates their login.).

You do not see logins, and you cannot create them or give roles. You cannot verify registrations: an HR manager does that.

## Find a staff member

1. Open **Staff**. The list says "Everyone who works at the hospital. HR keeps these records; IT creates logins for them."
2. In **Search staff**, type an employee number, or at least 2 letters of a name.
3. To see one status only, choose it in **Status**: Every status, Active, On notice, Suspended, Left the hospital.
4. The table shows Employee no., Name, Designation, Department and Status. Select **Show more** at the bottom for more.
5. Select a name to open the staff record.

## Add a new staff member

Add the person before they start, so IT can create their login.

1. Select **New staff** (on Home, or the button on the Staff list).
2. Fill in:
   - **Employee number**: 2 to 32 letters, digits or hyphens, for example EMP-0101. Small letters become capitals. It cannot be changed later, so check it.
   - **Full name**: as on their documents. It starts with a letter.
   - **Designation**: choose from the list ("Choose the designation"). IT uses it to suggest roles.
   - **Department**: choose one, or "No department".
   - **Joined on**: the joining date (YYYY-MM-DD). It is today unless you change it. It cannot be changed later.
3. Select **Save staff member**. The record opens with status **Active**.
4. Tell IT that the person needs a login.

If you see "This employee number is already in use", someone already has that number: search for it before trying again. If the network failed and you saved twice, the system says "This staff member was already saved." with **Open the record**.

<!-- screenshot: the New staff form -->

## Change a staff record

1. Open the staff record and select **Edit**.
2. On "Edit staff record", change the **Full name**, **Designation**, **Department** or **Status**. The employee number is shown but cannot be changed.
3. Select **Save changes**.

**Changing the name of someone with a professional registration.** A registration counts only under the name it was entered with. If the person has a registration that is verified or waiting for verification, the form shows a warning as you change the name: **"Changing the name affects the professional registration"**. The change is still allowed, but once you save it:

- a verified registration shows **Name changed** and stops counting at once, and a clinical role that needs the registration (doctor, OPD nurse, pharmacist, pathologist or radiologist) stops working at once;
- a registration waiting for verification can no longer be approved ("Cannot be approved: staff member renamed").

To make it count again, enter the registration again under the new name (see [Enter a registration](#enter-a-registration)) and have an HR manager verify it. If one was waiting, it must first be withdrawn (by whoever entered it) or rejected (by an HR manager), because only one registration per profession can wait at a time. Change the name of someone who holds a clinical role only when you can do this straight away. If the name was changed by mistake, changing it back to the name the registration was entered under makes it count again.

**Status** can be:

| Status | What it means in the system |
|---|---|
| Active | Works here; their login works. |
| On notice | Serving notice; their login still works. |
| Suspended | Their login stops working at once and every session they have open is ended. Setting them back to Active or On notice lets them log in again (their old sessions do not come back). |
| Left the hospital | Shown for people who have left. You cannot set it from this screen: record an exit instead ([Exits](#exits)) and the 00:01 job sets it after the last working day. A record that has left cannot be edited. |

When someone leaves the hospital, do not ask IT to disable the login: record the exit. The login stops at 00:00 on the day after the last working day.

If someone else saved the same record while you were editing: "Someone else changed this record; your changes were not saved." Select **Reload the record** and make your change again.

## Professional registration

Doctors, OPD nurses, pharmacists, pathologists and radiologists cannot be given their clinical role (Doctor (OPD), OPD nurse, Pharmacist, Pathologist or Radiologist) until their registration with their council is entered by HR and **verified by an HR manager** (never the person who entered it). The registration records the staff member's name as it was when entered. If the registration expires, is revoked, or the staff member's name is changed, the role stops working at once.

The **Professional registration** card on the staff record lists every registration with: Profession, Council, Number, Registered on, Last valid day, Status, Entered by and Verified by.

| Status | Meaning |
|---|---|
| Waiting for verification | Entered, not yet verified. It does not count yet. Select **Open the request** to see it. |
| Verified | Checked by an HR manager. It counts. |
| Expires in N days | Shown next to Verified when the last valid day is 30 days away or less ("Expires after today" on the last day). Enter the renewed registration now. |
| Expired | Its last valid day has passed. It no longer counts. |
| Name changed | The staff member's name was changed after it was entered. It no longer counts. Under it: "Entered under the name (old name). It counts again if the name is changed back, or once it is entered under the current name and verified by a second person." |
| Revoked | HR revoked it. It no longer counts. The reason, note, who and when are shown under it. |
| Rejected | The verifier rejected it. It never counted. |
| Withdrawn | The person who entered it took it back. It never counted. |

### Enter a registration

1. Open the person's staff record.
2. In the **Professional registration** card, select **Add registration**.
3. "Add a professional registration" opens for the person: "An HR manager, never the person who enters it, verifies it against the council's register or the original certificate before it counts." Check that the name on the staff record matches the certificate (correct the staff record first if it does not: the registration is recorded under the name the staff record has now). Fill in from the certificate:
   - **Profession**: Medical (doctor), Nursing or Pharmacy. Doctors, pathologists and radiologists all need **Medical (doctor)**; OPD nurses need **Nursing**; pharmacists need **Pharmacy**.
   - **Issuing council**: as written on the certificate, for example "State Medical Council".
   - **Registration number**: as on the certificate. Spaces are left out and letters become capitals. Up to 40 letters, digits, slashes, dots or hyphens.
   - **Registration date (optional)**: YYYY-MM-DD. Not in the future.
   - **Last valid day (optional)**: the last day it is valid. Leave it empty when the certificate gives none. Not in the past, and after the registration date.
4. Select **Send for verification**.
5. A "Sent for verification" notice says the registration "waits for an HR manager to verify it (never the person who entered it). It does not count until then." The row shows **Waiting for verification**.
6. Give the original certificate (or a copy) to an HR manager to verify it. The request is also in your **My requests**.

You cannot attach a scan of the certificate in the system yet.

### Renew a registration

When a registration shows "Expires in N days", get the renewed certificate and enter it as a new registration (steps above). You can enter it while the old one is still valid. Once the new one is verified, it counts; when the old one expires, nothing stops working. (While both are current, revoking one of them for "Entered in error" or "Other reason" leaves the role working: see [Revoke a registration](#revoke-a-registration).)

If the old one has already expired, the person's clinical role stopped working when its last valid day ended. It starts working again, without IT doing anything, as soon as the renewed registration is verified.

The **Renewals** list ([Renewals](#renewals)) shows what expires in the next 90 days.

### Revoke a registration

Revoke a verified registration when it was entered in error, or the council has suspended the person or removed them from its register.

**The reason decides how much is revoked:**

| Why? | What is revoked |
|---|---|
| Suspended by the council, Removed from the register | **Every** verified registration of that profession for the person, not only the one you chose (including a renewal, and expired or name-changed ones). A council's decision applies to the person, not to one certificate. |
| Entered in error, Other reason | **Only** the registration you chose. If the person has another current registration of the same profession, their role keeps working. |

A registration still waiting for verification is not touched by a revoke: the HR manager rejects it instead.

1. In the **Professional registration** card, select **Revoke** on the registration's row (shown for Verified, Expired and Name changed registrations).
2. "Revoke this registration?" says that the registration "stops counting now", and: "Suspended by the council or Removed from the register revokes every verified (profession) registration of (name), not only this one. Entered in error or Other revokes only this one."
3. Choose **Why?**: Entered in error, Suspended by the council, Removed from the register, or Other reason.
4. Add a **Note (optional)** (required for Other reason: **Note**, "Say why: the reason is Other").
5. Select **Revoke registration**, then [confirm it is you](../getting-started.md#confirm-it-is-you) with your password.
6. Read the notice on the card:
   - "(Profession) registration (number) revoked. A role that needs it stops working now." If a council reason revoked others too, it adds how many were "revoked with it".
   - Or, in yellow: "... revoked. (Name) still has another current (profession) registration, so a role that needs it keeps working until that one is revoked too." Revoke the other one as well if it should stop.

A registration that is still waiting cannot be revoked ("Not done: this registration was never verified. Withdraw or reject its request instead."). Withdraw it from **My requests** if you entered it.

<!-- screenshot: the Professional registration card with one Verified and one Waiting for verification row -->

## Import punches, and record leave for someone

(Hospital HR steps 3 to 5 for HR.) Two jobs of the **Staff** menu are yours: **Import punches** and **Leave**. You do not read **Attendance** or **Rosters** (the nursing superintendent, the heads of department and the HR manager do), and you do not decide leave.

### Import punches

The hospital's punch devices are not connected to the system. The device software saves a file of punches, and you bring it in under **Import punches** (menu group "Staff"). The superintendents and heads of department then read it against the rosters under **Attendance**.

1. Open **Import punches**. The page says: "One row per punch: employee number, date and time as YYYY-MM-DD HH:MM in hospital time, and the device code (optional). A header row is allowed." Example: `EMP-1053,2026-12-21 07:52,DEV-02`.
2. Choose the file under **Choose a file**, or paste its text under **Or paste the punches**. **File name** ("Kept in the list of imports") is filled from the file. The page counts the rows it can read: "N rows read, M that cannot be read (the result lists them by line)."
3. Select **Import punches**.
4. The box **Import finished** says "(file): X added, Y already there, Z refused." A table **Refused rows** gives the **Line** and **Why it was refused**, and never repeats the text of the line. The reasons include: "No staff member has this employee number", "The date and time is not YYYY-MM-DD HH:MM", "The time is in the future", an old time (older than 62 days), a time after the person's last working day, "The row could not be read (check the commas and quotes)", and "The row needs an employee number and a date and time". If more than 200 rows are refused, only the first 200 are listed ("Showing the first N of M refused rows").
5. Correct the refused lines in the device software or the file and import again: **rows already added are not added twice**, so importing the same file twice adds nothing the second time.

Rules: a file is at most 2 MB or 20,000 rows ("The punch file is over 2 MB or 20,000 rows. Nothing was imported. Split the file and import it in parts."). Your own punches are refused as a row ("The punch is for the person importing the file: nobody marks their own attendance"): somebody else must import them, because nobody puts in their own attendance. **Earlier imports** at the foot of the page lists the last files with **File**, **When**, **By**, **Added**, **Already there** and **Refused**. The file itself is not kept, only its name and counts. The row text is never shown or logged, because an employee number and a time are personal.

### Record leave for someone, and cancel it

A staff member usually asks for their own leave under [My shifts and leave](../my-shifts-and-leave.md). You enter it for someone who cannot, for example a person with no login.

1. Open **Leave** (menu "Staff") and select **Record leave for someone**.
2. Type at least 2 characters under **Find the staff member** and select **Choose (name)** (only staff who are Active or on notice are offered; **Choose someone else** starts again).
3. Fill the same form as the person would: **Kind of leave**, **First day**, **Last day**, **Reason (optional)** (the form says that only the person, HR and the decider can read it) and, for each of the person's shifts in those dates, a **Cover**.
4. Select **Record leave**. It goes to the decider like any leave (the nursing superintendent for a nurse, otherwise the head of the person's department, otherwise an HR manager). Nobody decides leave they themselves asked for or recorded: if the decider would be you, another HR manager or an HR executive must record it.

**Leave** also lists every leave: filter by **Status** (default "Waiting for approval"), **From** and **To**; the table shows **Person**, **Kind**, **Dates**, **Status** and **Shifts without cover**; **Open** shows one leave with its shifts, covers and, for you, the reason. "No leave matches." means the list is empty.

To **cancel** an approved leave before its first day (the person's plans changed): open it, select **Cancel the leave**, write **Why** (at least 5 characters) and select **Cancel the leave** again ("Keep the leave" goes back). The shifts that were put on leave are **not** put back on the roster, and a cover's shift stays: tell the nursing superintendent or the head of department to re-roster the person. A leave that has begun, or one that is not approved, cannot be cancelled: "Only approved leave can be cancelled, and only before its first day."

## Training

(Hospital HR step 6.) You keep the hospital's courses and the **mandatory list**, schedule sessions, book people, record who attended, record certificates obtained outside, and read who is due. The nursing superintendent does the same for nursing staff; a head of department and the medical superintendent can read. Each person sees their own under [My training](../my-training.md). Under "Staff" the menu has **Training calendar**, **Training due** and **Courses**.

### Courses and the mandatory list

Open **Courses**. The **Course list** card shows the **Courses** table (**Code**, **Course**, **Valid for**, **In use**). **Valid for** says "24 months" or "Never expires". The hospital starts with basic life support (BLS), advanced cardiac life support (ACLS), fire safety (FIRE), infection control and hand hygiene (IPC), biomedical waste handling (BMW), patient safety and incident reporting (PSAFETY), radiation safety (RADSAFE) and prevention of sexual harassment (POSH). These are starting values: the hospital decides the list and the months.

- **Add a course:** select **Add a course**, fill **Course code** (2 to 20 letters, digits or underscores, starting with a letter; the system makes it upper case, and it cannot be changed), **Course name** and **Valid for (months)** (1 to 120; leave it empty for a course that never expires), and save.
- **Change a course:** select **Change** on its row. The dialog "Change (course)" has the name, **Valid for (months)** and the checkbox **This course is in use**; clear it to turn the course off. Tick **Show courses turned off** to see them. A new validity applies to certificates recorded from then on; a certificate already recorded keeps the date it was given.
- **The mandatory list.** The **Mandatory list** card says which course each job title (designation) must have. The **Mandatory courses** table has **Course**, **Mandatory for** and a **Remove** button; "Nothing is mandatory yet." means it is empty. Select **Add to the mandatory list**, choose the **Course** and **Mandatory for** (**Everyone**, or one designation; the field starts on "Choose who it is mandatory for") and select **Add to the list**. Removing a course from the list keeps its history; adding it again turns it back on. The starting list: fire safety, infection control and biomedical waste for everyone; basic life support for every nursing and medical designation; advanced cardiac life support for intensivists and anaesthetists; radiation safety for radiographers; patient safety for nursing, medical and pharmacy designations. Prevention of sexual harassment is a course but is mandatory for nobody until the hospital decides.

A mandatory course for everyone makes every active person due for it at once: check the list before you add one.

### Schedule a session and book people

1. Open **Training calendar**. It shows one month at a time (**Previous month**, **Next month**), with **Course** (All courses) and **Status** (All, Scheduled, Held, Cancelled) filters. The table **Training sessions** has **When**, **Course**, **Place**, **Trainer**, **Seats** ("N of M booked") and **Status**. A month with nothing says "No sessions in (month year)."
2. Select **Schedule a session**. In the dialog fill **Course**, **Starts** and **Ends** (hospital time; the start must be in the future and the session at most 12 hours), **Place**, **Trainer** (an outside trainer is fine) and **Seats** (1 to 200). Select **Schedule session**.
3. Open the session. Its page has an **Attendees** card (**Person**, **Designation**, **This course** (the person's due status for this course, or "Not mandatory for them"), **Attendance**).
4. In the **Book people** card type 2 or more characters of the employee number or name under **Find the person**. Each result shows a due-status badge, so you can book the people who need it first. Select **Choose**, and the person is listed under **To book** (**Do not book** takes them out). The button reads "Book 1 person" or "Book N people"; the card says "N seats are left." Only people who are Active or on notice, and who have not left before the session date, can be booked. If two of you take the last seat at once, one is refused: "The session has no seat left for everyone chosen. Choose fewer people or raise the seats."
5. **Remove** (on a person's row) takes someone off, until the session starts. **Change the session** edits the place, trainer, seats and times of a session that has not started (the dialog has **Save changes**). Moving the start to a day after a booked person's last working day is refused.
6. **Cancel session** (before it starts) asks for a **Reason**; the buttons are **Cancel session** and **Keep the session**. A cancelled session shows "Cancelled. Reason: (reason)."

### Record attendance and results

From the start of the session until 7 days after it ends, the **Record attendance** card shows the **Mark attendance** table. For each person choose **Attendance of (name)** (Not marked, Attended, Absent) and **Result of (name)** (No result, Passed, Failed; it works only when Attended), then select **Save attendance** ("Attendance recorded."). The session becomes **Held**.

- A person marked **Attended** with **Passed** (or **No result**, for a course with no test) gets a completion for the course at once, valid for the months the course lasts. **Failed** or **Absent** gives none.
- Marking again corrects a mistake: a completion made for someone later marked Failed or Absent is voided.
- You can never mark yourself ("Nobody does this about themselves. Ask a colleague."), and after 7 days the system says: "Attendance can be recorded from the start of the session until 7 days after it ends."

### Record a certificate obtained outside

Open the person on **Staff**: the **Training** card shows **Mandatory courses** (**Course**, **Status**, **Last done**, **Validity**), **Completions** (**Course**, **Completed**, **Valid until**, **How**) and **Booked sessions**. Select **Record a certificate**, fill **Course**, **Completed on** (not in the future), **Issued by** and **Certificate number**, and select **Record certificate**. Nobody else checks it. A completion recorded by mistake is not deleted: select **Void**, write the **Reason** and select **Void completion**; it stays in the list marked **Voided** and no longer counts. On your own record the card says "This is your own record. Someone else records your certificates."

### Training due

**Training due** lists people whose mandatory training is Not done, Expiring soon (30 days or fewer left) or Expired. Filter by **Department**, **Designation**, **Course** and **Status** (All, Not done, Expiring soon, Expired). The table **Training due** has **Person**, **Designation**, **Department**, **Course**, **Status** and **Validity** ("Never done", or "Valid until (date)" with "(Expires in N days)"); **Show more** loads the next page. People who have left are not listed. With nothing to show the page says "No one has training due with these filters." Nobody is sent a message: book the people yourself.

**Training of one person.** In **Training due**, and among the attendees of a session, the person's name and number (for example "Anita Rawat (EMP-9001)") is a link. It opens **Training of (name)**, with the line "(employee no), (designation), (department)" under the heading and the same card as on the staff page: **Mandatory courses**, **Completions**, **Booked sessions**, and **Record a certificate** and **Void** where your role may. "This person's training was not found, or is outside what you can see." means the person is not one you look after. On your own record the page says "This is your own record. Someone else records your certificates. You can also see it under My training." and offers no button. **Open the staff record** appears only for a role that reads staff records.

## Renewals

(Hospital HR step 7.) **Renewals** (menu "Staff") lists professional registrations and mandatory training certificates that expire within 90 days, or have expired and not been renewed. Filter by **What** (Registrations and certificates, Professional registration, Training certificate), **State** (Expiring and expired, Expiring, Expired), **Expiring within (days)** (1 to 90, default 90), and **Department** and **Designation**. The table **Expiring and expired** has **Person**, **Department**, **Designation**, **What** (for example "Professional registration: Nursing"), **Last valid day**, **Days left** ("Expires in 19 days", "Expires today", "Expired 2 days ago") and **Alert**. The person's name opens their staff page.

Every night at 00:15 the system raises an alert for each item: **60 days left**, **30 days left**, **7 days left** and **Expired** for a registration; **30 days left** and **Expired** for a certificate. The second section **Open alerts** lists them (**Person**, **What**, **Alert**, **Last valid day**, **Raised on**, **Reported to the medical superintendent**). Nobody is sent a message: you read the list. An alert closes by itself once the item is renewed.

- **Renew a registration:** enter the new one on the person's staff page and have an HR manager verify it, as in [Renew a registration](#renew-a-registration). The staff page's **Registrations** card also shows a badge "Expires in N days" from 60 days before the last valid day (red at 7 days or fewer).
- **Renew a certificate:** record the new completion (a session, or **Record a certificate**).
- **An expired registration is reported to the medical superintendent** (the **Alert** says **Expired**, and the last column "Waiting for acknowledgement" or "Acknowledged by (name)"). It does not wait for you: the person's clinical access has already stopped on the day after the last valid day. You still have to enter the renewal.

The medical superintendent acknowledges the report; see [Medical superintendent](medical-superintendent.md#expired-registrations).

## Exits

(Hospital HR step 8.) When someone leaves, you record the exit and the **last working day**. The person's login works until the end of that day, stops at 00:00 the next day, and a job at 00:01 makes the staff record **Left the hospital** and takes their roles away. Nobody has to ask IT to disable the login. You can never record or change your own exit: ask a colleague.

### Record an exit

1. Open the person on **Staff**. The **Exit** card (visible to HR and IT, the two roles that open staff records and read exits) has **Record exit** while there is no open exit and the person has not left.
2. In the dialog fill **Kind of exit** (Resignation, Retirement, Termination, End of contract, Death, Other), **Notice given on** (today by default; not in the future), **Last working day** (today or later, and not before the notice date) and, if you wish, **Note (optional)**: "Private: only people who manage exits can read it" (HR only; it is never on the Clearance page, the lists others see or the Inbox). Select **Record exit** and confirm it is you with your password.
3. The person becomes **On notice** (a suspended person stays suspended). The card shows **Kind of exit**, **Status** ("Serving notice"), **Notice given on**, **Last working day** (with the days left), **Access ends** (00:00 on the next day), **Recorded by**, and the five **Clearance items**.
4. A yellow box **After the last working day** lists what the last working day leaves behind, as counts: "Shifts on rosters after the last working day: the roster keeper must change them", "Training sessions booked after the last working day", "Leave that reaches past the last working day", "Shift swaps waiting that reach past the last working day". The system does not change any of these: tell the roster's keeper (the nursing superintendent or the head of department), remove the person from the sessions, and let the leave and swaps be decided or rejected.

If the person is the last IT administrator with access, the exit is refused ("This is the last IT administrator with access. Another administrator must be made first."): ask IT.

### Change, withdraw, or end access now

While the exit is **Serving notice** and access has not ended, the **Exit** card offers:

- **Change last working day:** choose **New last working day** and write a **Reason**, then **Change last working day**. The login's end moves with it.
- **Withdraw exit:** the person stays; write a **Reason** and select **Withdraw exit**. The status goes back to Active (a suspended person stays suspended) and the end of access is cancelled.
- **End access now:** for a termination for cause or a death. The dialog "End access now?" says the person is logged out at once and cannot log in again, and that it cannot be undone. Write a **Reason** and select **End access now**, then confirm your password. The last working day becomes today if it was later. The staff record still says **On notice** until 00:01 the next night.

Once access has ended: "This person's access has already ended, so the exit can no longer be changed or withdrawn." A person who has left is not given a second exit; if they return, add a new staff record.

### Clearance

Each exit has five **Clearance items**, one per function: **Handover of duties** (Department), **Logins, devices and tokens** (IT), **Items issued (keys, instruments, uniforms)** (Stores), **Advances and dues** (Accounts) and **ID card, documents and exit interview** (HR). Each is cleared by the people of that function: the head of department (the nursing superintendent for a nurse; HR when the person has no head), IT, the store keeper or the materials manager, the billing head, and you. Clearing does not hold back the end of access: access ends on the last working day whatever the clearance says.

- **Your items.** Open **Clearance** (menu "Staff"). Choose **State** (Waiting, Cleared) and **Item**. Select **Clear** on a row, choose **Outcome** (**Clear** or **Dues noted**), write a note (**Note (optional)**; with **Dues noted** the box asks **What is due** and a note is required: write words, never amounts) and select **Save**. A row for your own exit says "Your own exit" instead of a button.
- **A wrong clearance** is reopened from the **Exit** card: select **Reopen** on the item, write a **Reason** and select **Reopen item**.
- The card shows "N of 5 cleared", or **Clearance complete** when all five are done. A cleared row reads "(Clear or Dues noted) by (name), (time)".

### Exits

**Exits** (menu "Staff") lists exits. Filter by **Status** (Every status, Serving notice, Left, Withdrawn; default Serving notice) and **Kind of exit**. The table has **Person**, **Kind**, **Status**, **Last working day**, **Days left** ("N days left", "Last day today"), **Clearance** ("N of M cleared"), **Access** ("Ends (time)" or "Ended (time)") and **Open**, which opens the exit page (**Staff record**, a second link, opens the staff page). "No exits match." means none.

**Exit of one person.** **Open** on the Exits list opens **Exit of (name)**: the **Exit** card with its fields, the yellow warnings, the **Clearance** section and **Clearance items**. You see the note and all the buttons (**Change last working day**, **Withdraw exit**, **End access now**, **Clear**, **Reopen**) here as on the staff page. **Staff record** (next to **Open**, and **Open the staff record** on the page) goes to the person's staff page and is shown only to a role that reads staff records. On your own exit the page says "This is your own record: you cannot change your own exit."

### What the 00:01 job does

On the night after the last working day the job ends the person's sessions and roles, makes the staff record **Left the hospital** and the exit **Left**. If it was missed, it catches up the next night; the person's login has stopped working at 00:00 regardless. IT sees the job under **Background jobs**.

**What the leaver sees.** A leaver who is still logged in when access ends is sent to the login page, which says "Your access has ended. If you have left the hospital this is expected; contact HR if it is wrong." (after the job has run, "Your access has ended because your staff record shows you have left. Contact HR if this is wrong."). Trying to log in gives "This login is not active. If your access has ended or you have left the hospital, contact HR; otherwise contact IT." Do not read the first two as a fault: they are the control working. A person who has left appears no more in training due, renewals, rosters or punch imports after their last working day.

## Follow your requests

Open **My requests**. **Waiting** shows registrations not yet verified, and leave you recorded that is not yet decided; **Decided** shows the rest. If one was rejected, open it to read why, correct the details and enter it again. To take back one you entered by mistake, open it and select **Withdraw request**, then **Confirm withdrawal**.

## Rules, and why

- **You cannot change your own staff record**, or add or revoke a registration on it. Ask another HR colleague. ("You cannot change your own staff record; ask another HR colleague" / "Nobody adds or revokes a registration on their own staff record. Ask someone else in HR.") This stops anyone from changing their own designation or making themselves a doctor.
- **HR keeps records but cannot create logins or give roles.** One login cannot do both jobs, so no one can invent a staff member and give them access.
- **A registration counts only after an HR manager verifies it.** The person who entered it can never verify it, and nobody verifies their own.
- **A registration counts only under the name it was entered with.** Otherwise a verified registration could be moved to a different person by renaming the staff record.
- **One waiting registration per person and profession.** If one is already waiting: "Not sent: a (profession) registration for this staff member is already waiting for verification." Select **Open the waiting request**.
- **Nothing new for people who have left.** "Not sent: this staff member has left the hospital, so no new registration can be entered." A registration of someone who has left can still be revoked.
- **The last IT administrator cannot be suspended, and cannot leave.** The hospital must always have an IT administrator with access: recording the exit of the only one is refused.
- **Nobody acts on their own record** in training, renewals or exits: you cannot mark your own attendance, record your own certificate, record or change your own exit, or clear an item of your own exit.
- **An exit's note is private** to HR. Nobody else sees it.

## Messages you may see

| Message | What to do |
|---|---|
| This employee number is already in use | Check the number; search the Staff list. |
| An employee number has 2 to 32 letters, digits or hyphens, and starts with a letter or digit | Correct the number. |
| Start the name with a letter | Correct the name. |
| Someone else changed this record; your changes were not saved. | Select **Reload the record** and make your change again. |
| This person has left the hospital. Their record cannot be changed here. | No change is possible. |
| You cannot change your own staff record; ask another HR colleague | Ask a colleague. |
| Enter the council that issued the registration / Start the council's name with a letter | Correct the council. |
| A registration number has up to 40 letters, digits, slashes, dots or hyphens, and starts with a letter or digit | Correct the number. |
| The registration date cannot be in the future | Check the date. |
| The last valid day cannot be in the past | An expired certificate cannot be entered. Get the renewed one. |
| The last valid day comes after the registration date | Check both dates. |
| Not sent: a (profession) registration for this staff member is already waiting for verification. | Open the waiting request. |
| Nobody adds or revokes a registration on their own staff record. Ask someone else in HR. | Ask a colleague. |
| Changing the name affects the professional registration (warning on Edit staff record) | Save only if you will enter the registration again under the new name straight away. |
| This person already has an open exit. Open it instead. | Use the **Exit** card of that person. |
| This person has already left. A person who left is not given another exit; HR makes a new staff record if they return. | Add a new staff record. |
| The last working day must be today or later, and not before the notice date. | Correct the dates. |
| This is the last IT administrator with access. Another administrator must be made first. | Ask IT. |
| This person's access has already ended, so the exit can no longer be changed or withdrawn. | Nothing can be done; the 00:01 job makes it final. |
| This clearance item is cleared by another function. | Leave it to them. |
| The session has no seat left for everyone chosen. Choose fewer people or raise the seats. | Choose fewer people or change the session's seats. |
| Some people cannot be booked: they have left or leave before the session, or are already booked. | Book the others. |
| This session is cancelled, held already or has started, so this cannot be done now. | Schedule a new session. |
| Nobody does this about themselves. Ask a colleague. | Ask a colleague. |

## Not in the system yet

The connection to the punch devices (you import a file), leave balances, payroll and the final settlement of a leaver, attaching certificate scans and other documents, messages (SMS or email) for alerts, training or exits, and checking a council's register online are planned but not built. See [Not in the system yet](../README.md#not-in-the-system-yet).
