> For the biomedical waste in-charge (role "Biomedical waste in-charge"). Describes the system as of 2026-12-23.

# Biomedical waste in-charge guide

Your job in the system: see the bags of biomedical waste that the wards and units have recorded, hand them over to the authorised operator with a record that can be shown to an inspector, keep the list of authorised operators, and read the weights by day and month. You see no patient's name, bill or medical detail. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the person the hospital has named for biomedical waste. In the hospital's workflows document you are the waste in-charge in Facilities, **Biomedical waste**: the bags are weighed by colour category per ward each day, then handed to the authorised operator with a record. The controls are the daily weight by category and the handover log kept for inspection. The role has no designation of its own: HR or IT gives it to the person the hospital names.
- **You are responsible for:**
  - Keeping the list of **Operators** (the authorised collectors) with the authorisation number and the date it is valid until.
  - Handing over every waiting bag to an operator whose authorisation is valid, and not letting bags wait more than 48 hours.
  - Recording the weight the operator measures, so that a difference shows.
  - Correcting a wrong entry of any unit, before it is handed over.
  - Keeping the handover records (the printout) for the pollution control board's inspection.
- **Your day:**
  - *Start of the day:* Open **Waste handover**. Read the red notice (if any) "Some bags have waited more than 48 hours. Hand them over as soon as you can." and the table **Waiting for handover**.
  - *During the day:* When the operator's vehicle comes, select **Hand over**, fill in the vehicle and the collector, and print the record for signature. Correct an entry a ward got wrong.
  - *End of the day:* Check **Waiting for handover** again. File the signed printout.
- **Who you work with:**
  - *Work comes to you from:* the Ward nurse, the Emergency nurse, the OT nurse and the Housekeeping staff (they record the bags of their unit under **Waste bags**; see [Ward nurse](ward-nurse.md) and [Housekeeping](housekeeping.md)).
  - *Your work goes to:* the authorised operator (outside the system: the printed record is signed on handing over); the Quality team, the Nursing superintendent, the Medical superintendent and the Administration head (they read the **Waste report**; see [Quality team](quality-team.md), [Nursing superintendent](nursing-superintendent.md), [Medical superintendent](medical-superintendent.md) and [Administration head](admin-head.md)); the Administration head also keeps the pollution control consent and the biomedical waste authorisation of the hospital as licences.
- **Approvals:** None. You do not propose or approve anything.
- **What the system records under your name:** Each operator you add or change, each handover (with its number, the vehicle, the collector and the time), the operator's weight, each entry you correct (and why), and each bag you record yourself, with the time. Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - You cannot hand over to an operator whose authorisation has ended, or who is inactive. Add the new date first if the authorisation was renewed.
  - A handover is never changed. The operator's weight can be added once.
  - Bags are recorded as entries; nothing is deleted. A correction keeps the old entry as **Voided**, with the reason.
  - Do not write patient names anywhere.
- **Outside the system today:** The annual return to the pollution control board (the **Monthly totals** give the figures), barcode labels on each bag (the system records one entry for each collection, not a label for each bag), the weighing scale itself, the signed paper, the check that the colour categories follow the rules in force and the hospital's authorisation, and any message to the operator. Nobody is messaged when bags wait. Keep doing these as the hospital does today.
- **Who to ask:** For login or access problems, an IT administrator. For the rules of colour categories and storage time, the pollution control board's rules and the hospital's management.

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

- **Menu:** Home; under "Facilities": **Waste bags**, **Waste handover** and **Waste report**. Under your name: **My maintenance requests**.
- **Counts on the menu:** **Waste handover** shows how many bags have waited more than 48 hours; it updates every 60 seconds.
- You see units, categories, bags and weights only: never a patient's name, a bill or a diagnosis.
- Your role is for the whole hospital: you see the bags of every unit and may record bags for any unit.

## The four categories

Each entry has one colour category. The screens show the colour and what goes in it:

| Category | What goes in it |
|---|---|
| **Yellow** | Anatomical, soiled and infectious waste |
| **Red** | Contaminated plastic waste such as tubing, catheters and gloves |
| **White (translucent)** | Sharps |
| **Blue** | Glassware and metallic implants |

