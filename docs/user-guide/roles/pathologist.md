> For pathologists (role "Pathologist"). Describes the system as of 2026-12-22.

# Pathologist guide

**A pathologist releases verified results that need a pathologist, amends a released report with a reason, sees every open critical value, and approves the lab's test setups and reference ranges.** You never release a result that you entered or verified yourself. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the doctor of the laboratory. You release results that need a pathologist, amend released reports, oversee critical values, and approve the lab's test setups and reference ranges. Laboratory step 6 (release, where a pathologist is required) is yours, and you can record a critical value call (step 7) as well.
- **You are responsible for:**
  - Releasing verified results that need a pathologist, after reading the values, flags and delta.
  - Amending a released report when it was wrong, with a written reason.
  - Overseeing every open critical value, and recording who was told if you tell the doctor yourself.
  - Approving or rejecting the lab's test setups, reference ranges and release rules, after checking them against your method sheets.
  - Keeping your professional registration current with HR.
- **Your day:**
  - *Start of the day:* Log in. Open **Lab worklist** on **Awaiting pathologist**. Open **Critical values** and check what is overdue. Open the **Inbox** for setups waiting for you.
  - *During the day:* **Open** each result and **Release** it. **Amend** a released report if needed. Decide the requests in the **Inbox**.
  - *End of the day:* Check that **Awaiting pathologist** is empty and that no critical value is left open. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Lab technician (verified results that need a pathologist, and test setup proposals); another Pathologist (setup proposals); the Billing executive (a new test added to the catalogue shows as **Not set up** in **Test setup**).
  - *Your work goes to:* the Doctor (released and amended reports, and the call about a critical value when you make it); the Lab technician (your decision on each setup proposal: after a rejection they propose again).
- **Approvals:** You approve the lab's test setups, new ranges and release rules, when proposed by anyone but you. You can also propose them yourself, and a different pathologist approves. Nobody can approve their own request.
- **What the system records under your name:** Who released each result, who amended a report with the reason and time, who opened a report, who recorded a critical value call, and who approved or rejected each request. Use only your own login, never share your password, and log out (or lock the screen) on a shared computer.
- **Rules you must follow:**
  - Never release a result that you entered or verified yourself.
  - Write a clear reason for every amendment. The doctor sees it.
  - Check ranges against your method sheets before you approve them; give a note the proposer can act on when you reject.
- **Outside the system today:** Sending a released result to the patient's SMS link and connecting the analysers are not built. Microbiology cultures are not built.
- **Who to ask:** For login or access problems, an IT administrator. For registration problems, HR. For anything else, your department head.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions, such as approving a lab test setup, the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login).
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.
- The Pathologist role works only while your professional registration is verified and current. HR enters it and an HR manager verifies it.
- You propose and approve test setups, so also read [Approvals](../approvals.md).

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## Before you can use the Pathologist role

The Pathologist role works only while you have a **current, verified Medical (doctor) registration** in the system.

1. Give HR your registration certificate. HR enters your council, registration number and dates on your staff record.
2. An HR manager (never the person who entered it) verifies it.
3. IT then gives your login the Pathologist role.

## What you see

- **Menu:** Home; under "Laboratory": **Lab worklist**, **Critical values** and **Test setup**; under "Approvals": **Inbox** and **My requests**.
- **Home tiles:** **Lab worklist**, **Critical values**, **Test setup**, "Approvals waiting" (the number of requests for you to decide) and **My requests** (your own proposals, waiting or decided).

## Release a result

1. Open **Lab worklist** and the **Awaiting pathologist** tab: the verified results of tests that need a pathologist (for example a blood count, liver or kidney tests), urgent first.
2. Select **Open**. Read the parameters: value, unit, **Reference range**, **Flag** and **Delta** (with the previous value). **Entered by** and **Verified by** are shown.
3. Select **Release**. The page says "Report version 1 is released to the doctor." The doctor sees the values on the **Lab results** card.

Rules, and why:

