// Where the navbar and the home page can send a user, and who sees each
// place. A place shows only for the grant its route checks (the server checks
// the same on every request), so nothing is offered that would answer "no
// access":
// - Patients and billing: hospital-wide grants, as the RequirePermission
//   guards in each feature's routes.jsx check them. The forms sit inside their
//   feature's read guard, so they need read as well.
// - OPD: OPD queues (front office, opd.queue.read, hospital-wide) and My
//   queue (doctors, opd.consult.queue held for any unit or hospital-wide: the
//   server shows a doctor only their own patients); Cashier
//   (billing.payment.collect) and Charge exceptions (billing.charge.read),
//   hospital-wide, under Billing. Each is its own guard: the cashier screens
//   do not need the catalogue's read.
// - Follow-ups and Referrals (front office: opd.followup.read, opd.referral.read)
//   under Front office; Admission requests (admission desk:
//   inpatient.admission_request.read) under Admissions. All hospital-wide.
// - Pharmacy: Prescriptions (opd.prescription.read with pharmacy.formulary.read, hospital-wide);
//   slice 8: To hand over (pharmacy.dispense), Goods receipt (pharmacy.receipt.create
//   with pharmacy.formulary.read), Stock, Near expiry and Bounces (pharmacy.stock.read),
//   H1 register and Narcotic register (pharmacy.register.read), all hospital-wide.
// - Inbox: users who may approve any kind the app knows (InboxPage sends
//   everyone else to My requests): billing heads for price and catalogue
//   changes, IT administrators (platform.roles.manage) for privileged
//   access changes, HR managers (hr.registration.verify) for professional
//   registrations (app/approval-kinds.js). My requests: in the navbar for users who
//   may propose any kind (HR staff enter registrations), and in the user menu for every login (its route
//   lets every login in), so someone whose proposer role was removed can
//   still find and withdraw their waiting requests.
// - Administration: Staff (hr.staff.read), Logins (platform.users.read) and
//   Departments (hr.staff.read + hr.department.manage), hospital-wide, as the
//   guards in features/admin/routes.jsx check them.
// - Emergency (slice 14): Emergency board (ed.case.read), New arrival
//   (ed.case.register) and MLC register (ed.mlc.read), each for a grant of
//   any unit as its route checks it: the server scopes what each user sees (a
//   head of department reads only their unit's medico-legal records).
//   Security (your own two-step login) is in the user menu for every login.
// app/ composes the features, so this file may know all of them.
import {
  IconAlertTriangle,
  IconAmbulance,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconArrowsExchange,
  IconBed,
  IconChartBar,
  IconLayoutGrid,
  IconNurse,
  IconSalad,
  IconMedicalCross,
  IconToolsKitchen2,
  IconSpray,
  IconBuilding,
  IconCalendarCheck,
  IconCalendarEvent,
  IconCalendarPlus,
  IconCalendarRepeat,
  IconPhoneCall,
  IconCalendarOff,
  IconCalendarTime,
  IconReportMedical,
  IconScan,
  IconTool,
  IconBook2,
  IconBoxSeam,
  IconCashRegister,
  IconDoorExit,
  IconLogout,
  IconFileExport,
  IconArchive,
  IconFileInvoice,
  IconCashOff,
  IconChecklist,
  IconFolders,
  IconClipboardCheck,
  IconSchool,
  IconCertificate,
  IconBooks,
  IconCalendarStats,
  IconClipboardList,
  IconClockCog,
  IconBell,
  IconStopwatch,
  IconListSearch,
  IconCalendarWeek,
  IconUsersGroup,
  IconBarcode,
  IconCurrencyRupee,
  IconDroplet,
  IconFirstAidKit,
  IconFlask,
  IconGavel,
  IconGitMerge,
  IconAlertOctagon,
  IconDiscount2,
  IconScale,
  IconFileOff,
  IconReceiptRefund,
  IconHeartbeat,
  IconHome,
  IconIdBadge2,
  IconInbox,
  IconListDetails,
  IconListNumbers,
  IconNotebook,
  IconHandStop,
  IconHourglassLow,
  IconPackage,
  IconPackageExport,
  IconPackageImport,
  IconPill,
  IconPills,
  IconPlaylistAdd,
  IconScanEye,
  IconTestPipe,
  IconTruckDelivery,
  IconSearch,
  IconShieldCheck,
  IconShieldLock,
  IconHourglass,
  IconReportMoney,
  IconCalendarDue,
  IconStethoscope,
  IconUserCheck,
  IconFileImport,
  IconUserPlus,
  IconUsers,
  IconWallet,
  IconUserShield,
  IconContract,
  IconFileCertificate,
  IconReportSearch,
  IconHourglassHigh,
  IconMessageReport,
  IconMessages,
  IconMessageCircle,
  IconStars,
  IconReportAnalytics,
  IconHistory,
  IconFlag3,
  IconAdjustmentsAlt,
  IconEye,
  IconTable,
  IconMessageQuestion,
} from "@tabler/icons-react";
import { ADMIN_PERMISSIONS } from "../features/admin/index.js";
import { BILLING_PERMISSIONS } from "../features/billing/index.js";
import { ED_PERMISSIONS } from "../features/emergency/index.js";
import { INPATIENT_PERMISSIONS } from "../features/inpatient/index.js";
import { ICU_PERMISSIONS } from "../features/inpatient/icu/permissions.js";
import { DISCHARGE_PERMISSIONS } from "../features/inpatient/discharge/permissions.js";
import { LAB_PERMISSIONS } from "../features/lab/index.js";
import { OPD_PERMISSIONS } from "../features/opd/index.js";
import { OT_PERMISSIONS } from "../features/ot/index.js";
import { PATIENT_PERMISSIONS } from "../features/patients/index.js";
import { COMPLAINT_PATHS, FEEDBACK_PATHS, INCIDENT_PATHS, QUALITY_PERMISSIONS } from "../features/quality/index.js";
import { RECORDS_CHART_PERMISSIONS } from "../features/records/charts/permissions.js";
import { RELEASE_PERMISSIONS } from "../features/records/releases/permissions.js";
import { RETENTION_PERMISSIONS } from "../features/records/retention/permissions.js";
import { PHARMACY_PERMISSIONS } from "../features/pharmacy/index.js";
import { STORES_PERMISSIONS } from "../features/stores/index.js";
import { WORKFORCE_PERMISSIONS, mayReadNorms } from "../features/workforce/index.js";
import { FACILITIES_PERMISSIONS } from "../features/facilities/index.js";
import { ALERTS_PERMISSIONS, ALERT_PATHS } from "../features/alerts/index.js";
import { MIS_PATHS, MIS_PERMISSIONS } from "../features/mis/index.js";
import { RADIOLOGY_PERMISSIONS } from "../features/radiology/index.js";
import { mayApproveAny, mayProposeAny } from "../features/platform/approvals/index.js";

const HOSPITAL_WIDE = Object.freeze({ hospitalWide: true });
/** Whether `can` (useAuth().can) holds at least one of `codes` hospital-wide. */
const holdsAny = (can, codes) => codes.some((code) => can(code, HOSPITAL_WIDE));
/** Whether `can` (useAuth().can) holds every one of `codes` hospital-wide. */
const holdsAll = (can, codes) => codes.every((code) => can(code, HOSPITAL_WIDE));

