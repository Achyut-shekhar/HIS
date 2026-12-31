// Lets a person through when they hold any one of the codes (a grant for any scope: the server narrows every answer); else says so in words.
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
