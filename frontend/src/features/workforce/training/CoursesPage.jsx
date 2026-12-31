// Courses (/workforce/training/courses, hr.training.read; hr.training.manage for the buttons): the course list (Add course, Change, turn off), and the
// mandatory list per designation (Add to the mandatory list, Remove). A removed pair is kept by the server; adding it again makes it active again.
// A new validity applies to completions made from then on only. The designation choices come from GET /hr/training/lookups (hr.training.read): nursing job titles only for the nursing superintendent,
// none for a head of department; with none, or when the lookups fail, "Add to the mandatory list" is not offered.
import { useState } from "react";
import { Badge, Button, Card, Checkbox, Group, NativeSelect, Stack, Table, Text, TextInput, Title } from "@mantine/core";
import { createCourseRequest, createRequirementRequest, updateCourseRequest } from "@his/shared/contracts/hr-lifecycle";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { WORKFORCE_PERMISSIONS } from "../permissions.js";
import { workforceRefusalText } from "../words.js";
import { MutationError, QueryState } from "./parts.jsx";
import { useCourses, useCreateCourse, useCreateRequirement, useRemoveRequirement, useRequirements, useTrainingLookups, useUpdateCourse } from "./training.queries.js";

const validityText = (months) => (months === null ? "Never expires" : months === 1 ? "1 month" : `${months} months`);

function CourseDialog({ course = null, onClose }) {
  const editing = course !== null;
  const create = useCreateCourse();
  const update = useUpdateCourse();
  const mutation = editing ? update : create;
  const attempt = useAttemptKey();
  const [code, setCode] = useState("");
  const [name, setName] = useState(editing ? course.name : "");
  const [months, setMonths] = useState(editing ? (course.validityMonths === null ? "" : String(course.validityMonths)) : "");
  const [active, setActive] = useState(editing ? course.active : true);
  const [problem, setProblem] = useState(null);

  function confirm() {
    mutation.reset();
    const validityMonths = months.trim() === "" ? null : Number(months);
    let parsed;
    if (editing) {
      const changes = {};
      if (name.trim() !== course.name) changes.name = name.trim();
      if (validityMonths !== course.validityMonths) changes.validityMonths = validityMonths;
      if (active !== course.active) changes.active = active;
      parsed = updateCourseRequest.safeParse({ version: course.version, ...changes });
    } else {
      parsed = createCourseRequest.safeParse({ code: code.trim(), name: name.trim(), validityMonths });
    }
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the form");
      return;
    }
    setProblem(null);
    mutation.mutate(editing ? { id: course.id, body: parsed.data } : { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, {
      onSuccess: () => {
        attempt.renew();
        onClose();
      },
    });
  }

  const pending = mutation.isPending;
  return (
    <ConfirmDialog
      opened
      title={editing ? `Change ${course.name}` : "Add a course"}
      confirmLabel={editing ? "Save changes" : "Add course"}
      pending={pending}
      error={problem ?? (mutation.isError ? workforceRefusalText(mutation.error) : null)}
      onConfirm={confirm}
      onCancel={() => !pending && onClose()}
    >
      <Stack gap="sm">
        {!editing && <TextInput label="Course code" description="2 to 20 letters, digits or underscores. It cannot be changed later." name="code" value={code} onChange={(e) => setCode(e.currentTarget.value)} disabled={pending} />}
        <TextInput label="Course name" name="name" value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={120} disabled={pending} />
        <TextInput
          label="Valid for (months)"
          description="Leave empty for a course that never expires. A new value applies to completions made from now on."
          name="validityMonths"
          inputMode="numeric"
          value={months}
          onChange={(e) => setMonths(e.currentTarget.value)}
          disabled={pending}
        />
        {editing && <Checkbox label="This course is in use" checked={active} onChange={(e) => setActive(e.currentTarget.checked)} disabled={pending} />}
      </Stack>
    </ConfirmDialog>
  );
}

/** A deliberate choice: the form never starts on "Everyone", which makes a course mandatory for every active person. */
const EVERYONE = "ALL";

function RequirementDialog({ courses, designations, onClose }) {
  const create = useCreateRequirement();
  const attempt = useAttemptKey();
  const [courseId, setCourseId] = useState("");
  const [designationId, setDesignationId] = useState("");
  const [problem, setProblem] = useState(null);

  function confirm() {
    create.reset();
    if (designationId === "") {
      setProblem("Choose who it is mandatory for");
      return;
    }
    const parsed = createRequirementRequest.safeParse({ courseId, designationId: designationId === EVERYONE ? null : designationId });
    if (!parsed.success) {
      setProblem("Choose the course");
      return;
    }
    setProblem(null);
    create.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => { attempt.renew(); onClose(); } });
  }
  const pending = create.isPending;
  return (
    <ConfirmDialog
      opened
      title="Add to the mandatory list"
      confirmLabel="Add to the list"
      pending={pending}
      error={problem ?? (create.isError ? workforceRefusalText(create.error) : null)}
      onConfirm={confirm}
      onCancel={() => !pending && onClose()}
    >
      <Stack gap="sm">
        <NativeSelect label="Course" name="courseId" data={[{ value: "", label: "Choose the course" }, ...courses.map((c) => ({ value: c.id, label: c.name }))]} value={courseId} onChange={(e) => setCourseId(e.currentTarget.value)} disabled={pending} />
        <NativeSelect
          label="Mandatory for"
          name="designationId"
          data={[{ value: "", label: "Choose who it is mandatory for" }, { value: EVERYONE, label: "Everyone" }, ...designations.map((d) => ({ value: d.id, label: d.name }))]}
          value={designationId}
          onChange={(e) => setDesignationId(e.currentTarget.value)}
          disabled={pending}
        />
      </Stack>
    </ConfirmDialog>
  );
}

