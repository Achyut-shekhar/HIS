// What the billing head reads before deciding a room class or deposit rule change (inpatient.money_setup): old against
// new in rupees, and always the note that live admissions follow the new rule from approval while earlier waivers stay.
// Values equal to the current ones can be approved as they are (a provisional rule becomes approved).
import { Alert, Text } from "@mantine/core";
import { MONEY_SETUP_REVIEW_NOTE } from "@his/shared/contracts/inpatient-setup";
import { DiffTable } from "../../../shared/masters/parts.jsx";
import { formatRupees } from "../../../shared/rupees.js";
import { RULE_STATUS_WORDS } from "../words.js";
import { SetupReviewFrame, readSetupDetail } from "./SetupReviewFrame.jsx";

const rupees = (paise) => (Number.isSafeInteger(paise) && paise >= 0 ? formatRupees(paise) : "-");
const serviceWords = (s) => (s ? `${s.name} (${s.code})` : "-");

export function MoneySetupReview({ request, detail }) {
  const review = readSetupDetail(detail);
  const c = review.change;
  const b = review.before;
  const a = review.annotation;
  const decided = request.status !== "PENDING";
  if (!c || (c.op !== "CLASS_UPDATE" && c.op !== "DEPOSIT_RULE")) {
    return (
      <Text size="sm" role="status">
        The request could not be read.
      </Text>
    );
  }
  let rows;
  let asIs;
  if (c.op === "CLASS_UPDATE") {
    // The new service is named by the server when it can; otherwise it is the same one or "another".
    const after = a.service ?? a.after?.service ?? (b?.service && b.service.id === c.serviceId ? b.service : null);
    rows = [
      { label: "Class name", before: b?.name, after: c.name },
      { label: "Room service", before: serviceWords(b?.service), after: after ? serviceWords(after) : "Another room service" },
    ];
    asIs = b !== null && b.name === c.name && b.service?.id === c.serviceId;
  } else {
    rows = [
      ...(b?.status ? [{ label: "Rule", before: RULE_STATUS_WORDS[b.status] ?? b.status, after: "Approved" }] : []),
      { label: "Minimum deposit", before: rupees(b?.minimumPaise), after: rupees(c.minimumPaise) },
      { label: "Low-balance line", before: rupees(b?.lowBalancePaise), after: rupees(c.lowBalancePaise) },
    ];
    asIs = b !== null && b.minimumPaise === c.minimumPaise && b.lowBalancePaise === c.lowBalancePaise;
  }
  return (
    <SetupReviewFrame request={request} review={review}>
      <DiffTable rows={rows} label="Room class change" beforeHeader={decided ? "Current" : "Before"} afterHeader={decided ? "Requested" : "After"} />
      {!decided && asIs && (
        <Alert color="blue" role="note">
          These are the values as they are now. You can approve them as they are
          {c.op === "DEPOSIT_RULE" && b?.status === "PROVISIONAL" ? ": the rule then stops being provisional and is approved" : ""}.
        </Alert>
      )}
      <Alert color="gray" role="note">
        {a.reviewNote ?? MONEY_SETUP_REVIEW_NOTE}
      </Alert>
    </SetupReviewFrame>
  );
}
