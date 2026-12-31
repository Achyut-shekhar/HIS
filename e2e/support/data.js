// The run's synthetic data: invented people (mobiles in a made-up 98765 001xx
// block) and services with an E2E- code. The global setup registers and prices
// them through the API; the journeys find them through the screens. Each
// journey that changes something has its own patient or service, so the
// journeys stay independent of each other and of their order.

/**
 * The run's logins (backend/src/platform/seed/demo-staff.js, the first IT
 * admin, and a second IT admin seeded by support/seed-logins.js). twoStep:
 * the login holds it_admin, which needs two-step login.
 * - itadmin starts without two-step login: only tests/it-admin.spec.js logs
 *   in as itadmin, and sets it up through the screens (its secret lives in
 *   that file's memory only).
 * - it_officer has it set up by the global setup through the API; the other
 *   journeys use it as "the IT admin" (support/journey.js holds its app).
 */
export const USERS = Object.freeze({
  clerk: Object.freeze({ username: "kavita.rawat", displayName: "Kavita Rawat" }),
  cashier: Object.freeze({ username: "rohit.bisht", displayName: "Rohit Bisht" }),
  doctor: Object.freeze({ username: "anil.joshi", displayName: "Dr Anil Joshi" }),
  nurse: Object.freeze({ username: "sarita.uniyal", displayName: "Sarita Uniyal" }),
  pharmacist: Object.freeze({ username: "neha.negi", displayName: "Neha Negi" }),
  admission: Object.freeze({ username: "manoj.rautela", displayName: "Manoj Rautela" }),
  // The laboratory (slice 11).
  phlebotomist: Object.freeze({ username: "suresh.kunwar", displayName: "Suresh Kunwar" }),
  labTech: Object.freeze({ username: "kiran.mamgain", displayName: "Kiran Mamgain" }),
  pathologist: Object.freeze({ username: "shalini.raturi", displayName: "Dr Shalini Raturi" }),
  superintendent: Object.freeze({ username: "mahesh.dangwal", displayName: "Dr Mahesh Dangwal" }),
  // Radiology (slice 12).
  radiologyDesk: Object.freeze({ username: "lalit.badoni", displayName: "Lalit Badoni" }),
  radiographer: Object.freeze({ username: "hemant.pundir", displayName: "Hemant Pundir" }),
  radiologist: Object.freeze({ username: "ritu.kothiyal", displayName: "Dr Ritu Kothiyal" }),
  billingExec: Object.freeze({ username: "amit.thapa", displayName: "Amit Thapa" }),
  billingHead: Object.freeze({ username: "sunita.pant", displayName: "Sunita Pant" }),
  hr: Object.freeze({ username: "meenakshi.dobhal", displayName: "Meenakshi Dobhal" }),
  // Enters professional registrations; meenakshi.dobhal (hr.registration.verify) verifies them.
  hrExec: Object.freeze({ username: "pooja.bhatt", displayName: "Pooja Bhatt" }),
  demoItAdmin: Object.freeze({ username: "vikas.chauhan", displayName: "Vikas Chauhan", twoStep: true, employeeNo: "EMP-1008" }),
  itAdmin: Object.freeze({ username: "itadmin", displayName: "IT Administrator", twoStep: true }),
  itOfficer: Object.freeze({ username: "it_officer", displayName: "Second IT Administrator", twoStep: true, employeeNo: "IT-0002" }),
});

