> For emergency doctors (role "Emergency doctor"). Describes the system as of 2026-12-22.

# Emergency doctor guide

Your job in the system: take an emergency case, examine and treat the patient (note, allergies, urgent orders, prescription), decide whether the case is a medico-legal case (MLC), and record the one disposition that ends the case: admit, home, to OPD, LAMA, death or referred out. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the doctor who treats the patients of the emergency department. In the hospital's workflows document you do Emergency steps 3 (medico-legal check), 4 (assess and treat) and 6 (disposition). The triage before you (step 2) and the hand-over after you (step 7) are the emergency nurse's.
- **You are responsible for:**
  - Taking the cases in order of urgency, and taking over a colleague's case only with a reason.
  - Checking the patient's vitals and allergies, writing the consultation note, and signing it.
  - Ordering the tests and imaging the patient needs. Emergency orders start as **Urgent** and go to the front of the lab and imaging queues.
  - Writing the prescription: the nurse charts each medicine as given or not given.
  - Marking a medico-legal case (MLC) and writing the police intimation details, and updating them while the case is open.
  - Recording exactly one disposition for every case, with the reason, and the fields of that kind.
  - Keeping your professional registration current with HR.
- **Your day:**
  - *Start of the day:* Log in, look at the bell for critical values of the patients you ordered for, and open the **Emergency board**. Look for **Red** cases and for waits marked **Overdue**.
  - *During the day:* Open a case and select **Take this case**. Write and sign the note, order, prescribe, and mark an MLC where needed. When the treatment ends, record the **Disposition**. The nurse then records the hand-over.
  - *End of the day:* Make sure none of your cases is left without a disposition or a signed note. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Emergency nurse (the triage category and vitals); the Emergency desk (the arrival, and the merge of an unknown patient's record into the person's own once the Medical records officer approves it); the Lab technician and the Radiologist (released results; urgent orders come first).
  - *Your work goes to:* the Emergency nurse (the signed prescription to chart, and the disposition to hand over); the Cashier (your orders and the emergency consultation are charged; the patient pays at any time, and care is never held for payment); the Lab and Radiology desks (urgent orders, handled before payment); the Pharmacist (the prescription is dispensed and handed over unpaid, with a **Pay later** badge); the Admission desk (an **Admit** disposition makes an admission request with an **Emergency** badge); the Front office (a **To OPD** disposition makes a referral the front office starts a visit from); the Medical superintendent, the Head of department and the Quality team (read the MLC register).
