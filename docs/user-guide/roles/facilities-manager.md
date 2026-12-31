> For the facilities manager (role "Facilities manager"). Describes the system as of 2026-12-23.

# Facilities manager guide

Your job in the system: run the maintenance queue (assign every fault to a technician with a priority, watch what is late, close what nobody signed off), keep the register of the building's plant (air conditioners, generators, lifts) with its maintenance and breakdowns, and set the time limits for each priority. You see no patient's name, bill or medical detail. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the hospital's maintenance manager. In the hospital's workflows document you are in Facilities, **Maintenance request** (raise, assign with priority, work done, sign-off, closed) and, for the building's plant, **Biomedical equipment** steps (register, preventive maintenance, breakdown with downtime). Medical equipment itself belongs to the biomedical engineer: you can read those requests and assets but not change them.
- **You are responsible for:**
  - Assigning each **New** request (any kind of work except **Biomedical equipment**) to a technician, with the final **Priority**, quickly enough to stay inside the limit.
  - Watching the **Escalated** tab and the **Overdue** and **Repeat fault** flags, and acting on them.
  - Closing a request nobody signed off, after 72 hours, with a note.
  - Keeping the **Priority limits** right.
  - Keeping the register of **Facility** assets (kind Facility) right: preventive maintenance recorded, breakdowns logged and closed, contracts current.
  - Acting on the licences and statutory duties the administration head names you owner of (lift and generator inspections, the fire safety certificate and the like): starting each renewal in time, recording it renewed, and recording each inspection done (**My licences and duties**).
- **Your day:**
  - *Start of the day:* Open **Maintenance requests** and read the tabs **New** and **Escalated**, then **Breakdowns** and **PM and calibration due**.
  - *During the day:* Assign new requests as they come (the menu shows the counts and updates every 60 seconds). Record a preventive maintenance when it is done; log a breakdown when a plant item stops.
  - *End of the day:* Check **New** is empty or intentionally waiting, and that nothing Critical is open without a technician.
- **Who you work with:**
  - *Work comes to you from:* the Administration head (names you owner of a licence or a statutory duty, and reads what you record; see [Administration head](admin-head.md)); every member of staff (requests raised under **My maintenance requests**; see [My maintenance requests](../my-maintenance-requests.md)); the system (the job **Escalate late maintenance requests** puts late requests on your **Escalated** tab).
  - *Your work goes to:* the Maintenance technician (the request you assign appears in **My work**); the raiser and the ward in-charge (they sign off the work once it is done; see [Ward nurse](ward-nurse.md)); the Medical superintendent (a Critical request that is escalated shows on **Critical maintenance**). The Biomedical engineer takes the requests of kind **Biomedical equipment**: do not assign those.
- **Approvals:** None. You do not propose or approve anything; you change priority limits yourself, with a reason that is kept.
- **What the system records under your name:** Each assignment, re-assignment, cancellation and close without sign-off, each limit change and its reason, each asset you register, edit, move or retire, each contract, preventive maintenance, breakdown and return to service, with the time. Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - You cannot assign a request to the person who raised it, nor to anyone who is not an active maintenance technician.
  - You cannot close a request without sign-off before it has waited 72 hours.
  - Do not write patient names in a note or a reason.
- **Outside the system today:** Messaging the technician (they see the request only on **My work**; tell them in person or by phone), the cost of repairs, spare-parts stock, the paper licences and the application to the authority, and the fees. Keep doing these as the hospital does today.
- **Who to ask:** For login or access problems, an IT administrator. For a technician who has no login or is missing from the list, HR and IT.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out on a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report yourself in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## What you see

