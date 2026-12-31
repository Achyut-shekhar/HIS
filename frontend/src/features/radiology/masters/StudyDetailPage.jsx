// One imaging study's setup (slice 13): its state, and for a set-up study its modality, slot, contrast,
// preparation and report template with the version and Provisional or Approved badge. Propose a new version
// opens the form filled in from the current version (also the way to approve a provisional one as it is).
import { Alert, Button, Group, Stack, Text } from "@mantine/core";
import { Link, useParams } from "react-router";
import { serviceIdParams } from "@his/shared/contracts/masters";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PendingList, StateBadge } from "../../../shared/masters/parts.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { STUDY_SETUP } from "../crumbs.js";
import { RADIOLOGY_PERMISSIONS } from "../permissions.js";
import { StudyDefinitionView } from "./StudyDefinitionView.jsx";
import { useStudySetup } from "./masters.queries.js";

export function StudyDetailPage() {
  const { serviceId } = useParams();
  const valid = serviceIdParams.safeParse({ serviceId }).success;
  const { can } = useAuth();
  const canPropose = can(RADIOLOGY_PERMISSIONS.masterPropose, { hospitalWide: true });
  const query = useStudySetup(valid ? serviceId : null);
  const study = query.data?.study;
  const definition = query.data?.definition ?? null;
  return (
    <Stack maw={1000}>
      <PageHeader title={study ? study.name : "Study setup"} parents={[STUDY_SETUP]} current={study ? study.name : "Study"}>
        {study && (
          <Group gap="xs">
            <Text size="sm" c="dimmed">
              {study.code}
            </Text>
            <StateBadge state={study.state} />
          </Group>
        )}
      </PageHeader>
      {!valid && <Alert color="red">This is not a study. Go back to Study setup.</Alert>}
      {query.isLoading && <Text size="sm">Reading...</Text>}
      {query.isError && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {study && <PendingList pending={study.pending} />}
      {study && !definition && (
        <Alert color="gray" role="note" title={study.state === "WAITING" ? "Waiting for a radiologist" : "Not set up"}>
          <Stack gap="xs">
            <Text size="sm">
              {study.state === "WAITING"
                ? "A setup has been proposed and waits for approval. Until it is approved, doctors cannot order this study."
                : "Doctors cannot order this study until it is set up and approved."}
            </Text>
            {study.state === "NOT_SET_UP" && canPropose && (
              <Group>
                <Button component={Link} to={`/radiology/study-setup/${study.serviceId}/set-up`}>
                  Set up
                </Button>
              </Group>
            )}
          </Stack>
        </Alert>
      )}
      {definition && (
        <>
          {canPropose && (
            <Group>
              <Button component={Link} to={`/radiology/study-setup/${study.serviceId}/version`}>
                Propose a new version
              </Button>
            </Group>
          )}
          {definition.currentVersion.status === "PROVISIONAL" && (
            <Alert color="orange" role="note">
              This setup was loaded with the system and has not been approved by a radiologist.
            </Alert>
          )}
          <StudyDefinitionView definition={definition} />
        </>
      )}
    </Stack>
  );
}
