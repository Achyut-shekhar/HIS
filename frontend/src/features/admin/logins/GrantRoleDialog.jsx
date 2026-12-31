// Grant a role (IT, POST /admin/users/:id/grants): the roles suggested by the
// staff member's designation first (D11; IT still chooses), for the whole
// hospital or one unit, with an optional last day. A role that needs two-step
// login says the person will set it up. Granting needs the password confirmed
// recently (D6): the re-authentication dialog asks, and the same request
// (same Idempotency-Key) is sent once more.
//
// A clinical role (requiredProfession set) needs a current verified
// registration of that profession (spec phase-0-professional-registration.md,
// R9): when the login's registrations hold one, the dialog says until when;
// otherwise the role is marked "Needs a verified ... registration", Grant
// stays disabled, and the dialog says how HR makes one. The server refuses
// it anyway (409 registration_required), said in the same words.
//
// A privileged role (grantNeedsApproval) is marked "needs approval by another
// IT admin" in the list and when chosen, and its button says "Send for
// approval": the server answers 202 with an approval request and gives
// nothing yet (onSent), never "granted". A request already waiting for the
// same login is said in words, with a link to it when the server names it.
import { useState } from "react";
import { Alert, Button, Group, Modal, NativeSelect, Radio, Stack, Text, TextInput, Title } from "@mantine/core";
import { grantRoleRequest } from "@his/shared/contracts/admin";
import { addDays, hospitalDate, isDateOnly, startOfHospitalDay } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { useAuth } from "../../platform/auth/index.js";
import { sentForApproval, useDesignations, useGrantRole, useRoles, useUnits, waitingRequestId } from "../admin.queries.js";
import { LoadError } from "../components/LoadError.jsx";
import { RequestLink } from "../components/SentForApproval.jsx";
import { ADMIN_PERMISSIONS } from "../permissions.js";
import { approvalRefusalText, needsRegistrationWords, REGISTRATION_HOW, registrationRequiredText, verifiedRegistrationWords } from "../words.js";

/** The mark of a role only another IT administrator can let through. */
export const NEEDS_APPROVAL = "Needs approval by another IT admin";

/**
 * The login's current registration of `profession` (LoginDetail registrations:
 * [{ profession, validUntil }]), the one valid longest (no last valid day
 * first); null when it has none.
 */
export function currentRegistration(registrations, profession) {
  const held = (registrations ?? []).filter((r) => r?.profession === profession);
  if (held.length === 0) return null;
  const reach = (r) => r.validUntil || "9999-12-31"; // YYYY-MM-DD sorts as text; none recorded lasts longest
  return held.reduce((best, r) => (reach(r) > reach(best) ? r : best));
}

/** "needs a verified Medical (doctor) registration": the mark in the role list. */
const needsMark = (profession) => {
  const words = needsRegistrationWords(profession);
  return words.charAt(0).toLowerCase() + words.slice(1);
};

/** The role choices: the designation's suggestions first, then the rest, each list by name. A clinical role without a current registration is marked. */
export function roleOptions(roles, suggestedCodes, designationName, registrations = []) {
  const byName = (a, b) => a.name.localeCompare(b.name);
  const suggested = roles.filter((r) => suggestedCodes.includes(r.code)).sort(byName);
  const others = roles.filter((r) => !suggestedCodes.includes(r.code)).sort(byName);
  const item = (r) => {
    const marks = [];
    if (r.requiredProfession && !currentRegistration(registrations, r.requiredProfession)) marks.push(needsMark(r.requiredProfession));
    if (r.grantNeedsApproval) marks.push("needs approval by another IT admin"); // not NEEDS_APPROVAL lower-cased: "IT" stays
    return { value: r.id, label: marks.length > 0 ? `${r.name} (${marks.join("; ")})` : r.name };
  };
  const groups = [];
  if (suggested.length > 0) groups.push({ group: `Suggested for ${designationName ?? "this designation"}`, items: suggested.map(item) });
  if (others.length > 0) groups.push({ group: suggested.length > 0 ? "Other roles" : "Roles", items: others.map(item) });
  return [{ value: "", label: "Choose the role" }, ...groups];
}

/** A grant's end: the start of the day after `lastDay` (hospital time), so the role lasts through that day. null for none. */
export function expiryOf(lastDay) {
  return lastDay ? startOfHospitalDay(addDays(lastDay, 1)).toISOString() : null;
}

/** onGranted(roleName): given now. onSent({ approvalId, roleName }): sent for approval, nothing given yet. */
export function GrantRoleDialog({ login, opened, onClose, onGranted, onSent }) {
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      closeOnClickOutside={false}
      size="lg"
      title={
        <Title order={4} component="span">
          Grant a role to {login.username}
        </Title>
      }
    >
      {opened && <GrantForm login={login} onCancel={onClose} onGranted={onGranted} onSent={onSent} />}
    </Modal>
  );
}

