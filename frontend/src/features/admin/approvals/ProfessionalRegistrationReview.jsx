// What the verifier reads before deciding an hr.professional_registration
// request (GET /approvals/:id, spec phase-0-professional-registration.md
// section 3): the staff member, the registration as HR entered it (with the
// name it was entered under: it counts only while the staff record keeps that
// name), the line
// that says to check it against the council's register or the certificate,
// a warning when the same number is recorded for other staff, and why the
// request can no longer be approved (blockedBy). The registered person never
// decides it (the server refuses, and offers them no decision): the screen
// says why. Approving asks for the password again.
import { Alert, Anchor, List, Paper, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { ADMIN_PERMISSIONS } from "../permissions.js";
import { professionWords, REGISTRATION_BLOCKED_WORDS, registrationStatusWords, staffStatusWords } from "../words.js";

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

/** A staff member's name, linked to their record for those who may read staff records. */
function StaffName({ id, name, mayOpen }) {
  if (!name) return "-";
  return mayOpen && id ? (
    <Anchor component={Link} to={`/admin/staff/${id}`} size="sm">
      {name}
    </Anchor>
  ) : (
    name
  );
}

export function ProfessionalRegistrationReview({ request, detail }) {
  const { user, can } = useAuth();
  const mayOpenStaff = can(ADMIN_PERMISSIONS.staffRead, { hospitalWide: true });
  const staff = detail?.staff ?? null;
  const registration = detail?.registration ?? null;
  const elsewhere = Array.isArray(detail?.sameNumberElsewhere) ? detail.sameNumberElsewhere : [];
  const blocked = request.blockedBy ?? detail?.blockedBy ?? null;
  const waiting = request.status === "PENDING";
  const aboutYou = Boolean(staff?.id) && staff.id === user.staffId;
  const profession = professionWords(registration?.profession);
  const who = request.requestedBy?.displayName ?? "Someone";

  return (
    <Stack gap="sm">
      <Text fw={500}>
        {who} entered a {profession} registration for {staff?.fullName ?? "a staff member"}. It counts only once someone else verifies it.
      </Text>

      {waiting && aboutYou && (
        <Alert color="gray" role="note">
          This registration is your own, so you cannot approve or reject it. Another person who may verify registrations (an HR manager) decides it.
        </Alert>
      )}

      {blocked && (
        <Alert color="orange" role="status" title="This request can no longer be approved">
          {REGISTRATION_BLOCKED_WORDS[blocked] ?? "The staff record or the registration has changed since this was entered."}{" "}
          {blocked === "registration_expired"
            ? "Reject it; HR enters the renewed registration."
            : blocked === "staff_renamed"
              ? "Reject it; HR enters it again under the current name."
              : "Reject it with a note if needed."}
        </Alert>
      )}

      {elsewhere.length > 0 && (
        <Alert color="orange" role="note" title="The same number is recorded for other staff">
          <Stack gap={4}>
            <Text size="sm">
              This {profession} registration number is also recorded for the staff below. Numbers are unique only within one council: check that this
              is not a mistake before approving.
            </Text>
            <List size="sm" aria-label="Same number recorded for">
              {elsewhere.map((o, i) => (
                <List.Item key={`${o.staffId}-${i}`}>
                  <Text span ff="monospace" size="sm">
                    {o.employeeNo}
                  </Text>{" "}
                  <StaffName id={o.staffId} name={o.fullName} mayOpen={mayOpenStaff} />, {o.council} ({registrationStatusWords(o.status).toLowerCase()})
                </List.Item>
              ))}
            </List>
          </Stack>
        </Alert>
      )}

      <Paper withBorder p="md">
        <Stack gap="md">
          <Stack gap="sm">
            <Title order={3} size="h5">
              Staff member
            </Title>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <Field label="Employee number">
                <Text span ff="monospace" size="sm">
                  {staff?.employeeNo ?? "-"}
                </Text>
              </Field>
              <Field label="Name">
                <StaffName id={staff?.id} name={staff?.fullName} mayOpen={mayOpenStaff} />
              </Field>
              <Field label="Designation">{staff?.designation?.name ?? "-"}</Field>
              <Field label="Department">{staff?.department?.name ?? "No department"}</Field>
              <Field label="Status">{staff ? staffStatusWords(staff.status) : "-"}</Field>
            </SimpleGrid>
          </Stack>

          <Stack gap="sm">
            <Title order={3} size="h5">
              Registration
            </Title>
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <Field label="Profession">{profession}</Field>
              <Field label="Name on the registration">{registration?.registeredName || "-"}</Field>
              <Field label="Issuing council">{registration?.council ?? "-"}</Field>
              <Field label="Registration number">
                <Text span ff="monospace" size="sm">
                  {registration?.registrationNo ?? "-"}
                </Text>
              </Field>
              <Field label="Registration date">{formatDay(registration?.registeredOn) || "Not recorded"}</Field>
              <Field label="Last valid day">{formatDay(registration?.validUntil) || "None recorded"}</Field>
            </SimpleGrid>
          </Stack>

          {waiting && (
            <Stack gap={4}>
              <Text size="sm" fw={500}>
                Before approving, check the number and dates against the council&apos;s register or the original certificate.
              </Text>
              <Text size="sm" c="dimmed">
                Approving makes the registration count at once: a clinical role that needs it starts working for this person. You confirm your password
                first.
              </Text>
            </Stack>
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
