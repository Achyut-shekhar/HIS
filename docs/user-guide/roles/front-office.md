> For front office and registration counter staff (role "Front office (registration)"). Describes the system as of 2026-12-24.

# Front office guide

Your job in the system: find patients who already have a record, register new patients and give them a UHID, correct a patient's details when they are wrong, book appointments and phone patients the day before, check an appointment in, start each patient's OPD visit, print the token, and keep an eye on the doctors' queues. Logging in, passwords and logging out are in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the first person a patient meets. You find the patient's record or make a new one, start the OPD visit, give the token and watch the doctors' queues. The hospital's workflows document calls this Front office and OPD steps 1 to 4 (appointments and reminders, find or register the patient, choose the visit type, token and queue). The cashier shares step 3 with you when a cash patient pays.
- **You are responsible for:**
  - Printing the **Feedback slip** (or entering the **Paper feedback form**) for a completed visit, and recording a complaint made to you.
  - Searching before you register, so no patient gets two UHIDs.
  - Registering new patients correctly and reading the UHID back to them.
  - Correcting wrong registration details, with a reason.
  - Starting each visit with the right department, doctor, visit type, consultation and payer, and printing the token when the patient has one.
  - Cancelling a visit that has no fee paid and has not been called in, with a reason.
  - Closing earlier days' visits whose patient was never seen, the next morning.
  - Watching the OPD queues, and telling a supervisor when one doctor's queue grows long.
  - Planning from **Follow-ups** and starting visits from **Referrals**.
  - Booking appointments in the slots the doctors offer, by phone or at the counter, and giving the patient the appointment slip.
  - Phoning tomorrow's patients from **Reminder calls** and recording who was reached.
  - Checking in a patient who comes for an appointment, on the day, and phoning the patients under **To rebook** when a doctor's slot goes away.
- **Your day:**
  - *Start of the day:* Log in. Open **OPD queues** to see the day's state.
  - *During the day:* Search for each patient, then register them if they are new. Start the visit and print the token, or send a cash patient with a fee to the cashier. Check **Follow-ups** for the day. Check in patients who come with an appointment. When a patient arrives with a referral, start the visit from **Referrals**. Correct details or cancel a visit when needed.
  - *End of the day:* Open **Reminder calls** and phone tomorrow's patients. Look at **To rebook**. Log out. A visit's day ends at midnight.
  - *Next morning:* Open **Visits left open**. Close as not seen each visit whose patient was never seen, with a reason.
