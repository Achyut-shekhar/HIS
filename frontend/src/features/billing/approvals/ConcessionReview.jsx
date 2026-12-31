// What the approver reads before deciding an inpatient concession (the detail of GET /approvals/:id for billing.ip_concession): the patient and IP number,
// the concession, the concessions already approved on this admission (the limit counts them all: BL4), what the patient owes now and who pays what, the reason
// and note. Approving lowers only what the patient owes; the package and the payer's part do not change; a final bill already made stops being current.
// Above the billing head's limit only the medical superintendent can decide (the badge says so; the server refuses a decision above the decider's limit).
// Detail shape read (as concession.kind.js describe sends it): { concession: { amountPaise, reasonCode, reasonName, note }, admission: { ipNo, patient: { fullName, uhid },
// payerName } | null, position: { known, duePaise, payerPaysPaise, patientPaysPaise } | null, limitAmountPaise (this concession plus every one already approved: the
// approved sum is limitAmountPaise - concession.amountPaise), stale: CONCESSION_REFUSALS code | null }.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { CONCESSION_REFUSAL_TEXT } from "@his/shared/billing-control-rules";
import { formatUhid } from "@his/shared/uhid";
import { Money } from "../../../shared/Money.jsx";
import { discountReasonWords } from "../words.js";
import { Fact } from "./Fact.jsx";

export function ConcessionReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const c = answer?.concession ?? {};
  const adm = answer?.admission ?? {};
  const pos = answer?.position?.known ? answer.position : null;
  const already = Number.isSafeInteger(answer?.limitAmountPaise) && Number.isSafeInteger(c.amountPaise) ? answer.limitAmountPaise - c.amountPaise : null;
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Patient">
            {adm.patient?.fullName}
            {adm.patient?.uhid ? ` (UHID ${formatUhid(adm.patient.uhid)})` : ""}
          </Fact>
          {adm.ipNo && <Fact label="IP number">{adm.ipNo}</Fact>}
          {adm.payerName && <Fact label="Payer">{adm.payerName}</Fact>}
          <Fact label="Concession">
            <Money paise={c.amountPaise} fw={700} />
          </Fact>
          {already !== null && (
            <Fact label="Concessions already approved on this admission">
              <Money paise={already} />
            </Fact>
          )}
          {pos && (
            <>
              <Fact label="The patient owes now">
                <Money paise={pos.duePaise} />
              </Fact>
              {pos.payerPaysPaise > 0 && (
                <Fact label="The payer pays">
                  <Money paise={pos.payerPaysPaise} />
                </Fact>
              )}
              <Fact label="The patient pays">
                <Money paise={pos.patientPaysPaise} />
              </Fact>
            </>
          )}
          <Fact label="Reason">{c.reasonName ?? discountReasonWords(c.reasonCode)}</Fact>
          {c.note && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Note:
              </Text>{" "}
              {c.note}
            </Text>
          )}
        </Stack>
      </Paper>
      {!decided && (
        <Alert color="gray" role="note">
          Approving lowers what the patient owes. It does not change what the package or the payer covers. A final bill already made stops being current and is made again.
        </Alert>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          {CONCESSION_REFUSAL_TEXT[answer.stale] ?? "The admission has changed since this was proposed"}. Reject this request, and propose again if it is still needed.
        </Alert>
      )}
    </Stack>
  );
}
