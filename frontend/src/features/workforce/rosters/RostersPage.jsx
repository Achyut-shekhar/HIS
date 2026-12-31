// Rosters (/workforce/rosters; slice 30, Hospital HR 3): pick a unit or department, then see its weeks (this week and up to 8 ahead, and the earlier ones
// that exist). Each week has its roster (open it) or, for the people who keep the scope, Create. A unit's nurses see the published rosters of their own
// unit only (the server filters). Create makes an empty draft with one Idempotency-Key per attempt; a week that already has a roster opens it.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { addDays, hospitalDate } from "@his/shared/dates";
import { allowedWeekRange } from "@his/shared/roster-rules";
import { Link, useNavigate } from "react-router";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { rosterStatusWords, workforceRefusalText } from "../words.js";
import { useCreateRoster, useRosterScopes, useRosters } from "./rosters.queries.js";

const scopeKey = (s) => `${s.kind}:${s.id}`;
const scopeParam = (s) => (s.kind === "UNIT" ? { unitId: s.id } : { departmentId: s.id });

function mondays(first, last) {
  const out = [];
  for (let d = first; d <= last; d = addDays(d, 7)) out.push(d);
  return out;
}

function CreateButton({ scope, weekStart }) {
  const attempt = useAttemptKey();
  const navigate = useNavigate();
  const create = useCreateRoster();
  const [problem, setProblem] = useState(null);
  function go() {
    const body = { ...scopeParam(scope), weekStart };
    create.mutate(
      { body, idempotencyKey: attempt.keyFor(body) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          navigate(`/workforce/rosters/${answer.roster.id}`);
        },
        onError: (err) => {
          if (err.code === PROBLEM.ROSTER_EXISTS && typeof err.problem?.rosterId === "string") navigate(`/workforce/rosters/${err.problem.rosterId}`);
          else setProblem(workforceRefusalText(err));
        },
      },
    );
  }
  return (
    <Stack gap={4} align="flex-start">
      <Button size="xs" variant="default" loading={create.isPending} onClick={go} aria-label={`Create the roster for the week of ${formatDay(weekStart)}`}>
        Create
      </Button>
      {problem && (
        <Text size="xs" c="red" role="alert">
          {problem}
        </Text>
      )}
    </Stack>
  );
}

export function RostersPage() {
  const scopesQuery = useRosterScopes();
  const [chosen, setChosen] = useState(null);
  const scopes = scopesQuery.data?.scopes ?? [];
  const scope = scopes.find((s) => scopeKey(s) === chosen) ?? scopes[0] ?? null;
  const today = hospitalDate();
  const range = allowedWeekRange(today);
  const listQuery = useRosters(scope ? { ...scopeParam(scope), from: addDays(range.first, -84), to: addDays(range.last, 6) } : null);
  const rosters = listQuery.data?.rosters ?? [];
  const byWeek = new Map(rosters.map((r) => [r.weekStart, r]));
  const weeks = [...new Set([...mondays(range.first, range.last), ...rosters.map((r) => r.weekStart)])].sort().reverse();

  return (
    <Stack maw={1000}>
      <PageHeader title="Rosters">
        <Text size="sm" c="dimmed">
          Who works which shift, by unit or department, one week at a time. A roster can be made for this week and up to 8 weeks ahead.
        </Text>
      </PageHeader>
      {scopesQuery.error && !scopesQuery.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(scopesQuery.error).message}</Text>
            <Button size="xs" onClick={() => scopesQuery.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {scopesQuery.isPending && !scopesQuery.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {scopesQuery.data && scopes.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          There is no unit or department whose roster you can see.
        </Text>
      )}
      {scope && (
        <>
          <NativeSelect
            label="Unit or department"
            maw={380}
            value={scopeKey(scope)}
            onChange={(e) => setChosen(e.currentTarget.value)}
            data={scopes.map((s) => ({ value: scopeKey(s), label: `${s.kind === "UNIT" ? "Unit" : "Department"}: ${s.name}` }))}
          />
          <Card withBorder aria-label="Weeks">
            {listQuery.error && !listQuery.data && (
              <Alert color="red" role="alert">
                {describeError(listQuery.error).message}
              </Alert>
            )}
            {listQuery.isPending && !listQuery.error && <Loader size="sm" />}
            {listQuery.data && (
              <Table aria-label="Weeks and their rosters">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Week of</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th>Shifts</Table.Th>
                    <Table.Th>Below the target</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {weeks.map((week) => {
                    const r = byWeek.get(week);
                    return (
                      <Table.Tr key={week} data-week={week}>
                        <Table.Td>{formatDay(week)}</Table.Td>
                        {r ? (
                          <>
                            <Table.Td>
                              <Badge color={r.status === "PUBLISHED" ? "green" : "gray"} variant="light">
                                {rosterStatusWords(r.status)}
                              </Badge>
                            </Table.Td>
                            <Table.Td>{r.entryCount}</Table.Td>
                            <Table.Td>{r.shortfallCount === 0 ? "None" : `${r.shortfallCount} not acknowledged`}</Table.Td>
                            <Table.Td>
                              <Anchor component={Link} to={`/workforce/rosters/${r.id}`} size="sm" aria-label={`Open the roster for the week of ${formatDay(week)}`}>
                                Open
                              </Anchor>
                            </Table.Td>
                          </>
                        ) : (
                          <>
                            <Table.Td c="dimmed">No roster</Table.Td>
                            <Table.Td />
                            <Table.Td />
                            <Table.Td>{scope.canWrite && week >= range.first && week <= range.last && <CreateButton scope={scope} weekStart={week} />}</Table.Td>
                          </>
                        )}
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            )}
          </Card>
        </>
      )}
    </Stack>
  );
}