/** Every place the navbar and the home page link to. mayOpen(can, approvalKinds) says who sees it. */
export const PLACES = Object.freeze({
  home: Object.freeze({ id: "home", label: "Home", to: "/", icon: IconHome, mayOpen: () => true }),
  findPatient: Object.freeze({
    id: "findPatient",
    label: "Find a patient",
    to: "/patients",
    icon: IconSearch,
    mayOpen: (can) => holdsAll(can, [PATIENT_PERMISSIONS.read]),
  }),
  registerPatient: Object.freeze({
    id: "registerPatient",
    label: "Register a patient",
    to: "/patients/new",
    icon: IconUserPlus,
    mayOpen: (can) => holdsAll(can, [PATIENT_PERMISSIONS.read, PATIENT_PERMISSIONS.register]),
  }),
  opdQueues: Object.freeze({
    id: "opdQueues",
    label: "OPD queues",
    to: "/opd/queues",
    icon: IconListNumbers,
    mayOpen: (can) => holdsAll(can, [OPD_PERMISSIONS.queueRead]),
  }),
  leftOpen: Object.freeze({
    id: "leftOpen",
    label: "Visits left open",
    to: "/opd/left-open",
    icon: IconCalendarOff,
    mayOpen: (can) => holdsAll(can, [OPD_PERMISSIONS.queueRead]),
  }),
  myQueue: Object.freeze({
    id: "myQueue",
    label: "My queue",
    to: "/opd/queue",
    icon: IconStethoscope,
    // Any grant: a doctor's queue is their own patients, whatever unit the grant names.
    mayOpen: (can) => can(OPD_PERMISSIONS.consultQueue),
  }),
  myAppointments: Object.freeze({
    id: "myAppointments",
    label: "My appointments",
    to: "/opd/appointments/mine",
    icon: IconCalendarCheck,
    // Any grant, as My queue: the server lists only the signed-in doctor's own.
    mayOpen: (can) => can(OPD_PERMISSIONS.appointmentMine),
  }),
  doctorSchedules: Object.freeze({
    id: "doctorSchedules",
    label: "Doctor schedules",
    to: "/opd/schedules",
    icon: IconCalendarTime,
    mayOpen: (can) => holdsAll(can, [OPD_PERMISSIONS.scheduleRead]),
  }),
  followUps: Object.freeze({
    id: "followUps",
    label: "Follow-ups",
    to: "/opd/follow-ups",
    icon: IconCalendarEvent,
    mayOpen: (can) => holdsAll(can, [OPD_PERMISSIONS.followUpRead]),
  }),
  referrals: Object.freeze({
    id: "referrals",
    label: "Referrals",
    to: "/opd/referrals",
    icon: IconArrowForwardUp,
    mayOpen: (can) => holdsAll(can, [OPD_PERMISSIONS.referralRead]),
  }),
  appointments: Object.freeze({
    id: "appointments",
    label: "Appointments",
    to: "/opd/appointments",
    icon: IconCalendarPlus,
    mayOpen: (can) => holdsAll(can, [OPD_PERMISSIONS.appointmentRead]),
  }),
  reminderCalls: Object.freeze({
    id: "reminderCalls",
    label: "Reminder calls",
    to: "/opd/appointments/reminders",
    icon: IconPhoneCall,
    mayOpen: (can) => holdsAll(can, [OPD_PERMISSIONS.appointmentBook]),
  }),
  toRebook: Object.freeze({
    id: "toRebook",
    label: "To rebook",
    to: "/opd/appointments/to-rebook",
    icon: IconCalendarRepeat,
    mayOpen: (can) => holdsAll(can, [OPD_PERMISSIONS.appointmentRead]),
  }),
  mergeHistory: Object.freeze({
    id: "mergeHistory",
    label: "Merge history",
    to: "/patients/merges",
    icon: IconGitMerge,
    mayOpen: (can) => holdsAll(can, [PATIENT_PERMISSIONS.mergeRead]),
  }),
  edBoard: Object.freeze({
    id: "edBoard",
    label: "Emergency board",
    to: "/ed/board",
    icon: IconAmbulance,
    mayOpen: (can) => can(ED_PERMISSIONS.caseRead),
  }),
  edArrival: Object.freeze({
    id: "edArrival",
    label: "New arrival",
    to: "/ed/arrival",
    icon: IconFirstAidKit,
    mayOpen: (can) => can(ED_PERMISSIONS.caseRegister),
  }),
  mlcRegister: Object.freeze({
    id: "mlcRegister",
    label: "MLC register",
    to: "/ed/mlc",
    icon: IconGavel,
    mayOpen: (can) => can(ED_PERMISSIONS.mlcRead),
  }),
  admissionRequests: Object.freeze({
    id: "admissionRequests",
    label: "Admission requests",
    to: "/inpatient/admission-requests",
    icon: IconBed,
    mayOpen: (can) => holdsAll(can, [INPATIENT_PERMISSIONS.admissionRequestRead]),
  }),
  admissions: Object.freeze({
    id: "admissions",
    label: "Admissions",
    to: "/inpatient/admissions",
    icon: IconBed,
    mayOpen: (can) => holdsAll(can, [INPATIENT_PERMISSIONS.admissionManage]),
  }),
  transfers: Object.freeze({
    id: "transfers",
    label: "Transfers",
    to: "/inpatient/transfers",
    icon: IconArrowsExchange,
    mayOpen: (can) => holdsAll(can, [INPATIENT_PERMISSIONS.admissionManage]),
  }),
  bedBoard: Object.freeze({
    id: "bedBoard",
    label: "Bed board",
    to: "/inpatient/beds",
    icon: IconLayoutGrid,
    mayOpen: (can) => can(INPATIENT_PERMISSIONS.bedRead),
  }),
  inpatients: Object.freeze({
    id: "inpatients",
    label: "Inpatients",
    to: "/inpatient/inpatients",
    icon: IconUsers,
    mayOpen: (can) => can(INPATIENT_PERMISSIONS.transferRequest) || can(INPATIENT_PERMISSIONS.roundWrite),
  }),
  icuBoard: Object.freeze({
    id: "icuBoard",
    label: "ICU board",
    to: "/inpatient/icu",
    icon: IconHeartbeat,
    mayOpen: (can) => can(ICU_PERMISSIONS.boardRead),
  }),
  // Slice 24: the Discharges board. Unit-aware: a ward nurse, a doctor or the billing desk each see what the server shows them.
  discharges: Object.freeze({
    id: "discharges",
    label: "Discharges",
    to: "/inpatient/discharges",
    icon: IconDoorExit,
    mayOpen: (can) => can(DISCHARGE_PERMISSIONS.read),
  }),
  // Slice 25: the Stay ends page (LAMA, referral out, absconding, death). Under Wards and beds for the ward side; the medical records officer, who files
  // the registrar report, finds the same page under Medical records instead (so nobody sees it twice).
  stayEnds: Object.freeze({
    id: "stayEnds",
    label: "Stay ends",
    to: "/inpatient/stay-ends",
    icon: IconLogout,
    mayOpen: (can) => can(INPATIENT_PERMISSIONS.stayEndRead) && !can(INPATIENT_PERMISSIONS.deathRegistrar, HOSPITAL_WIDE),
  }),
  recordsStayEnds: Object.freeze({
    id: "recordsStayEnds",
    label: "Stay ends",
    to: "/inpatient/stay-ends",
    icon: IconLogout,
    mayOpen: (can) => can(INPATIENT_PERMISSIONS.stayEndRead, HOSPITAL_WIDE) && can(INPATIENT_PERMISSIONS.deathRegistrar, HOSPITAL_WIDE),
  }),
  // Slice 26: Charts (every ended stay's medical record: complete, code, close) for the medical records officer and the medical superintendent;
  // Records to complete for the clinicians and wards whose ended stays still lack something (the server shows each their own department or unit).
  recordsCharts: Object.freeze({
    id: "recordsCharts",
    label: "Charts",
    to: "/records/charts",
    icon: IconFolders,
    mayOpen: (can) => can(RECORDS_CHART_PERMISSIONS.chartRead, HOSPITAL_WIDE),
  }),
  // Slice 26: Releases (requests for copies of a record: approved by a second person, recorded, slip printed) and Retention (how long closed records are kept).
  recordsReleases: Object.freeze({
    id: "recordsReleases",
    label: "Releases",
    to: "/records/releases",
    icon: IconFileExport,
    mayOpen: (can) => can(RELEASE_PERMISSIONS.read, HOSPITAL_WIDE),
  }),
  recordsRetention: Object.freeze({
    id: "recordsRetention",
    label: "Retention",
    to: "/records/retention",
    icon: IconArchive,
    mayOpen: (can) => can(RETENTION_PERMISSIONS.read, HOSPITAL_WIDE),
  }),
  recordsToComplete: Object.freeze({
    id: "recordsToComplete",
    label: "Records to complete",
    to: "/records/to-complete",
    icon: IconClipboardCheck,
    mayOpen: (can) => can(RECORDS_CHART_PERMISSIONS.deficiencyRead),
  }),
  deviceDays: Object.freeze({
    id: "deviceDays",
    label: "Device days",
    to: "/inpatient/device-days",
    icon: IconChartBar,
    mayOpen: (can) => can(ICU_PERMISSIONS.deviceDaysRead),
  }),
  wardRounds: Object.freeze({
    id: "wardRounds",
    label: "Ward rounds",
    to: "/inpatient/rounds",
    icon: IconHeartbeat,
    mayOpen: (can) => can(INPATIENT_PERMISSIONS.roundsOversee),
  }),
  handovers: Object.freeze({
    id: "handovers",
    label: "Handovers",
    to: "/inpatient/handovers",
    icon: IconNurse,
    mayOpen: (can) => can(INPATIENT_PERMISSIONS.handoverOversee, HOSPITAL_WIDE),
  }),
  dietOrders: Object.freeze({
    id: "dietOrders",
    label: "Diet orders",
    to: "/inpatient/diet",
    icon: IconSalad,
    mayOpen: (can) => can(INPATIENT_PERMISSIONS.dietOrder, HOSPITAL_WIDE),
  }),
  otSchedule: Object.freeze({
    id: "otSchedule",
    label: "OT schedule",
    to: "/ot/schedule",
    icon: IconCalendarEvent,
    mayOpen: (can) => can(OT_PERMISSIONS.scheduleRead),
  }),
  todaysCases: Object.freeze({
    id: "todaysCases",
    label: "Today's cases",
    to: "/ot/today",
    icon: IconCalendarEvent,
    mayOpen: (can) => can(OT_PERMISSIONS.caseRun),
  }),
  preAnaesthetic: Object.freeze({
    id: "preAnaesthetic",
    label: "Pre-anaesthetic checks",
    to: "/ot/pre-anaesthetic",
    icon: IconMedicalCross,
    mayOpen: (can) => can(OT_PERMISSIONS.pacRecord, HOSPITAL_WIDE),
  }),
  kitchenList: Object.freeze({
    id: "kitchenList",
    label: "Kitchen list",
    to: "/inpatient/kitchen",
    icon: IconToolsKitchen2,
    mayOpen: (can) => can(INPATIENT_PERMISSIONS.kitchenList, HOSPITAL_WIDE),
  }),
  myWard: Object.freeze({
    id: "myWard",
    label: "My ward",
    to: "/inpatient/ward",
    icon: IconNurse,
    mayOpen: (can) => can(INPATIENT_PERMISSIONS.wardCare),
  }),
  bedsToClean: Object.freeze({
    id: "bedsToClean",
    label: "Beds to clean",
    to: "/inpatient/cleaning",
    icon: IconSpray,
    mayOpen: (can) => can(INPATIENT_PERMISSIONS.housekeepingWork),
  }),
  bedOperations: Object.freeze({
    id: "bedOperations",
    label: "Bed operations",
    to: "/inpatient/operations",
    icon: IconChartBar,
    mayOpen: (can) => holdsAll(can, [INPATIENT_PERMISSIONS.operationsRead]),
  }),
  census: Object.freeze({
    id: "census",
    label: "Census",
    to: "/inpatient/census",
    icon: IconCalendarStats,
    mayOpen: (can) => holdsAll(can, [INPATIENT_PERMISSIONS.censusRead]),
  }),
  bedSetup: Object.freeze({
    id: "bedSetup",
    label: "Bed setup",
    to: "/inpatient/bed-setup",
    icon: IconBed,
    mayOpen: (can) => holdsAny(can, [INPATIENT_PERMISSIONS.bedSetupPropose, INPATIENT_PERMISSIONS.bedSetupApprove]),
  }),
  roomClasses: Object.freeze({
    id: "roomClasses",
    label: "Room classes and deposits",
    to: "/inpatient/room-classes",
    icon: IconWallet,
    mayOpen: (can) => holdsAny(can, [INPATIENT_PERMISSIONS.moneySetupPropose, INPATIENT_PERMISSIONS.moneySetupApprove]),
  }),
  vitals: Object.freeze({
    id: "vitals",
    label: "Vitals",
    to: "/opd/vitals",
    icon: IconHeartbeat,
    mayOpen: (can) => holdsAll(can, ["opd.vitals.record"]),
  }),
  prescriptions: Object.freeze({
    id: "prescriptions",
    label: "Prescriptions",
    to: "/pharmacy/prescriptions",
    icon: IconPill,
    // The pharmacist's list: reading prescriptions with the formulary (doctors have it too, and use the consultation).
    mayOpen: (can) => holdsAll(can, [OPD_PERMISSIONS.prescriptionRead, OPD_PERMISSIONS.formularyRead]),
  }),
  toHandOver: Object.freeze({
    id: "toHandOver",
    label: "To hand over",
    to: "/pharmacy/dispenses",
    icon: IconHandStop,
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.dispense]),
  }),
  medicineOrders: Object.freeze({
    id: "medicineOrders",
    label: "Medicine orders",
    to: "/pharmacy/medicine-orders",
    icon: IconClipboardCheck,
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.medicationVerify]),
  }),
  wardDispensing: Object.freeze({
    id: "wardDispensing",
    label: "Ward dispensing",
    to: "/pharmacy/ward-dispensing",
    icon: IconPackageExport,
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.wardDispense]),
  }),
  medicineReturns: Object.freeze({
    id: "medicineReturns",
    label: "Returns",
    to: "/pharmacy/returns",
    icon: IconArrowBackUp,
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.returnCheck]),
  }),
  goodsReceipt: Object.freeze({
    id: "goodsReceipt",
    label: "Goods receipt",
    to: "/pharmacy/goods-receipts",
    icon: IconPackageImport,
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.receiptCreate, PHARMACY_PERMISSIONS.formularyRead]),
  }),
  stock: Object.freeze({
    id: "stock",
    label: "Stock",
    to: "/pharmacy/stock",
    icon: IconBoxSeam,
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.stockRead]),
  }),
  nearExpiry: Object.freeze({
    id: "nearExpiry",
    label: "Near expiry",
    to: "/pharmacy/near-expiry",
    icon: IconHourglassLow,
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.stockRead]),
  }),
  expired: Object.freeze({
    id: "expired",
    label: "Expired",
    to: "/pharmacy/expired",
    icon: IconHourglassLow,
    // Stock readers see every store; a counter (count.do, per unit) sees the expired stock of the store of their unit (ST-A6).
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.stockRead]) || can("pharmacy.count.do"),
  }),
  bounces: Object.freeze({
    id: "bounces",
    label: "Bounces",
    to: "/pharmacy/bounces",
    icon: IconAlertTriangle,
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.registerRead]),
  }),
  h1Register: Object.freeze({
    id: "h1Register",
    label: "H1 register",
    to: "/pharmacy/registers/h1",
    icon: IconBook2,
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.registerRead]),
  }),
  narcoticRegister: Object.freeze({
    id: "narcoticRegister",
    label: "Narcotic register",
    to: "/pharmacy/registers/narcotic",
    icon: IconNotebook,
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.registerRead]),
  }),
  implantRegister: Object.freeze({
    id: "implantRegister",
    label: "Implant register",
    to: "/pharmacy/implants",
    icon: IconBook2,
    mayOpen: (can) => holdsAny(can, [PHARMACY_PERMISSIONS.implantRegister, PHARMACY_PERMISSIONS.registerRead]),
  }),
  formulary: Object.freeze({
    id: "formulary",
    label: "Formulary",
    to: "/pharmacy/formulary",
    icon: IconPills,
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.masterRead]),
  }),
  vendors: Object.freeze({
    id: "vendors",
    label: "Vendors",
    to: "/pharmacy/vendors",
    icon: IconTruckDelivery,
    mayOpen: (can) => holdsAll(can, [PHARMACY_PERMISSIONS.masterRead]),
  }),
  // Stores (slice 29, masters builder): rate contracts, purchase approval limits and the formulary review.
  rateContracts: Object.freeze({
    id: "rateContracts",
    label: "Rate contracts",
    to: "/stores/rate-contracts",
    icon: IconContract,
    mayOpen: (can) => holdsAll(can, [STORES_PERMISSIONS.rateContractRead]),
  }),
  purchaseLimits: Object.freeze({
    id: "purchaseLimits",
    label: "Purchase approval limits",
    to: "/stores/purchase-limits",
    icon: IconFileCertificate,
    mayOpen: (can) => holdsAll(can, [STORES_PERMISSIONS.approvalLimitRead]),
  }),
  formularyReview: Object.freeze({
    id: "formularyReview",
    label: "Formulary review",
    to: "/stores/formulary-review",
    icon: IconReportSearch,
    mayOpen: (can) => holdsAll(can, [STORES_PERMISSIONS.formularyReviewRead]),
  }),
  // Stores (slice 29, purchase builder): purchase orders and Below reorder level (both hospital-wide, as the guards in features/stores/purchase-routes.jsx check them).
  purchaseOrders: Object.freeze({
    id: "purchaseOrders",
    label: "Purchase orders",
    to: "/stores/purchase-orders",
    icon: IconFileInvoice,
    mayOpen: (can) => holdsAll(can, [STORES_PERMISSIONS.purchaseRead]),
  }),
  // The store keeper (receipt.create, purchase.read, no drug search) receives against an order from here; the materials manager and purchase officer read
  // the receipts without an order (purchase.read).
  receiveGoods: Object.freeze({
    id: "receiveGoods",
    label: "Receive goods",
    to: "/pharmacy/goods-receipts/against-order",
    icon: IconPackageImport,
    mayOpen: (can) => holdsAll(can, [STORES_PERMISSIONS.receiptCreate, STORES_PERMISSIONS.purchaseRead]),
  }),
  directReceipts: Object.freeze({
    id: "directReceipts",
    label: "Receipts without an order",
    to: "/stores/receipts-without-order",
    icon: IconFileInvoice,
    mayOpen: (can) => holdsAll(can, [STORES_PERMISSIONS.purchaseRead]),
  }),
  belowReorder: Object.freeze({
    id: "belowReorder",
    label: "Below reorder level",
    to: "/stores/below-reorder",
    icon: IconHourglassLow,
    mayOpen: (can) => holdsAll(can, [STORES_PERMISSIONS.stockRead]),
  }),

  // Stores (slice 29, stock builder): indents, issue, receive transfers, stock counts and adjustments. Indents, counts and transfers are granted per unit,
  // so they open for a grant of any unit (as the RequireAny guards in features/stores/stock-routes.jsx check them).
  indents: Object.freeze({
    id: "indents",
    label: "Indents",
    to: "/stores/indents",
    icon: IconChecklist,
    mayOpen: (can) => [STORES_PERMISSIONS.indentRead, STORES_PERMISSIONS.indentCreate, STORES_PERMISSIONS.issue].some((code) => can(code)),
  }),
  issue: Object.freeze({
    id: "issue",
    label: "Issue",
    to: "/stores/issue",
    icon: IconBoxSeam,
    mayOpen: (can) => [STORES_PERMISSIONS.issue, STORES_PERMISSIONS.indentRead].some((code) => can(code)),
  }),
  receiveTransfers: Object.freeze({
    id: "receiveTransfers",
    label: "Receive transfers",
    to: "/stores/transfers",
    icon: IconArrowsExchange,
    mayOpen: (can) => [STORES_PERMISSIONS.countDo].some((code) => can(code)),
  }),
  stockCounts: Object.freeze({
    id: "stockCounts",
    label: "Stock counts",
    to: "/stores/counts",
    icon: IconClipboardCheck,
    mayOpen: (can) => [STORES_PERMISSIONS.countDo, STORES_PERMISSIONS.adjustmentApprove].some((code) => can(code)),
  }),
  adjustments: Object.freeze({
    id: "adjustments",
    label: "Adjustments",
    to: "/stores/adjustments",
    icon: IconScale,
    mayOpen: (can) => [STORES_PERMISSIONS.countDo, STORES_PERMISSIONS.adjustmentApprove].some((code) => can(code)),
  }),
  testSetup: Object.freeze({
    id: "testSetup",
    label: "Test setup",
    to: "/lab/test-setup",
    icon: IconTestPipe,
    mayOpen: (can) => holdsAll(can, [LAB_PERMISSIONS.masterRead]),
  }),
  studySetup: Object.freeze({
    id: "studySetup",
    label: "Study setup",
    to: "/radiology/study-setup",
    icon: IconScanEye,
    mayOpen: (can) => holdsAll(can, [RADIOLOGY_PERMISSIONS.masterRead]),
  }),
  sampleCollection: Object.freeze({
    id: "sampleCollection",
    label: "Sample collection",
    to: "/lab/collection",
    icon: IconDroplet,
    mayOpen: (can) => holdsAll(can, [LAB_PERMISSIONS.sampleCollect]),
  }),
  receiveSamples: Object.freeze({
    id: "receiveSamples",
    label: "Receive samples",
    to: "/lab/receive",
    icon: IconBarcode,
    mayOpen: (can) => holdsAll(can, [LAB_PERMISSIONS.sampleReceive]),
  }),
  labWorklist: Object.freeze({
    id: "labWorklist",
    label: "Lab worklist",
    to: "/lab/worklist",
    icon: IconFlask,
    mayOpen: (can) => holdsAll(can, [LAB_PERMISSIONS.worklistRead]),
  }),
  criticalValues: Object.freeze({
    id: "criticalValues",
    label: "Critical values",
    to: "/lab/critical",
    icon: IconAlertOctagon,
    // The technician (records who was told), and the pathologist and medical superintendent (oversee).
    mayOpen: (can) => holdsAny(can, [LAB_PERMISSIONS.criticalRecord, LAB_PERMISSIONS.criticalOversee]),
  }),
  // The same page for the radiologist, who holds no lab permission: listed under Radiology.
  radiologyCriticalValues: Object.freeze({
    id: "radiologyCriticalValues",
    label: "Critical values",
    to: "/lab/critical",
    icon: IconAlertOctagon,
    mayOpen: (can) => holdsAny(can, [RADIOLOGY_PERMISSIONS.criticalRecord]),
  }),
  toBook: Object.freeze({
    id: "toBook",
    label: "To book",
    to: "/radiology/to-book",
    icon: IconScan,
    mayOpen: (can) => holdsAll(can, [RADIOLOGY_PERMISSIONS.bookingManage]),
  }),
  machineCalendar: Object.freeze({
    id: "machineCalendar",
    label: "Machine calendar",
    to: "/radiology/calendar",
    icon: IconCalendarTime,
    mayOpen: (can) => holdsAll(can, [RADIOLOGY_PERMISSIONS.calendarRead]),
  }),
  todaysStudies: Object.freeze({
    id: "todaysStudies",
    label: "Today's studies",
    to: "/radiology/today",
    icon: IconClipboardCheck,
    mayOpen: (can) => holdsAll(can, [RADIOLOGY_PERMISSIONS.studyPerform]),
  }),
  reporting: Object.freeze({
    id: "reporting",
    label: "Reporting",
    to: "/radiology/reporting",
    icon: IconReportMedical,
    mayOpen: (can) => holdsAll(can, [RADIOLOGY_PERMISSIONS.reportWrite]),
  }),
  radiologyMachines: Object.freeze({
    id: "radiologyMachines",
    label: "Machines",
    to: "/radiology/machines",
    icon: IconTool,
    mayOpen: (can) => holdsAll(can, [RADIOLOGY_PERMISSIONS.machineManage]),
  }),
  cashier: Object.freeze({
    id: "cashier",
    label: "Cashier",
    to: "/billing/cashier",
    icon: IconCashRegister,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.paymentCollect]),
  }),
  deposits: Object.freeze({
    id: "deposits",
    label: "Deposits",
    to: "/billing/deposits",
    icon: IconWallet,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.depositRead]),
  }),
  inpatientBills: Object.freeze({
    id: "inpatientBills",
    label: "Inpatient bills",
    to: "/billing/inpatient-bills",
    icon: IconFileInvoice,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.ipBillRead]),
  }),
  // Slice 25: stays that ended with money still to settle.
  dues: Object.freeze({
    id: "dues",
    label: "Dues",
    to: "/billing/dues",
    icon: IconCashOff,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.duesRead]),
  }),
  // Slice 27: the package master.
  packages: Object.freeze({
    id: "packages",
    label: "Packages",
    to: "/billing/packages",
    icon: IconPackage,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.packageRead]),
  }),
  // Slice 27: cashless insurance claims.
  insuranceCases: Object.freeze({
    id: "insuranceCases",
    label: "Insurance cases",
    to: "/billing/insurance",
    icon: IconShieldCheck,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.insuranceRead]),
  }),
  outstandingClaims: Object.freeze({
    id: "outstandingClaims",
    label: "Outstanding claims",
    to: "/billing/insurance/outstanding",
    icon: IconHourglass,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.insuranceRead]),
  }),
  deductionsByReason: Object.freeze({
    id: "deductionsByReason",
    label: "Deductions by reason",
    to: "/billing/insurance/deductions",
    icon: IconReportMoney,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.insuranceRead]),
  }),
  claimUploadDays: Object.freeze({
    id: "claimUploadDays",
    label: "Claim upload days",
    to: "/billing/insurance/upload-days",
    icon: IconCalendarDue,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.insuranceRead]),
  }),
  // Slice 25: death, LAMA and referral reviews. A head of department holds the permission for its own department only, so any grant opens it.
  reviews: Object.freeze({
    id: "reviews",
    label: "Reviews",
    to: "/quality/reviews",
    icon: IconChecklist,
    mayOpen: (can) => can(QUALITY_PERMISSIONS.reviewRead),
  }),
  // Incidents and alerts (slice 34, Quality and governance): each builder adds its places below, in its own marked section, and its ids to the Quality group
  // in NAV_GROUPS and to STAFF_MENU_PLACES. Paths: INCIDENT_PATHS (features/quality) and ALERT_PATHS (features/alerts); permissions: QUALITY_PERMISSIONS and ALERTS_PERMISSIONS.
  // incidents builder: incidents (quality.incident.read), overdueIncidentActions (quality.incident.read); reportIncident and myIncidents are for every login (STAFF_MENU_PLACES)
  // Counts (placeCounts): incidents = to grade + overdue investigations, overdueIncidentActions = overdue actions, myIncidents = my open work (shown in the user menu).
  incidents: Object.freeze({
    id: "incidents",
    label: "Incidents",
    to: INCIDENT_PATHS.list,
    icon: IconAlertOctagon,
    mayOpen: (can) => can(QUALITY_PERMISSIONS.incidentRead, HOSPITAL_WIDE),
  }),
  overdueIncidentActions: Object.freeze({
    id: "overdueIncidentActions",
    label: "Overdue incident actions",
    to: INCIDENT_PATHS.overdueActions,
    icon: IconAlertTriangle,
    mayOpen: (can) => can(QUALITY_PERMISSIONS.incidentRead, HOSPITAL_WIDE),
  }),
  reportIncident: Object.freeze({
    id: "reportIncident",
    label: "Report an incident",
    to: INCIDENT_PATHS.report,
    icon: IconAlertTriangle,
    // Every login may open it; the user menu offers it only to a login linked to a staff record (STAFF_MENU_PLACES), and the page says so otherwise.
    mayOpen: () => true,
  }),
  myIncidents: Object.freeze({
    id: "myIncidents",
    label: "My incidents",
    to: INCIDENT_PATHS.mine,
    icon: IconClipboardList,
    mayOpen: () => true,
  }),
  // Feedback and complaints (slice 35, Quality and governance): the complaints builder adds its places below in its own marked section, and its ids to the Quality group in
  // NAV_GROUPS and to USER_MENU_PLACES' neighbours (STAFF_MENU_PLACES below is for logins with a staff record; these two are by permission). Paths: COMPLAINT_PATHS and
  // FEEDBACK_PATHS (features/quality); permissions: QUALITY_PERMISSIONS.
  // complaints builder, Quality group: complaints (complaintRead; the server narrows a head of department), feedbackScores, feedbackComments, complaintTimes (feedbackRead)
  // complaints builder, user menu: recordComplaint (complaintRecord); a head of department's "My department's complaints", "Feedback scores", "Feedback comments" and "Complaint times"
  //   (complaintHandle, own department only) reuse the places above with mayOpen also true for complaintHandle. Counts (placeCounts): complaints = open + overdue for the caller's scope.
  // feedback builder (frontend 1): recordComplaint (complaintRecord), offered in the user menu by permission (PERMISSION_MENU_PLACES below)
  recordComplaint: Object.freeze({
    id: "recordComplaint",
    label: "Record a complaint",
    to: COMPLAINT_PATHS.record,
    icon: IconMessageReport,
    mayOpen: (can) => can(QUALITY_PERMISSIONS.complaintRecord),
  }),
  // complaints and reports builder (frontend 2): complaints (Quality group, complaintRead), myDepartmentComplaints (user menu, a head of department: complaintHandle without
  // complaintRead), feedbackScores, feedbackComments, complaintTimes (Quality group, feedbackRead) and the head of department's own copies of the three (user menu,
  // complaintHandle without feedbackRead: PERMISSION_MENU_PLACES). Counts (placeCounts): complaints and myDepartmentComplaints = the open complaints in the caller's scope.
  complaints: Object.freeze({
    id: "complaints",
    label: "Complaints",
    to: COMPLAINT_PATHS.list,
    icon: IconMessages,
    mayOpen: (can) => can(QUALITY_PERMISSIONS.complaintRead, HOSPITAL_WIDE),
  }),
  myDepartmentComplaints: Object.freeze({
    id: "myDepartmentComplaints",
    label: "My department's complaints",
    to: COMPLAINT_PATHS.list,
    icon: IconMessages,
    mayOpen: (can) => can(QUALITY_PERMISSIONS.complaintHandle, HOSPITAL_WIDE) && !can(QUALITY_PERMISSIONS.complaintRead, HOSPITAL_WIDE),
  }),
  feedbackScores: Object.freeze({
    id: "feedbackScores",
    label: "Feedback scores",
    to: FEEDBACK_PATHS.scores,
    icon: IconStars,
    mayOpen: (can) => can(QUALITY_PERMISSIONS.feedbackRead, HOSPITAL_WIDE),
  }),
  feedbackComments: Object.freeze({
    id: "feedbackComments",
    label: "Feedback comments",
    to: FEEDBACK_PATHS.comments,
    icon: IconMessageCircle,
    mayOpen: (can) => can(QUALITY_PERMISSIONS.feedbackRead, HOSPITAL_WIDE),
  }),
  complaintTimes: Object.freeze({
    id: "complaintTimes",
    label: "Complaint times",
    to: FEEDBACK_PATHS.complaintTimes,
    icon: IconStopwatch,
    mayOpen: (can) => can(QUALITY_PERMISSIONS.feedbackRead, HOSPITAL_WIDE),
  }),
  myFeedbackScores: Object.freeze({
    id: "myFeedbackScores",
    label: "Feedback scores",
    to: FEEDBACK_PATHS.scores,
    icon: IconStars,
    mayOpen: (can) => can(QUALITY_PERMISSIONS.complaintHandle, HOSPITAL_WIDE) && !can(QUALITY_PERMISSIONS.feedbackRead, HOSPITAL_WIDE),
  }),
  myFeedbackComments: Object.freeze({
    id: "myFeedbackComments",
    label: "Feedback comments",
    to: FEEDBACK_PATHS.comments,
    icon: IconMessageCircle,
    mayOpen: (can) => can(QUALITY_PERMISSIONS.complaintHandle, HOSPITAL_WIDE) && !can(QUALITY_PERMISSIONS.feedbackRead, HOSPITAL_WIDE),
  }),
  myComplaintTimes: Object.freeze({
    id: "myComplaintTimes",
    label: "Complaint times",
    to: FEEDBACK_PATHS.complaintTimes,
    icon: IconStopwatch,
    mayOpen: (can) => can(QUALITY_PERMISSIONS.complaintHandle, HOSPITAL_WIDE) && !can(QUALITY_PERMISSIONS.feedbackRead, HOSPITAL_WIDE),
  }),
  // alerts builder: allAlerts (alerts.read_all), ackTimes (alerts.read_all), alertTimes (alerts.read_all or alerts.settings.manage); myAlerts is for every login (STAFF_MENU_PLACES)
  allAlerts: Object.freeze({
    id: "allAlerts",
    label: "All alerts",
    to: ALERT_PATHS.all,
    icon: IconListSearch,
    mayOpen: (can) => can(ALERTS_PERMISSIONS.readAll, { hospitalWide: true }),
  }),
  ackTimes: Object.freeze({
    id: "ackTimes",
    label: "Acknowledgement times",
    to: ALERT_PATHS.ackTimes,
    icon: IconStopwatch,
    mayOpen: (can) => can(ALERTS_PERMISSIONS.readAll, { hospitalWide: true }),
  }),
  alertTimes: Object.freeze({
    id: "alertTimes",
    label: "Alert times",
    to: ALERT_PATHS.settings,
    icon: IconClockCog,
    mayOpen: (can) => [ALERTS_PERMISSIONS.readAll, ALERTS_PERMISSIONS.settingsManage].some((code) => can(code, { hospitalWide: true })),
  }),
  myAlerts: Object.freeze({
    id: "myAlerts",
    label: "My alerts",
    to: ALERT_PATHS.mine,
    icon: IconBell,
    // Every login may open it; the user menu offers it only to a login linked to a staff record (STAFF_MENU_PLACES), and the page says so otherwise.
    mayOpen: () => true,
  }),
  // Governance (slice 36): the president's red flags, the frozen daily numbers and the 9:00 digest. Each place shows for the hospital-wide grant its route checks.
  digest: Object.freeze({
    id: "digest",
    label: "Today's digest",
    to: MIS_PATHS.digest,
    icon: IconReportAnalytics,
    mayOpen: (can) => can(MIS_PERMISSIONS.digestRead, HOSPITAL_WIDE),
  }),
  pastDigests: Object.freeze({
    id: "pastDigests",
    label: "Past digests",
    to: MIS_PATHS.digests,
    icon: IconHistory,
    mayOpen: (can) => can(MIS_PERMISSIONS.digestRead, HOSPITAL_WIDE),
  }),
  redFlagsNow: Object.freeze({
    id: "redFlagsNow",
    label: "Red flags now",
    to: MIS_PATHS.redFlags,
    icon: IconFlag3,
    mayOpen: (can) => can(MIS_PERMISSIONS.redflagRead, HOSPITAL_WIDE),
  }),
  redFlagRules: Object.freeze({
    id: "redFlagRules",
    label: "Red-flag rules",
    to: MIS_PATHS.rules,
    icon: IconAdjustmentsAlt,
    mayOpen: (can) => can(MIS_PERMISSIONS.redflagRead, HOSPITAL_WIDE),
  }),
  digestAudience: Object.freeze({
    id: "digestAudience",
    label: "Digest audience",
    to: MIS_PATHS.audience,
    icon: IconEye,
    mayOpen: (can) => can(MIS_PERMISSIONS.redflagManage, HOSPITAL_WIDE),
  }),
  dailyNumbers: Object.freeze({
    id: "dailyNumbers",
    label: "Daily numbers",
    to: MIS_PATHS.numbers,
    icon: IconTable,
    mayOpen: (can) => can(MIS_PERMISSIONS.numbersRead, HOSPITAL_WIDE),
  }),
  // The monthly MIS (slice 37, Quality and governance): each place shows for the permission its route checks (the server narrows what it answers). myScorecard is in the
  // user menu (PERMISSION_MENU_PLACES) for a holder of mis.scorecard.own; the rest are in the Governance group.
  monthlyMis: Object.freeze({
    id: "monthlyMis",
    label: "Monthly MIS",
    to: MIS_PATHS.monthly,
    icon: IconCalendarStats,
    mayOpen: (can) => holdsAny(can, [MIS_PERMISSIONS.monthlyRead, MIS_PERMISSIONS.monthlyManage]),
  }),
  kpiDictionary: Object.freeze({
    id: "kpiDictionary",
    label: "KPI dictionary",
    to: MIS_PATHS.kpis,
    icon: IconBook2,
    mayOpen: (can) => can(MIS_PERMISSIONS.kpiRead, HOSPITAL_WIDE),
  }),
  scorecards: Object.freeze({
    id: "scorecards",
    label: "Scorecards",
    to: MIS_PATHS.scorecards,
    icon: IconUserCheck,
    mayOpen: (can) => holdsAny(can, [MIS_PERMISSIONS.scorecardDepartment, MIS_PERMISSIONS.scorecardAll, MIS_PERMISSIONS.monthlyManage]),
  }),
  scorecardQueries: Object.freeze({
    id: "scorecardQueries",
    label: "Scorecard queries",
    to: MIS_PATHS.scorecardQueries,
    icon: IconMessageQuestion,
    mayOpen: (can) => can(MIS_PERMISSIONS.monthlyManage, HOSPITAL_WIDE),
  }),
  monthlyAudience: Object.freeze({
    id: "monthlyAudience",
    label: "Monthly audience",
    to: MIS_PATHS.monthlyAudience,
    icon: IconEye,
    mayOpen: (can) => can(MIS_PERMISSIONS.monthlyManage, HOSPITAL_WIDE),
  }),
  myScorecard: Object.freeze({
    id: "myScorecard",
    label: "My scorecard",
    to: MIS_PATHS.myScorecard,
    icon: IconUserCheck,
    mayOpen: (can) => can(MIS_PERMISSIONS.scorecardOwn),
  }),
  // The same board, also under Billing for the billing desk and the cashier (they see every ward).
  billingDischarges: Object.freeze({
    id: "billingDischarges",
    label: "Discharges",
    to: "/inpatient/discharges",
    icon: IconDoorExit,
    mayOpen: (can) => holdsAll(can, [DISCHARGE_PERMISSIONS.read]) && holdsAny(can, [BILLING_PERMISSIONS.ipBillRead, BILLING_PERMISSIONS.settlementCollect, BILLING_PERMISSIONS.paymentCollect]),
  }),
  chargeExceptions: Object.freeze({
    id: "chargeExceptions",
    label: "Charge exceptions",
    to: "/billing/charge-exceptions",
    icon: IconAlertTriangle,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.chargeRead]),
  }),
  unpaidOrders: Object.freeze({
    id: "unpaidOrders",
    label: "Unpaid orders",
    to: "/billing/orders-due",
    icon: IconClipboardList,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.chargeRead]),
  }),
  dayClose: Object.freeze({
    id: "dayClose",
    label: "Day close",
    to: "/billing/day-close",
    icon: IconCalendarCheck,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.dayClose]),
  }),
  discounts: Object.freeze({
    id: "discounts",
    label: "Discounts",
    to: "/billing/discounts",
    icon: IconDiscount2,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.discountRead]),
  }),
  // Slice 28: the most each role may approve, and the interim bill's set day.
  approvalLimits: Object.freeze({
    id: "approvalLimits",
    label: "Approval limits",
    to: "/billing/approval-limits",
    icon: IconScale,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.approvalLimitRead]),
  }),
  notBilled: Object.freeze({
    id: "notBilled",
    label: "Not billed",
    to: "/billing/not-billed",
    icon: IconFileOff,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.notBilledRead]),
  }),
  refunds: Object.freeze({
    id: "refunds",
    label: "Refunds",
    to: "/billing/refunds",
    icon: IconReceiptRefund,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.refundRead]),
  }),
  catalogue: Object.freeze({
    id: "catalogue",
    label: "Catalogue and prices",
    to: "/billing",
    icon: IconListDetails,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.read]),
  }),
  proposePrice: Object.freeze({
    id: "proposePrice",
    label: "Propose a price change",
    to: "/billing/changes/new",
    icon: IconCurrencyRupee,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.read, BILLING_PERMISSIONS.tariffPropose]),
  }),
  proposeCatalogue: Object.freeze({
    id: "proposeCatalogue",
    label: "Propose a catalogue change",
    to: "/billing/catalogue/changes/new",
    icon: IconPlaylistAdd,
    mayOpen: (can) => holdsAll(can, [BILLING_PERMISSIONS.read, BILLING_PERMISSIONS.cataloguePropose]),
  }),
  inbox: Object.freeze({ id: "inbox", label: "Inbox", to: "/approvals", icon: IconInbox, mayOpen: (can, kinds) => mayApproveAny(can, kinds) }),
  myRequests: Object.freeze({
    id: "myRequests",
    label: "My requests",
    to: "/approvals/mine",
    icon: IconClipboardList,
    mayOpen: (can, kinds) => mayProposeAny(can, kinds),
  }),
  staff: Object.freeze({
    id: "staff",
    label: "Staff",
    to: "/admin/staff",
    icon: IconUsers,
    mayOpen: (can) => holdsAll(can, [ADMIN_PERMISSIONS.staffRead]),
  }),
  newStaff: Object.freeze({
    id: "newStaff",
    label: "New staff",
    to: "/admin/staff/new",
    icon: IconIdBadge2,
    mayOpen: (can) => holdsAll(can, [ADMIN_PERMISSIONS.staffRead, ADMIN_PERMISSIONS.staffManage]),
  }),
  logins: Object.freeze({
    id: "logins",
    label: "Logins",
    to: "/admin/logins",
    icon: IconUserShield,
    mayOpen: (can) => holdsAll(can, [ADMIN_PERMISSIONS.usersRead]),
  }),
  departments: Object.freeze({
    id: "departments",
    label: "Departments",
    to: "/admin/departments",
    icon: IconBuilding,
    mayOpen: (can) => holdsAll(can, [ADMIN_PERMISSIONS.staffRead, ADMIN_PERMISSIONS.departmentManage]),
  }),
  backgroundJobs: Object.freeze({
    id: "backgroundJobs",
    label: "Background jobs",
    to: "/admin/jobs",
    icon: IconClockCog,
    mayOpen: (can) => holdsAll(can, [ADMIN_PERMISSIONS.jobsRead]),
  }),
  // Staff (slice 30, Hospital HR 3 to 5): each of the three builders adds its places below, in its own marked section, and its ids to the Staff group
  // in NAV_GROUPS. Places open for what their route guards check (see WORKFORCE_PERMISSIONS); My shifts and leave needs only a login.
  // roster builder: rosters, staffing norms
  rosters: Object.freeze({
    id: "rosters",
    label: "Rosters",
    to: "/workforce/rosters",
    icon: IconCalendarWeek,
    mayOpen: (can) => can(WORKFORCE_PERMISSIONS.rosterRead),
  }),
  staffingNorms: Object.freeze({
    id: "staffingNorms",
    label: "Staffing norms",
    to: "/workforce/staffing-norms",
    icon: IconUsersGroup,
    mayOpen: (can) => mayReadNorms(can),
  }),
  // attendance builder: attendance, import punches
  attendance: Object.freeze({
    id: "attendance",
    label: "Attendance",
    to: "/workforce/attendance",
    icon: IconUserCheck,
    mayOpen: (can) => holdsAll(can, [WORKFORCE_PERMISSIONS.attendanceRead]),
  }),
  importPunches: Object.freeze({
    id: "importPunches",
    label: "Import punches",
    to: "/workforce/attendance/import",
    icon: IconFileImport,
    mayOpen: (can) => holdsAll(can, [WORKFORCE_PERMISSIONS.attendanceImport]),
  }),
  // leave builder: my shifts and leave, leave
  myShifts: Object.freeze({
    id: "myShifts",
    label: "My shifts and leave",
    to: "/workforce/me",
    icon: IconCalendarWeek,
    // Every login may open it; the user menu offers it only to a login linked to a staff record (STAFF_MENU_PLACES), and the page says so otherwise.
    mayOpen: () => true,
  }),
  leave: Object.freeze({
    id: "leave",
    label: "Leave",
    to: "/workforce/leave",
    icon: IconCalendarStats,
    mayOpen: (can) => [WORKFORCE_PERMISSIONS.leaveRecord, WORKFORCE_PERMISSIONS.leaveApprove, WORKFORCE_PERMISSIONS.rosterWrite].some((code) => can(code)), // any grant, as the route guard
  }),

  // Slice 31 (Hospital HR 6 to 8): each builder adds its places below in its own marked section (use WORKFORCE_PERMISSIONS; the codes are in the registry).
  // training builder: training calendar, training due, courses (My training goes in STAFF_MENU_PLACES)
  trainingCalendar: Object.freeze({
    id: "trainingCalendar",
    label: "Training calendar",
    to: "/workforce/training",
    icon: IconSchool,
    mayOpen: (can) => can(WORKFORCE_PERMISSIONS.trainingRead),
  }),
  trainingDue: Object.freeze({
    id: "trainingDue",
    label: "Training due",
    to: "/workforce/training/due",
    icon: IconCertificate,
    mayOpen: (can) => can(WORKFORCE_PERMISSIONS.trainingRead),
  }),
  trainingCourses: Object.freeze({
    id: "trainingCourses",
    label: "Courses",
    to: "/workforce/training/courses",
    icon: IconBooks,
    mayOpen: (can) => can(WORKFORCE_PERMISSIONS.trainingRead),
  }),
  myTraining: Object.freeze({
    id: "myTraining",
    label: "My training",
    to: "/workforce/my-training",
    icon: IconSchool,
    // Every login may open it; the user menu offers it only to a login linked to a staff record (STAFF_MENU_PLACES), and the page says so otherwise.
    mayOpen: () => true,
  }),
  // renewals builder: renewals, expired registrations (its label shows the waiting count)
  renewals: Object.freeze({
    id: "renewals",
    label: "Renewals",
    to: "/workforce/renewals",
    icon: IconHourglassHigh,
    mayOpen: (can) => can(WORKFORCE_PERMISSIONS.renewalRead, { hospitalWide: true }),
  }),
  expiredRegistrations: Object.freeze({
    id: "expiredRegistrations",
    label: "Expired registrations",
    to: "/workforce/expired-registrations",
    icon: IconAlertTriangle,
    // The medical superintendent, who acknowledges the reports; the count waiting shows beside it (GET /hr/renewals/expired-count).
    mayOpen: (can) => can(WORKFORCE_PERMISSIONS.renewalAcknowledge, { hospitalWide: true }),
  }),
  // exits builder: exits, clearance
  exits: Object.freeze({
    id: "exits",
    label: "Exits",
    to: "/workforce/exits",
    icon: IconDoorExit,
    mayOpen: (can) => can(WORKFORCE_PERMISSIONS.exitRead, { hospitalWide: true }),
  }),
  clearance: Object.freeze({
    id: "clearance",
    label: "Clearance",
    to: "/workforce/clearance",
    icon: IconChecklist,
    mayOpen: (can) => can(WORKFORCE_PERMISSIONS.exitClear, { hospitalWide: true }),
  }),

  // Facilities (slice 32, Facilities 1 and 2): each of the three builders adds its places below, in its own marked section, and its ids to the Facilities group in
  // NAV_GROUPS. Places open for what their route guards check (see FACILITIES_PERMISSIONS); My maintenance requests needs only a login (STAFF_MENU_PLACES).
  // requests builder: maintenance requests, my work, sign off, critical maintenance, priority limits, my maintenance requests
  maintenanceRequests: Object.freeze({
    id: "maintenanceRequests",
    label: "Maintenance requests",
    to: "/facilities/requests",
    icon: IconTool,
    mayOpen: (can) => holdsAny(can, [FACILITIES_PERMISSIONS.requestRead]),
  }),
  myWork: Object.freeze({
    id: "myWork",
    label: "My work",
    to: "/facilities/requests/work",
    icon: IconChecklist,
    mayOpen: (can) => can(FACILITIES_PERMISSIONS.requestWork),
  }),
  signOff: Object.freeze({
    id: "signOff",
    label: "Sign off",
    to: "/facilities/requests/sign-off",
    icon: IconClipboardCheck,
    mayOpen: (can) => can(FACILITIES_PERMISSIONS.requestSignOff),
  }),
  criticalMaintenance: Object.freeze({
    id: "criticalMaintenance",
    label: "Critical maintenance",
    to: "/facilities/critical",
    icon: IconAlertTriangle,
    mayOpen: (can) => holdsAny(can, [FACILITIES_PERMISSIONS.requestRead]),
  }),
  priorityLimits: Object.freeze({
    id: "priorityLimits",
    label: "Priority limits",
    to: "/facilities/limits",
    icon: IconClockCog,
    mayOpen: (can) => [FACILITIES_PERMISSIONS.requestRead, FACILITIES_PERMISSIONS.limitsManage].some((code) => can(code)),
  }),
  myMaintenanceRequests: Object.freeze({
    id: "myMaintenanceRequests",
    label: "My maintenance requests",
    to: "/facilities/requests/mine",
    icon: IconClipboardList,
    // Every login may open it; the user menu offers it only to a login linked to a staff record (STAFF_MENU_PLACES), and the page says so otherwise.
    mayOpen: () => true,
  }),
  // assets builder: assets
  assets: Object.freeze({
    id: "assets",
    label: "Assets",
    to: "/facilities/assets",
    icon: IconTool,
    mayOpen: (can) => can(FACILITIES_PERMISSIONS.assetRead),
  }),
  // upkeep builder: PM and calibration due, contracts ending, breakdowns (the Downtime report opens from Breakdowns)
  pmDue: Object.freeze({
    id: "pmDue",
    label: "PM and calibration due",
    to: "/facilities/upkeep/due",
    icon: IconCalendarDue,
    mayOpen: (can) => can(FACILITIES_PERMISSIONS.assetRead),
  }),
  contractsEnding: Object.freeze({
    id: "contractsEnding",
    label: "Contracts ending",
    to: "/facilities/upkeep/contracts-ending",
    icon: IconFileCertificate,
    mayOpen: (can) => can(FACILITIES_PERMISSIONS.assetRead),
  }),
  breakdowns: Object.freeze({
    id: "breakdowns",
    label: "Breakdowns",
    to: "/facilities/breakdowns",
    icon: IconAlertTriangle,
    mayOpen: (can) => can(FACILITIES_PERMISSIONS.assetRead),
  }),
  // Facilities 3 to 5 (slice 33): each of the three builders adds its places in its own marked section below (and its place ids to the Facilities group in
  // NAV_GROUPS), gated by FACILITIES_PERMISSIONS (./features/facilities/permissions.js). The place ids are fixed so the menu counts and the guide agree:
  //   cleaning builder:   cleaningRounds, cleaningSchedules, cleaningCompliance, extraCleaning       (counts: cleaningRounds = late rounds + rounds waiting for inspection)
  //   waste builder:      wasteBags, wasteHandover, wasteReport                                      (count: wasteHandover = entries over 48 hours)
  //   licences builder:   licences, statutoryDuties, statutoryCalendar, licenceAlerts, myCompliance, expiredLicences   (counts: licenceAlerts = open alerts, myCompliance = my flagged items)
  // --- cleaning builder: places go here
  cleaningRounds: Object.freeze({
    id: "cleaningRounds",
    label: "Cleaning rounds",
    to: "/facilities/cleaning/rounds",
    icon: IconChecklist,
    mayOpen: (can) => [FACILITIES_PERMISSIONS.cleaningRead, FACILITIES_PERMISSIONS.cleaningWork, FACILITIES_PERMISSIONS.cleaningRequest, FACILITIES_PERMISSIONS.cleaningManage].some((code) => can(code)),
  }),
  cleaningSchedules: Object.freeze({
    id: "cleaningSchedules",
    label: "Cleaning schedules",
    to: "/facilities/cleaning/schedules",
    icon: IconCalendarRepeat,
    mayOpen: (can) => [FACILITIES_PERMISSIONS.cleaningRead, FACILITIES_PERMISSIONS.cleaningManage].some((code) => can(code)),
  }),
  cleaningCompliance: Object.freeze({
    id: "cleaningCompliance",
    label: "Cleaning compliance",
    to: "/facilities/cleaning/compliance",
    icon: IconChartBar,
    mayOpen: (can) => [FACILITIES_PERMISSIONS.cleaningRead, FACILITIES_PERMISSIONS.cleaningManage].some((code) => can(code)),
  }),
  extraCleaning: Object.freeze({
    id: "extraCleaning",
    label: "Extra cleaning",
    to: "/facilities/cleaning/extra",
    icon: IconSpray,
    mayOpen: (can) => can(FACILITIES_PERMISSIONS.cleaningRequest),
  }),
  wasteBags: Object.freeze({
    id: "wasteBags",
    label: "Waste bags",
    to: "/facilities/waste/bags",
    icon: IconPackage,
    mayOpen: (can) => can(FACILITIES_PERMISSIONS.wasteRecord),
  }),
  wasteHandover: Object.freeze({
    id: "wasteHandover",
    label: "Waste handover",
    to: "/facilities/waste/handover",
    icon: IconTruckDelivery,
    mayOpen: (can) => holdsAny(can, [FACILITIES_PERMISSIONS.wasteHandover]),
  }),
  wasteReport: Object.freeze({
    id: "wasteReport",
    label: "Waste report",
    to: "/facilities/waste/report",
    icon: IconReportSearch,
    mayOpen: (can) => can(FACILITIES_PERMISSIONS.wasteRead),
  }),
  // --- waste builder: places go here
  // --- licences builder: places go here
  licences: Object.freeze({
    id: "licences",
    label: "Licences",
    to: "/facilities/licences",
    icon: IconFileCertificate,
    mayOpen: (can) => holdsAny(can, [FACILITIES_PERMISSIONS.licenceRead, FACILITIES_PERMISSIONS.licenceManage]),
  }),
  statutoryDuties: Object.freeze({
    id: "statutoryDuties",
    label: "Statutory duties",
    to: "/facilities/duties",
    icon: IconClipboardCheck,
    mayOpen: (can) => holdsAny(can, [FACILITIES_PERMISSIONS.licenceRead, FACILITIES_PERMISSIONS.licenceManage]),
  }),
  statutoryCalendar: Object.freeze({
    id: "statutoryCalendar",
    label: "Statutory calendar",
    to: "/facilities/calendar",
    icon: IconCalendarEvent,
    mayOpen: (can) => holdsAny(can, [FACILITIES_PERMISSIONS.licenceRead, FACILITIES_PERMISSIONS.licenceManage]),
  }),
  licenceAlerts: Object.freeze({
    id: "licenceAlerts",
    label: "Licence alerts",
    to: "/facilities/licence-alerts",
    icon: IconAlertOctagon,
    mayOpen: (can) => holdsAny(can, [FACILITIES_PERMISSIONS.licenceRead, FACILITIES_PERMISSIONS.licenceManage, FACILITIES_PERMISSIONS.complianceWork]),
  }),
  myCompliance: Object.freeze({
    id: "myCompliance",
    label: "My licences and duties",
    to: "/facilities/my-compliance",
    icon: IconCertificate,
    mayOpen: (can) => holdsAny(can, [FACILITIES_PERMISSIONS.complianceWork]),
  }),
  expiredLicences: Object.freeze({
    id: "expiredLicences",
    label: "Expired licences",
    to: "/facilities/expired-licences",
    icon: IconFileOff,
    mayOpen: (can) => holdsAny(can, [FACILITIES_PERMISSIONS.licenceRead, FACILITIES_PERMISSIONS.licenceManage]),
  }),

  security: Object.freeze({ id: "security", label: "Security", to: "/account/security", icon: IconShieldLock, mayOpen: () => true }),
});

