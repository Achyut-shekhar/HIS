// What the billing head reads before deciding a discount (the detail of GET
// /approvals/:id for billing.discount): the patient, the visit, the line, its
// amount, the discount, what the patient will pay, the reason and the note.
// Who proposed it is in the page header. Approving is refused (409) if the
// line was paid or changed meanwhile; the server re-checks.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { Money } from "../../../shared/Money.jsx";
import { formatDay } from "../../../shared/when.js";
import { discountReasonWords } from "../words.js";
import { Fact } from "./Fact.jsx";

export function DiscountReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const detail = answer?.discount ?? {};
  const left = Number.isSafeInteger(answer?.payablePaise) ? answer.payablePaise : null;
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Patient">
            {detail.patient?.fullName}
            {detail.patient?.uhid ? ` (UHID ${formatUhid(detail.patient.uhid)})` : ""}
          </Fact>
          <Fact label="Visit">
            {detail.visit?.visitNo ? `${detail.visit.visitNo}, ` : ""}
            {formatDay(detail.visit?.serviceDate)}
          </Fact>
          <Fact label="Line">{detail.charge?.name}</Fact>
          <Fact label="Amount of the line">
            <Money paise={detail.charge?.amountPaise} />
          </Fact>
          <Fact label="Discount">
            <Money paise={detail.amountPaise} fw={700} />
          </Fact>
          {left !== null && (
            <Fact label="The patient would pay">
              <Money paise={left} fw={700} />
            </Fact>
          )}
          <Fact label="Reason">{discountReasonWords(detail.reason?.code)}</Fact>
          {detail.note && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Note:
              </Text>{" "}
              {detail.note}
            </Text>
          )}
        </Stack>
      </Paper>
      {!decided && (
        <Text size="xs" c="dimmed">
          Approving lowers what the cashier collects for this line. It is refused if the line has been paid since.
        </Text>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          {{
            paid: "The line has been paid since this was proposed. Reject it.",
            reversed: "The line's charge has been reversed since this was proposed. Reject it.",
          }[answer.stale] ?? "The line has been cancelled since this was proposed. Reject it."}
        </Alert>
      )}
    </Stack>
  );
}
