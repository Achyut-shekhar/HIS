> For the president, the medical superintendent and the quality team, and for IT where it says so. Describes the system as of 2026-12-24.

# Red flags, daily numbers and the 9:00 digest

This is how the hospital's leaders see, each morning, where things have gone wrong. The path is:

1. **Just after midnight** (00:30) the system **freezes yesterday's daily numbers**: visits, registrations, admissions, discharges, deaths, collections and the rest. A frozen number is never overwritten.
2. **At 9:00** the system builds the **daily digest**: yesterday's numbers beside their 7-day average, any earlier day's number that was counted again with a different answer (a **restatement**), and the **red flags** that are on at that moment, each with its **owner**.
3. The digest is **shadow** (only the medical superintendent sees it) until the medical superintendent sets the date the president starts receiving it. From that date the president sees it too, and the bell tells them "Yesterday's digest is ready".
4. Anyone with the right can also open **Red flags now** at any time to see the red flags as they stand this minute.
5. The medical superintendent can change what counts as a red flag, how serious it is and who owns it, on **Red-flag rules**.

Logging in and out is in [Getting started](getting-started.md); the bell and alerts are in [My incidents and alerts](my-incidents-and-alerts.md).

**Nobody is sent an email or an SMS.** The digest is read in the system. It never carries a patient's name, UHID, phone number or diagnosis: a red flag names a record by its number (an incident number, a complaint number, a licence name, a staff number) and says what and where, nothing more.

## A red flag, in plain words

A red flag is a rule the system checks. When it finds something wrong, the flag shows its **count**, its **owner**, and up to 50 **items** with a link to the record (if you may open it). There are twelve red flags to start with:

| Red flag | What it counts | Level (at the start) | Owner (at the start) |
|---|---|---|---|
| Death and LAMA reviews past their limit | Reviews not closed more than 7 days after they were queued | High | Quality team |
| Incident investigations and actions overdue | Open investigations and actions not done after their due date | High | Quality team |
| Complaints not replied to in time | Open complaints past their reply due date | Medium | Quality team |
| Licences expired | Licences expired | High | Administration head |
| Statutory duties overdue | Duties past their due date | Medium | Administration head |
| Biomedical waste stored too long | Bags not handed over more than 48 hours after they were recorded (one line for each unit) | High | Waste in-charge |
| Clinical staff with an expired registration | Active clinical staff whose registration has expired | High | HR manager |
| Cash days not closed or not matched | Cashier days not closed by the day after, and day closes with an unexplained difference | Medium | Billing head |
| Work done and not billed | Work done with no charge, older than 2 days (one line for each department) | Medium | Billing head |
| OPD visits left open | Visits still open from an earlier day (one line for each department) | Low | OPD coordinator |
| Alerts nobody acknowledged at the last level | Alerts at their last level for more than 2 hours (the kind of alert only, never its title) | High | Medical superintendent |
| Required daily jobs not done on time | Background jobs with no success by their deadline | High | IT administrator |

These numbers, levels and owners are the starting choices. The medical superintendent can change them (see **Red-flag rules** below); each change is a new dated version, and each red flag in a digest keeps the version it fired under, so an old digest still reads as it did that day.

An **owner** is shown as a person's name, or as a role with up to three people who hold it now ("Quality team (Zq Asha, Zq Bhavna)"). An item can also show its **own owner** (the owner of an action, a licence or a complaint).

## Who can do what

| Step | Who | Where |
|---|---|---|
| Read **Today's digest** and **Past digests** | President (live digests only), medical superintendent (live and shadow) | Menu "Governance" |
| Read **Red flags now** and **Red-flag rules** | President, medical superintendent, quality team | Menu "Governance" |
| **Change** a rule | Medical superintendent | **Red-flag rules** |
| Set the date the president starts receiving the digest | Medical superintendent | **Digest audience** |
| Read **Daily numbers** | President, medical superintendent | Menu "Governance" |
| Watch the two jobs that make the numbers and the digest | IT administrator | **Background jobs** |

Someone who does not hold the right does not see the menu item, and a direct visit says "You do not have access to this screen. Ask IT if you need it."

## Today's digest

Open **Today's digest** in the menu "Governance". The page shows:

- The **date** of the digest, a badge **Live** or **Shadow**, and the badge **Built late** (with the line "This digest was built after 09:15, later than it should have been.") when it was built after 09:15.
- **Yesterday's numbers (date)**: a table **Number**, **Yesterday**, **7-day average**. Collections are in rupees. A dash means that number could not be counted (for example the bed counts when the midnight census had not run). The second table **Derived figures** shows **OPD to inpatient conversion**, **Emergency conversion** and **Bed occupancy** as percentages to one decimal place. A figure shows a number only when its KPI is signed in the **KPI dictionary** (see [The monthly MIS](monthly-mis.md)); until then it says **Not signed** and shows no number. A digest built before the KPIs were signed keeps its number, marked **(provisional)**.
- **Restatements**: for example "Admissions on 19 Dec 2026 was 14, now 15 (found 21 Dec 2026)". It means a record dated 19 December was entered or changed later, so counting that day again gives a different answer. The frozen number stays as it was; the new one is shown beside it. When there are none the page says "No numbers were restated."
- **Red flags**, grouped **High**, **Medium** and **Low**. Each card shows the red flag's name, its **count**, "Owner: ...", "Fired under rule v2 from 20 Dec 2026" and a table of its items (**Reference**, **What**, **Owner**, **Since**). An item shows a link such as **Open the incident** only if your login may open that screen. When a flag has more than 50 items the card says "Showing the first 50 of 63." When nothing is wrong the page says **No red flags today.**
- **Print** (top right): prints the digest on a full page.

