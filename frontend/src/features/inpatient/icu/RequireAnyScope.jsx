// A route guard that lets a user through who holds any one of the permissions for any unit or department (an ICU doctor holds
// theirs per unit). The server checks the same on every request and narrows what the user sees.
import { Alert, Center } from "@mantine/core";
import { Outlet } from "react-router";
import { useAuth } from "../../platform/auth/index.js";

export function RequireAnyScope({ codes }) {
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
