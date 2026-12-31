> For every member of staff whose login is linked to a staff record: nurses, doctors, HR, store staff, everyone. Describes the system as of 2026-12-23.

# My maintenance requests

**My maintenance requests** is where you report a fault (a leaking tap, a dead socket, a lift that is stuck, a bed fan that does not turn) and follow it until it is fixed. You need no special role: any login linked to a staff record has it. Logging in and out is in [Getting started](getting-started.md). Your shifts and leave are in [My shifts and leave](my-shifts-and-leave.md), and your training in [My training](my-training.md).

Maintenance work in the hospital goes through four steps, and you take part in the first and the last: you **report** the fault; the facilities manager (or, for medical equipment, the biomedical engineer) **assigns** it to a technician with a priority; the technician does the work and marks it **done**; then you, or the ward in-charge, **sign it off** as fixed.

## Open it

Select your name at the top right and choose **My maintenance requests** in the menu under it. (It is not in the left-hand menu, and the menu offers it only to a login linked to a staff record.) The page is titled **My maintenance requests** and says: "The faults you reported and where each one stands. When work is done, you or the ward in-charge sign it off."

If your login is not linked to a staff record, the page says: "Your login is not linked to a staff record, so you cannot report a fault here. Ask HR." HR links the record; IT cannot. The system takes who you are from your login: you can never report a fault in someone else's name or see someone else's list.

## Report a fault

1. On **My maintenance requests**, select **Report a fault**. The page says: "Tell maintenance what is wrong and where. Do not write patient names in the place or the description."
2. Choose the **Unit** (option "Choose the unit"): the ward, department or area where the fault is.
3. Write the **Exact place**, for example Room 4, bathroom. Do not write patient names.
4. **Asset** is optional ("Equipment of this unit that is faulty"). Choose the unit first; the list then shows that unit's equipment as "code name", or "No particular asset". If you choose a piece of medical equipment, **Kind of work** is set to **Biomedical equipment** and locked: "Biomedical equipment is always reported as Biomedical equipment."
5. Choose the **Kind of work** (option "Choose the kind of work"): Electrical, Plumbing, Civil, Carpentry, Air conditioning, Lift, Medical gas, Biomedical equipment or Other.
6. Describe **What is wrong** (10 to 1000 characters; do not write patient names).
7. Choose the **Suggested priority**: Critical, High, Normal (the starting choice) or Low. The hint says: "The facilities manager decides the final priority." Choose Critical only for a danger to a patient or a failure of something life-supporting; a Critical request that nobody picks up in time is escalated (see below).
8. Add a photo if it helps (below), then select **Raise request**. The request opens with a number like MR-2627-000001 and the state **New**.

If you press **Raise request** twice (or the connection drops and you retry) only one request is made.

### The photo

The block is called **Photo (optional)** and says: "Do not photograph patients. Photograph only the fault."

- Select **Choose a photo**, then choose a file; **Choose another photo** replaces it and **Remove the photo** drops it. You see **Preview of the photo** before you send it.
- It must be a **JPEG, PNG or WebP** photo of at most **2 MB**. The system looks at what is inside the file, not at its name, so renaming a document to .jpg does not work. A file over the size says: "The photo is over 2 MB. Take it again at a lower size." A file that is not one of these types, or is damaged, says: "This is not a JPEG, PNG or WebP photo, or the file is damaged. Choose another photo." In both cases the request is not lost: you can choose another photo.
- Phone photos carry hidden information, such as where and with what device the photo was taken. The system removes it before it keeps the photo. (It also drops the colour profile, so a colour may look slightly different.)
- A request has **one photo**. If you raised the request without one, you can add it while the request is still **New**: open the request, choose the photo under **Add a photo** and select **Upload the photo**. Only you (the person who raised it) can add it.
- If the photo fails to send after you raised the request, the request still exists: the page opens it, and you can add the photo from there.
- The photo is kept in the hospital's database with the request, and shown only to people who may read that request (the person who raised it, the technician, the facilities manager or biomedical engineer, the medical superintendent, the quality team, and the sign-off nurse of the unit). The hospital has not yet decided how long photos are kept; today they stay with the request.

## Follow your requests

**My maintenance requests** lists what you reported, with the button **Report a fault**. The **Show** select offers All, Open and Closed. The table, also called **My maintenance requests**, shows the request number, priority, state, where, kind of work, when raised and who it is assigned to ("Not assigned" until the manager assigns it). With none yet it says "You have not reported any fault yet."

Select a request number to open its page, titled **Request MR-...**. It shows **Where**, **Kind of work**, **Asset**, **Raised ... by**, **Assigned to** ("Not assigned yet"), **What is wrong**, the **Photo**, **Work done** (what the technician did and, if written, "Parts: ...") and **What happened**: every step with its time and who did it ("by the system" is the automatic escalation).

