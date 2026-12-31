> For the emergency desk (role "Emergency desk"). Describes the system as of 2026-12-24.

# Emergency desk guide

Your job in the system: register a patient who arrives at the emergency department in seconds (a known patient, a new patient or an unknown patient), watch the **Emergency board**, and later give an unknown patient their identity. You never ask for money and never hold up care. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the first person the emergency patient meets at the desk. Registration is quick: full registration and payment follow care, they never come before it. In the hospital's workflows document you do Emergency step 1 (arrival), and you help with the identity of an unknown patient afterwards (step 1, the control on a temporary record).
- **You are responsible for:**
  - Recording a complaint made to you by a patient, a relative or a visitor (an emergency stay gets no feedback slip).
  - Registering each arrival at once, with how the patient arrived and who brought them.
  - Starting an emergency visit for a patient who already has a UHID, instead of registering them again.
  - Registering a patient nobody can name as an **Unknown patient**, with the sex and an estimated age only.
  - Identifying an unknown patient when the family or the police tell you who they are, and, when the person already has a UHID, proposing the merge of the temporary record into it.
  - Telling the nurse and the doctor that a patient has arrived: the case shows on the board as soon as you register it.
- **Your day:**
  - *Start of the day:* Log in and open the **Emergency board** to see the open cases.
  - *During the day:* Select **New arrival** for each patient who comes. Register the arrival, then **Open the case** if you need to. Identify unknown patients as soon as you learn who they are, and propose the merge when they already have a UHID.
  - *End of the day:* Log out. A case stays on the board until the nurse hands it over.
