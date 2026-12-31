// Training calendar (/workforce/training, hr.training.read): the sessions of a month (the API answers a month at a time), filtered by course and status,
// each linking to its session page. Schedule a session (hr.training.manage). Cancelled sessions stay listed, marked. No person appears here.
import { useState } from "react";
import { Button, Card, Group, NativeSelect, Stack, Table, Text, Anchor } from "@mantine/core";
import { Link, useNavigate } from "react-router";
import { SESSION_STATUSES } from "@his/shared/training-rules";
import { hospitalDate } from "@his/shared/dates";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { WORKFORCE_PERMISSIONS } from "../permissions.js";
import { sessionStatusWords } from "../words.js";
import { monthLabel, monthRange, QueryState, SessionBadge, sessionWhen, shiftMonth } from "./parts.jsx";
import { ScheduleSessionDialog } from "./ScheduleSessionDialog.jsx";
import { useCourses, useTrainingSessions } from "./training.queries.js";

export function CalendarPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const mayManage = can(WORKFORCE_PERMISSIONS.trainingManage);
  const [month, setMonth] = useState(() => hospitalDate(new Date()).slice(0, 7));
  const [courseId, setCourseId] = useState("");
  const [status, setStatus] = useState("");
  const [scheduling, setScheduling] = useState(false);
  const courses = useCourses(true);
  const { from, to } = monthRange(month);
  const sessions = useTrainingSessions({ from, to, courseId, status });
  const list = sessions.data?.sessions ?? [];
  return (
    <Stack maw={1100}>
      <PageHeader
        title="Training calendar"
        parents={[]}
        action={
          mayManage && (
            <Button onClick={() => setScheduling(true)}>Schedule a session</Button>
          )
        }
      >
        <Text size="sm" c="dimmed">
          Training sessions by month. Open a session to book people and record who attended.
        </Text>
      </PageHeader>
      <Card withBorder>
        <Group align="flex-end" gap="sm">
          <Button variant="default" onClick={() => setMonth(shiftMonth(month, -1))}>
            Previous month
          </Button>
          <Text fw={600} w={160} ta="center" aria-live="polite">
            {monthLabel(month)}
          </Text>
          <Button variant="default" onClick={() => setMonth(shiftMonth(month, 1))}>
            Next month
          </Button>
          <NativeSelect
            label="Course"
            data={[{ value: "", label: "All courses" }, ...(courses.data?.courses ?? []).map((c) => ({ value: c.id, label: c.name }))]}
            value={courseId}
            onChange={(e) => setCourseId(e.currentTarget.value)}
          />
          <NativeSelect
            label="Status"
            data={[{ value: "", label: "All" }, ...SESSION_STATUSES.map((s) => ({ value: s, label: sessionStatusWords(s) }))]}
            value={status}
            onChange={(e) => setStatus(e.currentTarget.value)}
          />
        </Group>
      </Card>
      <QueryState query={sessions} what="sessions" />
      {sessions.isSuccess && list.length === 0 && (
        <Text c="dimmed" role="status">
          No sessions in {monthLabel(month)}.
        </Text>
      )}
      {list.length > 0 && (
        <Table withTableBorder aria-label="Training sessions">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>When</Table.Th>
              <Table.Th>Course</Table.Th>
              <Table.Th>Place</Table.Th>
              <Table.Th>Trainer</Table.Th>
              <Table.Th>Seats</Table.Th>
              <Table.Th>Status</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {list.map((s) => (
              <Table.Tr key={s.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/workforce/training/sessions/${s.id}`} aria-label={`Open session ${s.course.name} ${sessionWhen(s)}`}>
                    {sessionWhen(s)}
                  </Anchor>
                </Table.Td>
                <Table.Td>{s.course.name}</Table.Td>
                <Table.Td>{s.place}</Table.Td>
                <Table.Td>{s.trainer}</Table.Td>
                <Table.Td>
                  {s.booked} of {s.capacity} booked
                </Table.Td>
                <Table.Td>
                  <SessionBadge status={s.status} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {scheduling && <ScheduleSessionDialog opened onClose={() => setScheduling(false)} onDone={(a) => navigate(`/workforce/training/sessions/${a.session.id}`)} />}
    </Stack>
  );
}
