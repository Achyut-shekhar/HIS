> For the medical records officer (role "Medical records officer"). Describes the system as of 2026-12-22.

# Medical records officer guide

Your job in the system: keep the **medical record file** of every inpatient stay (check it is complete, code the diagnoses and procedures, close it, and give out copies on a proper basis); decide whether two patient records belong to one person and, if they do, approve the **merge** that the front office or the emergency desk proposed; reverse a merge that was wrong; and read the **Merge history**. You can also propose a merge yourself, but then another person must approve it. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the second person for every patient merge. A person can end up with two records: a duplicate registered at two counters, or the temporary record of an unknown emergency patient whose real UHID is found later. Someone at the front office or the emergency desk proposes the merge; you check it and decide. In the hospital's workflows document this is the control on Emergency step 1: the unknown patient's temporary record is "merged with the real one later". The hospital may decide that someone else approves merges: see the open decisions in the handover pack.
- **You are responsible for:**
  - Closing the record of every ended inpatient stay within 7 days of the end (a record not closed after 7 days is **overdue**), after checking its completeness and coding it.
  - Giving out copies of a record only to someone with a legal basis, only after a second person approves, and recording that the copies were given.
  - Proposing a change of the **Retention** rules, and reading the **Due for review** list. The system never deletes a record.
  - Checking each proposed merge against what you know: that the two records are one person, and which record should stay.
  - Reading the clashes (red lines) and the warnings the proposer ticked, and checking each warning yourself.
  - Approving only what you are sure of, and rejecting the rest with a note the proposer can act on.
  - Reversing a merge that proves wrong, with the reason.
  - Recording the **registrar report** of every death on **Stay ends**, within 21 days of the date of death.
  - Keeping the **Merge history** honest: every merge, who proposed it and who approved it.
- **Your day:**
  - *Start of the day:* Log in. Open the **Inbox** and read the merges and reversals waiting for you (oldest first).
  - *During the day:* Open each request, read it, then **Approve** or **Reject**. Look up a patient with **Find a patient** when you must check a record. Open **Merge history** to answer a question about an earlier merge.
  - *End of the day:* Clear the **Inbox** as far as you can. Log out.
- **Who you work with:**
  - *Work comes to you from:* every ward and department that writes the stay's record (the Doctor, the Ward nurse, the OT nurse and the Anaesthetist, the Lab technician, the Radiologist, and the Emergency doctor for a medico-legal case): you see on the record what is still missing; the Front office (a duplicate registration found at the counter, proposed from the patient's page); the Emergency desk (an unknown patient's temporary record, proposed from the case page once the desk has noted the person's existing UHID).
  - *Your work goes to:* the Doctor, the ICU doctor, the Head of department and the Nursing superintendent (what is missing from a record appears on their **Records to complete**); the Medical superintendent (approves a reopening of a closed record, a retention change, and a release of copies when only the superintendent may decide); the other medical records officer (approves a release you asked for); the Front office and the Emergency desk (they see the result on **My requests**, and the survivor's page shows the **Merged records** card); the Doctor, the Emergency doctor, the Lab technician and the Radiology staff (from now on they read the person's history across both records); the Medical superintendent (reads the **Merge history**).
