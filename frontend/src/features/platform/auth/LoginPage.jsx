import { useState } from "react";
import { Alert, Button, Code, PasswordInput, Stack, Text, TextInput, Title } from "@mantine/core";
import { Navigate, useLocation } from "react-router";
import { loginRequest } from "@his/shared/contracts/auth";
import { describeError, sessionEndedMessage } from "../../../shared/errors.js";
import { Wordmark } from "../../../shared/Wordmark.jsx";
import { AuthShell } from "./AuthShell.jsx";
import { DemoLoginsPanel } from "./DemoLoginsPanel.jsx";
import { useAuth, useLogin } from "./AuthProvider.jsx";

export function LoginPage() {
  const { user, endedBy } = useAuth();
  const login = useLogin();
  const location = useLocation();
  const [values, setValues] = useState({ username: "", password: "" });
  const [fieldErrors, setFieldErrors] = useState({});
  // Read the value now: React runs the updater later, after the browser has
  // reset event.currentTarget to null (lint rule in eslint.config.js).
  const set = (field) => (event) => {
    const { value } = event.currentTarget;
    setValues((v) => ({ ...v, [field]: value }));
  };

  // A successful login caches /auth/me, and this redirect follows from it. (Not a
  // navigate() in onSuccess: that can run before the guards see the new user.)
  if (user) return <Navigate to={location.state?.from ?? "/"} replace />;
  // Two-step login: the password was right; the code is asked on its own page.
  // The navigation state holds only where the user was going and this flag.
  if (login.data?.secondStep) {
    return <Navigate to="/login/verify" state={{ from: location.state?.from, secondStep: true }} />;
  }

  function submit(event) {
    event.preventDefault();
    login.reset(); // the last attempt's error goes, as the form is checked again
    const parsed = loginRequest.safeParse(values); // same schema the API uses
    if (!parsed.success) {
      setFieldErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])));
      return;
    }
    setFieldErrors({});
    login.mutate(parsed.data, { onError: () => setValues((v) => ({ ...v, password: "" })) });
  }

  // A demo copy's "Use" (DemoLoginsPanel): the form is filled and the last error goes; the visitor still presses Log in.
  function pick({ username, password }) {
    login.reset();
    setFieldErrors({});
    setValues({ username, password });
  }

  const error = login.error ? describeError(login.error) : null;
  return (
    <AuthShell>
      <form onSubmit={submit} noValidate>
        <Stack>
          <div>
            <Wordmark size="lg" />
            <Title order={2} size="h3">
              Hospital Information System
            </Title>
            <Text c="dimmed" size="sm">
              Staff login
            </Text>
          </div>
          {!error && endedBy && (
            <Alert color="yellow" role="status">
              {sessionEndedMessage(endedBy)}
            </Alert>
          )}
          {error && (
            <Alert color="red" role="alert">
              {error.message}
              {error.reference && (
                <Text size="xs" mt={4}>
                  Reference for IT: <Code>{error.reference}</Code>
                </Text>
              )}
            </Alert>
          )}
          <TextInput
            label="Username"
            autoComplete="username"
            autoFocus
            value={values.username}
            error={fieldErrors.username}
            onChange={set("username")}
          />
          <PasswordInput
            label="Password"
            autoComplete="current-password"
            value={values.password}
            error={fieldErrors.password}
            onChange={set("password")}
          />
          <Button type="submit" loading={login.isPending} size="md">
            Log in
          </Button>
        </Stack>
      </form>
      <DemoLoginsPanel onPick={pick} />
    </AuthShell>
  );
}
