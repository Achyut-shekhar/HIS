// The login's second step (/login/verify): after a correct password for a
// user with two-step login, the server holds a short-lived challenge (in an
// httpOnly cookie this page never sees) and no session exists yet. The user
// types the 6-digit code from the authenticator app, or a recovery code.
//
// - A wrong code: said so, the box is emptied, try again (the server counts it).
// - The challenge is dead (timed out, used, or 5 wrong codes): back to the
//   password step.
// - Opened without a password step (no navigation state): the login page.
import { useState } from "react";
import { Alert, Anchor, Button, Stack, Text, Title } from "@mantine/core";
import { Link, Navigate, useLocation } from "react-router";
import { loginVerifyRequest } from "@his/shared/contracts/auth";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { Wordmark } from "../../../shared/Wordmark.jsx";
import { AuthShell } from "./AuthShell.jsx";
import { useAuth, useLoginVerify } from "./AuthProvider.jsx";
import { CODE, missingSecondFactor, secondFactorBody, TwoStepCodeField } from "./TwoStepCodeField.jsx";

const WORDS = Object.freeze({
  [PROBLEM.MFA_CODE_INVALID]: "That code did not work. Enter the newest code from the app (or another recovery code).",
  [PROBLEM.LOGIN_CHALLENGE_EXPIRED]: "This login has timed out or had too many wrong codes. Log in again with your password.",
});

export function LoginVerifyPage() {
  const { user } = useAuth();
  const verify = useLoginVerify();
  const location = useLocation();
  const [mode, setMode] = useState(CODE);
  const [value, setValue] = useState("");
  const [fieldError, setFieldError] = useState(null);

  // Logged in (verify cached /auth/me): on to where the user was going.
  if (user) return <Navigate to={location.state?.from ?? "/"} replace />;
  if (!location.state?.secondStep) return <Navigate to="/login" replace />;

  function submit(event) {
    event.preventDefault();
    verify.reset();
    if (value.trim() === "") {
      setFieldError(missingSecondFactor(mode));
      return;
    }
    const parsed = loginVerifyRequest.safeParse(secondFactorBody(mode, value));
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? missingSecondFactor(mode));
      return;
    }
    setFieldError(null);
    verify.mutate(parsed.data, { onError: () => setValue("") });
  }

  const err = verify.error;
  const expired = err?.code === PROBLEM.LOGIN_CHALLENGE_EXPIRED;
  const message = err ? (WORDS[err.code] ?? describeError(err).message) : null;

  return (
    <AuthShell>
      <form onSubmit={submit} noValidate aria-label="Two-step login">
        <Stack>
          <div>
            <Wordmark size="lg" />
            <Title order={2} size="h3">
              Two-step login
            </Title>
            <Text c="dimmed" size="sm">
              Your password was right. Now enter the code from the authenticator app on your phone.
            </Text>
          </div>
          {message && (
            <Alert color="red" role="alert">
              {message}
            </Alert>
          )}
          {expired ? (
            <Button component={Link} to="/login" replace state={location.state?.from ? { from: location.state.from } : undefined} size="md">
              Log in again
            </Button>
          ) : (
            <>
              <TwoStepCodeField
                mode={mode}
                onModeChange={(m) => {
                  setMode(m);
                  setValue("");
                  setFieldError(null);
                  verify.reset();
                }}
                value={value}
                onChange={setValue}
                error={fieldError}
                disabled={verify.isPending}
                autoFocus
              />
              <Button type="submit" loading={verify.isPending} size="md">
                Verify
              </Button>
              <Anchor component={Link} to="/login" replace size="sm" ta="center">
                Start again with the password
              </Anchor>
            </>
          )}
        </Stack>
      </form>
    </AuthShell>
  );
}
