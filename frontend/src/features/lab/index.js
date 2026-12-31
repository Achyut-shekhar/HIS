// The laboratory feature (slice 11): sample collection with labels, receiving,
// the worklist and result entry, release and amend, reports, critical values,
// and the doctor's Lab results card. Other features and the app reach it only
// through this file. It imports nothing from OPD: the OPD pages show its card
// and OPD's order form reads its own duplicate-test warning.
export { LAB_PERMISSIONS, labRoutes } from "./routes.jsx";
export { labKeys } from "./lab.keys.js";
export { useCriticalOverdueCount } from "./lab.queries.js";
export { LabResultsCard } from "./results/LabResultsCard.jsx";
