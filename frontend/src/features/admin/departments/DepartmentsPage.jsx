// Departments (/admin/departments): active hospital departments (GET /hr/departments)
// and an "Add department" dialog (POST /hr/departments, Idempotency-Key) for IT
// administrators holding hr.department.manage hospital-wide.
import { useState } from "react";
import { Alert, Button, Group, Loader, Modal, Stack, Table, Text, TextInput } from "@mantine/core";
import { createDepartmentRequest } from "@his/shared/contracts/hr";
import { PROBLEM } from "@his/shared/problems";
import { describeError, fieldErrors } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useCreateDepartment, useDepartments } from "../admin.queries.js";
import { LoadError } from "../components/LoadError.jsx";

function issuesByField(issues) {
  const out = {};
  for (const i of issues) out[i.path[0] ?? "form"] ??= i.message;
  return out;
}

function duplicateMessages(fields) {
  const out = {};
  if (fields.includes("code")) out.code = "A department with this code already exists";
  if (fields.includes("name")) out.name = "A department with this name already exists";
  return out;
}

function serverErrors(err) {
  if (!err) return { fields: {}, message: null };
  if (err.code === PROBLEM.VALIDATION_FAILED && err.errors.length > 0) return { fields: fieldErrors(err), message: null };
  if (err.code === PROBLEM.DUPLICATE) {
    const dupFields = Array.isArray(err.problem?.fields) ? err.problem.fields : [];
    const fields = duplicateMessages(dupFields);
    return { fields, message: Object.keys(fields).length > 0 ? null : describeError(err).message };
  }
  return { fields: {}, message: describeError(err).message };
}

function AddDepartmentModal({ opened, onClose, onAdded }) {
  const create = useCreateDepartment();
  const [attemptKey, setAttemptKey] = useState(() => crypto.randomUUID());
  const [values, setValues] = useState({ code: "", name: "" });
  const [errors, setErrors] = useState({});

  const set = (field) => (e) => {
    const { value } = e.currentTarget;
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  function close() {
    create.reset();
    setValues({ code: "", name: "" });
    setErrors({});
    setAttemptKey(crypto.randomUUID());
    onClose();
  }

  function submit(event) {
    event.preventDefault();
    create.reset();
    const parsed = createDepartmentRequest.safeParse(values);
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error.issues));
      return;
    }
    setErrors({});
    create.mutate(
      { body: parsed.data, idempotencyKey: attemptKey },
      {
        onSuccess: (department) => {
          onAdded(department);
          close();
        },
      },
    );
  }

  const server = serverErrors(create.error);
  const shown = { ...server.fields, ...errors };
  const pending = create.isPending;

  return (
    <Modal opened={opened} onClose={pending ? () => {} : close} title="Add department">
      <form onSubmit={submit} noValidate aria-label="Add department">
        <Stack>
          {server.message && (
            <Alert color="red" role="alert">
              {server.message}
            </Alert>
          )}
          <TextInput
            label="Department code"
            name="code"
            description="Up to 32 letters, digits, _ or - (saved in upper case)"
            withAsterisk
            autoComplete="off"
            spellCheck={false}
            maxLength={32}
            value={values.code}
            error={shown.code}
            disabled={pending}
            onChange={set("code")}
          />
          <TextInput
            label="Department name"
            name="name"
            description="2 to 100 characters, starting with a letter or digit"
            withAsterisk
            autoComplete="off"
            maxLength={100}
            value={values.name}
            error={shown.name}
            disabled={pending}
            onChange={set("name")}
          />
          <Group justify="flex-end">
            <Button variant="default" type="button" disabled={pending} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" loading={pending}>
              Add department
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

export function DepartmentsPage() {
  const departments = useDepartments();
  const [modalOpen, setModalOpen] = useState(false);
  const [added, setAdded] = useState(null);
  const rows = departments.data ?? [];

  return (
    <Stack maw={840}>
      <PageHeader
        title="Departments"
        action={
          <Button
            onClick={() => {
              setAdded(null);
              setModalOpen(true);
            }}
          >
            Add department
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          Active hospital departments used in staff records, OPD visits and billing services.
        </Text>
      </PageHeader>

      {added && (
        <Alert color="green" role="status">
          Department {added.name} ({added.code}) added.
        </Alert>
      )}
      {departments.error && <LoadError error={departments.error} onRetry={() => departments.refetch()} />}
      {departments.isPending && (
        <Group gap="xs" role="status">
          <Loader size="xs" />
          <Text size="sm" c="dimmed">
            Loading departments...
          </Text>
        </Group>
      )}
      {departments.isSuccess && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No active departments yet.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Departments">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Code</Table.Th>
              <Table.Th>Name</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((d) => (
              <Table.Tr key={d.id}>
                <Table.Td ff="monospace">{d.code}</Table.Td>
                <Table.Td>{d.name}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}

      <AddDepartmentModal opened={modalOpen} onClose={() => setModalOpen(false)} onAdded={setAdded} />
    </Stack>
  );
}