- **Who you work with:**
  - *Work comes to you from:* the patient, the family, the ambulance crew or the police at the desk; the Front office (a patient who already has a record); the Medical records officer (their decision on a merge you proposed).
  - *Your work goes to:* the Emergency nurse (the new case waits for triage on the board); the Emergency doctor (takes the case); the Cashier (the emergency consultation is charged at arrival and paid later at the cashier); the Front office (identifies unknown patients too, from the patient's page); the Medical records officer (approves the merge of a temporary record into the person's existing UHID, which you propose); the Emergency doctor and the Emergency nurse (once the merge is approved, the person's earlier history is read with the case).
- **Approvals:** You can **propose** a patient merge and the reversal of a merge. You never approve one: the medical records officer does. You never see or type a price.
- **What the system records under your name:** Each arrival you register (with the time), each unknown patient you identify, each merge or reversal you propose, with the reason and the warnings you ticked, and every patient record you open. Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - Register first. Never ask for payment, a deposit or a document before the patient is seen.
  - Search for a known patient before you register a new one, so there is one record per person.
  - For an unknown patient, give only the sex and an estimated age. Never make up a name: the system builds it (for example "Unknown male, about 35").
  - A patient who already has an open emergency case cannot be registered twice. Open the existing case.
  - Identify an unknown patient only when you are sure who they are.
  - Propose a merge only when the temporary record and the existing record are one person, and tick a warning only after you checked it.
- **Outside the system today:** Taking a deposit, checking insurance or a scheme (Emergency step 5, the cashier does it after the patient is stable); the approval of a merge (the medical records officer decides). Keep doing these as the hospital does today.
- **Who to ask:** For login or access problems, an IT administrator. For anything else, your department head.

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

- **Menu:** Home; under "Front office": **Find a patient**; under "Emergency": **Emergency board** and **New arrival**; under "Front office" also **Merge history**.
- **Home tiles:** **Emergency board** ("Every open emergency case: category, waiting time against the target, doctor and state."), **New arrival** ("Register an emergency arrival in seconds: a known, new or unknown patient.") and **Find a patient**.
- **The search box at the top of every screen** ("Find a patient: UHID, mobile, or name + age"). Press **Alt+S** to jump to it.

The tile **Merge history** ("Every merge of two patient records: who proposed and approved it, and reverse a wrong one.") lists every merge.

You do not see the **MLC register**, the medical records of a case, or any price.

## Register an arrival

1. Open **New arrival** from the menu or Home, or select **New arrival** on the **Emergency board**. The page says "Register the patient first; everything else can be filled in at triage."
2. Choose the kind of patient at the top: **Known patient**, **New patient** or **Unknown patient**.
3. Fill in that kind's fields (below).
4. Choose **How did the patient arrive?**: **Walk-in**, **Ambulance**, **Brought by police** or **Referred in**. This is needed.
5. If you know it, write the **Chief complaint (optional)**, and under **Brought by (optional)** the **Name**, **Phone** and **Relation** of the person who brought the patient.
6. Under **Payment** leave **Cash**, or choose **Panel** and then the **Panel name** and the **Panel reference** (the policy or authorisation number). If the panel list is empty the page says "No panel is active. Choose Cash, or ask billing."
7. Select **Register arrival**.

The card **Registered** shows the patient's name and UHID and **Visit number**, with "The consultation is charged and is paid at the cashier later: care is never held for payment." Select **Open the case** to open the case page, or **Register another arrival**. The patient is now on the board, waiting for triage.

A page under the form reminds you: "The emergency consultation is charged automatically and paid at the cashier later. Nothing is asked for here, and nothing is held for payment."

### A known patient

1. Choose **Known patient**.
2. In **Search for the patient** type a UHID, a mobile number, or a name with an age, and press Enter. Choose the right patient from the list. To pick someone else, select **Choose another patient**.
3. Continue with step 4 above.

If the patient already has an open emergency case you see "This patient already has an open emergency case. Open that case instead." with **Open the case**.

### A new patient

1. Choose **New patient**.
2. Type the **Full name**, choose the **Sex** (**Female**, **Male** or **Other**), and type the **Age or date of birth** (for example 34, 8m or 12/05/1990). The **Mobile (optional)** can be left empty: a new emergency patient needs no mobile number, and a child needs no guardian at this stage.
3. Continue with step 4 above.

### An unknown patient

1. Choose **Unknown patient**. The page says "Only the sex and an estimated age are asked. The record is named, for example, "Unknown male, about 35"."
2. Choose the **Sex**: **Male**, **Female** or **Unknown**.
3. Type the **Estimated age (years)**.
4. Continue with step 4 above.

The system gives the patient a normal UHID and the name "Unknown male, about 35" (or "Unknown female...", "Unknown person..."). The case, the board and the patient's page show an **Unknown patient** badge until the patient is identified.

If the answer is lost the page says **"Not sure this was registered"**: select **Retry**. It never registers the patient twice.

## Watch the Emergency board

Open **Emergency board**. It updates every 30 seconds. Each row shows the **Category** (**Red: Immediate**, **Yellow: Urgent**, **Green: Standard** or **Not triaged**), the **Patient** (with the **MLC** and **Unknown patient** badges, age, sex, UHID and visit number), when the patient **Arrived**, **Arrival to triage**, **Arrival to doctor**, the **Doctor** ("No doctor yet" until a doctor takes the case) and the **State** (**Waiting for triage**, **Waiting for doctor**, **With doctor**, **Disposed: (kind)**, **Handed over**). A wait over the target is shown in red as "waiting N min (target M min)" with **Overdue**.

The switch **Also show the cases handed over in the last 24 hours** adds the cases handed over during that time; without it a case leaves the board 2 hours after the hand-over. Under the table, the counts for today show **Arrivals today**, **Open now** and the **Conversion rate** (the patients admitted, sent home or sent to OPD, out of all arrivals today; "no arrivals yet" until the first arrival).

Select a patient's name to open the case page. You see the case's status, the dues, and the **Identify patient** card for an unknown patient. You do not see the note, allergies, orders or prescription cards. You do see the **Medicines given** card (what was given and what was not, read-only), and for a medico-legal case only that it is one.

## Identify an unknown patient

On an unknown patient's case page, or on the patient's own page (find the patient first), the card **Identify patient** appears. It is shown only while the patient is unknown.

1. Search first: in **Search for an existing record** type the UHID, mobile number, or name and age of the person the family names. The patient may already have a record.
2. **If the patient has a record already:** choose that record from the list. The card says "The patient has a record already" and "The existing UHID is noted on the case; the desk then proposes merging the temporary record into it, and a second person approves." Select **Note this UHID on the case**. The card says "...is noted on the case. Propose the merge from the case page; a second person approves it." The temporary record stays, unchanged, until the merge is approved: see [Propose the merge](#propose-the-merge-into-the-existing-record).
3. **If nothing is found:** select **Nothing found: no other record**. The card "No other record: enter who the patient is" shows the registration form: name, birth date or age, sex, mobile, relative and address. Fill it in and select **Identify patient**.
4. The card says **Saved**: "The patient is identified. The record keeps its UHID and is no longer marked Unknown." The patient keeps the same UHID, and the old values stay in the record's history.

A patient can be identified only once, and the sex must be Female, Male or Other. If the new details look like a patient already registered, the system tells you to search for the existing record and choose **Note this UHID on the case** instead.

## Propose the merge into the existing record

When the case notes an existing UHID, the case page shows the button **Propose merge into UHID (number)** under the noted UHID ("...noted for the merge of the two records."). The merge joins the temporary record to the person's own: its identifiers and allergies move to the person's record, and the person's old visits and results are then read with this case. The medical records officer, a different person, approves it.

1. Select **Propose merge into UHID (number)**. The steps open with the noted record already chosen as the record that stays, and the case's temporary record as the one merged into it. (The noted record is found by its UHID; a UHID that was merged since leads to the record it was merged into.)
2. Read the table **The two records** ("Record that stays" and "Record merged into it": Name, UHID, Sex, Age, Mobile, Identifiers, Record type, Visits, Emergency cases, Allergies). The record that stays cannot be an unknown patient.
3. Read **Clashes**. A red alert **Cannot merge yet** must be cleared first, for example "Both records have an emergency case that is not yet handed over. Finish one of them first." Tick "I checked this." on each warning only after you checked it.
4. Write the **Reason** ("Why these two records are the same person.") and select **Propose merge**. The page says **Merge proposed** for a moment, then the form closes.
5. The case page then says "A merge is waiting for approval." until the officer decides. Care does not wait: the case carries on as usual on the temporary record, and the doctor and the nurse keep working.

After the merge is approved the case page says "This temporary record was merged into UHID (number)." The case stays as written on the temporary record and is read as part of the person's history: the person's page shows the emergency case and, where the reader may see it, its MLC badge. An allergy the doctor recorded on the temporary record has moved to the person's record. A "No known allergies" recorded on the temporary record does not move: the person's own allergy status stands.

If the officer rejects the request you see it in **My requests** with their note: correct what they asked for and propose again. You can also open the same steps from the person's own page ([Front office](front-office.md#merge-two-records-of-one-person)).

## Find a patient

The search box and the **Find a patient** screen work as for the front office: a UHID, a mobile number, an old hospital number with `#`, or a name and age. An unknown patient never appears as a possible match for a new registration, so a stranger is not matched to one by accident; you find them on the board.

## Complaints

**Record a complaint.** When a patient, a relative or a visitor makes a complaint to you in person, by phone, by letter or by email, select your name at the top right and choose **Record a complaint**. Choose the **Department** the complaint is about, the **Kind of complaint**, how it was **Received**, write **The complaint** in their words (10 to 2000 characters), tick **The complainant wants to be contacted** if they asked for a reply, and select **Record complaint**. The head of that department is told at once and has 7 days to reply. Type the **Patient UHID** only if the complaint is about one patient; you never see the patient's name afterwards. Do not promise an outcome. The steps are in [Feedback and complaints](../feedback-and-complaints.md).

An emergency case has no feedback slip. The head of the department replies and closes the complaint; the quality team can move it or withdraw it. You do not see the reply.

## Messages you may see

| Message | What to do |
|---|---|
| This patient already has an open emergency case. Open that case instead. | Select **Open the case**. A patient has one open emergency case at a time. |
| Not sure this was registered. The answer did not arrive. Retry will not register the patient twice. | Select **Retry**. |
| Search for the patient and choose them | Search and choose a patient, or choose another kind of arrival. |
| Choose how the patient arrived | Choose **How did the patient arrive?**. |
| Enter the estimated age in years, 0 to (the highest age) | Type a whole number for the unknown patient's age. |
| No panel is active. Choose Cash, or ask billing. | Choose **Cash**, or ask the billing executive. |
| This patient is already identified, or is not an unknown patient. | Nothing to do: the patient was identified before. Open the patient's page. |
| This person looks already registered: search for the existing record and choose 'Note this UHID on the case' | Search again, choose the existing record, and select **Note this UHID on the case**. |
| A merge is waiting for approval. | Not an error: the medical records officer must decide it. Both records show it. |
| This merge cannot go ahead yet: see the red lines and resolve them first. | Select **Read the records again** and clear each red line, then propose again. |
| A record changed after this was prepared. Choose the two records again to see them as they are now. | Select **Read the records again**, check, and propose again. |
| The record that stays cannot be an unknown patient. Choose the known record to stay. | In **Which record stays** choose the person's own record. |
| Someone else changed this case just now. It has been read again: check it, then try again. | Read the case, then repeat if still needed. |
| No emergency case is open. | The board is empty. |
| You do not have access to this screen. Ask IT if you need it. | Ask IT to give your login the Emergency desk role. |

## Not in the system yet

Approving a merge (the medical records officer does it), deposits and insurance checks at the emergency, a live board that updates without polling (the board reads again every 30 seconds), and sending the arrival to the family by SMS. Keep doing these as the hospital does today. Feedback slips for emergency cases, and feedback by SMS or email link (the slip and the paper form are the only ways), the patient page in Hindi, and a way to choose a visit or stay when you record a complaint.
