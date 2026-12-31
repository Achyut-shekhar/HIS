// The re-authentication dialog (D6), for the whole signed-in frame. A write
// hook wrapped in withReauth (reauth.js) calls confirmIdentity() when the
// server answers reauth_required: the dialog opens and asks for the password,
// and the two-step code (or a recovery code) when the user has two-step login.
// confirmIdentity() resolves true once POST /auth/reauth accepted them, false
// when the user cancels (or the frame goes away). Several writes refused at
// once share one dialog.
//
// What is typed lives only in this dialog's state and in the reauth
// mutation's variables (gcTime 0); both go when the dialog closes.
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Group, Modal, PasswordInput, Stack, Text, Title } from "@mantine/core";
import { reauthRequest } from "@his/shared/contracts/auth";
import { PROBLEM } from "@his/shared/problems";
import { describeError, fieldErrors as toFieldErrors } from "../../../shared/errors.js";
import { useAuth } from "./AuthProvider.jsx";
import { useReauthenticate } from "./mfa.queries.js";
import { ReauthContext } from "./reauth.js";
import { CODE, missingSecondFactor, secondFactorBody, TwoStepCodeField } from "./TwoStepCodeField.jsx";

export function ReauthProvider({ children }) {
  const pending = useRef(null); // { promise, resolve } while the dialog is open
  const [opened, setOpened] = useState(false);

  const confirmIdentity = useCallback(() => {
    if (!pending.current) {
      let resolve;
      const promise = new Promise((r) => {
        resolve = r;
      });
      pending.current = { promise, resolve };
      setOpened(true);
    }
    return pending.current.promise;
  }, []);

  const settle = useCallback((confirmed) => {
    const open = pending.current;
    pending.current = null;
    setOpened(false);
    open?.resolve(confirmed);
  }, []);

  // The frame is going (logged out): whatever waits is not confirmed.
  useEffect(
    () => () => {
      pending.current?.resolve(false);
      pending.current = null;
    },
    [],
  );

  return (
    <ReauthContext.Provider value={confirmIdentity}>
      {children}
      <Modal
        opened={opened}
        onClose={() => settle(false)}
        closeOnClickOutside={false}
        centered
        title={
          <Title order={4} component="span">
            Confirm it is you
          </Title>
        }
      >
        {opened && <ReauthForm onConfirmed={() => settle(true)} onCancel={() => settle(false)} />}
      </Modal>
    </ReauthContext.Provider>
  );
}

/** Which of this form's fields a 422 field (or a contract issue path) belongs to. */
const FIELD = Object.freeze({ password: "password", code: "second", recoveryCode: "second" });

function ReauthForm({ onConfirmed, onCancel }) {
  const { mfa } = useAuth();
  const reauth = useReauthenticate();
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState(CODE);
  const [second, setSecond] = useState("");
  const [errors, setErrors] = useState({});
  // /auth/me can be behind (two-step login set up in another tab): when the
  // server asks for the code (422 on code), the code field shows from then on.
  const [askedForCode, setAskedForCode] = useState(false);
  const withCode = mfa.enrolled || askedForCode;

  function submit(event) {
    event.preventDefault();
    reauth.reset();
    const found = {};
    if (password === "") found.password = "Enter your password";
    if (withCode && second.trim() === "") found.second = missingSecondFactor(mode);
    const parsed = reauthRequest.safeParse({ password, ...(withCode ? secondFactorBody(mode, second) : {}) });
    if (!parsed.success) for (const i of parsed.error.issues) found[FIELD[i.path[0]] ?? "password"] ??= i.message;
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    reauth.mutate(parsed.data, {
      onSuccess: () => onConfirmed(),
      onError: (error) => {
        setPassword("");
        setSecond("");
        if (error?.code === PROBLEM.VALIDATION_FAILED && Object.keys(toFieldErrors(error)).some((field) => FIELD[field] === "second")) {
          setAskedForCode(true);
        }
      },
    });
  }

  const err = reauth.error;
  const serverFields = err?.code === PROBLEM.VALIDATION_FAILED ? Object.entries(toFieldErrors(err)) : [];
  const shown = { ...errors };
  for (const [field, message] of serverFields) shown[FIELD[field] ?? "password"] ??= message;
  const message = err && serverFields.length === 0 ? describeError(err).message : null;

  return (
    <form onSubmit={submit} noValidate aria-label="Confirm it is you">
      <Stack>
        <Text size="sm">
          {withCode
            ? "This action needs your password and the code from your authenticator app again."
            : "This action needs your password again."}{" "}
          Nothing has been changed yet.
        </Text>
        {message && (
          <Alert color="red" role="alert">
            {message}
          </Alert>
        )}
        <PasswordInput
          label="Your password"
          autoComplete="current-password"
          data-autofocus
          value={password}
          error={shown.password}
          disabled={reauth.isPending}
          onChange={(e) => {
            const { value } = e.currentTarget;
            setPassword(value);
          }}
        />
        {withCode && (
          <TwoStepCodeField
            mode={mode}
            onModeChange={(m) => {
              setMode(m);
              setSecond("");
            }}
            value={second}
            onChange={setSecond}
            error={shown.second}
            disabled={reauth.isPending}
          />
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" onClick={onCancel} disabled={reauth.isPending}>
            Cancel
          </Button>
          <Button type="submit" loading={reauth.isPending}>
            Confirm
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