/** Every permission the Facilities group (slice 32) opens a place for, so a test can prove each is in the registry; the builders use FACILITIES_PERMISSIONS in their places. */
export const FACILITIES_GROUP_PERMISSIONS = Object.freeze(Object.values(FACILITIES_PERMISSIONS));

/** Every permission the Staff group (slice 30) opens a place for, so a test can prove each is in the registry; the builders use WORKFORCE_PERMISSIONS in their places. */
export const STAFF_GROUP_PERMISSIONS = Object.freeze(Object.values(WORKFORCE_PERMISSIONS));

/** Places the user menu offers by permission (a place's mayOpen), with no staff-record requirement: slice 35 Record a complaint. */
export const PERMISSION_MENU_PLACES = Object.freeze(["recordComplaint", "myDepartmentComplaints", "myFeedbackScores", "myFeedbackComments", "myComplaintTimes", "myScorecard"]);

/** Places the user menu offers every logged-in user, whatever they hold (their routes need only a login). */
export const USER_MENU_PLACES = Object.freeze(["myRequests", "security"]);

/** Places the user menu offers only a login linked to a staff record (self-service: the server takes the staff id from the session). Slice 31: the training builder adds "myTraining". */
export const STAFF_MENU_PLACES = Object.freeze([
  "myShifts",
  "myTraining",
  // slice 32, requests builder: the user menu shows it with "Report a fault" on its page
  "myMaintenanceRequests",
  // slice 35, complaints builder: "recordComplaint" and the head of department's places are offered by permission (a user-menu place without a staff-record requirement), see PLACES
  // slice 34, incidents builder: "reportIncident", "myIncidents"; alerts builder: "myAlerts"
  "reportIncident",
  "myIncidents",
  "myAlerts",
]);

