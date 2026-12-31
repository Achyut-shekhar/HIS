> For store keepers (role "Store keeper"). Describes the system as of 2026-12-23.

# Store keeper guide

**A store keeper receives the vendor's delivery into the main store against a purchase order (recording damaged, excess and rejected packs), issues stock to the hospital's units against their indents, earliest expiry first, sets reorder levels, counts stock without seeing the system's figure, and writes off expired stock.** Every one of these steps is a document the system keeps: stock changes only through a receipt, an issue, a transfer or an approved adjustment. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You run the hospital's **main store**. You are the store keeper in the hospital's Pharmacy and stores workflow: receiving goods against the purchase officer's order (step 3), issuing to the units against their indents (step 5), the physical count and stock adjustments (step 10) and reorder levels (step 1). The role is hospital-wide and needs no professional registration.
- **You are responsible for:**
  - Clearing the **Items issued (keys, instruments, uniforms)** clearance item of each person who leaves the hospital (see [Clear the Stores item of a leaver](#clear-the-stores-item-of-a-leaver-hospital-hr-step-8)).
  - Receiving each delivery against its purchase order, with the true batch, expiry, MRP and packs on the pack: how many are accepted, how many are damaged, how many are more than ordered (excess), and the batches that are rejected for a short shelf life.
  - Issuing what a unit asks for on its indent, from the batches the system proposes (earliest expiry first), or closing a line with the true reason when you cannot.
  - Receiving into the main store only against an order; and keeping the paper (invoice, delivery note) that matches what you typed.
  - Counting the stock of a store honestly: you count what you find, and the system hides its own figure from you until you have counted.
  - Giving the true reason for every difference of a count, and proposing the write-off of expired stock.
  - Setting a reorder level and a maximum level for the items of the main store, and looking at **Below reorder level**.
- **Your day:**
  - *Start of the day:* Log in. Open **Purchase orders** and look at the orders **Approved** and **Partly received** that are due. Open **Indents** or **Issue** to see the indents waiting for you.
  - *During the day:* When a delivery arrives, open **Receive goods**. Issue each waiting indent in **Issue**. Look at **Below reorder level** and tell the purchase officer (in words) when something is low.
  - *When a count is due:* Open **Stock counts**, start the count, count the shelves, save, then submit.
  - *End of the day:* Open **Issue** again: nothing should be left waiting that you can issue. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Purchase officer (the approved purchase order that you receive against); the units (the Ward nurse, ICU and emergency nurse, OT nurse, lab technician, radiographer and the Pharmacist raise indents; you issue against them); the vendors (deliveries).
  - *Your work goes to:* the Purchase officer and the Materials manager (every receipt shows on the order: what was accepted, damaged, in excess and rejected, and what is still due); the units (what you issue; the ward, OT or the pharmacy acknowledges or receives it); the Pharmacist and the OT nurse (a **transfer** to their store arrives in transit and they receive it); the Materials manager and the Medical superintendent (a count's differences and an expired write-off wait for their approval).
- **Approvals:** You propose, and you never decide. A count with differences, a write-off of expired stock, and a transit loss each go to the **Stock adjustment** request. The materials manager decides it within their limit, and the medical superintendent decides above it. You can see your requests in **My requests**. You cannot approve anything in the stores.
- **What the system records under your name:** Every receipt (invoice, batches, packs), every issue (every batch taken), every acknowledgement you receive, every reorder level you set, every count (each figure with its time), every adjustment you propose, and the stock lists you open. Use only your own login and never share your password.
- **Rules you must follow:**
  - Receive only what is physically in front of you, against the order it belongs to.
  - Never receive a batch that expires within 90 days of today as stock: the system rejects it and does not stock it.
  - Issue only what is requested. Close a line with its true reason when you cannot issue it.
  - Count blind: do not look the quantity up first. The system hides its figure while you count.
  - Never type a price. Purchase prices come only from the rate contract.
  - You cannot receive a transfer that you issued yourself: its page offers you no receiving form (no message is shown), because the receiving store's own staff do that.
- **Outside the system today:** Returning damaged and excess packs to the vendor, free goods from a vendor, the invoice and delivery note on paper, ward sub-stores and a store of the wards' own, and a separate inpatient pharmacy. Keep doing these as the hospital does today. See [Not in the system yet](../README.md#not-in-the-system-yet).
- **Who to ask:** For login or access problems, an IT administrator. For a purchase order, the purchase officer. For anything else, the materials manager.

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

- **Menu:** Home; under "Pharmacy": **Stock**, **Near expiry** and **Expired**; under "Staff": **Clearance**; under "Stores": **Indents**, **Issue**, **Receive transfers**, **Stock counts**, **Adjustments**, **Purchase orders**, **Receive goods**, **Receipts without an order**, **Below reorder level** and **Rate contracts** (read only); under "Approvals": **My requests**.
- You do not see **Goods receipt** (the pharmacist's receipt without an order) or **Raise a purchase order**: ordering is the purchase officer's work.
- **Stores** are the places the system keeps stock: the **Main store**, the **OPD pharmacy**, the **OT store**, and an **In transit** store that holds what was issued to a store and not yet received. Nobody counts, dispenses or receives into **In transit**.

## Receive goods against an order

Open **Receive goods** (menu "Stores"). The page has two modes: **Against an order** (this one) and **Without an order**. The main store takes only goods against an order.

1. Choose the **Purchase order** (it lists the orders that are Approved or Partly received). The page shows each line: the item, with the badges **Ordered N**, **Received before N**, **Due N** and **N units a pack**.
2. Type the **Invoice number** and choose the **Invoice date** (not in the future). A vendor cannot use the same invoice number twice.
3. For each line, fill in a batch from the pack: **Batch number**, **Expiry date**, **MRP per pack (rupees)**, **Packs accepted**, **Damaged packs** and **Excess packs**. If a line came in two batches, select **Add a batch**; **Remove** takes a batch off.
4. The line summary says "Accepted N, damaged N, excess N, rejected N; still due N". Check it against what you counted.
5. Select **Save goods receipt**. You see "Goods receipt saved: N packs are in the main store; M packs were rejected for short expiry and not stocked. The order is now (state)."

What the three kinds of pack mean:

- **Accepted:** good packs, within the packs still due. Only these go into stock, as units (packs times the units in a pack). They also reduce what is **Due** on the order.
- **Damaged** and **Excess** (more than are still due): recorded, never stocked, and they never reduce what is due. They go back to the vendor outside the system.
- **Rejected for short shelf life:** a batch that expires within 90 days of today shows the warning "Expires within 90 days: the packs of this batch will be rejected and not stocked." It is recorded with its batch and expiry, and not stocked. The packs stay due.

Rules and refusals:

- "More packs were accepted than are still due (N). Enter the extra packs as excess." Move the extra packs to **Excess packs**.
- "This order cannot be received against now. Open it again to see its state." The order is Received, Cancelled, Short-closed or not yet approved, or another receipt took the last packs.
- "A batch already in stock has another expiry date, pack size or MRP. Check the batch number." Check the pack.
- The MRP of a pack cannot be below the price on the contract.
- A receipt with nothing accepted (everything damaged or rejected) is still recorded, and the order stays as it was.
- If the answer is lost, "Not sure this was saved" appears: select **Retry**. It never receives twice.

Below the form the card **Receipts** shows the receipts of the order (**Against this order**) or the receipts made without an order (**Without an order**, with a **From** and **To** date). The table of an order's receipts has the columns Item, Batch, Expiry, MRP a pack, Ordered, Before, Accepted, Damaged, Excess, Rejected and Still due.

**Receipts without an order** (menu "Stores") lists the receipts the pharmacist made straight into the OPD pharmacy or the OT store. You read them; you cannot receive into the main store without an order.

## Indents and issuing

A unit (a ward, the ICU, the emergency unit, the OT, the lab, radiology or the pharmacy) asks the main store for stock with an **indent** (a number like IND/...). Open **Issue** (menu "Stores").

The page has two sections. **Indents waiting** lists the indents with something still to issue, and **Issues made** lists your issues. The box **Shortfalls only** shows only the issues where a unit received less than was issued (badge **Short by N**).

1. Select an indent to open it. The table **Issue lines** shows, for each item: **Requested**, **Issued so far**, **In stock (usable)** (expired batches are not counted), **Batches the system will take** and **Units to issue**.
2. A line may carry a highlight: **No use in the last 90 days** or **Above 1.5 times the usual use**. The unit saw the same mark when it raised the indent. It does not stop you. Look at it, and ask the unit if it seems wrong.
3. The system proposes the batches, **earliest expiry first**: "(batch), expires (date), N on hand". An expired batch is shown in red with "(expired, not taken)" and is never issued. Type the **Units to issue** for each line (at most what is still requested and what is in stock).
4. If you cannot issue a line, choose **Close the line**: **Out of stock**, **Not needed any more**, **Another item was issued** or **Other (add a note)** (a note is needed). A closed line is not issued later.
5. Select **Issue**. You see "Issued ISS/...". An issue is one document with one row for every batch taken.
   - To a ward, ICU, emergency unit, lab, radiology, or the OT or pharmacy when it is a consuming unit: "N units issued to (unit); the unit acknowledges what it received."
   - To the OPD pharmacy or the OT store (a store): "N units sent to (store); they are in transit until the store receives them." This is a **transfer** (see below).
6. If you only closed lines and issued nothing, the page says "Lines closed" with the indent's new state, and **Back to Issue**.

An indent becomes **Partly issued** when part of it was issued, and **Closed** when every line is issued in full or closed with a reason. The indent's raiser may cancel it only while nothing was issued.

"There is not enough unexpired stock for this. Lower the quantity or close the line." means the batches cannot cover what you typed. When two of you issue the same last units, one succeeds and the other is refused, and nothing goes below zero.

### Open an issue

Select an issue in **Issues made** (or the link from a transfer) to see it: **Issue ISS/...** with its lines. The unit's person acknowledges it here. The store keeper only reads it.

### Transfers: what happens next

An issue to the OPD pharmacy or the OT store moves the stock from the main store to the **In transit** store. The pharmacist or the OT nurse receives it in **Receive transfers**, batch by batch, and the stock then moves from **In transit** into their store. If less arrived than you issued, they must say why, and the missing units become a **transit loss**: a **Stock adjustment** request that the materials manager decides. Until then the missing units stay in transit. You cannot receive a transfer that you issued yourself (the receiving store's own people do that).

## Reorder levels and Below reorder level

**Below reorder level** (menu "Stores") lists the items whose usable stock (not expired) is at or below the reorder level.

1. Choose the **Store** (the main store to begin with). The tab **Below reorder level** has the columns Usable, Reorder level, Maximum, On order, In transit and Suggested units. The marks **Essential** and **Bounced often (N in 30 days)** (three or more "out of stock" bounces at the pharmacy in 30 days) show beside an item.
2. The **Suggested units** is the maximum level, less what is usable, on order and in transit (never below 0).
3. For the main store, the purchase officer raises the purchase order from this list. For another store, the **Raise indent to main store** button (if you may raise indents for it) asks the main store.
4. The tab **Reorder levels** sets the levels. Choose the store, use **Find the item**, type the **Reorder level (units)** and the **Maximum level (units)** and select **Save levels**. "Levels saved for (item)." appears. **Change** on a row edits it. The maximum level cannot be below the reorder level: "The maximum level is below the reorder level". A level takes effect at once and needs no approval, and every change is recorded under your name.

## Count stock

A count compares the shelf with the system, **blind**: you never see what the system thinks is there.

1. Open **Stock counts** (menu "Stores"). In the card **Start a count** choose the **Store** (the main store, the OPD pharmacy or the OT store) and **Count** (**All items**, **Drugs**, **Consumables** or **Implants**). Select **Start the count**. Only one count of a store can be open at a time: "Open the count in progress" takes you to it.
2. The **Count sheet** lists every batch of the store, with its item and expiry and a box **Units counted of (item), batch (no)**. Count what is on the shelf and type it, even 0. Select **Save counts**. The time of each entry is recorded: movements after it (a dispense, an issue) do not make a false difference.
3. A batch you find that the store has no record of is entered in the card **A batch the store has no record of**: **Find the item**, **Search items**, choose it, then type **Batch number**, **Expiry date**, **Units found** and **Note (optional)**, and select **Note this batch**. It is only noted on the review. Stock never comes in through a count: it comes in by a receipt or a transfer.
4. When every batch is counted and saved, select **Submit the count**. If some lines differ, the system shows them for the first time: "Why do these differ?" Choose a **Reason** for each marked line: **Damaged**, **Expired**, **Breakage**, **Missing**, **Recording error** or **Other (add a note)** (a note is needed), then submit again. A line the system has shown as different can no longer be re-counted: only its reason can be added.
5. With no difference, the count closes. Otherwise the page says "Count submitted: the differences were sent for approval as stock adjustment ADJ/...". The adjustment is the sum of the differences, at the cost of each batch. The materials manager decides it within their limit, and the medical superintendent above it.
6. **Cancel count** (with **Why**) stops a count that is still open.

While you are counting a store, its **Stock**, **Near expiry**, **Expired** and **Below reorder level** lists show "A count of this store is in progress, so its stock is hidden until the count is submitted." This keeps the count blind.

If you notice a typing mistake after you submit, you cannot withdraw a count's adjustment yourself: ask the materials manager to reject it. "A count's adjustment is decided by an approver: ask them to reject it." A cancelled count also hides the system's figures, so you cannot cancel and count again to learn them. The store cannot be counted again while the adjustment waits.

### After the decision

Open **Adjustments** (menu "Stores") to see each adjustment: **Kind** (**Stock count**, **Expired write-off** or **Transit loss**), **Proposed by**, **Decided by**, **Value** and **State** (Waiting for approval, Approved, Rejected, Withdrawn). A badge **Above your limit: the medical superintendent decides** shows when the materials manager cannot decide it. When it is approved, the stock changes batch by batch. If stock moved so that a batch would go below zero, the adjustment cannot be approved: "Stock moved since the count, so this adjustment would take a batch below zero. Count that batch again." The approver rejects it and you count again. A rejected count shows **Adjustment rejected**, and the store may be counted again.

## Expired stock

**Expired** (menu "Pharmacy") lists the batches that expired and still hold stock: the table **Expired stock** with the **Essential** mark and the **Total value**. The store picker starts at **All stores**. An expired batch is never issued or dispensed.

To take it off the books, choose **one** store, so that its rows show, and select **Write off expired**. The system proposes one adjustment for every expired batch of that store, with the reason Expired: "Write-off ADJ/... of (amount) was sent for approval." and **Open the request**. Only one adjustment of a store can wait at a time: while one waits, the page shows "A write-off for this store waits for approval." with **Open the request** and does not offer **Write off expired** If nothing has expired: "There is no expired stock in this store to write off."

The write-off needs the same approval as a count. Until it is approved, the stock is still on the books: set the expired packs aside by hand.

## Stock and Near expiry

**Stock** shows each item of a store with its total **On hand** and its batches, and **Near expiry** shows batches expiring within 180 days. The three buttons **Stock**, **Near expiry** and **Expired** (links to the three pages, not tabs) sit at the top of each. Choose the **Store** (the main store, the OPD pharmacy, the OT store); the choice stays in the address as `?store=CODE`. In the main store and the OT store the lists also show consumables and implants.

## Clear the Stores item of a leaver (Hospital HR step 8)

When someone leaves the hospital HR records the exit with a **last working day**, and five clearance items are made for it. You clear **Items issued (keys, instruments, uniforms)**, the Stores item: check that the person has handed back what the stores issued to them. The materials manager can clear it too; it is cleared once, by whoever does it first.

Open **Clearance** (menu "Staff"; it appears when your Store keeper role is for the whole hospital). Choose **State** (Waiting, Cleared) and **Item**; the table **Clearance items** has **Person**, **Item**, **Last working day**, **Access** ("Still open" or "Ended"), **State** and a **Clear** button. Select **Clear**, choose **Outcome** (**Clear** or **Dues noted**), write a note (**Note (optional)**; with **Dues noted** it asks **What is due** and a note is required) and select **Save**. Write words only, never amounts. You never clear an item of your own exit (the row says "Your own exit"). A wrong clearance is reopened by HR. Clearing does not hold back the end of the person's access: it ends on the last working day whatever the clearance says. The page shows no exit kind and no private note.

## Messages you may see

| Message | What to do |
|---|---|
| This vendor has no rate contract for an item on the order. | Not yours: the purchase officer raises orders. |
| This order cannot be received against now. Open it again to see its state. | Open the order and read its state. |
| More packs were accepted than are still due (N). Enter the extra packs as excess. | Move the extra packs to **Excess packs**. |
| A batch already in stock has another expiry date, pack size or MRP. Check the batch number. | Check the batch on the pack. |
| This issue was received or changed on another screen. Open it again. | Open it again and read its state. |
| More units were entered than are still requested on a line. | Lower the units. |
| This indent is closed or cancelled, or something was issued already. | Open the indent again. |
| There is not enough unexpired stock for this. Lower the quantity or close the line. | Lower the units, or close the line with a reason. |
| This store already has a count in progress, or its count waits for approval. Finish or cancel it first. | Open the count in progress, or wait for the adjustment's decision. |
| Count every batch, and give a reason for each difference, before submitting. | Count every batch, save, then give the reasons. |
| A line the system already showed as different cannot be counted again. Only its reason can be added. | Give the reason. |
| This count is submitted, closed or cancelled and cannot be changed. | Start a new count if the store may be counted again. |
| A count of this store is in progress, so its stock is hidden until the count is submitted. | Finish the count. |
| This is above your approval limit. The medical superintendent decides. | Shown on an adjustment the materials manager cannot decide: wait. |
| Nothing is counted, received into, dispensed or issued from the in-transit store. | Choose another store. |
| Not sure this was saved | Select **Retry**: it never does the work twice. |

## Not in the system yet

Returns of damaged or excess packs to the vendor and credit notes, free goods from a vendor, ward sub-stores (a ward's own stock) and a separate inpatient pharmacy. Keep doing these as the hospital does today. See [Not in the system yet](../README.md#not-in-the-system-yet).
