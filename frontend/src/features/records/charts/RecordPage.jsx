// One medical record (/records/charts/:admissionId; E10): the stay's header, Completeness (owners, Accept as missing, the manual ticks), Coding,
// Close (with what stops it), Propose reopen on a closed record, the history of closures and reopenings, Changed after closure, the read-only
// chart, and the retention after closing. Every button shows only when the server's youCan flags allow it. Only medico-legal as a flag: the
// restricted medico-legal record is never shown here.
import { useCallback, useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, List, Loader, Modal, Stack, Table, Text, Textarea, Title } from "@mantine/core";
import {
  ACCEPT_REASON_MAX,
  ACCEPT_REASON_MIN,
  CHART_STATUS_LABELS,
  END_KIND_LABELS,
  RETENTION_CLASS_LABELS,
  closeChartRequest,
  reopenProposalRequest,
} from "@his/shared/contracts/records";
import { formatUhid } from "@his/shared/uhid";
import { Link, useParams } from "react-router";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { CodingPanel } from "./CodingPanel.jsx";
import { CompletenessPanel } from "./CompletenessPanel.jsx";
import { useCloseChart, useProposeReopen, useRecord } from "./charts.queries.js";
import { recordsRefusalText, refusalList } from "./words.js";

const CHARTS = Object.freeze({ label: "Charts", to: "/records/charts" });
const REPORT_KIND = Object.freeze({ LAB_REPORT: "Lab report", RADIOLOGY_REPORT: "Radiology report" });

function Line({ label, children }) {
  return (
    <Group gap="xs" align="baseline" wrap="nowrap">
      <Text size="sm" c="dimmed" w={170} style={{ flexShrink: 0 }}>
        {label}
      </Text>
      <Text size="sm" component="div">
        {children}
      </Text>
    </Group>
  );
}

