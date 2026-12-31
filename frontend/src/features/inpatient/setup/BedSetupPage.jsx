// Bed setup (slice 17, W12; Wards and beds -> Bed setup): every ward with its beds, class and state (inactive beds too),
// proposals waiting for approval marked beside the current values, and the six proposals: add a ward, rename it, deactivate
// or reactivate it, add beds, change a bed's class, deactivate or reactivate a bed. The admission desk proposes; the medical
// superintendent approves on the Approvals screen. Nothing here changes a ward or bed directly. A change that the bed's
// state does not allow (occupied, reserved, being cleaned) is not offered; the server checks again when it is approved.
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { SETUP_UNIT_KIND_LABELS } from "@his/shared/contracts/inpatient-setup";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { INPATIENT_PERMISSIONS } from "../permissions.js";
import { bedStateWords, setupRefusalText } from "../words.js";
import { BedSetupDialog } from "./BedSetupDialogs.jsx";
import { PendingCard, WaitingBadge } from "./PendingBadge.jsx";
import { useSetupWards } from "./setup.queries.js";

const BED_STATE_COLOR = Object.freeze({ VACANT_CLEAN: "green", RESERVED: "blue", OCCUPIED: "red", VACANT_DIRTY: "orange", CLEANING: "yellow", BLOCKED: "gray" });

export function BedSetupPage() {
  const { can } = useAuth();
  const propose = can(INPATIENT_PERMISSIONS.bedSetupPropose, { hospitalWide: true });
  const query = useSetupWards();
  const [dialog, setDialog] = useState(null);
  const [sent, setSent] = useState(false);
  const data = query.data;
  const pendingFor = (id) => (data?.pending ?? []).some((p) => p.objectId === id);
  const open = (d) => {
    setSent(false);
    setDialog(d);
  };
  return (
    <Stack maw={1100}>
      <PageHeader
        title="Bed setup"
        action={
          propose ? (
            <Button onClick={() => open({ kind: "WARD_CREATE" })}>Add a ward</Button>
          ) : null
        }
      >
        <Text size="sm" c="dimmed">
          The wards and beds of the hospital. Every change is asked for here and decided by the medical superintendent on the Approvals screen; nothing changes before that. A bed can be changed only while it is vacant or blocked.
        </Text>
      </PageHeader>
      {sent && (
        <Alert color="green" role="status" withCloseButton closeButtonLabel="Close" onClose={() => setSent(false)} title="Sent for approval">
          The change is waiting for the medical superintendent. It shows here as Waiting for approval.
        </Alert>
      )}
      {query.error && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{setupRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {data && <PendingCard pending={data.pending} />}
      {data && data.wards.length === 0 && <Text c="dimmed">There are no wards yet.</Text>}
      {data?.wards.map((w) => (
        <Card key={w.id} withBorder aria-label={w.name}>
          <Group justify="space-between" align="flex-start" mb="xs">
            <Group gap="xs">
              <Title order={4}>{w.name}</Title>
              <Text size="sm" c="dimmed">
                {w.code}, {SETUP_UNIT_KIND_LABELS[w.kind] ?? w.kind}
                {w.department ? `, ${w.department.name}` : ""}
              </Text>
              {!w.active && (
                <Badge color="gray" variant="filled">
                  Inactive
                </Badge>
              )}
              {(pendingFor(w.id) || w.pendingCount > 0) && <WaitingBadge />}
            </Group>
            {propose && (
              <Group gap="xs">
                <Button size="xs" variant="default" onClick={() => open({ kind: "WARD_RENAME", target: w })}>
                  Rename
                </Button>
                {w.active && (
                  <Button size="xs" variant="default" onClick={() => open({ kind: "BEDS_ADD", ward: w })}>
                    Add beds
                  </Button>
                )}
                {w.active ? (
                  <Button size="xs" variant="default" color="red" disabled={!w.canDeactivate} title={w.canDeactivate ? undefined : "Deactivate every bed of the ward first"} onClick={() => open({ kind: "WARD_SET_ACTIVE", target: w, active: false })}>
                    Deactivate ward
                  </Button>
                ) : (
                  <Button size="xs" variant="default" onClick={() => open({ kind: "WARD_SET_ACTIVE", target: w, active: true })}>
                    Reactivate ward
                  </Button>
                )}
              </Group>
            )}
          </Group>
          {w.active && !w.canDeactivate && propose && (
            <Text size="xs" c="dimmed" mb="xs">
              To deactivate the ward, deactivate every bed of the ward first.
            </Text>
          )}
          {w.beds.length === 0 ? (
            <Text size="sm" c="dimmed">
              This ward has no beds.
            </Text>
          ) : (
            <Table withTableBorder verticalSpacing={4} aria-label={`Beds of ${w.name}`}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Bed</Table.Th>
                  <Table.Th>Class</Table.Th>
                  <Table.Th>State</Table.Th>
                  <Table.Th>In use</Table.Th>
                  {propose && <Table.Th>Change</Table.Th>}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {w.beds.map((b) => {
                  const waiting = pendingFor(b.id);
                  return (
                    <Table.Tr key={b.id}>
                      <Table.Td>
                        <Text fw={600} size="sm">
                          {b.code}
                        </Text>
                      </Table.Td>
                      <Table.Td>{b.className}</Table.Td>
                      <Table.Td>
                        <Badge color={BED_STATE_COLOR[b.state] ?? "gray"} variant="light">
                          {bedStateWords(b.state)}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        {b.active ? (
                          "Active"
                        ) : (
                          <Badge color="gray" variant="filled">
                            Inactive
                          </Badge>
                        )}{" "}
                        {waiting && <WaitingBadge />}
                      </Table.Td>
                      {propose && (
                        <Table.Td>
                          <Group gap={6}>
                            {b.canChangeClass && !waiting && (
                              <Button size="compact-xs" variant="default" aria-label={`Change the class of bed ${b.code}`} onClick={() => open({ kind: "BED_CLASS_CHANGE", target: b })}>
                                Change class
                              </Button>
                            )}
                            {b.canDeactivate && !waiting && (
                              <Button size="compact-xs" variant="default" color="red" aria-label={`Deactivate bed ${b.code}`} onClick={() => open({ kind: "BED_SET_ACTIVE", target: b, active: false })}>
                                Deactivate
                              </Button>
                            )}
                            {b.canReactivate && !waiting && (
                              <Button size="compact-xs" variant="default" aria-label={`Reactivate bed ${b.code}`} onClick={() => open({ kind: "BED_SET_ACTIVE", target: b, active: true })}>
                                Reactivate
                              </Button>
                            )}
                          </Group>
                        </Table.Td>
                      )}
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          )}
        </Card>
      ))}
      {dialog && (
        <BedSetupDialog
          key={`${dialog.kind}-${dialog.target?.id ?? dialog.ward?.id ?? "new"}`}
          {...dialog}
          departments={data?.departments ?? []}
          classes={data?.classes ?? []}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setSent(true);
          }}
        />
      )}
    </Stack>
  );
}
