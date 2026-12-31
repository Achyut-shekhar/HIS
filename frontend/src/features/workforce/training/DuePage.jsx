// Training due (/workforce/training/due, hr.training.read): people with mandatory training that is not done, expiring soon (within 30 days) or expired,
// filtered by department, designation, course and status. The search is a POST; people who have left are not listed. A row links to nothing personal in
// the address (the staff page is opened by id only for those who may read staff).
import { useState } from "react";
import { Button, Card, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { TRAINING_DUE_LIST_STATUSES } from "@his/shared/training-rules";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { trainingStatusWords } from "../words.js";
import { DueBadge, PersonLink, QueryState, validityText } from "./parts.jsx";
import { useCourses, useTrainingDue, useTrainingLookups } from "./training.queries.js";

export function DuePage() {
  const [filters, setFilters] = useState({ departmentId: "", designationId: "", courseId: "", status: "" });
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setFilters((f) => ({ ...f, [name]: value }));
  };
  const courses = useCourses(false);
  const lookups = useTrainingLookups();
  const due = useTrainingDue(filters);
  const rows = (due.data?.pages ?? []).flatMap((p) => p.rows);
  const choices = (label, all, items) => [{ value: "", label: all }, ...items.map((i) => ({ value: i.id, label: i.name }))];
  return (
    <Stack maw={1100}>
      <PageHeader title="Training due" parents={[]}>
        <Text size="sm" c="dimmed">
          People whose mandatory training is not done, expires within 30 days, or has expired. People who have left are not listed.
        </Text>
      </PageHeader>
      <Card withBorder>
        <Group align="flex-end" gap="sm">
          {lookups.isSuccess && <NativeSelect label="Department" data={choices("Department", "All departments", lookups.data.departments)} value={filters.departmentId} onChange={set("departmentId")} />}
          {lookups.isSuccess && lookups.data.designations.length > 0 && <NativeSelect label="Designation" data={choices("Designation", "All designations", lookups.data.designations)} value={filters.designationId} onChange={set("designationId")} />}
          <NativeSelect label="Course" data={choices("Course", "All courses", courses.data?.courses ?? [])} value={filters.courseId} onChange={set("courseId")} />
          <NativeSelect label="Status" data={[{ value: "", label: "All" }, ...TRAINING_DUE_LIST_STATUSES.map((s) => ({ value: s, label: trainingStatusWords(s) }))]} value={filters.status} onChange={set("status")} />
        </Group>
      </Card>
      <QueryState query={due} what="training due" />
      {due.isSuccess && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No one has training due with these filters.
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Training due">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Person</Table.Th>
              <Table.Th>Designation</Table.Th>
              <Table.Th>Department</Table.Th>
              <Table.Th>Course</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Validity</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={`${r.staff.id}-${r.course.id}`}>
                <Table.Td>
                  <PersonLink staff={r.staff} />
                </Table.Td>
                <Table.Td>{r.staff.designation ?? "-"}</Table.Td>
                <Table.Td>{r.staff.department ?? "-"}</Table.Td>
                <Table.Td>{r.course.name}</Table.Td>
                <Table.Td>
                  <DueBadge status={r.status} />
                </Table.Td>
                <Table.Td>{r.completedOn ? validityText(r.validUntil, r.daysLeft) : "Never done"}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {due.hasNextPage && (
        <Group>
          <Button variant="default" onClick={() => due.fetchNextPage()} loading={due.isFetchingNextPage}>
            Show more
          </Button>
        </Group>
      )}
    </Stack>
  );
}
