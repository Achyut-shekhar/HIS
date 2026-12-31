// The second step of proving who you are: the 6-digit code from the
// authenticator app, or (from the link under it) one of the saved recovery
// codes. Used by the login's second step and the re-authentication dialog.
// The typed value is the caller's state; it never leaves the screen except
// in the request that checks it.
import { Button, Stack, TextInput } from "@mantine/core";

export const CODE = "code";
export const RECOVERY = "recovery";

/** The request fields for what was typed: { code } or { recoveryCode }. */
export function secondFactorBody(mode, value) {
  return mode === RECOVERY ? { recoveryCode: value } : { code: value };
}

/** The message when nothing was typed. */
export function missingSecondFactor(mode) {
  return mode === RECOVERY ? "Enter one of your recovery codes" : "Enter the 6-digit code from your authenticator app";
}

/** mode: CODE or RECOVERY; onModeChange(mode) clears nothing itself (the caller decides). */
export function TwoStepCodeField({ mode, onModeChange, value, onChange, error, disabled = false, autoFocus = false }) {
  const isCode = mode !== RECOVERY;
  return (
    <Stack gap={4}>
      <TextInput
        key={mode}
        name={isCode ? "code" : "recoveryCode"}
        label={isCode ? "6-digit code" : "Recovery code"}
        description={isCode ? "From the authenticator app on your phone" : "One of the codes you saved when you set up two-step login, such as ABCDE-FGH23"}
        inputMode={isCode ? "numeric" : "text"}
        autoComplete={isCode ? "one-time-code" : "off"}
        spellCheck={false}
        maxLength={isCode ? 32 : 40}
        data-autofocus={autoFocus || undefined}
        autoFocus={autoFocus}
        value={value}
        error={error}
        disabled={disabled}
        onChange={(e) => {
          const { value: typed } = e.currentTarget;
          onChange(typed);
        }}
      />
      <div>
        <Button variant="subtle" size="compact-sm" disabled={disabled} onClick={() => onModeChange(isCode ? RECOVERY : CODE)}>
          {isCode ? "Use a recovery code instead" : "Use the code from the app instead"}
        </Button>
      </div>
    </Stack>
  );
}
