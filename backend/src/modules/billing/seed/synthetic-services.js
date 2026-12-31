// The hospital's opening catalogue for his_dev: 30 services, 2 panels, their
// opening prices, and what the two requests left waiting propose; then the
// extras (2 more panels, an Orthopaedics clinic, a test that is later
// discontinued). Only the demo billing seed (demo-billing.js) reads this. The
// names are invented: no real company, scheme or council.
//
// - Codes look like CONS-GEN and LAB-CBC; the names are generic.
// - Amounts are illustrative round numbers, not any hospital's prices. They
//   are written in rupees, as text, and converted only by rupeesToPaise
//   (shared/src/money.js), as the screens convert what a user types.
// - CORP-RAJPUR (CORPORATE) does not fall back to cash; TPA-ALAKNANDA (TPA) does.
//   Each prices 20 of the 30 services, so a service missing from CORP-RAJPUR
//   resolves to NO_TARIFF, and one missing from TPA-ALAKNANDA to its cash price.
// - The 5 consultations take doctor-specific prices (doctor_pricing); Dr Anil
//   Joshi (EMP-1003) has an own cash price for one of them.
import { rupeesToPaise } from "@his/shared/money";

const freezeAll = (list) => Object.freeze(list.map((x) => Object.freeze({ ...x })));

/** Departments the services point at besides MEDICINE (a department of the staff seed). Platform data: upserted as the system user. */
export const DEMO_BILLING_DEPARTMENTS = freezeAll([
  { code: "LABORATORY", name: "Laboratory" },
  { code: "RADIOLOGY", name: "Radiology" },
]);

export const DEMO_CORPORATE = "CORP-RAJPUR";
export const DEMO_TPA = "TPA-ALAKNANDA";

/** The two panels: one without and one with the cash fallback (Open question 2 shows both paths). */
export const DEMO_PANELS = freezeAll([
  { code: DEMO_CORPORATE, name: "Rajpur Engineering Works (employees)", payerType: "CORPORATE", fallbackToCash: false },
  { code: DEMO_TPA, name: "Alaknanda Health TPA", payerType: "TPA", fallbackToCash: true },
]);

// [code, name, category, department, doctor pricing, cash, CORP-RAJPUR, TPA-ALAKNANDA]; null = no price on that panel.
const SERVICE_ROWS = [
  ["CONS-GEN", "General consultation", "CONSULTATION", "MEDICINE", true, "500", "450", "500"],
  ["CONS-FOLLOWUP", "Follow-up consultation", "CONSULTATION", "MEDICINE", true, "300", "250", "300"],
  ["CONS-SPEC", "Specialist consultation", "CONSULTATION", "MEDICINE", true, "800", "700", "750"],
  ["CONS-EMERG", "Emergency consultation", "CONSULTATION", "EMERGENCY", true, "1000", "900", "1000"],
  ["CONS-TELE", "Teleconsultation", "CONSULTATION", "MEDICINE", true, "400", "350", "400"],
  ["LAB-CBC", "Complete blood count", "INVESTIGATION", "LABORATORY", false, "350", "300", "320"],
  ["LAB-ESR", "Erythrocyte sedimentation rate", "INVESTIGATION", "LABORATORY", false, "150", "120", null],
  ["LAB-FBS", "Blood glucose, fasting", "INVESTIGATION", "LABORATORY", false, "100", "80", null],
  ["LAB-PPBS", "Blood glucose, after a meal", "INVESTIGATION", "LABORATORY", false, "100", "80", null],
  ["LAB-HBA1C", "Glycated haemoglobin (HbA1c)", "INVESTIGATION", "LABORATORY", false, "550", "500", null],
  ["LAB-LFT", "Liver function tests", "INVESTIGATION", "LABORATORY", false, "700", "600", "650"],
  ["LAB-KFT", "Kidney function tests", "INVESTIGATION", "LABORATORY", false, "650", "550", null],
  ["LAB-LIPID", "Lipid profile", "INVESTIGATION", "LABORATORY", false, "600", "500", null],
  ["LAB-TSH", "Thyroid stimulating hormone", "INVESTIGATION", "LABORATORY", false, "400", "350", null],
  ["LAB-URINE", "Urine routine examination", "INVESTIGATION", "LABORATORY", false, "200", "150", null],
  ["LAB-CRP", "C-reactive protein", "INVESTIGATION", "LABORATORY", false, "450", "400", null],
  ["LAB-MALARIA", "Malaria antigen test", "INVESTIGATION", "LABORATORY", false, "300", "250", null],
  ["RAD-XR-CHEST", "X-ray chest", "INVESTIGATION", "RADIOLOGY", false, "400", "350", "380"],
  ["RAD-XR-KNEE", "X-ray knee", "INVESTIGATION", "RADIOLOGY", false, "500", "450", "480"],
  ["RAD-USG-ABD", "Ultrasound abdomen", "INVESTIGATION", "RADIOLOGY", false, "1200", "1000", "1100"],
  ["RAD-CT-HEAD", "CT head", "INVESTIGATION", "RADIOLOGY", false, "2500", null, "2300"],
  ["RAD-MRI-SPINE", "MRI spine", "INVESTIGATION", "RADIOLOGY", false, "6500", null, "6000"],
  ["PROC-DRESSING", "Wound dressing", "PROCEDURE", null, false, "200", null, "200"],
  ["PROC-SUTURE", "Suturing", "PROCEDURE", null, false, "600", null, "550"],
  ["PROC-NEBULISE", "Nebulisation", "PROCEDURE", null, false, "150", null, "150"],
  ["PROC-IV-CANNULA", "IV cannulation", "PROCEDURE", null, false, "250", null, "250"],
  ["PROC-ECG", "Electrocardiogram (ECG)", "PROCEDURE", null, false, "300", null, "280"],
  ["BED-GENERAL", "General ward bed", "ACCOMMODATION", null, false, "1500", null, "1500"],
  ["BED-SEMI", "Semi-private room", "ACCOMMODATION", null, false, "3000", null, "2800"],
  ["BED-PRIVATE", "Private room", "ACCOMMODATION", null, false, "5000", null, "4500"],
];

