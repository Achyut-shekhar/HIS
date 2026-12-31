// What the medical superintendent reads before deciding to reopen a closed medical record (the detail of GET /approvals/:id for records.chart_reopen):
// the patient, the stay, which closure, who closed it and the officer's reason. Approving lifts the lock on the stay's records: clinical entries the
// closing refused are allowed again, the coding stays as a draft and the record must be closed again. The approver is never the one who proposed it
// and the approvals screen asks for the password (the kind needs a fresh sign-in).
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { formatInstant } from "../../../shared/when.js";
import { Fact, Stale, Unreadable, payloadOf } from "./review-bits.jsx";

const STALE_WORDS = Object.freeze({
  not_closed: "The record is not closed any more, so there is nothing to reopen. Reject this request.",
  closure_changed: "The record was closed again since this was asked. Reject this request; ask again if it is still needed.",
  record_changed: "The record changed since this was asked. Reject this request; ask again if it is still needed.",
  already_reopened: "The record has been reopened already. Reject this request.",
});

export function ChartReopenReview({ request, detail }) {
  const decided = request.status !== "PENDING";
  const p = payloadOf(detail);
  const ipNo = p.ipNo ?? p.admissionNo ?? null;
  if (!p.reason && !ipNo && !p.patient) return <Unreadable request={request} />;
  const closedBy = p.closedBy?.fullName ?? p.closedBy?.name ?? null;
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={8}>
          <Fact label="Patient">
            {p.patient?.fullName}
            {p.patient?.uhid ? ` (UHID ${formatUhid(p.patient.uhid)})` : ""}
            {ipNo ? `, IP number ${ipNo}` : ""}
          </Fact>
          {p.closureNo ? <Fact label="Closure">{p.closureNo === 1 ? "First closing" : `Closing number ${p.closureNo}`}</Fact> : null}
          {p.closedAt ? (
            <Fact label="Closed">
              {formatInstant(p.closedAt)}
              {closedBy ? ` by ${closedBy}` : ""}
            </Fact>
          ) : null}
          <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
            <Text span fw={600}>
              Reason for reopening:
            </Text>{" "}
            {p.reason}
          </Text>
        </Stack>
      </Paper>
      <Stale detail={detail} words={STALE_WORDS} decided={decided} />
      {!decided && (
        <Alert color="gray" role="note">
          Approving reopens the record: the lock on the stay is lifted so the missing entries can be made, and the record is closed again afterwards. The coding stays as a draft. Check the reason carefully before you approve.
        </Alert>
      )}
    </Stack>
  );
}
