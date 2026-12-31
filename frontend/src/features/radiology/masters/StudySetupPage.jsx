// Radiology > Study setup (slice 13): every active Radiology service with its state (Not set up, Waiting for
// approval, Provisional, Approved). A study that is not set up cannot be ordered by a doctor or booked. A
// service missing from this list is added by billing first (Propose a catalogue change).
import { useState } from "react";
import { Alert, Badge, Button, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { SETUP_STATES } from "@his/shared/contracts/masters";
import { MODALITIES } from "@his/shared/radiology-rules";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ListState, SearchLine } from "../../../shared/masters/ListBits.jsx";
import { StateBadge, WaitingBadge } from "../../../shared/masters/parts.jsx";
import { stateWords } from "../../../shared/masters/words.js";
import { useAuth } from "../../platform/auth/index.js";
import { RADIOLOGY_PERMISSIONS } from "../permissions.js";
import { modalityWords, slotWords } from "../words.js";
import { useStudySetupList } from "./masters.queries.js";

export function StudySetupPage() {
  const { can } = useAuth();
  const canPropose = can(RADIOLOGY_PERMISSIONS.masterPropose, { hospitalWide: true });
  const [q, setQ] = useState("");
  const [state, setState] = useState("");
  const [modality, setModality] = useState("");
  const query = useStudySetupList({ state, modality, q });
  const rows = (query.data?.pages ?? []).flatMap((p) => p.studies ?? []);
  return (
    <Stack maw={1100}>
      <PageHeader title="Study setup" />
      <Alert color="gray" role="note">
        A study that is not set up here cannot be ordered or booked. A study missing from this list is added by billing first (Propose a catalogue change); then set it up here, and a
        radiologist approves.
      </Alert>
      <SearchLine
        label="Study"
        onSearch={setQ}
        extra={
          <>
            <NativeSelect
              label="State"
              data={[{ value: "", label: "Every state" }, ...SETUP_STATES.map((s) => ({ value: s, label: stateWords(s) }))]}
              value={state}
              onChange={(e) => {
                const { value } = e.currentTarget;
                setState(value);
              }}
            />
            <NativeSelect
              label="Modality"
              data={[{ value: "", label: "Every modality" }, ...MODALITIES.map((m) => ({ value: m, label: modalityWords(m) }))]}
              value={modality}
              onChange={(e) => {
                const { value } = e.currentTarget;
                setModality(value);
              }}
            />
          </>
        }
      />
      <ListState query={query} rows={rows} empty="No study matches.">
        <Table withTableBorder aria-label="Imaging studies" verticalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Study</Table.Th>
              <Table.Th>State</Table.Th>
              <Table.Th>Modality</Table.Th>
              <Table.Th>Slot</Table.Th>
              <Table.Th>Contrast</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((s) => (
              <Table.Tr key={s.serviceId}>
                <Table.Td>
                  <Text size="sm" fw={600}>
                    {s.name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {s.code}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    <StateBadge state={s.state} />
                    {s.state !== "WAITING" && <WaitingBadge pending={s.pending} />}
                  </Group>
                </Table.Td>
                <Table.Td>{s.modality ? modalityWords(s.modality) : "-"}</Table.Td>
                <Table.Td>{s.slotMinutes ? slotWords(s.slotMinutes) : "-"}</Table.Td>
                <Table.Td>{s.usesContrast === null ? "-" : s.usesContrast ? "Yes" : "No"}</Table.Td>
                <Table.Td>
                  {s.state === "NOT_SET_UP" && canPropose ? (
                    <Button component={Link} to={`/radiology/study-setup/${s.serviceId}/set-up`} size="xs" aria-label={`Set up ${s.name}`}>
                      Set up
                    </Button>
                  ) : (
                    <Button component={Link} to={`/radiology/study-setup/${s.serviceId}`} size="xs" variant="light" aria-label={`Open ${s.name}`}>
                      Open
                    </Button>
                  )}
                  {s.state === "NOT_SET_UP" && (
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
