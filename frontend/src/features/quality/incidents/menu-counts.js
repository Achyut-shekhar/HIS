// The numbers on the incident menu entries (slice 34): Incidents = incidents to grade + investigations past their due date, Overdue incident actions = actions
// past their due date (both only for quality.incident.read: the server answers null for anyone else), and My incidents = my open work (incidents I investigate and
// open actions I own, for every login with a staff record). One read every 60 seconds, passively (it must not keep an idle session alive).
import { useIncidentCounts } from "./incidents.queries.js";

/** enabled: the login is linked to a staff record and the menu is not forced. Returns { [placeId]: count }. */
export function useIncidentMenuCounts({ enabled }) {
  const counts = useIncidentCounts({ enabled });
  const c = counts.data;
  return {
    incidents: (c?.toGrade ?? 0) + (c?.overdueInvestigations ?? 0),
    overdueIncidentActions: c?.overdueActions ?? 0,
    myIncidents: c?.myOpenWork?.total ?? 0,
  };
}
