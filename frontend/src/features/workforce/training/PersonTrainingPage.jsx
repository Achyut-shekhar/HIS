// The training of one person (/workforce/training/people/:staffId, GET /hr/staff/:id/training, hr.training.read): the same body as the Training card of the
// staff page (mandatory courses, completions, booked sessions) for those who cannot open the staff record: the nursing superintendent (nursing staff),
// a head of department (their department), the medical superintendent. Record a certificate and Void show only when the server's youCan says so (hr.training.manage
// in scope), never on one's own record. The server answers 404 for a person outside what the user may see. A link to the staff record shows only for hr.staff.read hospital-wide.
import { Alert, Anchor, Card, Center, Loader, Stack, Text } from "@mantine/core";
import { Link, useParams } from "react-router";
import { ADMIN_PERMISSIONS } from "../../admin/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { workforceRefusalText } from "../words.js";
import { TrainingBody } from "./TrainingCard.jsx";
import { useStaffTraining } from "./training.queries.js";

export function PersonTrainingPage() {
  const { staffId } = useParams();
  const { can, user } = useAuth();
  const query = useStaffTraining(staffId);
  const answer = query.data;
  const person = answer?.staff;
  const ownRecord = Boolean(user?.staffId) && user.staffId === staffId;
  const mayOpenStaff = can(ADMIN_PERMISSIONS.staffRead, { hospitalWide: true });
  return (
    <Stack maw={1100}>
      <PageHeader title={person ? `Training of ${person.fullName}` : "Training of one person"} parents={[{ label: "Training due", to: "/workforce/training/due" }]}>
        {person && (
          <Text size="sm" c="dimmed">
            {person.employeeNo}
            {person.designation ? `, ${person.designation}` : ""}
            {person.department ? `, ${person.department}` : ""}
          </Text>
        )}
      </PageHeader>
      {query.isError && (
        <Alert color="red" role="alert">
          {query.error?.status === 404 ? "This person's training was not found, or is outside what you can see." : workforceRefusalText(query.error)}
        </Alert>
      )}
      {query.isPending && (
        <Center role="status" aria-label="Loading the training">
          <Loader size="sm" />
        </Center>
      )}
      {answer && (
        <Card withBorder aria-label="Training">
          <Stack gap="sm">
            {ownRecord && (
              <Alert color="gray" role="note">
                This is your own record. Someone else records your certificates. You can also see it under My training.
              </Alert>
            )}
            <TrainingBody answer={ownRecord ? { ...answer, youCan: { recordCertificate: false } } : answer} staffId={staffId} />
            {mayOpenStaff && (
              <Anchor component={Link} to={`/admin/staff/${staffId}`} size="sm">
                Open the staff record
              </Anchor>
            )}
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
