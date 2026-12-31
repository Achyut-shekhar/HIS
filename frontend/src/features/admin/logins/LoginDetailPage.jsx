// One login (/admin/logins/:loginId, GET /admin/users/:id).
//
// - Status, with the actions IT may take (platform.users.manage): Reset
//   password, Disable (with a reason), Enable, Unlock, End all sessions,
//   Reset two-step login. Each asks first in a confirm dialog.
// - Roles: the live grants, "Grant role" and Remove (platform.roles.manage).
//   A clinical grant whose staff member has no current registration of its
//   profession does not count (spec phase-0-professional-registration.md,
//   R10): it is marked "Not in effect". The status card lists the staff
//   member's current registrations (profession and last valid day only, R11).
// - Sessions: where the login is in use now, each with End.
// - Recent activity: its last security events, in plain words.
//
// Nobody changes their own access (D2): on your own login every action is
// hidden (the API refuses them anyway). Sensitive actions need the password
// confirmed recently (D6): the re-authentication dialog asks, and the action
// is sent once more. A password reset shows the one-time password once.
//
// A privileged login (it holds a role only a second IT administrator can
// give) needs that second administrator for a password or two-step reset too
// (spec section 10): the confirm dialog says so, the server answers 202 with
// an approval request, and the page says "Sent for approval" with a link to
// it, never "done". "Waiting for approval" lists the requests that wait for
// this login.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, NativeSelect, SimpleGrid, Stack, Table, Text, Title } from "@mantine/core";
import { Link, useParams } from "react-router";
import { DISABLE_REASONS, loginIdParams } from "@his/shared/contracts/admin";
import { PROBLEM } from "@his/shared/problems";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { sentForApproval, useLoginAction, useLoginDetail, useRevokeGrant, waitingRequestId } from "../admin.queries.js";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { LoadError } from "../components/LoadError.jsx";
import { OneTimePasswordDialog } from "../components/OneTimePasswordDialog.jsx";
import { RequestLink, SentForApproval } from "../components/SentForApproval.jsx";
import { LOGINS } from "../crumbs.js";
import { ADMIN_PERMISSIONS } from "../permissions.js";
import { approvalRefusalText, DISABLE_REASON_WORDS, eventWords, notInEffectWords, pendingActionWords, professionWords, refusalText } from "../words.js";
import { GrantRoleDialog } from "./GrantRoleDialog.jsx";
import { LoginStatusBadge, twoStepWords } from "./LoginsListPage.jsx";

/**
 * Each action: its button, the confirm dialog's words, and what is said once
 * it is done. The two resets also say, for a privileged login, that another
 * IT administrator must approve (privileged), and what waits once sent (sent).
 */
const ACTIONS = Object.freeze({
  resetPassword: {
    button: "Reset password",
    title: "Reset the password?",
    words: (u) => `${u} gets a new one-time password and is logged out on every computer. They must set their own password at the next login.`,
    confirm: "Reset password",
    tone: "danger",
    done: "Password reset.",
    privileged: (u) =>
      `${u} holds a privileged role, so this reset needs approval by another IT administrator. Nothing changes until they approve. Then ${u} is logged out on every computer, and the IT administrator who approves sees the new one-time password once.`,
    sent: (u) => `The password reset for ${u} needs approval by another IT administrator. Nothing has changed yet.`,
  },
  disable: {
    button: "Disable",
    title: "Disable this login?",
    words: (u) => `${u} can no longer log in, and is logged out on every computer now.`,
    confirm: "Disable login",
    tone: "danger",
    done: "Login disabled.",
  },
  enable: { button: "Enable", title: "Enable this login?", words: (u) => `${u} can log in again.`, confirm: "Enable login", tone: "normal", done: "Login enabled." },
  unlock: {
    button: "Unlock",
    title: "Unlock this login?",
    words: (u) => `${u} was locked after too many failed attempts. Unlocking lets them try again now.`,
    confirm: "Unlock",
    tone: "normal",
    done: "Login unlocked.",
  },
  endSessions: {
    button: "End all sessions",
    title: "End all sessions?",
    words: (u) => `${u} is logged out on every computer now.`,
    confirm: "End all sessions",
    tone: "danger",
    done: "Every session ended.",
  },
  resetTwoStep: {
    button: "Reset two-step login",
    title: "Reset two-step login?",
    words: (u) =>
      `${u} is logged out, their authenticator app and recovery codes stop working, and they set up two-step login again at the next login. Do this only after checking who is asking (a lost phone).`,
    confirm: "Reset two-step login",
    tone: "danger",
    done: "Two-step login reset.",
    privileged: (u) =>
      `${u} holds a privileged role, so this reset needs approval by another IT administrator. Nothing changes until they approve. Then ${u} is logged out and sets up two-step login again at the next login. Check who is asking first (a lost phone).`,
    sent: (u) => `The two-step login reset for ${u} needs approval by another IT administrator. Nothing has changed yet.`,
  },
  endSession: {
    title: "End this session?",
    words: () => "The computer using it is logged out now.",
    confirm: "End session",
    tone: "danger",
    done: "Session ended.",
  },
});

