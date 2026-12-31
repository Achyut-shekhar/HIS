// Not billed (/billing/not-billed, GET /billing/not-billed?from=&to=; billing.not_billed.read): what should have been charged and was not.
// Three tabs: work done with no charge, work done after its charge was reversed, and charge exceptions waiting too long. Each row links to the
// visit's bill, the inpatient bill or the exception queue by id; a row names no patient. The last nightly check (02:00) is shown above the
// tabs. The page is read when opened and when the dates change (reading it writes an access event), with a button to read it again.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Group, Loader, Center, Stack, Table, Tabs, Text } from "@mantine/core";
import { NOT_BILLED_TABS } from "@his/shared/billing-control-rules";
import { NOT_BILLED_ROWS_MAX } from "@his/shared/contracts/billing-controls";
import { addDays, hospitalDate, isDateOnly } from "@his/shared/dates";
import { JOB_RUN_STATUS_LABELS } from "@his/shared/contracts/census";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { DateRange } from "../adjustments/DateRange.jsx";
import { useNotBilled } from "./not-billed.queries.js";
import { linkFor, notBilledRefusalText, NOT_BILLED_TAB_HELP, sourceWords, tabWords } from "./words.js";

const MAX_DAYS = 93;
// Badge colours (theme.test.js reads literals from a const map in the file).
const CHECK_COLOUR = { SUCCEEDED: "green", NEEDS_REVIEW: "orange", FAILED: "red" };

/** True when both are dates, from <= to and at most 93 days. */
const validDates = (from, to) => isDateOnly(from) && isDateOnly(to) && from <= to && addDays(from, MAX_DAYS - 1) >= to;

function LastCheck({ check }) {
  if (!check) {
    return (
      <Text size="sm" c="dimmed" role="status">
        The nightly check has not run yet.
      </Text>
    );
  }
  const counts = NOT_BILLED_TABS.map((t) => `${tabWords(t)}: ${check.counts[t] ?? 0}`).join(", ");
  return (
    <Group gap="xs" role="status" aria-label="Last nightly check">
      <Text size="sm">Last nightly check, for {formatDay(check.runDate)} (ran {formatInstant(check.ranAt)}):</Text>
      <Badge color={CHECK_COLOUR[check.status] ?? "gray"} variant="light">
        {JOB_RUN_STATUS_LABELS[check.status] ?? "Unknown"}
      </Badge>
      <Text size="sm" c="dimmed">
        {counts}
      </Text>
    </Group>
  );
}

function Rows({ tab, rows, truncated }) {
  if (rows.length === 0) {
    return (
      <Text c="dimmed" mt="sm" role="status">
        Nothing in this list for these dates.
      </Text>
    );
  }
  const exceptions = tab === "EXCEPTION_WAITING";
  return (
    <Stack gap="xs" mt="sm">
      <Text size="sm" c="dimmed">
        {NOT_BILLED_TAB_HELP[tab]}
      </Text>
      <Table striped aria-label={tabWords(tab)}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{exceptions ? "Waiting since" : "Done on"}</Table.Th>
            <Table.Th>Work</Table.Th>
            <Table.Th>What</Table.Th>
            <Table.Th>Department</Table.Th>
            {exceptions && <Table.Th ta="right">Days waiting</Table.Th>}
            <Table.Th aria-label="Open" />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r) => {
            const link = linkFor(r.link);
            return (
              <Table.Tr key={r.id}>
                <Table.Td>{formatDay(r.doneOn)}</Table.Td>
                <Table.Td>{sourceWords(r.sourceType)}</Table.Td>
                <Table.Td>{r.description}</Table.Td>
                <Table.Td>{r.department?.name ?? "-"}</Table.Td>
                {exceptions && <Table.Td ta="right">{r.ageDays ?? "-"}</Table.Td>}
                <Table.Td>
                  <Anchor component={Link} to={link.to} size="sm" aria-label={`${link.label}: ${sourceWords(r.sourceType)} of ${formatDay(r.doneOn)}`}>
                    {link.label}
                  </Anchor>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
      {truncated && (
        <Text size="sm" c="orange.8" role="status">
          Only the oldest {NOT_BILLED_ROWS_MAX} are listed. Choose fewer days to see the rest.
        </Text>
      )}
    </Stack>
  );
}

export function NotBilledPage() {
  const [from, setFrom] = useState(() => addDays(hospitalDate(), -6));
  const [to, setTo] = useState(() => hospitalDate());
  const [tab, setTab] = useState(NOT_BILLED_TABS[0]);
  const valid = validDates(from, to);
  const query = useNotBilled({ from, to, enabled: valid });
  const data = query.data;
  return (
    <Stack maw={1200}>
      <PageHeader title="Not billed">
        <Text size="sm" c="dimmed">
          Work that should have been charged and was not, for the dates you choose (up to {MAX_DAYS} days). A check also runs every night at 02:00.
        </Text>
      </PageHeader>
      <DateRange from={from} to={to} onFrom={setFrom} onTo={setTo}>
        <Button variant="default" mt={25} disabled={!valid} loading={query.isFetching && !query.isPending} onClick={() => query.refetch()}>
          Read again
        </Button>
      </DateRange>
      {isDateOnly(from) && isDateOnly(to) && from <= to && !valid && (
        <Text size="sm" c="red.8" role="alert">
          Choose at most {MAX_DAYS} days.
        </Text>
      )}
      {valid && query.isPending && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {query.isError && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{notBilledRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {valid && data && (
        <>
          <LastCheck check={data.lastCheck} />
          <Tabs value={tab} onChange={(v) => setTab(v ?? NOT_BILLED_TABS[0])} keepMounted={false}>
            <Tabs.List>
              {NOT_BILLED_TABS.map((t) => (
                <Tabs.Tab key={t} value={t} rightSection={<Badge color={data.counts[t] > 0 ? "orange" : "gray"} variant="light">{data.counts[t]}</Badge>}>
                  {tabWords(t)}
                </Tabs.Tab>
              ))}
            </Tabs.List>
            {NOT_BILLED_TABS.map((t) => (
              <Tabs.Panel key={t} value={t}>
                <Rows tab={t} rows={data.tabs[t]} truncated={data.truncated[t]} />
              </Tabs.Panel>
            ))}
          </Tabs>
        </>
      )}
    </Stack>
  );
}