- **Approvals:** You approve **Patient merge**, **Reversal of a patient merge** and, for a request another officer made, **Release of copies** requests (the superintendent decides a release for a medico-legal stay, and any request by the police or a court). You propose, but never decide, a **Reopen a medical record** and a **Change a retention rule**: the medical superintendent decides those. You can propose them too, but never decide your own: the system refuses it, even though you hold the approving permission. Approving asks for your password again (**Confirm it is you**).
- **What the system records under your name:** Each merge or reversal you propose, approve or reject, with the note and the time; the merge itself, with what moved between the records; every patient record you open, and every record shown to you on a request (the two records' details are shown to you only to decide). Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - Approve a merge only when you are sure the two records are one person. A wrong merge puts one person's allergies and identifiers on another.
  - Read every red line and every warning. Reject a request that shows "Approving would now be refused"; the proposer starts again.
  - Give a note when you reject (at least 3 characters).
  - Never approve a request because it is in your Inbox. Check it against what you know.
  - A merge can be reversed, but only while the record that stays has no allergy or allergy status added since the merge (see [Reverse a merge](#reverse-a-merge)): so decide with care the first time.
- **Outside the system today:** Destroying records (the system only lists those **Due for review**), charging a fee for copies, loading the full ICD-10 list and a procedure coding system (a small list is loaded), coding emergency-only cases and OPD visits (only ended inpatient stays are coded and closed), and Scanning the whole database for possible duplicates (the front office is warned only when it registers someone, and you see only what is proposed to you); linking an ABHA number; merging more than two records in one request (merge the records one after another into the same surviving record); changing the surviving record's details inside the merge (that is a normal correction by the front office, with a reason). Keep doing these as the hospital does today.
- **Who to ask:** For login or access problems, an IT administrator. For anything else, your department head.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login). Approving a merge or a reversal always asks.
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## What you see

- **Menu:** Home; under "Front office": **Find a patient** and **Merge history**; under "Medical records": **Stay ends**, **Charts**, **Releases** and **Retention**; under "Approvals": **Inbox** and **My requests**.
- **Home tiles:** **Merge history** ("Every merge of two patient records: who proposed and approved it, and reverse a wrong one."), **Find a patient**, and the approvals tiles ("Approvals waiting", **My requests**).
- **The search box at the top of every screen** ("Find a patient: UHID, mobile, or name + age"). Press **Alt+S** to jump to it.

You do not register patients, start visits, or see any price.

## What a merge does

A merge joins two records of one person. One record **stays** (the **survivor**); the other is the **merged record**.

- The merged record is kept, read-only, as a **Merged** record that points to the survivor. It takes no new visits, emergency cases, allergies, identifiers or corrections. Someone who opens it sees "This record was merged into UHID (number) on (date). It takes no new work: open the surviving record."
- Its **identifiers** (for example an old hospital number) and its **allergies** move to the survivor.
- Everything else stays where it was written: visits, bills, receipts, orders, prescriptions, lab and imaging results and emergency cases are not copied. They are **read through the merge**: the survivor's page, the doctor's history, the lab's check against the previous result, the warning for a repeated test and the contrast check on creatinine all look at both records.
- **Allergy status.** If the survivor has any allergy after the move, its allergies are shown. Otherwise it keeps its own status. A merged record's "No known allergies" never becomes the survivor's: it was said about a stranger, so it is not a fact about the person. An allergy status that is still unknown stays unknown.
- Work already open on the merged record (a visit in progress, an emergency case being treated, orders at the lab) carries on to its end. Nothing open is stranded.
- A merge can be **reversed** (see below), but never changed.

## Decide a merge

1. Open the **Inbox**. A merge shows as **Patient merge**. Select it.
2. Read the **Reason** the proposer gave, and the line "Approving merges the second record into the first: it is kept, read-only, and points to the first. Its identifiers and allergies move to the first. A merge can be reversed later."
3. Read the table with the two records side by side: the record that stays on the left, the one merged into it on the right. It shows the name, UHID, sex, age, mobile (only its last four digits), identifiers, whether the record is an **Unknown patient**, and the number of visits, emergency cases and allergies. Open **Find a patient** if you need to check a record more closely.
4. Read **Clashes as of now**. The system checks them again each time the request is read, so they may differ from what the proposer saw:
   - A red line is a **blocking clash**. The orange box "Approving would now be refused" says so. Reject the request with a note: the proposer starts again once the clash is cleared.
   - A warning shows **Acknowledged** or **Not acknowledged**. The proposer must have ticked each warning that was shown when they proposed; check each one yourself.
5. Select **Approve**, add a **Note (optional)**, and select **Confirm approval** (or press Ctrl+Enter). The "Confirm it is you" box asks for your password. The page shows "Approved." and the merge happens at once.
   To refuse, select **Reject**, write **Why are you rejecting it? (the requester sees this)** and select **Confirm rejection**.

The clashes that refuse a merge, in the words the system uses:

| Clash | What it means | Kind |
|---|---|---|
| One of these records was already merged into another. Open the record it was merged into instead. | A record is already **Merged**. | Blocking |
| These are the same record. Choose a different record to merge. | The two are one record. | Blocking |
| The record that stays cannot be an unknown patient. Choose the known record to stay. | The survivor is a temporary emergency record. | Blocking |
| A merge or reversal involving one of these records is already waiting for approval. Wait for it to be decided. | Only one request at a time per record. | Blocking |
| Both records have an emergency case that is not yet handed over. Finish one of them first. | Two open emergency cases cannot become one person's. | Blocking |
| Both records have a visit with the same doctor on the same day. Cancel one of the visits first. | A person has one visit per doctor per day. | Blocking |
| Both records have an admission request still waiting. Cancel or complete one of them first. | | Blocking |
| Both records have an identifier of the same kind with different numbers. Correct the wrong one first. | | Blocking |
| The two records show a different sex. | | Warning |
| The birth dates are more than 5 years apart. | | Warning |
| The front office decided earlier that these two are not the same person. | | Warning |
| The record to be merged is a known patient and had a visit in the last 24 hours. Be sure these are the same person. | | Warning |

If someone changed either record after the proposal was written, approving is refused ("A record changed after this was prepared..."): reject it; the proposer prepares it again from the records as they are now.

## Propose a merge yourself

You can propose from a patient's page like the front office (see [Front office](front-office.md#merge-two-records-of-one-person)). A different person must approve it: you cannot approve your own request.

## Merge history

1. Open **Merge history** (menu, group "Front office").
2. Choose **Show**: **Merged and reversed**, **Merged** or **Reversed**.
3. The table **Merges** lists, newest first, the **Date**, the **Record that stays**, the **Record merged into it**, the **Status** (**Merged** or **Reversed**, with "A reversal is waiting for approval" when one is), **Proposed by** and **Approved by**, with an **Open** link. **Show more** loads the next page.
4. **Open** shows the merge: the card **Merge** (**Record that stays**, **Record merged into it**, **Status**, **Merged on**, **Proposed by**, **Approved by**, **Reason**, "Moved to the record that stays: N identifiers, N allergies, N earlier merged records." and the **Warnings acknowledged**) and, for a reversed one, the card **Reversal**.

An address that does not belong to a merge shows "There is no merge at this address."

## Reverse a merge

A merge can be reversed once, at any time, when it was wrong. A reversal also needs a second person: whoever proposes it, a different person approves it.

1. Open the merge in **Merge history**. The card **Reverse this merge** shows only for a merge that is not yet reversed and has no reversal waiting.
2. In **Reason for reversing** write why these two records are not the same person, or why the merge was wrong (at least 3 characters).
3. Select **Propose reversal**. The form gives way to the line "A reversal is waiting for approval."
4. The approver opens the request, **Reversal of a patient merge**. They read **Reason for reversing**, **The merge** (both records, when it was merged, who proposed and approved it, and what moved) and **Clashes as of now**, then approve or reject as for a merge.

What approving a reversal does:

- The merged record is active again and takes work again. It gets back the identifiers and allergies that moved from it.
- Allergies and identifiers added to the survivor after the merge stay on the survivor, because they were recorded about the person seen at that time. The survivor's allergy status is read again from its allergies.
- Anything that moved and then changed (for example an allergy marked inactive) moves back as it is now.
- The same two records can be merged again later, as a new merge.

A reversal is refused ("Approving would now be refused") while:
- the survivor has an allergy added after the merge, or its allergy status was changed after the merge. The system says: "Allergies were added, or the allergy status was changed, on the surviving record after the merge. Review them (mark any wrongly entered one as entered in error) and ask again." A doctor or the front office must first mark a wrongly entered allergy as entered in error, or restore the status. The hospital may want a different rule: see the open decisions;
- either record has been merged again, or the survivor is no longer active;
- another request on these records is waiting.

## Stay ends and the registrar report

Under the menu group "Medical records" open **Stay ends** ("Patients who left against medical advice, were referred out, absconded or died. The page updates every 60 seconds."). It shows the whole hospital. Use **Last 30 days and open steps** or **Open steps only**, and the boxes **How the stay ended**, **Ward** and **Department**. The table **Stay ends** has **Patient**, **How** (**Left against medical advice**, **Referred out**, **Absconded**, **Died**; the badge **Medico-legal**), **When**, **Where** and **Steps**: **Certificate signed**, **Summary signed**, **Relatives informed**, **Body left the ward**, **Body handed over**, and **Registrar reported** with ", due (date)" and, when late, ", overdue" in red. "No stay has ended in these ways in the last 30 days." and "No stay end has a step still open." mean an empty list.

**Record the registrar report.** The death must be reported to the registrar of births and deaths within 21 days of the date of death. On a **Died** row whose **Registrar reported** step is not done select **Registrar report**. In the dialog **Registrar report** fill **Reported on** and **Registration reference**, tick **The certificate copy was sent** if it was, and select **Record registrar report**. It can be recorded once; the step then shows who did it and when. If the system says "This step cannot be recorded on this record now", the death was voided or the record has changed: read the page again. Write the real paper report and send the copy outside the system: the system records only that you did.

Hand-offs: the doctor records the death and signs the certificate and the **Death summary**; the ward nurse records the relatives informed, the body leaving the ward and the handover; you close the loop with the registrar. Printing a certificate is not on your page: the doctor prints it. A deceased patient's record shows the badge **Deceased** with the date, and takes no new visit; the **Merge history** carries the mark to the surviving record when a deceased patient's record is merged.

## Charts: the work list

Open **Charts** (menu, group "Medical records"). The heading line says: "Every ended inpatient stay: complete the record, code it and close it within 7 days of the end. The page updates every 60 seconds."

1. Choose a tab; each shows its count: **To do** (the record is not complete or not coded), **Ready to close** (complete and coded, so Close will be accepted), **Closed**, **Changed after closure** and **Due for review**.
2. Narrow the list with **Department** (all departments by default), **How the stay ended** (Discharged, Left against medical advice, Death, Referred out, Absconded), **Ended from** and **Ended to** (an end date before the start date is refused), and the box **Overdue only**.
3. The table **Charts** has the columns **IP number**, **Patient**, **Department**, **Consultant**, **How it ended**, **Completeness** ("n of m"), **Coded** (Yes or No) and **Status**. On the **Closed** tab the last column shows when it was closed; on **Due for review** it shows **Keep until**, or "No end date" for a medico-legal record held with no end.
4. Under each IP number the row says "N days since the end" (or "Ended today") and, in red, ", overdue". The badges are **Medico-legal**, **Changed after closure**, **Reopened**, **Open** (started, not closed) and **Not started**. Select the **IP number** to open the record. **Show more** loads the next page.

A stay appears here only after it has ended (discharged, LAMA, referred out, absconded or death). A stay still in the ward is not on the list.

## The record page

The record page ("Medical record", breadcrumb **Charts** and the IP number) shows the stay card: patient, UHID, IP number, a status badge (**Not started**, **Open**, **Closed** or **Reopened**), the badges **Overdue**, **Medico-legal** and **Changed after closure**, and the lines **Department**, **Consultant**, **Ward and bed**, **Admitted**, **How it ended** and **File received**. The link **Open the chart (read only)** opens the stay's chart: you can read it, never write in it. On a stay that has ended you can read the **Discharge** and **Diet** tabs, the operation theatre booking and case, and the lab and radiology reports of the stay. While the patient is still in the ward you can read none of this.

Every button on the page shows only when you may use it. A person without the permission sees the page read only.

### Completeness

The card **Completeness** says "n of m items complete" and lists each **Item** with its **Owner** and **State**. The items that apply depend on how the stay ended: the general consent, the first nursing assessment, a signed round note, no unsigned draft, every lab and radiology order finished, the OT items if the patient had an operation, the signed summary (discharge, referral or death), the LAMA, referral or death papers, the medico-legal register entry for an emergency case marked MLC, and your own two: **Physical file received** and **Paper pages filed**.

- **Owner** is who can fix it: **Doctor**, **Nursing**, **Operation theatre team**, **Medical superintendent** or **Medical records**.
- The **State** is **Complete**, **Missing** (with the words for where it is fixed, for example "Wards and beds, Stay ends: the doctor signs the certificate of cause of death"), or **Accepted as missing** (with the reason, who accepted it and when).
- You cannot write the clinical entries yourself. Ask the owner, or accept the item as missing.

**Record the physical file.** Under "File received on" choose the date (between the day the stay ended and today) and select **Record file received**. Tick **Paper pages filed** when the paper pages are filed.

**Accept as missing.** Beside a missing item select **Accept as missing**. In the dialog "Accept as missing: (item)" write **Why it is accepted as missing** (at least 20 characters) and select **Accept as missing** (or **Cancel**). Do this only when the entry cannot be made any more (for example the doctor has left). The reason stays on the record and shows beside the item. The coding is not an item: it can never be accepted as missing.

### Coding

The card **Coding** is what the hospital's diagnoses and procedures are filed as. Search a code by typing at least 2 characters (a code or part of its name) in the box; each result is a button "(code): (title)". Select a result to choose it, **Remove** beside a chosen code to take it back.

- **Suggestions (nothing is saved until you choose and save)** shows what the doctors wrote: **Provisional diagnosis at admission**, **Final diagnoses in the discharge summary**, **Cause of death as certified**, and for each operation "Operation on (date)". **Use as principal diagnosis** copies the suggested diagnosis into the principal diagnosis box; **Use this date and case** fills the procedure's date and its operation case. They are only suggestions: the code is yours to choose.
- **Principal diagnosis** (search box "Search the principal diagnosis"): the one condition chiefly responsible for the stay. One code, required to close.
- **Secondary diagnoses** ("Search a secondary diagnosis"): other conditions, at most 20; the principal diagnosis cannot also be listed here, and no code twice.
- **External cause** ("Search the external cause"): "Needed for an injury or poisoning (S00 to T98): a code from V01 to Y98." (for example how the injury happened).
- **Underlying cause of death** ("Search the underlying cause of death"): shown for a death only, taken from the doctor's certificate. Required to close a death. A stay that did not end in death cannot have one.
- **Procedures** (at most 20; "Search a procedure"): each with **Date the procedure was done** (it starts as the day the stay ended). The same procedure twice on one day is refused. If the hospital has loaded no procedure list, only the small list the system came with is searched.

Select **Save the coding**; the page says "The coding is saved." The coding stays a draft until you close the record. While the record is closed the page says "The coding cannot be changed while the record is closed."

A code the hospital made inactive after you saved it is refused when you close ("coding cannot be saved or closed as it is"): choose another.

### Close the record

The card **Close the record** closes the record when it is ready. It states the rules.

1. If something stops the close, the box **The record cannot be closed yet** lists it: items still missing ("Some completeness items are missing; fix them or accept them as missing"), the coding not saved ("The coding is not saved"), or a coding problem (for example "Choose the principal diagnosis", "An injury or poisoning (S00 to T98) needs an external cause (V01 to Y98)", "A death needs the underlying cause of death coded").
2. Save the coding first: the record is closed with the coding as saved. The button **Close the record** stays off while something blocks or the coding on the screen is not saved.
3. Select **Close the record**, read "Close this record?" and select **Close the record** again (or **Cancel**).

Closing does these things:
- It fixes the **retention** of the record: the class and the **Keep until** date (see [Retention](#retention)). They show on the card **Retention**.
- It **locks the stay**. The clinical records of the stay (round notes, orders, medicines, nursing and ICU entries, the OT checklist, operation note and anaesthesia record, the handover addenda, the discharge and stay-end records and their corrections) refuse any change. A clinician who tries sees "This medical record is closed, so this cannot change." Billing, quality reviews, and a lab or radiology amendment are not locked: an amended lab or radiology report appears in **Changed after closure**.
- The stay moves to the **Closed** tab. The **History** lists each closing as "Closed on (date) by (name) (closure n)".

### Reopen a closed record

When something must be added or corrected in a closed record:

1. Open the record and select **Propose reopen** (the card **Retention** shows it for a closed record).
2. In the dialog "Propose reopening this record" write **Why should the record be reopened** (at least 20 characters) and select **Send for approval** (or **Cancel**).
3. The page then shows "Reopening proposed": "(name) proposed reopening this record on (date): (reason). It waits for the medical superintendent." A record has one proposal at a time (otherwise: "A reopening of this record is already waiting for the medical superintendent.").
4. The medical superintendent decides, and confirms with their password. **If approved** the record is **Reopened**: the lock is lifted, the clinicians make the entries (your **Records to complete** list tells them), and you close it again as above. The coding stays as a draft. Each closure is numbered; **History** shows each closing and reopening with its reason. **If rejected** the record stays closed.
5. If the record changed after you proposed, the superintendent is told to reject it; propose again if still needed.

### Changed after closure

When a lab or radiology report is amended after the record was closed, the stay shows the badge **Changed after closure**, the tab **Changed after closure** lists it, and the card **Changed after closure** on the record lists each **Report** ("Lab report: (test)" or "Radiology report: (test)"), its **Version**, when it **Changed** and **By**. The closed record is not changed. Read it and decide whether the record needs reopening.

## Releases: giving out copies

A copy of a record leaves the hospital only on a legal basis, only after a second person approves, and only to the person it was approved for. Open **Releases** (menu, group "Medical records"). The tabs are **Requested**, **To release**, **Released** and **Refused or cancelled**. The filters are **Who asked** (anyone by default), **Requested from**, **Requested to** and **Patient** with a **Find** button. The table has **Request**, **Patient**, **Asked by**, **Stays and documents**, **Basis**, **Status** and **Actions**. Each row has **Details**; on **Requested** also **Open the approval**; and, when allowed, **Cancel**, **Record release** and **Print release slip**.

### Make a request

1. Select **New request**. Under "Search for the patient" type a UHID or name and select **Search**, then **Choose (name)** (a deceased patient shows a **Deceased** badge; **Choose another patient** starts again; **Show more** loads more).
2. Under "Stays and documents (at most 10 stays)" tick each stay, then the documents for it: **Discharge summary**, **Lab reports**, **Radiology reports**, **Operation notes**, **Death certificate copy**, **Referral letter**, **LAMA form** or **The full file**. Only what exists for the stay is offered. A medico-legal stay shows only the flag **Medico-legal** and the note "The medical superintendent decides this request."
3. Fill **Who is asking** (The patient, A relative, Legal representative or guardian, Insurer or TPA, Police, Court, Another hospital), **Name of the person asking**, **Relation to the patient** (a relative or a representative only), **ID shown (kind)** (Aadhaar, Voter ID, Driving licence, Passport, PAN, Other) and **Last 4 characters of the ID**. Never type or keep the full ID number.
4. Fill **What the copies are for** and **Basis**, then the papers the basis needs:

| Basis | What to write |
|---|---|
| The patient asked in person | Nothing more. A patient who is a minor, or who has died, cannot ask. |
| The patient's written consent (a living patient) | **Consent reference** and **Consent date**. The insurer, another hospital and a relative need this. |
| Legal heir of a deceased patient | **Legal heir document reference** |
| Parent, guardian or court-appointed representative | **Document reference** |
| Police requisition | **Requisition number**, **Requisition date**, **Police station**, **Officer** |
| Court order | **Order number**, **Order date**, **Court** |

5. Select **Send request**. The page says "Request (number) was made. A second officer, or the medical superintendent, decides it at Approvals." (or "The medical superintendent decides it at Approvals." when only the superintendent may). The number looks like RL-2627-000123. No fee is taken here.

If the papers do not satisfy the rules the page lists what is missing ("The requester, the basis or its papers do not satisfy the rules:").

### Who decides

Another medical records officer, or the medical superintendent, approves or refuses in **Approvals** (**Release of copies**, with a password re-entry). You cannot decide your own request. **Only the medical superintendent** decides a request for a medico-legal stay, from the police, or from a court ("Only the medical superintendent can decide this request (a medico-legal stay, a police requisition or a court order)."). The row says "Medical superintendent decides". When you open such a request in **Approvals**, the Review carries that note and no **Approve** or **Reject** button; you are not refused after pressing one. Until it is decided, you can **Cancel** your own request: **Cancel request**, write the **Reason** (at least 5 characters), **Cancel the request**.

### Give the copies and print the slip

When a request is approved it moves to **To release**.
1. Select **Record release**. In the dialog "Record release" choose **How the copies were given** (In person, By post or By email), **Number of pages or copies** (1 to 5000) and **Received by**. For **In person**, check the person's ID and fill **ID shown (kind)** and **Last 4 characters of the ID**: they must match the request ("The ID shown does not match the ID proof on the request. Check the kind and the last 4 characters.").
2. The request moves to **Released**. Select **Print release slip**: "Release of medical record copies", with the number, patient, stays and documents, who asked and why, the basis, **Approved by**, "Released by", "Received by", a line "Signature of the person who received the copies", and who printed it. Have the receiver sign it. The slip prints only after the release ("The release slip is printed after the copies have been released.").
3. If the request is refused, it moves to **Refused or cancelled**. Give the requester the reason.

The system refuses to release a stay that no longer belongs to the patient, for example after a merge was reversed ("This request was changed on another screen just now..."): start a new request.

Opening a request or the approval records that you looked. Every search for a patient on **New request** counts toward the same lookup limit as **Find a patient** and is logged.

### Releases that came from the insurance desk

When the billing desk sends documents to a payer on a cashless claim (a pre-authorisation, a query answer, an enhancement, a final approval or a claim), the system writes a release in your log. You see it on **Releases** under **Released**, with the badge **Insurance claim** under **Asked by**. It already has everything: **Who asked** is Insurer or TPA, the **Basis** is the patient's written consent (signed on the date the billing desk entered at eligibility), and it counts as released by the billing executive. **You do not decide it, and you need not release it again.** It is logged so you can see every copy that left the hospital. The documents may include the payer's own forms (**Pre-authorisation form**, **ID and card copies**, **Estimate**, **Claim form**), and a stay may still be in the ward: the row says "IP (number), in the ward". Opening one is recorded under your name.

**A medico-legal stay is different.** The billing desk cannot send documents for it on its own. You make a **New request** in the usual way with **Who is asking** = **Insurer or TPA** (basis: the patient's written consent). The medical superintendent decides it (the row says "Medical superintendent decides"). Only when it is approved can the billing desk send the documents: the system uses the newest approved insurer release that covers what is sent, and refuses the step if there is none or if it does not cover the documents. If the billing desk tells you the claim is waiting, look in **Requested** for the request. An insurer's release for a stay still in the ward is accepted only when that stay has an insurance case.

## Retention

Open **Retention** (menu, group "Medical records"). **Rules in force** has **Class**, **Kept**, **From**, **Approved** and a **Propose change** button; **History** lists the earlier rules. The classes are **Medico-legal** (held with no end date), **Death**, **Minor (under 18)** and **General (adult stay)**. The wording is "10 years after the end", "10 years after the end, or until age 21 if that is later" and "Held with no end date". These periods are the hospital's to confirm.

- Closing a record gives it the class that applies (medico-legal first, then death, then minor by age at admission, then general) and the **Keep until** date from the rule in force on the day. A later change of rule does not alter a record already closed.
- To change a rule select **Propose change**: choose **Class**, tick **Hold with no end date** if it applies, or fill **Years after the end** (and **Keep a minor's record until the age of**, Minor only), **Starts on** (today or later: "The rule starts today or later. A past closure keeps its date."), and **Reason**. Select **Send proposal**.
- The medical superintendent decides it in **Approvals** (**Change a retention rule**). The page says "The change was sent to the medical superintendent." with a link **Open the request**. One proposal per class at a time. Two rules cannot start on the same day for one class.

### Due for review

The tab **Due for review** on **Charts** lists closed records whose **Keep until** date has passed (and which are not held with no end date). The system never deletes a record or its data: the list only tells the hospital that a decision is due. What the hospital does with an old file is outside the system.

## Messages you may see in the medical record

| Message | What to do |
|---|---|
| The record cannot be closed yet. | Read the list: finish or accept the missing items, save the coding, fix each coding problem. |
| The coding cannot be saved or closed as it is. | Read the list; also check that no code you chose was made inactive. |
| This medical record is closed, so this cannot change. It has been read again. | Propose the reopening if the change is needed. |
| This record was changed on another screen just now. It has been read again: check it, then try again. | Check the page and repeat. |
| A reopening of this record is already waiting for the medical superintendent. | Wait for the decision. |
| Only a closed record can be reopened. The record has been read again. | Nothing to do. |
| That item is complete already, or does not apply to this stay. The record has been read again. | Nothing to do. |
| This stay was not found, or it has not ended yet. | A stay appears here only after it ends. |
| A change to this class is already waiting for the medical superintendent. | Wait for the decision. |
| This class already has a rule that starts on that date. Choose a later date. | Change **Starts on**. |

## Messages you may see

| Message | What to do |
|---|---|
| Cannot be approved: records clash | A blocking clash appeared. Reject the request with a note. |
| Cannot be approved: records changed | A record changed after the request was written. Reject it; the proposer prepares it again. |
| Cannot be approved: warnings not ticked | A warning now applies that the proposer did not tick. Reject it; the proposer ticks it after checking. |
| Cannot be approved: already reversed | The merge was reversed already. Nothing more to do: reject the request. |
| One of these records was already merged into another. Open the record it was merged into. | Reject the request, and open the surviving record. |
| This merge cannot go ahead yet: see the red lines and resolve them first. | Reject the request. |
| A record changed after this was prepared. Choose the two records again to see them as they are now. | Reject the request; the proposer chooses the two records again. |
| A merge or reversal involving one of these records is already waiting for approval. | Decide the other request first. |
| This merge was already reversed, or is not an applied merge. | Nothing to do. |
| Tick each warning to confirm you checked it. | Reject the request; the proposer ticks each warning after checking. |
| Someone else must decide a request you made. | You proposed it: another medical records officer, or the person the hospital chose, must decide. |
| Not done: your password was not confirmed. | Approve again and confirm your password. |
| There is no merge at this address. | The link is wrong or old. Open the merge from **Merge history**. |
| You do not have access to this screen. Ask IT if you need it. | Ask IT to give your login the Medical records officer role. |

## Not in the system yet

Destroying or archiving closed records, a fee for copies, the full ICD-10 and procedure lists loaded from a file, coding of emergency-only cases and OPD visits, a scan that finds duplicates by itself, merging more than two records in one request, linking ABHA, and a screen to change which role decides merges. See [Not in the system yet](../README.md#not-in-the-system-yet).
