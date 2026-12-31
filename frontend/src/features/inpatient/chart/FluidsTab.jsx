// The Intake and output tab of the chart (W7, W10): one fluid day (the hospital date, midnight to midnight) with its
// entries, the totals in and out and the balance, and the balances of the three days before. A nurse adds an entry; an
// entry is never edited, it is marked as entered in error with a reason and stops counting.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, NativeSelect, SegmentedControl, SimpleGrid, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { hospitalDate, isDateOnly } from "@his/shared/dates";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { ENTRY_NOTE_MAX, FLUID_ROUTE_LABELS, FLUID_ROUTES, FLUID_VOLUME_RANGE, fluidEntryRequest } from "@his/shared/contracts/ward-care";
import { fieldErrors } from "../../../shared/errors.js";
import { formatDay, formatInstant, formatTime } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { hospitalLocalNow, localToInstant } from "../times.js";
import { wardCareRefusalText } from "../words.js";
import { EnteredInErrorDialog } from "./EnteredInErrorDialog.jsx";
import { balanceWords } from "./chart-words.js";
import { issuesByField, wholeOrNull } from "./nursing-forms.js";
import { useAddFluidEntry, useFluids } from "./nursing.queries.js";

const DIRECTION_WORDS = Object.freeze({ IN: "In", OUT: "Out" });

