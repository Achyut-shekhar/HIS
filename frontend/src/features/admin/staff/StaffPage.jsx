// One staff record (/admin/staff/:staffId, GET /hr/staff/:id): the details,
// the login when the user may see logins, and the professional registrations
// (RegistrationsCard). HR (hr.staff.manage) sees Edit, and adds and revokes
// registrations. IT (platform.users.manage) sees "Create login" when the staff member
// has none and is active or on notice (separation of duties, D1: neither
// sees the other's action). Nobody sees Edit, Add registration or Revoke on
// their own record (D2: the server refuses it, self_change_forbidden).
import { useState } from "react";
import { Alert, Anchor, Button, Card, Center, Loader, SimpleGrid, Stack, Text } from "@mantine/core";
import { Link, useParams } from "react-router";
import { staffIdParams } from "@his/shared/contracts/hr";
import { PROBLEM } from "@his/shared/problems";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useStaff } from "../admin.queries.js";
import { LoadError } from "../components/LoadError.jsx";
import { STAFF } from "../crumbs.js";
import { ADMIN_PERMISSIONS } from "../permissions.js";
import { loginStatusWords } from "../words.js";
import { CreateLoginDialog } from "./CreateLoginDialog.jsx";
import { RegistrationsCard } from "./RegistrationsCard.jsx";
import { TrainingCard } from "../../workforce/training/TrainingCard.jsx";
import { ExitCard } from "../../workforce/exits/ExitCard.jsx";
import { StaffStatusBadge } from "./StaffListPage.jsx";

/** Staff who may be given a login (the server checks the same: staff_not_active). */
export const MAY_HAVE_LOGIN = Object.freeze(["ACTIVE", "NOTICE"]);

/** Loading, not found and error states for a staff read; null when the record is there. */
export function StaffLoadState({ query, valid }) {
  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Alert color="gray" role="status" maw={520}>
        There is no staff record at this address. Find the person in the staff list.
      </Alert>
    );
  }
  if (query.data) return null;
  if (query.error) return <LoadError error={query.error} onRetry={() => query.refetch()} />;
  return (
    <Center mt="xl">
      <Loader />
    </Center>
  );
}

function Field({ label, children }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text component="div">{children}</Text>
    </div>
  );
}

export function StaffPage() {
  const { staffId } = useParams();
  const valid = staffIdParams.safeParse({ id: staffId }).success;
  const query = useStaff(staffId, { enabled: valid });
  const { can, user } = useAuth();
  const [creating, setCreating] = useState(false);
  const staff = query.data;

  if (!valid || !staff) {
    return (
      <Stack maw={960}>
        <PageHeader title="Staff record" parents={[STAFF]} />
        <StaffLoadState query={query} valid={valid} />
      </Stack>
    );
  }

  const ownRecord = (Boolean(user?.staffId) && user.staffId === staff.id) || (Boolean(staff.login?.id) && staff.login.id === user?.id);
  const mayEdit = can(ADMIN_PERMISSIONS.staffManage, { hospitalWide: true }) && staff.status !== "EXITED" && !ownRecord;
  const maySeeLogins = can(ADMIN_PERMISSIONS.usersRead, { hospitalWide: true });
  const mayCreateLogin =
    maySeeLogins && can(ADMIN_PERMISSIONS.usersManage, { hospitalWide: true }) && !staff.login && MAY_HAVE_LOGIN.includes(staff.status);

  return (
    <Stack maw={960}>
      <PageHeader
        title={staff.fullName}
        parents={[STAFF]}
        current="Staff record"
        action={
          <>
            {mayEdit && (
              <Button component={Link} to={`/admin/staff/${staff.id}/edit`} variant="default">
                Edit
              </Button>
            )}
            {mayCreateLogin && <Button onClick={() => setCreating(true)}>Create login</Button>}
          </>
        }
      />
      <Card withBorder>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <Field label="Employee number">
            <Text ff="monospace">{staff.employeeNo}</Text>
          </Field>
          <Field label="Full name">{staff.fullName}</Field>
          <Field label="Designation">{staff.designation?.name ?? "-"}</Field>
          <Field label="Department">{staff.department?.name ?? "No department"}</Field>
          <Field label="Status">
            <StaffStatusBadge status={staff.status} />
          </Field>
          <Field label="Joined on">{formatDay(staff.joinedOn) || "-"}</Field>
          {maySeeLogins && (
            <Field label="Login">
              {staff.login ? (
                <Anchor component={Link} to={`/admin/logins/${staff.login.id}`} ff="monospace">
                  {staff.login.username} ({loginStatusWords(staff.login.status).toLowerCase()})
                </Anchor>
              ) : (
                "No login"
              )}
            </Field>
          )}
        </SimpleGrid>
      </Card>
      <RegistrationsCard staff={staff} ownRecord={ownRecord} />
      <TrainingCard staff={staff} ownRecord={ownRecord} />
      <ExitCard staff={staff} ownRecord={ownRecord} />
      {/* Mounted while open, not while mayCreateLogin: once the login exists the record says so, but the one-time password must stay up. */}
      {creating && <CreateLoginDialog staff={staff} opened onClose={() => setCreating(false)} />}
    </Stack>
  );
}