- **Menu:** Home; under "Facilities": **Maintenance requests**, **Critical maintenance**, **Priority limits**, **Assets**, **PM and calibration due**, **Contracts ending** and **Breakdowns**. (You do not have **My work** or **Sign off**: those are for the technician and the ward.) Under "Facilities" you also have **Licences**, **Statutory duties**, **Statutory calendar**, **Licence alerts**, **Expired licences** and **My licences and duties** (see [My licences and duties](#my-licences-and-duties-facilities-5)). Under your name: **My maintenance requests**.
- **Counts on the menu:** **Maintenance requests** shows how many requests are escalated; **Critical maintenance** how many Critical ones are escalated; **PM and calibration due** how many assets are due; **Contracts ending** how many contracts end soon; **Breakdowns** how many are open. They update every 60 seconds.
- You see no patient's name, bill or medical detail.

## Maintenance requests: the queue

Open **Maintenance requests**. The tabs, each with a count where it helps, are **New**, **Assigned**, **In progress**, **Waiting for sign-off**, **Escalated** and **Closed** (no count). Filters: **Unit**, **Kind of work**, **Priority**, **Assigned to**, and the boxes **Repeat fault** and **Overdue**. The table shows **Request**, **Priority**, **State**, **Where**, **Kind of work**, **Raised** and **Assigned to** ("Not assigned" when empty); **Show more** reads the next page. "No request matches this tab and these filters." means the list is empty.

Badges: **Repeat fault**; **Overdue: not assigned in time** and **Overdue: not done in time**; **Escalated**; **Waiting for parts**; **Closed without sign-off**. Overdue is worked out when you open the page, so it is right even if the automatic job is late. Waiting for parts does **not** stop the clock.

### Assign a request

1. Open the request (select its number). Check **Where**, **What is wrong**, the **Photo** and any **Repeat fault** line ("Repeat fault: n other requests on this asset in the 30 days before this one.").
2. Select **Assign**. The dialog is **Assign the request**: choose the **Technician**, the final **Priority** (Critical, High, Normal or Low) and an optional **Note**, then select **Assign**.
3. The request becomes **Assigned**, and appears in the technician's **My work**. The technician list shows active maintenance technicians only; the person who raised the request is not offered. If you have to give a request to the person who raised it (a technician reporting a fault in their own area), ask a colleague to work it.
4. The limits count from the time the request was **raised**, with the limits in force then; **Assign by** and **Done by** are shown on the request.

Refusals say why: "The person who raised a request cannot be the one who works it." / "This person is not a maintenance technician." / "Biomedical requests go to a biomedical engineer." / "This person is not on active duty."

A request of kind **Biomedical equipment** can only be assigned by the biomedical engineer: you see it, but the **Assign** button is not offered.

### Assign to someone else

Until the work is done, select **Assign to someone else**: the dialog **Assign to someone else** asks for the **Technician**, the **Priority** and **Why it moves to someone else**; confirm with **Assign to this person**. Use it when the technician is away or the priority changed.

### Cancel, and close without sign-off

- **Cancel the request**: any request before the work is done. Write **Why the request is cancelled**; the red button **Cancel the request** confirms (the other is **Keep the request**).
- **Close without sign-off**: for a request that has been **Waiting for sign-off** for more than **72 hours**. Before then the page says "It can be closed without sign-off from (time)." Write a **Note** and select **Close the request**. The dialog says "Nobody signed this work off. The request is closed and marked so in the lists." First ask the raiser or the ward in-charge to sign off; this is the last resort.

### The Escalated tab and Critical maintenance

The job **Escalate late maintenance requests** runs every 15 minutes. It marks a request **Escalated** when it is still **New** past **Assign within** (**Not assigned in time**), or is not done past **Done within** (**Not done in time**), whatever its priority. Open **Escalated** to see them; each request keeps its escalation in its history even after it is answered. **Nobody is sent a message**: the list is where it shows.

**Critical maintenance** lists only the Critical requests that are still open past their limit. Columns: **Request**, **Delay** (Not assigned in time or Not done in time), **Escalated**, **Where**, **State**, **Assigned to**. "No critical request is past its time limit." means the list is empty. The medical superintendent reads the same list.

## Priority limits

Open **Priority limits**. The table shows each priority's **Assign within** and **Done within**, for example "30 minutes", "4 hours" or "1 day". The hospital's starting values are Critical 30 minutes and 4 hours, High 2 hours and 24 hours, Normal 8 hours and 3 days, Low 24 hours and 7 days.

1. Select **Change** on the priority's row. The dialog is **Change the Critical limits** (or High, Normal, Low).
2. Enter **Assign within (minutes)** and **Done within (minutes)** (1 minute to 30 days) and the **Reason**, then select **Save limits**.
3. The dialog says: "Requests already raised keep the limits that were in force when they were raised." The new limits count for requests raised after the change.
4. The cards **History: Critical** and so on list every change: "From 1 Dec 2026, 05:30: assign within 30 minutes, done within 4 hours, set by (name). (reason)". "Never changed." means the starting values are still in use.

Only you change these limits (the note on the page says: "Only the facilities manager changes these limits."); others read them.

## Assets: the register of the building's plant

Open **Assets**. It lists "Biomedical equipment and the building's plant, with what is due on each." You can read both kinds, but you add and change only **Facility** assets (air conditioner, generator, lift, UPS, medical gas, water system, other); the biomedical engineer keeps the **Biomedical equipment**.

- **Search** (name, code, make or serial number, at least 2 characters) and the filters **Kind**, **Unit**, **Category**, **Status** and **Flag** narrow the list. The table shows **Code**, **Name**, **Category**, **Location**, **Criticality**, **Status**, **PM due**, **Calibration due** and **Flags**. **Show more** reads the next page. "No asset matches these filters." means the list is empty.
- **Register asset**: choose **Kind** (Facility), **Name**, **Category**, **Make**, **Model**, **Serial number** (each make can have a serial number once), **Criticality** (Life support, High or Normal), **Commissioned on**, **Preventive maintenance every (months)** and **Calibration every (months)** (leave empty for none; plant rarely needs a calibration), **Unit** and **Exact place**. "The asset code is made when you save." Select **Save asset**: the asset gets a code like FAC-00001.
- The asset page shows **Details** and the cards **Service contracts**, **Maintenance requests** (with "N requests raised on this asset in the last 30 days." and a **Repeat fault** badge on a request that was a repeat), **Preventive maintenance**, **Calibration** and **Breakdowns**.
- **Edit** changes the details; **Move** changes the unit or place (it asks **Why it moves**, kept in the record); **Retire** (**Retire asset**, with **Why it is retired**) condemns an asset: nothing new can be recorded for it afterwards, and it cannot be retired while a breakdown is open. Retiring needs no second person.
- **Add contract** and a row's **Edit**: **Kind** (Warranty, Annual maintenance contract or Comprehensive maintenance contract), the vendor (**Find the vendor** from the stores' vendor list, or write the **Vendor name**), **Contract number**, **Starts on**, **Ends on**, **Notes**. The contract covering today is marked **Current**.

If two people save at once, the second is told "This changed on another screen just now. Reload it, check it, then try again."

## Preventive maintenance, breakdowns and what is due

- **PM and calibration due**: assets whose preventive maintenance is overdue or due within 14 days. Filters **Kind**, **Unit**, **Category** and **Flag**. The columns are **Asset**, **Unit and place**, **What**, **Due on**, **Last done** ("Never" if none) and **Flag**; the due text reads "N days overdue", "Due today" or "Due in N days"; "Nothing is overdue or due soon." means the list is empty. Overdue is **flagged only**: the equipment is not blocked from use.
- **Contracts ending**: contracts ending within 60 days or ended in the last 30 days; tick **Show contracts that already ended** to include the latter. The end reads "Ends in N days", "Ends today" or "Ended N days ago". An asset with Life support or High criticality and no current contract is flagged **No contract**.
- **Record PM**: on the asset's **Preventive maintenance** card, select **Record PM**. The dialog **Record preventive maintenance** asks for **Done on** (not in the future, not more than 30 days back), **Done by** (**Our staff**, with **Find the person**, or **A vendor**, with **Vendor's name**), **Checklist notes** and the **Result** (**OK** or **Needs repair**); select **Record PM**. The next PM is due the chosen number of months after the last one. If the result is **Needs repair**, the system does not open a breakdown by itself: select **Log breakdown** in the notice that follows.
- **Log breakdown**: when a plant item stops, select **Log breakdown** on the **Breakdowns** card. The dialog **Log a breakdown** asks **Started** (leave empty for now; up to 24 hours back for a breakdown noticed late), **What is wrong** and **Expected back (optional)**. The asset becomes **Out of service**. An asset can have one open breakdown at a time.
- **Back in service**: when it is repaired, select **Back in service** (on the asset or on the breakdown page), enter **Repaired at** (not before the start, not in the future), **Action taken** and **Done by**, and select **Put back in service**. **Expected back** changes the expected time or the description.
- **Breakdowns** lists open and recent breakdowns: the filter **State** (**Open and back in service**, **Open**, **Back in service**), **Kind** and **Unit**; columns **Asset**, **Unit**, **Started**, **Expected back**, **Down**, **What is wrong**, **State**. "No breakdown matches." means none. **Downtime report** (button) shows, for a **Month**, the tables **By kind and category** and **By asset** with the number of breakdowns, the downtime and the uptime %.

