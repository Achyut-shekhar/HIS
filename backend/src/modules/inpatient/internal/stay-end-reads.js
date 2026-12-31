// What the stay-end feature (slice 25) needs from the discharge, gate pass and OT booking features, re-exported here so it does not reach into their repositories.
export { withdrawAdvice, summaryVersionsOf } from "../features/discharge/discharge.repo.js";
export { activeMedOrdersLocked } from "../features/discharge/gate-pass.repo.js";
export { cancel as cancelOtBooking } from "../features/ot-booking/ot-booking.repo.js";
// The summary-signing path needs to know a recorded end stands in for the advice.
export { recordedEndNeedsSummary, liveRecordId } from "../features/stay-ends/stay-end.repo.js";
