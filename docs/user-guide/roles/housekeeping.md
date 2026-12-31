> For housekeeping staff (role "Housekeeping"). Describes the system as of 2026-12-23.

# Housekeeping guide

Your job in the system: see which beds need cleaning, record when you start cleaning a bed and when it is ready, so that the admission desk can give the bed to the next patient; mark the area cleaning rounds of your units done; and record the bags of biomedical waste of your unit. You do not see patients' names, bills or medical details. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You clean the beds of the wards after a patient has left, and tell the system when a bed is ready. In the hospital's workflows document you are Housekeeping in Admission, transfer and beds step 8 (a bed left by a transferred patient is cleaned and made ready), and the bed's turnaround; and in Facilities, **Housekeeping** (the area cleaning schedules) and **Biomedical waste** (the bags weighed per unit each day).
- **You are responsible for:**
  - Cleaning each bed on **Beds to clean**, oldest waiting first.
  - Selecting **Start cleaning** when you begin and **Mark ready** only when the bed is truly clean and ready for a patient.
  - Not marking a bed ready that is not.
  - Doing each cleaning round of your unit's areas (the ICU's patient bays, a ward's toilets, a corridor) when it is due, and marking it **Done** only when it is done.
  - Doing an **Extra cleaning** a nurse asked for (a spill, for example) as fast as the request says.
  - Recording the bags of biomedical waste that you collect from a unit, if the hospital asks you to.
- **Your day:**
  - *Start of the day:* Log in and open **Beds to clean**, then **Cleaning rounds** (the rounds the system made for today at 00:05).
  - *During the day:* Take the bed that has waited longest. Select **Start cleaning**, clean it, then select **Mark ready**. The list updates by itself every 30 seconds. Do each round as its time comes and select **Done**; look at **Cleaning rounds** for an **Extra cleaning** from a nurse.
  - *End of the day:* Check that no bed you started is left at **Cleaning** and no round of today is left **Late**. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Ward nurse (a bed left by a transferred patient, or unblocked by the nurse, becomes **To clean**). On discharge: the Ward nurse again: when the nurse records **Patient left**, the bed the patient was in becomes **To clean**, like a bed left by a transfer. The Housekeeping supervisor (sets the areas and slots that make your rounds, and inspects what you did; a failed inspection makes a **redo** round for you; see [Housekeeping supervisor](housekeeping-supervisor.md)). The Ward nurse, the Emergency nurse and the OT nurse (an **Extra cleaning** after a spill, which shows on **Cleaning rounds** due now; see [Ward nurse](ward-nurse.md)).
  - *Your work goes to:* the Admission desk (a bed you mark ready shows **Vacant** on the **Bed board**, so it can be allotted or reserved); the Medical superintendent (the **Turnaround today** figure on **Bed operations** is made from your times: from the bed being left to **Mark ready**); the Housekeeping supervisor (a round you mark **Done** waits for their inspection, and the **Cleaning compliance** report counts it on time or late); the Biomedical waste in-charge (the bags you record wait for their handover to the operator; see [Biomedical waste in-charge](waste-incharge.md)).
- **Approvals:** None. You do not propose or approve anything.
- **What the system records under your name:** Each time you start cleaning a bed and each time you mark it ready, each round you mark done (and your note), and each entry of waste bags you record, with the time. Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - Mark a bed ready only after it is cleaned, and a round done only after the area is cleaned.
  - Do not write a patient's name in a note.
  - You cannot block a bed: tell the ward nurse if a bed is broken.
