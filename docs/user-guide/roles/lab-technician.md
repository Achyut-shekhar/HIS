> For lab technicians (role "Lab technician"). Describes the system as of 2026-12-22.

# Lab technician guide

**A lab technician collects and receives samples, rejects the ones that cannot be used, enters results, verifies them, and records who was told a critical value.** A test that needs no pathologist is released when you verify it. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You run the laboratory's daily work: you receive samples, reject unusable ones, enter and verify results, and handle critical values. Laboratory steps 4 to 7 are yours (receive in the lab, run, verify and release where no pathologist is needed, critical value). You can also collect samples (step 3), and you propose test setups.
- **You are responsible for:**
  - Receiving each sample by its barcode, and rejecting any that cannot be used, with the true reason.
  - Entering the right value for every parameter, and verifying the results.
  - Telling the doctor or ward about every critical value, and recording who was told (this closes the entry and settles its alert on the doctor's, the head's and the medical superintendent's bells).
  - Proposing the setup, ranges and release rule of lab tests, for a pathologist to approve.
- **Your day:**
  - *Start of the day:* Log in. Open **Lab worklist** and read **To enter** and **To verify**. Open **Critical values** and look at **Needs action**.
  - *During the day:* Receive each sample in **Receive samples**. Reject the unusable ones. Enter results, **Save results**, then **Verify**. Phone the doctor about critical values and select **Record who was told**. Collect samples in **Sample collection** when needed, the same way as the phlebotomist.
  - *End of the day:* Clear **To enter** and **To verify** as far as you can. Make sure no entry is left open in **Critical values**. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Phlebotomist (labelled samples); the Doctor (orders) and the Emergency doctor (urgent orders for emergency patients, whose samples are collected before payment); the Cashier (payment, so tests can be collected); the Pathologist (the decision on each of your setup proposals); the Billing executive (a new test added to the catalogue shows as **Not set up** in **Test setup**).
  - *Your work goes to:* the Pathologist (verified results that need release, and your setup proposals); the Doctor and the Emergency doctor (released results, and the critical value call); the Store keeper (you raise indents for the lab's stock, such as reagents and tubes, and the store keeper issues against them); the Phlebotomist (a recollection after you reject a sample); the Medical superintendent (a critical value left open 30 minutes shows as **Overdue**).
- **Approvals:** You propose a test's setup, new ranges or who releases it. A pathologist approves; you approve nothing. An indent to the main store is not an approval: the store keeper issues against it. Nobody can approve their own request.
- **What the system records under your name:** Who received each sample and when, who rejected it and why, who entered and who verified each result and when, and who recorded each critical value call. Use only your own login, never share your password, and log out (or lock the screen) on a shared computer.
- **Rules you must follow:**
  - Scan or type the number from the label, and check the label matches the patient and tests.
  - Give the true reason when you reject a sample.
  - Never read **No range** as normal.
  - Tell the doctor or ward about a critical value, ask for the value to be read back, and record who was told.
  - Confirm the patient's name and UHID before collecting a sample.
- **Patient merges:** the check against the previous result reads the whole person, not one record. After a merge, an old result on the merged record is the previous result for the delta. A sample already received on a merged record is finished as usual; its report belongs to the record it was ordered on, which the surviving record's page reads. The merge itself (proposed by the front office or emergency desk, approved by the medical records officer) is not your task.
- **Outside the system today:** The lab's own stock after an issue is acknowledged (reagent lots and expiry), results from the analysers are typed by hand. Sending a released result to the patient's SMS link is not built. A message to the medical superintendent about an unacknowledged critical value is not sent: the medical superintendent has to look at the screen.
- **Who to ask:** For login or access problems, an IT administrator. For anything else, your department head, or a pathologist for a question about a result or a test's ranges.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.
- You propose test setups, so also read [Approvals](../approvals.md).

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## What you see

- **Menu:** Home; under "Laboratory": **Sample collection**, **Receive samples**, **Lab worklist**, **Critical values** and **Test setup**; under "Stores": **Indents**; under "Approvals": **My requests**.
- **Home tiles:** one for each of those.
- **A test's page** (open from the worklist): the patient, the sample, a table of parameters, and your buttons. You can read a released report (**Report versions**), but only a pathologist releases or amends one.
- Collecting a sample is the same as for the phlebotomist: see [Phlebotomist](phlebotomist.md#collect-a-sample). An emergency patient's card shows an **Emergency** badge and the tests as **Pay later**: collect them without waiting for payment.

## Receive samples

Open **Receive samples**. The cursor is already in **Sample number**.

1. Scan the barcode on the tube's label, or type the number (for example SM-2627-000001). A scanner types the number and presses Enter; if you type it, press **Enter** or select **Receive**.
2. The sample appears in **Samples received**, with its patient and tests. It now shows on the **To enter** tab of the worklist.
3. If the number is wrong, the system says "No sample has this number. Check the label and type it again." If it was received already: "This sample was already received."

**Reject** a sample that cannot be used: select **Reject** on its row (possible until a result is entered), choose the **Reason** (**Clotted**, **Haemolysed**, **Mislabelled**, **Insufficient** or **Other**: Other needs a **Note**), and select **Reject sample**. A new sample for the same tests is made at once: **Sample collection** then shows them as "Recollect: haemolysed", for the phlebotomist to collect again. The list on this screen is only what you received since you opened the page.

## Enter results

1. Open **Lab worklist**. The tabs are **To enter**, **To verify**, **Awaiting pathologist** and **Released today**; urgent tests are first and **Critical** marks a test with a critical value. The list updates every 30 seconds. Select **Open** on a test in **To enter**.
2. The table lists each parameter with its unit and **Reference range** for this patient (by age and sex). Type a value for each parameter. Numbers are typed as digits (for example 13.5); text parameters (for example a malaria result) take words. A letter in a number is refused at once.
3. Select **Save results**. The system now shows each **Flag**: **Normal**, **Low**, **High**, **Critical low**, **Critical high** or **No range** (no range exists for this age or sex: never read it as normal). **Delta** with the previous value appears when the value changed more than expected since the patient's last released result. The last released result is looked up across the person's merged records: if a duplicate or temporary record was merged into the patient's record, a result released on it counts as the previous one.
4. You can edit and save again until the test is verified. A flag shows only for a saved value: while a box differs from what was saved it says **Not saved**.
5. Select **Verify** (it needs every value saved). The page says **Verified and released** for a test that needs no pathologist (for example a glucose test), or **Verified** and "It now waits for a pathologist to release it."
6. If a value is critical, the page says "A critical value was found: tell the doctor and record who was told." and links to **Critical values**.

The reference ranges are **provisional** until the pathologists approve them (see [Test setup](#test-setup)); the page and every report say so.

## Critical values

Open **Critical values**. **Needs action** lists every open entry: overdue ones first, in red, with how long they have been open. **Closed** lists those already told.

1. Tell the ordering doctor or the ward by phone or in person, and ask them to read the value back.
2. Select **Record who was told**. Enter **Name of the person told**, **Their role**, **How they were told** (By phone or In person) and tick **They read the value back to me**. Select **Record**. The time told is now, and the entry closes.
3. The ordering doctor can also close it with **Acknowledge** on their own screen. On an emergency case, after a take-over, it is the case's current emergency doctor who can acknowledge it, not the earlier one.

An entry still open after **30 minutes** shows **Overdue**. The menu shows the overdue count. The 30 minutes is provisional until the hospital decides. (The medical superintendent can change the minutes an alert waits on **Alert times**; the 30 minutes of the Overdue badge on this screen stays fixed.)

**Alerts.** When you **Verify** a critical value, the system also raises an **alert** that tells the ordering doctor on their bell (see [My incidents and alerts](../my-incidents-and-alerts.md)). If the doctor does not acknowledge it within 30 minutes it goes to the heads of the doctor's department, then, 15 minutes later, to the medical superintendent. **Record who was told** closes the entry **and settles its alert** (**Settled by its source**), so it leaves everyone's bell at once: that is why recording the call matters. The doctor's own **Acknowledge** on the alert only stops it going up; it does not close the entry, so you still record who was told. A value verified before alerts existed has no alert. A value you amend into a new critical value opens a new entry and a new alert. Nobody is sent an email or SMS.

## Test setup

**Test setup** (Laboratory) lists every lab test the hospital charges for and whether the laboratory has set it up. A test that is **Not set up** cannot be ordered by a doctor (it shows greyed in the order form, "Not set up in the laboratory yet"), so it is never charged without the lab being able to process it.

States: **Not set up** (marked **Cannot be ordered**), **Waiting for approval** (a setup was proposed), **Provisional** (set up with the ranges it was loaded with, not yet approved by a pathologist) and **Approved**. Type part of a name in **Test** and select **Search**, or choose a **State**.

**A test missing from the list is added by billing first** (a billing executive's **Propose a catalogue change**, approved by a billing head). Then it appears here as Not set up.

**Set up a test** (you propose; a pathologist approves):

1. On a test that is Not set up, select **Set up**.
2. Choose the **Container** (it never changes afterwards) and tick **A pathologist must release the result** if one must.
3. Under **Parameters**, give each one a **Code** (capital letters, digits or _, starting with a letter; for example HB), **Name**, **Unit**, **Result is** (**Number** or **Text**) and **Decimal places**. **Add a parameter** adds a row. A text parameter (for example a stain result) has no decimal places, ranges or limits. A parameter's code never changes afterwards, and a parameter cannot be added later.
4. Under **Reference ranges**, **Add a range** for each age band: **Parameter**, **Sex** (**Any**, **Male** or **Female**), **From age (days)**, **Up to age (days)** (that age is not included: 0 to 365 covers the first year; leave it empty for no end), **Low** and **High** (one is enough). An **Any** row may sit under a Male or Female one; the patient's own-sex row wins. Two bands of one parameter and sex must not overlap. A number with no range is allowed, but its results then show **No range**, never normal.
5. Under **Critical limits and delta check**, **Add limits**: **Critical low** (at or below every low) and **Critical high** (at or above every high), and, together or not at all, **Delta kind** (**Absolute change** or **Per cent change**), **Delta threshold** and **Window (days)**.
6. Add a **Note for the approver** if you want, select **Check** to see whether anything is wrong, then **Send setup for approval**. The page says "Sent for approval"; the test shows **Waiting for approval**. Until a pathologist approves, doctors still cannot order it.

**Open** shows a set-up test: its container, who releases, each parameter's current ranges and limits, and the version with a **Provisional** or **Approved** badge. Two buttons propose changes:

- **Propose new ranges** opens the ranges and limits of the current version in a form. Change what you need and select **Send ranges for approval**. To have a pathologist **approve the provisional ranges as they are**, change nothing: the note is filled in with "Approve as they are". Once approved, new reports of the test stop printing the provisional line. Each result keeps the version of the ranges it was checked against.
- **Change pathologist release** changes whether a pathologist must release the test's results.

Two requests for new ranges of the same test can wait at the same time. If another set of ranges is approved while yours waits, yours can no longer be approved: it shows **Cannot be approved: master changed**, the pathologist rejects it with a note, and you propose again from the new version. You can withdraw a waiting request in **My requests**.

## Indents: ask the main store for stock

When the laboratory needs stock from the main store (consumables, dressings, gloves, medicines kept in the unit), raise an **indent**. The store keeper issues against it, and you acknowledge what arrives.

1. Open **Indents** (menu "Stores") and select **Raise an indent**.
2. Choose the **Unit** (only the units you may raise for are listed).
3. Under **Find an item to add**, type a word and select **Search items**, then **Add (name)**. Type **Units of (name)** for each line, and a **Note (optional)** if you want. **Remove (name)** takes a line off.
4. Select **Check usual use**. Beside each line the page shows "Usual use N a month" (what the unit was issued, averaged over the last 90 days). A line with **No use in the last 90 days** or **Above 1.5 times the usual use** is highlighted, with the alert "Some lines are above the usual use": "The store keeper sees the same mark. It does not stop the indent: check the units, then raise it." Any change after the check asks for the check again.
5. Select **Raise the indent**. It gets a number like IND/... and the state **Submitted**.

A medicine that is not in the formulary can be asked for only if the medical superintendent approved a non-formulary use of it in the last 30 days.

Open an indent in the list (filter **Status**: Submitted, Partly issued, Closed, Cancelled) to see, for each line, **Requested**, **Issued** and **Usual use**, and "Issued in full" or "Closed: (reason)" (the store keeper closes a line **Out of stock**, **Not needed any more**, **Another item was issued** or with another reason). **Cancel indent** (with **Why (optional)**) is possible only while nothing has been issued. You see only the indents of your own units.

**Acknowledge what arrives.** Your login needs the **Unit stores** role for your unit (IT gives it, for that unit only): without it you do not see **Indents**. When the store keeper issues, the section **Issues to acknowledge** on **Indents** lists the issue ("Waiting for the unit to acknowledge"). Open it (**Issue ISS/...**), count what really arrived, check **Received of (item)** (it starts at everything issued), and select **Acknowledge**. If you type less, **Why was less received?** is required (at least 3 characters): "Say why less was received (at least 3 characters)" and "no more than the N issued can be received". A shortfall is shown to the materials manager under **Shortfalls only** on **Issue**, so give the true reason.

Nothing you type here carries a price.

## Messages you may see

| Message | What to do |
|---|---|
| Enter a number, like 13.5 (up to 4 decimal places) | Fix the value in the box. |
| Enter a value for every parameter first. | Fill and save every parameter before Verify. |
| This result is verified and can no longer be edited. A pathologist can amend it once it is released. | Ask a pathologist. |
| Someone else changed this just now. It has been read again ... | The test changed on another screen. Check it and try again. |
| This sample has not been received in the lab yet. | Receive it first. |
| Enter the sample number as printed, like SM-2627-000001 | The number must be SM, the year pair and six digits. Check the label and type it again. |
| Use at most N decimal places for this parameter | Round the value to the places the parameter allows. |
| This sample was rejected, so it cannot be received. | Collect the tests again; the new sample has its own label. |
| This test was cancelled, so nothing more can be done with it. | Nothing to do; the doctor cancelled the order. |
| Another change was approved after this was written. Withdraw this request and propose it again from the current version. | Shown when you send: a newer set of ranges was approved while you were editing, so nothing was sent. Open the test again and propose from the ranges as they are now. |
| This already has a setup. Reload the page. | Someone set it up, or proposed its setup, after you opened the page. Reload: it shows **Waiting for approval** or its setup. |
| Not sent: check the fields marked below. | Fix the field named beside the message (for example "The low is above the high"), then **Check** again. |

## Not in the system yet

Connecting the lab analysers (results are typed by hand), microbiology cultures, importing tests from a file, changing a test's container or adding a parameter to a test that is set up, and sending results to patients by SMS are not built. See [Not in the system yet](../README.md#not-in-the-system-yet).
