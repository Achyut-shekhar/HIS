// Re-authentication for sensitive actions (D6). The server answers 403
// reauth_required when the session has not proved who is at the keyboard in
// the last few minutes. The write's hook then asks for the password (and the
// two-step code) in the re-authentication dialog, and sends the same request
// once more: the same body and the same Idempotency-Key, so a create can
// never happen twice. Exactly once: a second reauth_required is the answer,
// never a loop. Cancelling the dialog leaves the action not done (the first
// refusal is the mutation's error).
import { createContext, useContext } from "react";
import { PROBLEM } from "@his/shared/problems";

/**
 * Runs send(); on reauth_required asks confirmIdentity() (resolves true once
 * the password was confirmed, false when the user cancelled) and, if
 * confirmed, runs send() one more time. Every other outcome is send()'s own.
 */
export async function withReauth(send, confirmIdentity) {
  try {
    return await send();
  } catch (err) {
    if (err?.code !== PROBLEM.REAUTH_REQUIRED) throw err;
    const confirmed = await confirmIdentity();
    if (!confirmed) throw err;
    return send();
  }
}

/** Provided by ReauthProvider (in the signed-in frame): confirmIdentity() opens the dialog. */
export const ReauthContext = createContext(null);

/** confirmIdentity() for withReauth: opens the re-authentication dialog and resolves true or false. */
export function useConfirmIdentity() {
  const confirmIdentity = useContext(ReauthContext);
  if (!confirmIdentity) throw new Error("useConfirmIdentity must be used inside ReauthProvider");
  return confirmIdentity;
}

/** Whether `err` is a sensitive action left undone because the password was not confirmed. */
export const notConfirmed = (err) => err?.code === PROBLEM.REAUTH_REQUIRED;