/** The navbar: Home, then each module's places. */
export const NAV_GROUPS = Object.freeze([
  Object.freeze({ id: "front-office", label: "Front office", places: Object.freeze(["findPatient", "registerPatient", "opdQueues", "leftOpen", "followUps", "referrals", "mergeHistory", "appointments", "reminderCalls", "toRebook"]) }),
  Object.freeze({ id: "opd", label: "OPD", places: Object.freeze(["myQueue", "myAppointments", "doctorSchedules", "vitals"]) }),
  Object.freeze({ id: "emergency", label: "Emergency", places: Object.freeze(["edBoard", "edArrival", "mlcRegister"]) }),
  Object.freeze({ id: "admissions", label: "Admissions", places: Object.freeze(["admissionRequests", "admissions", "transfers"]) }),
  Object.freeze({ id: "wards", label: "Wards and beds", places: Object.freeze(["myWard", "inpatients", "wardRounds", "discharges", "stayEnds", "recordsToComplete", "icuBoard", "deviceDays", "handovers", "dietOrders", "kitchenList", "bedBoard", "bedsToClean", "bedOperations", "census", "bedSetup"]) }),
  Object.freeze({ id: "medical-records", label: "Medical records", places: Object.freeze(["recordsStayEnds", "recordsCharts", "recordsReleases", "recordsRetention"]) }),
  Object.freeze({ id: "ot", label: "Operation theatre", places: Object.freeze(["todaysCases", "otSchedule", "preAnaesthetic"]) }),
  Object.freeze({ id: "pharmacy", label: "Pharmacy", places: Object.freeze(["prescriptions", "toHandOver", "medicineOrders", "wardDispensing", "medicineReturns", "goodsReceipt", "stock", "nearExpiry", "expired", "bounces", "h1Register", "narcoticRegister", "implantRegister", "formulary", "vendors"]) }),
  // Stores (slice 29): each of the three builders adds its place ids to its own line below (a group with no visible place is left out of the navbar).
  Object.freeze({
    id: "stores",
    label: "Stores",
    places: Object.freeze([
      // stock builder: indents, issue, receive transfers, stock counts, adjustments
      "indents",
      "issue",
      "receiveTransfers",
      "stockCounts",
      "adjustments",
      // purchase builder: purchase orders, below reorder level
      "purchaseOrders",
      "receiveGoods",
      "directReceipts",
      "belowReorder",
      // masters builder: rate contracts, purchase approval limits, formulary review
      "rateContracts",
      "purchaseLimits",
      "formularyReview",
    ]),
  }),
  Object.freeze({ id: "laboratory", label: "Laboratory", places: Object.freeze(["sampleCollection", "receiveSamples", "labWorklist", "criticalValues", "testSetup"]) }),
  Object.freeze({
    id: "radiology",
    label: "Radiology",
    places: Object.freeze(["toBook", "machineCalendar", "todaysStudies", "reporting", "radiologyCriticalValues", "radiologyMachines", "studySetup"]),
  }),
  Object.freeze({ id: "billing", label: "Billing", places: Object.freeze(["cashier", "deposits", "inpatientBills", "dues", "insuranceCases", "outstandingClaims", "deductionsByReason", "claimUploadDays", "billingDischarges", "packages", "unpaidOrders", "discounts", "approvalLimits", "notBilled", "refunds", "dayClose", "catalogue", "proposePrice", "proposeCatalogue", "chargeExceptions", "roomClasses"]) }),
  Object.freeze({
    id: "quality",
    label: "Quality",
    places: Object.freeze([
      "reviews",
      // slice 34, incidents builder: incidents, overdueIncidentActions
      "incidents",
      "overdueIncidentActions",
      // slice 35, complaints builder: complaints, feedbackScores, feedbackComments, complaintTimes
      "complaints",
      "feedbackScores",
      "feedbackComments",
      "complaintTimes",
      // slice 34, alerts builder: allAlerts, ackTimes, alertTimes
      "allAlerts",
      "ackTimes",
      "alertTimes",
    ]),
  }),
  Object.freeze({ id: "governance", label: "Governance", places: Object.freeze(["digest", "pastDigests", "redFlagsNow", "redFlagRules", "digestAudience", "dailyNumbers", "monthlyMis", "kpiDictionary", "scorecards", "scorecardQueries", "monthlyAudience"]) }),
  Object.freeze({ id: "approvals", label: "Approvals", places: Object.freeze(["inbox", "myRequests"]) }),
  // Staff (slice 30, Hospital HR 3 to 5): each of the three builders adds its place ids to its own line below and its places to PLACES, in its own marked
  // section (a group with no visible place is left out of the navbar).
  Object.freeze({
    id: "workforce",
    label: "Staff",
    places: Object.freeze([
      // roster builder: rosters, staffing norms
      "rosters",
      "staffingNorms",
      // attendance builder: attendance, import punches
      "attendance",
      "importPunches",
      // leave builder: my shifts and leave, leave
      "leave",
      // training builder (slice 31): training calendar, training due, courses (add its place ids here)
      "trainingCalendar",
      "trainingDue",
      "trainingCourses",
      // renewals builder (slice 31): renewals, expired registrations (add its place ids here)
      "renewals",
      "expiredRegistrations",
      // exits builder (slice 31): exits, clearance (add its place ids here)
      "exits",
      "clearance",
    ]),
  }),
  // Facilities (slice 32): each of the three builders adds its place ids to its own line below, and its places to PLACES, in its own marked section (a group with
  // no visible place is left out of the navbar).
  Object.freeze({
    id: "facilities",
    label: "Facilities",
    places: Object.freeze([
      // requests builder: maintenance requests, my work, sign off, critical maintenance, priority limits (My maintenance requests is in STAFF_MENU_PLACES)
      "maintenanceRequests",
      "myWork",
      "signOff",
      "criticalMaintenance",
      "priorityLimits",
      // assets builder: assets
      "assets",
      // upkeep builder: PM and calibration due, contracts ending, breakdowns
      "pmDue",
      "contractsEnding",
      "breakdowns",
      // slice 33, cleaning builder: cleaningRounds, cleaningSchedules, cleaningCompliance, extraCleaning (add its ids here)
      "cleaningRounds",
      "cleaningSchedules",
      "cleaningCompliance",
      "extraCleaning",
      "wasteBags",
      "wasteHandover",
      "wasteReport",
      // slice 33, licences builder: licences, statutoryDuties, statutoryCalendar, licenceAlerts, myCompliance, expiredLicences
      "licences",
      "statutoryDuties",
      "statutoryCalendar",
      "licenceAlerts",
      "myCompliance",
      "expiredLicences",
    ]),
  }),
  Object.freeze({ id: "administration", label: "Administration", places: Object.freeze(["staff", "logins", "departments", "backgroundJobs"]) }),
]);

