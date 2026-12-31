// Laboratory > Test setup (slice 13): every active Laboratory service with its state. A test is Not set up
// until the lab sets it up, Waiting for approval while a pathologist has the setup to decide, then
// Provisional (the ranges it was loaded with) or Approved. A test that is not set up cannot be ordered by a
// doctor. A service missing from this list is added by billing first (Propose a catalogue change).
import { useState } from "react";
import { Alert, Badge, Button, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { SETUP_STATES } from "@his/shared/contracts/masters";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ListState, SearchLine } from "../../../shared/masters/ListBits.jsx";
import { StateBadge, StatusBadge, WaitingBadge } from "../../../shared/masters/parts.jsx";
import { stateWords } from "../../../shared/masters/words.js";
import { useAuth } from "../../platform/auth/index.js";
import { LAB_PERMISSIONS } from "../permissions.js";
import { useTestSetupList } from "./masters.queries.js";
import { containerWords } from "./setup-form.js";

export function TestSetupPage() {
  const { can } = useAuth();
  const canPropose = can(LAB_PERMISSIONS.masterPropose, { hospitalWide: true });
  const [q, setQ] = useState("");
  const [state, setState] = useState("");
  const query = useTestSetupList({ state, q });
  const rows = (query.data?.pages ?? []).flatMap((p) => p.tests ?? []);
  return (
    <Stack maw={1100}>
      <PageHeader title="Test setup" />
      <Alert color="gray" role="note">
        A test that is not set up here cannot be ordered. A test missing from this list is added by billing first (Propose a catalogue change); then set it up here, and a pathologist
        approves.
      </Alert>
      <SearchLine
        label="Test"
        onSearch={setQ}
        extra={
          <NativeSelect
            label="State"
            data={[{ value: "", label: "Every state" }, ...SETUP_STATES.map((s) => ({ value: s, label: stateWords(s) }))]}
            value={state}
            onChange={(e) => {
              const { value } = e.currentTarget;
              setState(value);
            }}
          />
        }
      />
      <ListState query={query} rows={rows} empty="No test matches.">
        <Table withTableBorder aria-label="Lab tests" verticalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Test</Table.Th>
              <Table.Th>State</Table.Th>
              <Table.Th>Container</Table.Th>
              <Table.Th>Parameters</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((t) => (
              <Table.Tr key={t.serviceId}>
                <Table.Td>
                  <Text size="sm" fw={600}>
                    {t.name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t.code}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    <StateBadge state={t.state} />
                    {t.state !== "WAITING" && <WaitingBadge pending={t.pending} />}
                    {t.status && t.state === "WAITING" && <StatusBadge status={t.status} />}
                  </Group>
                </Table.Td>
                <Table.Td>{t.container ? containerWords(t.container) : "-"}</Table.Td>
                <Table.Td>{t.parameterCount ?? "-"}</Table.Td>
                <Table.Td>
                  {t.state === "NOT_SET_UP" && canPropose ? (
                    <Button component={Link} to={`/lab/test-setup/${t.serviceId}/set-up`} size="xs" aria-label={`Set up ${t.name}`}>
                      Set up
                    </Button>
                  ) : (
                    <Button component={Link} to={`/lab/test-setup/${t.serviceId}`} size="xs" variant="light" aria-label={`Open ${t.name}`}>
                      Open
                    </Button>
                  )}
                  {t.state === "NOT_SET_UP" && (
                    <Badge ml={6} color="red" variant="light">
                      Cannot be ordered
                    </Badge>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ListState>
    </Stack>
  );
}
