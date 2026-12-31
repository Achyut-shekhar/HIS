// One exit (/workforce/exits/:exitId, GET /hr/exits/:id, hr.exit.read hospital-wide): the same details as the Exit card of the staff page (kind, dates, access
// end, warnings, clearance items; the note only when the server sends it, to people who manage exits), with the same buttons gated by the same youCan flags.
// For people who cannot open the staff record (the medical superintendent). A link to the staff record shows only for hr.staff.read hospital-wide.
import { Alert, Anchor, Card, Center, Loader, Stack, Text, Title } from "@mantine/core";
import { Link, useParams } from "react-router";
import { ADMIN_PERMISSIONS } from "../../admin/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { workforceRefusalText } from "../words.js";
import { ExitBody } from "./ExitCard.jsx";
import { useExit } from "./exits.queries.js";
import { Dim } from "./parts.jsx";

export function ExitPage() {
  const { exitId } = useParams();
  const { can, user } = useAuth();
  const query = useExit(exitId);
  const exit = query.data?.exit;
  const ownRecord = Boolean(exit) && Boolean(user?.staffId) && user.staffId === exit.staff.id;
  const mayOpenStaff = can(ADMIN_PERMISSIONS.staffRead, { hospitalWide: true });
  return (
    <Stack maw={1100}>
      <PageHeader title={exit ? `Exit of ${exit.staff.fullName}` : "Exit"} parents={[{ label: "Exits", to: "/workforce/exits" }]}>
        {exit && (
          <Text size="sm" c="dimmed">
            {exit.staff.employeeNo}
            {exit.staff.designation ? `, ${exit.staff.designation}` : ""}
            {exit.staff.department ? `, ${exit.staff.department}` : ""}
          </Text>
        )}
      </PageHeader>
      {query.isError && (
        <Alert color="red" role="alert">
          {query.error?.status === 404 ? "This exit was not found." : workforceRefusalText(query.error)}
        </Alert>
      )}
      {query.isPending && (
        <Center role="status" aria-label="Loading the exit">
          <Loader size="sm" />
        </Center>
      )}
      {exit && (
        <Card withBorder aria-label="Exit">
          <Stack>
            <Title order={4}>Exit</Title>
            {ownRecord && <Dim>This is your own record: you cannot change your own exit.</Dim>}
            <ExitBody exit={exit} ownRecord={ownRecord} />
            {mayOpenStaff && (
              <Anchor component={Link} to={`/admin/staff/${exit.staff.id}`} size="sm">
                Open the staff record
              </Anchor>
            )}
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