/** The navbar groups the user sees, each with the places they may open; a group with none is left out. */
export function visibleNav(can, kinds) {
  return NAV_GROUPS.map((group) => ({ ...group, items: group.places.map((id) => PLACES[id]).filter((p) => p.mayOpen(can, kinds)) })).filter(
    (group) => group.items.length > 0,
  );
}

/**
 * The id of the place `pathname` is in, among `places`: the one whose path is
 * the pathname or its longest parent ("/patients" for a patient's page). Home
 * only for "/" itself. null when none matches.
 */
export function activePlaceId(places, pathname) {
  let best = null;
  for (const p of places) {
    const matches = p.to === "/" ? pathname === "/" : pathname === p.to || pathname.startsWith(`${p.to}/`);
    if (matches && (best === null || p.to.length > best.to.length)) best = p;
  }
  return best?.id ?? null;
}

/**
 * The home page's task tiles, in this order. `count` names a number the
 * frontend already reads (inbox: GET /approvals/inbox total; myPending: the
 * first page of GET /approvals/mine?status=PENDING; locked: the first page of
 * GET /admin/users?status=LOCKED). A tile with `unlessAny` is left out when
 * the user sees any of those tiles; one with `needs` only for users who also
 * hold those permissions hospital-wide (the IT tiles: HR may read logins, but
 * their home keeps to staff records).
 */
