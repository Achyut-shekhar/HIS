> For the admission desk (role "Admission desk"). Describes the system as of 2026-12-24.

# Admission desk guide

Your job in the system: take each admission request a doctor makes, start the admission, make the estimate, record the general consent, see that the deposit is taken (or ask for a waiver), choose and allot a bed, print the wristband, and hand the patient to the ward. You also hold a bed for a patient who is moved from one ward to another, and you watch the beds. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You receive the admission requests that doctors make from the OPD and from the emergency department, and place the patients. In the hospital's workflows document you are the Admission desk in Admission, transfer and beds steps 2 to 5 (estimate and deposit, consent, allot a bed, wristband), and in step 8 you hold the bed for a transfer. Step 1, the request, is made by the doctor; step 6, receiving the patient, is done by the ward nurse.
- **You are responsible for:**
  - Printing the **Feedback slip** (or entering the **Paper feedback form**) for a patient who has been discharged, and recording a complaint made to you.
  - Reading the waiting requests, urgent first. A request from the emergency department shows an **Emergency** badge: the patient is already waiting in the emergency department.
  - Starting the admission (**Start admission**), which gives the patient an IP number.
  - Making the estimate and giving the family the printed estimate.
  - Recording the general consent from the signed paper form: its number, who signed and in what language.
  - Seeing that the deposit is taken at the cashier, or asking for a waiver with a reason.
  - Choosing the right bed and allotting it, or reserving it for 4 hours; saying why when the bed is of another class than was asked for.
  - Printing the wristband and giving the patient to the ward.
  - Holding a bed for each transfer a doctor requests, and releasing it if it is not used.
  - Cancelling an admission that will not go ahead, with the reason.
  - Asking for changes to the wards and beds (a new ward, new beds, a bed's class, deactivating a bed) on **Bed setup**. The medical superintendent decides them.
  - Reading the **Census**: each night's count of occupied beds and the patients counted, without any amount.
- **Your day:**
  - *Start of the day:* Log in. Open **Admission requests**, then **Transfers**, then **Bed board** (or **Bed operations** for the whole picture).
  - *During the day:* Start each admission from its request. Work down the **Admission page**: estimate, consent, deposit, then **Choose a bed**, then **Print wristband**. Hold a bed for each transfer from **Transfers**. The lists update by themselves every 30 seconds.
  - *End of the day:* Check **Admissions** for patients still **Started** or **Bed allotted**, and **Reservations about to expire** on **Bed operations**. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Doctor (the admission request from the OPD, and a transfer request); the Emergency doctor (an admission request with an **Emergency** badge); the Cashier (takes the deposit you ask for); the Billing head (decides a deposit waiver you propose); the Ward nurse (blocks a bed you then cannot allot); the Housekeeping staff (make a bed ready).
  - *Your work goes to:* the Cashier (an admission that needs a deposit shows in **Deposits**); the Billing head (a waiver you propose waits in the Inbox); the Ward nurse (the patient with an allotted bed shows in **Arriving** of the ward); the Housekeeping staff (a bed you hold or release); the Doctor (the admission and its ward and bed show on **Inpatients**); the Medical superintendent (the **Bed operations** board, and every **Bed setup** change you ask for waits in their approvals). On discharge, you only read: the bed of a patient who left goes to Housekeeping as **To clean** and then to your **Bed board** as available.
- **Approvals:** You propose a **deposit waiver** (button **Ask for a deposit waiver**). The billing head decides it. You also propose **Bed setup** changes (**Send for approval**). The medical superintendent decides them. You can never decide your own request, and you approve nothing.
- **What the system records under your name:** Each admission you start, estimate, consent (you are the witness), reservation, allotment and undo, each wristband you print or reprint, each cancellation, each waiver you ask for, each hold for a transfer, each Bed setup change you ask for, and each request you open. Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - No bed is allotted without a general consent and a deposit that is met, waived or not needed.
  - Record the consent only from a form the patient or the relative has signed. An unconscious patient with no relative cannot be allotted a bed until the hospital decides an emergency consent rule: ask the medical superintendent.
  - Say a true reason when you undo an allotment, reprint a wristband, void a consent, use a bed of another class or cancel.
  - A request moves only once: check before you start.
  - Use the doctor's note and diagnosis only to place the patient.
- **Outside the system today:** Taking the deposit (the cashier does it in the system); insurance pre-authorisation for panel admissions; scanning the paper consent form; the other ways a stay ends (LAMA, death, referral out, absconding: planned for later). A planned discharge is done by the doctor, the ward, the pharmacy, billing and the cashier: you only read it on **Discharges**. The bed-day charges are made by the system itself at midnight, not by you. Keep doing these as the hospital does today.
- **Who to ask:** For login or access problems, an IT administrator. For a deposit waiver, the billing head. For anything else, your department head.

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

- **Menu:** Home; under "Admissions": **Admission requests**, **Admissions** and **Transfers**; under "Wards and beds": **Bed board**, **Bed operations**, **Bed setup** and **Census**. Under "Wards and beds" also **Discharges** (read only).
- **Home tiles:** "Admission requests" (Patients waiting for admission, urgent first, with how long each has waited.), "Admissions" (Every admission: estimate, deposit status, consent, bed, wristband. Find one by IP number, UHID or name.), "Transfers" (Transfers doctors asked for, urgent first: hold a bed for each.), "Bed board" (Every bed by ward and state: vacant, reserved, occupied, to clean, cleaning, blocked.) "Bed operations" (Ward occupancy, beds to clean, turnaround today, patients and transfers waiting for a bed.), "Bed setup" (Wards and beds: add a ward, rename it, add beds, change a bed's class or deactivate a bed. The medical superintendent approves.) and "Census" (Each night's count of occupied beds and the bed-day charges: counts per ward, the patients counted, and Run again after a correction.). You see the Census tile for reading only: you cannot run a census again.
- A request made in the emergency department shows an **Emergency** badge in the list and on the request's page, and the page's **Source** says "Emergency". A request from the OPD shows "OPD".
- **A merged record:** if the patient's record was merged into another, the Patient banner is topped by a red banner "This record was merged into UHID (number) on (date). It takes no new work: open the surviving record." A merge of two records is refused while both have a live admission. An admission cannot be started on a merged record.

You see clinical details only because you need them to place the patient: the provisional diagnosis, the doctor's note and any allergy or MLC marker. You cannot see the consultation note, orders or prescriptions. Opening a request or an admission is recorded with your name.

## Admission requests

Open **Admission requests**. It lists the patients waiting for a bed. The list updates every 30 seconds. The order is fixed: **Urgent** requests first, then the longest waiting.

| Column | What it shows |
|---|---|
| Urgency | **Urgent** (red) or Routine |
| Source | **OPD**, or an **Emergency** badge (red) for a request the emergency doctor made |
| Patient | Name (select it to open the request), with age and sex |
| UHID | The hospital number |
| Department, Consultant | Where the doctor asks to admit, and under whom |
| Ward type | General, Semi-private, Private, ICU or HDU |
| Provisional diagnosis | The ICD-10 code and name, or the words the doctor typed |
| Waiting | How long since the doctor made the request, for example "45 min" or "2 h 15 min" |

"No patient is waiting for admission." means the list is empty. Select a patient's name to open the request: its status (**Waiting for a bed**), the patient, Department, Consultant, Ward type, Urgency, **Provisional diagnosis**, **Requested**, **Waiting** and the **Doctor's note**.

## Start an admission

1. Open the request and select **Start admission**. The box "Start an admission for this patient?" opens.
2. Choose the **Payer** if it is not the visit's. The box says "This gives the patient an IP number. The payer is taken from the visit unless you choose another below, and the consultant and department from this request. A bed is allotted next, once the consent and any deposit are in." The field **Payer** offers **As on the visit** (the default), **Cash**, or a panel by name with its type, for example "(name) (Insurer)". A panel adds **Panel reference number** ("The number the panel gave for this patient"); without it the box says "Enter the panel's reference number". The field shows only if you may read the payer list.
3. Select **Start admission** in the box (**Not now** closes it and changes nothing).

An admission with an **Insurer**, **TPA** or **Government scheme** payer opens an **insurance case** for the billing desk, which then checks eligibility and asks the payer for pre-authorisation (see [the billing executive guide](billing-executive.md#the-insurance-desk-cashless-claims)). A Cash or Corporate admission has none. Tell the billing desk in words when a panel patient is admitted: the case waits on their list **To act**. You cannot change the payer after you start the admission: if it was wrong, ask a billing executive to propose **Change payer** (the billing head approves, and only while no charge is posted).


The **Admission IP-(number)** page opens, with the patient's IP number (for example IP-2627-000001). The department and consultant are taken from the request: you cannot change them here. The **Payer** is taken from the visit unless you choose another in the box (see below). The request now shows **Admitted** with the link **Open the admission**. If the patient already has an admission in progress, the request offers **Open admission** instead, and the system says "This patient, or this request, already has an admission in progress."

The old buttons **Admitted** (for an admission made outside the system, with its IP number) and **Cancel request** (**Why is it cancelled?**, then **Cancel request**; **Keep the request** closes the box) are still there for a request that is handled outside the portal. A request moves only once.

## The Admission page

Open **Admissions** to find an admission: the **Show** filter (**In progress**, **In ward**, **All**), the box **Find by IP number, UHID or name** and **Search**, then **Show more** for older ones. Each row shows IP number, Patient, UHID, Department, Consultant, Ward and bed, Stay (the day of the stay, for example "Day 3"), Status and the deposit status. Select the patient's name.

The page header shows the status (**Started**, **Bed allotted**, **In ward** or **Cancelled**), the ward and bed, and the markers **ALLERGY**, **MLC** and **Emergency**. Then these cards:

- **Bed:** the bed, ward and class, "In the bed since (time)" and the day of the stay; the reservation; the wristband line; the buttons below. While the admission is **Started** it lists "Before a bed can be allotted:" with whatever is still missing: "A general consent must be recorded." and "The deposit is short: the cashier takes it, or a waiver is approved."
- **General consent**, **Estimate**, **Deposit** and **Transfer**, described below.
- The facts: IP number, Department, Consultant, **Ward type asked for**, Urgency, Payer, Started, **Bed allotted**, **Reached the ward** and **Cancelled**.

## Make an estimate

1. On the **Estimate** card select **Make an estimate** (**New estimate** when there is one).
2. Choose **Bed class** and write **Expected days**. Select **Save estimate**.
3. The card lists the lines with their price from the admission's price list, and the total. A line with no price shows "Price not set" and is left out of the total.
4. Select **Print estimate**. The slip says "This is an estimate, not a bill." and has a line for the signature of the patient or relative.

A new estimate replaces the last one; an old estimate is never changed. The estimate lists the room for the expected days; services such as tests and procedures cannot be added in this version.

## Record the general consent

1. On the **General consent** card enter **Form number (from the paper form)** (the number printed on the signed form).
2. Choose who signed: **The patient** or **A relative**. For a relative also write **Relative's name**, **Relationship to the patient** and **Relative's mobile number**.
3. Choose **Language it was explained in** (English, Hindi or Another language) and **Signed on** (date and time on the form).
4. Select **Record consent**.

There is one consent per admission. If it was recorded wrongly, select **Void consent**, write **Why is it voided?**, and record the right one; voided records stay listed. Without a consent the system says "A general consent must be recorded before a bed is allotted."

## The deposit

The **Deposit** card shows the status, **Minimum for this bed class** and **Deposited**:

- **Met**: enough has been paid.
- **Short by (amount)**: the cashier takes the deposit at **Billing, Deposits** (the card says so). Send the family to the cashier.
- **Not needed: emergency admission** and **Not needed: panel admission**: no deposit is asked.
- **Waiver waiting for approval** and **Waived**: see below.

The deposit asked depends on the bed class. A deposit is a payment in advance, adjusted against the final bill: it is not a charge.

### Ask for a deposit waiver

Only for a cash admission, not an emergency, that is short.

1. On the **Deposit** card select **Ask for a deposit waiver**.
2. Write **Why should the deposit be waived?** and select **Ask for a waiver**.

The billing head decides it in the Inbox (approving asks for the password again). The card shows **Waiver waiting for approval**, then **Waived**, or the short status again if it was rejected. If the family pays part before it is decided, the waiver covers only what is still short, and if the deposit is met meanwhile the billing head is told it cannot be approved. A waiver cannot be asked again while one is waiting or approved. "A waiver cannot be asked for here: it is for a cash admission, not an emergency, that is short of its deposit."

## Choose and allot a bed

You can allot only when the consent is recorded and the deposit is met, waived or not needed.

1. On the **Bed** card select **Choose a bed**. The **Choose a bed** page shows the **Bed board**: pick a bed that is available (the others are greyed). Filters: **All wards**, **All classes**, **All states**.
2. Select a bed. The box "Bed (code) for (patient)" opens. Select **Allot this bed**, or **Reserve for 4 hours** to hold it first. A bed that is **Blocked** cannot be allotted (the box says why).
3. If the bed is of another class than was asked for, write the reason under "This bed is of another class than was asked for. Why is it used?". The reason is required.

The admission becomes **Bed allotted**, the bed becomes **Occupied**, and the bed stay starts: the bed stay, and so the room charge later, starts at allotment. A reservation shows on the **Bed** card with its time; select **Release** to give the bed back before it runs out. A reservation lapses by itself after 4 hours and the bed returns to **Vacant**.

**Undo allotment** (only while the admission is **Bed allotted**): write **Why is it undone?**. The bed returns to **Vacant** and the admission to **Started**.

## Print the wristband

When the bed is allotted, select **Print wristband** on the **Bed** card. The label shows name, UHID, IP number, age and sex, the admission date, an **ALLERGY** box when the patient has an allergy, and the barcode of the UHID. A second print is **Reprint wristband**: write **Why is it printed again?** (the label says "REPRINT"). The card says how many times it was printed. The patient then shows in **Arriving** of the ward, and the ward nurse receives the patient.

## Cancel an admission

While the admission is **Started** or **Bed allotted**, select **Cancel admission**, write **Why is the admission cancelled?** and confirm. A bed it held is freed. Open the request again to see its status. If a deposit had been taken, the cashier's page offers a refund (the billing executive proposes it, the billing head approves it, the cashier pays it). After the ward has received the patient the admission can no longer be cancelled here.

## Transfers: hold a bed

A doctor asks to move a patient to another ward. Open **Transfers**: it lists the requests, urgent first, then the longest waiting (columns Urgency, Patient, From, To, Reason, Status and Waiting). "No transfer is waiting." means the list is empty.

1. Select **Hold a bed** on the row. The **Hold a bed** page shows the **Bed board** in the same way as for an allotment.
2. Select a bed and **Hold this bed** (with a reason if its class differs from the one requested).

The status becomes **Bed held**. The ward nurse of the new ward selects **Receive transfer** when the patient arrives; only then does the patient's bed stay change and the old bed go to cleaning. To give up the hold select **Release** on the row and confirm "Release the held bed?" (**Keep the bed** closes the box); the transfer waits again for a bed. A doctor can cancel a transfer.

## The Bed board and Bed operations

**Bed board** shows every bed by ward and state (**Vacant**, **Reserved**, **Occupied**, **To clean**, **Cleaning**, **Blocked**). The summary of each ward shows Total, Occupied, Available, To clean and Blocked. It updates every 20 seconds. Select a bed to see its class, state, patient and the reason it is blocked, and **Open the admission**. You cannot block a bed: the ward nurse does.

**Bed operations** shows, for the whole hospital: **Occupancy**, **Turnaround today** (beds made ready, average time from vacated to ready, longest), **Beds to clean**, **Waiting for a bed** (admission requests), **Transfers waiting** and **Reservations about to expire** (an expired one shows "expired"). It updates every 30 seconds.

## Bed setup: ask for a ward or a bed to be added or changed

Open **Bed setup** (menu "Wards and beds"). Nothing you do here changes a ward or a bed at once. Every change is a request that the medical superintendent decides on the **Approvals** screen. See [Approvals](../approvals.md).

The screen lists the wards with their beds. The card **Waiting for approval** lists each change already asked for, with a link **Read** to the request. A ward or bed with a change waiting shows **Waiting for approval**, and its buttons are hidden: only one change can wait for each ward or bed.

What you can ask for:

| Button | What it asks for |
|---|---|
| **Add a ward** | A new ward or ICU (fields: Ward code, Ward name, Kind, Department). Add its beds afterwards, once it is approved. |
| **Rename** | A new ward name (field: New ward name). |
| **Add beds** | Up to 50 beds of one class in one request (fields: Bed class, Bed codes, separated by spaces, commas or new lines). A bed code is unique in the whole hospital. |
| **Change class** (on a bed) | A new class for the bed (field: New bed class). Only while the bed is vacant or blocked. A patient already in the bed keeps the class the stay started with. |
| **Deactivate** / **Reactivate** (on a bed) | Take a bed out of use, or bring it back. Only while the bed is vacant or blocked. A bed of an inactive ward cannot be reactivated. |
| **Deactivate ward** / **Reactivate ward** | Allowed to ask only when every bed of the ward is inactive. |

In each box you may write a **Note for the approver (optional)**, then select **Send for approval**. The screen says "Sent for approval: The change is waiting for the medical superintendent." Watch the request under **Waiting for approval**. If the superintendent rejects it, read their note and, if the change is still needed, ask again with the current values. If another change to the same ward or bed was approved after you wrote yours, the system says it is outdated: ask again.

## The Census: what was counted at midnight

Every night at midnight the system counts the occupied beds and charges each admitted patient a **bed-day** for the class of the bed they are in. You do nothing for this. Open **Census** (menu "Wards and beds") to read it.

- The list gives each day with its **Status** (**Done**, **Running**, **Failed**), **Version**, **Beds occupied**, **Bed-days** and **Waiting for a price**. A day the system missed shows in red as **Overdue: not run**: tell IT.
- Open a day. **Counts by ward** gives Occupied, Vacant, Reserved, To clean, Cleaning and Blocked as they were at midnight. **Patients counted** lists each IP number (select it to open the admission), patient, UHID, ward, bed and class.
- You see no amounts. A patient whose room has no price yet shows no charge: the billing executive prices it from **Charge exceptions**.
- A patient who was moved from one bed to another is counted in the bed they held at midnight. A patient who came and left between two midnights is not counted.
- The census is run again by the billing head after a correction (for example a wrong bed start time). Then you may see **Replaced by version N** on a day. The newer version is the one to read.

## Discharges (read only)

Under "Wards and beds" open **Discharges**: the patients advised for discharge and those who left today, updated every 60 seconds. The segments are **Advised, not left**, **Left today** and **All**; the boxes **Ward** and **Department** narrow the list. Each row shows **Patient**, **Where**, **Consultant**, **Advised**, **Expected departure** and the **Steps** (**Summary signed**, **Nursing clearance**, **Pharmacy clearance**, **Final bill**, **Settled or credit approved**, **Gate pass**, **Left**). Use it to know which beds will be free soon: a patient with a gate pass is about to leave, and the bed goes to cleaning when the ward nurse records **Patient left**. You cannot change anything here, and the rows give you no chart or bill link (only **Open discharge**, which has the card **Feedback**; see [Feedback and complaints](#feedback-and-complaints)). Nothing is sent to you: the bed appears on the **Bed board** once housekeeping has marked it ready.

## Feedback and complaints

**Feedback slip and Paper feedback form (a stay).** After a patient is discharged (including LAMA or referred out) the card **Feedback** appears on the discharge page for up to 7 days; select **Feedback slip** to print a slip with a QR code, or **Paper feedback form** to enter a form the patient filled in. No slip is made after a death or an absconding. It is the same card as at OPD, with the stay's questions (**Doctor's care**, **Nursing care**, **Food**, **Cleanliness**, **Billing and discharge**). See [Feedback and complaints](../feedback-and-complaints.md).

Under "Wards and beds" **Discharges**, the segment **Left today** lists the patients who left today; on a patient's row select **Open discharge** to reach the card **Feedback**. That board shows today's discharges only, so print the slip on the day the patient leaves. A stay that ended on an earlier day is not on the board, so a slip or a paper form for it cannot be reached from here (a known gap, listed in the handover's open decisions).

**Record a complaint.** When a patient, a relative or a visitor makes a complaint to you in person, by phone, by letter or by email, select your name at the top right and choose **Record a complaint**. Choose the **Department** the complaint is about, the **Kind of complaint**, how it was **Received**, write **The complaint** in their words (10 to 2000 characters), tick **The complainant wants to be contacted** if they asked for a reply, and select **Record complaint**. The head of that department is told at once and has 7 days to reply. Type the **Patient UHID** only if the complaint is about one patient; you never see the patient's name afterwards. Do not promise an outcome. The steps are in [Feedback and complaints](../feedback-and-complaints.md).

**Hand-offs.** The patient or a relative gives you the form or the complaint; the head of the department replies and closes it, and the quality team can move it or withdraw it. You do not see the reply.

## Messages you may see

| Message | What to do |
|---|---|
| No patient is waiting for admission. | Nothing to do. |
| This request was changed on another screen just now. It has been read again: check it, then try again. | Read the request again, then repeat if still needed. |
| This request was already handled (admitted or cancelled). It has been read again. | Someone already recorded it, or the doctor cancelled it. Nothing more to do. |
| An admission cannot be started for this request (it was handled, or the patient's record was merged). | Check the request, and open the surviving record if it was merged. |
| This patient, or this request, already has an admission in progress. | Open that admission. |
| A general consent must be recorded before a bed is allotted. | Record the consent on the **General consent** card. |
| A consent is already recorded. Void it first if it is wrong. | Select **Void consent** and record the right one. |
| The deposit is short. The cashier takes the deposit, or ask for a waiver. | Send the family to the cashier, or select **Ask for a deposit waiver**. |
| A waiver cannot be asked for here: it is for a cash admission, not an emergency, that is short of its deposit. | The deposit is met, not needed, or a waiver is already waiting or approved. |
| That bed is no longer available. The board has been read again: choose another bed. | Someone took or blocked it. Choose another bed. |
| This bed is of a different class than was asked for. Say why it is being used. | Write the reason. |
| That bed cannot be changed that way now. The board has been read again. | The bed's state changed. Choose again. |
| That reservation has already ended. It has been read again. | Nothing to release. |
| The admission moved on while you were on this screen. It has been read again. | Check the new status. |
| This patient already has a transfer waiting. | Open **Transfers**. |
| The transfer changed while you were on this screen. It has been read again. | Check the row again. |
| A wristband was printed before. Say why it is printed again. | Write the reason, then reprint. |
| Say why the request is cancelled (at least 3 characters) | Write the reason, then confirm again. |
| Check the form: something was refused. | Check the fields and try again. |
| This is not there any more, or not in your ward. It has been read again. | Go back to the list. |
| You do not have access to do this. Ask IT if you need it. | Ask IT to give your login the Admission desk role. |
| A change to this is already waiting for approval. Wait for it to be decided, or ask the approver to reject it. | Wait, or ask the medical superintendent to decide it. |
| Only a vacant or blocked bed can be changed. Wait until the bed is free. | Ask again once the bed is free. |
| These bed codes are already used in the hospital: (code). Bed codes are unique across all wards. | Choose other codes. |
| A ward or unit with this code already exists. Codes are unique in the hospital: choose another. | Choose another ward code. |
| Another change was approved after this was written. The list has been read again: check it, then write the change again. | Read the screen again, then ask again. |
| Nothing would change: the values are the same as now. | Nothing to ask. |
| Deactivate every bed of the ward first. | Ask to deactivate the ward's beds, then the ward. |
| That ward is not active. | Ask to reactivate the ward first. |
| There is no census for that day. Go back to the list. | The day was not counted: tell IT. |

## Not in the system yet

The deposit rules (the billing executive asks for them), the amounts of the bed-day charges (you see counts only), services other than the room in an estimate, insurance pre-authorisation (the billing desk records it; you only choose the payer), scanned consent forms, and the other ways a stay ends (LAMA, death, referral out, absconding) are planned for later. A planned discharge is built: you can read it on **Discharges**. Keep doing them as the hospital does today. Feedback by SMS or email link (the slip and the paper form are the only ways), the patient page in Hindi, and a way to choose a visit or stay when you record a complaint.
