// Every permission code the system knows. Roles hold codes from this list;
// routes declare the code they need. Add a code here before using it anywhere.
export const PERMISSIONS = Object.freeze({
  "platform.users.read": "See staff logins and their sessions",
  "platform.users.manage": "Create logins, reset passwords, end sessions",
  "platform.roles.manage": "Create roles and grant or revoke them",
  "platform.audit.read": "Read the audit and security logs",
  "platform.jobs.read": "See the background jobs, their last runs and any that are overdue",
  "hr.staff.read": "See staff records",
  "hr.staff.manage": "Create and update staff records",
  "hr.registration.verify": "Verify a professional registration entered by someone else",
  // Departments (hospital-wide): HR proposes, an HR manager approves (hr.department_change).
  // hr.department.manage lets IT administrators add new departments directly.
  "hr.department.propose": "Propose new departments, renames and deactivations",
  "hr.department.approve": "Approve or reject department changes proposed by someone else",
  "hr.department.manage": "Add departments",
  // Patients: every route checks these with a hospital-wide grant.
  "patients.patient.read": "Find patients and see their registration details",
  "patients.patient.register": "Register new patients and issue UHIDs",
  "patients.patient.update": "Correct a patient's registration details",
  // Allergies (slice 4): doctors and OPD nurses only, hospital-wide (front office and cashiers never see them).
  "patients.allergy.read": "See a patient's allergies",
  "patients.allergy.record": "Record a patient's allergies, \"No known allergies\", and mark an allergy entered in error",
  // Billing: hospital-wide. Prices and the catalogue belong to the hospital, not
  // to a unit, so every route and the approvals engine check these hospital-wide.
  "billing.tariff.read": "See services, price lists and prices",
  "billing.tariff.propose": "Propose price changes, by form or CSV import",
  "billing.tariff.approve": "Approve or reject price changes proposed by someone else",
  "billing.catalogue.propose": "Propose new services and panels, renames, re-categorisations and deactivations",
  "billing.catalogue.approve": "Approve or reject catalogue changes proposed by someone else",
  "billing.payment.collect": "Open and close a cashier session, take payments and print receipts",
  "billing.charge.read": "See charges, their amounts and the charges that could not be priced",
  // Discounts and refunds (slice 10a): hospital-wide. The billing executive proposes, the billing head approves;
  // the cashier pays an approved refund out of their own session (billing.payment.collect) and reads the refunds to pay.
  "billing.discount.propose": "Propose a discount on an unpaid fee or test, and withdraw your own proposal",
  "billing.discount.approve": "Approve or reject discounts proposed by someone else",
  "billing.discount.read": "See discounts and the discount report",
  "billing.refund.propose": "Propose a refund of a paid test or of the fee of a visit never seen, and withdraw your own proposal",
  "billing.refund.approve": "Approve or reject refunds proposed by someone else",
  "billing.refund.read": "See refunds, the refunds waiting to be paid, and refund vouchers",
  // Day close and charge exceptions (slice 10b): the billing head closes an earlier business day; the billing executive
  // prices a charge that could not be priced at the time, once a price exists.
  "billing.day_close": "Close an earlier business day, see closed days and download the day's receipts and refunds for accounts",
  "billing.exception.price": "Price a charge exception from the tariff, once a price exists",
  // OPD: hospital-wide in this slice (no OPD units are seeded yet).
  "opd.visit.read": "See OPD visits, their status and token",
  "opd.visit.create": "Start an OPD visit for a patient",
  "opd.visit.cancel": "Cancel an OPD visit before its fee is paid",
  "opd.visit.close": "Close an earlier day's unseen visit as not seen",
  "opd.queue.read": "See today's OPD queues of every doctor",
  "opd.consult.queue": "See your own OPD queue, call patients in and finish their visits",
  // Vitals and the consultation (slice 4): hospital-wide, except opd.consult.note,
  // which works only on the signed-in doctor's own visits (any scope).
  "opd.vitals.record": "Record vitals at an OPD visit and mark a set entered in error",
  "opd.vitals.read": "See the vitals recorded at OPD visits",
  "opd.note.read": "Read signed consultation notes and their diagnoses",
  "opd.consult.note": "Write, sign and amend the consultation note of your own OPD visits, and review the allergy list there",
  // Orders (slice 5): opd.order.place works only on the signed-in doctor's own visits (any scope); reading is hospital-wide.
  "opd.order.place": "Order tests and procedures at your own OPD visits, and cancel an unpaid item",
  "opd.order.read": "See the tests and procedures ordered at OPD visits (never their prices)",
  // E-prescriptions (slice 6): opd.prescription.write works only on the signed-in doctor's own visits (any scope); the others are hospital-wide.
  "pharmacy.formulary.read": "Search the hospital's drug formulary",
  "opd.prescription.write": "Prescribe drugs at your own OPD visits, and cancel a prescription you signed",
  "opd.prescription.read": "See the prescriptions written at OPD visits and today's prescriptions list",
  // Visit outcome and admission requests (slice 7): opd.outcome.write works only on the signed-in doctor's own visits (any scope); the others are hospital-wide.
  "opd.outcome.write": "Record the outcome of your own OPD visits: follow-up, referral or an admission request",
  "opd.outcome.read": "See the outcome recorded at OPD visits",
  "opd.followup.read": "See which patients are expected back for a follow-up, by date",
  "opd.referral.read": "See open referrals to a department or doctor and start the referred visit",
  // Appointments (slice 18).
  "opd.schedule.read": "See doctors' weekly sessions and the days they are not available",
  "opd.schedule.manage": "Add and end doctors' sessions, and add and withdraw their unavailability",
  "opd.appointment.read": "See the appointment day view, search appointments and see the appointments to rebook",
  "opd.appointment.book": "Book and reschedule appointments, and record reminder calls",
  "opd.appointment.cancel": "Cancel an appointment with a reason",
  "opd.appointment.checkin": "Check in a booked patient on the day, which starts the OPD visit",
  "opd.appointment.mine": "See your own appointments as a doctor",
  // OPD dispensing (slice 8): the pharmacist; all hospital-wide.
  "pharmacy.receipt.create": "Record a goods receipt: the batches, expiry dates and MRP of medicines received",
  "pharmacy.stock.read": "See the pharmacy stock, near-expiry batches, goods receipts and bounced prescriptions",
  "pharmacy.dispense": "Prepare, hand over or cancel the dispensing of a signed prescription",
  "pharmacy.register.read": "Read the Schedule H1 and narcotic registers",
  // Laboratory (slice 11): all hospital-wide. lab.status.read gives the status words only (OPD nurse); lab.report.read gives released values.
  "lab.sample.collect": "Collect lab samples after confirming the patient's identity, and print their labels",
  "lab.sample.receive": "Receive lab samples by number, or reject them with a reason",
  "lab.worklist.read": "See the lab worklists and a test's entry page",
  "lab.result.enter": "Enter and save lab results before they are verified",
  "lab.result.verify": "Verify entered lab results",
  "lab.report.release": "Release a verified lab result as a report (not the person who entered or verified it)",
  "lab.report.amend": "Amend a released lab report with a reason, as a new version",
  "lab.report.read": "Read released lab reports and print them",
  "lab.status.read": "See the status in words of the lab tests ordered at a visit, never a value",
  "lab.critical.record": "Record who was told a critical lab value, and see the critical value list",
  "lab.critical.oversee": "See every open and overdue critical lab value (medical superintendent, pathologists)",
  // Radiology (slice 12): all hospital-wide. radiology.status.read gives the status words only (OPD nurse); radiology.report.read gives released reports.
  // The medical superintendent oversees radiology critical findings with the existing lab.critical.oversee (one page lists both).
  "radiology.booking.manage": "Book, reschedule and cancel imaging appointments, mark did not come, and print the appointment slip",
  "radiology.calendar.read": "See the machine calendar",
  "radiology.machine.manage": "Add and edit imaging machines, and enter or end machine downtime",
  "radiology.study.perform": "Check in imaging patients after confirming their identity, record contrast consent, start and finish studies",
  "radiology.report.write": "Write, verify, release and amend imaging reports",
  "radiology.report.read": "Read released imaging reports and print them",
  "radiology.status.read": "See the status in words of the imaging studies ordered at a visit, never a report",
  "radiology.critical.record": "Record who was told a critical imaging finding, and see the radiology critical list",
  // Masters (slice 13): all hospital-wide. The owning department proposes; a second person approves (approvals engine).
  "pharmacy.master.read": "See the formulary, dose rules and vendors, and the changes waiting for approval",
  "pharmacy.master.propose": "Propose new medicines, dose rule changes and vendors, and changes to them",
  "pharmacy.master.approve": "Approve or reject formulary, dose rule and vendor changes proposed by someone else",
  "lab.master.read": "See the lab test setup, reference ranges and the changes waiting for approval",
  "lab.master.propose": "Propose the setup of a lab test, new reference ranges and pathologist release",
  "lab.master.approve": "Approve or reject lab test setup changes proposed by someone else",
  "radiology.master.read": "See the imaging study setup and the changes waiting for approval",
  "radiology.master.propose": "Propose the setup of an imaging study and new versions of its template and slot",
  "radiology.master.approve": "Approve or reject imaging study setup changes proposed by someone else",
  "inpatient.admission_request.read": "See the admission requests waiting for the admission desk",
  "inpatient.admission_request.handle": "Record that a requested patient was admitted, or cancel the request",
  // Emergency (slice 14): ed.mlc.read is granted hospital-wide (medical superintendent, quality team) or for one unit (head of department).
  "ed.case.register": "Register an emergency arrival, or start an emergency visit for a patient who has a UHID",
  "ed.case.read": "See the emergency board, an emergency case without its medico-legal details, and today's counts",
  "ed.patient.identify": "Give an unknown emergency patient their identity, or note the UHID they already have",
  "ed.triage.record": "Triage an emergency patient, record vitals and re-triage",
  "ed.treatment.take": "Take an emergency case, or take it over from another emergency doctor",
  "ed.medication.record": "Record medicines given or not given to an emergency patient",
  "ed.disposition.record": "Record the disposition of an emergency case: admit, home, to OPD, LAMA, death or referral out",
  "ed.handover.record": "Record the hand-over and the time the emergency patient left",
  "ed.mlc.write": "Mark an open emergency case as medico-legal and write its medico-legal details, as the case's doctor",
  "ed.mlc.read": "Read medico-legal records and the MLC register (every read is logged)",
  // Admission, beds and deposits (slice 16). Unit-scoped grants (ward nurse, housekeeping) see only their units; a guessed id elsewhere is a 404.
  "inpatient.admission.read": "See the admissions list and an admission (the deposit status, never a price or balance)",
  "inpatient.admission.manage": "Start an admission, estimate, record consent, reserve and allot a bed, print the wristband, cancel, and hold a bed for a transfer",
  "inpatient.bed.read": "See the bed board",
  "inpatient.ward.care": "Receive a patient or a transfer in the ward with the nursing assessment, and block or unblock a bed",
  "inpatient.transfer.request": "Request a transfer for an admission of your department, and cancel it",
  "inpatient.housekeeping.work": "Start cleaning a bed and mark it ready",
  "inpatient.operations.read": "See the bed operations board",
  "inpatient.deposit_waiver.propose": "Ask for a deposit waiver on a short cash admission",
  "inpatient.deposit_waiver.approve": "Approve or reject a deposit waiver asked for by someone else",
  // Slice 17: the midnight census and bed setup. Reruns need recent authentication and a reason; the maker is never the checker.
  "inpatient.census.read": "See the midnight census of each day: counts, bed-day lines and (with billing permission) their charges",
  "inpatient.census.rerun": "Run a day's census again; only corrections are posted",
  "inpatient.bed_setup.propose": "Propose new wards and beds, renames, bed class changes and bed deactivations",
  "inpatient.bed_setup.approve": "Approve or reject ward and bed changes proposed by someone else",
  "inpatient.money_setup.propose": "Propose bed class names, room services and deposit rules",
  "inpatient.money_setup.approve": "Approve or reject room class and deposit rule changes proposed by someone else",
  "billing.deposit.collect": "Take a deposit receipt for an admission in your own open cashier session",
  "billing.deposit.read": "See the deposits list, an admission's deposits and the low-balance list",
  // Ward care (slice 19). Doctors and HODs are scoped to the admission's department, ward nurses to the ward; a guessed id elsewhere is a 404.
  "inpatient.chart.read": "Open an inpatient's chart: round notes, observations, intake and output, risks, orders and results",
  "inpatient.round.write": "Write, sign and amend your own round notes",
  "inpatient.order.place": "Place and cancel lab and imaging orders for an admission of your department",
  "inpatient.observation.record": "Record observations, intake and output and risk reassessments, and mark one entered in error",
  "inpatient.ews.review": "Record a doctor's review of a high early-warning score",
  "inpatient.rounds.oversee": "See Ward rounds for a department: who has not been seen today and who needs review",
  // Medication loop (slice 20). Doctors and HODs are scoped to the admission's department, ward nurses to the ward; the pharmacy ones are hospital-wide.
  "inpatient.medication.order": "Order, stop and change medicines for an admission of your department",
  "inpatient.medication.administer": "Chart medicine doses given, held, refused or missed, and return unused medicines to the pharmacy",
  // Handover and diet (slice 21). Ward nurse grants are per ward or ICU unit; dietician, kitchen and the oversight ones are hospital-wide.
  "inpatient.handover.write": "Write, hand over and accept the nursing handover of your ward, and add addenda to its notes",
  "inpatient.handover.oversee": "See every ward's handovers and their flags, add addenda, and close a handover that was not accepted or not done, with a reason",
  "inpatient.diet.order": "Order or change an inpatient's diet, for your ward (ward nurse) or any ward (dietician)",
  "inpatient.kitchen.list": "See the kitchen list for a meal (initials, bed and diet only) and mark changes as seen",
  "pharmacy.medication.verify": "Verify or reject inpatient medicine orders, and do the second check of a high-alert medicine",
  "pharmacy.ward.dispense": "Dispense verified inpatient medicines to the ward and print their labels",
  "pharmacy.return.check": "Check medicines returned from the wards: back on the shelf or discarded",
  // OT booking and the OT day (slice 22). ot.booking.write and ot.operation_note.write are scoped to the admission's department, ot.case.run to the OT unit, ot.pac.record is hospital-wide.
  "ot.schedule.read": "See the OT schedule and the OT bookings of your department, and open a booking or a case",
  "ot.booking.write": "Book, reschedule and cancel an operation for an admission of your department, and record the procedure consent",
  "ot.pac.record": "Record the pre-anaesthetic check and the anaesthesia record of a case",
  "ot.case.run": "Check a patient into the theatre, record times, the surgical safety checklist, consumables and implants used, and close the case",
  "ot.operation_note.write": "Write, sign and add addenda to the operation note of an admission of your department",
  // The ICU stay (slice 23). chart.record, device.record and board.read are per ICU unit for ward nurses and ICU doctors (a doctor's device.record is the department's); device_days.read is hospital-wide for the superintendents and per unit for an ICU doctor.
  "inpatient.icu.chart.record": "Record the hourly ICU chart of a patient in your ICU unit, and mark an entry entered in error",
  "inpatient.device.record": "Record a ventilator, central line or urinary catheter put in or taken out, and mark one entered in error",
  "inpatient.icu.board.read": "See the ICU board of an ICU unit: beds, patients, devices and overdue hourly charts",
  "inpatient.device_days.read": "See device days and ICU occupancy by unit and month, without patient names",
  // Planned discharge and the inpatient bill (slice 24). Doctors and HODs are scoped to the admission's department, the ICU doctor and ward nurses per unit; billing, cashier and the superintendents are hospital-wide. The summary is signed only by the admission's consultant or the department's head (DC1).
  "inpatient.discharge.advise": "Advise discharge of an admission of your department, change the expected departure and withdraw the advice before the gate pass",
  "inpatient.discharge.summary.write": "Draft the discharge summary of an admission of your department, and start an amendment",
  "inpatient.discharge.summary.sign": "Sign or amend the discharge summary of an admission you are the consultant of, or of your department as its head",
  "inpatient.discharge.clearance.nursing": "Record or undo the nursing clearance for a patient in a bed of your unit",
  "inpatient.discharge.clearance.pharmacy": "Record or undo the pharmacy clearance of a discharging patient",
  "inpatient.discharge.read": "See the Discharge tab of an admission and the Discharges board (the summary is read as the chart is, and logged)",
  "billing.ip_bill.read": "See an admission's bill account, its interim and final bills, and print them",
  "billing.ip_bill.make": "Make an interim bill, a final bill, or a final bill again",
  "billing.discharge_credit.propose": "Propose a discharge credit for the amount due on a final bill, and withdraw your own proposal",
  "billing.discharge_credit.approve": "Approve or reject a discharge credit proposed by someone else",
  "billing.settlement.collect": "Take the settlement of a final bill in your own open cashier session",
  "inpatient.gate_pass.issue": "Issue and print the gate pass of a discharging patient",
  "inpatient.departure.record": "Record that a patient left, with the gate pass number, for a patient in a bed of your unit",
  // The other ways a stay ends (slice 25). Doctors are scoped to the admission's department (the ICU doctor to the ICU unit), ward nurses per unit; the superintendents, medical records, quality and billing are hospital-wide (the head of department sees its own department's reviews).
  "inpatient.lama.record": "Record a patient leaving against medical advice for an admission of your department, and withdraw it before the patient leaves",
  "inpatient.referral_out.record": "Refer a patient out to another hospital from an admission of your department, and withdraw it before the patient leaves",
  "inpatient.death.record": "Record a death with its cause for an admission of your department, and record that the relatives were informed",
  "inpatient.death.certify": "Sign and amend the medical certificate of cause of death of an admission of your department",
  "inpatient.abscond.record": "Record that a patient absconded from your unit",
  "inpatient.abscond.acknowledge": "Acknowledge an absconding as the medical superintendent",
  "inpatient.body.release": "Record relatives informed, the body leaving the ward and the body handover, for a patient of your unit",
  "inpatient.death.registrar": "Record the registrar of births and deaths report and the certificate copy sent",
  "inpatient.stay_end.read": "See the Stay ends page: every LAMA, death, referral and absconding with its open steps",
  "inpatient.death.void.propose": "Propose that a death was recorded in error, before the body leaves the ward",
  "inpatient.death.void.approve": "Approve or reject a proposal that a death was recorded in error, made by someone else",
  "quality.review.read": "See the death, LAMA and referral reviews and their actions",
  "quality.review.write": "Save, close and add addenda to a review, and add its actions",
  "billing.dues.read": "See the Dues page: ended admissions with an amount due or no final bill",
  // Patient merge (slice 15): propose a merge or a reversal; a second person with approve decides it (platform/approvals).
  "patients.merge.propose": "Propose merging two records of the same person, or reversing a merge",
  "patients.merge.approve": "Approve or reject a proposed merge or reversal made by someone else",
  "patients.merge.read": "See the merge history and each merge",
  // Medical records (slice 26): the MRD officer works and closes the record of every ended stay; the medical superintendent decides reopenings, releases of copies to police and courts, and retention changes.
  "records.chart.read": "See the medical records work list and the record of any ended stay, read-only",
  "records.chart.code": "Receive the file, tick the manual items, accept an item as missing and save the ICD-10 coding",
  "records.chart.close": "Close a medical record once it is complete and coded",
  "records.chart.reopen.propose": "Propose reopening a closed medical record",
  "records.chart.reopen.approve": "Approve or reject reopening a closed medical record, proposed by someone else",
  "records.release.read": "See the release-of-copies log and each release slip",
  "records.release.request": "Make and cancel a request to release copies of a medical record",
  "records.release.record": "Record that approved copies were released and print the release slip",
  "records.release.approve": "Approve or refuse a release of copies requested by someone else",
  "records.retention.read": "See the retention rules and what is due for review",
  "records.retention.propose": "Propose a change to a retention rule",
  "records.retention.approve": "Approve or reject a retention rule change proposed by someone else",
  "records.deficiency.read": "See the Records to complete list: the missing items of ended stays that the clinician or ward can still fix",
  // Packages, the payer at admission and cashless insurance (slice 27). The billing executive proposes and works the insurance desk, the billing head approves; a role never holds both halves of one kind.
  "billing.payer.read": "See the active payers (price lists) to choose at admission",
  "billing.payer.change.propose": "Propose changing the payer of an admission before any charge is posted",
  "billing.payer.change.approve": "Approve or reject a payer change proposed by someone else",
  "billing.package.read": "See the packages, their versions, inclusions and prices, and an admission's package with its limits used",
  "billing.package.change.propose": "Propose a new package, a new version, a package price or a deactivation",
  "billing.package.change.approve": "Approve or reject a package change proposed by someone else",
  "billing.package.attach.propose": "Propose attaching or removing a package on an admission",
  "billing.package.attach.approve": "Approve or reject attaching or removing a package, proposed by someone else",
  "billing.insurance.read": "See insurance cases, policy details, the outstanding claims and the deductions report",
  "billing.insurance.write": "Record the steps of an insurance case: eligibility, pre-authorisation, queries, approvals, claim, payments and deductions",
  "billing.insurance.rules": "Set each payer's claim upload days",
  "billing.claim.close.propose": "Propose closing a claim with an amount still outstanding (a write-off)",
  "billing.claim.close.approve": "Approve or reject closing a claim with a write-off, proposed by someone else",
  // Concessions, approval limits and Not billed (slice 28). Every approval is also checked against the decider's limit by role (billing_approval_limit).
  "billing.concession.read": "See an admission's concessions and the Concession line on its bill",
  "billing.concession.propose": "Propose a concession on an inpatient bill, and withdraw your own proposal",
  "billing.concession.approve": "Approve or reject a concession proposed by someone else, within your approval limit",
  "billing.approval_limit.read": "See the approval limit of each role and the billing settings",
  "billing.approval_limit.change.propose": "Propose a change to a role's approval limit, and change the billing settings",
  "billing.approval_limit.change.approve": "Approve or reject a change to an approval limit proposed by someone else",
  "billing.not_billed.read": "See the Not billed lists: work done with no charge, after a reversal, and exceptions waiting",
  // Pharmacy and stores (slice 29). Indent and count permissions are unit-scoped (a grant covers its unit; hospital-wide covers every unit); the rest hospital-wide.
  // Purchase order and adjustment approvals are also checked against the decider's limit by role (pharmacy_approval_limit).
  "pharmacy.reorder.set": "Set a store's reorder levels and maximum levels",
  "pharmacy.rate_contract.read": "See the rate contracts (approved vendor, contracted rate per pack) and the changes waiting",
  "pharmacy.rate_contract.propose": "Propose a new rate contract or the end of one",
  "pharmacy.rate_contract.approve": "Approve or reject a rate contract change proposed by someone else",
  "pharmacy.purchase.read": "See purchase orders, what is due and overdue, and the receipts against them",
  "pharmacy.purchase.create": "Raise a purchase order (which asks for approval), cancel it before any receipt, and short-close it",
  "pharmacy.purchase.approve": "Approve or reject a purchase order raised by someone else, within your approval limit",
  "pharmacy.indent.create": "Raise an indent to the main store for a unit you are granted, cancel it, and acknowledge what that unit receives",
  "pharmacy.indent.read": "See the indents of a unit you are granted, or every indent (store keeper, materials manager)",
  "pharmacy.issue": "Issue stock from the main store against indents, and close indent lines with a reason",
  "pharmacy.count.do": "Start, record and submit a stock count, receive a transfer, and propose writing off expired stock, for a store of a unit you are granted",
  "pharmacy.adjustment.approve": "Approve or reject a stock adjustment, expired write-off or transit loss proposed by someone else, within your approval limit",
  "pharmacy.non_formulary.request": "Request the use of a medicine that is not in the formulary for a patient of your current encounter",
  "pharmacy.non_formulary.approve": "Approve or reject a non-formulary medicine request (chair of the pharmacy committee)",
  "pharmacy.approval_limit.read": "See the purchase and stock adjustment approval limit of each role",
  "pharmacy.approval_limit.change.propose": "Propose a change to a role's purchase or stock adjustment approval limit",
  "pharmacy.approval_limit.change.approve": "Approve or reject a change to a purchase approval limit proposed by someone else",
  "pharmacy.formulary_review.read": "See the formulary review: bounces, non-formulary uses and medicines nobody uses",
  // Roster, attendance, leave and swaps (slice 30, Hospital HR 3 to 5). Roster, norm, attendance-read and swap permissions are checked against the roster's
  // scope: the nursing superintendent keeps every unit roster, a head of department the rosters of their own department. Anyone with a login linked to
  // an ACTIVE or NOTICE staff record also has My shifts and leave, which needs no permission (the server takes the staff id from the session).
  "hr.roster.read": "See rosters (a unit's nurses see only the published roster of their own unit)",
  "hr.roster.write": "Create, edit, copy, publish and amend the rosters you keep, and cancel approved leave on them",
  "hr.staffing_norm.set": "Set the target number of staff per shift for the units or department you keep rosters for",
  "hr.attendance.read": "See attendance against the roster (a head of department: their department)",
  "hr.attendance.import": "Import the attendance devices' punch file and see past imports",
  "hr.attendance.mark": "Mark someone in or out by hand, with a reason (never yourself)",
  "hr.leave.record": "Enter leave for a staff member, and cancel approved leave",
  "hr.leave.approve": "Approve or reject leave of the people you decide for",
  "hr.swap.approve": "Approve or reject shift swaps on the rosters you keep",
  // Training, renewals and exit (slice 31, Hospital HR 6 to 8). My training needs no permission (the server takes the staff id from the session). Nobody acts
  // on their own record. Scope: a head of department reads training of their own department's staff; the nursing superintendent reads and manages nursing staff.
  "hr.training.read": "See courses, training sessions, completions and who is due mandatory training (a head of department: their department; the nursing superintendent: nursing staff)",
  "hr.training.manage": "Add and change courses and the mandatory list, schedule and cancel training sessions, book people, record attendance and certificates obtained outside (never for yourself)",
  "hr.renewal.read": "See the renewals list and alerts: registrations and certificates about to expire (the nursing superintendent: nursing staff)",
  "hr.renewal.acknowledge": "Acknowledge an expired clinical registration reported to you (never your own)",
  "hr.exit.manage": "Record an exit, change the last working day, withdraw an exit, reopen a clearance item and end someone's access now (never your own exit)",
  "hr.exit.read": "See exits and their clearance",
  "hr.exit.clear": "Clear the exit clearance items of your function (never your own exit)",
  // Maintenance requests and biomedical equipment (slice 32, Facilities 1 and 2). Raising a request and My maintenance requests need no permission: every login
  // linked to a staff record has them (the server takes the staff id from the session). Which category or asset kind a holder of manage or record may act on
  // (facilities manager: everything but biomedical work and FACILITY assets; biomedical engineer: BIOMEDICAL) is decided by the server and shown as youCan flags.
  "facilities.request.read": "See every maintenance request, the escalated ones and the priority limits",
  "facilities.request.manage": "Assign maintenance requests, set their priority, reassign, cancel, and close one without sign-off after 72 hours (biomedical engineers: biomedical requests only)",
  "facilities.request.work": "Be assigned maintenance requests, start them, mark waiting for parts and record work done",
  "facilities.request.sign_off": "Sign off finished maintenance requests for the unit you are granted (never work you did yourself)",
  "facilities.asset.read": "See the asset register, service contracts, preventive maintenance, calibration, breakdowns and the downtime report",
  "facilities.asset.manage": "Add, edit and retire assets, record their service contracts, and link a biomedical asset to a radiology machine",
  "facilities.maintenance.record": "Record preventive maintenance and calibration, log breakdowns and put assets back in service (biomedical engineers: biomedical assets; facilities manager: facility assets)",
  "facilities.limits.manage": "Change the time limits of each maintenance priority, with a reason",
  // Housekeeping schedules, biomedical waste, licences and the statutory calendar (slice 33, Facilities 3 to 5). Scope: cleaning.read and waste.read are
  // hospital-wide or per unit (a per-unit holder sees only their units); cleaning.work, cleaning.request and waste.record are per unit (the waste in-charge holds
  // waste.record hospital-wide); the rest are hospital-wide. facilities.compliance.work needs ownership: the server checks the person owns the licence or duty.
  "facilities.cleaning.read": "See cleaning areas, their schedules, cleaning rounds and the cleaning compliance report",
  "facilities.cleaning.manage": "Set up cleaning areas and their schedules, cancel a round with a reason, and inspect finished rounds (never one you cleaned yourself)",
  "facilities.cleaning.work": "Mark the cleaning rounds of your units done",
  "facilities.cleaning.request": "Ask for an extra cleaning of an area in your unit, for example after a spill",
  "facilities.waste.record": "Record the biomedical waste bags weighed in your unit, and correct them before they are handed over",
  "facilities.waste.read": "See biomedical waste weights, the bags waiting for handover and the handover log",
  "facilities.waste.handover": "Hand biomedical waste over to the authorised operator, and keep the list of operators",
  "facilities.licence.read": "See licences, statutory duties, their alerts and the statutory calendar",
  "facilities.licence.manage": "Add and edit licences and statutory duties, name their owners, act on any of them, and surrender a licence",
  "facilities.compliance.work": "Act on the licences and statutory duties you own: start a renewal, record it renewed, record a duty done",
  // Incidents and alerts (slice 34, Quality and governance). Reporting an incident, My incidents, working an incident you investigate or an action you own, and
  // seeing and acknowledging your own alerts need no permission: every login linked to a staff record has them (the server takes the staff id from the session).
  "quality.incident.read": "See every incident with its reporter, findings and actions, and the overdue lists",
  "quality.incident.manage": "Grade an incident, name and change its investigator and due date, add and drop actions, decline and close (never one you reported)",
  // Feedback and complaints (slice 35). The patient's feedback page needs no login and no permission (its own server and database login).
  "quality.feedback.slip": "Print a feedback slip for a finished visit or stay, and enter a paper feedback form (a ward nurse: for stays of their unit)",
  "quality.complaint.record": "Record a complaint received in person, by phone, by letter or by email",
  "quality.complaint.read": "See every complaint with the patient and the whole timeline",
  "quality.complaint.manage": "Reassign a complaint to another department, change its reply due date and withdraw it, and reply to and close any complaint",
  "quality.complaint.handle": "Read, reply to and close the complaints of your own department, and see its feedback scores and comments",
  "quality.feedback.read": "See feedback scores by department and doctor, the comments and the complaint times of every department",
  // The president's red flags and the 9:00 digest (slice 36). The president role holds read permissions only; the digest and the numbers hold no patient data.
  "mis.digest.read": "See the daily digest: yesterday's numbers, restatements and red flags with their owners (the president sees live digests only, the medical superintendent both)",
  "mis.redflag.read": "See the red-flag rules and the red flags as they stand now",
  "mis.redflag.manage": "Change a red flag's threshold, severity, owner and on or off as a new dated version, and set the date the president starts receiving the digest",
  "mis.numbers.read": "See the frozen daily numbers with their derived figures and restatements",
  // The monthly MIS (slice 37). The signed KPI dictionary, the monthly pack and the doctor scorecards; none holds patient data.
  "mis.kpi.read": "See the KPI dictionary: every KPI, what it counts, its target and its signed versions",
  "mis.kpi.propose": "Propose a KPI definition or target for the medical superintendent to sign",
  "mis.kpi.sign": "Sign or reject a KPI definition proposed by someone else",
  "mis.monthly.read": "See the monthly MIS packs once they are released",
  "mis.monthly.manage": "See every monthly pack from the day it is built, release a pack early, answer doctors' scorecard queries, see every scorecard and set the monthly audience",
  "mis.scorecard.own": "See your own monthly scorecard from the day it is built and raise a query on it",
  "mis.scorecard.department": "See the monthly scorecards of the doctors of your own department, once released",
  "mis.scorecard.all": "See every doctor's monthly scorecard, once released",
  "alerts.read_all": "See every alert with its timeline and recipients, and the acknowledgement times report",
  "alerts.settings.manage": "Change the time to acknowledge each kind and level of alert, as dated versions with a reason",
});

export const PERMISSION_CODES = Object.freeze(Object.keys(PERMISSIONS));

export function isPermission(code) {
  return Object.hasOwn(PERMISSIONS, code);
}

/**
 * Permissions whose per-unit grants count only on units of the listed kinds (least privilege, F5 of slice 23).
 * A ward nurse holds the ICU board permission on her unit, which may be a plain ward: there it grants nothing.
 * A hospital-wide grant is not affected. Other permissions are not listed: ward nurses record devices on wards,
 * and the database already refuses an ICU chart entry on a non-ICU bed.
 */
export const UNIT_KIND_RESTRICTED_PERMISSIONS = Object.freeze({
  "inpatient.icu.board.read": Object.freeze(["ICU"]),
});

/** Whether a per-unit grant of `code` counts on a unit of kind `unitKind` (undefined or null: unknown, so a restricted code does not count). */
export function unitKindAllows(code, unitKind) {
  const kinds = UNIT_KIND_RESTRICTED_PERMISSIONS[code];
  return kinds === undefined || kinds.includes(unitKind);
}
