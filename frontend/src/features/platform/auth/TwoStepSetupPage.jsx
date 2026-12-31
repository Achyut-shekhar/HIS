// Set up two-step login (/account/two-step). It is also the enrol gate: a
// user holding a role that needs two-step login is kept here (RequireAuth),
// in the bare frame, until it is set up.
//
// 1. "Show the QR code" asks the server for a new secret (it replaces any
//    unconfirmed one). The QR code is drawn here, in the browser, from the
//    otpauth URI (qrcode.react: nothing is sent anywhere); the secret is
//    shown too, for typing into the app by hand.
// 2. The first code from the app turns two-step login on, and the server
//    answers with the recovery codes.
// 3. The recovery codes dialog: copy or print, tick "I have saved these
//    codes", Done. Only then does the gate lift and Home open.
//
// The secret, the URI and the codes are only in the two mutations' results
// (gcTime 0); Done resets both, so nothing of them stays in memory.
import { useState } from "react";
import { Alert, Anchor, Box, Button, Code, Group, List, Paper, Stack, Text, TextInput, Title } from "@mantine/core";
import { QRCodeSVG } from "qrcode.react";
import { Link, Navigate } from "react-router";
import { totpCode } from "@his/shared/contracts/auth";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth, useLogout } from "./AuthProvider.jsx";
import { SECURITY } from "./crumbs.js";
import { useConfirmEnrolment, useStartEnrolment } from "./mfa.queries.js";
import { notConfirmed } from "./reauth.js";
import { RecoveryCodesDialog } from "./RecoveryCodesDialog.jsx";

/** The secret in groups of four, as authenticator apps show it. */
export function groupSecret(secret) {
  return String(secret ?? "")
    .replace(/\s+/g, "")
    .replace(/(.{4})(?=.)/g, "$1 ");
}

/** Only a TOTP provisioning URI is drawn as a QR code. */
const isOtpauthUri = (uri) => typeof uri === "string" && uri.startsWith("otpauth://totp/") && uri.length <= 512;

// Setting it up by choice asks for the password first (D6); cancelling that leaves nothing changed.
const NOT_CONFIRMED = "Nothing was changed: confirm it is you (your password) to set up two-step login.";

const CONFIRM_WORDS = Object.freeze({
  [PROBLEM.REAUTH_REQUIRED]: NOT_CONFIRMED,
  [PROBLEM.MFA_CODE_INVALID]: "That code did not work. Check that the phone's clock is right, then enter the newest code from the app.",
  [PROBLEM.CONFLICT]: "Two-step login is already on for your login.",
});