If today's digest has not been built yet (before 9:00, or the job failed) the page shows the latest one and says "Today's digest has not been built yet. This is the latest one, from (date)." If you have no digest yet it says "No digest has been built for you yet." A president sees live digests only, so during the shadow period this page is empty for the president.

The bell alert **Yesterday's digest is ready** opens this page.

## Past digests

**Past digests** lists every digest you may read: **Date** (with "(built late)" when it was), **Audience**, **Red flags** ("None", or the number, with "(2 high)" if some are high). Select **Open** to read the digest as it was written. An old digest is never recounted. **Show more** loads older ones. When there are none the page says "No digests yet."

## Red flags now

**Red flags now** checks every red flag that is switched on at the moment you open the page and shows the same cards as the digest, with "Checked at 10:42". Select **Check again** to check again. Nothing is saved: the digest at 9:00 keeps its own copy.

## Red-flag rules

**Red-flag rules** has one row for each red flag: **Red flag**, **Level**, **Threshold** (a number of days or hours), **Owner**, **On or off**, **Version** ("2 since 20 Dec 2026"). **History** under a row lists every version with its reason and who made it. Everyone who may read the page sees it; only the medical superintendent sees **Change**.

### Change a red flag (medical superintendent)

1. Select **Change** on the row. The window **Change red flag** opens.
2. Set the **Threshold**. It is a whole number inside the range shown under the box ("1 to 30 days").
3. Choose the **Level** (**High**, **Medium** or **Low**).
4. Choose the owner: **A role** (then choose the **Owner role**: every role of the hospital, by its name) or **A person** (then choose the **Owner person**: every staff member who is working or serving notice, shown as "Name (EMP-1234), Designation"; type part of a name or a staff number to find one).
5. Switch **Red flag is on** off to stop checking it, or on again.
6. Write the **Reason** (at least 5 characters). It is kept with the new version.
7. Select **Save change**. The system asks "Confirm it is you": type your password (and your two-step code). Then the change is saved as a new version and takes effect at once.

The older versions stay. A digest built before the change keeps showing the version it fired under; later digests show the new one.

## Digest audience

**Digest audience** (medical superintendent only) says who receives the digest: "Shadow: only you see the digest." or "The president receives the digest from 2 Jan 2027." The digest starts in shadow, so you can check it for a while (the plan suggests two weeks).

To set the date:

1. Fill in **The president receives the digest from** as YYYY-MM-DD (today or a later date).
2. Write the **Reason** (at least 5 characters).
3. Select **Save the date** and confirm it is you.

The table **Settings** lists every date set, with its reason, who set it and when. The president starts receiving digests from that date on; a digest already built keeps the audience it had.

## Daily numbers

**Daily numbers** shows the frozen number of each measure for a range of dates, one row for each day (the first week up to yesterday is shown at first). Fill in **From** and **To** (YYYY-MM-DD, at most 92 days) and select **Show**. The columns are the fifteen numbers, then the three derived figures (their column titles say **(provisional)**: the daily numbers are counts of the day, and the signed definitions are in the monthly MIS). A number that was counted again later with a different answer reads "14, restated 15 on 21 Dec 2026": the frozen 14 is the number of record and 15 is what a recount found. A day not yet frozen reads "(not frozen yet)". Below the table, **Restatements** lists them.

## Messages you may see

| Message | What to do |
|---|---|
| You do not have access to this screen. Ask IT if you need it. | Ask IT to give your login the right role. |
| No red flags today. | Nothing is wrong at the moment. |
| No digest has been built for you yet. | The digest is built at 9:00. A president sees it only from the date the medical superintendent set; until then ask the medical superintendent. |
| Today's digest has not been built yet. This is the latest one, from (date). | The 9:00 job has not run. If it is long past 9:15, tell IT. |
| This digest was built after 09:15, later than it should have been. | Read it as usual. IT can see why on **Background jobs**. |
| Nothing was changed. Change the number, the level, the owner or on or off first. | Change something, or select **Cancel**. |
| Choose a number from 1 to 30 days. | The threshold must be inside the range shown. |
| Someone else changed this red flag first. The page now shows their version: look at it and decide again. | Close the window, read the new version, then select **Change** again if you still want to. |
| That owner could not be found: the role does not exist, or the person is not active staff. | Choose another owner (for example if the person left while the window was open). |
| Choose today or a later date | The date to start the president's digest cannot be in the past. |
| Enter a real date as YYYY-MM-DD | Type the date as 2027-01-02. |
| Write the reason (at least 5 characters) | Write why. |
| Choose the first date before the last, and at most 92 days | Correct **From** and **To** on **Daily numbers**. |
| Not done: your password was not confirmed. | Select the button again and confirm it is you. |
| This was not found. It may not be one you can see. | A shadow digest is "not found" for the president. Ask the medical superintendent. |

## Not in the system yet

Email or SMS delivery of the digest (it is read in the system only), the monthly MIS is a separate set of screens ([The monthly MIS](monthly-mis.md)), and red flags other than the twelve above. Hand-over between the people named as owners still happens outside the system.
