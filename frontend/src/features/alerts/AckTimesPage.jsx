// Acknowledgement times (/alerts/ack-times, alerts.read_all): per kind of alert, how many were raised, how many were acknowledged and at which level, the median and
// 90th-percentile minutes from the alert being raised to its acknowledgement, how many are still open and how many the source settled. Up to 92 days. Printable.
// The range goes in the body of a POST; nothing typed goes in an address.
import { useState } from "react";
import { Alert, Button, Group, Stack, Table, Text, TextInput } from "@mantine/core";
import { addDays, hospitalDate } from "@his/shared/dates";
import { ackTimesRequest } from "@his/shared/contracts/alerts";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../shared/print.jsx";
import { formatDay } from "../../shared/when.js";
import { AckTimesSlip } from "./AckTimesSlip.jsx";
import { useAckTimes } from "./alerts.queries.js";
import { QueryState } from "./parts.jsx";

const minutes = (m) => (m === null ? "None" : `${m} min`);
const HEAD = ["Kind", "Raised", "Acknowledged", "By level", "Median", "90th percentile", "Still open", "Settled by the source", "Cancelled"];
const levelsText = (r) => r.acknowledgedByLevel.map((l) => `Level ${l.level}: ${l.count}`).join(", ") || "None";

export function AckTimesPage() {
  const today = hospitalDate();
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const parsed = ackTimesRequest.safeParse({ from: from.trim(), to: to.trim() });
  const query = useAckTimes(parsed.success ? parsed.data : null);
  const { printing, print } = usePrint();
  const data = query.data;
  const cells = (data?.rows ?? []).map((r) => [r.kindLabel, r.raised, r.acknowledged, levelsText(r), minutes(r.medianMinutes), minutes(r.p90Minutes), r.stillOpen, r.settledBySource, r.cancelled]);
  return (
    <Stack maw={1300}>
      <PageHeader title="Acknowledgement times">
        <Text size="sm" c="dimmed">
          How quickly alerts were acknowledged, counted from the moment each was raised. Choose up to 92 days, by the day the alert was raised.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <TextInput label="From" name="from" placeholder="YYYY-MM-DD" w={140} value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput label="To" name="to" placeholder="YYYY-MM-DD" w={140} value={to} onChange={(e) => setTo(e.currentTarget.value)} />
        <Button variant="default" disabled={!data} onClick={() => print("ack-times")}>
          Print
        </Button>
      </Group>
      {!parsed.success && (
        <Alert color="red" role="alert">
          {parsed.error.issues[0]?.message}
        </Alert>
      )}
      <QueryState query={query} what="the report" />
      {data && (
        <Table withTableBorder aria-label="Acknowledgement times">
          <Table.Thead>
            <Table.Tr>
              {HEAD.map((h) => (
                <Table.Th key={h}>{h}</Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {cells.map((r) => (
              <Table.Tr key={r[0]}>
                {r.map((c, i) => (
                  <Table.Td key={i}>{c}</Table.Td>
                ))}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {printing === "ack-times" && data && (
        <PrintRoot>
          <AckTimesSlip subtitle={`${formatDay(data.from)} to ${formatDay(data.to)}.`} head={HEAD} rows={cells} printedAt={new Date().toISOString()} />
        </PrintRoot>
      )}
    </Stack>
  );
}
