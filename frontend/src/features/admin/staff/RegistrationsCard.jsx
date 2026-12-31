// A staff member's professional registrations (on the staff page, GET
// /hr/staff/:id/registrations, hr.staff.read): profession, council, number,
// dates, status in words, who entered and who verified each. A waiting one
// links to its verification request.
//
// HR (hr.staff.manage) adds a registration ("Add registration": sent to a
// second person for verification) and revokes a verified one ("Revoke": at
// once, with a reason). Neither on your own staff record (the server refuses
// it, self_change_forbidden), and nothing new for staff who have left (a
// verified registration of theirs may still be revoked).
import { useState } from "react";
import { Alert, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { hospitalDate } from "@his/shared/dates";
import { daysLeft, daysLeftLabel, RENEWAL_THRESHOLD_DAYS } from "@his/shared/training-rules";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { useRegistrations } from "../admin.queries.js";
import { LoadError } from "../components/LoadError.jsx";
import { RequestLink, SentForApproval } from "../components/SentForApproval.jsx";
import { ADMIN_PERMISSIONS } from "../permissions.js";
import { professionWords, registrationStatusWords, revokeReasonWords } from "../words.js";
import { AddRegistrationDialog } from "./AddRegistrationDialog.jsx";
import { RevokeRegistrationDialog } from "./RevokeRegistrationDialog.jsx";

/** Statuses HR may revoke: a verified registration, current, past its last valid day, or entered under a name the staff member no longer has. */
export const REVOCABLE = Object.freeze(["VERIFIED", "EXPIRED", "NAME_CHANGED"]);

const STATUS_COLOR = Object.freeze({
  PENDING: "yellow",
  VERIFIED: "green",
  EXPIRED: "orange",
  NAME_CHANGED: "orange",
  REVOKED: "red",
  REJECTED: "red",
  WITHDRAWN: "gray",
});

/**
 * What the card says once a revocation is done (the revoke response:
 * { registration, revoked: ids, stillCurrent }), for the registration `r`
 * chosen: { text, done } (done false: a warning). A council reason may revoke
 * other registrations of the profession with it; if a current one remains,
 * the role keeps working, and the card says so.
 */
export function revokedNotice(r, response, staffName) {
  const p = professionWords(r.profession);
  if (response?.stillCurrent === true) {
    return {
      text: `${p} registration ${r.registrationNo} revoked. ${staffName} still has another current ${p} registration, so a role that needs it keeps working until that one is revoked too.`,
      done: false,
    };
  }
  const others = Array.isArray(response?.revoked) ? Math.max(response.revoked.length - 1, 0) : 0;
  const withIt = others > 0 ? ` ${others} other ${p} registration${others === 1 ? "" : "s"} of ${staffName} ${others === 1 ? "was" : "were"} revoked with it.` : "";
  return { text: `${p} registration ${r.registrationNo} revoked.${withIt} A role that needs it stops working now.`, done: true };
}

/** The status badges of one registration: its status, and "Expires in N days" when it is current and close to its last valid day. */
export function RegistrationStatus({ registration, today = hospitalDate() }) {
  // The days-left badge (slice 31): a verified registration from 60 days before its last valid day (the first renewal alert) up to that day; once past it the status says Expired.
  const days = registration.status === "VERIFIED" && registration.validUntil ? daysLeft(registration.validUntil, today) : null;
  const daysBadge = days !== null && days >= 0 && (days <= RENEWAL_THRESHOLD_DAYS.D60 || registration.expiringSoon) ? { days } : null;
  return (
    <Stack gap={4} align="flex-start">
      <Group gap={4}>
        <Badge color={STATUS_COLOR[registration.status] ?? "gray"} variant="light">
          {registrationStatusWords(registration.status)}
        </Badge>
        {daysBadge && (
          <Badge color={daysBadge.days <= RENEWAL_THRESHOLD_DAYS.D7 ? "red" : "orange"} variant="light">
            {daysLeftLabel(daysBadge.days)}
          </Badge>
        )}
      </Group>
      {registration.status === "NAME_CHANGED" && (
        <Text size="xs" c="dimmed">
          Entered under the name {registration.registeredName}. It counts again if the name is changed back, or once it is entered under the current name and verified by a second person.
        </Text>
      )}
      {registration.status === "REVOKED" && (
        <Text size="xs" c="dimmed">
          {revokeReasonWords(registration.revokeReason)}
          {registration.revokeNote ? `: ${registration.revokeNote}` : ""}
          {registration.revokedBy?.displayName ? `. By ${registration.revokedBy.displayName}` : ""}
          {registration.revokedAt ? `, ${formatInstant(registration.revokedAt)}` : ""}
        </Text>
      )}
    </Stack>
  );
}

/** staff: the staff record. ownRecord: it is the user's own (no Add, no Revoke). */
export function RegistrationsCard({ staff, ownRecord }) {
  const { can } = useAuth();
  const query = useRegistrations(staff.id);
  const mayManage = can(ADMIN_PERMISSIONS.staffManage, { hospitalWide: true }) && !ownRecord;
  const mayAdd = mayManage && staff.status !== "EXITED";
  const [adding, setAdding] = useState(false);
  const [revoking, setRevoking] = useState(null);
  const [notice, setNotice] = useState(null); // { text, approvalId } when sent for verification, { text, done: true } when revoked
  const rows = query.data ?? [];
  const today = hospitalDate();
  const revocable = (r) => mayManage && REVOCABLE.includes(r.status);
  const anyRevocable = rows.some(revocable);

  return (
    <Card withBorder>
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={3} size="h4">
            Professional registration
          </Title>
          {mayAdd && (
            <Button
              variant="default"
              onClick={() => {
                setNotice(null);
                setAdding(true);
              }}
            >
              Add registration
            </Button>
          )}
        </Group>

        {notice?.approvalId && (
          <SentForApproval title="Sent for verification" approvalId={notice.approvalId} onClose={() => setNotice(null)}>
            {notice.text}
          </SentForApproval>
        )}
        {notice && !notice.approvalId && (
          <Alert color={notice.done ? "green" : "yellow"} role="status" withCloseButton onClose={() => setNotice(null)} closeButtonLabel="Dismiss">
            {notice.text}
          </Alert>
        )}

        {query.error ? (
          <LoadError error={query.error} onRetry={() => query.refetch()} />
        ) : !query.data ? (
          <Center>
            <Loader size="sm" />
          </Center>
        ) : rows.length === 0 ? (
          <Text size="sm" c="dimmed">
            No registration recorded
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={900}>
            <Table aria-label="Professional registrations" striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Profession</Table.Th>
                  <Table.Th>Council</Table.Th>
                  <Table.Th>Number</Table.Th>
                  <Table.Th>Registered on</Table.Th>
                  <Table.Th>Last valid day</Table.Th>
                  <Table.Th>Status</Table.Th>
                  <Table.Th>Entered by</Table.Th>
                  <Table.Th>Verified by</Table.Th>
                  {anyRevocable && <Table.Th aria-label="Actions" />}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td>{professionWords(r.profession)}</Table.Td>
                    <Table.Td>{r.council}</Table.Td>
                    <Table.Td ff="monospace">{r.registrationNo}</Table.Td>
                    <Table.Td>{formatDay(r.registeredOn) || "Not recorded"}</Table.Td>
                    <Table.Td>{formatDay(r.validUntil) || "None recorded"}</Table.Td>
                    <Table.Td>
                      <Stack gap={4} align="flex-start">
                        <RegistrationStatus registration={r} today={today} />
                        {r.status === "PENDING" && r.approvalId && <RequestLink approvalId={r.approvalId}>Open the request</RequestLink>}
                      </Stack>
                    </Table.Td>
                    <Table.Td>{r.enteredBy?.displayName ?? "-"}</Table.Td>
                    <Table.Td>{r.verifiedBy?.displayName ?? "-"}</Table.Td>
                    {anyRevocable && (
                      <Table.Td>
                        {revocable(r) && (
                          <Button size="compact-sm" variant="subtle" color="red" aria-label={`Revoke registration ${r.registrationNo}`} onClick={() => setRevoking(r)}>
                            Revoke
                          </Button>
                        )}
                      </Table.Td>
                    )}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Stack>

      {mayAdd && (
        <AddRegistrationDialog
          staff={staff}
          opened={adding}
          onClose={() => setAdding(false)}
          onSent={({ approvalId, profession }) => {
            setAdding(false);
            const text = `The ${professionWords(profession)} registration of ${staff.fullName} waits for an HR manager to verify it (never the person who entered it). It does not count until then.`;
            setNotice(approvalId ? { text, approvalId } : { text });
          }}
        />
      )}
      {mayManage && (
        <RevokeRegistrationDialog
          staff={staff}
          registration={revoking}
          onClose={() => setRevoking(null)}
          onRevoked={(r, response) => {
            setRevoking(null);
            setNotice(revokedNotice(r, response, staff.fullName));
          }}
        />
      )}
    </Card>
  );
}
