// Small pieces the approvals screens share: the status badge and the
// "cannot be approved" badge from a request's blockedBy.
import { Badge } from "@mantine/core";
import { ABOVE_YOUR_LIMIT, ABOVE_YOUR_LIMIT_TEXT } from "@his/shared/billing-control-rules";

const STATUS = Object.freeze({
  PENDING: { label: "Pending", color: "yellow" },
  APPROVED: { label: "Approved", color: "green" },
  REJECTED: { label: "Rejected", color: "red" },
  WITHDRAWN: { label: "Withdrawn", color: "gray" },
});

export function StatusBadge({ status }) {
  const s = STATUS[status] ?? { label: status, color: "gray" };
  return (
    <Badge color={s.color} variant="light">
      {s.label}
    </Badge>
  );
}

const BLOCKED = Object.freeze({
  effective_date_passed: "Cannot be approved: date passed",
  target_disabled: "Cannot be approved: login disabled",
  grant_exists: "Cannot be approved: role already held",
  unit_inactive: "Cannot be approved: unit inactive",
  unit_code_taken: "Cannot be approved: already exists",
  WARD_NOT_ACTIVE: "Cannot be approved: ward not active",
  expiry_passed: "Cannot be approved: end date passed",
  last_admin: "Cannot be approved: last IT admin",
  separation_of_duties: "Cannot be approved: separation of duties",
  role_missing: "Cannot be approved: role unavailable",
  staff_exited: "Cannot be approved: staff member left",
  staff_renamed: "Cannot be approved: staff member renamed",
  registration_expired: "Cannot be approved: registration expired",
  registration_required: "Cannot be approved: registration needed",
  master_changed: "Cannot be approved: master changed",
  merge_blocked: "Cannot be approved: records clash",
  merge_stale: "Cannot be approved: records changed",
  merge_warnings_not_acknowledged: "Cannot be approved: warnings not ticked",
  order_state_changed: "Cannot be approved: order changed",
  admission_changed: "Cannot be approved: admission changed",
  deposit_met: "Cannot be approved: deposit already met",
  conflict: "Cannot be approved: already exists",
  bed_not_vacant_for_setup: "Cannot be approved: bed in use",
  WARD_HAS_ACTIVE_BEDS: "Cannot be approved: ward has active beds",
  service_not_accommodation: "Cannot be approved: not a room service",
  merge_already_reversed: "Cannot be approved: already reversed",
  payer_change_stale: "Cannot be approved: payer change no longer allowed",
  package_changed: "Cannot be approved: package changed",
  claim_close_stale: "Cannot be approved: claim changed",
  // Slice 28: above the viewer's own approval limit (the medical superintendent decides), and a concession the bill no longer allows.
  [ABOVE_YOUR_LIMIT]: ABOVE_YOUR_LIMIT_TEXT,
  concession_stale: "Cannot be approved: the bill has changed",
  limit_changed: "Cannot be approved: the limit changed since",
  // Slice 30: leave and shift swaps.
  cover_unavailable: "Cannot be approved: a cover is no longer free",
  swap_unavailable: "Cannot be approved: a shift or a person changed",
  // Slice 29: purchases, stock adjustments, rate contracts and non-formulary requests.
  rate_contract_changed: "Cannot be approved: rate contract changed",
  stock_changed: "Cannot be approved: stock moved",
  encounter_ended: "Cannot be approved: visit or admission ended",
  item_changed: "Cannot be approved: medicine changed",
});

/** A badge when the request can no longer be approved (blockedBy), else nothing. */
export function BlockedBadge({ blockedBy }) {
  if (!blockedBy) return null;
  return (
    <Badge color="red" variant="filled">
      {BLOCKED[blockedBy] ?? "Cannot be approved"}
    </Badge>
  );
}
