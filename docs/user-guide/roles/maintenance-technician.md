> For maintenance technicians (role "Maintenance technician"). Describes the system as of 2026-12-23.

# Maintenance technician guide

Your job in the system: see the faults assigned to you, say when you start, say when you wait for a part, and record what you did when the work is done. You do not see patients, bills or the other technicians' work. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You repair the building's fittings and plant (electrical, plumbing, civil, carpentry, air conditioning, lifts, medical gas and the like). In the hospital's workflows document you are in Facilities, **Maintenance request**: the step "work done" after the facilities manager assigns the request and before the ward signs it off.
- **You are responsible for:**
  - Working the requests assigned to you, most urgent first (Critical, then High, Normal, Low).
  - Selecting **Start work** when you begin, and **Work done** only when the work is really done.
  - Writing in **Action taken** what you did, so the ward can judge it.
  - Telling the system when you wait for a part (**Waiting for parts**) and when it comes (**Parts received**).
- **Your day:**
  - *Start of the day:* Open **My work**. It lists what is assigned to you.
  - *During the day:* For each request, open it, read **Where** and **What is wrong** (and look at the **Photo**), go to the place, select **Start work**, do the work, then select **Work done**.
  - *End of the day:* Check no request you worked is left at **Assigned** or **In progress** by mistake. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Facilities manager (assigns the request and sets its priority; you see it only in **My work**, nobody is messaged, so look at the list or ask); the person who raised the fault (see [My maintenance requests](../my-maintenance-requests.md)).
  - *Your work goes to:* the person who raised the request and the ward in-charge (they sign the work off as **Fixed**, or send it back as **Not fixed** to you); the Facilities manager (reads **Work done** and can close a request nobody signed off after 72 hours). Faults in medical equipment go to the Biomedical engineer, not to you.
- **Approvals:** None. You do not propose or approve anything.
- **What the system records under your name:** Each time you start, wait for parts, receive them or mark work done, with the time and your note. Use only your own login, never share your password, and log out on a shared computer.
- **Rules you must follow:**
  - You see and work **only requests assigned to you**. A request you were not given, or one that does not exist, gives "This is not there any more, or it is not yours to see."
  - Never sign off work you did: the system refuses it. The raiser or the ward in-charge signs it off.
  - A request you raised yourself cannot be assigned to you: another technician works it.
  - Do not write patient names or amounts of money in a note. **Parts used (optional)** is text only.
- **Outside the system today:** Getting spare parts, the cost of the work, issuing tools and keys, and the job card on paper if the hospital uses one. Keep doing these as the hospital does today.
- **Who to ask:** For login or access problems, an IT administrator. For work questions, the Facilities manager.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again.
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out on a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and a fault you notice yourself in [My maintenance requests](../my-maintenance-requests.md) (**Report a fault**). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## What you see

- **Menu:** Home; under "Facilities": **My work**. Under your name: **My maintenance requests**, **My shifts and leave** and **My training**.
- **Counts on the menu:** **My work** shows how many requests are assigned to you and not done. It updates every 60 seconds.
- You do not see the queue of other technicians, **Assets**, the priority limits or any patient.

## My work

Open **My work**. The page says: "The requests assigned to you. Open one to start work, flag that you wait for parts, or mark the work done." The select **Show** offers **To do**, **Waiting for sign-off** (your work that is done and not yet signed off) and **All**. The table **My work** shows the request number, priority, state, where, kind of work, when raised and who it is assigned to. "Nothing is assigned to you here." means the list is empty.

Select a request number to open its page, titled **Request MR-...**. It shows **Where**, **Kind of work**, **Asset**, **Raised ... by**, **What is wrong**, the **Photo**, **Assign by** and **Done by** (the times the request must be assigned and done by) and **What happened**. Badges: **Repeat fault** (the same asset had other requests in the 30 days before: look for the cause), **Overdue: not done in time**, **Escalated** and **Waiting for parts**.

## Do the work

1. **Start work.** On a request that is **Assigned**, select **Start work**. The state becomes **In progress**.
2. **Waiting for parts** (optional). If you need a part, select **Waiting for parts**, write **What are you waiting for** and select **Mark waiting for parts**. When the part comes, the same button reads **Parts received**: select it and confirm **Mark parts received**. The dialog says "The parts have come. Work continues; the time limit never stopped." Waiting for parts **does not stop the clock**: the request still becomes **Overdue** and **Escalated** if it takes too long.
3. **Work done.** Select **Work done**. The dialog asks **Action taken** (10 to 1000 characters) and **Parts used (optional)** ("A note only. Do not write amounts."); select **Mark work done**. The state becomes **Waiting for sign-off**.
4. **Not fixed.** If the raiser or ward in-charge signs it off as **Not fixed**, it comes back to you, **Assigned**, with their reason in **What happened** ("Sent back as not fixed: n times."). Read the reason, go back, and repeat from **Start work**.
5. **Fixed.** The request becomes **Closed**. If nobody signs off, the facilities manager may close it after 72 hours as **Closed without sign-off**: tell the ward to sign off.

If someone else changes the request while you look (the manager gives it to another technician, or cancels it), the system says "This request was just changed by someone else, so this cannot be done now. Reload it and look again."

## Messages you may see

| Message | What to do |
|---|---|
| Only the technician it is assigned to can do this. Only the person who raised a request can add its photo. | The request is not assigned to you (any more). Reload. |
| This request was just changed by someone else, so this cannot be done now. Reload it and look again. | Reload the request and look at its state. |
| Nobody signs off work they did or were assigned. Ask the person who raised the request, or the ward in-charge. | Ask the raiser or the ward in-charge to sign off. |
| This is not there any more, or it is not yours to see. Reload the page. | The request is not yours. Go back to **My work**. |
| Your login is not linked to an active staff record, so you cannot raise or see requests here. Ask HR. | HR links your staff record. |
| You do not have access to do this. Ask IT if you need it. | Ask IT to give your login the Maintenance technician role. |

## Not in the system yet

Messages to you when a request is assigned, the cost of the work, spare-parts stock and the job card are not built. Keep doing them as the hospital does today.
