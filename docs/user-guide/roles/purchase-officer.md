> For purchase officers (role "Purchase officer"). Describes the system as of 2026-12-22.

# Purchase officer guide

**A purchase officer proposes the rate contracts with the vendors, watches which items are below their reorder level, raises purchase orders to a vendor at the contract rate, prints them, and cancels or short-closes an order that will not be fully delivered.** You never type a price: every price on an order comes from the vendor's rate contract. The materials manager (or, above their limit, the medical superintendent) approves each order before it can be received. Logging in and out is in [Getting started](../getting-started.md).

## Your role and responsibilities

- **Your role:** You are the purchase officer in the hospital's Pharmacy and stores workflow: the purchase order and the vendor (steps 2 and 3). The role is hospital-wide and needs no professional registration.
- **You are responsible for:**
  - Keeping the vendors' rate contracts current: proposing a new contract, and ending one.
  - Looking at **Below reorder level** for the main store and ordering what is needed, in whole packs.
  - Raising a purchase order: the vendor, the expected delivery date and the packs of each item.
  - Printing an approved order for the vendor.
  - Cancelling an order that is not wanted, and short-closing an order whose vendor will not send the rest.
  - Watching the orders that are **Overdue**.
- **Your day:**
  - *Start of the day:* Log in. Open **Purchase orders** and use **Show** with **Overdue**. Open **Below reorder level**.
  - *During the day:* Raise orders, print the approved ones, and follow a waiting order in **My requests**. Propose a rate contract when a vendor's price changes.
  - *End of the day:* Open **Purchase orders** again for the orders **Waiting for approval**. Log out.