The hospital confirms this list against the rules in force (see [Not in the system yet](#not-in-the-system-yet)).

## Waste bags: what the units record

Open **Waste bags**. "Record the bags of biomedical waste collected from your unit, one entry for each collection. Write no patient names." The form **Record bags** has: **Unit**, **Date** ("Today, or yesterday until 10:00"), **Category**, **Bags** (1 to 999) and **Weight (kg)** (for example 2.5, up to 3 decimals; from 0.001 kg to 200 kg for one entry). Select **Record bags**. The page says, for example, "Recorded 4 bags, 1.250 kg, red." Two sections follow: **Recorded today** ("No bags recorded today.") and **Waiting for handover** ("Nothing is waiting for handover."). The columns are **Unit**, **Date**, **Category**, **Bags**, **Weight**, **Recorded** and **Status**: **Waiting for handover**, **Handed over** (with the number of the handover) or **Voided** (with "Reason: ..."). A waiting entry older than 48 hours carries the red badge **Over 48 hours**.

You may record for any unit; a ward nurse or a housekeeper records only for their own units.

### Correct an entry

An entry that is not yet handed over can be corrected by the person who recorded it, or by you for any entry.

1. Select **Correct** on the row.
2. In **Correct these bags** write the **Reason for the correction** and change the **Category**, **Bags** and **Weight (kg)**. The unit and the date stay as they were.
3. Select **Save the correction**. The old entry stays, marked **Voided** with your reason, and the new entry replaces it. The new entry keeps the time of the first one, so the 48 hours do not start again.

A voided or handed-over entry cannot be corrected: "These bags are already on a handover, so they cannot be changed."

## Waste handover

Open **Waste handover**. "Bags wait here until they are handed over to the authorised operator. Hand over takes every bag waiting that was recorded before you press it." The table **Waiting for handover** has the columns **Unit**, **Category**, **Bags**, **Weight**, **Entries** and **Oldest** (for example "60 hours", with the red badge **Over 48 hours** when it applies). "Nothing is waiting for handover." means the list is empty.

### Add an operator (once, before the first handover)

In the section **Operators**, select **Add operator**. In **Add operator** write the **Operator's name**, the **Authorisation number** ("Given by the pollution control board"), **Authorised until** and the **Phone (optional)**, then select **Add operator**. The table shows **Operator**, **Authorisation number**, **Authorised until** and **Phone**; the badge **Ended** shows when the authorisation has ended and **Inactive** when you switched the operator off. **Edit** (**Edit operator**, **Save the operator**) changes the details; the box **Active** switches the operator on or off. The box **Show inactive operators** lists the inactive ones. "No operator is recorded yet. Add the authorised operator before the first handover." means none exists. When the authorisation is renewed, edit **Authorised until**.

### Hand over

1. Select **Hand over**. The dialog is **Hand over the waste**: "Every bag waiting that was recorded before you press Hand over goes on this handover."
2. Choose the **Operator**. An operator whose authorisation has ended shows as "name (authorisation ended)" and cannot be chosen.
3. Write the **Vehicle number**, the **Collector's name** and, if the operator gives one, the **Manifest or challan number (optional)**.
4. Under **Leave out (optional)** you may tick an entry that must not go (for example bags recorded after the vehicle was loaded) and write **Why it is left out**. That entry stays waiting.
5. Select **Hand over**. The handover gets a number such as BMW-2627-000001, and its page opens. Everything that was waiting (less what you left out) is on it, with one line for each category.

The system refuses a handover when there is nothing waiting ("There are no bags waiting to hand over."), when the operator is inactive ("This operator is inactive. Choose another operator or make it active.") or when the authorisation has ended ("This operator's authorisation has ended, so nothing can be handed over to it. Update the date if it was renewed."). A refused handover leaves no gap in the numbers.

### The handover page

The page **Handover BMW-...** shows who handed over and when, the operator and the authorisation number, the vehicle, the collector and the manifest, the table **Handover lines** (**Category**, **Bags**, **Weight** and a **Total** row) and the table **Entries on this handover**.

- **Add operator's weight:** when the operator weighs the load, select **Add operator's weight**, write the **Operator's weight (kg)** and select **Save the weight**. It can be recorded once. The page then shows "Operator's weight ... kg." and "Difference ... kg (x%)." When the difference is more than 5% of our weight the red badge **Difference over 5%** shows. This blocks nothing: look into it (a wrong scale, a wrong entry). Until it is recorded the page says "The operator's weight is not recorded yet."
- **Print handover:** prints one page: the number, the date, the operator and the authorisation number, the vehicle, the collector, the manifest, the lines and the totals, the operator's weight and difference, and two boxes for signatures, **Handed over by (signature)** and **Received by the operator (signature)**. It shows the count of entries, not the list, so that it stays on one page. Sign it with the operator and file it.
- **Back to the waste report** returns to the report.

## Waste report

Open **Waste report**. It has three tabs, each with a **Print** button.

- **Daily weights:** choose **From**, **To** (the last 7 days at first; at most 92 days) and **Unit** (**All my units**). The table **Daily weights** shows **Date**, **Unit**, **Category**, **Bags** and **Weight**, with totals for each category. "No bags were recorded in these days." means none.
- **Monthly totals:** choose the **Year** and the **Unit**. The table **Monthly totals** shows **Month** (for example Dec 2026), **Category**, **Bags** and **Weight**: the figures for the annual return.
- **Handover log:** choose **From**, **To** (the last 30 days at first), the **Operator** and, if you want only those, the box **Only handovers with a difference over 5%**. The table **Handover log** shows **Handover** (a link to its page), **Handed over**, **Operator** (with the authorisation number), **Vehicle**, **Bags**, **Our weight**, **Operator's weight** ("Not recorded" if none) and **Difference** (with the badge **Over 5%**). "No handover in these days." means none. Keep the log for the inspector.

Voided entries are left out of the reports.

## Messages you may see

| Message | What to do |
|---|---|
| This operator's authorisation has ended, so nothing can be handed over to it. Update the date if it was renewed. | Edit the operator if renewed; otherwise find another operator. |
| This operator is inactive. Choose another operator or make it active. | Choose another, or edit the operator and tick **Active**. |
| There are no bags waiting to hand over. | Nothing to do. |
| These bags are already on a handover, so they cannot be changed. | The entry is on a handover; it cannot be corrected. |
| Bags can be recorded for today, or for yesterday until 10:00. Never for a later day. | Record the bags on the right day; ask a colleague to confirm. |
| The operator's weight is already recorded for this handover. | It can be recorded once. |
| A record with the same name or number already exists. Check the list. | The authorisation number is in use already. |
| This changed on another screen just now. Reload it, check it, then try again. | Reload and repeat. |
| You do not have access to do this. Ask IT if you need it. | Ask IT to check your role. |
| This is not there any more, or it is not yours to see. Reload the page. | Reload. |

## Not in the system yet

Barcode labels for each bag, the cost of the operator's service, a message to the operator or to the wards, and the filing of the annual return are not built. Whether the four categories and the 48-hour limit match the rules in force is the hospital's decision to confirm; the system shows them as set. Keep doing these as the hospital does today. See [Not in the system yet](../README.md#not-in-the-system-yet).
