> For the biomedical engineer (role "Biomedical engineer"). Describes the system as of 2026-12-23.

# Biomedical engineer guide

Your job in the system: keep the register of the hospital's medical equipment, record its preventive maintenance and calibration, log breakdowns with their downtime, watch the service contracts, and work the faults reported on medical equipment. You see no patient's name, bill or medical detail. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are responsible for the hospital's medical equipment (ventilators, monitors, defibrillators, infusion pumps, imaging machines, lab analysers and the like). In the hospital's workflows document you are in Facilities, **Biomedical equipment** (asset register, preventive maintenance schedule, calibration, breakdown logged with downtime, repaired and back in service) and the **Maintenance request** steps for requests of kind **Biomedical equipment**.
- **You are responsible for:**
  - Keeping each **Biomedical equipment** asset registered with its make, serial number, criticality and the interval of its preventive maintenance (PM) and calibration.
  - Recording each PM and each calibration, with its result, on time.
  - Logging a breakdown when equipment stops and putting it back in service when it is repaired, so that downtime is true.
  - Watching **PM and calibration due** and **Contracts ending**.
  - Assigning each request of kind **Biomedical equipment** (to yourself or another biomedical engineer) and working it.
  - Telling the radiology desk when an imaging machine goes out of service (below).
  - Acting on the licences and statutory duties the administration head names you owner of (for example the radiation licence of an X-ray or CT machine, the PCPNDT registration or the blood bank licence): starting each renewal in time, recording it renewed and recording each inspection done (**My licences and duties**).
- **Your day:**
  - *Start of the day:* Open **Breakdowns** (what is down) and **PM and calibration due** (what needs doing), then **Maintenance requests** for new requests of kind **Biomedical equipment**.
  - *During the day:* Assign and work the requests; record a PM or a calibration when you finish it; log a breakdown as soon as equipment stops.
  - *End of the day:* Check every breakdown that is repaired has been put **Back in service**, and every finished PM is recorded.