## My licences and duties (Facilities 5)

The administration head keeps the hospital's licences and statutory duties and names an owner for each (see [Administration head](admin-head.md)). For the building this is usually the lift licence, the inspection of the lifts and the generators, and the fire safety items. The owner is the one who acts on it before it expires or falls due. Under "Facilities" you have **My licences and duties**, and you also read **Licences**, **Statutory duties**, **Statutory calendar**, **Licence alerts** and **Expired licences**. The menu counts of **Licence alerts** (open alerts) and **My licences and duties** (your flagged items) update every 60 seconds.

1. Open **My licences and duties**: "The licences and statutory duties you own. Open one to start a renewal or record it done." The table shows **Name**, **Kind**, **Due or valid until** ("No date" if none) and **Flags** (for a licence **Renewal due**, **Expiring in 30 days**, **Expiring in 7 days**, **Expired**, **Renewal started** or **No expiry**; for a duty **Due soon** or **Overdue**). "You do not own any licence or duty." means the administration head has named you for none.
2. Open an item (select its name). A **licence** page shows **Periods of validity**, **Renewals** and **Alerts**. A **duty** page shows **Duty details**, **History** and **Alerts**.
3. **Licence, start a renewal:** select **Start renewal**, write **Applied on**, the **Application reference** and an optional **Note (optional)**, and select **Start renewal**. The licence then shows **Renewal started**. If you decide not to renew, select **Abandon renewal** and write the **Reason**.
4. **Licence, renewed:** when the new licence arrives, select **Record renewed** and enter the new period: **Licence number**, **Valid from**, **Valid until** (or tick **This licence has no expiry** and write **Why there is no expiry**) and **Where the original is filed** ("No file is uploaded": say where the paper is). Select **Record renewed**.
5. **Duty, done:** select **Record done**, write **Done on** (not in the future, not before the previous record), the **Certificate or acknowledgement number**, **Where it is filed (optional)** and a **Note (optional)**, and select **Record done**. The next due date moves on at once (a duty done once is then complete).
6. A statutory duty linked to a plant asset (for example the generator) shows the asset on its page. Recording the duty done does not record preventive maintenance on the asset: do that on the asset (**Record PM**) as before.

