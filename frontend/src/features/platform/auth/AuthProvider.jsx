// Who is logged in, and the login/logout actions. The server is the source of
// truth: the app asks /auth/me and never stores tokens or user data itself.
//
// Server state goes through TanStack Query only: /auth/me is a useQuery, and
// each action (log in, its second step, change password, log out, log out
// everywhere) is a useMutation in the hooks below, used by the screen that
// offers it, so the screen reads isPending and error from the hook.
//
// The two-step login gate (D7): a user holding a role that needs two-step
// login, without it set up, may only set it up (mustEnrol), like a forced
// password change, which comes first. /auth/me says so (mfa.required and not
// mfa.enrolled); so does any API answer 403 mfa_enrolment_required (a role
// granted since /auth/me was read), which also reads /auth/me again.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, onEnrolmentRequired, onSessionEnded } from "../../../shared/api.js";
import { authKeys, authMutationKeys } from "./auth.keys.js";

const NO_MFA = Object.freeze({ enrolled: false, required: false });

const AuthContext = createContext(null);

async function fetchMe() {
  try {
    return await api("/auth/me");
  } catch (err) {
    if (err.status === 401) return null; // not logged in
    throw err; // network or server trouble: shown as an error, not as "logged out"
  }
}

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: authKeys.me, queryFn: fetchMe, staleTime: 60_000 });
  const [endedBy, setEndedBy] = useState(null); // the error that ended the session, for the login screen
  const [, setSessionsEnded] = useState(0);
  const [enrolDemanded, setEnrolDemanded] = useState(false); // an API call answered mfa_enrolment_required

  const endSession = useCallback(
    (error = null) => {
      queryClient.clear(); // nothing from the old session stays in memory: every query and mutation
      queryClient.setQueryData(authKeys.me, null);
      setEndedBy(error);
      setEnrolDemanded(false);
      // clear() removed the /auth/me entry the useQuery above is attached to,
      // and setQueryData made a new one. useQuery attaches to the entry for its
      // key when it renders, so this provider must render now: without it a
      // plain logout (endedBy stays null, no state change) left the screens
      // showing the old user until something else re-rendered.
      setSessionsEnded((n) => n + 1);
    },
    [queryClient],
  );
  const clearEndedBy = useCallback(() => setEndedBy(null), []);

  /**
   * Two-step login is set up: `fresh` is /auth/me as the server sent it after
   * the enrolment (null when that read failed: it is read again), and the gate lifts.
   */
  const enrolmentDone = useCallback(
    (fresh) => {
      if (fresh) queryClient.setQueryData(authKeys.me, fresh);
      else queryClient.invalidateQueries({ queryKey: authKeys.me });
      setEnrolDemanded(false);
      return queryClient.invalidateQueries({ queryKey: authKeys.mfa });
    },
    [queryClient],
  );

  useEffect(() => onSessionEnded(endSession), [endSession]);
  useEffect(
    () =>
      onEnrolmentRequired(() => {
        setEnrolDemanded(true);
        queryClient.invalidateQueries({ queryKey: authKeys.me });
      }),
    [queryClient],
  );

  const value = useMemo(() => {
    const permissions = me.data?.permissions ?? [];
    const user = me.data?.user ?? null;
    const mfa = me.data?.mfa ?? NO_MFA;
    return {
      loading: me.isPending,
      error: me.isError ? me.error : null,
      retry: () => me.refetch(),
      user,
      permissions,
      /** The user's roles from /auth/me: [{ code, name, unit: null | { code, name } }]. */
      roles: me.data?.roles ?? [],
      /** { enrolled, required } from /auth/me. */
      mfa,
      /** Two-step login must be set up before anything else (after a forced password change). */
      mustEnrol: Boolean(user) && !user.mustChangePassword && ((mfa.required && !mfa.enrolled) || enrolDemanded),
      endedBy,
      /**
       * True when the user holds `code`. With hospitalWide, only a grant for
       * every unit counts (patient screens need that; the server checks it too).
       */
      can(code, { hospitalWide = false } = {}) {
        if (typeof hospitalWide !== "boolean") throw new TypeError("can(): hospitalWide must be true or false");
        return permissions.some((p) => p.code === code && (!hospitalWide || p.units === "all"));
      },
      // For the action hooks; screens use the hooks.
      endSession,
      clearEndedBy,
      enrolmentDone,
    };
  }, [me, endSession, clearEndedBy, enrolmentDone, endedBy, enrolDemanded]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

// The password (or a code) is in these mutations' variables: gcTime 0 drops
// the mutation from the cache as soon as the screen that used it is gone.
export const FORGET_AT_ONCE = 0;

/**
 * Log in: mutate({ username, password }). Without two-step login: /auth/me is
 * cached and the result is { me }. With it, the server answers
 * { status: "second_step" } (and an httpOnly challenge cookie, no session):
 * the result is { secondStep: true } and the screen asks for the code
 * (useLoginVerify). Either way the old "session ended" notice goes.
 */
export function useLogin() {
  const queryClient = useQueryClient();
  const { clearEndedBy } = useAuth();
  return useMutation({
    mutationKey: authMutationKeys.login,
    gcTime: FORGET_AT_ONCE,
    mutationFn: async (credentials) => {
      const answer = await api("/auth/login", { method: "POST", body: credentials });
      clearEndedBy();
      if (answer?.status === "second_step") return { secondStep: true };
      return { me: await api("/auth/me") };
    },
    onSuccess: ({ me }) => {
      if (me) queryClient.setQueryData(authKeys.me, me);
    },
  });
}

/**
 * The login's second step: mutate({ code }) or mutate({ recoveryCode }). The
 * server consumes the challenge and starts the session; /auth/me is cached.
 */
export function useLoginVerify() {
  const queryClient = useQueryClient();
  const { clearEndedBy } = useAuth();
  return useMutation({
    mutationKey: authMutationKeys.loginVerify,
    gcTime: FORGET_AT_ONCE,
    mutationFn: async (body) => {
      await api("/auth/login/verify", { method: "POST", body });
      clearEndedBy();
      return api("/auth/me");
    },
    onSuccess: (me) => queryClient.setQueryData(authKeys.me, me),
  });
}

/** Change the password: mutate({ currentPassword, newPassword }). On success /auth/me is cached again. */
export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: authMutationKeys.changePassword,
    gcTime: FORGET_AT_ONCE,
    mutationFn: async (body) => {
      await api("/auth/password", { method: "POST", body });
      return api("/auth/me");
    },
    onSuccess: (me) => queryClient.setQueryData(authKeys.me, me),
  });
}

/**
 * Log out: mutate() for this browser, mutate({ everywhere: true }) for every
 * computer. Even if the server cannot be reached, this browser forgets the
 * session: the request's failure is swallowed and onSettled always ends it.
 * Set on the mutation itself, so it runs even when the screen that asked has
 * already gone.
 */
export function useLogout() {
  const { endSession } = useAuth();
  return useMutation({
    mutationKey: authMutationKeys.logout,
    mutationFn: async ({ everywhere = false } = {}) => {
      await api(everywhere ? "/auth/logout-all" : "/auth/logout", { method: "POST" }).catch(() => {});
    },
    onSettled: () => endSession(null),
  });
}
