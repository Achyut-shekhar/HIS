> For everyone who proposes or approves changes in GEIMS HIS: billing staff, HR and IT administrators, pharmacists, store keepers, purchase officers, materials managers, doctors (non-formulary requests), lab and radiology staff, the front office, the admission desk, the emergency desk, the medical records officer, the medical superintendent, the nursing superintendent, heads of department, nurses and every member of staff who asks for leave, pathologists and radiologists. Describes the system as of 2026-12-22.

# Approvals: second-person checks

Some changes are too important for one person to make alone: a price, a new service, a powerful role, a doctor's registration. For these, one person makes a **request** and a different person **approves** or **rejects** it. Nothing changes until it is approved.

This catches mistakes, and it means no one can quietly change prices or give themselves or a friend access.

## The kinds of request

| Request (as shown) | What it is | Who asks | Who decides |
|---|---|---|---|
| Tariff change | Setting or ending prices of services on price lists, from a start date | Billing executive | Billing head |
| Catalogue change | New services and panels, changes to a service (name, category, department, doctor-specific prices), deactivating a service or a panel | Billing executive | Billing head |
| Discount | A discount on one unpaid line of a cash patient's OPD bill | Billing executive | Billing head within the limit for discounts (₹5,000 unless changed); the medical superintendent above it. Each confirms their password again. |
| Refund | Refund of a paid test or procedure, of the fee of a patient who was not seen, of the whole deposit of a cancelled admission, or of the deposit left over after a final bill (one request for each deposit receipt) | Billing executive | Billing head (confirms their password again) |
| Privileged access | Giving the role IT administrator, HR manager, HR executive or Billing head; resetting the password or two-step login of a login that holds one of these roles | IT administrator | Another IT administrator, who is not the person who asked and not the person the login belongs to. They must use two-step login, and confirm their password and code. |
| Professional registration | A Medical (doctor), Nursing or Pharmacy registration that HR entered on a staff record (doctors, pathologists and radiologists hold a Medical one) | HR executive or HR manager | An HR manager who did not enter it and whose own registration it is not. They confirm their password. |
| Formulary change | A new medicine or generic, a change to one, new dose rules, or a new vendor or a change to one (including making a vendor inactive) | Pharmacist | Medical superintendent (confirms their password again) |
| High-alert medicine second check | The second pharmacist's check of an inpatient order for a high-alert medicine that another pharmacist verified. Approve verifies the order so the ward can be given the medicine; Reject sends it back to the doctor with your note. | The pharmacist who verified the order (automatically, when verifying) | A different pharmacist (confirms their password again; the system refuses the same person). Open it from **Medicine orders**, tab **Second checks**, with **Open second check**. |
| Lab test setup | Setting up a lab test (container, parameters, ranges, limits), new reference ranges, or who releases a test | Lab technician or pathologist | A pathologist who did not propose it (confirms their password again) |
| Imaging study setup | Setting up an imaging study (modality, slot length, contrast, preparation, report template), or a new version | Radiology desk, radiographer or radiologist | A radiologist who did not propose it (confirms their password again) |
| Bed setup | A new ward, new beds, a ward renamed, a bed's class changed, a bed or ward deactivated or reactivated (**Bed setup**) | Admission desk | Medical superintendent (confirms their password again) |
| Room classes and deposits | A bed class's name and room service, or a deposit rule: the minimum deposit and the low-balance line (**Room classes and deposits**) | Billing executive | Billing head (confirms their password again) |
| Deposit waiver | Letting a bed be allotted to a cash admission (not an emergency) that is short of its deposit, with the reason | Admission desk | Billing head (confirms their password again) |
| Discharge credit | Letting a patient leave with the amount due on the final bill unpaid at the desk, because the payer will pay (**Payer will pay**, with the payer's approval reference) or the hospital accepts it (**Dues accepted**, with a note) | Billing executive | Billing head or Medical superintendent (confirms their password again) |
| Change of payer | Changing an admission's payer (Cash or a panel), only while no charge is posted and no bill is made. Approving may open or cancel an insurance case. | Billing executive | Billing head (confirms their password again) |
| Package change | A new package, a new version of one, a package's price for a payer, or deactivating a package | Billing executive | Billing head (confirms their password again) |
| Package on an admission | Attaching a package to an admission, or removing it (**Attach package**, **Remove package** on the inpatient bill) | Billing executive | Billing head (confirms their password again) |
| Claim write-off | Closing an insurance claim with an amount never received (a write-off), or with any deduction recorded (the write-off may then be ₹0) | Billing executive | Billing head within the limit for write-offs and deductions (₹25,000 unless changed); the medical superintendent above it. Each confirms their password again. |
| Inpatient concession | A reduction of what a patient owes on the whole inpatient bill (**Propose concession**, on the inpatient bill), with a reason. It lowers only the patient's part. | Billing executive | Billing head within the limit for concessions (₹25,000 per admission unless changed, counting every concession already approved on the admission); the medical superintendent above it. Each confirms their password again. |
| Approval limit change | A new limit for a role: for an OPD discount, an inpatient concession, or a claim write-off and deductions (**Approval limits**) | Billing head | Medical superintendent (confirms their password again) |
| Rate contract | A vendor's price for an item (a pack size and a rate for a pack, from a date): a new contract, or the end of one (**Rate contracts**) | Purchase officer | Materials manager or Medical superintendent (confirms their password again) |
| Purchase order | An order of packs to a vendor, at the contract rates, to the main store (**Raise a purchase order**) | Purchase officer | Materials manager within the limit for orders (₹2,00,000 unless changed); the medical superintendent above it. Each confirms their password again. |
| Stock adjustment | The differences of a stock count, the write-off of expired stock, or a transit loss (a transfer that arrived short) | Store keeper, Pharmacist or OT nurse (whoever counted, wrote off or received) | Materials manager within the limit for adjustments (₹25,000 unless changed); the medical superintendent above it. Each confirms their password again. |
| Purchase approval limit change | A new limit for a role: for a purchase order or a stock adjustment (**Purchase approval limits**) | Materials manager | Medical superintendent (confirms their password again) |
| Non-formulary medicine | A doctor's request to prescribe or order a medicine outside the formulary for one patient (**Request non-formulary medicine**) | Doctor | Medical superintendent (confirms their password again) |
| Patient merge | Joining two records of one person (a duplicate, or an unknown emergency patient's temporary record and the person's existing record) | Front office, emergency desk or medical records officer | Medical records officer who did not propose it (confirms their password again) |
| Reversal of a patient merge | Undoing a merge that was wrong | Front office, emergency desk or medical records officer | Medical records officer who did not propose it (confirms their password again) |
| Death recorded in error | Undoing a death recorded on the wrong patient or by mistake, only until the body has left the ward. Approving clears the Deceased mark. | A treating doctor or a head of department | Medical superintendent (confirms their password again) |
| Reopen a medical record | Reopening a closed medical record so it can be corrected, with the reason | Medical records officer | Medical superintendent (confirms their password again) |
| Release of copies | Giving copies of a stay's records to the patient, a relative, a legal representative, an insurer, the police, a court or another hospital, with the legal basis | Medical records officer | Another medical records officer, not the one who asked. The medical superintendent alone decides a medico-legal stay, a police requisition or a court order. Each confirms their password again. |
| Change a retention rule | How long one class of records (general, minor, death, medico-legal) is kept, from a start date | Medical records officer | Medical superintendent (confirms their password again) |
| Leave | A member of staff's leave: the kind, the dates and, for each rostered shift inside them, a named cover. When approved, the shifts become **On leave** and the covers are put on the roster. | The person themselves (**My shifts and leave**), or an HR manager or HR executive for someone (**Record leave for someone**) | The nursing superintendent for a nurse; otherwise the head of the person's department; otherwise an HR manager. Never the person on leave. Confirms their password again. |
| Shift swap | Two colleagues of one roster exchange shifts, or one takes the other's shift. | The colleague who **Agree**s to a swap the other proposed (the request is made when they agree) | The nursing superintendent for a unit roster, the head of department for a department roster. Neither of the two people can decide. Confirms their password again. |

These are all the kinds there are. A leave and a shift swap are described in [My shifts and leave](my-shifts-and-leave.md), [Nursing superintendent](roles/nursing-superintendent.md#decide-leave-and-swaps) and [Head of department](roles/head-of-department.md). A merge and its reversal, and the three medical records requests, are described in [Medical records officer](roles/medical-records-officer.md); a death recorded in error in [Doctor](roles/doctor.md) and [Medical superintendent](roles/medical-superintendent.md). Tariff change and Catalogue change do not ask the approver for their password again. Every other kind does.

The three masters kinds (Formulary change, Lab test setup, Imaging study setup) are the hospital's starting choice: the medical superintendent approves medicines, dose rules and vendors, a pathologist approves lab setups and a radiologist approves imaging setups. The hospital may decide differently. See the role guides: [Pharmacist](roles/pharmacist.md), [Lab technician](roles/lab-technician.md), [Pathologist](roles/pathologist.md), [Radiology desk](roles/radiology-desk.md), [Radiographer](roles/radiographer.md), [Radiologist](roles/radiologist.md), [Medical superintendent](roles/medical-superintendent.md).

In every case, **the person who asks can never decide**. The system refuses it, even if that person also holds the deciding role. See [Why you can never approve your own](#why-you-can-never-approve-your-own).

### Approve as they are

The lab's reference ranges, the dose rules and the imaging setups that arrive with the system are **Provisional**. They become **Approved** through a request that carries the current values unchanged, with a note such as "Approve as they are": the approver sees "Nothing is changed" and approving writes them as a new approved version. A request that was written from a version which another approval has since replaced cannot be approved. The request page warns "Approving would now be refused", the Inbox shows "Cannot be approved: master changed", and approving says "Another version was approved after this was written, so this cannot be approved now. Reject it with a note; the proposer writes it again from the current version." Reject it with a note and the proposer proposes again.

Only one change to the same medicine, generic or vendor can wait at a time. A second proposal is refused with "A change to this is already waiting for approval. Wait for it to be decided, or ask its proposer to withdraw it." A lab test or imaging study can likewise have only one setup waiting ("This already has a setup. Reload the page."). New dose rules, new lab ranges and new imaging study versions are different: two requests can wait side by side. Once one of them is approved, the others show "Cannot be approved: master changed"; the approver rejects them with a note, and the proposer proposes again from the new version.

### Deposit waiver and deposit refund

A **Deposit waiver** shows the patient, the admission, the bed class, the deposit asked, what has been deposited and **Short by (the amount to be waived)**, with the reason. If the cashier takes some of the deposit before it is decided, the waiver covers only what is still short. If the admission changed or the deposit has been met meanwhile, a red box says so, the Inbox shows "Cannot be approved: admission changed" or "Cannot be approved: deposit already met", and you reject it with a note. See [Billing head](roles/billing-head.md#decide-a-deposit-waiver-deposit-waiver).

A **Refund** of a deposit shows the **Admission** and "Refund of" "Advance deposit (RC-...)". For a cancelled admission it is the whole deposit; after a final bill it is the deposit left over, shown with the **Final bill** number, and each deposit receipt has its own request. Approving it reverses no charge. If the final bill was made again, approving is refused: reject it and the billing desk asks again. See [Billing head](roles/billing-head.md#decide-the-refund-of-a-deposit).


### Discharge credit

A **Discharge credit** shows the **Patient**, the **IP number**, the **Final bill**, **Amount due covered by the credit** (worked out by the system), the **Payer**, the **Reason** (**Payer will pay** or **Dues accepted**), the **Payer's approval reference** and the **Note**. "Approving lets the patient leave with this amount unpaid at the desk. No money is taken. If the final bill is made again, the approval stops counting and a new one is needed." If the final bill was made again since, the request says "Approving would now be refused": reject it with a note. See [Billing head](roles/billing-head.md#decide-a-discharge-credit-discharge-credit).

### Change of payer, package change, package on an admission and claim write-off

All four are proposed by a billing executive and decided by the billing head, who is asked for their password again. Each Review shows who and what, the reason, and a note about what approving does; the steps are in [Billing head](roles/billing-head.md#decide-a-payer-change-payer-change).

- **Change of payer:** shows **Patient**, **IP number**, **Payer now**, **Payer proposed** and **Reason**. If a charge or bill now exists, the patient has left the ward, a package is attached or an insurance case already has a step, the Review says "Approving would now be refused" with that reason.
- **Package change:** shows the **Change**, **Package**, **Payer**, **Price** (old, arrow, new), the dates, the version's **Included bed days**, **Includes** and **Not included**, and the **Reason**. Refused when another change to the package was approved after it was proposed.
- **Package on an admission:** shows **What** (**Attach package** or **Remove package**), **Patient**, **IP number**, **Package**, **Package price (payer)**, **Included bed days**, **Includes** and **Reason**. Refused when the package or the payer's price changed since.
- **Claim write-off:** shows **Patient**, **IP number**, **Payer**, **Payer will pay credit**, **Payments received**, **Deductions recorded**, **Amount to write off** and **Reason**. Refused when a payment or a deduction was recorded after it was proposed.

A **Discharge credit** that came from an insurance case also shows a box **From the insurance claim** (**Payer**, **Final approval reference**, **Final approved by the payer**, **Payer pays**, **Patient paid**).

### Inpatient concession, approval limit change, and the limits

The billing head and the medical superintendent decide money requests only up to a limit. The limits in force are on **Approval limits**; by default the billing head has ₹5,000 for a **Discount**, ₹25,000 for an **Inpatient concession** (counting every concession already approved on the same admission) and ₹25,000 for a **Claim write-off** (counting the write-off and every deduction), and the medical superintendent has no limit. A request above the head's limit shows the badge "Above your limit: the medical superintendent decides" to the head, who can neither approve nor reject it. Both are in the superintendent's Inbox. After an approval or rejection above the limit, the head sees the refusal in the table at the end of this page.

- **Inpatient concession:** shows **Patient**, **IP number**, **Payer**, **Concession**, "Concessions already approved on this admission", "The patient owes now", "The payer pays", "The patient pays", **Reason** and **Note**. It lowers only the patient's part. A final bill already made stops being current. Refused (the alert "Approving would now be refused") when the bill changed since.
- **Approval limit change:** shows **Role**, **Covers**, **Limit now**, **Limit proposed** and **Reason**. Approving ends the limit now and starts the new one from today. Refused when another change to the same limit was approved since.
- **Claim write-off:** now also shows a table **Deductions** and the amount counted against the limit. The write-off may be ₹0 when the claim is closed only because of deductions.

See [Billing head](roles/billing-head.md#decide-an-inpatient-concession-inpatient-concession), [Medical superintendent](roles/medical-superintendent.md#billing-decide-above-the-billing-heads-limit-and-approve-limit-changes) and [Billing executive](roles/billing-executive.md#propose-a-concession-on-an-inpatient-bill).

### Leave and shift swap

A leave is decided by the nursing superintendent, the head of department or an HR manager (see the table above); a swap by the keeper of its roster. Both confirm their password again.

- **Leave:** the Review shows the person, the kind, the dates, the reason, a table of the shifts inside the leave with each named cover (**No cover** where there is none), and "Every shift has a cover.", "1 shift has no cover. It shows as short-staffed on the roster." or "N shifts have no cover. They show as short-staffed on the roster.". Approving puts the shifts on leave and the covers on the roster; a shift with no cover becomes a shortfall for the roster's keeper. The Inbox line shows only the name and the dates, never the kind or the reason. The reason is read only by the person, HR and the decider: for anyone else the request page says it is not found. The Inbox may list a leave to every approver who holds the leave permission, but only its decider sees **Approve** and **Reject**; nobody decides their own leave. If a named cover has since been put on another shift, the request shows "This request can no longer be approved" and the badge "Cannot be approved: a cover is no longer free": reject it with a note, and the person asks again with another cover. "This leave has changed" means the leave was changed after the request was made.
- **Shift swap:** the request is made when the second colleague agrees, so the maker is that colleague, who can **Withdraw request** until it is decided. The Review reads "(name) proposed this swap and (name) agreed." with what each gives ("(name) takes the shift and gives nothing back" for a take-over). Approving moves the shifts between them on the roster. If a shift or a person changed since (a person is on leave or on another shift, no longer active, or a shift has started), the badge reads "Cannot be approved: a shift or a person changed" and the message "This swap can no longer be done: a shift or a person changed. Reject it; the shifts stay as they are." Reject it with a note.

### Bed setup change, and room class and deposit change

- **Bed setup change:** the admission desk asks on **Bed setup**; the medical superintendent decides in the **Inbox**. Nothing changes before approval. Only one change can wait for each ward or bed. A bed can be changed or deactivated only while it is vacant or blocked; a ward can be deactivated only when all its beds are inactive. A ward's code and a bed's code are unique in the whole hospital. See [Admission desk](roles/admission-desk.md#bed-setup-ask-for-a-ward-or-a-bed-to-be-added-or-changed) and [Medical superintendent](roles/medical-superintendent.md#approve-bed-setup-bed-setup-change).
- **Room class and deposit change:** the billing executive asks on **Room classes and deposits**; the billing head decides. A deposit rule that starts **Provisional** becomes **Approved** through a request that carries its current values unchanged (the approver sees a note saying so). See [Billing executive](roles/billing-executive.md#room-classes-and-deposits-propose-a-change) and [Billing head](roles/billing-head.md#decide-a-change-to-a-room-class-or-a-deposit-rule-room-class-and-deposit-change).

If another approval changed the same ward, bed, class or rule after the request was written, approving is refused ("Another change was approved after this was written") and the request stays waiting: the approver rejects it with a note and the proposer asks again.

### Patient merge and its reversal

The two records are shown side by side, with the reason, the warnings the proposer ticked and **Clashes as of now**. The clashes are read again each time you open the request: a red one means "Approving would now be refused", and you reject the request with a note. A merge cannot be approved after either record changed: the badge says "Cannot be approved: records changed". The other badges: "Cannot be approved: records clash", "Cannot be approved: warnings not ticked" and "Cannot be approved: already reversed". A merge or reversal the system refuses to apply says "Not done" with the reason in words, and offers **Reject with a note**: the proposer then starts again.

### Medical records requests

Each of the three shows a line in words when it can no longer be approved, and you reject it with a note:

- **Reopen a medical record:** the record is not closed any more, was closed again, changed since the request, or was reopened already.
- **Release of copies:** the patient's record changed since the request (for example the patient died, or a merge was reversed). A release that only the medical superintendent may decide says so, and another officer cannot approve it.
- **Change a retention rule:** a rule for that class already starts on that date, or the start date has passed.

### Stores requests: purchase orders, adjustments, rate contracts, limits and non-formulary medicines

Five kinds belong to the stores (see [Purchase officer](roles/purchase-officer.md), [Materials manager](roles/materials-manager.md), [Store keeper](roles/store-keeper.md) and [Medical superintendent](roles/medical-superintendent.md#stores-decide-above-the-materials-managers-limit-non-formulary-medicines-and-limit-changes)).

- **Purchase order** and **Stock adjustment** have an amount, and the approver has a limit for each kind. Within their limit the materials manager decides; above it the request waits for the medical superintendent. The materials manager sees "Above your limit: the medical superintendent decides" and can neither approve nor reject it. The limit is exact: one paisa above it is above it. The medical superintendent has no limit unless the hospital sets one.
- **Rate contract:** the Review shows the vendor, the item, the pack and rate and the other contracts for the item. A contract changed in between cannot be approved.
- **Purchase approval limit change:** read like an **Approval limit change** (role, what it covers, limit now, limit proposed, reason). The materials manager proposes, the medical superintendent decides.
- **Non-formulary medicine:** the Review shows the medicine, the reason, the patient, who asked and how long the approval will last (the visit or admission, at most 30 days).
- A **Stock adjustment** from a count cannot be withdrawn by the person who counted it: ask an approver to reject it. Other requests can be withdrawn by their maker while they wait. A **Purchase order** that its maker withdraws is cancelled.

## Where requests are

- **Inbox** (menu, group "Approvals"): requests made by someone else, waiting for your decision. Only people who can decide something have an Inbox. The menu shows how many are waiting, and Home has an "Approvals waiting" tile. The Inbox lists the oldest first ("N waiting, oldest first"), with columns Request, Requested by and Waiting. Under the request title a row shows its summary, which for several kinds is a request number or an amount (a release of copies, a refund, a discharge credit) and not the patient's name: open the request to see the patient. If nothing waits, it says "Nothing is waiting for your decision."
- **My requests** (menu, group "Approvals", and the menu under your name): the requests you made. Choose **Waiting** or **Decided**. Columns: Request, Sent, Status. Status is Pending, Approved, Rejected or Withdrawn, with who decided and when. Home shows "N waiting for approval" on the My requests tile.

The counts update when you come back to the browser window. A request you have open is not updated on its own: reload the page to see its latest state.

<!-- screenshot: the Approvals inbox with two requests waiting -->

## Opening a request

Select a request in the Inbox or in My requests. The request page shows:

- the kind of request as its title (for example "Tariff change"), its status, and a one-line summary;
- who asked and when ("Requested by", with "(you)" if it was you), and, once decided, who decided, when, and their note;
- the details to check. Each kind shows what matters for it: old and new prices, the catalogue before and after, the line, the amount and the reason (discounts and refunds), the role and the login, the registration and the staff member, or, for the masters, the current value against the proposed one with the changed fields highlighted (for lab ranges, band by band). On a decided request, "Current" is the value as it is after the decision, not the value before it.

## Approving

1. Open the request and check the details. Each kind tells you what to check (see the guide for your role).
2. Select **Approve**.
3. Add a note if you want, in **Note (optional)**.
4. Select **Confirm approval** (or press Ctrl+Enter). Press Esc, or select **Cancel**, to go back without deciding.
5. For every kind except Tariff change and Catalogue change, the "Confirm it is you" box asks for your password (and your two-step code, if you use two-step login; Privileged access always needs both). See [Getting started](getting-started.md#confirm-it-is-you).
6. The page shows "Approved." The change happens at once: a price is set from its start date, a role is given, a registration counts.

## Rejecting with a note

1. Open the request and select **Reject**.
2. In **Why are you rejecting it? (the requester sees this)**, write why. A note is required (at least 3 characters), so the requester knows what to correct: "Say why, so the requester can correct it".
3. Select **Confirm rejection**. The page shows "Rejected."

Nothing changes. The requester sees your note on the request in My requests. If the change is still wanted, they make a new request.

## Withdrawing your own request

While your request is still Pending, you can take it back, for example if you made a mistake.

1. Open it from **My requests**.
2. Select **Withdraw request**.
3. Add a note if you want, in **Note (optional)**, and select **Confirm withdrawal**. The page shows "Withdrawn."

Nothing changes. Once a request is approved or rejected, it can no longer be withdrawn.

## Requests that cannot be approved ("blocked")

Sometimes something changes after a request was made, and approving it would now break a rule. The request then shows a red badge such as:

| Badge | What happened |
|---|---|
| Cannot be approved: date passed | A price change's start date has passed. Prices are never changed in the past. |
| Cannot be approved: login disabled | The login the request is about has been disabled. |
| Cannot be approved: role already held | The login already has that role. |
| Cannot be approved: unit inactive | The unit the role was for is no longer active. |
| Cannot be approved: end date passed | The role's last day has passed. |
| Cannot be approved: last IT admin | The change would leave the hospital without an active IT administrator. |
| Cannot be approved: separation of duties | The role would let one login both keep staff records and give out access. |
| Cannot be approved: role unavailable | The role no longer exists. |
| Cannot be approved: staff member left | The staff member has left the hospital. |
| Cannot be approved: staff member renamed | The staff member's name was changed after the registration was entered. HR enters it again under the current name. |
| Cannot be approved: registration expired | The registration's last valid day has passed. |
| Cannot be approved: registration needed | The role needs a current verified professional registration, and the person has none. |
| Cannot be approved: master changed | A medicine, dose rule, vendor, lab setup, imaging setup, ward, bed, bed class or deposit rule was changed by another approval after this request was written. |
| Cannot be approved: records clash | A patient merge or reversal now has a blocking clash (for example one of the records was merged elsewhere). |
| Cannot be approved: records changed | One of the two patient records changed after the merge was proposed. |
| Cannot be approved: warnings not ticked | A warning now applies to the merge that the proposer did not tick. |
| Cannot be approved: already reversed | The merge was already reversed. |
| Cannot be approved: already exists | A new ward's code, or a new bed's code, is now taken. |
| Cannot be approved: bed in use | The bed is no longer vacant or blocked. Approve once it is free, or reject. |
| Cannot be approved: ward has active beds | A ward cannot be deactivated while any bed in it is active. |
| Cannot be approved: ward not active | A bed cannot be reactivated in an inactive ward. |
| Cannot be approved: payer change no longer allowed | A payer change: a charge or a bill now exists, the patient has left the ward, a package is attached, or the insurance case has a step. |
| Cannot be approved: package changed | A package change or a package on an admission: another change to the package was approved after this one was written, or the payer's price or version changed. |
| Cannot be approved: claim changed | A claim write-off: a payment or a deduction was recorded after the write-off was proposed. |
| Above your limit: the medical superintendent decides | A discount, an inpatient concession or a claim close is more than your approval limit (the billing head's), or a purchase order or a stock adjustment is more than the materials manager's limit. You can neither approve nor reject it: it waits for the medical superintendent. |
| Cannot be approved: the bill has changed | An inpatient concession: the patient's position changed after it was proposed (a settlement, a credit, the final approval). Reject it, and propose again if still needed. |
| Cannot be approved: the limit changed since | An approval limit change: another change to the same limit was approved after this one was proposed. |
| Cannot be approved: not a room service | The room service chosen is no longer an active accommodation service. |
| Cannot be approved: rate contract changed | A purchase order or a rate contract: a contract of the order's vendor changed or ended after the order was raised, or the vendor or an item was made inactive. Reject it; the purchase officer raises it again. |
| Cannot be approved: stock moved | A stock adjustment: stock of a batch moved after the count, so approving would take it below zero. Reject it; the batch can be counted again. |
| Cannot be approved: visit or admission ended | A non-formulary medicine: the visit or admission it was for has ended. |
| Cannot be approved: medicine changed | A non-formulary medicine: the medicine was changed (for example made inactive or put in the formulary) after the request. |
| Cannot be approved: a cover is no longer free | A leave: a colleague named as a cover is now on another shift at that time, or can no longer be rostered. Reject it; the person asks again with another cover. |
| Cannot be approved: a shift or a person changed | A shift swap: a shift was changed, has started or was taken off, or one of the two people is on leave, on another shift or no longer active. Reject it; the shifts stay as they are. |

A blocked request does not go away on its own. **Reject it with a note** (if you decide), or **withdraw it** (if it is yours), and make a new request if the change is still needed.

## When approving is refused ("Not done")

If something changed between opening the request and confirming, the system refuses and shows a "Not done" box with the reason, and usually a **Reload the request** button. Some boxes also offer **Reject with a note**. Common reasons:

| Message | What to do |
|---|---|
| Already approved (by someone else). / Already withdrawn (by someone else). | Someone got there first. Nothing more to do. |
| This request is not the one on your screen. Reload it. | Reload, read it again, then decide. |
| Someone else must decide a request you made. | You cannot decide your own request. |
| You cannot approve or reject a request about your own login. | Another IT administrator must decide it. |
| You cannot approve or reject a request about your own registration. | Another HR manager must decide it. |
| This is above your approval limit, so you can neither approve nor reject it. The medical superintendent decides. This request is for ₹X; your limit is ₹Y. | Leave it for the medical superintendent. The request is in their Inbox too. |
| Not done: your password was not confirmed. | You cancelled "Confirm it is you". Approve again and confirm. |
| Set up two-step login before approving privileged access. | Set up two-step login first (menu under your name, Security). |
| This change was meant to start on (date). It can no longer be approved: reject it with a note so it is proposed again. | Reject it. The billing executive proposes it again with a new start date. |
| Prices changed since this was proposed (lines ...). Reject it; the requester proposes again. | Reject it with a note. |
| Another version was approved after this was written, so this cannot be approved now. Reject it with a note; the proposer writes it again from the current version. | Masters only. Select **Reject with a note**. |
| This service has a setup now. Reject this request. | A lab or imaging setup that was proposed for a service which got a setup meanwhile. Reject it. |
| This code or name is taken now. Reject this request; the proposer chooses another. | Reject it. |
| A record changed after this was prepared. Choose the two records again to see them as they are now. Reject this request; the proposer can start again. | Patient merge. Select **Reject with a note**. |
| This merge cannot go ahead yet: see the red lines and resolve them first. Reject this request; the proposer can start again. | Patient merge or reversal. Select **Reject with a note**. |
| This generic has active medicines, so it cannot be deactivated. Reject this request. | Reject it. |
| The values break a rule (for example a range or dose that does not hold together). Reject this request with a note. | Reject it with a note. |

The guides for [billing head](roles/billing-head.md), [HR manager](roles/hr-manager.md) and [IT administrator](roles/it-administrator.md) list the messages for their kinds of request. The masters kinds are covered in the guides of the roles that approve them (medical superintendent, pathologist, radiologist).

## Why you can never approve your own

- Your own requests never appear in your Inbox.
- If you open one, it offers only **Withdraw request**, never Approve or Reject.
- The system refuses it anyway if someone tries ("Someone else must decide a request you made.").
- A request about your own login, or your own registration, cannot be decided by you either, even if someone else made it.

A second person's check only works if the second person is really someone else.

## Good practice

- **For the person asking:** say why in the note. Leave the approver enough time: a price change that is not approved before its start date can no longer be approved.
- **For the person deciding:** check the details against the source (the price agreement, the council's register, the person's identity). Do not approve something just because it is in your Inbox. Write a clear note when you reject.
- **Old requests:** requests do not expire. If a request has waited a long time, ask the requester whether it is still needed; reject or withdraw what is no longer wanted.
