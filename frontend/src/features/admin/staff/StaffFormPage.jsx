// HR's staff forms. New staff (/admin/staff/new, POST /hr/staff): employee
// number, full name, designation, department and joining date; the record
// starts ACTIVE. Edit (/admin/staff/:staffId/edit, PATCH /hr/staff/:id):
// name, designation, department and status; only the changed fields are
// sent, with the version the form was opened on, so a save over someone
// else's change fails (409) instead of undoing it.
//
// A professional registration counts only under the name it was entered with
// (docs/decisions/0005-professional-registration.md): when the person has a
// verified or waiting registration, the edit form warns as the name is
// changed that it will stop counting until it is entered again under the new
// name and verified by a second person. The edit itself is not refused.
//
// The rules are the shared contracts' (the API checks the same). A new
// record's Idempotency-Key belongs to this visit of the form: a retry after
// "Cannot reach the server" sends the same key, so it is saved at most once.
import { useState } from "react";
import { Alert, Anchor, Button, Group, NativeSelect, Paper, Stack, Text, TextInput } from "@mantine/core";
import { Link, useNavigate, useParams } from "react-router";
import { createStaffRequest, STAFF_EDIT_STATUSES, staffIdParams, updateStaffRequest } from "@his/shared/contracts/hr";
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { describeError, fieldErrors } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useCreateStaff, useDepartments, useDesignations, useRegistrations, useStaff, useUpdateStaff } from "../admin.queries.js";
import { LoadError } from "../components/LoadError.jsx";
import { STAFF, staffRecord } from "../crumbs.js";
import { STAFF_STATUS_WORDS } from "../words.js";
import { StaffLoadState } from "./StaffPage.jsx";

const STATUS_OPTIONS = STAFF_EDIT_STATUSES.map((s) => ({ value: s, label: STAFF_STATUS_WORDS[s] }));

/** { field: message } from contract issues (the first message of each field). */
function issuesByField(issues) {
  const out = {};
  for (const i of issues) out[i.path[0] ?? "form"] ??= i.message;
  return out;
}

/** The form's server error: field messages (422, a duplicate number) and one line for the rest. */
function serverErrors(err) {
  if (!err) return { fields: {}, message: null, savedId: null };
  if (err.code === PROBLEM.VALIDATION_FAILED && err.errors.length > 0) return { fields: fieldErrors(err), message: null, savedId: null };
  if (err.code === PROBLEM.DUPLICATE) return { fields: { employeeNo: "This employee number is already in use" }, message: null, savedId: null };
  if (err.code === PROBLEM.IDEMPOTENCY_KEY_REUSED) return { fields: {}, message: null, savedId: err.problem.resourceId ?? null };
  return { fields: {}, message: describeError(err).message, savedId: null };
}

function designationOptions(designations, currentId = "") {
  const shown = (designations ?? []).filter((d) => d.active !== false || d.id === currentId);
  return [{ value: "", label: "Choose the designation" }, ...shown.map((d) => ({ value: d.id, label: d.name }))];
}

function departmentOptions(departments, current = null) {
  const list = [...(departments ?? [])];
  if (current && !list.some((d) => d.id === current.id)) list.push(current);
  return [{ value: "", label: "No department" }, ...list.map((d) => ({ value: d.id, label: d.name }))];
}

function Lists({ designations, departments }) {
  const failed = designations.error ?? departments.error;
  if (!failed) return null;
  return (
    <LoadError
      error={failed}
      onRetry={() => {
        designations.refetch();
        departments.refetch();
      }}
    />
  );
}

function Select({ label, name, data, value, error, disabled, onChange, required = false }) {
  return (
    <NativeSelect
      label={label}
      name={name}
      withAsterisk={required}
      data={data}
      value={value}
      error={error}
      disabled={disabled}
      onChange={(e) => {
        const { value: chosen } = e.currentTarget;
        onChange(chosen);
      }}
    />
  );
}