- **Who you work with:**
  - *Work comes to you from:* the Administration head (names you owner of a licence or a statutory duty; see [Administration head](admin-head.md)); every member of staff (requests reported on equipment, under [My maintenance requests](../my-maintenance-requests.md); a request on a biomedical asset is always **Biomedical equipment**); the system (the lists of what is due).
  - *Your work goes to:* the Radiology desk (a machine with an open breakdown takes no new bookings, and the bookings already on it must be moved; see below); the ward nurse or raiser (they sign off a request you worked); the Medical superintendent (reads the assets, breakdowns and the **Downtime report**); the Facilities manager (reads your requests; keeps the building's plant, not equipment).
- **Approvals:** None. You do not propose or approve anything. Retiring an asset needs no second person today.
- **What the system records under your name:** Each asset you register, edit, move, retire or link to a machine, each contract, PM, calibration, breakdown and return to service, and each assignment or step of a request, with the time. Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - You change only **Biomedical equipment** assets and requests; plant such as an air conditioner is the facilities manager's.
  - Record PM and calibration only for work really done, with the real date (not in the future and not more than 30 days back).
  - A breakdown may be back-dated up to 24 hours, never more.
  - A retired asset takes nothing new.
  - Do not write patient names in a description or a note.
- **Outside the system today:** The cost of repairs, spare parts, the certificate itself (the system keeps the agency, the number and the dates), and telling the radiology desk or the ward by phone. Keep doing these as the hospital does today.
- **Who to ask:** For login or access problems, an IT administrator. For plant and building faults, the Facilities manager.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again.
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out on a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report yourself in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## What you see

- **Menu:** Home; under "Facilities": **Maintenance requests**, **My work**, **Critical maintenance**, **Priority limits** (to read), **Assets**, **PM and calibration due**, **Contracts ending** and **Breakdowns**. Under "Facilities" you also have **Licences**, **Statutory duties**, **Statutory calendar**, **Licence alerts**, **Expired licences** and **My licences and duties** (see [My licences and duties](#my-licences-and-duties-facilities-5)). Under your name: **My maintenance requests**. (You do not have **Sign off**.)
- **Counts on the menu** (every 60 seconds): requests escalated, Critical requests escalated, requests assigned to you, assets due, contracts ending and open breakdowns.
- You can read the facilities manager's assets and requests, but you cannot change them.

## Assets: the register of medical equipment

Open **Assets**. Search (name, code, make or serial number) and filter by **Kind**, **Unit**, **Category**, **Status** and **Flag**. The table shows **Code**, **Name**, **Category**, **Location**, **Criticality**, **Status**, **PM due**, **Calibration due** and **Flags** (PM overdue, PM due soon, Calibration overdue, Calibration due soon, Contract ending, No contract).

### Register an asset

1. Select **Register asset**. The kind is **Biomedical equipment**.
2. Fill **Name**, **Category** (Ventilator, Patient monitor, Defibrillator, Infusion pump, Syringe pump, ECG machine, X-ray, CT, Ultrasound, Lab analyser, Autoclave, Other), **Make**, **Model**, **Serial number** ("Each make can have a serial number once"), **Criticality** (**Life support**, **High** or **Normal**), **Commissioned on**, **Preventive maintenance every (months)** and **Calibration every (months)** (leave empty for none: the interval is yours to set; no national schedule is loaded), **Unit** and **Exact place**.
3. Select **Save asset**. The code is made for you: BME-00001 and so on.

### The asset page

Open an asset by its code. The page shows **Details** (with the buttons **Edit**, **Move**, **Link radiology machine** and **Retire**), the cards **Service contracts**, **Maintenance requests** (the requests raised on it, with "N requests raised on this asset in the last 30 days." and a **Repeat fault** badge), **Preventive maintenance**, **Calibration** and **Breakdowns**. A retired asset shows "Retired on (date): (reason)".

- **Edit** changes the details (an optional **Reason for the change** is kept). **Move** changes unit or place and asks **Why it moves**. **Retire** (**Retire asset**, with **Why it is retired**) condemns the asset; it cannot be retired while a breakdown is open.
- **Add contract** and a row's **Edit**: **Kind** (Warranty, Annual maintenance contract, Comprehensive maintenance contract), vendor (**Find the vendor** in the stores' vendor list, or write **Vendor name**), **Contract number**, **Starts on**, **Ends on**, **Notes**. The contract covering today is marked **Current**.

## Preventive maintenance and calibration

- **Record PM.** On the **Preventive maintenance** card select **Record PM**. In **Record preventive maintenance**, give **Done on**, **Done by** (**Our staff**: type at least 2 letters in **Find the person** and choose; or **A vendor**: **Vendor's name**), **Checklist notes** and the **Result**: **OK** or **Needs repair**. The next PM is due the chosen number of months after the last one (or after **Commissioned on** if none was done). With **Needs repair** the system does not log a breakdown by itself: select **Log breakdown** in the notice that follows if the equipment must stop.
- **Record calibration.** On the **Calibration** card select **Record calibration**. In **Record calibration**, give **Done on**, **Agency**, **Certificate number** and the **Result**: **Pass** or **Fail**. A **Pass** is valid for the chosen number of months. A **Fail** puts the asset **Out of service at once** and opens a breakdown ("Failed calibration"); the dialog warns you before you send it, and the page says afterwards: "The calibration failed. The asset is out of service and a breakdown is open." The calibration counts as due from the day of the failure until a **Pass** is recorded.
- **Flags and lists.** **PM and calibration due** lists assets overdue or due within 14 days (**Due on**, **Last done**, **Flag**); **Contracts ending** lists contracts ending within 60 days (and, with **Show contracts that already ended**, those that ended in the last 30); a Life support or High asset with no current contract is flagged **No contract**. **Overdue is a flag only**: the equipment is not blocked from use. Nobody is sent a message.

## Breakdowns and downtime

1. **Log a breakdown** as soon as equipment stops: on the asset, **Log breakdown** (also offered on a request of kind **Biomedical equipment**, as the button **Log breakdown** on the request page, so the breakdown is linked to it; after that the request page shows **Open the breakdown**). In **Log a breakdown** give **Started** (leave empty for now; up to 24 hours back), **What is wrong** and **Expected back (optional)**; select **Log breakdown**. The asset becomes **Out of service**. An asset can have only one open breakdown.
2. **Expected back** changes the expected time or the description while it is open.
3. When repaired, select **Back in service**: **Repaired at** (not before the start, not in the future), **Action taken** and **Done by**; confirm **Put back in service**. The downtime is the time between the two. If the repair time is before the start the system refuses it.
4. **Breakdowns** lists them (the **State** filter has **Open and back in service**, **Open**, **Back in service**; columns **Asset**, **Unit**, **Started**, **Expected back**, **Down**, **What is wrong**, **State**). **Downtime report** gives, for a **Month**, **By kind and category** and **By asset**: breakdowns, downtime and uptime %.

### An imaging machine: the link with the radiology desk

A biomedical asset that is an imaging machine can be linked to its radiology machine: on the asset page select **Link radiology machine**, choose the **Imaging machine** and select **Link machine** (**Unlink machine** undoes it). One machine belongs to one asset; only biomedical assets can be linked.

While a linked asset has an open breakdown, its machine is **Out of service**: nothing new can be booked on it, and a booking cannot be moved onto it. Bookings already on it stay, and **someone must move them by hand**. Open the breakdown page (select the breakdown): the table **Bookings to move** lists the times and the study of each booking after the breakdown started (no patient's name). Tell the **radiology desk**, who move each booking to another machine on the **Machine calendar**; nobody is messaged. When you put the asset back in service, the machine is open again. Retiring the asset unlinks the machine.

## Maintenance requests of kind Biomedical equipment

1. Open **Maintenance requests**, tab **New**. A request on a biomedical asset is always **Biomedical equipment**; you see all requests, but you may assign only these.
2. Open it, select **Assign**, choose the **Technician** (a biomedical engineer, yourself included, but never the person who raised the request), the **Priority** and an optional **Note**, and select **Assign**. **Assign to someone else** moves it.
3. Work it from **My work**: **Start work**, **Waiting for parts** and **Parts received**, **Work done** (**Action taken**, **Parts used (optional)**), exactly as in [Maintenance technician](maintenance-technician.md#do-the-work). Waiting for parts does not stop the clock.
4. The raiser or the ward in-charge signs it off. You may not sign off work you did. If you raised it, another engineer must work it.

The priority limits and the **Escalated** and **Critical maintenance** lists are described in [Facilities manager](facilities-manager.md#maintenance-requests-the-queue); you can read them, but only the facilities manager changes the limits. For requests of kind **Biomedical equipment** you also have **Cancel the request** and, after 72 hours without a sign-off, **Close without sign-off**, as the facilities manager has for the other kinds.

## My licences and duties (Facilities 5)

The administration head keeps the hospital's licences and statutory duties and names an owner for each (see [Administration head](admin-head.md)). For medical equipment this is usually the radiation (AERB) licence of an imaging machine, linked to the machine in **Assets**. The owner is the one who acts on it before it expires or falls due. Under "Facilities" you have **My licences and duties**, and you also read **Licences**, **Statutory duties**, **Statutory calendar**, **Licence alerts** and **Expired licences**. The menu counts of **Licence alerts** (open alerts) and **My licences and duties** (your flagged items) update every 60 seconds.

1. Open **My licences and duties**: "The licences and statutory duties you own. Open one to start a renewal or record it done." The table shows **Name**, **Kind**, **Due or valid until** ("No date" if none) and **Flags** (for a licence **Renewal due**, **Expiring in 30 days**, **Expiring in 7 days**, **Expired**, **Renewal started** or **No expiry**; for a duty **Due soon** or **Overdue**). "You do not own any licence or duty." means the administration head has named you for none.
2. Open an item (select its name). A **licence** page shows **Periods of validity**, **Renewals** and **Alerts**. A **duty** page shows **Duty details**, **History** and **Alerts**.
3. **Licence, start a renewal:** select **Start renewal**, write **Applied on**, the **Application reference** and an optional **Note (optional)**, and select **Start renewal**. The licence then shows **Renewal started**. If you decide not to renew, select **Abandon renewal** and write the **Reason**.
4. **Licence, renewed:** when the new licence arrives, select **Record renewed** and enter the new period: **Licence number**, **Valid from**, **Valid until** (or tick **This licence has no expiry** and write **Why there is no expiry**) and **Where the original is filed** ("No file is uploaded": say where the paper is). Select **Record renewed**.
5. **Duty, done:** select **Record done**, write **Done on** (not in the future, not before the previous record), the **Certificate or acknowledgement number**, **Where it is filed (optional)** and a **Note (optional)**, and select **Record done**. The next due date moves on at once (a duty done once is then complete).
6. A licence or duty linked to an asset shows the asset on its page. The preventive maintenance and calibration of the asset stay on the asset (**Record PM**, **Record calibration**); the licence is separate.

You can act only on what you own. On another person's licence or duty the system answers "Only the person who owns this, or the administration head, can do this." You cannot add, edit, hand to another owner, surrender or make inactive: ask the administration head. If an alert is raised for an item that is not yours, tell the administration head. The alerts are written each night; nobody is sent a message, so look at **Licence alerts** and **My licences and duties**.

## Messages you may see

| Message | What to do |
|---|---|
| You do not have access to do this. Ask IT if you need it. | You tried to change an asset or request of the other kind (plant), or you lack the role. |
| An asset of this make already has this serial number. | Check the serial number on the plate; the asset may be registered already. |
| This asset already has an open breakdown. Put it back in service first. | Open the breakdown and record **Back in service**. |
| This asset has no open breakdown. | Nothing to put back in service. |
| This asset is retired, so nothing new can be recorded for it. | Nothing can be recorded for a retired asset. |
| That time or date is not allowed: preventive maintenance and calibration within the last 30 days, a breakdown up to 24 hours back, never in the future. | Enter a time inside those limits. |
| That start is before this asset's last repair was recorded. Enter a later time. | A new breakdown cannot start before the previous one ended. |
| This imaging machine is out of service for a breakdown, so no study can be booked on it. | The radiology desk sees this when booking. |
| That imaging machine is already linked to another asset. | Choose another machine or unlink the other asset first. |
| Only biomedical equipment can be linked to an imaging machine. | The link is for biomedical assets. |
| This changed on another screen just now. Reload it, check it, then try again. | Reload and repeat. |

## Not in the system yet

Messages to the radiology desk or the ward, the cost of repairs, spare parts and the repair certificate as a document, messages about licence alerts and scans of licences are not built. Lab analysers and OT equipment are in the register, but only imaging machines have a calendar that a breakdown blocks. Keep doing these as the hospital does today.
