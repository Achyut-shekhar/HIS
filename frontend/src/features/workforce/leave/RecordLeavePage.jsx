// Record leave for someone (/workforce/leave/new, hr.leave.record): HR finds the staff member (employee number or name; they need not have a login), then
// fills the leave form. The request is raised in HR's name and the decider is chosen as for anyone, so HR cannot decide a leave it recorded itself.
import { useState } from "react";
import { Alert, Button, Card, Group, Stack, Text, TextInput } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { useNavigate } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { LeaveForm } from "./LeaveForm.jsx";
import { useStaffPicker } from "./leave.queries.js";
import { personText, QueryState } from "./parts.jsx";

function StaffFinder({ onChoose }) {
  const [typed, setTyped] = useState("");
  const [q] = useDebouncedValue(typed, 250);
  const found = useStaffPicker(q);
  // Leave is for staff who are working: a person who has exited would end in a not-found, so they are not offered.
  const people = (found.data?.data ?? []).filter((p) => p.status === "ACTIVE" || p.status === "NOTICE");
  return (
    <Card withBorder aria-label="Find the staff member">
      <Stack gap="xs">
        <TextInput label="Find the staff member" description="Type at least 2 characters of the employee number or name" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.currentTarget.value)} w={360} />
        <QueryState query={found} what="staff" />
        {found.isSuccess && people.length === 0 && (
          <Text size="sm" c="dimmed" role="status">
            No staff member matches.
          </Text>
        )}
        {people.map((p) => (
          <Group key={p.id} justify="space-between">
            <Text size="sm">{personText(p)}</Text>
            <Button size="xs" variant="light" aria-label={`Choose ${p.fullName}`} onClick={() => onChoose({ id: p.id, fullName: p.fullName, employeeNo: p.employeeNo })}>
              Choose
            </Button>
          </Group>
        ))}
      </Stack>
    </Card>
  );
}

export function RecordLeavePage() {
  const navigate = useNavigate();
  const [staff, setStaff] = useState(null);
  return (
    <Stack maw={1000}>
      <PageHeader title="Record leave for someone" parents={[{ label: "Leave", to: "/workforce/leave" }]}>
        <Text size="sm" c="dimmed">
          For a staff member who cannot ask for it themselves, or has no login. It goes for approval like any leave request.
        </Text>
      </PageHeader>
      {staff === null ? (
        <StaffFinder onChoose={setStaff} />
      ) : (
        <Card withBorder>
          <Stack gap="sm">
            <Group justify="space-between">
              <Text fw={600}>For {personText(staff)}</Text>
              <Button variant="subtle" color="gray" size="xs" onClick={() => setStaff(null)}>
                Choose someone else
              </Button>
            </Group>
            <Alert color="gray" role="note">
              The reason, if you write one, is read only by this person, HR and the person who decides.
            </Alert>
            <LeaveForm key={staff.id} staff={staff} onCancel={() => navigate("/workforce/leave")} onSent={(answer) => navigate(`/workforce/leave/${answer.leave.id}`)} />
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