function AddForm({ chart, onDone }) {
  const add = useAddFluidEntry(chart.admissionId);
  const attempt = useAttemptKey();
  const [fields, setFields] = useState(() => ({ observedAtText: hospitalLocalNow(), direction: "IN", route: "ORAL", volume: "", note: "" }));
  const [errors, setErrors] = useState({});
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setFields((f) => ({ ...f, [name]: value }));
  };
  const setDirection = (direction) => setFields((f) => ({ ...f, direction, route: FLUID_ROUTES[direction][0] }));

  function submit() {
    add.reset();
    const observedAt = localToInstant(fields.observedAtText);
    if (!observedAt) {
      setErrors({ observedAt: "Enter when it was measured" });
      return;
    }
    const body = { observedAt, direction: fields.direction, route: fields.route, volumeMl: wholeOrNull(fields.volume) ?? Number.NaN };
    if (fields.note.trim()) body.note = fields.note.trim();
    const parsed = fluidEntryRequest.safeParse(body);
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
      return;
    }
    setErrors({});
    add.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          onDone();
        },
      },
    );
  }

  const err = add.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const shown = { ...(err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err) : {}), ...errors };
  return (
    <Card withBorder aria-label="Add entry">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Add entry
        </Title>
        <SegmentedControl aria-label="In or out" data={[{ value: "IN", label: "In" }, { value: "OUT", label: "Out" }]} value={fields.direction} disabled={add.isPending} onChange={setDirection} />
        <Group grow align="flex-start">
          <NativeSelect label="Route" data={FLUID_ROUTES[fields.direction].map((r) => ({ value: r, label: FLUID_ROUTE_LABELS[r] }))} value={fields.route} error={shown.route} disabled={add.isPending} onChange={set("route")} />
          <TextInput label="Volume (mL)" inputMode="numeric" autoComplete="off" maxLength={4} withAsterisk description={`${FLUID_VOLUME_RANGE.min} to ${FLUID_VOLUME_RANGE.max}`} value={fields.volume} error={shown.volumeMl} disabled={add.isPending} onChange={set("volume")} />
          <TextInput type="datetime-local" label="Time measured" withAsterisk value={fields.observedAtText} error={shown.observedAt} disabled={add.isPending} onChange={set("observedAtText")} />
        </Group>
        <TextInput label="Note" maxLength={ENTRY_NOTE_MAX} value={fields.note} error={shown.note} disabled={add.isPending} onChange={set("note")} />
        {err && uncertain && (
          <Alert color="orange" title="Not sure the entry was saved" role="alert">
            The answer did not arrive. Selecting Save entry again will not save it twice.
          </Alert>
        )}
        {err && !uncertain && (
          <Alert color="red" role="alert">
            {wardCareRefusalText(err)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" disabled={add.isPending} onClick={onDone}>
            Cancel
          </Button>
          <Button loading={add.isPending} onClick={submit}>
            Save entry
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function Totals({ totals }) {
  return (
    <SimpleGrid cols={{ base: 1, sm: 3 }} aria-label="Totals">
      <Card withBorder padding="sm">
        <Text size="xs" c="dimmed">
          Total in
        </Text>
        <Text fw={700}>{totals.inMl} mL</Text>
      </Card>
      <Card withBorder padding="sm">
        <Text size="xs" c="dimmed">
          Total out
        </Text>
        <Text fw={700}>{totals.outMl} mL</Text>
      </Card>
      <Card withBorder padding="sm">
        <Text size="xs" c="dimmed">
          Balance
        </Text>
        <Text fw={700}>{balanceWords(totals.balanceMl)}</Text>
      </Card>
    </SimpleGrid>
  );
}

const struck = { textDecoration: "line-through" };

export function FluidsTab({ chart }) {
  const today = hospitalDate();
  const [date, setDate] = useState(today);
  const [adding, setAdding] = useState(false);
  const [marking, setMarking] = useState(null);
  const validDate = isDateOnly(date) && date <= today;
  const query = useFluids(chart.admissionId, validDate && date !== today ? date : null);
  const data = query.data;
  const canRecord = Boolean(chart.youCan?.recordObservations);

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end">
        <TextInput type="date" label="Day" value={date} max={today} error={validDate ? null : "Enter a day up to today"} onChange={(e) => setDate(e.currentTarget.value)} />
        {canRecord && !adding && <Button onClick={() => setAdding(true)}>Add entry</Button>}
      </Group>
      {adding && <AddForm chart={chart} onDone={() => setAdding(false)} />}
      {query.error && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{wardCareRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center>
          <Loader size="sm" />
        </Center>
      )}
      {data && (
        <>
          <Totals totals={data.totals} />
          {data.entries.length === 0 ? (
            <Text c="dimmed" role="status">
              No intake or output was recorded on {formatDay(data.date)}.
            </Text>
          ) : (
            <Table aria-label="Intake and output entries" verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Time</Table.Th>
                  <Table.Th>In or out</Table.Th>
                  <Table.Th>Route</Table.Th>
                  <Table.Th>Volume</Table.Th>
                  <Table.Th>Recorded</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.entries.map((e) => {
                  const inError = e.status === "ENTERED_IN_ERROR";
                  const style = inError ? struck : undefined;
                  return (
                    <Table.Tr key={e.id}>
                      <Table.Td style={style}>
                        {formatTime(e.observedAt)}
                        {e.late && (
                          <Badge ml={4} size="xs" color="gray" variant="light">
                            Late entry
                          </Badge>
                        )}
                        {inError && (
                          <Badge ml={4} size="xs" color="gray" variant="filled">
                            Entered in error
                          </Badge>
                        )}
                      </Table.Td>
                      <Table.Td style={style}>{DIRECTION_WORDS[e.direction]}</Table.Td>
                      <Table.Td style={style}>{FLUID_ROUTE_LABELS[e.route] ?? e.route}</Table.Td>
                      <Table.Td style={style}>{e.volumeMl} mL</Table.Td>
                      <Table.Td>
                        <Text size="xs" c="dimmed">
                          {e.recordedBy.fullName}, {formatInstant(e.recordedAt)}
                        </Text>
                        {e.note && <Text size="xs">{e.note}</Text>}
                        {inError && e.enteredInError && (
                          <Text size="xs" c="dimmed">
                            Entered in error: {e.enteredInError.reason} · {e.enteredInError.by.fullName}
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td ta="right">
                        {canRecord && !inError && (
                          <Button size="compact-xs" color="gray" variant="subtle" aria-label={`Mark the ${DIRECTION_WORDS[e.direction].toLowerCase()} entry of ${e.volumeMl} mL at ${formatTime(e.observedAt)} as entered in error`} onClick={() => setMarking(e)}>
                            Mark as entered in error
                          </Button>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          )}
          <Card withBorder aria-label="The last three days" padding="sm">
            <Stack gap={4}>
              <Text size="sm" fw={600}>
                The last three days
              </Text>
              {data.previousDays.map((d) => (
                <Group key={d.date} justify="space-between" maw={420}>
                  <Text size="sm">{formatDay(d.date)}</Text>
                  <Text size="sm">
                    In {d.inMl} mL · Out {d.outMl} mL · Balance {balanceWords(d.balanceMl)}
                  </Text>
                </Group>
              ))}
            </Stack>
          </Card>
        </>
      )}
      {marking && <EnteredInErrorDialog kind="fluid" row={marking} what="The entry" onClose={() => setMarking(null)} />}
    </Stack>
  );
}