export function NewStaffPage() {
  const navigate = useNavigate();
  const designations = useDesignations();
  const departments = useDepartments();
  const create = useCreateStaff();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [values, setValues] = useState(() => ({ employeeNo: "", fullName: "", designationId: "", departmentId: "", joinedOn: hospitalDate() }));
  const [errors, setErrors] = useState({});
  const set = (field) => (e) => {
    const { value } = e.currentTarget;
    setValues((v) => ({ ...v, [field]: value }));
  };
  const choose = (field) => (value) => setValues((v) => ({ ...v, [field]: value }));

  function submit(event) {
    event.preventDefault();
    create.reset();
    const parsed = createStaffRequest.safeParse(values);
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error.issues));
      return;
    }
    setErrors({});
    create.mutate({ body: parsed.data, idempotencyKey }, { onSuccess: (staff) => navigate(`/admin/staff/${staff.id}`) });
  }

  const server = serverErrors(create.error);
  const shown = { ...server.fields, ...errors };
  const pending = create.isPending;

  return (
    <Stack maw={640}>
      <PageHeader title="New staff" parents={[STAFF]}>
        <Text c="dimmed" size="sm">
          Add a staff member. IT creates their login afterwards.
        </Text>
      </PageHeader>
      <Lists designations={designations} departments={departments} />
      {server.message && (
        <Alert color="red" role="alert">
          {server.message}
        </Alert>
      )}
      {server.savedId && (
        <Alert color="green" role="status">
          This staff member was already saved.{" "}
          <Anchor component={Link} to={`/admin/staff/${server.savedId}`}>
            Open the record
          </Anchor>
        </Alert>
      )}
      <Paper withBorder p="lg">
        <form onSubmit={submit} noValidate aria-label="New staff">
          <Stack>
            <TextInput
              label="Employee number"
              name="employeeNo"
              withAsterisk
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              value={values.employeeNo}
              error={shown.employeeNo}
              disabled={pending}
              onChange={set("employeeNo")}
            />
            <TextInput
              label="Full name"
              name="fullName"
              withAsterisk
              autoComplete="off"
              maxLength={220}
              value={values.fullName}
              error={shown.fullName}
              disabled={pending}
              onChange={set("fullName")}
            />
            <Select
              label="Designation"
              name="designationId"
              required
              data={designationOptions(designations.data)}
              value={values.designationId}
              error={shown.designationId}
              disabled={pending}
              onChange={choose("designationId")}
            />
            <Select
              label="Department"
              name="departmentId"
              data={departmentOptions(departments.data)}
              value={values.departmentId}
              error={shown.departmentId}
              disabled={pending}
              onChange={choose("departmentId")}
            />
            <TextInput
              label="Joined on"
              name="joinedOn"
              withAsterisk
              placeholder="YYYY-MM-DD"
              autoComplete="off"
              maxLength={10}
              w={200}
              value={values.joinedOn}
              error={shown.joinedOn}
              disabled={pending}
              onChange={set("joinedOn")}
            />
            <Group justify="space-between">
              <Button variant="subtle" color="gray" component={Link} to="/admin/staff">
                Cancel
              </Button>
              <Button type="submit" loading={pending}>
                Save staff member
              </Button>
            </Group>
          </Stack>
        </form>
      </Paper>
    </Stack>
  );
}

function EditHeader({ staffId }) {
  return <PageHeader title="Edit staff record" parents={staffId ? [STAFF, staffRecord(staffId)] : [STAFF]} current="Edit" />;
}

export function EditStaffPage() {
  const { staffId } = useParams();
  const valid = staffIdParams.safeParse({ id: staffId }).success;
  const query = useStaff(staffId, { enabled: valid });
  if (!valid || !query.data) {
    return (
      <Stack maw={640}>
        <EditHeader staffId={valid ? staffId : null} />
        <StaffLoadState query={query} valid={valid} />
      </Stack>
    );
  }
  // A new version (after Reload) starts the form again from it.
  return <EditStaffForm key={`${query.data.id}:${query.data.version}`} staff={query.data} reload={() => query.refetch()} />;
}

const formOf = (staff) => ({
  fullName: staff.fullName,
  designationId: staff.designation?.id ?? "",
  departmentId: staff.department?.id ?? "",
  status: staff.status,
});

/** Registration statuses a rename stops from counting: a verified (current) one, and one waiting for verification. */
const NAME_BOUND = Object.freeze(["VERIFIED", "PENDING"]);

/** Whether renaming the person affects a registration of theirs (`registrations`: Registration[], or undefined while unread or unreadable). */
export function renameAffectsRegistration(registrations) {
  return Array.isArray(registrations) && registrations.some((r) => NAME_BOUND.includes(r.status));
}

