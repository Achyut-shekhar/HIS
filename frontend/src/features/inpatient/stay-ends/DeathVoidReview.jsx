// What the approver reads before deciding a death recorded in error (the detail of GET /approvals/:id for inpatient.death_void): the patient,
// the time of death, who recorded it and the reason it is said to be wrong. Approving voids the death record: the Deceased mark goes, and the
// bed and orders are NOT brought back by it (the record says what the server does). The approver is never the one who proposed it, and the
// approvals screen asks for the password (the kind needs a fresh sign-in). Read leniently: the detail is the payload.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { formatInstant } from "../../../shared/when.js";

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
  body_left: "The body has left the ward since this was asked, so the death can no longer be voided here. Reject this request.",
  already_voided: "This death has been voided already. Reject this request.",
});

export function DeathVoidReview({ request, detail }) {
  const decided = request.status !== "PENDING";
  const p = detail?.payload ?? detail ?? {};
  if (!p.timeOfDeath && !p.reason) {
    return (
      <Alert color="gray" role="status">
        The request could not be read.
      </Alert>
    );
  }
  // The server's detail (death.kind.js describe) names the IP number admissionNo and a person { id, name }.
  const recorder = p.recordedBy?.name ?? p.recordedBy?.fullName ?? null;
  const ipNo = p.admissionNo ?? p.ipNo ?? null;
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={8}>
          <Fact label="Patient">
            {p.patient?.fullName}
            {p.patient?.uhid ? ` (UHID ${formatUhid(p.patient.uhid)})` : ""}
            {ipNo ? `, IP number ${ipNo}` : ""}
          </Fact>
          <Fact label="Time of death recorded">{p.timeOfDeath ? formatInstant(p.timeOfDeath) : ""}</Fact>
          <Fact label="Recorded by">{recorder ?? ""}{p.recordedAt ? ` on ${formatInstant(p.recordedAt)}` : ""}</Fact>
          <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
            <Text span fw={600}>
              Reason it was recorded in error:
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
          Approving says the death was recorded in error: the death record is voided and the patient is no longer marked Deceased. Check the patient and the time of death carefully before you approve.
        </Alert>
      )}
    </Stack>
  );
}
