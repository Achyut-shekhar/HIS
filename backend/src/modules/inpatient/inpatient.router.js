// The inpatient module's routes, under /api/v1/inpatient. Every route needs a live session (and the CSRF token on writes) first; each
// route then checks its own permission: the desk's hospital-wide, the ward's and housekeeping's for the units they are granted.
import express from "express";
import { censusRoutes } from "./features/census/census.routes.js";
import { admissionsRoutes } from "./features/admissions/admissions.routes.js";
import { bedsRoutes } from "./features/beds/beds.routes.js";
import { operationsRoutes } from "./features/operations/operations.routes.js";
import { transfersRoutes } from "./features/transfers/transfers.routes.js";
import { wardsRoutes } from "./features/wards/wards.routes.js";
import { setupRoutes } from "./features/setup/setup.routes.js";
import { depositWaiversRoutes } from "./features/deposit-waivers/deposit-waivers.routes.js";
import { admissionRequestsRoutes } from "./features/admission-requests/admission-requests.routes.js";
import { ipOrdersRoutes } from "./features/ip-orders/ip-orders.routes.js";
import { roundsRoutes } from "./features/rounds/rounds.routes.js";
import { wardRoundsRoutes } from "./features/ward-rounds/ward-rounds.routes.js";
import { chartExtra } from "./features/nursing/chart.extra.js";
import { wardRoundsExtra } from "./features/nursing/flags.js";
import { nursingRoutes } from "./features/nursing/nursing.routes.js";
import { medicationRoutes } from "./features/medication/medication.routes.js";
import { medicationReturnsRoutes } from "./features/medication-returns/medication-returns.routes.js";
import { handoverRoutes } from "./features/handover/handover.routes.js";
import { dietRoutes } from "./features/diet/diet.routes.js";
import { icuChartRoutes } from "./features/icu-chart/icu-chart.routes.js";
import { devicesRoutes } from "./features/devices/devices.routes.js";
import { icuBoardRoutes } from "./features/icu-board/icu-board.routes.js";
import { deviceDaysRoutes } from "./features/device-days/device-days.routes.js";
import { dischargeRoutes } from "./features/discharge/discharge.routes.js";
import { departureRoutes } from "./features/discharge/departure.routes.js";
import { stayEndsRoutes } from "./features/stay-ends/stay-ends.routes.js";
import { deathRoutes } from "./features/stay-ends/death.routes.js";

import { dischargeExtras as defaultExtras } from "./features/discharge/departure.service.js";

export function inpatientRouter({ auth, prisma, now, approvals, opd, dischargeExtras = null }) {
  const router = express.Router();
  router.use(auth.authenticate());
  router.use(admissionRequestsRoutes({ prisma, now }));
  router.use(admissionsRoutes({ prisma, now }));
  router.use(depositWaiversRoutes({ prisma, now, approvals }));
  router.use(bedsRoutes({ prisma, now }));
  router.use(transfersRoutes({ prisma, now }));
  router.use(wardsRoutes({ prisma, now }));
  router.use(censusRoutes({ prisma, now }));
  router.use(setupRoutes({ prisma, now, approvals }));
  router.use(operationsRoutes({ prisma, now }));
  // Ward care (slice 19): round notes, orders from the round (through opd's functions, handed in by modules/index.js), Ward rounds, the chart.
  router.use(roundsRoutes({ prisma, opd }));
  router.use(ipOrdersRoutes({ prisma, now, opd }));
  router.use(wardRoundsRoutes({ prisma, now, extra: (rows, at) => wardRoundsExtra(prisma, rows, at), chartExtra }));
  // Nursing (slice 19): observations with the early-warning score, a doctor's review, intake and output, risk reassessments.
  router.use(nursingRoutes({ prisma, now }));
  // The medication loop (slice 20): medicine orders and their stop and change (the pharmacist side is in modules/pharmacy).
  router.use(medicationRoutes({ prisma, now, opd }));
  // The ward nurse returns unused medicines (slice 20, M9): the pharmacist checks them in the pharmacy module.
  router.use(medicationReturnsRoutes({ prisma }));
  // Nursing handover (slice 21): notes per patient, hand over, accept, addenda, close, the oversight list and the chart's handover notes.
  router.use(handoverRoutes({ prisma, now }));
  // Diet orders and the kitchen list (slice 21): the ward nurse and the dietician order, the kitchen reads initials and diets.
  router.use(dietRoutes({ prisma, now }));
  // The ICU stay (slice 23): the hourly ICU chart and device episodes (ventilator, central line, urinary catheter).
  router.use(icuChartRoutes({ prisma, now }));
  router.use(devicesRoutes({ prisma, now }));
  // The ICU board and the device days and ICU occupancy report (slice 23, I5, I6).
  router.use(icuBoardRoutes({ prisma, now }));
  router.use(deviceDaysRoutes({ prisma, now }));
  // Planned discharge (slice 24): the advice, the summary, the clearances and the Discharge tab. `dischargeExtras` is the gate pass, final bill and departure part.
  router.use(dischargeRoutes({ prisma, now, extras: dischargeExtras ?? defaultExtras }));
  // The gate pass, the departure ("Patient left"), the end of the stay and the Discharges board (slice 24, D8 to D11).
  router.use(departureRoutes({ prisma, now }));
  // The other ways a stay ends (slice 25): LAMA, referral out, absconding, withdraw, Patient left after them, the acknowledgement and the prints.
  router.use(stayEndsRoutes({ prisma, now, opd }));
  router.use(deathRoutes({ prisma, now, opd, approvals }));
  return router;
}
