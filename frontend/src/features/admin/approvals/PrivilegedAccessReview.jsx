// What an approver reads before deciding a privileged access request
// (GET /approvals/:id for platform.privileged_access, spec section 10):
// who asked, what action (granting a privileged role, resetting password or
// resetting two-step login), and for which login and staff record. The person
// the request is about never decides it (the server refuses, and offers them
// no decision): the screen says why. Approving asks for the password (and
// code) again.
import { Alert, Anchor, Badge, Group, Paper, SimpleGrid, Stack, Text } from "@mantine/core";
import { Link } from "react-router";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { ADMIN_PERMISSIONS } from "../permissions.js";
import { loginName, pendingActionWords, privilegedAskWords, STAFF_STATUS_WORDS } from "../words.js";

const BLOCKED_WORDS = Object.freeze({
  target_disabled: "This login is disabled.",
  grant_exists: "This login already holds that role there.",
  unit_inactive: "That unit is no longer active.",
  expiry_passed: "The last day of this role grant has already passed.",
  last_admin: "This is the last active IT administrator for the whole hospital.",
  separation_of_duties: "Giving this role would combine staff records and access duties in one person.",
  role_missing: "That role is no longer available.",
  registration_required: "This role needs a current verified professional registration, and the person has none.",
});

function Field({ label, children }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text component="div" size="sm">
        {children}
      </Text>
    </div>
  );
}

export function PrivilegedAccessReview({ request, detail }) {
  const { user, can } = useAuth();
  const mayReadLogins = can(ADMIN_PERMISSIONS.usersRead, { hospitalWide: true });
  const target = detail?.target ?? null;
  const staff = target?.staff ?? null;
  const blocked = detail?.blockedBy;
  const waiting = request.status === "PENDING";
  const aboutYou = Boolean(target?.id) && target.id === user.id;

  return (
    <Stack gap="sm">
      <Text fw={500}>{privilegedAskWords(detail, request.requestedBy?.displayName)}</Text>

      {waiting && aboutYou && (
        <Alert color="gray" role="note">
          This request is about your own login, so you cannot approve or reject it. Another IT administrator decides it.
        </Alert>
      )}

      {blocked && (
        <Alert color="orange" role="status" title="This request can no longer be approved">
          {BLOCKED_WORDS[blocked] ?? "The login or role has changed since this was requested."} Reject it with a note if needed.
        </Alert>
      )}

      <Paper withBorder p="md">
        <Stack gap="sm">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Field label="Action">{pendingActionWords(detail?.action)}</Field>
            <Field label="Login">
              {target?.id && mayReadLogins ? (
                <Anchor component={Link} to={`/admin/logins/${target.id}`}>
                  {loginName(target)}
                </Anchor>
              ) : (
                loginName(target)
              )}
            </Field>
            {staff && (
              <>
                <Field label="Employee number">
                  <Text span ff="monospace" size="sm">
                    {staff.employeeNo}
                  </Text>
                </Field>
                <Field label="Designation">
                  {staff.designation?.name ?? "-"}
                  {staff.department?.name ? `, ${staff.department.name}` : ""}
                  {staff.status && staff.status !== "ACTIVE" ? ` (${STAFF_STATUS_WORDS[staff.status] ?? staff.status})` : ""}
                </Field>
              </>
            )}
            {detail?.action === "GRANT_ROLE" && (
              <>
                <Field label="Role">
                  <Group gap={6}>
                    <Text span size="sm">
                      {detail.role?.name ?? "Unknown role"}
                    </Text>
                    {detail.role?.requiresTwoFactor && (
                      <Badge color="gray" variant="light" size="sm">
                        Needs two-step login
                      </Badge>
                    )}
                    {detail.role?.clinical && (
                      <Badge color="yellow" variant="light" size="sm">
                        Clinical
                      </Badge>
                    )}
                  </Group>
                </Field>
                <Field label="Where">{detail.unit ? detail.unit.name : "Whole hospital"}</Field>
                <Field label="Until">{detail.expiresAt ? formatInstant(detail.expiresAt) : "No end"}</Field>
              </>
            )}
          </SimpleGrid>

          {waiting && detail?.action === "GRANT_ROLE" && (
            <Text size="sm" c="dimmed">
              Approving gives the role at once. You confirm your password and two-step code first.
            </Text>
          )}
          {waiting && detail?.action === "RESET_PASSWORD" && (
            <Text size="sm" c="dimmed">
              Approving logs this login out on every computer and shows you a new one-time password once. They must set their own password at the next login.
            </Text>
          )}
          {waiting && detail?.action === "RESET_TWO_STEP" && (
            <Text size="sm" c="dimmed">
              Approving logs this login out, stops their authenticator app and recovery codes working, and makes them set up two-step login again at the next login.
            </Text>
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
