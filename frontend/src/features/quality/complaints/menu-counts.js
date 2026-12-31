// The numbers on the complaint menu entries (slice 35): Complaints (and a head of department's "My department's complaints") = the open complaints in the caller's
// scope, overdue ones included (the Overdue tab shows which). The server answers null for a caller who reads none. One read every 60 seconds, passively.
import { useComplaintCounts } from "./complaints.queries.js";

/** enabled: the caller may read complaints (read, or handle for a head of department) and the menu is not forced. Returns { [placeId]: count }. */
export function useComplaintMenuCounts({ enabled }) {
  const counts = useComplaintCounts({ enabled });
  const open = counts.data?.open ?? 0;
  return { complaints: open, myDepartmentComplaints: open };
}
