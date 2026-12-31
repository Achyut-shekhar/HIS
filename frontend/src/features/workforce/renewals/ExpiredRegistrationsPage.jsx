// Expired registrations (/workforce/expired-registrations): the reports of professional registrations that have expired, for the medical superintendent
// (POST /hr/renewals/alerts/search, kind REGISTRATION, threshold EXPIRED). A report waits for acknowledgement until a holder of hr.renewal.acknowledge
// acknowledges it with a note of at least 10 characters (never on the person's own registration: the server refuses, own_record). Acknowledge shows only
// where the server's youCan.acknowledge says so. The renewal itself is HR adding the new registration.
import { useState } from "react";
import { Alert, Button, Group, Modal, NativeSelect, Stack, Table, Text, Textarea } from "@mantine/core";
import { ACK_NOTE_MAX, ACK_NOTE_MIN } from "@his/shared/training-rules";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { QueryState } from "../leave/parts.jsx";
import { workforceRefusalText } from "../words.js";
import { ShowMore, StaffLink } from "./parts.jsx";
import { useAcknowledgeAlert, useRenewalAlerts } from "./renewals.queries.js";

const STATE_OPTIONS = [
  { value: "WAITING", label: "Waiting for acknowledgement" },
  { value: "ACKNOWLEDGED", label: "Acknowledged" },
  { value: "ALL", label: "All" },
];

function AcknowledgeDialog({ alert, onClose, onDone }) {
  const [note, setNote] = useState("");
  const acknowledge = useAcknowledgeAlert();
  const short = note.trim().length < ACK_NOTE_MIN;
  return (
    <Modal opened onClose={onClose} title={`Acknowledge the expired registration of ${alert.staff.fullName}`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (short || acknowledge.isPending) return;
          acknowledge.mutate({ id: alert.id, body: { note: note.trim() } }, { onSuccess: () => onDone(alert) });
        }}
      >
        <Stack>
          <Text size="sm">
            {alert.label} registration, last valid day {formatDay(alert.validUntil)}. Clinical access of this person stopped on the next day. HR renews it by adding the new registration.
          </Text>
          <Textarea
            label="Note"
            description={`At least ${ACK_NOTE_MIN} characters: what was done or decided.`}
            name="note"
            maxLength={ACK_NOTE_MAX}
            autosize
            minRows={3}
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
            error={note.length > 0 && short ? `Write at least ${ACK_NOTE_MIN} characters` : null}
            data-autofocus
          />
          {acknowledge.isError && (
            <Alert color="red" role="alert">
              {workforceRefusalText(acknowledge.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={short} loading={acknowledge.isPending}>
              Acknowledge
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

export function ExpiredRegistrationsPage() {
  const [acknowledgement, setAcknowledgement] = useState("WAITING");
  const [acting, setActing] = useState(null);
  const [done, setDone] = useState(null);
  const query = useRenewalAlerts({ kind: "REGISTRATION", threshold: "EXPIRED", acknowledgement, openOnly: false });
  const alerts = (query.data?.pages ?? []).flatMap((p) => p.alerts ?? []);
  const waiting = query.data?.pages?.[0]?.waiting ?? 0;
  return (
    <Stack maw={1100}>
      <PageHeader title="Expired registrations">
        <Text size="sm" c="dimmed">
          A professional registration that has expired stops the person's clinical access from the next day. Acknowledge each report once you have seen it; HR renews the registration.
        </Text>
      </PageHeader>
      {done && (
        <Alert color="green" role="status" withCloseButton onClose={() => setDone(null)} closeButtonLabel="Dismiss">
          Acknowledged: the expired {done.label} registration of {done.staff.fullName}.
        </Alert>
      )}
      <NativeSelect label="Show" data={STATE_OPTIONS} value={acknowledgement} onChange={(e) => setAcknowledgement(e.currentTarget.value)} w={280} />
      <Text size="sm" role="status">
        {waiting === 0 ? "No reports are waiting." : `${waiting} ${waiting === 1 ? "report is" : "reports are"} waiting for acknowledgement.`}
      </Text>
      <QueryState query={query} what="reports" />
      {query.isSuccess && alerts.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No reports match.
        </Text>
      )}
      {alerts.length > 0 && (
        <Table withTableBorder aria-label="Expired registrations">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Person</Table.Th>
              <Table.Th>Department</Table.Th>
              <Table.Th>Registration</Table.Th>
              <Table.Th>Last valid day</Table.Th>
              <Table.Th>Reported on</Table.Th>
              <Table.Th>Acknowledgement</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {alerts.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td>
                  <StaffLink staff={a.staff} />
                </Table.Td>
                <Table.Td>{a.staff.department ?? "-"}</Table.Td>
                <Table.Td>{a.label}</Table.Td>
                <Table.Td>{formatDay(a.validUntil)}</Table.Td>
                <Table.Td>{formatDay(a.raisedOn)}</Table.Td>
                <Table.Td>
                  {a.acknowledgement ? (
                    <>
                      {a.acknowledgement.byName}, {formatInstant(a.acknowledgement.at)}
                      <Text size="xs" c="dimmed">
                        {a.acknowledgement.note}
                      </Text>
                    </>
                  ) : (
                    "Waiting for acknowledgement"
                  )}
                </Table.Td>
                <Table.Td>
                  {a.youCan.acknowledge && !a.acknowledgement && (
                    <Button size="xs" variant="default" aria-label={`Acknowledge the expired registration of ${a.staff.fullName}`} onClick={() => setActing(a)}>
                      Acknowledge
                    </Button>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={query} />
      {acting && (
        <AcknowledgeDialog
          alert={acting}
          onClose={() => setActing(null)}
          onDone={(a) => {
            setActing(null);
            setDone(a);
          }}
        />
      )}
    </Stack>
  );
}
