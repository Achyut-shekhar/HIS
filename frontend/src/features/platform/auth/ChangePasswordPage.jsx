// Change the password, inside the signed-in frame. A forced change (a new or
// reset login) shows no breadcrumbs, and its own Log out: the frame offers
// nothing else until it is done.
import { useState } from "react";
import { Alert, Button, Paper, PasswordInput, Stack, Text } from "@mantine/core";
import { Navigate } from "react-router";
import { changePasswordRequest, PASSWORD_MIN_LENGTH } from "@his/shared/contracts/auth";
import { describeError, fieldErrors as toFieldErrors } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth, useChangePassword, useLogout } from "./AuthProvider.jsx";

export function ChangePasswordPage() {
  const { user } = useAuth();
  const changePassword = useChangePassword();
  const logout = useLogout();
  const [values, setValues] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const [fieldErrors, setFieldErrors] = useState({});
  // Read the value now: React runs the updater later, after the browser has
  // reset event.currentTarget to null (lint rule in eslint.config.js).
  const set = (k) => (e) => {
    const { value } = e.currentTarget;
    setValues((v) => ({ ...v, [k]: value }));
  };

  function submit(event) {
    event.preventDefault();
    changePassword.reset(); // the last attempt's error goes, as the form is checked again
    if (values.newPassword !== values.confirm) {
      setFieldErrors({ confirm: "The two new passwords do not match" });
      return;
    }
    const parsed = changePasswordRequest.safeParse({ currentPassword: values.currentPassword, newPassword: values.newPassword });
    if (!parsed.success) {
      setFieldErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])));
      return;
    }
    setFieldErrors({});
    changePassword.mutate(parsed.data);
  }

  // Done: go on once this screen sees the new /auth/me (cached by the
  // mutation). Waiting for the user, not only for the mutation, matters: the
  // guard sends anyone who must still change the password back here, and it
  // reads the same user. (A navigate() in onSuccess raced it and lost.)
  if (changePassword.isSuccess && user && !user.mustChangePassword) return <Navigate to="/" replace />;

  // A 422 from the server shows on its fields; any other failure as one message.
  const serverError = changePassword.error;
  const serverFieldErrors = serverError?.errors?.length ? toFieldErrors(serverError) : {};
  const error = serverError && !serverError.errors?.length ? describeError(serverError).message : null;
  const shown = { ...fieldErrors, ...serverFieldErrors };

  const forced = Boolean(user?.mustChangePassword);
  return (
    <Stack maw={460}>
      <PageHeader title="Change your password" current={forced ? null : "Change password"}>
        <Text c="dimmed" size="sm">
          {forced ? "You must set your own password before you continue." : "Every other session on other computers will be logged out."}
        </Text>
      </PageHeader>
      <Paper withBorder p="xl" radius="md">
        <form onSubmit={submit} noValidate>
          <Stack>
            {error && <Alert color="red">{error}</Alert>}
            <PasswordInput label="Current password" autoComplete="current-password" value={values.currentPassword} error={shown.currentPassword} onChange={set("currentPassword")} />
            <PasswordInput
              label="New password"
              description={`At least ${PASSWORD_MIN_LENGTH} characters; a short sentence is easiest to remember`}
              autoComplete="new-password"
              value={values.newPassword}
              error={shown.newPassword}
              onChange={set("newPassword")}
            />
            <PasswordInput label="Repeat new password" autoComplete="new-password" value={values.confirm} error={shown.confirm} onChange={set("confirm")} />
            <Button type="submit" loading={changePassword.isPending}>
              Change password
            </Button>
            {forced && (
              <Button variant="subtle" color="gray" loading={logout.isPending} onClick={() => logout.mutate()}>
                Log out
              </Button>
            )}
          </Stack>
        </form>
      </Paper>
    </Stack>
  );
}