- **Who you work with:**
  - *Work comes to you from:* patients at the counter and callers by phone; the OPD coordinator (the doctors' sessions and days off that decide which slots you can book, and the appointments left to rebook when a doctor's slot goes away); the Doctor (follow-up dates and referrals show on **Follow-ups** and **Referrals**); the Emergency doctor (a **To OPD** disposition makes a referral on **Referrals**); the Emergency desk (an unknown patient who must be identified, from the patient's page); the Medical records officer (their decision on a merge you proposed). A follow-up date or referral shows on **Follow-ups** and **Referrals** with a **Book** link.
  - *Your work goes to:* the Doctor (a patient you check in with an appointment joins the doctor's queue, and the doctor sees booked patients under **My appointments**); the OPD coordinator (they read the bookings and reminder results; ask them to change a doctor's day); the Medical records officer (the merges and reversals you propose, which they approve); the Emergency desk and the Emergency doctor (an unknown emergency patient you identify gets a name and keeps the same UHID; a merged emergency record's history joins the person's own); the Cashier (a cash patient with a fee goes to pay and gets the token there); the OPD nurse and the Doctor (a patient with a token joins the doctor's queue, where the nurse records the vitals); the Billing executive (a consultation with no price is followed up by billing, and a paid fee on a visit you close as not seen is refunded by billing).
- **Approvals:** You can **propose** a patient merge and the reversal of a merge. You never approve one: the medical records officer does. You never see or type a price.
- **What the system records under your name:** Every search and every patient record you open; each registration ("Registered on (date) by (name)"); your decision on each possible match, with the reason; each correction, with the reason; each visit you create, cancel or close as not seen, with the reason; each merge or reversal you propose, with the reason and the warnings you ticked. Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - Search before you register, even if the patient says they are new.
  - Pick an existing record only when two facts agree. If you are unsure, register as new and tell the supervisor.
  - Give the reason for every "Different person" decision, correction, cancellation and "not seen" closing.
  - Read the UHID back to the patient after registering.
  - A child under 18 needs a parent or guardian on the record. A newborn needs a date of birth.
  - Never take money or promise a price: the cashier collects, and the price comes from the price list.
  - Propose a merge only when two records are one person, and tick a warning only after you checked it. Never merge people to "clean up" the register.
  - Do not try to look up clinical information: allergies, vitals and notes are for clinical staff.
- **Outside the system today:** Scanning the whole register for duplicates (you are warned only when you register someone, and you find the rest by search); the reminder SMS (the reminder is a call you make); searching by ABHA, or recording it (step 2); sending the token by SMS (step 4). Keep doing these as the hospital does today.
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

- **Menu:** Home; and under "Front office": **Find a patient**, **Register a patient**, **OPD queues**, **Visits left open**, **Follow-ups**, **Referrals**, **Merge history**, **Appointments**, **Reminder calls**, **To rebook**; and under "OPD": **Doctor schedules** (read only).
- **Home tiles:** "Find a patient" (By UHID, mobile number, old hospital number, or name and age.), "Register a patient" (Check for an existing record first, then issue a UHID.) "OPD queues" (Every doctor's queue today: waiting, with the doctor, finished.), "Visits left open" (Visits from earlier days still open: close the ones whose patient was never seen.), "Follow-ups" (Patients a doctor asked to come back: who, which doctor, and whether they have a visit.) "Referrals" (Patients referred to another department: Start visit opens the form filled in.) "Merge history" (Every merge of two patient records: who proposed and approved it, and reverse a wrong one.), "Appointments" (Book a doctor's slot, see the day's slots and who is booked, check a patient in, reschedule or cancel.), "Reminder calls" (Tomorrow's booked appointments with the number to call: record who was reached.) and "To rebook" (Booked appointments whose slot the doctor no longer offers: phone the patient and reschedule.).
- **On a patient's record:** the **New OPD visit** button, the **Visits** card, the **Appointments** card and the card **Merge records**. On the record of an unknown emergency patient, the **Identify patient** card (see [Identify an unknown patient](#identify-an-unknown-patient)).
- **The search box at the top of every screen:** "Find a patient: UHID, mobile, or name + age". Press **Alt+S** to jump to it.

The screens are built for the keyboard. Each one shows its keys, for example "Enter: next field. Ctrl+Enter: register. Esc: back to search."

| Keys | What they do |
|---|---|
| Alt+S | Jump to the patient search box |
| Alt+N | Start a new registration (from anywhere) |
| Enter (on a form) | Next field |
| Ctrl+Enter | Register, save, or create the visit |
| Esc | Back, or clear |
| Alt+M | Tick "No mobile" on the registration form |
| F, M or O | Choose the sex on the registration form |
| E | Correct details, on a patient's record |

## Always search before you register

A patient who gets two UHIDs has their history split in two. Search first, every time, even if the patient says they are new.

## Find a patient

1. Type in the search box at the top (Alt+S), or open **Find a patient** from the menu.
2. Type one of these:

   | To search by | Type | Example |
   |---|---|---|
   | UHID | The 11 digits from the card (spaces or dashes are fine) | 1234 5678 901 |
   | Mobile number | 10 digits starting with 6, 7, 8 or 9 (+91 or 0 in front is fine) | 98765 43210 |
   | Old hospital number | # and the number from an old card | #OPD/2019/4471 |
   | Name and age | The name, then the age, and optionally m, f or o for the sex | asha rao 34 f |

   Under the box, a line shows how the system read what you typed (for example the name, the age and "any sex"). Check it before you search.
3. Press **Enter** to search.
4. The list shows each patient found: number, name, age and sex, relative, the last 4 digits of the mobile, place, and UHID.
5. Press **Down** to move into the list, then **Enter** to open a patient, or press the row's number (1 to 9). Press **Esc** to clear the box.

Things to know:

- **A name needs an age.** "asha rao" alone is refused: "Add the age, e.g. laxmi devi 40". The age can be approximate: the search finds patients up to 2 years older or younger (a little more for older patients).
- **Aadhaar is not used.** A 12-digit number is refused: "Aadhaar is not used to find patients".
- **Only part of the mobile is shown** in the list, to protect the patient's privacy.
- **"More than 20 found: add the sex or the date of birth"**: narrow the search.
- **"Not found. Check the spelling, try the mobile, or press Alt+N to register (details carried over)."**: try another way first (mobile, old card). If the patient really is new, press **Alt+N**: what you typed is carried over to the registration form.
- **A record that says "Merged into" another UHID** was a duplicate or a temporary record. Open the surviving record instead. A hit marked "Found by merged UHID (number)" is the surviving record: you typed a UHID that was merged, and the system took you to the record it was merged into.
- **Searches are counted and recorded.** Every search, and every patient record you open, is recorded with your name. If you make a very large number of searches in a short time, the system stops you for a while: "Too many lookups in a short time. Wait N minutes, or ask your supervisor." (The limit is 120 searches in 15 minutes and 2,000 a day per person; a registration counts as one.)

<!-- screenshot: Find a patient with a name-and-age search and its results -->

## Register a patient

Search first (see above). Then:

1. Press **Alt+N**, or open **Register a patient** from the menu or Home. The "Register a patient" form opens, with anything you searched for already filled in.
2. Fill in the form. **Enter** moves to the next field.

   | Field | What to enter |
   |---|---|
   | Full name | As the patient spells it. English letters only. Leave out titles such as Mr or Smt. At least one full word, not only initials. |
   | Sex | Female (F), Male (M) or Other (O). Press F, M or O. |
   | Age or date of birth | An age such as 34, 8m (months), 15d (days) or 1y6m, or a date of birth such as 12/05/1990. A line below shows how it was read, for example "34 years · born about ... (estimated)". Use a four-digit year. |
   | Mobile | 10 digits. If the patient has no mobile, tick **No mobile (Alt+M)**. |
   | Relation | None, Father, Mother, Husband, Wife or Guardian. |
   | Relative's name | The father's, mother's, husband's, wife's or guardian's name. A line shows how it will read, for example "Shows as: ..." |
   | Relative's phone | Optional 10-digit mobile number for the relative or emergency contact. |
   | Email | Optional email address for the patient. |
   | PIN code | 6 digits. |
   | Address line | House, street, area. |
   | City or village | |
   | Old hospital number | From an old card, if the patient has one. |

3. Press **Ctrl+Enter**, or select **Register (Ctrl+Enter)**.
4. The system checks for an existing record (see [When the system finds a possible match](#when-the-system-finds-a-possible-match)).
5. If there is no match, the patient's record opens with a green **"Registered"** and the new UHID in large print: "Read the UHID back to the patient."
6. Read the UHID to the patient. Press **Alt+N** for the next registration, or **Alt+S** to search.

Rules the form enforces, and why:

- **A child needs a parent or guardian.** A patient under 18 must have Father, Mother or Guardian as the relation, so the record shows who is responsible.
- **A newborn needs a date of birth.** An age of 0 is not enough: "For a newborn, enter the date of birth".
- **No date of birth in the future, and no age over 120** ("Check the date of birth: the age would be over 120 years").
- **Mobile, or tick No mobile.** "Enter a mobile number or tick 'No mobile'". This makes sure an empty mobile is a decision, not something forgotten.
- **An old hospital number is registered only once.** It can never be used for a second patient.

If the network fails while you register:

- **"Not sure this was saved"** with "Retry will not create a second patient.": select **Retry**. It is safe; the system will not make a second record.
- **"Your earlier attempt was already saved"**: select **Open it** to see the patient, or **Start a new registration (Alt+N)**.

<!-- screenshot: the Registered screen with the large UHID -->

## When the system finds a possible match

Before it issues a UHID, the system looks for patients who may be the same person. If it finds any, a box opens: **"This patient may already be registered"** (or **"This old hospital number is already registered"**).

The box says: "Pick an existing record only when two facts agree: the name and the age or date of birth, or the father's or husband's name, or the card. If you are still unsure, register as new and tell the supervisor."

Each possible match is a card with a badge:

- **Same old number** (red): the old hospital number you typed already belongs to this patient. It can never be registered again. Select **Open this patient (Enter)**, or **Remove the old number from the form** and tell the supervisor.
- **Likely the same** (orange): you must decide. The card compares what you typed ("Typed now") with the record ("Registered"): Same, Differs or Not recorded. It says why it is listed, and suggests a question to ask, such as "Ask: father's or husband's name?" or "Ask: date of birth?".
  - If it is the same person: select **Open this patient: same person (Enter)**. No new record is made.
  - If not: select **Different person (N)**, then choose why, under "Different person, because (press 1-5)":
    1. Father's or husband's name is different
    2. Date of birth is different
    3. A family member (shares the phone or address)
    4. A twin
    5. Other reason (write a note) (write at least 3 characters in **Note**)
  - Changed your mind? Select **Undo the decision**.
- **Possible** (grey), under "Also similar (no decision needed)": select **Open** to look, if you want.

When every "Likely the same" card is decided, and there is no "Same old number" card, **Register as new patient** becomes available. Select it to issue the UHID. **Back to the form (Esc)** returns to the form without registering; the form then shows "Possible matches were found. Review them before registering." with **Review matches**.

Your decisions and reasons are recorded with your name.

<!-- screenshot: the possible-match box with one Likely the same card -->

## A patient's record

Open a patient from the search. The record shows:

- **The banner:** name, UHID (with **Copy**), age and sex, relative, and no allergy information. Allergies, vitals and consultation notes are shown only to doctors and OPD nurses, so you never see them on any screen; the banner and the visit page say nothing about them.
- **Registration details:** Mobile (or "No mobile"), Address (or "Not recorded"), Old hospital number, and "Registered on (date) by (name)".
- **New OPD visit**, beside **Correct details (E)**: starts a visit (see [Start an OPD visit](#start-an-opd-visit)).
- **Visits:** the patient's OPD visits of the last 90 days, newest first: Date, Department, Doctor, Visit type, Token and Status. Select a date to open that visit. "No OPD visit in the last 90 days." if there is none.
- **Appointments:** the patient's appointments from the last 90 days and the future: Date (select it to open the appointment), Time, Doctor, Booked as and Status. "No appointment, upcoming or in the last 90 days." if there is none.

If the record says "This record was merged into UHID (number) on (date). It takes no new work: open the surviving record.", it was a duplicate or a temporary record: use the surviving record. A merged record has no **New OPD visit** button and no **Correct details**. The surviving record has the card **Merged records**, and its **Visits** card includes the merged records' visits, each with "from UHID (number)". If two records of one person are both active, see [Merge two records of one person](#merge-two-records-of-one-person).

## Identify an unknown patient

An emergency patient nobody could name is registered as an **Unknown patient** (the record is named, for example, "Unknown male, about 35", with an **Unknown patient** badge in the banner). When the family or the police say who the patient is, you can identify them from the patient's record. The card **Identify patient** appears on that record only while the patient is unknown. An unknown patient never appears as a possible match when you register someone new.

1. Open the unknown patient's record (search for the name or UHID the emergency desk gave you).
2. On the **Identify patient** card, search first: type the UHID, mobile number, or name and age in **Search for an existing record**. The person may already have a UHID.
3. **If the person has a record already:** choose that record from the list. The card says "The patient has a record already" and "The existing UHID is noted on the case; the desk then proposes merging the temporary record into it, and a second person approves." Select **Note this UHID on the case**. The existing UHID is saved on the patient's open emergency case, and the card says "...is noted on the case. Propose the merge from the case page; a second person approves it." The emergency desk (or you, from the person's record: [Merge two records of one person](#merge-two-records-of-one-person)) then proposes the merge.
4. **If nothing is found:** select **Nothing found: no other record**. The card "No other record: enter who the patient is" shows the registration form (name, age or date of birth, sex, mobile, relative, address). Fill it in and select **Identify patient**. If the system finds a record that looks like the same person it refuses and tells you to choose "Has a record already" and enter that UHID.
5. The card says **Saved**. For a new identity: "The patient is identified. The record keeps its UHID and is no longer marked Unknown." The earlier values stay in the record's history.

A patient can be identified only once. Do not guess: identify a patient only when you are sure. The sex must become Female, Male or Other.

## Correct a patient's details

1. Open the patient's record.
2. Select **Correct details (E)**, or press **E**.
3. On "Correct registration details", change what is wrong. (The old hospital number is not on this form.)
4. Choose the **Reason for the change**:
   - Spelling correction
   - Typed wrongly at registration
   - Corrected from a document
   - Name changed (for example after marriage)
   - New contact details
   - Other (write a note)
5. If the reason is Other, write a **Note** of at least 3 characters.
6. Select **Save (Ctrl+Enter)**.

Every correction is recorded with the reason and your name.

If someone else changed the same patient while you were typing, you see "Someone else changed this patient; your changes were not saved." Select **Reload (your typing is kept)**. A table "Compare, then save again" shows anything you both changed ("Changed by both of you: yours will replace theirs"), with "Theirs (saved now)" and "Yours". Check it, then save again.

A merged record cannot be changed: "This record was merged and cannot be changed. Open the surviving record."

## Merge two records of one person

A person can have two records: registered twice at two counters, or an unknown emergency patient whose real UHID is found later. You **propose** the merge; the medical records officer, a different person, **approves** it. Nothing changes until then. The word "merge" and the others used here are in the [glossary](../README.md#glossary).

1. Open one of the two records from **Find a patient**. On the card **Merge records**, select **Merge records**. (The card says "If this person has another record (a duplicate, or a temporary emergency record), merge the two into one." It shows only on a record that is not merged yet, and only to a login that may propose merges.)
2. In **Search for the other record** type a UHID, mobile number, or name and age, and choose the other record from the list. A UHID that was merged earlier takes you to the record it was merged into.
3. The table **The two records** shows them side by side in the columns "Record that stays" and "Record merged into it", with Name, UHID, Sex, Age, Mobile, Identifiers, Record type ("Unknown patient" or "Known patient"), Visits, Emergency cases and Allergies. Compare them carefully: this is the check that matters.
4. **Which record stays** shows which record is kept ("The other record is kept, read-only, and points to this one."). The system suggests the known record, and if both are alike the older registration. Change it if the other should stay: the preview is read again.
5. Read **Clashes**:
   - A red alert **Cannot merge yet** is a **blocking clash**, with what to do about it, for example "Both records have a visit with the same doctor on the same day. Cancel one of the visits first." **Propose merge** stays off, with "Resolve the red lines first.", until nothing blocks.
   - A warning (a different sex, birth dates more than 5 years apart, an earlier "not the same person" decision, or a recent visit on a known patient's record) has a box: tick "I checked this." only after you really checked.
6. Write the **Reason** ("Why these two records are the same person.", at least 3 characters).
7. Select **Propose merge**. The page says **Merge proposed** for a moment, then the form closes, and both records then show "A merge is waiting for approval." until it is decided. Nothing more can be proposed for either record meanwhile. See the result in **My requests**.

If you are told "A record changed after this was prepared. Choose the two records again to see them as they are now." (or the other refusals in the table below), select **Read the records again** and look again: someone changed a record, or another merge was proposed.

### What you see after a merge

- **On the record that stayed:** the card **Merged records** lists each merged UHID with "Merged on (date): (reason)". Its **Visits** card shows the visits of both records, each visit from a merged record with a small "from UHID (number)" under its date. The **Open the merge** link (when your login may read the history) opens the merge. Searching by a merged record's UHID finds the surviving record, marked "Found by merged UHID (number)".
- **On the merged record:** a red banner "This record was merged into UHID (number) on (date). It takes no new work: open the surviving record." It has no **New OPD visit**, no **Correct details** and no **Merge records** card. A visit or emergency case already open on it is finished as usual.
- **Merge history** (menu, group "Front office"): every merge, who proposed it and who approved it, and the reason. If a merge was wrong, open it and propose its reversal: see [Reverse a merge](medical-records-officer.md#reverse-a-merge); the medical records officer approves.


## Start an OPD visit

Find the patient first (register them if they are new). Then:

1. Open the patient's record and select **New OPD visit**. The "New OPD visit" page opens, with the patient's banner at the top.
2. Fill in the form from top to bottom. **Enter** moves to the next field.

   | Field | What to choose |
   |---|---|
   | Department | The department the patient is to see. Only departments with a consultation service are listed. |
   | Doctor | The doctor, from the department's own doctors. "Only doctors who can see patients now are listed": a doctor who is suspended or has left, has no working login, does not hold the doctor role or has no current verified medical registration is not in the list. Until you choose the department it says "Choose the department first". |
   | Visit type | **New** or **Follow-up**. If the patient came to this department in the last 90 days, the form shows "Last visit to this department: (date)" to help you decide. |
   | Consultation | The consultation service, for example a new-patient consultation, a follow-up consultation or a free follow-up. |
   | Payer | **Cash**, or **Panel** for a corporate, insurer, TPA or government scheme. |
   | Panel name | Only for Panel: the patient's panel. |
   | Panel reference | Only for Panel: the policy or authorisation number, up to 40 characters. |

   When a department has only one doctor, one consultation or one panel, it is chosen for you.
3. Press **Ctrl+Enter**, or select **Create visit (Ctrl+Enter)**. **Back to the patient** leaves without making a visit.
4. The visit page opens with a box **"Visit created"** that tells you what happens next:
   - **"Token N. Print the token and send the patient to (doctor)."** A panel patient, or a consultation without a fee, gets the token at once. Select **Print token** and give the slip to the patient.
   - **"Send the patient to the cashier to pay the consultation fee. The token is given there."** A cash patient with a fee pays first; the cashier prints the receipt and the token.

You never see or type a price. The system works out the fee from the price list (the panel's, or Cash) and the doctor, and the cashier sees the amount. If the price list has no price for the consultation, the visit still goes ahead: the patient gets the token at once, and billing follows up the missing price.

Rules the system enforces, and why:

- **One visit per patient, doctor and day.** A second visit with the same doctor on the same day is refused: "This patient already has a visit with this doctor today. Open it instead of making a second one." Select **Open the visit**. A cancelled visit does not count, so you can make a new one after cancelling.
- **Only a doctor who may see patients.** If the doctor stopped being eligible after you opened the form, you see "This doctor cannot see patients now: the doctor (why). Choose another doctor, or ask HR or IT." The doctor list is read again.
- **A panel visit needs the panel's reference number** ("Enter the panel's reference number"), so billing can claim from the panel.
- **The day is the hospital's day** (India time): a visit made just after midnight belongs to the new day, and tokens start again from 1 for each doctor every day.

If the network fails while you save: **"Not sure this was saved"** with "Retry will not create a second visit." Select **Retry**. It is safe. If you see "Your earlier attempt was already saved.", select **Open the visit**.

<!-- screenshot: the New OPD visit form with Department, Doctor, Visit type, Consultation and Payer filled in -->

## The visit page

Open a visit from the patient's **Visits** card (select the date). The "OPD visit" page shows:

- the patient (name, UHID, age and sex);
- the status, the **Visit no.** and the date;
- Department, Doctor, Visit type, Consultation, Payer ("Cash", or "Panel: (name) (reference ...)") and **Token** (the number, or "Not given yet");
- **Fee:** what is happening with the fee. You see the words, never the amount:

  | Fee | What it means |
  |---|---|
  | Due at the cashier | A cash patient who has not paid yet. Send them to the cashier. |
  | Paid | The cashier took the fee and gave the token. |
  | Billed to the panel | A panel visit: the patient pays nothing at the counter. |
  | No fee | The consultation costs nothing (for example a free follow-up). |
  | No price set for this consultation: the token was issued, and billing follows it up | The price list had no price. The patient is seen anyway. |
  | Cancelled: no fee to collect | The visit was cancelled. Nothing is collected for it. |

- **Outcome:** once the patient is **With the doctor** or the visit is **Finished**, the doctor's outcome in words: "No follow-up needed", "Follow-up on 23 Dec 2026", or "Referred to Cardiology (Dr Name)". You never see the referral's reason, an admission's diagnosis or the doctor's notes: they are clinical. "No outcome recorded yet." means the doctor has not saved one.
- **Times:** Created, Token given, Called in, Finished (or Cancelled, with "Why it was cancelled").
- **Token slip:** a preview of the slip, when there is a token. Before that: "No token yet: the fee is due at the cashier, who gives the token." A cancelled visit shows its old token number with "(cancelled)", and no slip.

What the statuses mean:

| Status | What it means |
|---|---|
| Fee due | Created; the cash fee is not paid yet, so there is no token. |
| Waiting | Has a token; waiting for the doctor. |
| With the doctor | The doctor called the patient in. |
| Finished | The doctor finished the visit. |
| Cancelled | Cancelled before any fee was paid and before the doctor called the patient in. |
| Not seen | An earlier day's visit whose patient was never seen, closed by the front office (see [Visits left open](#visits-left-open)). |

A visit's day ends at midnight. From then on its status has a second tag beside it: **Closed** (Finished, Cancelled or Not seen) or **Left open** (Fee due, Waiting or With the doctor, still not finished). A **Not seen** visit shows "Closed as not seen", "Closed by" and "Why it was closed as not seen" in the Times box. The same tags show in the patient's **Visits** card. An earlier day's waiting patient cannot be called in, and an earlier day's fee cannot be collected: the patient starts a new visit today.

## Print the token

1. On the visit page, select **Print token**. (The button appears only once the visit has a token, and not on a cancelled visit.)
2. The browser's print box opens, showing only the slip. Choose the slip printer and print.
3. Give the slip to the patient.

The slip shows: "OPD token", the token number in large print, Doctor, Department, Patient, UHID, Date and time, Visit no., and "Please wait to be called. Keep this slip." You can print it again at any time from the visit page; it is the same token.

For a cash patient, the cashier prints the token with the receipt.

<!-- screenshot: the printed token slip -->

## Cancel a visit

You can cancel a visit as long as no fee has been paid for it and the doctor has not called the patient in:

- status **Fee due**: for example the patient leaves before paying, or the visit was made for the wrong doctor;
- status **Waiting**, when the fee is "Billed to the panel", "No fee" or "No price set ...": for example a panel visit booked to the wrong doctor.

1. Open the visit and select **Cancel visit**.
2. "Cancel this visit?" says what happens: "The visit to (doctor) is cancelled and no fee is taken.", or for a visit with a token "The visit to (doctor) is cancelled and token N leaves the doctor's queue." Write **Why is it cancelled?** (at least 3 characters).
3. Select **Cancel visit**. **Keep the visit** closes the box without cancelling.

The visit shows **Cancelled** with your reason, and its fee "Cancelled: no fee to collect". A cancelled visit's token leaves the doctor's queue and can no longer be printed: if the patient has the slip, take it back. To see the right doctor, make a new visit.

The button is not shown, and the visit cannot be cancelled in the system yet, once the fee is paid (a receipt exists) or once the doctor has called the patient in (**With the doctor** or **Finished**): tell your supervisor. The system cannot cancel a paid visit. If the patient will not be seen, the visit is closed as not seen the next day (see [Visits left open](#visits-left-open)), and billing refunds the fee.

If the visit changed on another screen meanwhile (for example the cashier just took the fee), you see "This visit has moved on (for example it was paid, cancelled or called in on another screen). It has been read again." Check the visit before you do anything else.

## OPD queues

Open **OPD queues** from the menu or Home. It shows today's queues of every doctor who has a visit with a token today, one row per doctor:

| Column | What it shows |
|---|---|
| Doctor, Department | Whose queue it is |
| Waiting | Patients with a token who have not been called in yet |
| With the doctor | Patients called in and not yet finished |
| Finished | Visits the doctor finished today |
| Longest wait now | How long the patient who has waited longest has been waiting (for example "42 min" or "1 h 15 min") |
| Appointments booked, Appointments checked in | Today's booked appointments for that doctor, and how many of those patients have been checked in |

The last row, "All doctors", adds up the counts. The list updates every 15 seconds; you do not need to reload. Patients whose fee is still due are not in any queue until they pay.

Use it to answer "how long will it be?", and to tell a supervisor when one doctor's queue grows long.

<!-- screenshot: OPD queues with three doctors -->

## Visits left open

A visit ends with its day (midnight). Open **Visits left open** from the menu or Home the next morning: it lists visits of earlier days that are still Fee due, Waiting or With the doctor, oldest day first, with **Day**, **Token**, **Patient** (name and UHID), **Doctor**, **Department**, **Status** and **Fee paid** (Yes or No). It shows no clinical information. "No visits were left open." means nothing is waiting. **Show more** reads the next page.

- **Fee due or Waiting** (the patient was never seen): select **Close as not seen**. "Close this visit as not seen?" says who was not seen and that the visit cannot be reopened. Write **Why is it closed as not seen?** (at least 3 characters), then select **Close as not seen**. **Keep it open** closes the box with nothing done. An unpaid consultation fee is cancelled with the visit. If the fee was paid, the box says "The consultation fee was paid. It is not refunded now: the refund is done in the refund step." The receipt stays. Tell the billing desk: a billing executive proposes a refund (reason "Patient was not seen"), a billing head approves it, and the cashier pays it out. You do not do any of that. Only front office staff who hold this permission see the button; ask IT if it is missing.
- **With the doctor**: the row says "Doctor to finish". The doctor finishes it from their queue; you do not close it.

If the visit changed meanwhile you see "This visit has moved on ..." and the list is read again.

When some visits are left open, **OPD queues** shows a line "Visits from earlier days are still open." with the link **Open Visits left open**.

<!-- screenshot: Visits left open with three rows -->

## Follow-ups

Open **Follow-ups** from the menu or Home. It lists the patients a doctor asked to come back on a date:

1. The **Date** is today by default. Choose another date, or select **Today** to return to today.
2. Read the list: **Patient** (select the name to open the record), **UHID**, **Department**, **Doctor**, and **Visit on this date** ("Has a visit" when the patient already has a visit that day, "No visit yet" when not).
3. When the patient comes, start the visit as usual from their record (**New OPD visit**, choosing **Follow-up** as the visit type). The fee rule is the price list's, as for any visit.

"No follow-up is due on (date)." means nobody was asked to come back that day. The column **Appointment** shows "Booked (time) on (date)" (a link) when the patient already has an appointment; otherwise select **Book** (shown only when the patient has no visit that day), see [Book from Follow-ups and Referrals](#book-from-follow-ups-and-referrals).

## Referrals

Open **Referrals** from the menu or Home. It lists patients a doctor referred to another department who do not have a visit there yet: **Patient**, **UHID**, **Referred to** (department), **Doctor** ("Any doctor" when the referring doctor named none), **Referred by**, **Referred on**.

1. Select **Start visit** on the patient's row. **New OPD visit** opens with the department (and doctor) filled in, and the note "This visit is made from a referral: the department and doctor are filled in from it."
2. Choose the visit type, the consultation and the payer, then create the visit as in [Start an OPD visit](#start-an-opd-visit). The visit is priced like any other.
3. The referral leaves the list: it is now linked to the new visit. A patient referred twice appears twice, once per referral.

A referral made by the emergency doctor (a **To OPD** disposition) appears here too, with **Referred by** the emergency doctor, and is started the same way. You do not see the reason for a referral: that is clinical. If the doctor changes their mind and ends the visit differently before finishing, the referral is cancelled and drops off the list.

The column **Appointment** works as on **Follow-ups**: a link when booked, otherwise **Book** (for any open referral). "No open referral." means none is waiting.

## Appointments

An appointment holds one patient (or one caller who is not registered yet) in one slot of one doctor. The slots come from the doctor's weekly sessions, which the OPD coordinator keeps (see [OPD coordinator](opd-coordinator.md)): you never set a doctor's hours, and you never see or type a price. A slot may take more than one patient; the page says how many places are free.

### Look at a day's slots

1. Open **Appointments** (menu, group "Front office").
2. Choose the **Date** (select **Today** to return to today) and the **Department** ("Choose a department"). Choose a **Doctor** to see one doctor only ("All doctors of the department" otherwise).
3. The table **Slots** has the columns Doctor, Time, Places and Booked. **Places** reads "N of M free", "Full" or "Slot has passed". Each taken place shows the appointment number (select it to open the appointment), the name (a caller who is not registered is marked "(not registered)"), the UHID, status badges, how it was booked and "Called: (outcome)" once a reminder call was made.
4. "No doctor offers slots on (date): there is no session, or the doctor is unavailable." means nobody can be booked that day. A booking can be made from today up to 30 days ahead; a later date shows "More than 30 days ahead" instead of **Book**. No phone number is shown in this table.

### Book an appointment (by phone or at the counter)

1. On the slot, select **Book**. (The button is not offered on a full slot, a slot that has passed, or a date more than 30 days ahead.) The box "Book (doctor), (date) at (time)" opens.
2. Choose who it is for:
   - **Registered patient**: use **Find the patient** (the same search as everywhere), then pick the patient. **Change patient** picks another.
   - **Not registered yet**: a caller who has no UHID. Type **Caller's name** and **Phone** (10 digits; the box says "The front office calls it to remind the patient."). If the number already belongs to a registered patient the box warns "This number is already registered": select **Use this patient** if it is the same person.
3. Choose **Booked as**: **Phone** or **At the counter** ("Choose one"). When you opened the box from **Follow-ups** or **Referrals** it reads "Booked as: Follow-up" or "Booked as: Referral" and cannot be changed.
4. Select **Book appointment**. The box says **Appointment booked** with the appointment number and a preview of the slip. Select **Print slip**, **Open the appointment** or **Done**.

Rules the system enforces, and why:

- **One appointment per patient, doctor and day.** A second one is refused: open the first instead.
- **Only a free place, in the future, within 30 days, in a slot the doctor offers.** A place taken by someone else a second ago is refused: choose another slot.
- **Only a doctor who may see patients.** A doctor who is suspended, has left or has no current verified registration cannot be booked.
- **A follow-up booking needs a follow-up** a doctor of that department recorded; a referral booking needs an open referral to that department.
- **A merged record is not booked:** use the record that stays.
- **No price anywhere.** The fee is worked out when the patient is checked in and the visit is made.

If the network fails you see "Not sure this was saved" with **Retry**. Retry uses the same key and will not book twice.

### The appointment slip

Print the slip with **Print slip** on the booking box or on the appointment page (not for a cancelled appointment). It says "Please come 15 minutes early with this slip and any old reports." It has no price and no phone number.

### Book from Follow-ups and Referrals

On **Follow-ups** and **Referrals** the column **Appointment** shows "Booked (time) on (date)" as a link when the patient already has one. Otherwise select **Book**: **Appointments** opens with the department and doctor filled in and the note "Booking for (name) as Follow-up: choose the date and slot below." (or "as Referral"). Choose the date and slot, then **Book**.

### Find an appointment

In **Find an appointment** ("By appointment number, UHID or phone") type a 9-digit appointment number, an 11-digit UHID or a 10-digit phone and select **Search appointments**. It looks from 30 days back to 30 days ahead. The table **Appointments found** is, with **Reminder calls**, the only place that shows a phone number. **Show more** loads the next page. "No appointment found from the last 30 days to the next 30." means none. Every search is recorded under your name.

### The appointment page

Select an appointment number. The page "Appointment (number)" shows Date and time, Doctor, Department, Patient or Caller (a registered patient's name opens the record), Booked as, Booked, Last reminder call, Cancelled, Moved from, Moved to and Visit. The badges are **Booked**, **Checked in**, **Cancelled**, **Did not come** and **To rebook**.

### Reminder calls

1. Open **Reminder calls**, ideally the afternoon before. It opens on tomorrow; **Today** and **Tomorrow** switch the day, or choose a date (today to 30 days ahead).
2. The table **Reminder calls** lists Time, Patient or caller (with the UHID, or "Not registered"), Phone, Doctor and Last call ("Not called", or the outcome and time).
3. Phone the patient. Then, under **Outcome of this call**, select **Reached**, **No answer**, **Wrong number** or **Will not come**. The outcome is saved against the appointment.
4. "No booked appointment on (date)." means nothing to call.

The system sends no SMS: the reminder is the call you make. **Will not come** only records what the patient said. It does not cancel: open the appointment and cancel it.

### To rebook

When a doctor's session ends or a doctor is unavailable, booked appointments in the lost slots stay booked: the system never cancels them for you. **To rebook** lists them ("Booked appointments whose slot the doctor no longer offers: phone the patient and reschedule.") with Appointment, Date, Time, Patient or caller, UHID, Doctor, Booked by and Status. It shows no phone: open the appointment, or search it, to find the number.

1. Phone the patient and offer another time.
2. Open the appointment and select **Reschedule**. Choose **New date**, **Doctor** (the same department), **New slot** (the free ones, for example "10:30 to 10:45 (2 free)") and write the **Reason**, then **Reschedule**. The new appointment opens with "Moved from (old number)"; the old one shows "Moved to".
3. Or, if the patient does not want it, select **Cancel appointment**.

"No appointment needs rebooking." means nothing is waiting. Look at this list every day: nobody sends you a message.

### Reschedule or cancel

- **Reschedule** (a booked appointment): as above. An appointment whose time has passed can be rescheduled to a later date too.
- **Cancel appointment**: choose **Why** ("The patient asked", "The doctor is not available" or "Booked in error") and write the **Reason** (3 to 200 characters), then **Confirm cancellation**. **Keep it** closes the box. A checked-in appointment cannot be cancelled: its visit is the record (see [Cancel a visit](#cancel-a-visit)).

### Check in a patient who comes for an appointment

Check-in turns the appointment into the day's OPD visit. It can be done only on the appointment's own day.

1. Open the appointment and select **Check in** (offered on a booked appointment on its day).
2. The page "Check in" shows the doctor and department from the appointment; they cannot be changed. If the appointment was made for a caller, first choose **Find the patient**, or select **Register a new patient** (when the registration is saved you return here).
3. Fill in the same fields as for any visit (see [Start an OPD visit](#start-an-opd-visit)): **Visit type** (**Follow-up** is chosen for you when the booking was a follow-up), **Consultation**, **Payer**, **Panel name** and **Panel reference**.
4. Select **Check in (Ctrl+Enter)**. The visit page opens ("Visit created", with the token or the cashier, as for any visit), and the appointment shows **Checked in** with its visit. **Back to the appointment** leaves without checking in.

The system refuses: a different day ("An appointment can be checked in only on its own day."); an appointment that is not booked any more; a patient who already has a visit with this doctor today ("This patient already has a visit with this doctor today. Open it instead of making a second one. The appointment stays booked.": select **Open the visit**); and a patient who has another appointment with this doctor that day ("Open that appointment").

### Did not come

An appointment still **Booked** after its day shows **Did not come**: "The patient did not come on (date). It cannot be checked in now. If the patient calls, reschedule it." Nobody does anything for it by hand, and nothing is charged. If the patient comes later, reschedule to a new day.

### Doctor schedules (read only)

**Doctor schedules** (menu "OPD") shows each doctor's weekly sessions (Doctor, Day, Time, Slots, From, Until) and the days a doctor is **Not available**. Read it to learn why a doctor shows no slots. You cannot change it: ask the OPD coordinator.

## Feedback and complaints

**Feedback slip and Paper feedback form (OPD).** On the page of a **Completed** visit the card **Feedback** says where feedback stands. Select **Feedback slip** to print a slip with a QR code (no name, no UHID) for the patient to answer on their own phone: it works once, for 14 days, and a slip can be made until 7 days after the visit. If the patient has no phone, or filled in a paper form, select **Paper feedback form**, enter the **Date on the form**, the **Overall** score and the other scores, the **Comment**, and the two boxes **The patient wants to make a complaint** and **The patient may be contacted about this**, then **Save paper form**. A visit is answered once: after that it gets neither. A low score or a ticked complaint opens a complaint for the head of the department. See [Feedback and complaints](../feedback-and-complaints.md).

**Record a complaint.** When a patient, a relative or a visitor makes a complaint to you in person, by phone, by letter or by email, select your name at the top right and choose **Record a complaint**. Choose the **Department** the complaint is about, the **Kind of complaint**, how it was **Received**, write **The complaint** in their words (10 to 2000 characters), tick **The complainant wants to be contacted** if they asked for a reply, and select **Record complaint**. The head of that department is told at once and has 7 days to reply. Type the **Patient UHID** only if the complaint is about one patient; you never see the patient's name afterwards. Do not promise an outcome. The steps are in [Feedback and complaints](../feedback-and-complaints.md).

**Hand-offs.** The patient gives you the complaint or the paper form; you record it. Then the head of the department replies and closes it, and the quality team can move it, change its due date or withdraw it. You do not see the reply: ask the quality team if a patient asks. A patient who gives a complaint number (for example CP-2627-000012, or one with a P in it from the patient page) is asking about one of these.

## Messages you may see

| Message | What to do |
|---|---|
| Add the age, e.g. laxmi devi 40 | Type the age after the name. |
| Put the name first, then the age, e.g. laxmi devi 40 | Reorder what you typed. |
| After the age, type only m, f or o for the sex | Remove anything else after the age. |
| One digit is wrong; check the card | The UHID's check digit does not match. Read the card again. |
| A UHID has 11 digits / A UHID does not start with 0 | Check the number on the card. |
| A mobile number has 10 digits starting with 6, 7, 8 or 9 | Check the mobile number. |
| Aadhaar is not used to find patients | Search by UHID, mobile or name and age instead. |
| Type the old hospital number after # | Add the number after the #. |
| More than 20 found: add the sex or the date of birth | Narrow the search. |
| Not found. Check the spelling, try the mobile, or press Alt+N to register (details carried over). | Try another search, then register if the patient is new. |
| Too many lookups in a short time. Wait N minutes, or ask your supervisor. | Wait, or ask your supervisor. |
| Enter a mobile number or tick 'No mobile' | Do one or the other. |
| A child needs a parent or guardian | Choose Father, Mother or Guardian and enter the name. |
| For a newborn, enter the date of birth | Enter the date of birth instead of an age. |
| Leave out titles such as Mr or Smt | Remove the title from the name. |
| Choose the reason for the change | Pick a reason before saving a correction. |
| Add a note of at least 3 characters when the reason is Other | Write a short note. |
| Nothing was changed. | You saved without changing anything. |
| There is no patient at this address. Find the patient by UHID, mobile or name. | The link is wrong or old. Search again. |
| Choose the department / Choose the doctor / Choose New or Follow-up / Choose the consultation / Choose the panel | Fill in the field shown. |
| Enter the panel's reference number | Type the policy or authorisation number for a panel visit. |
| This patient already has a visit with this doctor today. Open it instead of making a second one. | Select **Open the visit**. |
| This doctor cannot see patients now: the doctor (why). Choose another doctor, or ask HR or IT. | Choose another doctor. HR or IT can fix the doctor's record. |
| No doctor in this department can see patients now. ... Ask HR or IT. | No doctor of the department may see patients today. Ask HR or IT. |
| No department takes OPD visits yet: no department has an active consultation service. Ask billing. | Billing must set up a consultation service first. |
| No panel is active. Choose Cash, or ask billing. | Make it a cash visit, or ask billing. |
| This record was merged into another and cannot take a visit. | Select **Open the surviving record** and start the visit there. |
| Not sure this was saved | Select **Retry**: it will not make a second visit. |
| Say why the visit is cancelled | Write the reason (at least 3 characters). |
| Someone else changed this visit just now. It has been read again: check it, then try again. | Read the visit again, then repeat what you were doing if it is still needed. |
| This visit has moved on (for example it was paid, cancelled or called in on another screen). It has been read again. | The fee was paid, the visit was cancelled, or the doctor called the patient in, meanwhile. It cannot be cancelled now: check the visit. |
| The fee for this visit has been paid, so it can no longer be cancelled here. A refund comes later. It has been read again. | The cashier took the fee while you were cancelling. A paid visit is not cancelled here. Ask your supervisor; if the patient will not be seen, close the visit as not seen the next day and ask the billing desk to refund the fee. |
| This visit's day has ended. Front office closes it as not seen; the patient starts a new visit today. | You tried to call in or collect for an earlier day's visit. Close it as not seen in **Visits left open**, then make a new visit today. |
| No visits were left open. | Nothing to do: the list is empty. |
| There is no visit at this address. Open it from the patient's record. | The link is wrong or old. Open the visit from the patient's **Visits** card. |
| No follow-up is due on (date). / No open referral. | Nothing to do: the list is empty. |
| Choose a date | Type or pick a date on **Follow-ups**. |
| You do not have access to this list. Ask IT if you need it. | Ask IT for the front office role. |
| This patient is already identified, or is not an unknown patient. | Nothing to do: the patient was identified before. Open the record again. |
| This person looks already registered: choose 'Has a record already' and enter that UHID | On **Identify patient**, search again, choose the existing record and select **Note this UHID on the case**. |
| A record changed after this was prepared. Choose the two records again to see them as they are now. | Select **Read the records again**, check the two records, and propose again. |
| This merge cannot go ahead yet: see the red lines and resolve them first. | Select **Read the records again** and clear each red line (for example cancel one of two same-day visits), then propose again. |
| A merge or reversal involving one of these records is already waiting for approval. | Wait for the medical records officer to decide it. |
| These are the same record. Choose a different record to merge. | You chose the record itself. Search for the other record. |
| The record that stays cannot be an unknown patient. Choose the known record to stay. | In **Which record stays** choose the known record. |
| One of these records was already merged into another. Open the record it was merged into. | Open the surviving record. |
| Tick each warning to confirm you checked it. | Check the warning, tick "I checked this." and propose again. |
| A merge is waiting for approval. | Not an error: a second person must approve it. Both records show it until it is decided. |
| The patient did not come on (date). It cannot be checked in now. | Reschedule the appointment if the patient calls. |
| An appointment can be checked in only on its own day. | Open the appointment; reschedule it if the day is wrong. |
| This appointment is not booked any more, so it cannot be checked in. | It was cancelled or already checked in: open the appointment or the visit. |
| This patient already has another appointment with this doctor that day. Open it instead; this appointment stays booked. | Select **Open that appointment**. |
| Find the patient first, or choose Not registered yet | Pick the patient, or switch to a caller. |
| This number is already registered | Select **Use this patient** if it is the same person. |
| The doctor no longer offers this slot (the session ended or the doctor is unavailable). Phone the patient, then reschedule or cancel. | Phone the patient, then **Reschedule** or **Cancel appointment**. |
| This appointment can no longer be changed this way (its day has passed). Reload the page. | Reload; reschedule it instead. |
| Choose a department to see its slots. | Choose a department. |

## Not in the system yet

SMS reminders for appointments (the reminder is a phone call you make, recorded under **Reminder calls**), a waiting list for full slots, patients booking for themselves online, sending the token by SMS, cancelling a visit after the fee is paid or once the doctor has called the patient in (a paid fee is refunded only after the visit is closed as not seen), printing UHID stickers, barcodes and wristbands are planned but not built. Medico-legal cases are marked by the emergency doctor and are not shown to the front office. A scan that finds duplicates by itself and merging more than two records in one request are not built: merge them one after another into the same record. Clinical information (allergies, vitals, consultation notes) is restricted to clinical staff. See [Not in the system yet](../README.md#not-in-the-system-yet). Feedback by SMS or email link (the slip and the paper form are the only ways), the patient page in Hindi, and a way to choose a visit or stay when you record a complaint.