/** Staff records of the administration journeys (synthetic people, E2E- employee numbers). */
export const STAFF = Object.freeze({
  // Typed into the New staff form by HR in the staff-and-logins journey; IT
  // then creates the login and grants the role the designation suggests.
  newHire: Object.freeze({
    employeeNo: "E2E-0101",
    fullName: "Pooja Semwal",
    designation: "Front Office Executive",
    department: "Front Office",
    suggestedUsername: "pooja.semwal",
    suggestedRole: "Front office (registration)",
    nav: Object.freeze(["Home", "Find a patient", "Register a patient", "OPD queues", "Visits left open", "Follow-ups", "Referrals", "Merge history", "Appointments", "Reminder calls", "To rebook", "Doctor schedules", "My requests"]),
  }),
  // Created by meenakshi.dobhal through the API in the global setup; never given a
  // login (separation of duties journey).
  noLogin: Object.freeze({ employeeNo: "E2E-0201", fullName: "Manoj Bhatt", designationCode: "CASHIER", departmentCode: "ACCOUNTS" }),
  // Created and approved in privileged-access.spec.js.
  privilegedHire: Object.freeze({
    employeeNo: "E2E-0301",
    fullName: "Ananya Bist",
    designation: "Billing Head",
    department: "Accounts",
    username: "ananya.bist",
    roleOption: "Billing head (needs approval by another IT admin)",
    roleName: "Billing head",
  }),
  // A medical officer added by the HR executive in professional-registration.spec.js,
  // with a MEDICAL registration typed with spaces and in lower case (the
  // screens show it as registrationNo), verified by the HR manager; IT then
  // grants the doctor role, and HR revokes the registration.
  newDoctor: Object.freeze({
    employeeNo: "E2E-0401",
    fullName: "Rohit Kandpal",
    designation: "Medical Officer",
    department: "Medicine",
    username: "rohit.kandpal",
    council: "Uttarakhand Medical Council",
    typedNo: "uk 2019 4417",
    registrationNo: "UK20194417",
    registeredOn: "2019-06-01",
    roleName: "Doctor (OPD)",
    profession: "Medical (doctor)",
    nav: Object.freeze(["Home", "Find a patient", "My queue", "My appointments", "Doctor schedules", "Vitals", "Inpatients", "Discharges", "Stay ends", "Records to complete", "Bed board", "OT schedule", "Prescriptions", "Implant register", "Formulary", "Vendors", "My requests"]),
  }),
});

const patient = (p) => Object.freeze({ noMobile: false, relative: null, addressLine: null, cityOrVillage: null, pinCode: null, legacyMrn: null, ...p });

/** Registered by kavita.rawat in the global setup (POST /patients). */
export const PATIENTS = Object.freeze({
  // Found by mobile from the header search; then typed again with a folded
  // spelling (Kavita / Kavitha), the same date of birth and the same mobile.
  duplicateTarget: patient({
    fullName: "Kavita Rawat",
    sex: "FEMALE",
    birth: { kind: "DATE", date: "1988-03-14" },
    mobile: "9876500101",
    relative: { relation: "FATHER", name: "Mohan Rawat" },
    addressLine: "House 12, Ward 3",
    cityOrVillage: "Dehradun",
    pinCode: "248001",
  }),
  // Corrected by the front office journey.
  toCorrect: patient({
    fullName: "Suresh Negi",
    sex: "MALE",
    birth: { kind: "DATE", date: "1975-07-02" },
    mobile: "9876500102",
    cityOrVillage: "Haridwar",
    pinCode: "249401",
  }),
  // Opened before logging out (session journey).
  forSession: patient({ fullName: "Anita Bisht", sex: "FEMALE", birth: { kind: "DATE", date: "1992-11-20" }, mobile: "9876500103" }),
  // Opened read-only by the cashier.
  forCashier: patient({ fullName: "Rakesh Joshi", sex: "MALE", birth: { kind: "DATE", date: "1969-01-09" }, mobile: "9876500104", cityOrVillage: "Roorkee" }),
});

/** Typed in the registration form by the front office journey (never seeded). */
export const NEW_PATIENT = Object.freeze({
  fullName: "Deepika Rana",
  sexLabel: "Female (F)",
  birthText: "05/06/1999",
  mobile: "9876500105",
  cityOrVillage: "Rishikesh",
  pinCode: "249201",
});
export const NEAR_DUPLICATE = Object.freeze({
  fullName: "Kavitha Rawat",
  sexLabel: "Female (F)",
  birthText: "14/03/1988",
  mobile: PATIENTS.duplicateTarget.mobile,
});

const service = (s) => Object.freeze({ category: "INVESTIGATION", ...s });

/**
 * Created and priced on CASH from today through maker-checker in the global
 * setup. cashPaise is sent; cashText is how the screens show it (asserted
 * without the rupee sign, so these files stay ASCII).
 */
