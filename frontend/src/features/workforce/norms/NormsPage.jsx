// Staffing norms (/workforce/staffing-norms; slice 30, Hospital HR 3): for a unit or department, the target staff per shift: patients per staff and the
// least staff, and the number it asks for today (the larger of the least staff and the active beds divided by patients per staff, rounded up). A change
// adds a row from a date; the history is kept. People who may set it see Set a norm; the others read.
import { useState } from "react";
import { Alert, Button, Card, Center, Group, Loader, NativeSelect, Stack, Table, Text, Title } from "@mantine/core";
import { hospitalDate } from "@his/shared/dates";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useRosterScopes, useStaffingNorms } from "../rosters/rosters.queries.js";
import { shiftWords } from "../words.js";
import { SetNormDialog } from "./SetNormDialog.jsx";

const scopeKey = (s) => `${s.kind}:${s.id}`;
const ratio = (n) => (n.patientsPerStaff === null ? "No ratio" : `1 per ${n.patientsPerStaff} ${n.patientsPerStaff === 1 ? "bed" : "beds"}`);

export function NormsPage() {
  const scopesQuery = useRosterScopes();
  const [chosen, setChosen] = useState(null);
  const [dialog, setDialog] = useState(false);
  const [notice, setNotice] = useState(null);
  const scopes = scopesQuery.data?.scopes ?? [];
  const scope = scopes.find((s) => scopeKey(s) === chosen) ?? scopes[0] ?? null;
  const today = hospitalDate();
  const normsQuery = useStaffingNorms(scope ? { kind: scope.kind, id: scope.id } : null, today);
  const data = normsQuery.data;
  return (
    <Stack maw={1000}>
      <PageHeader title="Staffing norms">
        <Text size="sm" c="dimmed">
          How many staff each shift needs. A roster shows every shift below this target, and publishing asks for a note on each.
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
          There is no unit or department whose norms you can see.
        </Text>
      )}
      {scope && (
        <NativeSelect
          label="Unit or department"
          maw={380}
          value={scopeKey(scope)}
          onChange={(e) => {
            setChosen(e.currentTarget.value);
            setNotice(null);
          }}
          data={scopes.map((s) => ({ value: scopeKey(s), label: `${s.kind === "UNIT" ? "Unit" : "Department"}: ${s.name}` }))}
        />
      )}
      {notice && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      {normsQuery.error && !data && (
        <Alert color="red" role="alert">
          {describeError(normsQuery.error).message}
        </Alert>
      )}
      {scope && normsQuery.isPending && !normsQuery.error && <Loader size="sm" />}
      {data && (
        <>
          <Card withBorder aria-label="Norms in force">
            <Stack gap="sm">
              <Group justify="space-between">
                <Title order={3} size="h4">
                  In force today
                </Title>
                {data.youCan.set && (
                  <Button variant="default" size="xs" onClick={() => setDialog(true)}>
                    Set a norm
                  </Button>
                )}
              </Group>
              {data.activeBeds !== null && data.activeBeds !== undefined && (
                <Text size="sm">
                  Active beds: {data.activeBeds}
                </Text>
              )}
              {data.norms.length === 0 ? (
                <Text size="sm" c="dimmed" role="status">
                  No norm is set, so rosters of this {scope.kind === "UNIT" ? "unit" : "department"} are not checked against a target.
                </Text>
              ) : (
                <Table aria-label="Norms">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Shift</Table.Th>
                      <Table.Th>Patients per staff</Table.Th>
                      <Table.Th>Least staff</Table.Th>
                      <Table.Th>Staff needed today</Table.Th>
                      <Table.Th>From</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {data.norms.map((n) => (
                      <Table.Tr key={n.id} data-shift={n.shift}>
                        <Table.Td>{shiftWords(n.shift)}</Table.Td>
                        <Table.Td>{ratio(n)}</Table.Td>
                        <Table.Td>{n.minimumStaff}</Table.Td>
                        <Table.Td fw={700}>{n.required}</Table.Td>
                        <Table.Td>{formatDay(n.validFrom)}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}
            </Stack>
          </Card>
          {data.history.length > 0 && (
            <Card withBorder aria-label="History">
              <Stack gap="sm">
                <Title order={3} size="h4">
                  History
                </Title>
                <Table aria-label="Norm history">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>From</Table.Th>
                      <Table.Th>Shift</Table.Th>
                      <Table.Th>Patients per staff</Table.Th>
                      <Table.Th>Least staff</Table.Th>
                      <Table.Th>Set by</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {data.history.map((n) => (
                      <Table.Tr key={n.id}>
                        <Table.Td>{formatDay(n.validFrom)}</Table.Td>
                        <Table.Td>{shiftWords(n.shift)}</Table.Td>
                        <Table.Td>{ratio(n)}</Table.Td>
                        <Table.Td>{n.minimumStaff}</Table.Td>
                        <Table.Td>{n.setByName ?? ""}</Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Stack>
            </Card>
          )}
        </>
      )}
      {dialog && data && (
        <SetNormDialog
          scope={data.scope}
          onClose={() => setDialog(false)}
          onDone={() => {
            setDialog(false);
            setNotice("The norm was saved. It applies from the date you chose, and the old one stays in the history.");
          }}
        />
      )}
    </Stack>
  );
}
