// Route guard for the monthly MIS (slice 37): lets in a login holding ANY of the codes (the server checks the same permission on every request and narrows what it
// answers to the caller's scope). hospitalWide: only a hospital-wide grant counts; off, a grant for some units counts too (a doctor's own scorecard).
import { Alert, Center } from "@mantine/core";
import { Outlet } from "react-router";
import { useAuth } from "../platform/auth/index.js";

export function RequireAny({ codes, hospitalWide = false }) {
  const { can } = useAuth();
  if (!codes.some((code) => can(code, { hospitalWide }))) {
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
