// A route guard for the Stores screens: lets through anyone who holds one of the permissions for ANY unit (or hospital-wide). Indents, counts and
// the receiving steps are granted per unit; the server scopes what each person sees and does, and answers 404 outside the grant.
import { Alert, Center } from "@mantine/core";
import { Outlet } from "react-router";
import { useAuth } from "../../platform/auth/index.js";

export function RequireAny({ codes }) {
  const { can } = useAuth();
  if (!codes.some((code) => can(code))) {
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
