// What the second pharmacist reads before deciding the check of a high-alert medicine (the detail of GET /approvals/:id for
// pharmacy.high_alert_check): the patient, ward and bed, the allergies, the order, its checks, who verified it first and the
// doctor's reasons. Approving verifies the order (it can then be dispensed); rejecting rejects it, and the doctor sees the
// reason on the Medicines tab. The same pharmacist who verified it first cannot approve (the server and the database refuse).
// The detail is the payload (and the order's own answer), read leniently: a field that is not there is left out.
import { Alert, Badge, Group, Paper, Stack, Text } from "@mantine/core";
import { formatInstant } from "../../../shared/when.js";
import { ChecksList } from "./MedicineOrdersPage.jsx";
import { allergyLine, hasAllergy, itemTitle, orderSentence, patientAgeSex, uhidText, wardBed } from "./order-words.js";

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
  order_state_changed: "The order has changed since the first check (it was stopped or changed). It can no longer be approved: reject this request.",
  order_stopped: "The order was stopped after the first check. It can no longer be approved: reject this request.",
  order_changed: "The order was changed after the first check. It can no longer be approved: reject this request.",
  not_in_ward: "The patient is no longer in the ward. It can no longer be approved: reject this request.",
});

export function HighAlertCheckReview({ request, detail }) {
  const decided = request.status !== "PENDING";
  const p = detail?.payload ?? detail ?? {};
  const order = p.order ?? p;
  if (!order?.item && !p.itemName) {
    return (
      <Alert color="gray" role="status">
        The request could not be read.
      </Alert>
    );
  }
  const item = order.item ?? { name: p.itemName };
  const patient = p.patient ?? order.patient ?? {};
  const firstBy = p.firstCheckedBy ?? p.verifiedBy ?? order.verification?.verifiedBy;
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={8}>
          <Group gap="xs">
            <Text fw={700}>{patient.fullName}</Text>
            <Badge color="red" variant="filled">
              HIGH ALERT
            </Badge>
          </Group>
          <Fact label="Patient">
            {patient.uhid ? `UHID ${uhidText(patient)}` : ""}
            {patientAgeSex(patient) ? `, ${patientAgeSex(patient)}` : ""}
            {p.ipNo ? `, IP no. ${p.ipNo}` : ""}
            {`, ${wardBed(p.ward, p.bed)}`}
          </Fact>
          <Fact label="Allergies">
            <Text span c={hasAllergy(p.allergies) ? "red" : undefined} fw={hasAllergy(p.allergies) ? 600 : undefined}>
              {allergyLine(p.allergies)}
            </Text>
          </Fact>
          <Fact label="Medicine">{itemTitle(item)}</Fact>
          <Fact label="Order">{order.dose !== undefined ? orderSentence(order) : ""}</Fact>
          {order.instructions && <Fact label="Instructions">{order.instructions}</Fact>}
          <Fact label="Ordered by">
            {order.orderedBy?.fullName ?? p.orderedBy?.fullName ?? ""}
            {order.orderedAt ? ` at ${formatInstant(order.orderedAt)}` : ""}
          </Fact>
          <Fact label="First checked by">
            {firstBy?.fullName ?? ""}
            {(p.firstCheckedAt ?? order.verification?.verifiedAt) ? ` at ${formatInstant(p.firstCheckedAt ?? order.verification.verifiedAt)}` : ""}
          </Fact>
          <ChecksList checks={order.checks ?? p.checks} />
        </Stack>
      </Paper>
      {!decided && detail?.stale && (
        <Alert color="red" role="alert">
          {STALE_WORDS[detail.stale] ?? "This request can no longer be approved. Reject it."}
        </Alert>
      )}
      {!decided && (
        <Alert color="gray" role="note">
          Check the patient, the medicine, the dose, the route and how often. Approving verifies the order so the ward can be given the medicine. You cannot approve
          an order you verified yourself.
        </Alert>
      )}
    </Stack>
  );
}
