// The radiology feature (slice 12): the machine calendar and booking, machines and
// downtime, today's studies, reporting and the report editor, and the doctor's
// Imaging card. Other features and the app reach it only through this file. It
// imports nothing from OPD or the laboratory: the OPD pages show its card, OPD's
// order form reads its contrast check, and the laboratory's Critical values page
// lists its critical entries next to the lab's.
export { RADIOLOGY_PERMISSIONS, radiologyRoutes } from "./routes.jsx";
export { radiologyKeys } from "./radiology.keys.js";
export {
  useAcknowledgeRadiologyCritical,
  useContrastCheck,
  useMayReadRadiologyCritical,
  useRadiologyCriticalList,
  useRadiologyOverdueCount,
  useRecordRadiologyCommunication,
} from "./radiology.queries.js";
export { ImagingCard } from "./imaging/ImagingCard.jsx";
export { contrastWords, radiologyRefusalText, sourceWords } from "./words.js";
