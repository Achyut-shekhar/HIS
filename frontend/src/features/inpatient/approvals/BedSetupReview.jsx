// What the medical superintendent reads before deciding a bed setup change (inpatient.bed_setup): one table, old against
// new, for the six operations. The warnings (outdated, blocked, exists) come from the server's annotation.
import { Text } from "@mantine/core";
import { BED_CLASS_LABELS } from "@his/shared/inpatient-rules";
import { SETUP_UNIT_KIND_LABELS } from "@his/shared/contracts/inpatient-setup";
import { DiffTable } from "../../../shared/masters/parts.jsx";
import { bedStateWords } from "../words.js";
import { SetupReviewFrame, readSetupDetail } from "./SetupReviewFrame.jsx";

const activeWords = (v) => (v === true ? "Active" : v === false ? "Inactive" : "-");
const classWords = (code, name) => name ?? BED_CLASS_LABELS[code] ?? code ?? "-";

function rowsFor(review) {
  const c = review.change;
  const b = review.before;
  const a = review.annotation;
  switch (c?.op) {
    case "WARD_CREATE":
      return {
        showBefore: false,
        rows: [
          { label: "Ward code", after: c.code },
          { label: "Ward name", after: c.name },
          { label: "Kind", after: SETUP_UNIT_KIND_LABELS[c.kind] ?? c.kind },
          { label: "Department", after: a.departmentName ?? a.after?.departmentName ?? "-" },
        ],
      };
    case "WARD_RENAME":
      return { showBefore: true, rows: [{ label: "Ward name", before: b?.name, after: c.name }] };
    case "WARD_SET_ACTIVE":
      return {
        showBefore: true,
        rows: [
          { label: "Ward", before: activeWords(b?.active), after: activeWords(c.active) },
          ...(typeof b?.activeBeds === "number" ? [{ label: "Beds still active", before: String(b.activeBeds), after: c.active ? String(b.activeBeds) : "0 needed" }] : []),
        ],
      };
    case "BEDS_ADD":
      return {
        showBefore: false,
        rows: [
          { label: "Ward", after: [a.unitName ?? a.after?.unitName, a.unitCode ?? a.after?.unitCode].filter(Boolean).join(" ") || "-" },
          { label: "Bed class", after: classWords(c.bedClass) },
          { label: `Beds (${c.codes.length})`, after: c.codes.join(", ") },
        ],
      };
    case "BED_CLASS_CHANGE":
      return {
        showBefore: true,
        rows: [
          { label: "Bed class", before: classWords(b?.bedClass, b?.className), after: classWords(c.bedClass) },
          { label: "State now", before: b?.state ? bedStateWords(b.state) : "-", after: b?.state ? bedStateWords(b.state) : "-" },
        ],
      };
    case "BED_SET_ACTIVE":
      return {
        showBefore: true,
        rows: [
          { label: "Bed", before: activeWords(b?.active), after: activeWords(c.active) },
          { label: "State now", before: b?.state ? bedStateWords(b.state) : "-", after: b?.state ? bedStateWords(b.state) : "-" },
        ],
      };
    default:
      return null;
  }
}

export function BedSetupReview({ request, detail }) {
  const review = readSetupDetail(detail);
  const table = review.change ? rowsFor(review) : null;
  if (!table) {
    return (
      <Text size="sm" role="status">
        The request could not be read.
      </Text>
    );
  }
  return (
    <SetupReviewFrame request={request} review={review}>
      <DiffTable rows={table.rows} showBefore={table.showBefore} label="Bed setup change" afterHeader={table.showBefore ? (request.status === "PENDING" ? "After" : "Requested") : "Proposed"} beforeHeader={request.status === "PENDING" ? "Before" : "Current"} />
    </SetupReviewFrame>
  );
}