/** Whether `action` on `login` goes to another IT administrator for approval first (the server decides; this is what the screen says beforehand). */
export const needsApproval = (login, action) => Boolean(login.privileged && ACTIONS[action]?.privileged);

/** The staff member's current registrations in words: "Medical (doctor), valid until 31 Dec 2027"; "None current" when there is none. */
export function currentRegistrationsWords(registrations) {
  if (!registrations || registrations.length === 0) return "None current";
  return registrations
    .map((r) => `${professionWords(r.profession)}, ${r.validUntil ? `valid until ${formatDay(r.validUntil) || r.validUntil}` : "no last valid day recorded"}`)
    .join("; ");
}

/** The status actions open for `login`, in the order the buttons show. */
export function availableActions(login) {
  const disabled = login.status === "DISABLED";
  const out = [];
  if (!disabled) out.push("resetPassword");
  if (login.status === "LOCKED" || login.lockedOut) out.push("unlock");
  if (disabled) out.push("enable");
  else out.push("disable");
  if ((login.activeSessions ?? 0) > 0 || (login.sessions ?? []).length > 0) out.push("endSessions");
  if (login.mfa?.enrolled) out.push("resetTwoStep");
  return out;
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

function LoadState({ query, valid }) {
  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED || query.error?.code === PROBLEM.NOT_A_STAFF_LOGIN) {
    return (
      <Alert color="gray" role="status" maw={520}>
        There is no staff login at this address. Find it in the list of logins.
      </Alert>
    );
  }
  if (query.error) return <LoadError error={query.error} onRetry={() => query.refetch()} />;
  return (
    <Center mt="xl">
      <Loader />
    </Center>
  );
}

export function LoginDetailPage() {
  const { loginId } = useParams();
  const valid = loginIdParams.safeParse({ id: loginId }).success;
  const query = useLoginDetail(loginId, { enabled: valid });
  if (!valid || !query.data) {
    return (
      <Stack maw={1100}>
        <PageHeader title="Login" parents={[LOGINS]} />
        <LoadState query={query} valid={valid} />
      </Stack>
    );
  }
  return <LoginView login={query.data} />;
}

