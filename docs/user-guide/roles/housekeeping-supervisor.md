> For the housekeeping supervisor (role "Housekeeping supervisor"). Describes the system as of 2026-12-23.

# Housekeeping supervisor guide

Your job in the system: decide which areas of the hospital are cleaned and when (the **Cleaning schedules**), watch that each round is done on time, inspect finished rounds, answer requests for an extra cleaning, and read how many rounds were done on time. Besides this you do the bed work of [Housekeeping](housekeeping.md) yourself when needed. You see no patient's name, bill or medical detail. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You lead the hospital's housekeeping. In the hospital's workflows document you are the Housekeeping supervisor in Facilities, **Housekeeping**: the area cleaning schedules, with the bed turnaround time on the operations board as the control. The bed half (bed released, cleaning started, cleaning done, bed ready) is on **Beds to clean**, as in the [Housekeeping guide](housekeeping.md). The area half is on the screens below.
- **You are responsible for:**
  - Keeping the **Cleaning schedules** right: each area of each unit, its risk level and its **slots** (the time of day, the kind, the days and the window).
  - Looking at **Cleaning rounds** during the day: a round that shows **Late**, and a round that waits for inspection.
  - Inspecting finished rounds, with **Pass** or **Fail** and the reason for a fail.
  - Answering an **Extra cleaning** request (a spill, for example) by sending someone at once.
  - Cancelling a round that cannot be done (a ward closed), with a reason.
  - Reading **Cleaning compliance** and telling your team where rounds are missed.
