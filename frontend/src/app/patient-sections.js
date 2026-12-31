// What other modules add to a patient's page, and who sees it. The app
// composes them: the patients feature never imports another hospital module
// (features/patients/sections.jsx says what a section is).
// - OPD: New OPD visit (front office: opd.visit.create; the page opens only
//   for an active record) and the Visits card (opd.visit.read), both
//   hospital-wide as the OPD routes check them.
// - Emergency: Identify patient (ed.patient.identify), for an unknown patient only.
import { lazy } from "react";
import { ED_PERMISSIONS } from "../features/emergency/index.js";
import { OPD_PERMISSIONS } from "../features/opd/index.js";

const HOSPITAL_WIDE = Object.freeze({ hospitalWide: true });
const edPart = (name) => lazy(() => import("../features/emergency/identify/IdentifyPatientCard.jsx").then((m) => ({ default: m[name] })));
const opdPart = (name) => lazy(() => import("../features/opd/visits/PatientVisitsCard.jsx").then((m) => ({ default: m[name] })));
const appointmentsPart = () => lazy(() => import("../features/opd/appointments/PatientAppointmentsCard.jsx").then((m) => ({ default: m.PatientAppointmentsCard })));

export const PATIENT_SECTIONS = Object.freeze([
  Object.freeze({ id: "opd-new-visit", mayShow: (can) => can(OPD_PERMISSIONS.visitCreate, HOSPITAL_WIDE), Action: opdPart("NewVisitAction") }),
  // Identify patient (slice 14): shown for an unknown emergency patient only (the card reads the record and hides itself otherwise).
  Object.freeze({ id: "ed-identify", mayShow: (can) => can(ED_PERMISSIONS.patientIdentify, HOSPITAL_WIDE), Card: edPart("IdentifyPatientCard") }),
  Object.freeze({ id: "opd-visits", mayShow: (can) => can(OPD_PERMISSIONS.visitRead, HOSPITAL_WIDE), Card: opdPart("PatientVisitsCard") }),
  // Appointments card (slice 18): upcoming and the last 90 days.
  Object.freeze({ id: "opd-appointments", mayShow: (can) => can(OPD_PERMISSIONS.appointmentRead, HOSPITAL_WIDE), Card: appointmentsPart() }),
]);