/** The PATCH body: the version, and only what changed from `staff`. */
export function staffChanges(staff, values) {
  const before = formOf(staff);
  const body = { version: staff.version };
  if (values.fullName !== before.fullName) body.fullName = values.fullName;
  if (values.designationId !== before.designationId) body.designationId = values.designationId;
  if (values.departmentId !== before.departmentId) body.departmentId = values.departmentId === "" ? null : values.departmentId;
  if (values.status !== before.status) body.status = values.status;
  return body;
}

function EditStaffForm({ staff, reload }) {
  const navigate = useNavigate();
  const designations = useDesignations();
  const departments = useDepartments();
  const update = useUpdateStaff(staff.id);
  const registrations = useRegistrations(staff.id);
  const [values, setValues] = useState(() => formOf(staff));
  const [errors, setErrors] = useState({});
  const exited = staff.status === "EXITED";
  const set = (field) => (e) => {
    const { value } = e.currentTarget;
    setValues((v) => ({ ...v, [field]: value }));
  };
  const choose = (field) => (value) => setValues((v) => ({ ...v, [field]: value }));

  function submit(event) {
    event.preventDefault();
    update.reset();
    const parsed = updateStaffRequest.safeParse(staffChanges(staff, values));
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error.issues));
      return;
    }
    setErrors({});
    update.mutate({ body: parsed.data }, { onSuccess: (saved) => navigate(`/admin/staff/${saved.id}`) });
  }

  const conflict = update.error?.code === PROBLEM.CONFLICT;
  const server = conflict ? { fields: {}, message: null } : serverErrors(update.error);
  const shown = { ...server.fields, ...errors };
  const pending = update.isPending;
  const renaming = values.fullName.trim() !== staff.fullName.trim() && renameAffectsRegistration(registrations.data);
  const statusOptions = STATUS_OPTIONS.some((o) => o.value === staff.status) ? STATUS_OPTIONS : [{ value: staff.status, label: STAFF_STATUS_WORDS[staff.status] ?? "Unknown" }, ...STATUS_OPTIONS];

  return (
    <Stack maw={640}>
      <EditHeader staffId={staff.id} />
      <Lists designations={designations} departments={departments} />
      {exited && (
        <Alert color="gray" role="status">
          This person has left the hospital. Their record cannot be changed here.
        </Alert>
      )}
      {conflict && (
        <Alert color="orange" role="alert" title="Someone else changed this record; your changes were not saved.">
          <Group>
            <Button size="xs" onClick={reload}>
              Reload the record
            </Button>
          </Group>
        </Alert>
      )}
      {(server.message || shown.form) && (
        <Alert color="red" role="alert">
          {server.message ?? shown.form}
        </Alert>
      )}
      <Paper withBorder p="lg">
        <form onSubmit={submit} noValidate aria-label="Edit staff record">
          <Stack>
            <Text size="sm">
              Employee number <Text component="span" ff="monospace">{staff.employeeNo}</Text>
            </Text>
            <TextInput
              label="Full name"
              name="fullName"
              withAsterisk
              autoComplete="off"
              maxLength={220}
              value={values.fullName}
              error={shown.fullName}
              disabled={pending || exited}
              onChange={set("fullName")}
            />
            {renaming && (
              <Alert color="orange" role="status" title="Changing the name affects the professional registration">
                {staff.fullName} has a professional registration that is verified or waiting for verification. A registration counts only under the name it
                was entered with: after this change it stops counting, and a role that needs it stops working, until HR enters it again under the new name and
                a second person verifies it.
              </Alert>
            )}
            <Select
              label="Designation"
              name="designationId"
              required
              data={designationOptions(designations.data ?? (staff.designation ? [staff.designation] : []), values.designationId)}
              value={values.designationId}
              error={shown.designationId}
              disabled={pending || exited}
              onChange={choose("designationId")}
            />
            <Select
              label="Department"
              name="departmentId"
              data={departmentOptions(departments.data, staff.department)}
              value={values.departmentId}
              error={shown.departmentId}
              disabled={pending || exited}
              onChange={choose("departmentId")}
            />
            <Select
              label="Status"
              name="status"
              required
              data={statusOptions}
              value={values.status}
              error={shown.status}
              disabled={pending || exited}
              onChange={choose("status")}
            />
            <Group justify="space-between">
              <Button variant="subtle" color="gray" component={Link} to={`/admin/staff/${staff.id}`}>
                Cancel
              </Button>
              <Button type="submit" loading={pending} disabled={exited}>
                Save changes
              </Button>
            </Group>
          </Stack>
        </form>
      </Paper>
    </Stack>
  );
}
