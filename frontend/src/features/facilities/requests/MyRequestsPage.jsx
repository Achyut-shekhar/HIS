// My maintenance requests (/facilities/requests/mine): the faults I raised, for every login linked to a staff record (the user menu offers it). The staff id
// comes from the session; a login with none is told so. Report a fault is the action.
import { useState } from "react";
import { Alert, Button, NativeSelect, Stack, Text } from "@mantine/core";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { ListBody } from "./parts.jsx";
import { useMyRequests } from "./requests.queries.js";

const STATES = [
  { value: "ALL", label: "All" },
  { value: "OPEN", label: "Open" },
  { value: "CLOSED", label: "Closed" },
];

export function MyRequestsPage() {
  const { user } = useAuth();
  const [state, setState] = useState("ALL");
  const query = useMyRequests({ state });
  return (
    <Stack maw={1100}>
      <PageHeader
        title="My maintenance requests"
        action={
          <Button component={Link} to="/facilities/requests/new">
            Report a fault
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          The faults you reported and where each one stands. When work is done, you or the ward in-charge sign it off.
        </Text>
      </PageHeader>
      {!user.staffId ? (
        <Alert color="gray" role="status">
          Your login is not linked to a staff record, so you have no requests here. Ask HR.
        </Alert>
      ) : (
        <>
          <NativeSelect label="Show" w={180} data={STATES} value={state} onChange={(e) => setState(e.currentTarget.value)} />
          <ListBody query={query} pick="requests" label="My maintenance requests" what="your requests" empty="You have not reported any fault yet." />
        </>
      )}
    </Stack>
  );
}