- **Who you work with:**
  - *Work comes to you from:* the Store keeper (items running low, in words, and the lists on **Below reorder level**); the Pharmacist (the stock the OPD pharmacy needs, through the main store); the vendors (rates).
  - *Your work goes to:* the Materials manager (each order and each rate contract waits for them); the Medical superintendent (an order above the materials manager's limit); the Store keeper (the approved order is what they receive against, and each receipt shows on the order); the vendor (the printed order).
- **Approvals:** You propose; you never decide. A **Rate contract** request and a **Purchase order** request wait for the materials manager. A purchase order above the materials manager's limit also shows in the medical superintendent's Inbox, and only the medical superintendent can decide it. Nobody can approve their own request. You can withdraw a request while it waits (see below). Read [Approvals](../approvals.md).
- **What the system records under your name:** Every rate contract you propose or end, every purchase order you raise, cancel or short-close, and every price list or order you open. Use only your own login and never share your password.
- **Rules you must follow:**
  - Order only from a vendor who has a current rate contract for the item.
  - Order only what is needed: a purchase order is a commitment to the vendor.
  - Check the expected delivery date before you raise the order.
  - Do not order a medicine that is not in the formulary unless it has an approved use (see below).
  - You never type a price, and you cannot change a price after an order is raised.
- **Outside the system today:** Sending the order to the vendor (you print it and send it as the hospital does today), negotiating the rates, returns to the vendor and free goods. See [Not in the system yet](../README.md#not-in-the-system-yet).
- **Who to ask:** For login or access problems, an IT administrator. For an order's approval, the materials manager. For anything else, your department head.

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

- **Menu:** Home; under "Pharmacy": **Stock**, **Near expiry** and **Expired** (read only); under "Stores": **Purchase orders**, **Receipts without an order**, **Below reorder level**, **Rate contracts** and **Purchase approval limits** (read only); under "Approvals": **My requests**.
- You do not see **Indents**, **Issue**, **Stock counts** or **Receive goods**: those are the store keeper's work.

## Rate contracts

A **rate contract** says that a vendor supplies an item, in packs of a stated number of units, at a stated rate for a pack, from a date and until a date. The rate is the landed cost of a pack, tax included. At most one contract of a vendor and an item holds on any day, but several vendors may hold contracts for one item.

Open **Rate contracts** (menu "Stores"). The table lists **Vendor**, **Item**, **Units in a pack**, **Rate of a pack**, **Valid from**, **Valid to** ("No end") and **State**: **Current**, **Starts later** or **Ended**. The filters are **Item**, **Vendor** and **State** (All, Current, Starts later, Ended). A row shows a **Change waiting** badge while a proposal for it waits. The card **Changes waiting for approval** lists your proposals.

**Propose a contract.**

1. Select **Propose a contract**. The dialog "Propose a rate contract" opens.
2. Find the **Vendor** and the **Item** (type a word, search, then select **Choose**).
3. Type **Units in a pack** and **Rate of one pack (rupees)** ("The landed cost, tax included"), and choose **Valid from** and, if the contract ends, **Valid to** ("Leave empty for no end"). Add a **Note** if you want.
4. Select **Send for approval**. You see "The contract was sent for approval. Nothing changes until it is approved."

**End a contract.** Select **End contract** on the row (it is not offered on an ended contract or one with a change waiting). The dialog "End a rate contract" asks for the **Last valid day** and a **Note**. You see "The end of the contract was sent for approval. The contract stays as it is until then."

The materials manager approves each proposal (it appears in their Inbox as **Rate contract**), and may reject it with a note. A contract starts to count only when it is approved. A new rate for an item is a new contract (end the old one, and propose the new one), because the rate of an order that was already raised never changes. Only one proposal for the same contract can wait at a time.

## Below reorder level

Open **Below reorder level** (menu "Stores") and keep the **Store** at the main store. The tab **Below reorder level** lists the items whose usable stock is at or below the reorder level, with **Usable**, **Reorder level**, **Maximum**, **On order**, **In transit** and **Suggested units**, and the marks **Essential** and **Bounced often (N in 30 days)**. Orders already approved and not yet received are in **On order**, so you do not order twice.

Tick the items you want, then select **Create purchase order**. The dialog asks for the **Vendor** and the **Expected delivery date** (a week from today to begin with) and fills **Packs** for each line: the suggested units divided into the vendor's pack, rounded up, and at least 1. An item with no current contract with that vendor is left out: "Left out: no current contract with this vendor". Select **Raise the order**. You need the right to read rate contracts for this dialog: without it, the dialog says so.

Setting reorder levels belongs to the store keeper, the pharmacist and the materials manager. You read them.

## Raise a purchase order

Open **Purchase orders** (menu "Stores") and select **Raise a purchase order**.

1. Choose the **Vendor** and the **Expected delivery date** (from today to a year ahead), and add a **Note** if you want.
2. Under **Find an item to add**, type a word and select **Search items**, then select **Add (name)** beside each item. Type **Packs** for each line (whole packs). **Remove** takes a line off.
3. Select **Raise the order**. The system gives the order a number like PO/2026-27/000001, sets each line's pack size and rate from the vendor's contract of the day, adds up the total, and sends the order for approval. You never type a price.

Refusals:

- "This vendor has no rate contract for an item on the order. Choose another vendor, or ask the purchase officer to propose a contract." The refusal names the lines. Propose a contract first, wait for its approval, then raise the order.
- "This medicine is not in the formulary and has no approved non-formulary use. Request it first." A purchase order line for a drug outside the formulary needs an approved use of that drug in the last 30 days (a doctor requests it; the medical superintendent approves). It is checked when you raise the order.
- An inactive vendor or item is refused.
- "Not sure this was saved" appears if the answer is lost: select **Retry**. It never raises the order twice.

## The order's life

The **Purchase orders** list has the filters **Show** (All orders, Waiting for approval, Approved, Partly received, Received, Rejected, Cancelled, Short-closed, Overdue) and **Vendor** (Every vendor), and the columns Order, Vendor, Ordered, Expected, State, Lines and Total. **Overdue** is an approved or partly received order whose expected date has passed. A badge **Above your limit** is shown to someone who cannot decide an order. **Show more orders** reads the next page.

| State | Meaning |
|---|---|
| Waiting for approval | The materials manager (or the medical superintendent) has not decided it. |
| Approved | The store keeper may receive against it. |
| Partly received | Some packs were accepted, some are still due. |
| Received | Every pack was received. |
| Rejected | The approver refused it. Raise it again if still needed. |
| Cancelled | You or the approver took it back before anything was received. |
| Short-closed | A part-received order was closed with the rest never to come. |

Open an order to see the cards **Order**, **Lines** (pack size, rate, accepted and due packs) and **Receipts of this order**. A link **Open the request** goes to its approval.

- **Print** shows "Preview of what prints." with **Print** and **Back to the order**. It is available once the order is approved.
- **Cancel the order**: while it is **Waiting for approval**, only the person who raised it can cancel it (this withdraws the request, and the reason is kept). An **Approved** order can be cancelled by a purchase officer while nothing has been received. Write **Why?**, then select **Cancel the order**. "The order is cancelled."
- **Short-close**: when the order is **Partly received** and the vendor will not send the rest. Write **Why?**, then select **Short-close the order**. "The order is short-closed." Nothing more can be received against it.
- "This order cannot be cancelled or short-closed in its state now." The state moved on: open it again.

If the rate contract changed or ended, or the vendor or an item was made inactive, while the order was waiting, the approver cannot approve it: the Inbox shows "Cannot be approved: rate contract changed". The approver rejects it, and you raise it again at the new rate.

## Messages you may see

| Message | What to do |
|---|---|
| This vendor has no rate contract for an item on the order. | Propose a contract, or choose another vendor. |
| A rate contract changed after this order was raised. Raise the order again. | Raise the order again. |
| This medicine is not in the formulary and has no approved non-formulary use. Request it first. | Ask the doctor to request it. |
| A change to this limit already waits for the medical superintendent. | Wait for the decision. |
| This order cannot be cancelled or short-closed in its state now. | Open the order again. |
| This changed on another screen just now. Reload it, check it, then try again. | Reload. |
| Not sure this was saved | Select **Retry**: it never does the work twice. |

## Not in the system yet

Returns to the vendor, free goods and credit notes, and sending the order to the vendor by the system (you print it). See [Not in the system yet](../README.md#not-in-the-system-yet).
