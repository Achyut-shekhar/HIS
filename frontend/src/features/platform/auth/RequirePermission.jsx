import { Alert, Center } from "@mantine/core";
import { Outlet } from "react-router";
import { useAuth } from "./AuthProvider.jsx";

/**
 * Route guard for one permission: renders the child routes, or says the user
 * has no access. The server checks the same permission on every request; this
 * only keeps screens the user cannot use out of the way.
 */
export function RequirePermission({ code, hospitalWide = false }) {
  const { can } = useAuth();
  if (!can(code, { hospitalWide })) {
    return (
      <Center mt="xl">
        <Alert color="gray" role="status" maw={480}>
          You do not have access to this screen. Ask IT if you need it.
        </Alert>
      </Center>
    );
  }
  return <Outlet />;
}
