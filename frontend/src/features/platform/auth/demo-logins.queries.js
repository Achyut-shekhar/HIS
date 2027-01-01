// The demo logins of a demo copy (decision 0043), for the login screen. A hospital's own server has no such route: its 404
// means "not a demo copy" and the screen shows nothing. Any other failure also shows nothing; the login form works as before.
//
// A demo copy build (VITE_DEMO_COPY=true, set by vercel.json) may talk to a free API server that sleeps when idle and takes
// about a minute to wake. There the query keeps asking while the server wakes, and the panel says so (decision 0043, 10).
import { useQuery } from "@tanstack/react-query";
import { RETRYABLE } from "@his/shared/problems";
import { api, ApiError } from "../../../shared/api.js";
import { authKeys } from "./auth.keys.js";
import { FORGET_AT_ONCE } from "./AuthProvider.jsx";

/** True in a build for a public demo copy. Not a secret and not a gate: the API still decides whether there are demo logins. */
export const isDemoCopyBuild = () => import.meta.env.VITE_DEMO_COPY === "true";

/**
 * Attempts after the first while a sleeping demo server wakes. Each attempt may wait up to the client's 30-second timeout
 * (api.js), so all seven together give up after about four minutes at worst; a free server wakes in about one.
 */
export const WAKE_RETRIES = 6;
export const WAKE_RETRY_DELAY_MS = 3000;

/**
 * Asks again only for what waking fixes: no answer in time, a gateway's 502 to 504, try_again. Only in a demo copy build:
 * elsewhere a failure still shows nothing, as before.
 */
export function retryWhileWaking(failureCount, error, demo = isDemoCopyBuild()) {
  return demo && failureCount < WAKE_RETRIES && RETRYABLE.includes(error?.code);
}

const isLogin = (l) => l !== null && typeof l === "object" && typeof l.username === "string" && typeof l.name === "string" && Array.isArray(l.roles);

/** GET /demo-logins -> { password, logins: [{ username, name, roles }] }, or null when this is not a demo copy. */
export function useDemoLogins() {
  return useQuery({
    queryKey: authKeys.demoLogins,
    queryFn: async ({ signal }) => {
      try {
        const data = await api("/demo-logins", { signal });
        if (typeof data?.password !== "string" || !Array.isArray(data.logins)) return null;
        return { password: data.password, logins: data.logins.filter(isLogin) };
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      }
    },
    retry: (failureCount, error) => retryWhileWaking(failureCount, error),
    retryDelay: WAKE_RETRY_DELAY_MS,
    staleTime: 60_000,
    gcTime: FORGET_AT_ONCE,
  });
}