export function TwoStepSetupPage() {
  const { mfa, mustEnrol, enrolmentDone } = useAuth();
  const logout = useLogout();
  const start = useStartEnrolment();
  const confirm = useConfirmEnrolment();
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState(null);
  const [finished, setFinished] = useState(false);
  const [cameForGate] = useState(mustEnrol); // kept here by the gate, or came from Security

  // Done: on once the gate has lifted (the guard reads the same user).
  if (finished && !mustEnrol) return <Navigate to={cameForGate ? "/" : "/account/security"} replace />;

  const forced = mustEnrol;
  const codes = confirm.data?.recoveryCodes ?? null;

  function begin() {
    confirm.reset();
    setCode("");
    setCodeError(null);
    start.mutate();
  }

  function turnOn(event) {
    event.preventDefault();
    confirm.reset();
    const parsed = totpCode.safeParse(code);
    if (!parsed.success) {
      setCodeError(parsed.error.issues[0]?.message ?? "Enter the 6-digit code from your authenticator app");
      return;
    }
    setCodeError(null);
    confirm.mutate({ code: parsed.data }, { onError: () => setCode("") });
  }

  function done() {
    const fresh = confirm.data?.me ?? null;
    confirm.reset();
    start.reset();
    setCode("");
    enrolmentDone(fresh);
    setFinished(true);
  }

  const header = (
    <PageHeader title="Set up two-step login" parents={forced ? [] : [SECURITY]} current={forced ? null : "Set up two-step login"}>
      <Text c="dimmed" size="sm">
        {forced
          ? "Your work needs two-step login: after your password, you enter a code from an app on your phone. Set it up before you continue."
          : "After your password, you will enter a code from an app on your phone."}
      </Text>
    </PageHeader>
  );

  if (mfa.enrolled && !codes && !finished) {
    return (
      <Stack maw={640}>
        {header}
        <Alert color="green" role="status">
          Two-step login is already on for your login.{" "}
          <Anchor component={Link} to="/account/security">
            Open Security
          </Anchor>
        </Alert>
      </Stack>
    );
  }

  const secret = start.data;
  const startError = start.error ? { message: notConfirmed(start.error) ? NOT_CONFIRMED : describeError(start.error).message } : null;
  const confirmError = confirm.error ? (CONFIRM_WORDS[confirm.error.code] ?? describeError(confirm.error).message) : null;

  return (
    <Stack maw={640}>
      {header}
      <Paper withBorder p="lg" radius="md">
        <Stack>
          <Title order={3} size="h4">
            1. Install an authenticator app
          </Title>
          <Text size="sm">
            On your phone, install an authenticator app if you do not have one (for example Google Authenticator, Microsoft Authenticator or FreeOTP).
          </Text>

          <Title order={3} size="h4">
            2. Add GEIMS HIS to the app
          </Title>
          {!secret && (
            <Group>
              <Button onClick={begin} loading={start.isPending}>
                Show the QR code
              </Button>
            </Group>
          )}
          {startError && (
            <Alert color="red" role="alert">
              {startError.message}
            </Alert>
          )}
          {secret && (
            <Stack gap="sm">
              <Text size="sm">In the app, choose to add an account and scan this QR code with the phone&apos;s camera.</Text>
              {isOtpauthUri(secret.otpauthUri) ? (
                <Box bg="white" p="sm" w="fit-content" style={{ border: "1px solid var(--mantine-color-gray-3)", borderRadius: "var(--mantine-radius-md)" }}>
                  <QRCodeSVG value={secret.otpauthUri} size={200} level="M" marginSize={2} title="QR code to add GEIMS HIS to your authenticator app" />
                </Box>
              ) : (
                <Alert color="orange" role="alert">
                  The QR code cannot be shown. Type the key below into the app instead.
                </Alert>
              )}
              <Text size="sm">If you cannot scan it, choose to enter a setup key and type this key (time-based):</Text>
              <Code block fz="lg" aria-label="Setup key">
                {groupSecret(secret.secret)}
              </Code>
              <List size="sm">
                <List.Item>Account name: your username</List.Item>
                <List.Item>Do not share this key or the QR code with anyone.</List.Item>
              </List>
            </Stack>
          )}

          <Title order={3} size="h4">
            3. Enter the code the app shows
          </Title>
          <form onSubmit={turnOn} noValidate aria-label="Turn on two-step login">
            <Stack>
              {confirmError && (
                <Alert color="red" role="alert">
                  {confirmError}
                </Alert>
              )}
              <TextInput
                label="6-digit code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                spellCheck={false}
                maxLength={32}
                maw={240}
                value={code}
                error={codeError}
                disabled={!secret || confirm.isPending}
                onChange={(e) => {
                  const { value } = e.currentTarget;
                  setCode(value);
                }}
              />
              <Group>
                <Button type="submit" loading={confirm.isPending} disabled={!secret}>
                  Turn on two-step login
                </Button>
                {secret && (
                  <Button variant="subtle" onClick={begin} disabled={start.isPending || confirm.isPending}>
                    Start again with a new QR code
                  </Button>
                )}
              </Group>
            </Stack>
          </form>
        </Stack>
      </Paper>
      {forced && (
        <Group>
          <Button variant="subtle" color="gray" loading={logout.isPending} onClick={() => logout.mutate()}>
            Log out
          </Button>
        </Group>
      )}
      <RecoveryCodesDialog opened={Boolean(codes)} codes={codes} onDone={done} />
    </Stack>
  );
}