/** Whole rupees as text -> integer paise, through shared/src/money.js only. */
export function demoPaise(rupees) {
  const out = rupeesToPaise(rupees);
  if (!out.ok) throw new TypeError("A demo amount must be rupees as text, such as \"500\"");
  return out.paise;
}

/**
 * The 30 services, each { code, name, category, departmentCode, doctorPricing,
 * prices: { CASH, CORP-RAJPUR, TPA-ALAKNANDA } } with prices in paise (null = none).
 */
export const DEMO_SERVICES = freezeAll(
  SERVICE_ROWS.map(([code, name, category, departmentCode, doctorPricing, cash, corporate, tpa]) => ({
    code,
    name,
    category,
    departmentCode,
    doctorPricing,
    prices: Object.freeze({
      CASH: demoPaise(cash),
      [DEMO_CORPORATE]: corporate === null ? null : demoPaise(corporate),
      [DEMO_TPA]: tpa === null ? null : demoPaise(tpa),
    }),
  })),
);

/** The demo doctor's own cash price for one consultation (EMP-1003 holds the doctor role, so the eligibility check passes). */
export const DEMO_DOCTOR_PRICE = Object.freeze({ serviceCode: "CONS-GEN", doctorEmployeeNo: "EMP-1003", amountPaise: demoPaise("700") });

/** Left waiting: a revision of 5 cash prices from today + DEMO_REVISION_AFTER_DAYS. */
export const DEMO_REVISION_AFTER_DAYS = 30;
export const DEMO_PRICE_REVISION = freezeAll([
  { serviceCode: "LAB-CBC", amountPaise: demoPaise("400") },
  { serviceCode: "LAB-LFT", amountPaise: demoPaise("750") },
  { serviceCode: "LAB-KFT", amountPaise: demoPaise("700") },
  { serviceCode: "LAB-LIPID", amountPaise: demoPaise("650") },
  { serviceCode: "LAB-TSH", amountPaise: demoPaise("450") },
]);

/** Left waiting: one new service. Once approved it has no price on any list, so it resolves to NO_TARIFF everywhere. */
export const DEMO_PENDING_SERVICE = Object.freeze({
  code: "LAB-VITD",
  name: "Vitamin D (25-hydroxy)",
  category: "INVESTIGATION",
  departmentCode: "LABORATORY",
  doctorPricing: false,
});

// ---- For the OPD visit (slice 3): two MEDICINE consultations in their own
// approved catalogue change, then the free one's prices in their own approved
// tariff change (stages 5 and 6 of demo-billing.js, so an older his_dev gains
// them on a re-run). CONS-GEN and CONS-FOLLOWUP above are the new-visit and
// follow-up consultations, priced on cash and both panels.

