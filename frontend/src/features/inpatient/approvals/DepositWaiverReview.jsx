// What the billing head reads before deciding a deposit waiver (the detail of GET /approvals/:id for
// inpatient.deposit_waiver): the patient, the admission, the bed class and its minimum, what has been deposited, how
// much is short (the waiver covers the shortfall at the time of approval) and the admission desk's reason. Approving
// lets the bed be allotted without that deposit; it asks for the password as the other kinds do (the approvals screen
// does that). The server works out the shortfall again when approving; a deposit taken meanwhile makes it smaller.
// The detail is the payload (shared depositWaiverPayload), read leniently.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { Money } from "../../../shared/Money.jsx";

function Fact({ label, children }) {
  return (
    <Stack gap={0}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm" component="div">
        {children}
      </Text>
    </Stack>
  );
}

const STALE_WORDS = Object.freeze({
  admission_changed: "The admission has changed since this was asked (it ended or moved on). Reject this request; the desk can ask again if it is still needed.",
  deposit_met: "The deposit has been met since this was asked, so there is nothing left to waive. Reject this request.",
});

export function DepositWaiverReview({ request, detail }) {
  const decided = request.status !== "PENDING";
  const p = detail?.payload ?? detail ?? {};
  if (!p.admissionNo) {
    return (
      <Alert color="gray" role="status">
        The request could not be read.
      </Alert>
    );
  }
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={8}>
          <Fact label="Patient">
            {p.patient?.fullName}
            {p.patient?.uhid ? ` (UHID ${formatUhid(p.patient.uhid)})` : ""}
          </Fact>
          <Fact label="Admission">{p.admissionNo}</Fact>
          <Fact label="Bed class">{p.className}</Fact>
          <Fact label="Deposit asked for this bed class">
            <Money paise={p.minimumPaise} />
          </Fact>
          <Fact label="Deposited so far">
            <Money paise={p.depositedPaise} />
          </Fact>
          <Fact label="Short by (the amount to be waived)">
            <Money paise={p.shortByPaise} fw={700} />
          </Fact>
          <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
            <Text span fw={600}>
              Reason:
            </Text>{" "}
            {p.reason}
          </Text>
        </Stack>
      </Paper>
      {!decided && detail?.stale && (
        <Alert color="red" role="alert">
          {STALE_WORDS[detail.stale] ?? "This request can no longer be approved. Reject it."}
        </Alert>
      )}
      {!decided && (
        <Alert color="gray" role="note">
          Approving waives the shortfall, so the admission desk can allot a bed without it. If the cashier takes some of the deposit before you decide, the
          waiver covers only what is still short.
        </Alert>
      )}
    </Stack>
  );
}