export const HOME_TASKS = Object.freeze([
  Object.freeze({ place: "edBoard", description: "Every open emergency case: category, waiting time against the target, doctor and state." }),
  Object.freeze({ place: "edArrival", description: "Register an emergency arrival in seconds: a known, new or unknown patient." }),
  Object.freeze({ place: "mlcRegister", description: "Medico-legal cases: number, date, patient, nature and police station. Every open is logged." }),
  Object.freeze({ place: "myQueue", description: "Today's patients waiting for you, in token order: call in, then finish." }),
  Object.freeze({ place: "myAppointments", description: "Patients booked with you over the next 7 days, by date and time." }),
  Object.freeze({ place: "doctorSchedules", description: "Each doctor's weekly sessions and the days a doctor is not available; the OPD coordinator changes them." }),
  Object.freeze({ place: "vitals", description: "Waiting OPD patients: record vitals and check out-of-range flags." }),
  Object.freeze({ place: "prescriptions", description: "Today's signed prescriptions: open one to read its lines." }),
  Object.freeze({ place: "toHandOver", description: "Prepared medicines waiting for payment or for the patient: hand over once paid." }),
  Object.freeze({ place: "medicineOrders", description: "Inpatient medicine orders: verify or reject them, and do the second check of a high-alert medicine." }),
  Object.freeze({ place: "wardDispensing", description: "Verified ward medicines to dispense: choose the batch, dispense, print the labels." }),
  Object.freeze({ place: "medicineReturns", description: "Medicines the wards sent back: units back on the shelf and units discarded." }),
  Object.freeze({ place: "goodsReceipt", description: "Record stock coming in from a vendor: batch, expiry, quantity and price." }),
  Object.freeze({ place: "formulary", description: "Medicines, generics and dose rules: search, and propose a new medicine or a change." }),
  Object.freeze({ place: "vendors", description: "Vendors goods are received from: propose a new one or deactivate one." }),
  Object.freeze({ place: "sampleCollection", description: "Today's patients with lab tests to collect: confirm who they are, collect, print the label." }),
  Object.freeze({ place: "receiveSamples", description: "Scan or type a sample number to receive it, or reject a sample that cannot be used." }),
  Object.freeze({ place: "labWorklist", description: "Results to enter, verify and release, urgent tests first." }),
  Object.freeze({ place: "criticalValues", description: "Critical lab values still to be told to the doctor, overdue ones first." }),
  Object.freeze({ place: "testSetup", description: "Every lab test and whether it is set up: parameters, ranges and who releases the result." }),
  Object.freeze({ place: "toBook", description: "Paid imaging orders waiting for a machine slot, urgent first." }),
  Object.freeze({ place: "machineCalendar", description: "One column per machine for a day: bookings, downtime and free time." }),
  Object.freeze({ place: "todaysStudies", description: "Today's booked studies: check in, record contrast consent, start and finish." }),
  Object.freeze({ place: "reporting", description: "Finished studies to report, drafts and released reports." }),
  Object.freeze({ place: "radiologyCriticalValues", description: "Critical imaging findings still to be told to the doctor." }),
  Object.freeze({ place: "radiologyMachines", description: "Add machines and enter or end downtime." }),
  Object.freeze({ place: "studySetup", description: "Every imaging study and whether it is set up: modality, slot, contrast and the report template." }),
  Object.freeze({ place: "cashier", description: "Open your session, collect OPD fees, print receipts and tokens, close your session." }),
  Object.freeze({ place: "deposits", description: "Admitted patients' deposits and balances, low balances first: take a deposit, print its receipt, propose a refund after a cancelled admission." }),
  Object.freeze({ place: "findPatient", description: "By UHID, mobile number, old hospital number, or name and age." }),
  Object.freeze({ place: "registerPatient", description: "Check for an existing record first, then issue a UHID." }),
  Object.freeze({ place: "opdQueues", description: "Every doctor's queue today: waiting, with the doctor, finished." }),
  Object.freeze({ place: "leftOpen", description: "Visits from earlier days still open: close the ones whose patient was never seen." }),
  Object.freeze({ place: "followUps", description: "Patients a doctor asked to come back: who, which doctor, and whether they have a visit." }),
  Object.freeze({ place: "referrals", description: "Patients referred to another department: Start visit opens the form filled in." }),
  Object.freeze({ place: "appointments", description: "Book a doctor's slot, see the day's slots and who is booked, check a patient in, reschedule or cancel." }),
  Object.freeze({ place: "reminderCalls", description: "Tomorrow's booked appointments with the number to call: record who was reached." }),
  Object.freeze({ place: "toRebook", description: "Booked appointments whose slot the doctor no longer offers: phone the patient and reschedule." }),
  Object.freeze({ place: "mergeHistory", description: "Every merge of two patient records: who proposed and approved it, and reverse a wrong one." }),
  Object.freeze({ place: "admissionRequests", description: "Patients waiting for admission, urgent first, with how long each has waited." }),
  Object.freeze({ place: "admissions", description: "Every admission: estimate, deposit status, consent, bed, wristband. Find one by IP number, UHID or name." }),
  Object.freeze({ place: "transfers", description: "Transfers doctors asked for, urgent first: hold a bed for each." }),
  Object.freeze({ place: "myWard", description: "Your ward's patients, who is arriving and transfers: receive a patient, block or unblock a bed." }),
  Object.freeze({ place: "inpatients", description: "Admitted patients of your department: bed, ward, day of stay, and Request transfer." }),
  Object.freeze({ place: "handovers", description: "Every ward's nursing handovers of the last 3 days: which were not accepted or not done, and close one with a reason." }),
  Object.freeze({ place: "dietOrders", description: "Every inpatient's diet: who has no diet order or a diet to confirm, and change a diet." }),
  Object.freeze({ place: "otSchedule", description: "Each day's operations by theatre: patient, procedure, surgeon, anaesthetist, and whether the pre-anaesthetic check and the consent are done." }),
  Object.freeze({ place: "todaysCases", description: "The day's confirmed and running operations in your theatres: check the patient in with the wristband scan, then run the case." }),
  Object.freeze({ place: "preAnaesthetic", description: "Operations booked without a valid pre-anaesthetic check, soonest first: record the check." }),
  Object.freeze({ place: "kitchenList", description: "The trays for the next meal, ward by ward, with late changes marked. Print it." }),
  Object.freeze({ place: "wardRounds", description: "Who has not been seen by a doctor today and who needs a review, for your department." }),
  Object.freeze({ place: "bedBoard", description: "Every bed by ward and state: vacant, reserved, occupied, to clean, cleaning, blocked." }),
  Object.freeze({ place: "bedsToClean", description: "Beds left dirty and beds being cleaned: start cleaning, mark ready." }),
  Object.freeze({ place: "cleaningRounds", description: "The area cleaning rounds of your units: mark a round done, inspect a done round, ask for an extra cleaning." }),
  Object.freeze({ place: "bedOperations", description: "Ward occupancy, beds to clean, turnaround today, patients and transfers waiting for a bed." }),
  Object.freeze({ place: "census", description: "Each night's count of occupied beds and the bed-day charges: counts per ward, the patients counted, and Run again after a correction." }),
  Object.freeze({ place: "bedSetup", description: "Wards and beds: add a ward, rename it, add beds, change a bed's class or deactivate a bed. The medical superintendent approves." }),
  Object.freeze({ place: "roomClasses", description: "Bed classes, their room service and the deposit asked for each. The billing head approves a change." }),
  Object.freeze({ place: "inbox", label: "Approvals waiting", count: "inbox", description: "Requests waiting for your decision." }),
  Object.freeze({ place: "proposePrice", description: "Set or end prices. A billing head approves before anything changes." }),
  Object.freeze({ place: "proposeCatalogue", description: "New services and panels, renames and deactivations." }),
  Object.freeze({ place: "myRequests", count: "myPending", description: "Your proposals, waiting or decided." }),
  // Proposers reach the catalogue from their forms and the navbar; their home keeps to their own tasks.
  Object.freeze({
    place: "catalogue",
    description: "Every service and what it costs on each price list.",
    unlessAny: Object.freeze(["proposePrice", "proposeCatalogue"]),
  }),
  Object.freeze({ place: "unpaidOrders", description: "Tests and procedures ordered but not yet paid, so none is lost." }),
  Object.freeze({ place: "discounts", description: "The month's approved discounts, concessions and claim write-offs, with totals and a download." }),
  Object.freeze({ place: "approvalLimits", description: "The most each role may approve for a discount, a concession and a claim write-off, the changes waiting, and how often the system makes an interim bill." }),
  Object.freeze({ place: "notBilled", description: "Work done with no charge, work done after its charge was reversed, and charge exceptions waiting too long." }),
  Object.freeze({ place: "refunds", description: "Refunds proposed, approved and paid, by date and status." }),
  Object.freeze({ place: "dayClose", description: "Close an earlier business day: sessions, receipts and refunds by mode, cash and settlement totals, and the file for accounts." }),
  Object.freeze({ place: "chargeExceptions", description: "Consultations that could not be priced: no price on the visit's price list. Price them once a price exists." }),
  Object.freeze({
    place: "logins",
    count: "locked",
    description: "Create logins, reset passwords, unlock, give roles and end sessions.",
    needs: Object.freeze([ADMIN_PERMISSIONS.usersManage]),
  }),
  Object.freeze({ place: "staff", description: "Staff records: who works here, their designation and department." }),
  Object.freeze({ place: "newStaff", description: "Add a staff member before IT creates their login." }),
  Object.freeze({ place: "departments", description: "Hospital departments used in staff records, OPD visits and billing." }),
  Object.freeze({ place: "backgroundJobs", description: "What the system does by itself: schedule, last run and anything overdue." }),
  Object.freeze({
    place: "security",
    description: "Your two-step login and recovery codes.",
    needs: Object.freeze([ADMIN_PERMISSIONS.usersManage]),
  }),
]);

/** The tiles the user sees: { id, label, to, icon, description, count? }. */
export function visibleTasks(can, kinds) {
  const opens = (id) => PLACES[id].mayOpen(can, kinds);
  const shown = (t) => opens(t.place) && !(t.unlessAny ?? []).some(opens) && holdsAll(can, t.needs ?? []);
  return HOME_TASKS.filter(shown).map((t) => {
    const p = PLACES[t.place];
    return { id: p.id, label: t.label ?? p.label, to: p.to, icon: p.icon, description: t.description, count: t.count ?? null };
  });
}