You can act only on what you own. On another person's licence or duty the system answers "Only the person who owns this, or the administration head, can do this." You cannot add, edit, hand to another owner, surrender or make inactive: ask the administration head. If an alert is raised for an item that is not yours, tell the administration head. The alerts are written each night; nobody is sent a message, so look at **Licence alerts** and **My licences and duties**.

## Messages you may see

| Message | What to do |
|---|---|
| This request was just changed by someone else, so this cannot be done now. Reload it and look again. | Reload the request; it moved (another person assigned it, or it was cancelled). |
| This person cannot be given this request. The person who raised it cannot work it, and biomedical requests go to a biomedical engineer. | Choose another technician. |
| A request waits 72 hours for sign-off before it can be closed without it. | Wait, or ask the raiser or ward in-charge to sign off. |
| This asset is retired, so nothing new can be recorded for it. | Nothing can be recorded for a retired asset. |
| This asset already has an open breakdown. Put it back in service first. | Open the breakdown and record **Back in service**. |
| An asset of this make already has this serial number. | Check the serial number on the plate; it may be registered already. |
| That time or date is not allowed: preventive maintenance and calibration within the last 30 days, a breakdown up to 24 hours back, never in the future. | Enter a time inside those limits. |
| You do not have access to do this. Ask IT if you need it. | You tried to change a Biomedical equipment asset or request, or you lack the role. Ask the biomedical engineer, or IT. |
| This is not there any more, or it is not yours to see. Reload the page. | Reload. |
| This changed on another screen just now. Reload it, check it, then try again. | Reload and repeat. |

## Not in the system yet

Messages to technicians or raisers (SMS or email), the cost of repairs and spare-parts stock, messages about licence alerts, scans of licences and the fees of licences are not built. Keep doing them as the hospital does today.
