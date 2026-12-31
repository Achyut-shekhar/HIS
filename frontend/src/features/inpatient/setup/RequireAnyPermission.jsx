// A route guard that lets a user through who holds any one of the permissions (hospital-wide): the setup screens open for
// the one who proposes and for the one who approves.
import { Alert, Center } from "@mantine/core";
import { Outlet } from "react-router";
import { useAuth } from "../../platform/auth/index.js";

export function RequireAnyPermission({ codes }) {
  const { can } = useAuth();
  if (!codes.some((code) => can(code, { hospitalWide: true }))) {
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
