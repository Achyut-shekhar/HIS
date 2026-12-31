// Two-step login (TOTP) and re-authentication, all through TanStack Query.
// Screens use these hooks and never call api() themselves.
//
// Secrets never reach the query cache: the enrolment secret and its otpauth
// URI, the recovery codes and every typed password or code live only in a
// mutation's variables or result, with gcTime 0, so the mutation leaves the
// cache as soon as its screen resets it or is gone. No query key holds one.
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api.js";
import { authKeys, authMutationKeys } from "./auth.keys.js";
import { FORGET_AT_ONCE } from "./AuthProvider.jsx";
import { useConfirmIdentity, withReauth } from "./reauth.js";

/** GET /auth/mfa: { enrolled, required, recoveryCodesLeft }. */
export function useMfaStatus({ enabled = true } = {}) {
  return useQuery({
    queryKey: authKeys.mfa,
    queryFn: enabled ? ({ signal }) => api("/auth/mfa", { signal }) : skipToken,
    staleTime: 30_000,
  });
}

/**
 * POST /auth/mfa/enrol/start: mutate() -> { secret, otpauthUri }. A new start
 * replaces an unconfirmed secret. Setting it up by choice needs a recent
 * re-authentication (D6): the server asks for it (reauth_required) unless the
 * user is held at the enrol gate, and the dialog asks for the password first.
 */
export function useStartEnrolment() {
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationKey: authMutationKeys.enrolStart,
    gcTime: FORGET_AT_ONCE,
    mutationFn: () => withReauth(() => api("/auth/mfa/enrol/start", { method: "POST", body: {} }), confirmIdentity),
  });
}

/**
 * POST /auth/mfa/enrol/confirm: mutate({ code }) -> { recoveryCodes, me }.
 * `me` is /auth/me read just after (null if that read failed), for the
 * screen to hand to enrolmentDone() once the codes are saved. Like start, it
 * asks for the password first when the server wants a fresh proof.
 */
export function useConfirmEnrolment() {
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationKey: authMutationKeys.enrolConfirm,
    gcTime: FORGET_AT_ONCE,
    mutationFn: async ({ code }) => {
      const send = () => api("/auth/mfa/enrol/confirm", { method: "POST", body: { code } });
      const { recoveryCodes } = await withReauth(send, confirmIdentity);
      const me = await api("/auth/me").catch(() => null);
      return { recoveryCodes, me };
    },
  });
}

/** POST /auth/mfa/recovery-codes (re-authentication first when asked): mutate() -> { recoveryCodes }. The old codes stop working. */
export function useNewRecoveryCodes() {
  const queryClient = useQueryClient();
  const confirmIdentity = useConfirmIdentity();
  return useMutation({
    mutationKey: authMutationKeys.recoveryCodes,
    gcTime: FORGET_AT_ONCE,
    mutationFn: () => withReauth(() => api("/auth/mfa/recovery-codes", { method: "POST", body: {} }), confirmIdentity),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.mfa }),
  });
}

/** POST /auth/reauth: mutate({ password, code? | recoveryCode? }). 204 on success. */
export function useReauthenticate() {
  return useMutation({
    mutationKey: authMutationKeys.reauth,
    gcTime: FORGET_AT_ONCE,
    mutationFn: (body) => api("/auth/reauth", { method: "POST", body }),
  });
}
