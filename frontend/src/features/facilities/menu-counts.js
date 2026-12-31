// The numbers on the Facilities menu entries (spec E2b, E4, E7), read every 60 seconds and passively (they must not keep an idle session alive). A count is read
// only while the place that shows it is in the menu; the server answers 0 for what the caller may not see.
import { useCounts } from "./requests/requests.queries.js";
import { useUpkeepCounts } from "./upkeep/upkeep.queries.js";

const REQUEST_PLACES = ["maintenanceRequests", "criticalMaintenance", "myWork", "signOff"];
const UPKEEP_PLACES = ["pmDue", "contractsEnding", "breakdowns"];
// Slice 33: each builder adds its imports, its place list and its hook below, in its own marked spot. The place ids are fixed (see navigation.js):
//   cleaning builder: cleaningRounds (late rounds + rounds waiting for inspection, from GET /facilities/cleaning/counts) — import useCleaningCounts from ./cleaning/cleaning.queries.js
//   waste builder: wasteHandover (waste entries over 48 hours, from GET /facilities/waste/counts) — import useWasteCounts from ./waste/waste.queries.js
//   licences builder: licenceAlerts (openAlerts) and myCompliance (mine), from GET /facilities/compliance/counts — import useComplianceCounts from ./compliance/compliance.queries.js
// --- cleaning builder: imports and place list go here
import { useCleaningCounts } from "./cleaning/cleaning.queries.js";

const CLEANING_PLACES = ["cleaningRounds"];
import { useWasteCounts } from "./waste/waste.queries.js";
const WASTE_PLACES = ["wasteHandover"];
// --- licences builder: imports and place list go here
import { useComplianceCounts } from "./compliance/compliance.queries.js";
const COMPLIANCE_PLACES = ["licenceAlerts", "myCompliance"];

/** shown: the set of place ids in the menu. Returns { [placeId]: count } for the Facilities places. */
export function useFacilitiesMenuCounts(shown) {
  const requests = useCounts({ enabled: REQUEST_PLACES.some((id) => shown.has(id)) });
  const upkeep = useUpkeepCounts({ enabled: UPKEEP_PLACES.some((id) => shown.has(id)) });
  const r = requests.data;
  const u = upkeep.data;
  const cleaning = useCleaningCounts({ enabled: CLEANING_PLACES.some((id) => shown.has(id)) });
  const c = cleaning.data;
  const waste = useWasteCounts({ enabled: WASTE_PLACES.some((id) => shown.has(id)) });
  const compliance = useComplianceCounts({ enabled: COMPLIANCE_PLACES.some((id) => shown.has(id)) });
  const complianceData = compliance.data;
  return {
    maintenanceRequests: r?.escalated ?? 0,
    criticalMaintenance: r?.criticalEscalated ?? 0,
    myWork: r?.myWork ?? 0,
    signOff: r?.toSignOff ?? 0,
    pmDue: (u?.pmDue ?? 0) + (u?.calibrationDue ?? 0),
    contractsEnding: u?.contractsEnding ?? 0,
    breakdowns: u?.openBreakdowns ?? 0,
    cleaningRounds: (c?.lateRounds ?? 0) + (c?.toInspect ?? 0),
    wasteHandover: waste.data?.over48 ?? 0,
    licenceAlerts: complianceData?.openAlerts ?? 0,
    myCompliance: complianceData?.mine ?? 0,
  };
}