/** Priced at 0 on cash and both panels: a visit for it needs no payment and goes straight to the queue. */
export const DEMO_FREE_FOLLOW_UP = "CONS-FREE-FU";
/** Never priced: a visit for it posts no charge but a charge exception (NO_TARIFF), for the billing head's list. */
export const DEMO_UNPRICED_CONSULTATION = "CONS-EVENING";

export const DEMO_OPD_SERVICES = freezeAll([
  { code: DEMO_FREE_FOLLOW_UP, name: "Free follow-up", category: "CONSULTATION", departmentCode: "MEDICINE", doctorPricing: false },
  { code: DEMO_UNPRICED_CONSULTATION, name: "Evening clinic consultation", category: "CONSULTATION", departmentCode: "MEDICINE", doctorPricing: true },
]);

/** The free follow-up's prices: 0 on cash and on each panel. */
export const DEMO_OPD_PRICES = freezeAll(
  ["CASH", DEMO_CORPORATE, DEMO_TPA].map((priceListCode) => ({ priceListCode, serviceCode: DEMO_FREE_FOLLOW_UP, amountPaise: demoPaise("0") })),
);

// ---- For OPD orders (slice 5): two more tests in their own approved catalogue
// change and the free one's prices in their own approved tariff change (stages
// 7 and 8 of demo-billing.js, so an older his_dev gains them on a re-run). The
// other orderable services are the INVESTIGATION and PROCEDURE rows above.

/** Priced at 0 on cash and both panels: an order for it needs no payment. */
export const DEMO_FREE_ORDER = "PROC-DRESSING-MINOR";
/** Never priced: an order for it posts a charge exception (NO_TARIFF), for the billing head's list. */
export const DEMO_UNPRICED_ORDER = "LAB-STAIN";

export const DEMO_ORDER_SERVICES = freezeAll([
  { code: DEMO_FREE_ORDER, name: "Dressing, minor (no charge)", category: "PROCEDURE", departmentCode: null, doctorPricing: false },
  { code: DEMO_UNPRICED_ORDER, name: "Special stain (price not set)", category: "INVESTIGATION", departmentCode: "LABORATORY", doctorPricing: false },
]);

/** The free dressing's prices: 0 on cash and on each panel. */
export const DEMO_ORDER_PRICES = freezeAll(
  ["CASH", DEMO_CORPORATE, DEMO_TPA].map((priceListCode) => ({ priceListCode, serviceCode: DEMO_FREE_ORDER, amountPaise: demoPaise("0") })),
);

// ---- The extras (the second stage list of demo-billing.js, run after the doctors exist): one panel for each of the two
// payer types the first two do not cover, a second department with its own clinic, and the catalogue cases the workflows
// document names for Billing 1 (a scheduled price, a cancelled one, a rejected request, a deactivated service).

export const DEMO_INSURER = "INS-HIMGIRI";
export const DEMO_GOVT_SCHEME = "GOVT-DAY";

/** Neither falls back to cash: a service without a price on them records a missing price. */
export const DEMO_EXTRA_PANELS = freezeAll([
  { code: DEMO_INSURER, name: "Himgiri General Insurance", payerType: "INSURER", fallbackToCash: false },
  { code: DEMO_GOVT_SCHEME, name: "Devbhoomi Arogya Yojana (state scheme)", payerType: "GOVT_SCHEME", fallbackToCash: false },
]);

/** A second OPD department, with its own doctor (Dr Rajesh Nautiyal). Platform data: upserted as the system user. */
export const DEMO_ORTHOPAEDICS = Object.freeze({ code: "ORTHOPAEDICS", name: "Orthopaedics" });

/** The Orthopaedics consultations, priced like Medicine's CONS-GEN and CONS-FOLLOWUP on every list. */
export const DEMO_ORTHO_NEW = "CONS-ORTHO";
export const DEMO_ORTHO_FOLLOW_UP = "CONS-ORTHO-FU";
export const DEMO_ORTHO_SERVICES = freezeAll([
  { code: DEMO_ORTHO_NEW, name: "Orthopaedic consultation", category: "CONSULTATION", departmentCode: DEMO_ORTHOPAEDICS.code, doctorPricing: true },
  { code: DEMO_ORTHO_FOLLOW_UP, name: "Orthopaedic follow-up consultation", category: "CONSULTATION", departmentCode: DEMO_ORTHOPAEDICS.code, doctorPricing: true },
]);
const ORTHO_PRICES = Object.freeze({
  [DEMO_ORTHO_NEW]: { CASH: "500", [DEMO_CORPORATE]: "450", [DEMO_TPA]: "500" },
  [DEMO_ORTHO_FOLLOW_UP]: { CASH: "300", [DEMO_CORPORATE]: "250", [DEMO_TPA]: "300" },
});

