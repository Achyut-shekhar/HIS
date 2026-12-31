// The Lab results card of a visit (slice 11, L8), on the consultation page and
// the visit page: each ordered lab test with its status in words, and a
// released result's values, units, ranges, flags and Delta. A doctor never sees
// an unverified value; a critical value verified by the lab but not yet released
// is shown on its own, marked so. The critical banner has Acknowledge for the
// ordering doctor. Print report prints the patient's copy of a released report.
//
// - Who sees it: users holding lab.report.read (the doctor, lab roles and the
//   medical superintendent) or lab.status.read (the OPD nurse: status words
//   only). Anyone else gets no card and no request.
// - The card is read once per screen (the server logs an access); Reload reads it again.
// - Nothing is shown when the visit has no lab test.
import { Alert, Badge, Button, Card, Group, Loader, Stack, Text, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { describeError } from "../../../shared/errors.js";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useAcknowledgeCritical, useVisitLabResults } from "../lab.queries.js";
import { LAB_PERMISSIONS } from "../permissions.js";
import { ReportSheet } from "../print/ReportSheet.jsx";
import { ReportTable } from "../report/ReportTable.jsx";
import { flagWords, labRefusalText, labStatusWords, rejectReasonWords } from "../words.js";

const HW = Object.freeze({ hospitalWide: true });

// Mantine colours of the status words (a const map in this file: the contrast test reads it).
const LAB_STATUS_COLOR = Object.freeze({
  WAITING_FOR_PAYMENT: "orange",
  WAITING_FOR_COLLECTION: "gray",
  COLLECTED: "blue",
  IN_THE_LAB: "blue",
  SAMPLE_REJECTED: "red",
  RESULT_READY: "green",
  AMENDED: "violet",
  CANCELLED: "red",
});

function CriticalBanner({ test }) {
  const ack = useAcknowledgeCritical(test.critical.id);
  const { critical } = test;
  const pending = test.criticalPending;
  const row = (test.released?.parameters ?? []).find((p) => p.flag === "CRITICAL_LOW" || p.flag === "CRITICAL_HIGH");
  const what = pending
    ? `${pending.parameter} ${pending.value} (${flagWords(pending.flag).toLowerCase()})`
    : row
      ? [row.name, row.value, row.unit, `(${flagWords(row.flag).toLowerCase()})`].filter(Boolean).join(" ")
      : "a critical value";
  return (
    <Alert color="red" role="alert" title={`Critical value: ${test.name}`}>
      <Stack gap="xs">
        <Text size="sm">
          {what}
          {pending ? ". Verified by the lab, not yet released." : "."}
          {critical.status === "overdue" ? " The lab has not been able to tell anyone yet: it is overdue." : ""}
        </Text>
        {critical.acknowledgeable && (
          <Group>
            <Button size="xs" color="red" loading={ack.isPending} onClick={() => ack.mutate()}>
              Acknowledge
            </Button>
            <Text size="xs" c="dimmed">
              Records you by name as the doctor who was told.
            </Text>
          </Group>
        )}
        {ack.isError && <Text size="sm" c="red" role="alert">{labRefusalText(ack.error)}</Text>}
      </Stack>
    </Alert>
  );
}

function TestRow({ test, onPrint }) {
  const released = test.released;
  const banner = test.critical && test.critical.status !== "closed" ? <CriticalBanner test={test} /> : null;
  return (
    <Stack gap="xs" role="listitem" aria-label={test.name}>
      <Group justify="space-between" wrap="wrap" align="flex-start">
        <Text fw={600}>{test.name}</Text>
        <Group gap="xs">
          <Badge variant="light" color={LAB_STATUS_COLOR[test.status] ?? "gray"}>
            {labStatusWords(test)}
          </Badge>
          {released && (
            <Button size="xs" variant="light" leftSection={<IconPrinter size={14} aria-hidden="true" />} onClick={() => onPrint(test.orderItemId)}>
              Print report
            </Button>
          )}
        </Group>
      </Group>
      {test.status === "SAMPLE_REJECTED" && test.sampleRejectedReason && (
        <Text size="xs" c="dimmed">
          The sample was {rejectReasonWords(test.sampleRejectedReason)}. It will be collected again.
        </Text>
      )}
      {banner}
      {!released && test.criticalPending && (!test.critical || test.critical.status === "closed") && (
        <Alert color="red" role="alert" title={`Critical value: ${test.name}`}>
          {test.criticalPending.parameter} {test.criticalPending.value} ({flagWords(test.criticalPending.flag).toLowerCase()}). Verified by the lab, not yet released.
        </Alert>
      )}
      {released && (
        <Stack gap={4}>
          {released.amended && (
            <Alert color="violet" variant="light" role="status">
              Amended (version {released.versionNo}): {released.amendReason}. Earlier versions stay on record.
            </Alert>
          )}
          <ReportTable parameters={released.parameters ?? []} label={`Results of ${test.name}`} />
          <Text size="xs" c="dimmed">
            Released {formatInstant(released.releasedAt)} by {released.releasedBy?.fullName}. Sample {released.sampleNo}.
            {released.provisional ? ` ${released.provisionalLine}.` : ""}
          </Text>
        </Stack>
      )}
    </Stack>
  );
}

/** visitId: the OPD visit's id (the lab calls it encounterId). */
export function LabResultsCard({ visitId }) {
  const { can } = useAuth();
  const allowed = can(LAB_PERMISSIONS.reportRead, HW) || can(LAB_PERMISSIONS.statusRead, HW);
  const query = useVisitLabResults(visitId, { enabled: allowed });
  const { printing, print } = usePrint();
  if (!allowed) return null;
  const tests = query.data?.tests ?? [];
  if (query.isSuccess && tests.length === 0) return null;
  const printed = tests.find((t) => printing === `report-${t.orderItemId}`);
  return (
    <Card withBorder aria-label="Lab results">
      <Stack gap="md">
        <Group justify="space-between">
          <Title order={4} component="h3">
            Lab results
          </Title>
          <Button size="xs" variant="subtle" loading={query.isFetching && !query.isLoading} onClick={() => query.refetch()}>
            Reload
          </Button>
        </Group>
        {query.isLoading && (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="sm" c="dimmed">
              Reading lab results...
            </Text>
          </Group>
        )}
        {query.isError && !query.data && (
          <Alert color="red" role="alert">
            <Group justify="space-between">
              <Text size="sm">{describeError(query.error).message}</Text>
              <Button size="xs" onClick={() => query.refetch()}>
                Try again
              </Button>
            </Group>
          </Alert>
        )}
        {tests.length > 0 && (
          <Stack gap="lg" role="list" aria-label="Lab tests">
            {tests.map((t) => (
              <TestRow key={t.orderItemId} test={t} onPrint={(id) => print(`report-${id}`)} />
            ))}
          </Stack>
        )}
      </Stack>
      {printed?.released && (
        <PrintRoot>
          <ReportSheet report={printed.released} />
        </PrintRoot>
      )}
    </Card>
  );
}