function ReopenDialog({ chart, onClose, onSent }) {
  const propose = useProposeReopen(chart.admissionId);
  const attempt = useAttemptKey();
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    if (propose.isPending) return;
    const parsed = reopenProposalRequest.safeParse({ reason, version: chart.chart.version });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    propose.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); onSent(); } });
  }
  return (
    <Modal opened onClose={onClose} title="Propose reopening this record">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Text size="sm">The medical superintendent decides. The record stays closed until then.</Text>
          <Textarea
            label="Why should the record be reopened"
            description={`At least ${ACCEPT_REASON_MIN} characters`}
            autosize
            minRows={3}
            maxLength={ACCEPT_REASON_MAX}
            value={reason}
            error={error}
            data-autofocus
            onChange={(e) => {
              setReason(e.currentTarget.value);
              setError(null);
              propose.reset();
            }}
          />
          {propose.error && (
            <Alert color="red" role="alert">
              {recordsRefusalText(propose.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={propose.isPending}>
              Send for approval
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function ClosePanel({ chart, codingDirty }) {
  const close = useCloseChart(chart.admissionId);
  const [confirming, setConfirming] = useState(false);
  const blockers = chart.blockers;
  const serverBlockers = [...refusalList(close.error, "blockers"), ...refusalList(close.error, "problems")];
  const stopped = blockers.length > 0 || codingDirty;
  return (
    <Card component="section" withBorder aria-label="Close the record">
      <Stack>
        <Title order={3}>Close the record</Title>
        {blockers.length > 0 && (
          <Alert color="orange" variant="light" title="The record cannot be closed yet">
            <List size="sm">
              {blockers.map((b) => (
                <List.Item key={b.code}>{b.text}</List.Item>
              ))}
            </List>
          </Alert>
        )}
        {codingDirty && (
          <Text size="sm" c="dimmed">
            Save the coding first: the record is closed with the coding as saved.
          </Text>
        )}
        {close.error && (
          <Alert color="red" role="alert">
            <Text size="sm">{recordsRefusalText(close.error)}</Text>
            {serverBlockers.length > 0 && (
              <List size="sm">
                {serverBlockers.map((b) => (
                  <List.Item key={b.code}>{b.text}</List.Item>
                ))}
              </List>
            )}
          </Alert>
        )}
        {chart.youCan.close && (
          <Group>
            <Button disabled={stopped} onClick={() => { close.reset(); setConfirming(true); }}>
              Close the record
            </Button>
          </Group>
        )}
      </Stack>
      {confirming && (
        <Modal opened onClose={() => setConfirming(false)} title="Close this record?">
          <Stack>
            <Text size="sm">
              Once closed, the record&apos;s clinical parts, coding and ticks cannot change until it is reopened with the medical superintendent&apos;s approval. Its retention
              period starts.
            </Text>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button
                loading={close.isPending}
                onClick={() => {
                  const parsed = closeChartRequest.safeParse({ version: chart.chart.version });
                  if (parsed.success) close.mutate({ body: parsed.data }, { onSettled: () => setConfirming(false) });
                }}
              >
                Close the record
              </Button>
            </Group>
          </Stack>
        </Modal>
      )}
    </Card>
  );
}

function Retention({ chart }) {
  const c = chart.chart;
  return (
    <Card component="section" withBorder aria-label="Retention">
      <Stack gap="xs">
        <Title order={3}>Retention</Title>
        <Line label="Retention class">{c.retentionClass ? RETENTION_CLASS_LABELS[c.retentionClass] : "Not set"}</Line>
        <Line label="Keep until">{c.retentionHold ? "Held: no end date" : c.retainUntil ? formatDay(c.retainUntil) : "Not set"}</Line>
      </Stack>
    </Card>
  );
}

function History({ chart }) {
  if (chart.history.length === 0) return null;
  return (
    <Card component="section" withBorder aria-label="History">
      <Stack gap="xs">
        <Title order={3}>History</Title>
        {chart.history.map((h) => (
          <Text size="sm" key={`${h.kind}-${h.closureNo}-${h.at}`}>
            {h.kind === "CLOSED" ? "Closed" : "Reopened"} on {formatInstant(h.at)} by {h.by.fullName} (closure {h.closureNo})
            {h.reason ? `: ${h.reason}` : ""}
          </Text>
        ))}
      </Stack>
    </Card>
  );
}

function Changed({ chart }) {
  if (chart.changedAfterClosure.length === 0) return null;
  return (
    <Card component="section" withBorder aria-label="Changed after closure">
      <Stack gap="xs">
        <Title order={3}>Changed after closure</Title>
        <Text size="sm" c="dimmed">
          These reports were released or amended after the record was closed. The record is not reopened by them.
        </Text>
        <Table aria-label="Changes after closure">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Report</Table.Th>
              <Table.Th>Version</Table.Th>
              <Table.Th>Changed</Table.Th>
              <Table.Th>By</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {chart.changedAfterClosure.map((c) => (
              <Table.Tr key={`${c.kind}-${c.reportId}-${c.versionNo}`}>
                <Table.Td>
                  {REPORT_KIND[c.kind]}: {c.test}
                </Table.Td>
                <Table.Td>{c.versionNo}</Table.Td>
                <Table.Td>{formatInstant(c.changedAt)}</Table.Td>
                <Table.Td>{c.by.fullName}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Stack>
    </Card>
  );
}

function RecordBody({ chart }) {
  const [codingDirty, setCodingDirty] = useState(false);
  const onDirty = useCallback((d) => setCodingDirty(d), []);
  const [reopening, setReopening] = useState(false);
  const [sent, setSent] = useState(false);
  const c = chart.chart;
  const closed = c.status === "CLOSED";
  const { can } = useAuth();
  const mayClose = can("records.chart.close", { hospitalWide: true });
  const p = chart.patient;
  return (
    <Stack maw={1100}>
      <PageHeader title="Medical record" parents={[CHARTS]} current={`${chart.ipNo}`}>
        <Text size="sm" c="dimmed">
          {p.fullName}, {chart.ipNo}
        </Text>
      </PageHeader>
      <Card component="section" withBorder aria-label="Stay">
        <Stack gap="xs">
          <Group justify="space-between" align="flex-start">
            <Stack gap={0}>
              <Title order={2} size="h3">
                {p.fullName}
              </Title>
              <Text size="sm" c="dimmed">
                {[p.ageText, p.sex].filter(Boolean).join(", ")} · UHID {formatUhid(p.uhid)} · IP number {chart.ipNo}
              </Text>
            </Stack>
            <Group gap="xs" aria-label="Flags">
              <Badge variant="light" color={closed ? "green" : "gray"}>
                {CHART_STATUS_LABELS[c.status]}
              </Badge>
              {chart.overdue && (
                <Badge color="red" variant="filled">
                  Overdue
                </Badge>
              )}
              {chart.medicoLegal && (
                <Badge color="red" variant="light">
                  Medico-legal
                </Badge>
              )}
              {chart.changedAfterClosure.length > 0 && (
                <Badge color="orange" variant="light">
                  Changed after closure
                </Badge>
              )}
            </Group>
          </Group>
          <Line label="Department">{chart.department.name}</Line>
          <Line label="Consultant">{chart.consultant.fullName}</Line>
          <Line label="Ward and bed">{chart.ward ? `${chart.ward.name}${chart.bed ? `, ${chart.bed.code}` : ""}` : "Not recorded"}</Line>
          <Line label="Admitted">{formatInstant(chart.admittedAt)}</Line>
          <Line label="How it ended">
            {END_KIND_LABELS[chart.endKind]}, {formatInstant(chart.endedAt)} ({chart.daysSinceEnd} {chart.daysSinceEnd === 1 ? "day" : "days"} ago)
          </Line>
          <Line label="File received">{c.fileReceivedOn ? `${formatDay(c.fileReceivedOn)}${c.fileReceivedBy ? ` by ${c.fileReceivedBy.fullName}` : ""}` : "Not yet"}</Line>
          {chart.youCan.openChart && (
            <Anchor component={Link} to={`/inpatient/admissions/${chart.admissionId}/chart`} size="sm" aria-label="Open the chart, read only">
              Open the chart (read only)
            </Anchor>
          )}
        </Stack>
      </Card>

      {closed && (
        <Alert color="green" variant="light" role="status">
          Medical record closed on {formatInstant(c.closedAt)}
          {c.closedBy ? ` by ${c.closedBy.fullName}` : ""}.
        </Alert>
      )}
      {chart.reopenPending && (
        <Alert color="orange" variant="light" role="status" title="Reopening proposed">
          {chart.reopenPending.requestedBy.fullName} proposed reopening this record on {formatInstant(chart.reopenPending.requestedAt)}: {chart.reopenPending.reason}. It waits for the
          medical superintendent.
        </Alert>
      )}
      {sent && !chart.reopenPending && (
        <Alert color="green" variant="light" role="status">
          The proposal was sent to the medical superintendent.
        </Alert>
      )}

      <CompletenessPanel chart={chart} />
      <CodingPanel chart={chart} onDirty={onDirty} />
      {!closed &&
        (mayClose ? (
          <ClosePanel chart={chart} codingDirty={codingDirty} />
        ) : (
          <Text size="sm" c="dimmed" role="status">
            Medical records closes this record.
          </Text>
        ))}
      {closed && (
        <>
          <Retention chart={chart} />
          {chart.youCan.proposeReopen && !chart.reopenPending && (
            <Group>
              <Button variant="default" onClick={() => setReopening(true)}>
                Propose reopen
              </Button>
            </Group>
          )}
        </>
      )}
      <History chart={chart} />
      <Changed chart={chart} />
      {reopening && (
        <ReopenDialog
          chart={chart}
          onClose={() => setReopening(false)}
          onSent={() => {
            setReopening(false);
            setSent(true);
          }}
        />
      )}
    </Stack>
  );
}

export function RecordPage() {
  const { admissionId } = useParams();
  const query = useRecord(admissionId);
  if (query.error && !query.data) {
    return (
      <Stack maw={800}>
        <PageHeader title="Medical record" parents={[CHARTS]} />
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      </Stack>
    );
  }
  if (!query.data) {
    return (
      <Center mt="xl">
        <Loader />
      </Center>
    );
  }
  return <RecordBody chart={query.data.chart} />;
}