function LoginView({ login }) {
  const { user, can } = useAuth();
  const self = login.id === user.id;
  const mayManage = !self && can(ADMIN_PERMISSIONS.usersManage, { hospitalWide: true });
  const mayGrant = !self && can(ADMIN_PERMISSIONS.rolesManage, { hospitalWide: true });
  const maySeeStaff = can(ADMIN_PERMISSIONS.staffRead, { hospitalWide: true });

  const action = useLoginAction(login.id);
  const revoke = useRevokeGrant(login.id);
  const [asking, setAsking] = useState(null); // { action, sessionId? } or { revoke: grant }
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState(null);
  const [granting, setGranting] = useState(false);
  const [notice, setNotice] = useState(null); // { text } when done, { text, approvalId } when sent for approval

  const otp = action.data?.oneTimePassword ?? null;

  function ask(next) {
    action.reset();
    revoke.reset();
    setReason("");
    setReasonError(null);
    setNotice(null);
    setAsking(next);
  }

  function cancel() {
    if (action.isPending || revoke.isPending) return;
    action.reset();
    revoke.reset();
    setAsking(null);
  }

  function confirm() {
    if (asking?.revoke) {
      revoke.mutate(
        { grantId: asking.revoke.id },
        {
          onSuccess: () => {
            setNotice({ text: `${asking.revoke.role.name} removed.` });
            setAsking(null);
          },
        },
      );
      return;
    }
    const name = asking.action;
    if (name === "disable" && reason === "") {
      setReasonError("Choose why this login is disabled");
      return;
    }
    const body = name === "disable" ? { reason } : {};
    action.mutate(
      { action: name, body, sessionId: asking.sessionId },
      {
        onSuccess: (result) => {
          setAsking(null);
          // A 202 is sent for approval, not done: the answer decides, whatever the page thought.
          const approval = sentForApproval(result);
          if (approval) {
            const sent = ACTIONS[name].sent ?? (() => "This change needs approval by another IT administrator. Nothing has changed yet.");
            setNotice({ text: sent(login.username), approvalId: approval.id });
          } else {
            setNotice({ text: ACTIONS[name].done });
          }
          // The one-time password stays in the result until its dialog's Done; nothing else does.
          if (approval || !result?.oneTimePassword) action.reset();
        },
      },
    );
  }

  const spec = asking?.action ? ACTIONS[asking.action] : null;
  const viaApproval = Boolean(asking?.action) && needsApproval(login, asking.action);
  const pending = action.isPending || revoke.isPending;
  const mayBeSent = Boolean(spec?.privileged); // a reset: a 409 conflict there means the same request waits
  const failureText = asking?.revoke ? refusalText(revoke.error) : mayBeSent ? approvalRefusalText(action.error) : refusalText(action.error);
  const waiting = !asking?.revoke && mayBeSent ? waitingRequestId(action.error) : null;
  const failure =
    failureText && waiting ? (
      <Stack gap={4}>
        <Text size="sm">{failureText}</Text>
        <RequestLink approvalId={waiting}>Open the waiting request</RequestLink>
      </Stack>
    ) : (
      failureText
    );
  const mayOpenRequests = can(ADMIN_PERMISSIONS.rolesManage, { hospitalWide: true });
  const liveGrants = login.grants.filter((g) => !g.revokedAt);
  const actions = mayManage ? availableActions(login) : [];

  return (
    <Stack maw={1100}>
      <PageHeader title={login.username} parents={[LOGINS]} current="Login">
        <Text size="sm" c="dimmed">
          {login.staff?.fullName ?? login.displayName}
          {login.staff?.designation ? `, ${login.staff.designation.name}` : ""}
        </Text>
      </PageHeader>

      {self && (can(ADMIN_PERMISSIONS.usersManage, { hospitalWide: true }) || can(ADMIN_PERMISSIONS.rolesManage, { hospitalWide: true })) && (
        <Alert color="gray" role="status">
          This is your own login. Nobody changes their own access: another IT administrator makes any change to it.
        </Alert>
      )}
      {notice?.approvalId && (
        <SentForApproval approvalId={notice.approvalId} onClose={() => setNotice(null)}>
          {notice.text}
        </SentForApproval>
      )}
      {notice && !notice.approvalId && (
        <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)} closeButtonLabel="Dismiss">
          {notice.text}
        </Alert>
      )}

      <Card withBorder>
        <Stack gap="sm">
          <Group justify="space-between" align="flex-start">
            <Title order={3} size="h4">
              Status
            </Title>
            <LoginStatusBadge login={login} />
          </Group>
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
            <Field label="Staff member">
              {login.staff && maySeeStaff ? (
                <Anchor component={Link} to={`/admin/staff/${login.staff.id}`}>
                  {login.staff.fullName}
                </Anchor>
              ) : (
                (login.staff?.fullName ?? login.displayName ?? "-")
              )}
            </Field>
            <Field label="Employee number">
              <Text ff="monospace">{login.staff?.employeeNo ?? "-"}</Text>
            </Field>
            <Field label="Two-step login">{twoStepWords(login.mfa)}</Field>
            <Field label="Last login">{login.lastLoginAt ? formatInstant(login.lastLoginAt) : "Never"}</Field>
            <Field label="Sessions open now">{login.activeSessions ?? login.sessions.length}</Field>
            {login.mustChangePassword && <Field label="Password">Must set their own at the next login</Field>}
            {login.staff && <Field label="Professional registration">{currentRegistrationsWords(login.registrations)}</Field>}
          </SimpleGrid>
          {login.privileged && mayManage && (
            <Text size="sm" c="dimmed">
              Privileged login: resetting its password or two-step login needs approval by another IT administrator.
            </Text>
          )}
          {actions.length > 0 && (
            <Group gap="xs" aria-label="Login actions" role="group">
              {actions.map((name) => (
                <Button key={name} variant="default" onClick={() => ask({ action: name })}>
                  {ACTIONS[name].button}
                </Button>
              ))}
            </Group>
          )}
        </Stack>
      </Card>

      {login.pendingRequests.length > 0 && (
        <Card withBorder>
          <Stack gap="sm">
            <Title order={3} size="h4">
              Waiting for approval
            </Title>
            <Text size="sm" c="dimmed">
              Nothing in these requests has happened yet: another IT administrator must approve each one.
            </Text>
            <Table aria-label="Waiting for approval" striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Request</Table.Th>
                  <Table.Th>Asked by</Table.Th>
                  <Table.Th>Sent</Table.Th>
                  <Table.Th aria-label="Open" />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {login.pendingRequests.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td>{pendingActionWords(r.action)}</Table.Td>
                    <Table.Td>
                      {r.requestedBy?.displayName ?? r.requestedBy?.username ?? "Someone"}
                      {r.requestedBy?.id === user.id ? " (you)" : ""}
                    </Table.Td>
                    <Table.Td>{formatInstant(r.createdAt)}</Table.Td>
                    <Table.Td>{(mayOpenRequests || r.requestedBy?.id === user.id) && <RequestLink approvalId={r.id} />}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Stack>
        </Card>
      )}

      <Card withBorder>
        <Stack gap="sm">
          <Group justify="space-between">
            <Title order={3} size="h4">
              Roles
            </Title>
            {mayGrant && (
              <Button
                onClick={() => {
                  setNotice(null);
                  setGranting(true);
                }}
              >
                Grant role
              </Button>
            )}
          </Group>
          {liveGrants.length === 0 ? (
            <Text size="sm" c="dimmed">
              No roles: this login can do nothing yet.
            </Text>
          ) : (
            <Table aria-label="Roles" striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Role</Table.Th>
                  <Table.Th>Where</Table.Th>
                  <Table.Th>Until</Table.Th>
                  <Table.Th>Given</Table.Th>
                  {mayGrant && <Table.Th aria-label="Actions" />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {liveGrants.map((g) => (
                  <Table.Tr key={g.id}>
                    <Table.Td>
                      <Group gap={6}>
                        <Text size="sm">{g.role.name}</Text>
                        {g.role.requiresTwoFactor && (
                          <Badge color="gray" variant="light" size="sm">
                            Needs two-step login
                          </Badge>
                        )}
                        {g.expired && (
                          <Badge color="orange" variant="light" size="sm">
                            Ended
                          </Badge>
                        )}
                        {g.notInEffect === "registration" && (
                          <Badge color="red" variant="light" size="sm">
                            {notInEffectWords(g.role.requiredProfession)}
                          </Badge>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td>{g.unit ? g.unit.name : "Whole hospital"}</Table.Td>
                    <Table.Td>{g.expiresAt ? formatInstant(g.expiresAt) : "No end"}</Table.Td>
                    <Table.Td>
                      {formatInstant(g.grantedAt)}
                      {g.grantedBy ? `, by ${g.grantedBy.displayName}` : ""}
                    </Table.Td>
                    {mayGrant && (
                      <Table.Td>
                        <Button size="compact-sm" variant="subtle" color="red" onClick={() => ask({ revoke: g })} aria-label={`Remove ${g.role.name}`}>
                          Remove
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

      <Card withBorder>
        <Stack gap="sm">
          <Title order={3} size="h4">
            Sessions
          </Title>
          {login.sessions.length === 0 ? (
            <Text size="sm" c="dimmed">
              Not logged in anywhere now.
            </Text>
          ) : (
            <Table aria-label="Sessions" striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Started</Table.Th>
                  <Table.Th>Last seen</Table.Th>
                  <Table.Th>IP address</Table.Th>
                  <Table.Th>Browser</Table.Th>
                  {mayManage && <Table.Th aria-label="Actions" />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {login.sessions.map((s) => (
                  <Table.Tr key={s.id}>
                    <Table.Td>{formatInstant(s.startedAt)}</Table.Td>
                    <Table.Td>{formatInstant(s.lastSeenAt)}</Table.Td>
                    <Table.Td ff="monospace">{s.ip ?? "-"}</Table.Td>
                    <Table.Td>
                      <Text size="sm" lineClamp={1} maw={360} title={s.userAgent ?? undefined}>
                        {s.userAgent ?? "-"}
                      </Text>
                    </Table.Td>
                    {mayManage && (
                      <Table.Td>
                        <Button size="compact-sm" variant="subtle" color="red" onClick={() => ask({ action: "endSession", sessionId: s.id })}>
                          End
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

      <Card withBorder>
        <Stack gap="sm">
          <Title order={3} size="h4">
            Recent activity
          </Title>
          {login.recentEvents.length === 0 ? (
            <Text size="sm" c="dimmed">
              Nothing recorded yet.
            </Text>
          ) : (
            <Table aria-label="Recent activity">
              <Table.Tbody>
                {login.recentEvents.map((e, i) => (
                  <Table.Tr key={`${e.occurredAt}-${i}`}>
                    <Table.Td w={200} c="dimmed">
                      {formatInstant(e.occurredAt)}
                    </Table.Td>
                    <Table.Td>{eventWords(e.kind)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      </Card>

      <ConfirmDialog
        opened={Boolean(asking) && !otp}
        title={asking?.revoke ? "Remove this role?" : (spec?.title ?? "")}
        confirmLabel={asking?.revoke ? "Remove role" : viaApproval ? "Send for approval" : (spec?.confirm ?? "")}
        tone={asking?.revoke ? "danger" : (spec?.tone ?? "normal")}
        pending={pending}
        error={failure}
        onConfirm={confirm}
        onCancel={cancel}
      >
        {asking?.revoke ? (
          `${login.username} loses ${asking.revoke.role.name}${asking.revoke.unit ? ` in ${asking.revoke.unit.name}` : ""} now.`
        ) : (
          <Stack gap="sm">
            <Text size="sm">{viaApproval ? spec.privileged(login.username) : spec?.words(login.username)}</Text>
            {asking?.action === "disable" && (
              <NativeSelect
                label="Why?"
                name="reason"
                withAsterisk
                data={[{ value: "", label: "Choose the reason" }, ...DISABLE_REASONS.map((r) => ({ value: r, label: DISABLE_REASON_WORDS[r] }))]}
                value={reason}
                error={reasonError}
                disabled={pending}
                onChange={(e) => {
                  const { value } = e.currentTarget;
                  setReason(value);
                  setReasonError(null);
                }}
              />
            )}
          </Stack>
        )}
      </ConfirmDialog>

      <OneTimePasswordDialog opened={Boolean(otp)} username={login.username} password={otp ?? ""} onDone={() => action.reset()} />

      {mayGrant && (
        <GrantRoleDialog
          login={login}
          opened={granting}
          onClose={() => setGranting(false)}
          onGranted={(roleName) => {
            setGranting(false);
            setNotice({ text: `${roleName} granted.` });
          }}
          onSent={({ approvalId, roleName }) => {
            setGranting(false);
            setNotice({ text: `${roleName} for ${login.username} needs approval by another IT administrator. Nothing is given until they approve.`, approvalId });
          }}
        />
      )}
    </Stack>
  );
}