/** A test the lab no longer offers: created, given a price that was scheduled and cancelled, then deactivated. */
export const DEMO_DISCONTINUED = Object.freeze({
  code: "LAB-WIDAL",
  name: "Widal test",
  category: "INVESTIGATION",
  departmentCode: "LABORATORY",
  doctorPricing: false,
  cashPaise: demoPaise("250"),
});

/** The consultations and the few basic tests the state scheme covers, besides the general ward bed. */
const GOVT_SERVICE_CODES = Object.freeze(["LAB-CBC", "LAB-ESR", "LAB-FBS", "LAB-PPBS", "LAB-URINE", "LAB-MALARIA", "BED-GENERAL"]);
const roundTo = (rupees, step) => Math.round(rupees / step) * step;
const rupeesOf = (paise) => paise / 100;

/**
 * Every price of the extra panels and the Orthopaedics clinic, as { priceListCode, serviceCode, amountPaise }:
 * - the insurer: every service but the procedures, at the cash price less 10%, rounded to Rs 10;
 * - the state scheme: the consultations, the basic lab tests and the general ward bed, at 70% of cash;
 * - the Orthopaedics consultations on cash and the first two panels, like Medicine's;
 * - the free follow-up and the free dressing at 0 on both new panels (every list prices a free item at 0).
 */
export const DEMO_EXTRA_PRICES = Object.freeze(
  [
    ...DEMO_SERVICES.filter((s) => s.category !== "PROCEDURE").map((s) => ({
      priceListCode: DEMO_INSURER,
      serviceCode: s.code,
      amountPaise: demoPaise(String(roundTo(rupeesOf(s.prices.CASH) * 0.9, 10))),
    })),
    ...DEMO_SERVICES.filter((s) => s.category === "CONSULTATION" || GOVT_SERVICE_CODES.includes(s.code)).map((s) => ({
      priceListCode: DEMO_GOVT_SCHEME,
      serviceCode: s.code,
      amountPaise: demoPaise(String(Math.round(rupeesOf(s.prices.CASH) * 0.7))),
    })),
    ...Object.entries(ORTHO_PRICES).flatMap(([serviceCode, byList]) =>
      Object.entries(byList).map(([priceListCode, rupees]) => ({ priceListCode, serviceCode, amountPaise: demoPaise(rupees) })),
    ),
    ...Object.entries(ORTHO_PRICES).flatMap(([serviceCode, byList]) =>
      [DEMO_INSURER, DEMO_GOVT_SCHEME].map((priceListCode) => ({
        priceListCode,
        serviceCode,
        amountPaise: demoPaise(String(priceListCode === DEMO_INSURER ? roundTo(Number(byList.CASH) * 0.9, 10) : Math.round(Number(byList.CASH) * 0.7))),
      })),
    ),
    ...[DEMO_FREE_FOLLOW_UP, DEMO_FREE_ORDER].flatMap((serviceCode) =>
      [DEMO_INSURER, DEMO_GOVT_SCHEME].map((priceListCode) => ({ priceListCode, serviceCode, amountPaise: demoPaise("0") })),
    ),
  ].map((p) => Object.freeze(p)),
);

/** An approved price change that starts on the first day of next month (a service's "Scheduled" section). */
export const DEMO_SCHEDULED_REVISION = freezeAll([
  { serviceCode: "RAD-XR-CHEST", amountPaise: demoPaise("420") },
  { serviceCode: "RAD-USG-ABD", amountPaise: demoPaise("1250") },
  { serviceCode: "PROC-ECG", amountPaise: demoPaise("320") },
]);

/** A request the billing head rejects, with the reason shown to the executive: general consultation to Rs 900. */
export const DEMO_REJECTED_REVISION = Object.freeze({
  serviceCode: "CONS-GEN",
  amountPaise: demoPaise("900"),
  reason: "An 80% rise is too large for one step; propose a smaller increase with the reason",
});