export function CoursesPage() {
  const { can } = useAuth();
  const mayManage = can(WORKFORCE_PERMISSIONS.trainingManage);
  const [showOff, setShowOff] = useState(false);
  const courses = useCourses(showOff);
  const activeCourses = useCourses(false);
  const requirements = useRequirements();
  const designations = useTrainingLookups();
  const remove = useRemoveRequirement();
  const [dialog, setDialog] = useState(null); // "course" | { course } | "requirement"
  const designationList = (designations.data?.designations ?? []);
  const rows = (requirements.data?.requirements ?? []).filter((r) => r.active);
  return (
    <Stack maw={1000}>
      <PageHeader title="Courses" parents={[]} action={mayManage && <Button onClick={() => setDialog("course")}>Add a course</Button>}>
        <Text size="sm" c="dimmed">
          The training courses, and which courses are mandatory for which job titles. The hospital sets the starting list and its validity.
        </Text>
      </PageHeader>

      <Card withBorder aria-label="Course list">
        <Stack gap="sm">
          <Group justify="space-between">
            <Title order={4}>Course list</Title>
            <Checkbox label="Show courses turned off" checked={showOff} onChange={(e) => setShowOff(e.currentTarget.checked)} />
          </Group>
          <QueryState query={courses} what="courses" />
          {courses.isSuccess && (
            <Table withTableBorder aria-label="Courses">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Code</Table.Th>
                  <Table.Th>Course</Table.Th>
                  <Table.Th>Valid for</Table.Th>
                  <Table.Th>In use</Table.Th>
                  {mayManage && <Table.Th />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {courses.data.courses.map((c) => (
                  <Table.Tr key={c.id}>
                    <Table.Td ff="monospace">{c.code}</Table.Td>
                    <Table.Td>{c.name}</Table.Td>
                    <Table.Td>{validityText(c.validityMonths)}</Table.Td>
                    <Table.Td>
                      <Badge color={c.active ? "green" : "gray"} variant="light">
                        {c.active ? "In use" : "Turned off"}
                      </Badge>
                    </Table.Td>
                    {mayManage && (
                      <Table.Td>
                        <Button size="xs" variant="default" aria-label={`Change ${c.name}`} onClick={() => setDialog({ course: c })}>
                          Change
                        </Button>
                      </Table.Td>
                    )}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Card>

      <Card withBorder aria-label="Mandatory list">
        <Stack gap="sm">
          <Group justify="space-between">
            <Title order={4}>Mandatory list</Title>
            {mayManage && designations.isSuccess && designationList.length > 0 && (
              <Button variant="default" onClick={() => setDialog("requirement")}>
                Add to the mandatory list
              </Button>
            )}
          </Group>
          <QueryState query={requirements} what="the mandatory list" />
          {requirements.isSuccess && rows.length === 0 && (
            <Text size="sm" c="dimmed" role="status">
              Nothing is mandatory yet.
            </Text>
          )}
          {rows.length > 0 && (
            <Table withTableBorder aria-label="Mandatory courses">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Course</Table.Th>
                  <Table.Th>Mandatory for</Table.Th>
                  {mayManage && <Table.Th />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td>{r.course.name}</Table.Td>
                    <Table.Td>{r.designation ? r.designation.name : "Everyone"}</Table.Td>
                    {mayManage && (
                      <Table.Td>
                        <Button
                          size="xs"
                          variant="subtle"
                          color="red"
                          aria-label={`Remove ${r.course.name} for ${r.designation ? r.designation.name : "Everyone"}`}
                          loading={remove.isPending && remove.variables?.id === r.id}
                          onClick={() => remove.mutate({ id: r.id, body: {} })}
                        >
                          Remove
                        </Button>
                      </Table.Td>
                    )}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
          <MutationError mutation={remove} />
        </Stack>
      </Card>

      {dialog === "course" && <CourseDialog onClose={() => setDialog(null)} />}
      {dialog?.course && <CourseDialog course={dialog.course} onClose={() => setDialog(null)} />}
      {dialog === "requirement" && <RequirementDialog courses={activeCourses.data?.courses ?? []} designations={designationList} onClose={() => setDialog(null)} />}
    </Stack>
  );
}