export const SERVICES = Object.freeze({
  approve: service({ code: "E2E-XRAY", name: "Chest X-ray PA view E2E", cashPaise: 50_000, cashText: "500.00" }),
  reject: service({ code: "E2E-ECG", name: "Electrocardiogram E2E", cashPaise: 30_000, cashText: "300.00" }),
  withdraw: service({ code: "E2E-USG", name: "Ultrasound abdomen E2E", cashPaise: 120_000, cashText: "1,200.00" }),
  deactivate: service({ code: "E2E-CBC", name: "Complete blood count E2E", cashPaise: 25_000, cashText: "250.00" }),
  view: service({ code: "E2E-DRESS", name: "Wound dressing E2E", category: "PROCEDURE", cashPaise: 15_000, cashText: "150.00" }),
  // Tests the doctor orders in the OPD journeys (opd-journey.spec.js, billing-adjustments.spec.js).
  creatinine: service({ code: "E2E-LAB-CREAT", name: "Serum creatinine E2E", cashPaise: 40_000, cashText: "400.00" }),
  lipid: service({ code: "E2E-LAB-LIPID", name: "Lipid profile E2E", cashPaise: 80_000, cashText: "800.00" }),
  thyroid: service({ code: "E2E-LAB-THY", name: "Thyroid profile E2E", cashPaise: 60_000, cashText: "600.00" }),
});


/**
 * The OPD visit (slice 3): MEDICINE consultations and a panel, created and
 * priced from today through maker-checker in the global setup, as the demo
 * seed does for his_dev (backend/src/modules/billing/seed/synthetic-services.js).
 * anil.joshi (EMP-1003, MEDICINE, verified registration, doctor role) is the
 * eligible doctor; kavita.rawat makes the visits and rohit.bisht collects.
 * - newVisit and followUp: priced on CASH and on the panel;
 * - free: 0 on both, so its visit needs no payment and goes straight to the queue;
 * - unpriced: never priced, so its visit posts a charge exception.
 * The panel is CORPORATE without the cash fallback. Patients for the
 * journeys (one cash and one panel per repeat, indexed by Playwright's
 * repeatEachIndex) are registered by kavita.rawat like PATIENTS.
 */
const consultation = (c) => Object.freeze({ category: "CONSULTATION", departmentCode: "MEDICINE", doctorPricing: false, ...c });
export const OPD = Object.freeze({
  departmentCode: "MEDICINE",
  departmentName: "Medicine",
  panel: Object.freeze({ code: "E2E-PANEL", name: "E2E corporate panel", payerType: "CORPORATE", fallbackToCash: false }),
  services: Object.freeze({
    newVisit: consultation({ code: "E2E-OPD-NEW", name: "General consultation E2E", cashPaise: 50_000, cashText: "500.00", panelPaise: 45_000, panelText: "450.00" }),
    followUp: consultation({ code: "E2E-OPD-FU", name: "Follow-up consultation E2E", cashPaise: 30_000, cashText: "300.00", panelPaise: 25_000, panelText: "250.00" }),
    free: consultation({ code: "E2E-OPD-FREE", name: "Free follow-up E2E", cashPaise: 0, cashText: "0.00", panelPaise: 0, panelText: "0.00" }),
    unpriced: consultation({ code: "E2E-OPD-EVE", name: "Evening clinic consultation E2E", cashPaise: null, cashText: null, panelPaise: null, panelText: null }),
  }),
  patients: Object.freeze({
    cash: Object.freeze([
      patient({ fullName: "Mahesh Chauhan", sex: "MALE", birth: { kind: "DATE", date: "1980-02-11" }, mobile: "9876500111" }),
      patient({ fullName: "Sunita Pant", sex: "FEMALE", birth: { kind: "DATE", date: "1985-09-23" }, mobile: "9876500112" }),
      patient({ fullName: "Vikram Thapa", sex: "MALE", birth: { kind: "DATE", date: "1972-12-05" }, mobile: "9876500113" }),
    ]),
    panel: Object.freeze([
      patient({ fullName: "Geeta Bhandari", sex: "FEMALE", birth: { kind: "DATE", date: "1990-04-17" }, mobile: "9876500114" }),
      patient({ fullName: "Harish Rautela", sex: "MALE", birth: { kind: "DATE", date: "1966-06-30" }, mobile: "9876500115" }),
      patient({ fullName: "Neha Dobhal", sex: "FEMALE", birth: { kind: "DATE", date: "1998-08-08" }, mobile: "9876500116" }),
    ]),
    clinical: Object.freeze([
      patient({ fullName: "Ramesh Gusain", sex: "MALE", birth: { kind: "DATE", date: "1982-05-12" }, mobile: "9876500117" }),
      patient({ fullName: "Kamla Joshi", sex: "FEMALE", birth: { kind: "DATE", date: "1977-10-19" }, mobile: "9876500118" }),
      patient({ fullName: "Arjun Mehta", sex: "MALE", birth: { kind: "DATE", date: "1991-01-25" }, mobile: "9876500119" }),
    ]),
  }),
});

// ---- The whole-flow journeys (slices 5-10): their own people, so none depends on another's outcome.