- **Approvals:** None. You neither propose nor approve anything. A merge of the case's patient record is proposed by the emergency desk and approved by the medical records officer: you take no part, but it changes what you see (see [When the patient's record is merged](#when-the-patients-record-is-merged)).
- **What the system records under your name:** Taking and taking over a case (with the reason), the note and its signature, orders, prescriptions, every MLC version you write, the disposition (with the dues at that moment and the patient's age), and every case you open. Use only your own login, never share your password, and log out or lock the computer when you leave it.
- **Rules you must follow:**
  - Sign the consultation note before you record the disposition. The system refuses it otherwise.
  - A disposition cannot be changed once it is recorded. Check the kind and the reason before you confirm.
  - Mark a medico-legal case as soon as you know it is one. It cannot be unmarked, and only you (the case's current doctor) can write its details, while the case is open.
  - Take over a colleague's case only for a reason. After you take over, they can no longer write the note, orders or prescription.
  - For LAMA, a witness from the staff must be named; for death, the time must not be in the future, and not before arrival unless the patient was brought dead (then at most a day before).
  - Open only the cases of patients you are caring for.
- **Outside the system today:** The death certificate and release of the body of a patient who died in the emergency department; the referral letter for **Referred out**; the paper LAMA form; the drug store of the emergency department. Keep doing these as the hospital does today.
- **Who to ask:** For login or access problems, an IT administrator. For registration problems, HR. For anything else, your department head.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.
- The Emergency doctor role works only while your professional registration is verified and current. HR enters it and an HR manager verifies it.

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## Before you can use the Emergency doctor role

The role works only while you have a **current, verified Medical (doctor) registration** in the system. Give HR your registration certificate; an HR manager (never the person who entered it) verifies it; then IT gives your login the Emergency doctor role. You cannot enter or verify your own registration.

## What you see

- **Menu:** Home; under "Front office": **Find a patient**; under "OPD": **Vitals**; under "Emergency": **Emergency board**; under "Pharmacy": **Prescriptions** and **Formulary** (read only). Under your name: **My alerts**, **Report an incident** and **My incidents**. The bell at the top right counts the alerts that reached you.
- **Home tiles:** **Emergency board** ("Every open emergency case: category, waiting time against the target, doctor and state."), **Vitals**, **Prescriptions**, **Formulary** and **Find a patient**.
- **The search box at the top of every screen** ("Find a patient: UHID, mobile, or name + age"). Press **Alt+S** to jump to it.

You do not register arrivals and you do not triage: those are the desk's and the nurse's. You have no OPD queue; **Vitals** is the OPD worklist and you may record vitals there too.

## The Emergency board

Open **Emergency board**. It updates every 30 seconds. The order is fixed: **Red**, **Yellow**, **Green**, then patients not yet triaged, the earlier arrival first. Each row shows the **Category** (**Red: Immediate**, **Yellow: Urgent**, **Green: Standard** or **Not triaged**), the **Patient** (with **MLC** and **Unknown patient** badges), **Arrived**, **Arrival to triage**, **Arrival to doctor** ("waiting N min (target M min)" in red and **Overdue** when the target is passed), the **Doctor** and the **State**. Select a patient's name to open the case.

## Take a case

1. Open the case from the board. The **Doctor** card says "No doctor has taken this case yet."
2. Select **Take this case**. You can take a case before it is triaged.

The card now says "You are treating this patient." The board shows **With doctor**, and the "arrival to doctor" clock stops. Only the case's doctor can write the note, orders and prescription, record the MLC details and the disposition.

### Take over a colleague's case

If another doctor has the case, the card says "(name) is treating this patient." and offers **Take over**. Select it. The window **Take over this case?** warns "After you take over, you write the note, the orders and the prescription, and (name) no longer can." Write **Why are you taking this case over?** (at least 3 characters) and select **Take over**. A signed note is not lost: you can amend it. After a take-over, an open critical lab or imaging value goes to you as the case's current doctor: you can select **Acknowledge** on it, and the earlier doctor no longer can.

## Treat the patient

On the case page the cards below the **Doctor** card are the consultation parts of the OPD, used in the emergency in the same way:

- **Vitals, Allergies and the consultation note:** check the vitals; add an allergy or confirm **No known allergies**, then **Mark reviewed**; write the note sections and the **Diagnoses (ICD-10)**, then **Save draft** or **Sign note**. See the Doctor guide's [Call in, consult, sign and finish](doctor.md#call-in-consult-sign-and-finish) for every label. There is no call-in step, token or **Finish visit** for an emergency case.
- **Orders:** order tests and procedures as in [Order tests and procedures](doctor.md#order-tests-and-procedures). The priority starts as **Urgent**, and the orders go to the front of the lab and imaging lists. The patient is not asked to pay first.
- **Prescription:** write it as in [Prescribe drugs](doctor.md#prescribe-drugs), with the same allergy, duplicate and dose checks. Once you sign it, the nurse can chart each medicine under **Medicines given**, and the pharmacist can dispense it.
- **Medicines given:** shows what the nurse charted: **Given** (time, dose, route) or **Not given** (the reason).
- **Dues:** the amount still unpaid ("Pay at the cashier any time; care is never held for payment."). You cannot collect or change it.

If the patient is an unknown patient, the badge **Unknown patient** shows on the board and the case. The emergency desk identifies them.

## Mark a medico-legal case (MLC)

On the case page the card **Medico-legal case** appears for you while you are the case's doctor and the case is open.

1. Select **Mark as MLC**. (The card adds: "A medico-legal case cannot be unmarked.")
2. In the window **Mark as medico-legal case** fill in: **Nature of the case** (**Road traffic accident**, **Assault**, **Burns**, **Poisoning**, **Fall**, **Hanging**, **Sexual assault**, **Animal bite** or **Other**), **History as told**, **Injuries noted**, **Police station**, **Police told at** (date and time; not in the future), **How were the police told?** (**By phone**, **In person** or **In writing**), **Officer's name (optional)**, **GD entry number (optional)** and **Did the police bring the patient?** (**Yes** or **No**).
3. Select **Mark as MLC**.

The system gives the case an MLC number (for example MLC-2627-000001) and the **MLC** badge shows on the board and the case. The window says that the details are seen only by the doctor of the case and the people who read medico-legal records, and that every open is logged.

To change the details, select **Update MLC details** on the card. The form starts with the latest version. Select **Save a new version**: it becomes the next version ("This becomes version 2. Version 1 stays in the record."), and the earlier versions stay. Each version shows who recorded it and when. After the hand-over nothing can be updated.

## Record the disposition

The **Disposition** card is shown to the case's current doctor while the case is open. It says "A doctor must take the case before it has a disposition." until you take it, and "Sign the consultation note before recording the disposition." until the note is signed. **Record disposition** is off until then.

1. Choose **Disposition**: **Admit**, **Home**, **To OPD**, **LAMA**, **Death** or **Referred out**.
2. Write the **Reason** (for **To OPD** it is called **Reason for the referral**), then fill the fields of the kind:
   - **Admit** ("Creates an admission request for the admission desk."): **Admit under department**, **Consultant**, **Ward type** (**General**, **Semi-private**, **Private**, **ICU** or **HDU**), **Urgency** (**Routine** or **Urgent**; it starts as **Urgent**), the **Provisional diagnosis** (search ICD-10, or **Or type the diagnosis**) and **Note for the admission desk (optional)**. The consultant list shows the eligible doctors of the department you chose.
   - **Home**: the reason only.
   - **To OPD** ("Creates a referral to an OPD department; the front office starts the visit."): **Refer to department**, and optionally **Doctor (optional)** ("Any doctor of the department"). It cannot be the emergency department itself.
   - **LAMA** ("Leaving against medical advice."): the box **Before the patient leaves** shows the patient's age and the dues. Type **Form signed by**, choose **Who signed** (**The patient**, **Father**, **Mother**, **Husband**, **Wife**, **Guardian** or **Other**) and the **Witness**, a member of staff.
   - **Death** ("The patient died in the emergency department, or was brought dead."): the box **Before recording the death** shows the age and the dues. Check **Time of death** (not in the future; not before arrival, unless **Brought dead?** is **Yes**, when it may be up to a day before), write the **Cause of death**, and answer **Brought dead?** (**Yes** or **No**).
   - **Referred out** ("The patient goes to another hospital."): **Referred to** and **Transport** (**Hospital ambulance**, **Private ambulance**, **Own vehicle** or **Other**).
3. Select **Record disposition**. The window **Record this disposition?** says "A disposition cannot be changed once it is recorded. The nurse records the hand-over next." Select **Record**, or **Go back**.

The card then shows the kind, who recorded it and when, the reason, "Age at disposition: N years" and "Dues at disposition", with how the dues stand (**Nothing unpaid**, **Unpaid** or **Billed to the panel**). For **Admit** it says "An admission request was created for the admission desk."; for **To OPD** "An OPD referral was created: the front office starts the visit."; for LAMA, death and referred out it shows who signed and the witness, the death time and cause, or where the patient was referred to. The dues are the system's snapshot: you never type them. The nurse now records the hand-over.

### After the disposition: the review, and a deceased patient

- **A review case is opened.** A disposition of **LAMA**, **Death** (also a patient **Brought dead**) or **Referred out** opens a review case for the committee in the same moment: a death or LAMA review is due 7 days after the event, a referral review 14 days (the quality team and the medical superintendent hold it on **Reviews**; see [the quality team guide](quality-team.md#reviews)). You do nothing more for it. A medico-legal case is flagged on the review only as a yes, never with its details.
- **A death marks the patient.** The patient is marked **Deceased** (a dark badge with the date on the banner and in the registration search). The record cannot be registered again: a new emergency registration, an OPD visit, an appointment or an admission request for that patient is refused ("This patient has died: no new visit, appointment, admission or clinical entry is possible."), and the patient's future booked appointments are cancelled with the reason "Patient died". If the death was recorded on the wrong patient, tell the medical superintendent; the correction of an emergency death is not built.
- **The certificate and the body.** The emergency department's death certificate and the release of the body are not in the system; the certificate, the relatives informed and the body handover are recorded in the system only for patients who died in a ward (see [Other ways a stay ends](doctor.md#other-ways-a-stay-ends-lama-referral-out-death)).

## Critical value alerts

When the lab verifies a critical value, or the radiologist releases a critical finding, for a test or study **you ordered**, the system raises an **alert** and tells **you** first: the number on the **bell** at the top right goes up and the alert is in **My alerts** (menu under your name). The alert goes to the doctor who **ordered** the test or study. After a take-over of the case, the entry's own acknowledgement goes to the case's current doctor, but the alert still goes to the ordering doctor first, and then up the chain. Nobody is sent an email or SMS: look at the bell.

1. Open **My alerts** (the **Open** tab) or select the bell. The row shows the kind (**Lab critical value** or **Radiology critical finding**), the badge **Critical**, the title (for example "Critical value: HB critical low"), the patient as "name (UHID)", **Level** 1 and **Due** (30 minutes after it was raised). Select the title to see who it has reached and its timeline.
2. Select **Acknowledge**, write an optional **Note** ("Optional: what you did or will do") and select **Acknowledge**. This records you by name and **stops the alert going up**. If you do nothing, after **30 minutes** it goes to the heads of your department, and after **15 more minutes** to the medical superintendent (the alert shows **Overdue** when its time passes; the check runs every 5 minutes).
3. Acknowledging the alert does **not** close the lab or radiology entry. The entry is closed when the technician or radiologist records who was told, or, for an outpatient visit, when you select **Acknowledge** on the red banner of the **Lab results** or **Imaging** card of that visit. Either of these **settles** the alert (status **Settled by its source**), and it leaves your **Open** tab. **Open** on a row takes you to the visit when the test was ordered in an outpatient visit; for an admitted patient or an emergency case there is no screen to open, so the row has only **Acknowledge**.

Only a person the alert has reached can acknowledge it: "Only a person the alert has reached can acknowledge it. Seeing every alert does not give that right." If the lab or radiology already closed the entry you see "This alert was just acknowledged, settled or cancelled. Reload the list."

## When the patient's record is merged

An unknown patient's temporary record can be merged into the person's own record while you are treating the case, or after it. What you see:

- **While the merge waits for approval** the page says "A merge is waiting for approval." Nothing changes for you.
- **After it is approved** the case stays as it was written, on the temporary record, and is read as part of the person's history: the person's page lists the case. The person's earlier visits, results and allergies are read with the patient: the allergy list on the case now includes the allergies of the person's own record and those you recorded on the temporary record. The lab's check against the previous result, the warning for a repeated test and the creatinine check for contrast all look at both records. The case, its note, its orders and its MLC stay as written; only the record they belong to is read through the merge.
- **A merged record's allergy status.** A "No known allergies" you recorded for the unknown patient is **not** carried to the person's record: it was said about a stranger. If the person has an allergy status of their own, that stands; if it is unknown, it stays unknown, and you or the doctor who sees the person next must review the allergies again.
- **A merged record takes no new work.** A visit, case or allergy for the temporary record is refused: "This record was merged into another: open the surviving record". Open the surviving record. The case you are treating carries on to its end.
- If a merge is wrong it can be reversed by the medical records officer with a second person's approval. Tell them at once, and say what you saw.

## Messages you may see

| Message | What to do |
|---|---|
| No doctor has taken this case yet. A doctor takes the case first. | Select **Take this case**. |
| Say why you are taking this case over (at least 3 characters) | Write the reason, then select **Take over** again. |
| Sign the consultation note before recording the disposition. | Sign the note, then record the disposition. |
| This case already has its disposition. It cannot be changed. | Nothing to do. A disposition is final. |
| Say why (at least 3 characters) / Choose the department / Choose the consultant / Choose the ward type / Write who signed the form / Choose the witness / Write the cause of death / Write where the patient is referred to / Choose the transport | Fill the field named, then record again. |
| The time of death cannot be in the future / The time of death cannot be before the patient arrived / The time of death cannot be more than a day before the patient arrived | Correct **Time of death**. |
| Medico-legal details can be written only by the case's current doctor, while the case is open. | Only the case's doctor can mark or update an MLC, and not after the hand-over. If you took the case over, you can now write them. |
| This case is handed over and closed: nothing about it can change any more. | Nothing to do. The case is closed. |
| Someone else changed this case just now. It has been read again: check it, then try again. | Read the case, then repeat if still needed. |
| The answer did not arrive. Select Record again: it will not be recorded twice. | Select **Record** again: it will not be recorded twice. |
| You do not have access to do this. Ask IT if you need it. | Ask IT to give your login the Emergency doctor role. |
| This record was merged into another: open the surviving record | The patient's temporary record was merged into the person's own. Open the surviving record from the board or from **Find a patient**. |

## Not in the system yet

Email or SMS for critical values (they reach you only as the bell and **My alerts**), the death certificate and release of the body, the referral letter, the scan of the LAMA form, changing a disposition after it is recorded, break-glass reading of an MLC by someone outside the listed roles, and the drug store of the emergency department. Keep doing these as the hospital does today.