The state tells you where the request stands:

| State | What it means | What you do |
|---|---|---|
| **New** | Reported; nobody is assigned yet. | Wait. You can add the photo, or cancel the request if it was a mistake. |
| **Assigned** | A technician has been chosen and given a priority. | Wait. |
| **In progress** | The technician started. The badge **Waiting for parts** means the work waits for a spare part. | Wait. |
| **Waiting for sign-off** | The technician says the work is done. | Check it, then sign it off (below). |
| **Closed** | Signed off as fixed (or closed without sign-off: see below). | Nothing. |
| **Cancelled** | The request was withdrawn. | Nothing. |

Other badges you may see:

- **Overdue: not assigned in time** and **Overdue: not done in time**: the request has waited longer than the limit for its priority. The starting limits are, to assign and to finish: Critical 30 minutes and 4 hours; High 2 hours and 24 hours; Normal 8 hours and 3 days; Low 24 hours and 7 days. The facilities manager can change them (**Priority limits**).
- **Escalated**: the request was overdue, so it now shows on the facilities manager's **Escalated** tab (and, if Critical, on the medical superintendent's **Critical maintenance** list). **Nobody is sent a message**: there is no SMS or email in the system yet. If a fault is urgent, also tell the facilities manager in person.
- **Repeat fault**: the same asset has had two or more other requests in the 30 days before this one. It is a flag for the manager, not a problem with your request.
- **Closed without sign-off**: see below.

Nobody is told when the work is done, so look at **My maintenance requests** from time to time. If you are a ward nurse or other sign-off holder, **Sign off** in the menu counts the requests waiting for you.

## Sign off the work

When a request of yours is **Waiting for sign-off**, go and look at the place.

1. Open the request and select **Sign off**. The dialog is **Sign off the work**, with the question **Is it fixed?**.
2. Choose **Fixed** and select **Sign off**. The request becomes **Closed**.
3. If it is not fixed, choose **Not fixed**: the page says "It goes back to the same technician." Write **Why it is not fixed** (at least 10 characters) and select **Sign off**. The request goes back to **Assigned**, and the count of times it was sent back as not fixed goes up ("Sent back as not fixed: n times.").

Who may sign off: **you** (the person who raised the request), or a nurse or head of department whose login holds sign-off for that unit (the ward in-charge); see **Sign off** in the menu of those roles. **Never the person who did the work.** If you are the technician who marked it done, the system says: "Nobody signs off work they did or were assigned. Ask the person who raised the request, or the ward in-charge."

Do not leave it waiting: after **72 hours** the facilities manager may close a request **without sign-off**, with a note. It is then marked **Closed without sign-off** in the lists and reports, and nobody has confirmed the fault is gone.

## Cancel a request

If you raised a request by mistake, open it while it is **New** and select **Cancel the request**, write **Why the request is cancelled** and confirm (the other button is **Keep the request**). The facilities manager can cancel any request before the work is done. A cancelled request is not counted as an earlier fault in the repeat-fault flag.

## Messages you may see

| Message | What to do |
|---|---|
| Your login is not linked to a staff record, so you cannot report a fault here. Ask HR. | HR links your staff record to your login. |
| The photo is over 2 MB. Take it again at a lower size. | Take the photo again at a lower size, or choose another. |
| This is not a JPEG, PNG or WebP photo, or the file is damaged. Choose another photo. | Choose a real photo file. |
| This request already has its photo. | A request has one photo. |
| This request was just changed by someone else, so this cannot be done now. Reload it and look again. | Reload the request; the state moved (for example the manager cancelled it). |
| Only the technician it is assigned to can do this. Only the person who raised a request can add its photo. | You tried to do the technician's step, or to add a photo to a request you did not raise. |
| Nobody signs off work they did or were assigned. Ask the person who raised the request, or the ward in-charge. | Ask another person to sign off. |
| This is not there any more, or it is not yours to see. Reload the page. | You opened a request you may not read. Go back to **My maintenance requests**. |
| You do not have access to do this. Ask IT if you need it. | Ask IT. |

## What is not in the system

- A message to you when the request is assigned, done or escalated: look at the page.
- The cost of a repair: no amount is kept on a request; the note **Parts used (optional)** is text only.
- Housekeeping cleaning rounds, biomedical waste and licences are not faults: they have their own screens (**Cleaning rounds**, **Waste bags**, **Licences**; see the guide for your role). A nurse asks for an extra cleaning on **Extra cleaning** (or **Ask for cleaning** on **Cleaning rounds**), not as a maintenance request.
