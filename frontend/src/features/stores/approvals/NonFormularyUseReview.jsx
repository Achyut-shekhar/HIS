// What the medical superintendent reads before deciding a request to use a medicine outside the formulary for one patient (the detail of GET /approvals/:id
// for pharmacy.non_formulary_use): the medicine, the patient (name and UHID) and whether it is a visit or an admission, the doctor's clinical reason, and
// how long approval lasts. Approving lets the medicine be prescribed or ordered for this patient until the encounter ends or 30 days pass, whichever comes
// first; the allergy, duplicate, dose and interaction checks still run. The server asks for a fresh password at the decision.
// Detail shape read (as the server sends it, slice 29 E2):
//   { use: { id, status, item: { id, code, name }, reason, encounter: { kind: "VISIT" | "ADMISSION" }, patient: { uhid, fullName },
//       requestedBy: { fullName }, requestedAt, validThrough },
//     stale: string | null }
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { NON_FORMULARY_VALID_DAYS } from "@his/shared/stores-rules";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { Fact } from "../../billing/approvals/Fact.jsx";

export function NonFormularyUseReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const u = answer?.use ?? {};
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Medicine">
            {u.item?.name} {u.item?.code ? `(${u.item.code})` : ""}
          </Fact>
          <Fact label="Patient">
            {u.patient?.fullName} {u.patient?.uhid ? `(UHID ${u.patient.uhid})` : ""}
          </Fact>
          <Fact label="For">{u.encounter?.kind === "ADMISSION" ? "An admission" : "A visit"}</Fact>
          {u.requestedBy?.fullName && (
            <Fact label="Requested by">
              {u.requestedBy.fullName}
              {u.requestedAt ? ` on ${formatInstant(u.requestedAt)}` : ""}
            </Fact>
          )}
          {u.reason && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Reason:
              </Text>{" "}
              {u.reason}
            </Text>
          )}
          {decided && u.validThrough && <Fact label="Valid through">{formatDay(u.validThrough)}</Fact>}
        </Stack>
      </Paper>
      {!decided && (
        <Alert color="gray" role="note">
          Approving lets this medicine be prescribed or ordered for this patient until the {u.encounter?.kind === "ADMISSION" ? "admission" : "visit"} ends or {NON_FORMULARY_VALID_DAYS} days pass, whichever comes first. The
          allergy, duplicate, dose and interaction checks still run.
        </Alert>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          The medicine is now in the formulary or inactive, or the {u.encounter?.kind === "ADMISSION" ? "admission" : "visit"} has ended. Reject this request.
        </Alert>
      )}
    </Stack>
  );
}