function GrantForm({ login, onCancel, onGranted, onSent }) {
  const { can } = useAuth();
  const roles = useRoles();
  const units = useUnits();
  const designations = useDesignations({ enabled: can(ADMIN_PERMISSIONS.staffRead, { hospitalWide: true }) });
  const grant = useGrantRole(login.id);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [roleId, setRoleId] = useState("");
  const [scope, setScope] = useState("hospital");
  const [unitId, setUnitId] = useState("");
  const [lastDay, setLastDay] = useState("");
  const [errors, setErrors] = useState({});

  const designation = login.staff?.designation ?? null;
  const match = designation ? (designations.data ?? []).find((d) => d.id === designation.id || d.code === designation.code) : null;
  const suggestedCodes = (match?.suggestedRoles ?? []).map((r) => r.code);
  const role = (roles.data ?? []).find((r) => r.id === roleId) ?? null;
  const pending = grant.isPending;
  const profession = role?.requiredProfession ?? null;
  const registration = profession ? currentRegistration(login.registrations, profession) : null;
  const needsRegistration = Boolean(profession) && !registration;

  function submit(event) {
    event.preventDefault();
    if (needsRegistration) return;
    grant.reset();
    const found = {};
    if (scope === "unit" && unitId === "") found.unitId = "Choose the unit";
    const today = hospitalDate();
    if (lastDay !== "" && !isDateOnly(lastDay)) found.lastDay = "Enter the last day as YYYY-MM-DD";
    else if (lastDay !== "" && lastDay < today) found.lastDay = "The last day cannot be in the past";
    const body = { roleId, unitId: scope === "unit" ? unitId || null : null, expiresAt: found.lastDay ? null : expiryOf(lastDay || null) };
    const parsed = grantRoleRequest.safeParse(body);
    if (!parsed.success) for (const i of parsed.error.issues) found[i.path[0] === "expiresAt" ? "lastDay" : i.path[0]] ??= i.message;
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const roleName = role?.name ?? "The role";
    grant.mutate(
      { body: parsed.data, idempotencyKey },
      {
        onSuccess: (result) => {
          // The answer decides, not the list: a 202 is pending even if the role did not say so.
          const approval = sentForApproval(result);
          if (approval) onSent({ approvalId: approval.id, roleName });
          else onGranted(roleName);
        },
      },
    );
  }

  const failedList = roles.error ?? units.error;
  const err = grant.error;
  const message =
    err?.code === PROBLEM.REGISTRATION_REQUIRED
      ? registrationRequiredText(err.problem?.profession ?? profession)
      : err && err.code !== PROBLEM.VALIDATION_FAILED
        ? approvalRefusalText(err)
        : null;
  const waiting = waitingRequestId(err);
  const serverFields = err?.code === PROBLEM.VALIDATION_FAILED ? Object.fromEntries(err.errors.map((e) => [e.field === "expiresAt" ? "lastDay" : e.field, e.message])) : {};
  const shown = { ...serverFields, ...errors };

  return (
    <form onSubmit={submit} noValidate aria-label="Grant a role">
      <Stack>
        {failedList && (
          <LoadError
            error={failedList}
            onRetry={() => {
              roles.refetch();
              units.refetch();
            }}
          />
        )}
        {message && (
          <Alert color="red" role="alert">
            <Stack gap={4}>
              <Text size="sm">{message}</Text>
              {waiting && <RequestLink approvalId={waiting}>Open the waiting request</RequestLink>}
            </Stack>
          </Alert>
        )}
        <NativeSelect
          label="Role"
          name="roleId"
          withAsterisk
          description={designation ? `Roles usual for a ${designation.name} come first; choose what this person's work needs.` : undefined}
          data={roleOptions(roles.data ?? [], suggestedCodes, designation?.name, login.registrations)}
          value={roleId}
          error={shown.roleId}
          disabled={pending}
          onChange={(e) => {
            const { value } = e.currentTarget;
            setRoleId(value);
          }}
        />
        {role?.description && (
          <Text size="sm" c="dimmed">
            {role.description}
          </Text>
        )}
        {registration && (
          <Alert color="green" role="note">
            {verifiedRegistrationWords(registration)}
          </Alert>
        )}
        {needsRegistration && (
          <Alert color="yellow" role="note" title={needsRegistrationWords(profession)}>
            {login.username} cannot be given {role.name} yet. {REGISTRATION_HOW}
          </Alert>
        )}
        {role?.grantNeedsApproval && (
          <Alert color="yellow" role="note" title={NEEDS_APPROVAL}>
            Granting {role.name} sends a request. {login.username} gets the role only when another IT administrator approves it.
          </Alert>
        )}
        {role?.requiresTwoFactor && (
          <Alert color="gray" role="note">
            This role needs two-step login. If {login.username} has not set it up, they must do so at their next login.
          </Alert>
        )}
        <Radio.Group label="Where" name="scope" value={scope} onChange={setScope}>
          <Group mt={4}>
            <Radio value="hospital" label="The whole hospital" disabled={pending} />
            <Radio value="unit" label="One unit" disabled={pending} />
          </Group>
        </Radio.Group>
        {scope === "unit" && (
          <NativeSelect
            label="Unit"
            name="unitId"
            withAsterisk
            data={[{ value: "", label: "Choose the unit" }, ...(units.data ?? []).map((u) => ({ value: u.id, label: u.name }))]}
            value={unitId}
            error={shown.unitId}
            disabled={pending}
            onChange={(e) => {
              const { value } = e.currentTarget;
              setUnitId(value);
            }}
          />
        )}
        <TextInput
          label="Last day (optional)"
          description="Leave empty for no end. The role ends after this day."
          name="lastDay"
          placeholder="YYYY-MM-DD"
          autoComplete="off"
          maxLength={10}
          w={240}
          value={lastDay}
          error={shown.lastDay}
          disabled={pending}
          onChange={(e) => {
            const { value } = e.currentTarget;
            setLastDay(value);
          }}
        />
        <Group justify="space-between">
          <Button variant="subtle" color="gray" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" loading={pending} disabled={needsRegistration}>
            {role?.grantNeedsApproval ? "Send for approval" : "Grant role"}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
