// The demo logins of a demo copy (decision 0043), for the login screen. A hospital's own server has no such route: its 404
// means "not a demo copy" and the screen shows nothing. Any other failure also shows nothing; the login form works as before.
import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "../../../shared/api.js";
import { authKeys } from "./auth.keys.js";
import { FORGET_AT_ONCE } from "./AuthProvider.jsx";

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
    retry: false,
    staleTime: 60_000,
    gcTime: FORGET_AT_ONCE,
  });
}
