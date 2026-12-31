// Create a login for a staff member (IT, POST /admin/users): the username is
// suggested from the name and can be changed. The server makes the password
// (D4): the one-time password dialog shows it once, and on Done the login's
// page opens. Creating a login needs the password confirmed recently (D6):
// the re-authentication dialog asks, and the same request (same
// Idempotency-Key) is sent once more.
import { useState } from "react";
import { Alert, Button, Group, Modal, Stack, Text, TextInput, Title } from "@mantine/core";
import { useNavigate } from "react-router";
import { createLoginRequest, USERNAME_MAX_LENGTH } from "@his/shared/contracts/admin";
import { PROBLEM } from "@his/shared/problems";
import { fieldErrors } from "../../../shared/errors.js";
import { useCreateLogin } from "../admin.queries.js";
import { OneTimePasswordDialog } from "../components/OneTimePasswordDialog.jsx";
import { suggestUsername } from "../username.js";
import { refusalText } from "../words.js";

/** staff: the staff record (id, fullName). opened/onClose: the form dialog. */
export function CreateLoginDialog({ staff, opened, onClose }) {
  const navigate = useNavigate();
  const create = useCreateLogin();
  const result = create.data ?? null;

  function done() {
    const id = result?.user?.id ?? null;
    create.reset(); // the one-time password leaves memory with the mutation
    onClose();
    if (id) navigate(`/admin/logins/${id}`);
  }

  return (
    <>
      <Modal
        opened={opened && !result}
        onClose={() => {
          if (!create.isPending) onClose();
        }}
        centered
        title={
          <Title order={4} component="span">
            Create a login
          </Title>
        }
      >
        {opened && !result && <CreateLoginForm staff={staff} create={create} onCancel={onClose} />}
      </Modal>
      <OneTimePasswordDialog
        opened={Boolean(result?.oneTimePassword)}
        username={result?.user?.username ?? ""}
        password={result?.oneTimePassword ?? ""}
        onDone={done}
      />
      {/* A replayed create (the same attempt sent again) does not carry the password a second time. */}
      <Modal
        opened={Boolean(result) && !result.oneTimePassword}
        onClose={done}
        centered
        title={
          <Title order={4} component="span">
            Login created
          </Title>
        }
      >
        <Stack>
          <Text size="sm">The login was already created. Reset its password on the login&apos;s page to get a new one-time password.</Text>
          <Group justify="flex-end">
            <Button onClick={done}>Open the login</Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

function CreateLoginForm({ staff, create, onCancel }) {
  const [username, setUsername] = useState(() => suggestUsername(staff.fullName));
  const [error, setError] = useState(null);
  // One attempt, one key: every send of this form (the retry after the
  // password check included) carries it; a new dialog is a new attempt.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  function submit(event) {
    event.preventDefault();
    create.reset();
    const parsed = createLoginRequest.safeParse({ staffId: staff.id, username });
    if (!parsed.success) {
      setError(parsed.error.issues.find((i) => i.path[0] === "username")?.message ?? parsed.error.issues[0]?.message);
      return;
    }
    setError(null);
    create.mutate({ ...parsed.data, idempotencyKey });
  }

  const err = create.error;
  const serverField = err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err).username : null;
  const taken = err?.code === PROBLEM.DUPLICATE ? "This username is taken; choose another" : null;
  const fieldError = error ?? serverField ?? taken;
  const message = err && !serverField && !taken ? refusalText(err) : null;

  return (
    <form onSubmit={submit} noValidate aria-label="Create a login">
      <Stack>
        <Text size="sm">
          A login for <strong>{staff.fullName}</strong>. The system makes a one-time password; they set their own at their first login.
        </Text>
        {message && (
          <Alert color="red" role="alert">
            {message}
          </Alert>
        )}
        <TextInput
          label="Username"
          description="Suggested from the name; lower-case letters, digits, dots, hyphens or underscores"
          name="username"
          autoComplete="off"
          spellCheck={false}
          maxLength={USERNAME_MAX_LENGTH + 8}
          data-autofocus
          value={username}
          error={fieldError}
          disabled={create.isPending}
          onChange={(e) => {
            const { value } = e.currentTarget;
            setUsername(value);
          }}
        />
        <Group justify="space-between">
          <Button variant="subtle" color="gray" onClick={onCancel} disabled={create.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={create.isPending}>
            Create login
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