- **Your day:**
  - *Start of the day:* Open **Cleaning rounds**. Read **Yesterday**: any round marked **Missed**. Then read **Today**: the rounds the system made at 00:05. If a unit has no rounds at all although its areas have slots, tell IT (the job **Make today's cleaning rounds** has not run).
  - *During the day:* Look at **Late rounds** and **Waiting for inspection** (under **Show**). Inspect each finished round you did not do yourself. The number next to **Cleaning rounds** in the menu adds the late rounds and the rounds waiting for inspection, and updates every 60 seconds.
  - *End of the day:* Check that no round is left **Late** without a reason. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Housekeeping staff (a round they mark **Done** waits for your inspection); the Ward nurse, the Emergency nurse and the OT nurse (an extra cleaning they ask for after a spill, see [Ward nurse](ward-nurse.md)); the system (the job **Make today's cleaning rounds** makes each day's rounds and marks the rounds of earlier days that nobody did as **Missed**).
  - *Your work goes to:* the Housekeeping staff (the rounds you set up appear in their **Cleaning rounds**; a failed inspection makes a **redo** round for them; see [Housekeeping](housekeeping.md)); the Nursing superintendent, the Medical superintendent, the Quality team and the Administration head (they read **Cleaning rounds**, **Cleaning schedules** and **Cleaning compliance**; see [Nursing superintendent](nursing-superintendent.md), [Medical superintendent](medical-superintendent.md), [Quality team](quality-team.md) and [Administration head](admin-head.md)).
- **Approvals:** None. You do not propose or approve anything.
- **What the system records under your name:** Each area and slot you add or change, each inspection (Pass or Fail, and the reason), each round you cancel (and why), each extra cleaning you ask for, and each round you mark done, with the time. Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - **You never inspect a round that you marked done yourself.** The system refuses: "Nobody inspects a round they cleaned themselves. Ask another supervisor." If you are the only supervisor, ask the nursing superintendent or the hospital's management how the round is checked.
  - A change to a slot applies **from tomorrow**. The rounds already made for today keep their times.
  - Do not write patient names in a note or a reason.
- **Outside the system today:** What each cleaning involves (the hospital's cleaning and infection-control procedure), the cleaning checklist signed on paper, the supplies, the staff's shifts, and the messages to your team: nobody is sent a message when a round is late or an extra cleaning is asked for, so look at the screen and tell people in person. How often an area must be cleaned is decided by the infection control committee, not by the system. Keep doing these as the hospital does today.
- **Who to ask:** For login or access problems, an IT administrator. For a staff member who is missing from a unit, HR and IT. For anything else, the hospital's management.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out on a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## What you see

- **Menu:** Home; under "Wards and beds": **Beds to clean** and **Bed board**; under "Facilities": **Cleaning rounds**, **Cleaning schedules**, **Cleaning compliance** and **Waste bags**. Under your name: **My maintenance requests**. (You do not have **Extra cleaning**: that is the nurses' page. You ask for an extra cleaning with the button **Ask for cleaning** on **Cleaning rounds**.)
- **Home tiles:** "Beds to clean", "Bed board" and "Cleaning rounds" (The area cleaning rounds of your units: mark a round done, inspect a done round, ask for an extra cleaning.).
- **Counts on the menu:** **Cleaning rounds** shows the late rounds plus the rounds waiting for inspection.
- You see areas and rounds only: never a patient's name, a bill or a diagnosis.

## Cleaning schedules

Open **Cleaning schedules**. "The areas to clean and when. Each slot makes a round every day it runs, from the next day on after it is added or changed." The page has one card for each area: its name, its unit, a badge for the risk (**High risk**, **Moderate risk** or **Low risk**), the badge **Inactive** when it is off, and a table **Slots of (area)**. The filter **Unit** (**All units**) narrows the list, and the box **Show inactive areas and slots** shows what you switched off. "No cleaning areas yet." means the list is empty.

### Add an area

1. Select **Add area**. The dialog is **Add an area**.
2. Choose the **Unit**, write the **Name** (3 to 80 characters, for example Patient bays, Toilets or Corridor; each unit can use a name once) and choose the **Risk level**: **High**, **Moderate** or **Low**. The risk level is a label for the reader; it changes no time by itself.
3. Select **Add area**. The page says "The area is added. Add a slot to make rounds." An area with no slot makes no rounds: "No slots yet, so this area makes no rounds."

**Edit** changes the name, the unit or the risk level (**Save the area**). **Make inactive** switches an area off: it takes no new rounds from tomorrow, and rounds already due stay. **Make active** switches it on again; its slots make rounds again from tomorrow. An inactive area takes no new slot and no extra cleaning.

### Add a slot

1. On the area's card select **Add slot**. The dialog is **Add a slot**.
2. Enter the **Time of day**, the **Kind** (**Routine** or **Deep cleaning**), the **Days** (seven boxes, Monday to Sunday; every day is the start) and the **Window in minutes**.
3. The window is the time after the due time within which the round counts as on time. Leave it empty for 60 minutes (routine) or 240 minutes (deep cleaning). It can be 15 to 720 minutes.
4. Select **Add slot**. The page says "The slot is added. It makes rounds from tomorrow."

The table **Slots of (area)** shows **Time**, **Kind**, **Days** ("Every day" or "Mon, Tue, ..."), **Window** and **State**. **Edit slot** changes an active slot (**Save the slot**: "The slot is saved. It applies from tomorrow."); an inactive slot offers only **Make active**. **Make inactive** and **Make active** switch a slot (the page says "The slot is changed. It applies from tomorrow."). An area can have at most 24 active slots: "An area can have at most 24 active slots. Make one inactive first."

For example, the ICU's Patient bays can have a routine slot every 4 hours, and a **Deep cleaning** slot on Sunday only.

## Cleaning rounds

Open **Cleaning rounds**. "The area cleaning rounds of your units. A round can be marked done from 30 minutes before it is due; after its window it still can, and it shows Late." You see every unit.

- **Day:** **Today**, **Yesterday** or **Last 7 days**. "No rounds to show.", "No rounds were due yesterday." and "No rounds were due in the last 7 days." mean the list is empty.
- **Show** (you have it because you manage cleaning): **All rounds**, **Late rounds** (today only) and **Waiting for inspection** (rounds marked done and not yet inspected, in the last 7 days, never one you did yourself). Further filters: **Unit**, **Area** and **State** (**Due**, **Done**, **Passed inspection**, **Failed inspection**, **Missed**, **Cancelled**).
- **The table** **Cleaning rounds** has the columns **Area**, **Kind**, **Due**, **State**, **Done**, **Inspection** and a column of buttons. **Kind** is **Routine**, **Deep cleaning**, **Extra cleaning** (with how soon and why) or **Redo after a failed inspection**. The red badge **Late** shows on a round still due after its window; **Done late** shows on a round marked done after its window; **Redo made** shows on a failed round whose redo exists.
- **How a round runs:** it is **Due**; the housekeeping staff mark it **Done** (from 30 minutes before its due time); you inspect it and it becomes **Passed inspection** or **Failed inspection**. A round of an earlier day that nobody did, and whose window has ended, becomes **Missed**, set by the system's nightly job, never by a person.

### Inspect a round

1. Select **Inspect** on a **Done** round. The button shows only for a round you may inspect (never your own).
2. In **Inspect the round**, choose the **Result**: **Pass** or **Fail**. For **Fail** write **Why it failed** (at least 5 characters). The dialog says: "A failed round makes a redo round, due now with a 60-minute window."
3. Select **Record inspection**. The page says "The inspection is recorded." (for a fail, "The inspection is recorded. A redo round is due now.").

Inspection is optional: a round you do not inspect stays **Done**. A failed round is never changed back; its **redo** round, of kind **Redo after a failed inspection**, is made at once for the housekeeping staff. If the area was switched off meanwhile, no redo is made.

### Cancel a round

For a round that is still **Due** and cannot be done (for example the ward is closed), select **Cancel round**. In **Cancel the round** write the **Reason** and select **Cancel round** (the other button is **Keep the round**). The page says "The round is cancelled." A cancelled round is counted apart in **Cleaning compliance** and is not counted as missed.

### Ask for cleaning

Select **Ask for cleaning** (top right). In **Ask for cleaning** choose the **Unit**, the **Area** and **How soon**: **Urgent** ("done within 30 minutes") or **Normal** ("within 2 hours"); then write **Why** (at least 5 characters; "For example: Blood spill near bed 4. Do not write patient names."). Select **Ask for cleaning**. The page says "Cleaning is asked for. It is due now." A round of kind **Extra cleaning** appears on **Cleaning rounds** at once. Nobody is messaged: tell the housekeeping staff.

### Mark a round done

You hold the housekeeping work too: **Done** on a round opens **Mark the round done**, with an optional **Note (optional)** of up to 300 characters, and the button **Mark done**. Use it only for a round you really cleaned. You cannot then inspect it: ask another supervisor.

## Cleaning compliance

Open **Cleaning compliance**. "How many cleaning rounds were done on time. A round of today counts only once its window has passed; a cancelled round is counted apart and is not due." Choose the **Unit** (**All my units**), **From** and **To** (the last 7 days at first; at most 92 days) and **Group by**: **By area**, **By day**, **By week** or **Whole range**. The table **Cleaning compliance** has the columns **Area** (or **Period**), **Due**, **On time**, **Late**, **Missed**, **Still open**, **Cancelled**, **Inspected**, **Inspections failed** and **Share on time** (for example "80%", or "No rounds due" when none was due), and a last row **All of the above**. "No rounds in these dates." means the list is empty. The hospital has set no target for the share; use the numbers to see where rounds are missed.

## Beds to clean, and Waste bags

- **Beds to clean** and **Bed board** are as in the [Housekeeping guide](housekeeping.md): **Start cleaning**, then **Mark ready**.
- **Waste bags**: you may record the bags of biomedical waste of a unit, as in the [Housekeeping guide](housekeeping.md#waste-bags). The collection and handover to the operator belong to the [Biomedical waste in-charge](waste-incharge.md).

## Messages you may see

| Message | What to do |
|---|---|
| This round was just changed by someone else, so this cannot be done now. Reload the rounds and look again. | Reload **Cleaning rounds**; someone marked it done, cancelled it, or the job marked it **Missed**. |
| This round cannot be marked done yet. It opens 30 minutes before it is due. | Wait; a round opens 30 minutes before its time. |
| Nobody inspects a round they cleaned themselves. Ask another supervisor. | Ask another supervisor to inspect it. |
| An area can have at most 24 active slots. Make one inactive first. | Switch off a slot you no longer need. |
| This area is inactive, so it takes no new slot and no extra cleaning. Make it active first. | Select **Make active** on the area. |
| A record with the same name or number already exists. Check the list. | The unit already has an area of that name. |
| This changed on another screen just now. Reload it, check it, then try again. | Reload and repeat. |
| You do not have access to do this. Ask IT if you need it. | Ask IT to check your role and your units. |
| This is not there any more, or it is not yours to see. Reload the page. | Reload. |

## Not in the system yet

Cleaning checklists signed in the system, the cleaning of equipment, supplies and the staff's own shifts for housekeeping, and a message to the team when a round is late or an extra cleaning is asked for are not built. Keep doing these as the hospital does today. See [Not in the system yet](../README.md#not-in-the-system-yet).