- **Not the same person.** The person who entered or verified a result cannot release it ("Someone else must release this test: not the person who entered or verified it."). The database refuses it too.
- A released report is frozen: it can only be amended, never changed or deleted.
- Reference ranges are **provisional** until you and your colleagues approve them (see [Approve a test setup](#approve-a-test-setup)). Every report made with provisional ranges carries "Reference ranges are provisional, pending the pathologists' approval"; once a set of ranges is approved, new reports made with it do not.

## Amend a released report

1. Open the test (from the **Released today** tab, or from a report's page) and select **Amend**.
2. Change the values that were wrong; every parameter must have a value.
3. Write the **Reason for the amendment** (at least 5 characters). The doctor sees it.
4. Select **Save amendment**. This writes the next report version (2, 3, ...). The doctor sees **Amended** with your reason. Earlier versions stay readable: **Report versions** lists them, and each opens on the report page.

## Reports

Open a version from **Report versions** to see the **Lab report** page: the values, the people involved, the amendment reason and every version, with **Print report**. Opening a report is recorded with your name.

## Critical values

**Critical values** shows every open entry: overdue (30 minutes or more without anyone told) first, in red. You oversee them, and you can also select **Record who was told** (name, role, how, read-back), the same as the technician. The menu shows the overdue count. Every critical value also has an **alert** that goes to the ordering doctor, then, after 30 minutes without an acknowledgement, to the heads of that doctor's department, and 15 minutes later to the medical superintendent (see [My incidents and alerts](../my-incidents-and-alerts.md)). When you **Record who was told**, the entry closes and its alert is settled (**Settled by its source**), so it leaves those bells. Nobody is sent an email or SMS: look at the screen and the bell.

## Test setup

**Test setup** lists every lab test with its state (**Not set up**, **Waiting for approval**, **Provisional**, **Approved**). You can propose a test's setup, new ranges or who releases it exactly as a lab technician does: see [Test setup](lab-technician.md#test-setup) in the lab technician guide. A test missing from the list is added by billing first. Whatever you propose, a **different** pathologist approves: nobody approves their own proposal.

## Approve a test setup

Open the **Inbox**: requests titled **Lab test setup** are waiting for you. General steps are in [Approvals](../approvals.md).

- **A new setup** shows the container, who releases, the parameters, and a table **Ranges by parameter** with each parameter's bands (sex, age in days, low and high) and critical and delta limits. A text parameter says **Text result**.
- **New ranges** show the same table with **Before** and **After** for each parameter; a parameter that changes is highlighted and marked **Changed**. The request says which version it was written from ("Written from version 1 (provisional)."). If nothing differs, it says "Nothing is changed: approving makes these ranges the approved version as they are": that is how the provisional ranges become approved.
- **A change to who releases** shows the old and new answer.

Check the ranges against your method sheets, then **Approve** and **Confirm approval**; the system asks for your password again ("Confirm it is you"). **Reject** needs a note the proposer can act on. Approving writes the new ranges as the next version, **Approved**; results entered afterwards are checked against it, and results already entered keep the version they were checked against. A setup for a test that was Not set up makes it orderable.

If a newer set of ranges was approved first, the page warns "Approving would now be refused" and approving says "Another version was approved after this was written": reject it with a note; the proposer writes it again from the current version.

## Messages you may see

| Message | What to do |
|---|---|
| Another change was approved after this was written. Withdraw this request and propose it again from the current version. | Shown when you send: a newer set of ranges was approved while you were editing, so nothing was sent. Open the test again and propose from the ranges as they are now. |
| This already has a setup. Reload the page. | Someone set it up, or proposed its setup, after you opened the page. Reload: it shows **Waiting for approval** or its setup. |
| Not sent: check the fields marked below. | Fix the field named beside the message, then **Check** again. |
| Someone else must release this test ... | A colleague releases it. |
| This test must be verified before it can be released. | A technician verifies it first. |
| This test was already released. | Nothing to do. Amend if it is wrong. |
| Someone else changed this just now. It has been read again ... | Check it and try again. |

## Not in the system yet

Connecting analysers and microbiology cultures are not built. See [Not in the system yet](../README.md#not-in-the-system-yet).