/** A department with a consultation but no eligible doctor: the target of a referral (the department is made by seed-logins.js, the consultation by seed-api.js; never priced). */
export const REFERRAL_DEPARTMENT = Object.freeze({ code: "CARDIOLOGY", name: "Cardiology", consultation: Object.freeze({ code: "E2E-CARD-NEW", name: "Cardiology consultation E2E" }) });

/** Registered by kavita.rawat in the global setup. One journey each (the file named in the comment). */
export const FLOW_PATIENTS = Object.freeze({
  // billing-adjustments.spec.js
  discount: patient({ fullName: "Bharat Pundir", sex: "MALE", birth: { kind: "DATE", date: "1979-03-03" }, mobile: "9876500121" }),
  refund: patient({ fullName: "Seema Aswal", sex: "FEMALE", birth: { kind: "DATE", date: "1984-07-21" }, mobile: "9876500122" }),
  exception: patient({ fullName: "Dinesh Chamoli", sex: "MALE", birth: { kind: "DATE", date: "1971-11-02" }, mobile: "9876500123" }),
  // opd-outcomes.spec.js
  followUp: patient({ fullName: "Pushpa Negi", sex: "FEMALE", birth: { kind: "DATE", date: "1968-02-14" }, mobile: "9876500124" }),
  admission: patient({ fullName: "Rajendra Bahuguna", sex: "MALE", birth: { kind: "DATE", date: "1958-09-30" }, mobile: "9876500125" }),
  referral: patient({ fullName: "Kiran Bisht", sex: "FEMALE", birth: { kind: "DATE", date: "1993-12-12" }, mobile: "9876500126" }),
  // pharmacy-checks.spec.js
  pharmacy: patient({ fullName: "Tara Panwar", sex: "FEMALE", birth: { kind: "DATE", date: "1986-05-26" }, mobile: "9876500127" }),
});

/** Typed into the registration form by opd-journey.spec.js (never seeded). */
export const WALK_IN = Object.freeze({
  fullName: "Lalita Kothari",
  sexLabel: "Female (F)",
  birthText: "09/09/1987",
  mobile: "9876500120",
  cityOrVillage: "Dehradun",
  pinCode: "248001",
});

/**
 * Hospital-yesterday test setup (support/seed-yesterday.js): the database stamps
 * times with its own clock, so the app cannot make yesterday's work; the global
 * setup makes it through the API, then moves it a day back as the owner.
 * - leftOpen: a panel visit of yesterday that nobody saw (waiting, with a token);
 * - takers: three visits paid in one cashier session (now dated yesterday), by
 *   cash, card (slip) and UPI (transaction number), counted exactly.
 * KNOWN STATE of this setup (the app could not produce it, so later queue or token
 * assertions must allow for it): only the session's business date moves back for the
 * takers, so their three visits stay dated TODAY, WAITING, with today's tokens 2 to 4
 * (the left-open visit made first holds today's token 1 and is moved to yesterday).
 * The takers' receipts therefore belong to visits of today.
 */
export const YESTERDAY = Object.freeze({
  leftOpen: patient({ fullName: "Omprakash Semwal", sex: "MALE", birth: { kind: "DATE", date: "1963-08-18" }, mobile: "9876500130" }),
  leftOpenReference: "E2E-OLD-1",
  // A cash visit of yesterday whose fee was never paid (REGISTERED, no token): the fee can no longer be collected.
  unpaid: patient({ fullName: "Gopal Rana", sex: "MALE", birth: { kind: "DATE", date: "1969-10-10" }, mobile: "9876500134" }),
  takers: Object.freeze([
    Object.freeze({ patient: patient({ fullName: "Rekha Dimri", sex: "FEMALE", birth: { kind: "DATE", date: "1990-01-05" }, mobile: "9876500131" }), mode: "CASH", reference: null }),
    Object.freeze({ patient: patient({ fullName: "Sanjay Kukreti", sex: "MALE", birth: { kind: "DATE", date: "1981-06-09" }, mobile: "9876500132" }), mode: "CARD", reference: "E2E-SLIP-1" }),
    Object.freeze({ patient: patient({ fullName: "Meena Uniyal", sex: "FEMALE", birth: { kind: "DATE", date: "1976-04-29" }, mobile: "9876500133" }), mode: "UPI", reference: "E2E-UPI-4471" }),
  ]),
  counter: "Yesterday counter E2E",
  openingFloatPaise: 100_000,
});
