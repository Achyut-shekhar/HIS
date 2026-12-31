// Pharmacy > Medicine orders (slice 20, M5): the inpatient medicine orders a pharmacist verifies. Tabs: To verify (STAT first,
// then oldest), Second checks (high-alert medicines verified once, waiting for a different pharmacist) and Rejected today.
// Each row shows the patient (name, UHID, age, sex, ward and bed), the allergies, the order, its checks and the reasons the
// doctor gave to override them, and the patient's other active orders. Verify moves an order on; a high-alert medicine goes
// to Second checks instead (HIGH ALERT). Reject needs a reason. Read again every 60 seconds.
import { useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, Paper, Stack, Tabs, Text } from "@mantine/core";
import { Link } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { PHARMACY_PERMISSIONS } from "../permissions.js";
import { useAuth } from "../../platform/auth/index.js";
import { medicationRefusalText, medOrderStatusWords, ORDER_TAB_EMPTY, ORDER_TAB_WORDS, severityWords } from "../words.js";
import { MEDICATION_POLL_MS, useMedicineOrders, useVerifyOrder } from "./medication.queries.js";
import { allergyLine, hasAllergy, itemTitle, orderSentence, patientAgeSex, uhidText, wardBed } from "./order-words.js";
import { RejectOrderDialog } from "./RejectOrderDialog.jsx";

const TABS = Object.freeze(["verify", "second-check", "rejected"]);

function Fact({ label, children }) {
  return (
    <Text size="sm" component="div">
      <Text span fw={600}>
        {label}:
      </Text>{" "}
      {children}
    </Text>
  );
}

/** The check results and the reasons given to override them. */
export function ChecksList({ checks }) {
  if (!checks) return null;
  const { allergy, dose, interactions = [], interactionSet } = checks;
  return (
    <Stack gap={2} aria-label="Checks">
      <Text size="sm">
        {allergy?.result === "MATCH" ? (
          <>
            <Badge color="red" variant="filled" mr={6}>
              Allergy match
            </Badge>
            {(allergy.substances ?? []).join(", ")}
            {allergy.overrideReason ? ` (doctor's reason: ${allergy.overrideReason})` : ""}
          </>
        ) : (
          "No allergy match."
        )}
      </Text>
      <Text size="sm">
        {dose?.result === "OUT_OF_RANGE" ? (
          <>
            <Badge color="orange" variant="filled" mr={6}>
              Dose out of range
            </Badge>
            {dose.dailyDose !== null && dose.dailyDose !== undefined ? `Daily dose ${dose.dailyDose} ${dose.rule?.unit ?? ""}` : ""}
            {dose.rule ? `, allowed ${dose.rule.minSingle} to ${dose.rule.maxSingle} per dose and up to ${dose.rule.maxDaily} per day` : ""}
            {dose.overrideReason ? ` (doctor's reason: ${dose.overrideReason})` : ""}
          </>
        ) : dose?.result === "NO_RULE" ? (
          "No dose rule for this medicine: check the dose yourself."
        ) : (
          "Dose is within the rule."
        )}
      </Text>
      {interactions.length === 0 ? (
        <Text size="sm">No interaction with the other active orders.</Text>
      ) : (
        interactions.map((i) => (
          <Text size="sm" key={`${i.otherOrderId}-${i.interactionId}`}>
            <Badge color={i.severity === "MAJOR" ? "red" : "yellow"} variant="filled" mr={6}>
              {severityWords(i.severity)} interaction
            </Badge>
            with {i.otherItemName}: {i.advice}
            {i.overrideReason ? ` (doctor's reason: ${i.overrideReason})` : ""}
          </Text>
        ))
      )}
      {interactionSet?.provisional && (
        <Text size="xs" c="dimmed">
          Interactions come from the provisional interaction list, which the pharmacy committee has not yet approved: it may miss pairs.
        </Text>
      )}
    </Stack>
  );
}

