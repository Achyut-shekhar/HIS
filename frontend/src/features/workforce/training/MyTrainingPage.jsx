// My training (/workforce/my-training): for every login linked to a staff record, whatever it holds (the user menu offers it). My mandatory courses with
// status, my completions and my booked sessions; the staff id comes from the session. A login with none is told so (403 no_staff_record).
import { Alert, Stack, Text } from "@mantine/core";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { TrainingBody } from "./TrainingCard.jsx";
import { QueryState } from "./parts.jsx";
import { useMyTraining } from "./training.queries.js";

export function MyTrainingPage() {
  const { user } = useAuth();
  const query = useMyTraining({ enabled: Boolean(user.staffId) });
  return (
    <Stack maw={1000}>
      <PageHeader title="My training">
        <Text size="sm" c="dimmed">
          Your mandatory courses, the training you have completed and the sessions you are booked on. A certificate you obtained outside is recorded by HR.
        </Text>
      </PageHeader>
      {!user.staffId ? (
        <Alert color="gray" role="status">
          Your login is not linked to a staff record, so you have no training here. Ask HR.
        </Alert>
      ) : (
        <>
          <QueryState query={query} what="your training" />
          {query.data && <TrainingBody answer={query.data} />}
        </>
      )}
    </Stack>
  );
}
