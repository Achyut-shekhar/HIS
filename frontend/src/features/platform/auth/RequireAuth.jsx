import { Center, Loader } from "@mantine/core";
import { Navigate, Outlet, useLocation } from "react-router";
import { ErrorScreen } from "../../../shared/ErrorScreen.jsx";
import { useAuth } from "./AuthProvider.jsx";

/** Where a user who must set up two-step login is kept (the enrol gate). */
export const TWO_STEP_SETUP_PATH = "/account/two-step";

/** Guards every signed-in route; a forced password change comes first, then the two-step login gate. */
export function RequireAuth() {
  const { loading, error, retry, user, mustEnrol } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <Center h="100vh">
        <Loader />
      </Center>
    );
  }
  // The server could not be asked who is logged in: say so, do not pretend
  // the user is logged out.
  if (error && !user) return <ErrorScreen error={error} onRetry={retry} title="Cannot check your login" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (user.mustChangePassword && location.pathname !== "/change-password") {
    return <Navigate to="/change-password" replace />;
  }
  if (mustEnrol && location.pathname !== TWO_STEP_SETUP_PATH) {
    return <Navigate to={TWO_STEP_SETUP_PATH} replace />;
  }
  return <Outlet />;
}