function OrderCard({ tab, row, canVerify }) {
  const { order, patient, ipNo, ward, bed, allergies, otherActiveOrders = [] } = row;
  const verify = useVerifyOrder(order.id);
  const [rejecting, setRejecting] = useState(false);
  const [sentForCheck, setSentForCheck] = useState(false);
  const highAlert = order.item?.highAlert === true;
  const v = order.verification ?? {};

  return (
    <Paper withBorder p="sm" aria-label={`Order of ${patient.fullName}`}>
      <Stack gap={6}>
        <Group justify="space-between" align="flex-start">
          <div>
            <Text fw={700}>{patient.fullName}</Text>
            <Text size="xs" c="dimmed">
              UHID <span className="his-mono">{uhidText(patient)}</span>, {patientAgeSex(patient)}
              {ipNo ? `, IP no. ${ipNo}` : ""}, {wardBed(ward, bed)}
            </Text>
          </div>
          <Group gap={6}>
            {order.frequency === "STAT" && <Badge color="red">STAT</Badge>}
            {highAlert && (
              <Badge color="red" variant="filled">
                HIGH ALERT
              </Badge>
            )}
            <Badge variant="light">{medOrderStatusWords(order.status)}</Badge>
          </Group>
        </Group>
        <Text size="sm" c={hasAllergy(allergies) || allergies?.reviewed === false ? "red" : undefined} fw={hasAllergy(allergies) ? 600 : undefined}>
          Allergies: {allergyLine(allergies)}
        </Text>
        <Text fw={600}>{itemTitle(order.item)}</Text>
        <Text size="sm">{orderSentence(order)}</Text>
        {order.instructions && <Fact label="Instructions">{order.instructions}</Fact>}
        <Text size="xs" c="dimmed">
          Ordered by {order.orderedBy?.fullName} at {formatInstant(order.orderedAt)}
        </Text>
        <ChecksList checks={order.checks} />
        {otherActiveOrders.length > 0 && (
          <div aria-label="Other active orders">
            <Text size="sm" fw={600}>
              Other active orders
            </Text>
            {otherActiveOrders.map((o) => (
              <Text size="sm" key={o.orderId}>
                {o.itemName}: {o.dose} {o.doseUnit ? String(o.doseUnit).toLowerCase() : ""}, {o.route}, {o.frequency}
              </Text>
            ))}
          </div>
        )}
        {tab === "second-check" && (
          <Text size="sm">
            First checked by {v.verifiedBy?.fullName ?? "a pharmacist"}
            {v.verifiedAt ? ` at ${formatInstant(v.verifiedAt)}` : ""}.
          </Text>
        )}
        {tab === "rejected" && (
          <Text size="sm">
            Rejected by {v.rejectedBy?.fullName ?? "a pharmacist"}
            {v.rejectedAt ? ` at ${formatInstant(v.rejectedAt)}` : ""}: {v.rejectionReason}
          </Text>
        )}
        {verify.isError && (
          <Alert color="red" role="alert">
            {medicationRefusalText(verify.error)}
          </Alert>
        )}
        {sentForCheck && (
          <Alert color="blue" role="status">
            High-alert medicine: sent for a second check by a different pharmacist (see Second checks).
          </Alert>
        )}
        {tab === "verify" && row.youCanVerify !== false && canVerify && (
          <Group>
            <Button
              loading={verify.isPending}
              aria-label={`Verify order of ${patient.fullName}`}
              onClick={() => verify.mutate({ version: order.version }, { onSuccess: (r) => setSentForCheck(Boolean(r?.approvalId) || r?.order?.status === "AWAITING_SECOND_CHECK") })}
            >
              Verify
            </Button>
            <Button variant="default" color="red" aria-label={`Reject order of ${patient.fullName}`} onClick={() => setRejecting(true)}>
              Reject
            </Button>
            {highAlert && (
              <Text size="xs" c="dimmed">
                High alert: a different pharmacist must do the second check.
              </Text>
            )}
          </Group>
        )}
        {tab === "second-check" &&
          (row.youCanSecondCheck && row.approvalId ? (
            <Group>
              <Button component={Link} to={`/approvals/${row.approvalId}`} aria-label={`Open second check of ${patient.fullName}`}>
                Open second check
              </Button>
            </Group>
          ) : (
            <Text size="sm" c="dimmed">
              Waiting for a different pharmacist to do the second check.
            </Text>
          ))}
      </Stack>
      <RejectOrderDialog row={rejecting ? row : null} onClose={() => setRejecting(false)} />
    </Paper>
  );
}

export function MedicineOrdersPage() {
  const { can } = useAuth();
  const canVerify = can(PHARMACY_PERMISSIONS.medicationVerify, { hospitalWide: true });
  const [tab, setTab] = useState("verify");
  const list = useMedicineOrders(tab);
  const rows = list.data?.rows ?? [];
  return (
    <Stack maw={1000}>
      <PageHeader
        title="Medicine orders"
        action={
          <Button variant="default" loading={list.isFetching && !list.isLoading} onClick={() => list.refetch()}>
            Refresh
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          Inpatient medicine orders to verify, STAT first and then oldest first. A high-alert medicine needs a second check by a different pharmacist. The list updates every{" "}
          {MEDICATION_POLL_MS / 1000} seconds.
        </Text>
      </PageHeader>
      <Tabs value={tab} onChange={(t) => t && setTab(t)} keepMounted={false}>
        <Tabs.List>
          {TABS.map((t) => (
            <Tabs.Tab key={t} value={t}>
              {ORDER_TAB_WORDS[t]}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {TABS.map((t) => (
          <Tabs.Panel key={t} value={t} pt="sm">
            {t === tab && (
              <Stack gap="sm">
                {list.isLoading && (
                  <Center mt="xl">
                    <Loader />
                  </Center>
                )}
                {list.isError && !list.data && (
                  <Alert color="red" role="alert">
                    <Group justify="space-between">
                      <Text size="sm">{describeError(list.error).message}</Text>
                      <Button size="xs" onClick={() => list.refetch()}>
                        Try again
                      </Button>
                    </Group>
                  </Alert>
                )}
                {list.isSuccess && rows.length === 0 && (
                  <Alert color="gray" role="status">
                    {ORDER_TAB_EMPTY[t]}
                  </Alert>
                )}
                {rows.map((r) => (
                  <OrderCard key={r.order.id} tab={t} row={r} canVerify={canVerify} />
                ))}
              </Stack>
            )}
          </Tabs.Panel>
        ))}
      </Tabs>
    </Stack>
  );
}