- **Outside the system today:** What cleaning involves (the hospital's cleaning and infection-control procedure), the checklist signed on paper, and any message to a nurse or your supervisor (nothing is sent: look at the screen and tell people). Keep doing these as the hospital does today.
- **Who to ask:** For login or access problems, an IT administrator. For anything else, your supervisor or department head.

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

- **Menu:** Home; under "Wards and beds": **Beds to clean** and **Bed board**; under "Facilities": **Cleaning rounds** and **Waste bags**. Under your name: **My maintenance requests**.
- **Home tiles:** "Beds to clean" (Beds left dirty and beds being cleaned: start cleaning, mark ready.), "Cleaning rounds" (The area cleaning rounds of your units: mark a round done, inspect a done round, ask for an extra cleaning.) and "Bed board" (Every bed by ward and state: vacant, reserved, occupied, to clean, cleaning, blocked.). **Cleaning rounds** is next to **Beds to clean**.
- **Count on the menu:** **Cleaning rounds** shows how many rounds of your units are **Late**; it updates every 60 seconds.
- You see beds, areas and rounds only: never a patient's name, a bill or a diagnosis. You see the units your login is granted on.

## Beds to clean

Open **Beds to clean**. It lists every bed that is waiting to be cleaned or is being cleaned.

| Column | What it shows |
|---|---|
| Bed | The bed's code, for example MW-01 |
| Ward | The ward the bed is in |
| State | **To clean** (left dirty) or **Cleaning** (someone started) |
| Waiting | How long the bed has been in this state |

"No bed needs cleaning." means the list is empty.

## Clean a bed

1. Select **Start cleaning** on the bed's row. The state changes to **Cleaning**.
2. Clean the bed.
3. Select **Mark ready**. The bed leaves the list and shows **Vacant** on the **Bed board**.

If the row changes before you select (another person started it, or the bed was blocked), the system says the bed cannot be changed that way and reads the list again: look again and choose again.

## The Bed board

**Bed board** shows every bed by ward: **Vacant**, **Reserved**, **Occupied**, **To clean**, **Cleaning** or **Blocked**. Use the filters **All wards**, **All classes** and **All states** to find a ward. It is read only for you, and it updates every 20 seconds.

## Cleaning rounds

Open **Cleaning rounds** (menu "Facilities"). "The area cleaning rounds of your units. A round can be marked done from 30 minutes before it is due; after its window it still can, and it shows Late." A round is one cleaning of one area (for example the ICU's "Patient bays") at one time. Your supervisor sets the areas and times under **Cleaning schedules**; the system makes each day's rounds at 00:05.

| Column | What it shows |
|---|---|
| Area | The area and its unit |
| Kind | **Routine**, **Deep cleaning**, **Extra cleaning** (with how soon and why) or **Redo after a failed inspection** |
| Due | The time it is due (with the date when you look at yesterday or the last 7 days) |
| State | **Due**, **Done**, **Passed inspection**, **Failed inspection**, **Missed** or **Cancelled**; the red badge **Late** when a due round is past its window; **Done late** when it was marked done after its window |
| Done | The time, the person and the note |
| Inspection | The supervisor's inspection and the reason of a fail; **Redo made** |

Use **Today**, **Yesterday** or **Last 7 days**, and the filters **Unit**, **Area** and **State**. "No rounds to show." means the list is empty.

### Mark a round done

1. Clean the area. Then select **Done** on its row. The button is offered from 30 minutes before the round's time, and only for a unit your login is granted on.
2. In **Mark the round done**, write a **Note (optional)** of up to 300 characters (do not write a patient's name) and select **Mark done**. The page says "The round is marked done."
3. The round waits for your supervisor's inspection. It is not marked done again.

If you try too early: "This round cannot be marked done yet. It opens 30 minutes before it is due." After its window a round can still be marked done, and it then shows **Done late**. A round of an earlier day that nobody did is **Missed**, set by the system, and cannot be marked done any more: tell your supervisor.

### An extra cleaning and a redo

- A nurse who sees a spill asks for an **Extra cleaning**. The round appears at once, due now, with **Urgent** (done within 30 minutes) or **Normal** (within 2 hours) and the reason ("Blood spill near bed 4"). Nobody is messaged: look at **Cleaning rounds**, and the **Late** count in the menu.
- When your supervisor fails an inspection, a round of kind **Redo after a failed inspection** is due now with a 60-minute window. Do it and mark it **Done**.

## Waste bags

If your login is granted for it, **Waste bags** (menu "Facilities") lets you record the bags of biomedical waste you collect from a unit. "Record the bags of biomedical waste collected from your unit, one entry for each collection. Write no patient names."

1. In the form **Record bags** choose the **Unit**, the **Date** ("Today, or yesterday until 10:00"), the **Category** (the colour: **Yellow**, **Red**, **White (translucent)** or **Blue**, each shown with what goes in it) and write **Bags** (1 to 999) and **Weight (kg)** (for example 2.5, up to 3 decimals).
2. Select **Record bags**. The page says, for example, "Recorded 4 bags, 1.250 kg, red."
3. The sections **Recorded today** and **Waiting for handover** list your entries with **Unit**, **Date**, **Category**, **Bags**, **Weight**, **Recorded** and **Status**. The Biomedical waste in-charge hands the waiting bags to the operator.

If you made a mistake, select **Correct** on the row (only the person who recorded it, or the in-charge, can), write the **Reason for the correction**, change the figures and select **Save the correction**. The old entry stays as **Voided**. A bag already handed over cannot be changed. A red badge **Over 48 hours** shows on bags that have waited too long: tell the in-charge. "You can record bags for no unit. Ask IT if you need it." means your login has no unit for this.

## Messages you may see

| Message | What to do |
|---|---|
| No bed needs cleaning. | Nothing to do. |
| No rounds to show. | Nothing is due; look again later or choose another day. |
| This round cannot be marked done yet. It opens 30 minutes before it is due. | Wait; do it when it opens. |
| This round was just changed by someone else, so this cannot be done now. Reload the rounds and look again. | Reload **Cleaning rounds**; someone else marked it done, or it was cancelled or missed. |
| This is not there any more, or it is not yours to see. Reload the page. | The round or unit is not one of yours. Reload; ask IT if you need the unit. |
| That bed cannot be changed that way now. The board has been read again. | Someone else changed the bed. Read the list and choose again. |
| This was changed on another screen just now. It has been read again: check it, then try again. | Read the row again and repeat if still needed. |
| You do not have access to do this. Ask IT if you need it. | Ask IT to give your login the Housekeeping role. |

## Not in the system yet

Cleaning checklists signed in the system, the supplies, a message to you when a round or an extra cleaning is due, barcode labels on waste bags, and the supervisor's view of your shifts are not built. Keep doing them as the hospital does today. See [Not in the system yet](../README.md#not-in-the-system-yet).
