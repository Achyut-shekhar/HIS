> For materials managers (role "Materials manager"). Describes the system as of 2026-12-23.

# Materials manager guide

**A materials manager is the second person for the stores: you approve the purchase officer's rate contracts and purchase orders and the store keeper's stock adjustments (counts, expired write-offs and transit losses) up to your approval limit, set reorder levels, and watch the stores' shortfalls and receipts without an order.** Above your limit the medical superintendent decides, and you see the request but cannot decide it. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You head the purchase officer and the store keeper. You are the materials manager in the hospital's Pharmacy and stores workflow: approving the purchase order (step 3), approving stock adjustments after a count (step 10) and keeping reorder levels (step 1). The role is hospital-wide and needs no professional registration.
- **You are responsible for:**
  - Clearing the **Items issued (keys, instruments, uniforms)** clearance item of each person who leaves the hospital (see [Clear the Stores item of a leaver](#clear-the-stores-item-of-a-leaver-hospital-hr-step-8)).
  - Deciding each **Purchase order** that is within your limit: is it needed, from the right vendor, at the contract rate, in a sensible quantity.
  - Deciding each **Rate contract** the purchase officer proposes or ends.
  - Deciding each **Stock adjustment** within your limit: is the difference real, and is the reason true.
  - Watching the shortfalls: units that arrived at a store short of what was issued (a transit loss), and issues that a unit acknowledged short.
  - Watching the receipts made without an order.
  - Setting reorder levels, and proposing a change to a purchase approval limit when the hospital wants one.
- **Your day:**
  - *Start of the day:* Log in. Open the **Inbox**: the purchase orders, rate contracts and stock adjustments waiting for you. Look at **Purchase orders**, filter **Overdue**.
  - *During the day:* Decide each request. Open **Issue** with **Shortfalls only**, and **Adjustments**, to see what needs attention. Look at **Receipts without an order** now and then.
  - *End of the day:* Open the **Inbox** again. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Purchase officer (rate contract proposals and purchase orders); the Store keeper, the Pharmacist and the OT nurse (counts, expired write-offs and transit losses, as stock adjustments); the units (their indents, which you can read).
  - *Your work goes to:* the Purchase officer (an approved order can then be printed and sent; a rejection note says what to correct); the Store keeper (an approved order is what they receive against; an approved adjustment changes the stock); the Medical superintendent (every request above your limit, and every limit change you propose).
- **Approvals:** You approve three kinds: **Rate contract**, **Purchase order** and **Stock adjustment**, each after you confirm your password again. A purchase order or an adjustment is within your limit when its value is up to and including your limit: ₹2,00,000 for a purchase order and ₹25,000 for an adjustment unless the hospital has changed them (see **Purchase approval limits**). Above the limit you can neither approve nor reject: the request waits for the medical superintendent. You can also propose a change to a limit (**Purchase approval limit change**), which the medical superintendent approves. Nobody can approve their own request.
- **What the system records under your name:** Every approval and rejection with your note, every reorder level you set, every limit change you propose, and every list you open. Use only your own login and never share your password.
- **Rules you must follow:**
  - Check the details against what you know: the need for the stock, the rate on the contract, the count and its reason. Do not approve because a request is in your Inbox.
  - Write a clear note when you reject: the proposer needs it.
  - Never let another person use your login. Approve only what you have checked yourself.
- **Outside the system today:** Negotiating rates, the budget, the physical returns to the vendor, free goods, and the vendors' payments. See [Not in the system yet](../README.md#not-in-the-system-yet).
- **Who to ask:** For login or access problems, an IT administrator. For a request above your limit, the medical superintendent.

## Logging in, in brief

- Open the hospital's address in your web browser (IT tells you the address) and log in with the username IT gave you.
- The first time, log in with the one-time password IT gave you in private, then set your own password of at least 12 characters. Never share it.
- Two-step login (a code from an authenticator app on your phone) is optional for your role. You can turn it on under **Security**, in the menu under your name.
- Before some actions the system shows "Confirm it is you": type your password again (and your two-step code, if you use two-step login). It is asked at each approval of the three kinds.
- After 30 minutes without activity you are logged out (unless the hospital has set another time). Always log out when you leave a shared computer.
- Five wrong passwords or codes within 15 minutes lock your login for 15 minutes. IT can unlock it sooner.

The full guide is [Getting started](../getting-started.md).

Your own shifts, leave and shift swaps (for a login linked to a staff record) are in [My shifts and leave](../my-shifts-and-leave.md), your own mandatory training in [My training](../my-training.md), and the faults you report in [My maintenance requests](../my-maintenance-requests.md). The bell, **My alerts**, **Report an incident** and **My incidents** are in [My incidents and alerts](../my-incidents-and-alerts.md).

## What you see

- **Menu:** Home; under "Pharmacy": **Stock**, **Near expiry** and **Expired** (read only); under "Staff": **Clearance**; under "Stores": **Indents** and **Issue** (read only), **Stock counts** and **Adjustments** (read only), **Purchase orders**, **Receipts without an order**, **Below reorder level**, **Rate contracts** and **Purchase approval limits**; under "Approvals": **Inbox** and **My requests**.
- You do not raise orders, issue stock or count: those are the purchase officer's and the store keeper's work, and the system keeps the roles apart.

## Decide a purchase order ("Purchase order")

1. Open the request from the **Inbox** (or select the order in **Purchase orders** and then **Open the request**). The title is "Purchase order".
2. Read the facts: **Order**, **Vendor**, **Expected delivery**, **Note** and **Total**, and the table "Lines of the order": the item (with the badges **Essential** and **Non-formulary**), the packs, the units in a pack, the rate of a pack and the line total. A **Contract changed** badge on a line means the vendor's contract no longer matches that line. Check each rate against the contract in **Rate contracts**.
3. If the box "Approving would now be refused" shows, the rate contract changed, or the vendor or an item was made inactive, after the order was raised. The Inbox says "Cannot be approved: rate contract changed". Select **Reject with a note**: the purchase officer raises the order again at the new rate.
4. Select **Approve**, add a note if you want, and **Confirm approval** (you confirm your password). The order becomes **Approved**: the store keeper may receive against it, and it counts as **On order** on **Below reorder level**. To refuse, select **Reject**, write why, and **Confirm rejection**: the order becomes **Rejected**.

**Above your limit.** An order above your limit shows in your Inbox and in the order list with the badge **Above your limit**, and says "Above your limit: the medical superintendent decides". You can neither approve nor reject it. It waits in the medical superintendent's Inbox. If you try, the system says "This is above your approval limit, so you can neither approve nor reject it. The medical superintendent decides. This request is for ₹X; your limit is ₹Y." Tell the purchase officer in words that it waits.

You cannot approve an order you raised yourself. The limit is exact: a request even one paisa above it is above your limit.

## Decide a rate contract ("Rate contract")

The request shows whether it is a new contract (**CREATE**) or the end of one, the vendor, the item, the units in a pack, the rate of a pack, the valid dates and the note, and **the other contracts** for the same item (other vendors' rates), so you can compare. Approve it, or reject it with a note. The contract starts to count only when you approve. A contract changed in between cannot be approved: reject it and the purchase officer proposes again. Contracts need no limit: the money is decided when an order is raised.

The page **Rate contracts** (read only for you) lists every contract with its state **Current**, **Starts later** or **Ended**, and the card **Changes waiting for approval**.

## Decide a stock adjustment ("Stock adjustment")

A stock adjustment comes from a stock count, an expired write-off or a transit loss (a transfer that arrived short). Open it from the **Inbox**. You see **Adjustment**, **Kind**, **Store**, **Proposed by**, **Value**, **Units** ("N out of stock, M back into stock"), and the table **Adjustment lines**: item, batch, expiry, the difference, the reason and the value. The note says "Approving changes the stock of the store batch by batch. It is refused if a batch no longer holds the units to take out."

- Check the reasons. A difference marked **Missing** or **Recording error** deserves a question to the store keeper before you approve. A write-off of **Expired** stock should match **Expired** in the pharmacy lists. A transit loss should match what the issue and the receipt show.
- The value of an adjustment is the sum of every line's units, taken as a positive number, at the cost of the batch, rounded up to a whole paisa. It is compared with your limit of ₹25,000.
- If stock moved after the count so that approving would take a batch below zero, the page shows "Approving would now be refused" and "Stock moved since the count, so approving would take a batch below zero. Reject this request; the batch can be counted again." Select **Reject with a note**.
- The adjustment's counter cannot withdraw a count's adjustment, so a typing mistake after submitting is for you to reject. Rejecting a count's adjustment lets the store be counted again.
- Above your limit, the adjustment waits for the medical superintendent: "Above your limit: the medical superintendent decides".

**Adjustments** (menu "Stores", read only) lists all adjustments, with the filters **Kind** (**Stock count**, **Expired write-off**, **Transit loss**), **State** and **Store**, and the columns Proposed by, Decided by, Value and State.

**Stock counts** shows the counts of each store (**Counting**, **Waiting for approval**, **Closed**, **Adjustment rejected**, **Cancelled**) with "Counted N of M". You do not count.

## Shortfalls

- **Issue** (menu "Stores") has the box **Shortfalls only**: the issues where the unit acknowledged less than was issued (badge **Short by N**), with the reason the unit gave. Ask the store keeper and the unit why.
- **Receive transfers** is for the people who receive a transfer; the shortfall of a transfer to the OPD pharmacy or the OT store arrives in your Inbox as a **Stock adjustment** of kind **Transit loss**. Until you decide it, the missing units stay in the in-transit store.
- **Indents** (read only) shows every unit's indents, with the highlights **No use in the last 90 days** and **Above 1.5 times the usual use** on a line.

## Receipts without an order

**Receipts without an order** (menu "Stores") lists the receipts the pharmacist made straight into the OPD pharmacy or the OT store, with the invoice date, the vendor and the lines, newest first. The main store never receives without an order. Look for a vendor or an item that is delivered often without an order: that is a purchase to put under a rate contract and an order.

## Reorder levels and Below reorder level

You may set reorder levels as the store keeper does, with no approval (every change is recorded). On **Below reorder level**, choose the **Store**, open the tab **Reorder levels**, use **Find the item**, type the **Reorder level (units)** and **Maximum level (units)** and select **Save levels**. The tab **Below reorder level** lists what is low, with **On order** and **In transit** so that you do not order twice.

## Purchase approval limits

**Purchase approval limits** (menu "Stores") shows the card **Limits in force** with the columns Role, Covers (**Purchase order** or **Stock adjustment**), Limit and Since. A role with no limit can decide anything of that kind; a role with no row cannot decide it at all. The card **Changes waiting for the medical superintendent** lists proposed changes, each with **Open the request**.

To propose a change, select **Propose a change**. The dialog "Propose a change to a purchase approval limit" asks for **Role** (or **Another role (type its code)** with **Role code**), **What the limit covers** (**Purchase order** or **Stock adjustment**), **New limit** (**Up to an amount** or **No limit**), **Limit (rupees)** when it is an amount, **Starts on**, and **Why does the limit change?** (at least 20 characters). The system asks you to confirm it is you. Select **Send for approval**: "The change was sent to the medical superintendent. Nothing changes until it is approved." The medical superintendent decides a **Purchase approval limit change**. You cannot raise your own limit by yourself.

## Clear the Stores item of a leaver (Hospital HR step 8)

When someone leaves the hospital HR records the exit with a **last working day**, and five clearance items are made for it. You clear **Items issued (keys, instruments, uniforms)**, the Stores item: check that the person has handed back what the stores issued to them. The store keeper can clear it too; it is cleared once, by whoever does it first.

Open **Clearance** (menu "Staff"; it appears when your Materials manager role is for the whole hospital). Choose **State** (Waiting, Cleared) and **Item**; the table **Clearance items** has **Person**, **Item**, **Last working day**, **Access** ("Still open" or "Ended"), **State** and a **Clear** button. Select **Clear**, choose **Outcome** (**Clear** or **Dues noted**), write a note (**Note (optional)**; with **Dues noted** it asks **What is due** and a note is required) and select **Save**. Write words only, never amounts. You never clear an item of your own exit (the row says "Your own exit"). A wrong clearance is reopened by HR. Clearing does not hold back the end of the person's access: it ends on the last working day whatever the clearance says. The page shows no exit kind and no private note.

## Messages you may see

| Message | What to do |
|---|---|
| This is above your approval limit, so you can neither approve nor reject it. The medical superintendent decides. | Leave it for the medical superintendent. |
| Cannot be approved: rate contract changed | Reject it with a note; the purchase officer raises it again. |
| Cannot be approved: stock moved | Reject it; the store keeper counts again if needed. |
| Cannot be approved: the limit changed since | A limit change you proposed was overtaken by another: reject it, and propose again. |
| A change to this limit already waits for the medical superintendent. | Wait for the decision. |
| That is already the limit. | Nothing to change. |
| Someone else must decide a request you made. | You cannot decide your own request. |
| Not done: your password was not confirmed. | Approve again and confirm. |

## Not in the system yet

Returns to the vendor, free goods and vendor payments. See [Not in the system yet](../README.md#not-in-the-system-yet).
