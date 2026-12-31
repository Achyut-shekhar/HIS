> For IT administrators (role "IT administrator"), and for the hospital team that takes over the system. Describes the system as of 2026-12-24.

# IT administrator guide

Your job in the system: give each staff member a login and the roles their job needs, keep logins safe (passwords, locks, sessions, two-step login), add hospital departments, and approve other IT administrators' privileged changes. HR keeps the staff records; you cannot change them. Logging in and the "Confirm it is you" box are in [Getting started](../getting-started.md). How approvals work for everyone is in [Approvals](../approvals.md).

## Your role and responsibilities

- **Your role:** You run access to the system. In the hospital's workflows, Hospital HR step 2 (Portal access) is shared between HR and you: HR adds the person and, for clinical staff, the verified registration; you create the login and give the role that fits the designation. You can also add hospital departments.
- **You are responsible for:**
  - Keeping the patient feedback server and its page running, apart from the staff system (see [The patient feedback server and its page](#the-patient-feedback-server-and-its-page)).
  - Creating a login for each current staff member (Active or On notice) and giving only the roles their job needs.
  - Giving clinical roles only when the person has a current, verified registration (the system will not allow it otherwise).
  - Removing roles and disabling logins of people who leave, change job or raise a security concern, and ending their sessions.
  - Resetting forgotten passwords and lost two-step login, and unlocking logins, after checking who is asking.
  - Adding hospital departments.
  - Approving other IT administrators' privileged requests (IT administrator, HR manager, HR executive, Billing head roles, and resets for those logins).
  - Reviewing logins regularly and watching **Recent activity** for guessing of passwords.
  - Keeping enough IT administrators (see "For the hospital team taking over").
- **Your day:**
  - *Start of the day:* Open **Inbox** for privileged requests, and the **Logins** tile to see how many are locked.
  - *During the day:* Create logins for staff HR has added, give or remove roles, reset passwords, unlock logins, end sessions, clear the IT item of each leaver (see [People who leave](#people-who-leave-exits-and-the-it-clearance-item)), add departments, and decide requests from other IT administrators.
  - *End of the day:* Check **Inbox** and **My requests** for anything still waiting. Log out.
- **Who you work with:**
  - *Work comes to you from:* the HR executive and the HR manager (staff records to give logins to, verified registrations, and each exit they record, which ends the login by itself); every member of staff (forgotten passwords, locks, lost phones); other IT administrators (privileged requests to decide).
  - *Your work goes to:* every member of staff (each person's login and roles decide which screens they see; one-time passwords go to the person, in private); other IT administrators (your privileged requests, for them to decide).
- **Approvals:** You propose: giving IT administrator, HR manager, HR executive or Billing head, and resetting the password or two-step login of a login that holds one of these. Another IT administrator approves. You approve other IT administrators' requests of this kind. Nobody can approve their own request, or one about their own login. Removing a role needs no approval.
- **What the system records under your name:** Every login you create, role you give or remove, reset, unlock, disable and session you end is stamped with your name and the time, and appears in the login's **Recent activity**. So use only your own login, never share your password, codes or recovery codes, and log out or lock the computer when you leave it.
- **Watching the automatic work:** the system does some work by itself at night (the midnight census and its bed-day charges, releasing lapsed bed holds, clearing old records, raising renewal alerts at 00:15, making the day's cleaning rounds at 00:05, raising licence and statutory duty alerts at 00:20, moving up the alerts nobody acknowledged every 5 minutes, freezing yesterday's daily numbers at 00:30, building the daily digest at 09:00 and ending the access of leavers at 00:01). You read **Background jobs** to see that it ran, and you keep the background worker (a separate program on the server) running.
- **Rules you must follow:**
  - Check who is asking before a password reset, unlock or two-step reset.
  - Give a one-time password only in private, never by group chat or email.
  - Give only the roles the job needs.
  - Never give one login both an HR role and IT administrator.
  - Do not change your own login: another IT administrator does that.
  - Keep your own recovery codes safe, away from the computer.
- **Outside the system today:** Device logins and shorter timeouts for shared computers, a screen to review who looked up which patient, a screen to change which roles each designation suggests, and emergency ("break-glass") access are not in the system yet. Messages to leavers or to HR about exits are not sent: HR and the clearers read their lists.
- **Who to ask:** For login or access problems, another IT administrator: nobody changes their own login. For anything else, your department head.

## Logging in, in brief

- Open the hospital's address in your web browser and log in with the username another IT administrator gave you (the first IT administrator gets it from the technical team).
- The first time, log in with your one-time password, then set your own password of at least 12 characters. Never share it.
- Two-step login is required for your role: after your first password change the system takes you to set it up and opens nothing else until it is done. Keep your recovery codes safe, away from the computer.
- Most actions on a login show "Confirm it is you": type your password and your two-step code.
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. Another IT administrator can unlock it sooner.
- You propose and approve privileged changes, so also read [Approvals](../approvals.md).

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## Before you start: two-step login

IT administrators must use two-step login. At your first login, after you set your own password, the system takes you to "Set up two-step login" and opens nothing else until it is done. Follow [Setting it up](../getting-started.md#setting-it-up), and keep your recovery codes safe, away from the computer.

Almost every action on a login asks you to [confirm it is you](../getting-started.md#confirm-it-is-you) with your password **and** your two-step code.

## What you see

- **Menu:** Home; under "Approvals": **Inbox** and **My requests**; under "Administration": **Staff**, **Logins**, **Departments** and **Background jobs**; under "Staff": **Exits** and **Clearance**.
- **Home tiles:** "Approvals waiting", "My requests", "Logins" (Create logins, reset passwords, unlock, give roles and end sessions.), showing how many logins are locked ("N locked" or "None locked"), "Staff", "Departments" (Hospital departments used in staff records, OPD visits and billing.), "Background jobs" (What the system does by itself: schedule, last run and anything overdue.) and "Security" (Your two-step login and recovery codes.).
- You do not see patients or billing. You can open staff records, but not change them.

## Add a department

Only IT administrators can add hospital departments. Once added, HR can assign staff to the department and billing can add services under it.

A new department does **not** appear in front office's **New OPD visit** form straight away. That form lists only departments with at least one active consultation service. Before patients can be booked under it:
1. A billing executive adds a consultation service in the department (**New service**, category Consultation), and the billing head approves it.
2. A billing executive gives that service a price, and the billing head approves it. Without a price, a cash visit is still created but is recorded as missing a price.
3. HR adds a doctor to the department, and the doctor's registration is verified. IT then gives them the doctor role. Until then the form's **Doctor** list for the department is empty.

To add a department:

1. Open **Departments** (from the home tile or under "Administration" in the menu).
2. Select **Add department**.
3. Enter the **Department code** (up to 32 letters, digits, `_` or `-`, starting with a letter or digit; saved in upper case, for example `ORTHO`) and **Department name** (2 to 100 characters, starting with a letter or digit, for example `Orthopaedics`).
4. Select **Add department**.
5. "Department (name) ((code)) added." appears and the department is shown in the active list immediately. Both code and active name must be unique.

## Find a login

1. Open **Logins**. "Staff logins: who can log in, with which roles. Create a login from the staff member's record."
2. Use **Search logins** (a username, or part of a name) and **Status** (Every status, Active, Locked, Disabled).
3. The table shows Username, Name, Designation, Roles ("None" if none; a clinical role that gives nothing now is shown with "(not in effect)", for example "Doctor (OPD) (not in effect)"), Two-step login ("On", "Off", or "Needed, not set up" for someone whose role needs it), Last login ("Never" if never) and Status.
4. Select a username to open the login's page: its **Status** card (staff member, employee number, two-step login, last login, sessions open now, whether they must set their own password, professional registration), action buttons, **Roles**, **Sessions** and **Recent activity**.

You can also open a login from the **Login** column of the Staff list, or from the staff record.

<!-- screenshot: a login's page showing the Status card, the action buttons and the Roles card -->

## Create a login for a new staff member

HR must add the person first (see the [HR executive guide](hr-executive.md#add-a-new-staff-member)).

1. Open **Staff** and find the person (**Search staff**: an employee number or part of a name).
2. Open their record. Check the name, designation and department with HR if anything looks wrong.
3. Select **Create login**. (The button is there only if the person has no login and is Active or On notice.)
4. In "Create a login", check the **Username**. It is suggested from the name (for example asha.rao); use lower-case letters, digits, dots, hyphens or underscores. If "This username is taken; choose another", add something, for example a digit.
5. Select **Create login**, and confirm it is you.
6. The "One-time password" box shows the password once. Select **Copy** if needed, and give it to the person **in private** (in person, not by group chat or email). "They must set their own password when they first log in with it."
7. Select **Done**. The login's page opens.
8. Give the roles the person needs (next section).

If the network failed and you see "The login was already created. Reset its password on the login's page to get a new one-time password.", select **Open the login** and reset the password.

<!-- screenshot: the One-time password box -->

## Give a role

1. On the login's page, in the **Roles** card, select **Grant role**.
2. In "Grant a role to (username)", choose the **Role**. Roles usual for the person's designation come first ("Suggested for (designation)"), then "Other roles". Choose what this person's work needs, no more.
   - A role marked "(needs approval by another IT admin)" sends a request instead of giving the role.
   - A role marked "(needs a verified Medical (doctor) registration)", "(needs a verified Nursing registration)" or "(needs a verified Pharmacy registration)" cannot be given yet (see [Clinical roles](#clinical-roles-doctors-opd-nurses-pharmacists-pathologists-and-radiologists)).
3. Choose **Where**: **The whole hospital** or **One unit** (then choose the **Unit**). Today every screen needs the role for the whole hospital: a role given for one unit opens no screens.
4. If the role should end, set **Last day (optional)**. The role ends after that day. Leave it empty for no end.
5. Select **Grant role** (or **Send for approval**), and confirm it is you.
6. "(Role) granted." The person gets the role at once (they may need to reload their page).

<!-- screenshot: the Grant a role box with a suggested role chosen -->

The role list shows each role with **Where**, **Until** ("No end") and **Given** (when and by whom), and badges such as "Needs two-step login", "Ended", or "Not in effect: no current Medical (doctor) registration".

### The facilities roles

**Facilities manager**, **Maintenance technician** and **Biomedical engineer** need no registration, no two-step login and no second IT administrator. Give each for **The whole hospital**: the facilities screens check the role hospital-wide, and the system decides from it what kind of work the person manages (the facilities manager the building's plant and every kind of request but biomedical equipment; the biomedical engineer the medical equipment). The designations Facilities Manager, Maintenance Technician and Biomedical Engineer suggest their roles. A person raising a fault, **My maintenance requests**, needs no role, only a login linked to a staff record. Signing off a repair is a permission of the nurse and head-of-department roles: for a ward nurse it follows the ward you give the role for, so give each ward nurse the role for their own ward.

### The housekeeping, waste and licence roles

**Housekeeping supervisor**, **Biomedical waste in-charge** and **Administration head** need no registration, no two-step login and no second IT administrator. Give each for **The whole hospital**.

- **Housekeeping supervisor** (the designation Housekeeping Supervisor suggests it): sets the cleaning areas and slots and inspects the rounds of every unit. **Housekeeping** staff keep their own role, given for the **One unit** they clean (one grant for each unit), and it now also lets them mark that unit's cleaning rounds done and record its waste bags.
- **Biomedical waste in-charge**: no designation suggests it, so choose it under "Other roles" for the person the hospital names. It records and hands over the waste of every unit and keeps the operators.
- **Administration head** (the designation Administration Head suggests it): keeps the licences and statutory duties and may act on any of them.
- **Ward nurse**, **Emergency nurse** and **OT nurse**, given for their **One unit**, now also record that unit's waste bags and ask for an extra cleaning. The **Nursing superintendent**, **Medical superintendent**, **Quality team**, **Facilities manager** and **Biomedical engineer** gain read screens (cleaning, waste, licences) as described in their guides; the facilities manager and the biomedical engineer can also act on the licences and duties they own.
- **Who can own a licence or duty:** the Administration head may name only a person who holds the Administration head, Facilities manager or Biomedical engineer role (given for **The whole hospital**), who has a working login, and whose staff record is active or on notice. If a person is missing from the owner list, check the role, then tell the administration head. When an owner leaves, their licences and duties keep their name until the administration head uses **Change owner**.

### Roles that need a second IT administrator

**IT administrator, HR manager, HR executive and Billing head** are privileged: they can change who has access, staff records or prices. Giving one of them needs another IT administrator's approval.

1. Grant the role as above. The note "Needs approval by another IT admin" says: "Granting (role) sends a request. (username) gets the role only when another IT administrator approves it."
2. Select **Send for approval**, and confirm it is you.
3. "(Role) for (username) needs approval by another IT administrator. Nothing is given until they approve."
4. The login's page shows a **Waiting for approval** card: Request, Asked by, Sent, and **Open the request**. "Nothing in these requests has happened yet: another IT administrator must approve each one."
5. Tell another IT administrator. When they approve, the person has the role.

The IT administrator role also needs two-step login: "This role needs two-step login. If (username) has not set it up, they must do so at their next login."

## Remove a role

1. On the login's page, select **Remove** next to the role.
2. "Remove this role?" says "(username) loses (role) now." Select **Remove role**, and confirm it is you.
3. "(Role) removed." It takes effect at once, even if the person is logged in.

Removing a role never needs a second IT administrator: taking access away should be quick.

## Clinical roles: doctors, OPD nurses, pharmacists, pathologists and radiologists

**Doctor (OPD)**, **Pathologist** and **Radiologist** each need a current, verified **Medical (doctor)** registration, **OPD nurse** a current, verified **Nursing** registration, and **Pharmacist** a current, verified **Pharmacy** registration. HR enters the registration on the staff record and an HR manager (never the person who entered it) verifies it. A registration counts only under the name the staff record had when it was entered.

- The login's **Status** card shows "Professional registration": "None current", or for example "Medical (doctor), valid until 31 Mar 2027" (or "no last valid day recorded").
- In the grant box, if the person has a current registration, a green note says "Verified Medical (doctor) registration, valid until ...".
- If not, a note "Needs a verified Medical (doctor) registration" says "(username) cannot be given (role) yet. HR enters the registration on the staff record and a second person verifies it." **Grant role** stays unavailable. Ask HR.
- If the registration later expires, is revoked, or HR changes the person's name on the staff record, the role stays on the login but shows **"Not in effect: no current Medical (doctor) registration"** (and "(not in effect)" in the Logins list) and gives nothing, at once. You do not need to remove it: it works again as soon as HR's renewed (or re-entered) registration is verified.
- A doctor whose registration does not count can also no longer be given their own price on a service.

You can open the staff record to see the registration's history (read only).

## Reset a password

Use this when someone forgets their password. Check who is asking first.

1. Open **Logins**, find the login (**Search logins**: a username or part of a name) and open it.
2. Select **Reset password**.
3. "Reset the password?" says "(username) gets a new one-time password and is logged out on every computer. They must set their own password at the next login." Select **Reset password**, and confirm it is you.
4. The "One-time password" box shows the new password once. Give it in private, then select **Done**.

For a login that holds a privileged role, the box says it "needs approval by another IT administrator". Select **Send for approval**. When the other IT administrator approves, **they** see the one-time password once, and give it to the person.

## Unlock a login

A login locks after 5 wrong passwords or codes within 15 minutes. It unlocks by itself after 15 minutes. Locked logins show "Locked" in the Logins list (filter **Status**: Locked) and on the Home tile.

1. Check who is asking, and whether the failed attempts were theirs (see **Recent activity** on the login's page).
2. Select **Unlock**. "(username) was locked after too many failed attempts. Unlocking lets them try again now." Select **Unlock**, and confirm it is you.

If you see many "Wrong password at login" entries the person did not make, someone may be guessing the password: reset it, and tell the person.

## People who leave: exits and the IT clearance item

(Hospital HR step 8.) You no longer disable a leaver's login by hand. HR records the exit and the **last working day** (see [HR executive](hr-executive.md#exits)); the system then does this itself:

- The login works until the end of the last working day. At 00:00 on the next day it stops working: a new login, a request in an open session and a refresh are all refused, with the words "Your access has ended. If you have left the hospital this is expected; contact HR if it is wrong." or, for the login page, "This login is not active. If your access has ended or you have left the hospital, contact HR; otherwise contact IT."
- At 00:01 the job **End access of staff who have left** (on **Background jobs**) makes the staff record **Left the hospital**, ends every open session and refresh token, and takes away every role of the login. Its **Counts** read "people ended", "role grants revoked" and "sessions revoked". The person then no longer counts as a decider, a keeper or an administrator anywhere.
- HR can **End access now** for a termination for cause or a death; the login stops at once.
- A login created for someone who already has an exit recorded ends at the same time as the exit; you do not set the end by hand.
- Do not enable the login of a person who has left, and do not give them roles: the record cannot be reopened. If they return, HR makes a new staff record and you make a new login.

**The last IT administrator** cannot leave. If the exit of an IT administrator is recorded, changed or ended now, and no other administrator with access would remain, HR is refused: "This is the last IT administrator with access. Another administrator must be made first." An administrator whose access is already set to end does not count as the one who remains. If the job meets a last administrator who still left (for example another administrator left in between), it ends the access anyway, writes a security event and the run shows **Needs review** under **Background jobs**: make another administrator at once (it needs a second IT administrator's approval, as in [Roles that need a second IT administrator](#roles-that-need-a-second-it-administrator)).

### Clear your item

Every exit has an item **Logins, devices and tokens** that you clear: check that the person's login is not needed any more, their devices (workstations, tokens) are handed in or wiped and their tokens are ended.

1. Open **Clearance** (menu "Staff"). The list **Clearance items** shows what waits for your function (**Person**, **Item**, **Last working day**, **Access** ("Still open" or "Ended"), **State**). Choose **State** (Waiting, Cleared) and **Item**.
2. Select **Clear** on the row of **Logins, devices and tokens**, choose **Outcome** (**Clear** or **Dues noted**), write a note (required with **Dues noted**, when it asks **What is due**; words only, never amounts) and select **Save**.
3. You can never clear an item of your own exit ("Your own exit" is shown instead of the button).

Clearing does not hold back the end of access. **Exits** (menu "Staff") lists every exit for you to read: **Person**, **Kind**, **Status** (Serving notice, Left, Withdrawn), **Last working day**, **Days left**, **Clearance** and **Access**. You do not see the note HR may have written. A wrong clearance is reopened by HR.

**Exit of (name).** **Open** on **Exits** opens **Exit of (name)**: the details, the warnings, **Clearance items**, and **Clear** for your own item. **Staff record** goes to the person's staff page. You see no note.

## Disable and enable a login

Disable a login when the person goes on long leave, or there is a security concern. When a person leaves the hospital you do not need to: see [People who leave](#people-who-leave-exits-and-the-it-clearance-item).

1. Select **Disable**.
2. "Disable this login?" says "(username) can no longer log in, and is logged out on every computer now." Choose **Why?**: Left the hospital, On long leave, Security concern or Other reason.
3. Select **Disable login**, and confirm it is you. "Login disabled."

To undo: select **Enable**, then **Enable login**. "Login enabled." The person logs in with their existing password.

## End sessions

The **Sessions** card shows where the person is logged in now: Started, Last seen, IP address and Browser ("Not logged in anywhere now." if none).

- To log out one computer: select **End** on its row, then **End session**. "The computer using it is logged out now."
- To log out every computer: select **End all sessions**, then **End all sessions**. "Every session ended."

Ending sessions does not stop the person logging in again. To stop that, disable the login.

## Reset two-step login (lost or new phone)

**Do this only after checking who is asking.** Whoever can reset two-step login can take over the login.

1. Open the login and select **Reset two-step login**.
2. "(username) is logged out, their authenticator app and recovery codes stop working, and they set up two-step login again at the next login." Select **Reset two-step login**, and confirm it is you.
3. "Two-step login reset."

For a login that holds a privileged role, this sends a request that another IT administrator must approve.

## Approve another IT administrator's request ("Privileged access")

1. Open **Inbox** and select a **Privileged access** request.
2. It says what is asked, for example "(name) asks to give Billing head to Asha Rao (asha.rao)", "asks to reset the password of ...", or "asks to reset two-step login of ...".
3. Check: **Action**, **Login**, **Employee number**, **Designation**, **Role** (with badges such as "Needs two-step login" or "Clinical"), **Where** and **Until**. Check with the person's manager or HR that the role is right for their job, or that the person really asked for the reset.
4. Select **Approve**, then **Confirm approval**, and confirm it is you with your password **and** two-step code.
   - A role is given at once.
   - For a password reset, the "One-time password" box shows the new password **to you**, once. Give it to the person in private.
5. Or **Reject** with a note saying why.

<!-- screenshot: a Privileged access request waiting for approval -->

You cannot decide a request you made, or one about your own login ("This request is about your own login, so you cannot approve or reject it. Another IT administrator decides it.").

## Background jobs

Open **Background jobs** (menu "Administration"). "The work the hospital system does by itself: the midnight census, releasing lapsed bed holds, the nightly Not billed check, interim bills, renewal alerts for registrations and certificates, ending the access of staff after their last working day, and housekeeping of old records. The screen updates every 60 seconds." It has no buttons except **Try again** when the read fails.

- A red line "1 job is overdue." (or "N jobs are overdue.") ends "Tell IT." That is you: nothing else sends an alarm. Nobody is messaged when a job is late, so look at this screen at the start of each day, and again after any restart of the server.
- Each job has a card with its schedule in words, a badge (red **Overdue** or green **On time**), **Last run** and **Last success** (or "Never"), and, when overdue, "Not done:" with the dates or months missing.
- The table **Runs of (job)** lists the latest runs: **Key** (the date, month or minute the run is for), **Status** (**Done**, **Running**, **Failed** or **Skipped**), **Started**, **Finished**, **Counts** (for example "lines: 31, charges: 29, exceptions: 2") and **Error** (a short code, never a patient's details).
- **Escalate alerts nobody acknowledged** moves a critical lab value, a critical imaging finding or a serious incident up to the next level when nobody acknowledged it in time (see [My incidents and alerts](../my-incidents-and-alerts.md)). It runs as the system, and its **Counts** show only numbers (for example "examined", "escalated", "skipped"), never a patient or a title. If it is overdue, no alert moves up: a doctor who did not acknowledge a critical value is not followed by the head of department or the medical superintendent, and a serious incident stays with its first level. Treat it as urgent: start the worker (see below) and tell the medical superintendent. The alert screens and the bell still work while it is down.
- **Freeze yesterday's daily numbers** (00:30) counts each of yesterday's fifteen numbers once and freezes them, then counts the seven days before again and writes a restatement where a number now differs. **Build the daily digest** (09:00) builds the day's digest for the medical superintendent (and the president, once the medical superintendent has set the date) and raises the bell alert "Yesterday's digest is ready". If the first is overdue the day has no frozen numbers (the digest job freezes them itself if it finds them missing); if the second is overdue the digest is late: it is still built when the job runs, and the page says "Built late" when that is after 09:15. A missed required job is itself a red flag, **Required daily jobs not done on time**, owned by IT and shown on the digest and on **Red flags now**. Their **Counts** are numbers only. See [Red flags, daily numbers and the 9:00 digest](../red-flags-and-digest.md).
- **Alert heads of department to new complaints** raises the **Complaint** alert for a complaint a patient made on the patient feedback page (that page cannot raise it itself). If it is overdue, those complaints reach the head of department late or not at all, until it runs; a complaint recorded by staff or from a paper form is not affected. Its **Counts** are numbers only.
- For the midnight census, a run key that is a date links to that day's census ("Open the census of 2026-12-17"). You do not hold the Census permission, so the medical superintendent or the billing head reads the day itself.

The jobs:

| Job (as shown) | When | Overdue when |
|---|---|---|
| Midnight census | Every day at 00:05, for the day just ended | A day has no **Done** run by 02:00 the next day |
| Release lapsed bed holds | Every 5 minutes | The last success is more than 30 minutes old |
| Clear old sign-in tokens, Clear expired rate-limit counters, Clear old repeat-protection keys | Every day at 03:30, 03:35 and 03:40 | No **Done** run by 08:00 |
| Prepare audit log storage | On day 1 of every month at 02:00 | The month has no **Done** run by 08:00 on the 1st |
| Raise renewal alerts | Every day at 00:15 | The day has no **Done** run by 03:00 |
| End access of staff who have left | Every day at 00:01 | The day has no **Done** run by 02:00 |
| Escalate late maintenance requests | Every 15 minutes | The last success is more than 60 minutes old |
| Make today's cleaning rounds | Every day at 00:05 | The day has no **Done** run by 02:00 |
| Raise licence and statutory duty alerts | Every day at 00:20 | The day has no **Done** run by 03:00 |
| Freeze yesterday's daily numbers | Every day at 00:30, for the day just ended | The day has no **Done** run by 08:00 the next day |
| Build the daily digest | Every day at 09:00, for that day | The day has no **Done** run by 09:15 |
| Escalate alerts nobody acknowledged | Every 5 minutes | The last success is more than 30 minutes old |
| Alert heads of department to new complaints | Every 5 minutes | The last success is more than 30 minutes old |
| Catch up missed runs | Every hour at 20 minutes past | The last success is more than 150 minutes old |

### When a job is overdue

1. Open the job's card and read **Not done**, **Last run** and the **Error** of its latest run.
2. If **Last run** is old for every job, the worker is probably not running. Start it on the server (`npm run start:worker`; `npm run dev:worker` on a development computer) and make sure the server restarts it by itself. Within the hour the catch-up job re-runs a missed census day, oldest first, for up to the last 31 days. You do not run it by hand.
3. **Failed** census day: the catch-up job takes it again by itself. If the same day fails again and again, note the **Error** code and give it to the technical team. Do not ask anyone to run the census again for a day that has not finished: **Run again** works only on a finished census, and the billing head holds it.
4. **Skipped** with the error `MAINT_DATABASE_URL_MISSING` on the three clearing jobs and "Prepare audit log storage": the worker has no login for housekeeping. They show as overdue after 08:00 until the technical team sets it up (the server's `MAINT_DATABASE_URL`, made by running the database set-up once more and restarting the worker). Nothing else is harmed meanwhile.
5. **Midnight census** says "The census is not switched on yet" on the census screens: the census has no first day. The technical team sets it on the server (`npm run setting:set -w backend -- census_first_date YYYY-MM-DD`). No bed-day is charged for a day before that date.
6. After a fix, watch the card until the badge is green. Tell the medical superintendent if a census day was late: until it is done, the day's bed-days are not on the patients' bills.

## The patient feedback server and its page

Patients scan the QR code on a feedback slip and answer on a page that anybody on the internet can reach. For that reason it runs **apart from the staff system**: its own server process (`npm run start:patient`; `npm run dev:patient` on a development computer), its own web page (built by `npm run build`, which also builds the patient page into the `frontend/dist-patient` folder; `npm run dev:patient-page` on a development computer), and its own database login `his_patient`. Nothing here is a screen for you; this is what has to be running.

- **What it can do.** Open a feedback link and submit one answer. The `his_patient` login can run exactly two database functions and read no table, and the process deletes every setting it does not need when it starts, so even a break-in cannot reach patient records, staff logins or the staff API. It sets no cookie and keeps no log of a link, a body or an address.
- **What you set up.** Run the database set-up once (`npm run db:bootstrap`) so the `his_patient` login exists, and again after an upgrade that says so. On the server, the patient process gets only its own settings (`PATIENT_DATABASE_URL`, `PATIENT_PORT`, `PATIENT_ORIGINS` and `PATIENT_TRUST_PROXY`); the staff system's `PATIENT_PUBLIC_URL` is the address printed on each slip. The patient page needs **its own host name and its own certificate**, with a reverse proxy sending `/papi` to the patient server and everything else to the page. The details are in the technical handover and `docs/configuration.md`.
- **If the page does not open.** A patient who scans a slip and gets no page, "We could not reach the hospital" or "Something went wrong" means the patient server, the proxy or the page is down. Staff work is not affected. A patient who sees "This link is not valid" or "This link has expired" has a link that is no longer good: print a new slip from the visit or discharge page.
- **The new job.** **Alert heads of department to new complaints** runs every 5 minutes on the worker (see **Background jobs**). If the worker is down, complaints made on the patient page do not reach the head of department's bell until it runs.
- **Limits.** One connection can make only a small number of tries in 10 minutes; a patient who hits it sees "Too many tries just now. Please wait a few minutes and try again."

Feedback and complaints for staff are in [Feedback and complaints](../feedback-and-complaints.md).

## Recent activity

Each login's page lists its recent security events in plain words, for example "Logged in", "Wrong password at login", "Locked after too many failed attempts", "Logged in with a recovery code", "Password reset by IT", "Role given", "Role removed", "Login disabled", "Two-step login set up", "Confirmed their password for a sensitive action". Use it to check what happened before you unlock, reset or disable.

## Rules, and why

- **Nobody changes their own access.** On your own login you see "This is your own login. Nobody changes their own access: another IT administrator makes any change to it." This stops anyone giving themselves more access.
- **Keeping staff records and giving access are separate.** One login cannot hold both an HR role (HR manager or HR executive) and IT administrator: "Not done: one login may not both keep staff records (HR) and give out logins or roles (IT). Revoke the other role first, or use another login." Otherwise one person could invent a staff member and give them access.
- **Privileged changes need a second IT administrator**, who is neither the one asking nor the owner of the login. A single IT administrator cannot create a second powerful login alone.
- **There is always an IT administrator.** The last active IT administrator for the whole hospital cannot be disabled or lose the role: "Not done: this is the last active IT administrator for the whole hospital. Give another login that role first."
- **Logins only for current staff.** "A login can be created only for staff who are active or on notice." One login per staff member: "This staff member already has a login."
- **Everything you do is recorded** with your name.

## For the hospital team taking over

- **Keep enough IT administrators.** A privileged change needs one IT administrator to ask and a different one to approve, and neither can be the owner of the login. So giving a privileged role needs two IT administrators, and resetting an IT administrator's password or two-step login needs two *other* IT administrators: three in all. With only two, an IT administrator who loses their phone can get back in only with a saved recovery code. Each IT administrator should keep their recovery codes safe.
- **The first IT administrator** is created when the system is installed. While the hospital has only one, a second can be given the role by the technical team on the server (shown in Recent activity as "Role given by a command on the server"). After that, IT administrators approve each other.
- **Give one-time passwords only in private**, and only after checking the person's identity.
- **Review logins regularly:** filter **Logins** by status, check roles against each person's job, and disable logins of people who have left.

## Messages you may see

| Message | What to do |
|---|---|
| You cannot change your own login or roles here. Ask another IT administrator. | Ask a colleague. |
| Not done: this is the last active IT administrator for the whole hospital. Give another login that role first. | Give the role to another login first. |
| This staff member already has a login. | Open the existing login. |
| A login can be created only for staff who are active or on notice. | Ask HR about the staff record's status. |
| This username is taken; choose another | Change the username. |
| This login already has that role there. | Nothing to do. |
| Not done: one login may not both keep staff records (HR) and give out logins or roles (IT). Revoke the other role first, or use another login. | See the rule above. |
| Not sent: the same request is already waiting for approval by another IT administrator. | Open the waiting request from the login's page. |
| This role needs a verified Medical (doctor) registration, and the person has no current one. Reject this request. HR enters the registration on the staff record and a second person verifies it. | Reject it; ask HR. |
| Set up two-step login before approving privileged access. | Set up two-step login (Security). |
| This login already holds that role there. Reject this request. | Reject it. |
| Giving this role would combine staff records and access duties. Reject this request. | Reject it. |
| This is the last active IT administrator for the whole hospital. Reject this request. | Reject it. |
| This request can no longer be approved (for example "This login is disabled.", "The last day of this role grant has already passed.", "That unit is no longer active.", "That role is no longer available.") | Reject it with a note if needed. |
| It is no longer there. Reload the page. | Someone else changed it. Reload. |
| Not done: your password was not confirmed. | You cancelled "Confirm it is you". Try again. |

## Not in the system yet

Device logins and shorter timeouts for shared counter computers, a screen to review who looked up which patient, a screen to change which roles each designation suggests, and an emergency ("break-glass") access procedure are planned but not built. See [Not in the system yet](../README.md#not-in-the-system-yet).
