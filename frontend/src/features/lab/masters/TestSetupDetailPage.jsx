// One lab test's setup (slice 13): its state, and for a set-up test its parameters with the current ranges
// and limits, version and Provisional or Approved badge. Propose new ranges opens the ranges form filled
// in from the current version (also the way to approve provisional ranges as they are). Change pathologist
// release proposes who must release the result. A test with nothing set up shows Set up.
import { useState } from "react";
import { Alert, Button, Checkbox, Group, Modal, Stack, Text } from "@mantine/core";
import { Link, useParams } from "react-router";
import { serviceIdParams } from "@his/shared/contracts/masters";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { ProposePanel } from "../../../shared/masters/ProposePanel.jsx";
import { PendingList, StateBadge } from "../../../shared/masters/parts.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { TEST_SETUP } from "../crumbs.js";
import { LAB_PERMISSIONS } from "../permissions.js";
import { DefinitionView } from "./DefinitionView.jsx";
import { useCheckLabSetup, useProposeLabSetup, useTestSetup } from "./masters.queries.js";
import { definitionUpdate } from "./setup-form.js";

function PathologistModal({ definition, onClose }) {
  const [needs, setNeeds] = useState(definition.needsPathologist);
  const check = useCheckLabSetup();
  const propose = useProposeLabSetup();
  return (
    <Modal opened onClose={onClose} title="Change pathologist release" closeOnClickOutside={false} closeButtonProps={{ "aria-label": "Close" }}>
      <Stack gap="sm">
        <Checkbox
          label="A pathologist must release the result"
          description="Tests that need one wait for a pathologist after verification; the others are released by the lab technician who did not enter them"
          checked={needs}
          onChange={(e) => {
            const { checked } = e.currentTarget;
            setNeeds(checked);
          }}
        />
        <ProposePanel change={definitionUpdate(definition, needs)} check={check} propose={propose} />
      </Stack>
    </Modal>
  );
}

export function TestSetupDetailPage() {
  const { serviceId } = useParams();
  const valid = serviceIdParams.safeParse({ serviceId }).success;
  const { can } = useAuth();
  const canPropose = can(LAB_PERMISSIONS.masterPropose, { hospitalWide: true });
  const query = useTestSetup(valid ? serviceId : null);
  const [pathologist, setPathologist] = useState(false);
  const test = query.data?.test;
  const definition = query.data?.definition ?? null;

  return (
    <Stack maw={1100}>
      <PageHeader title={test ? test.name : "Test setup"} parents={[TEST_SETUP]} current={test ? test.name : "Test"}>
        {test && (
          <Group gap="xs">
            <Text size="sm" c="dimmed">
              {test.code}
            </Text>
            <StateBadge state={test.state} />
          </Group>
        )}
      </PageHeader>
      {!valid && <Alert color="red">This is not a test. Go back to Test setup.</Alert>}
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
      {test && <PendingList pending={test.pending} />}
      {test && !definition && (
        <Alert color="gray" role="note" title={test.state === "WAITING" ? "Waiting for a pathologist" : "Not set up"}>
          <Stack gap="xs">
            <Text size="sm">
              {test.state === "WAITING"
                ? "A setup has been proposed and waits for approval. Until it is approved, doctors cannot order this test."
                : "Doctors cannot order this test until it is set up and approved."}
            </Text>
            {test.state === "NOT_SET_UP" && canPropose && (
              <Group>
                <Button component={Link} to={`/lab/test-setup/${test.serviceId}/set-up`}>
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
              <Button component={Link} to={`/lab/test-setup/${test.serviceId}/ranges`}>
                Propose new ranges
              </Button>
              <Button variant="default" onClick={() => setPathologist(true)}>
                Change pathologist release
              </Button>
            </Group>
          )}
          {definition.currentSet?.status === "PROVISIONAL" && (
            <Alert color="orange" role="note">
              These ranges were loaded with the system and have not been approved by a pathologist. Reports of this test print a provisional line until they are.
            </Alert>
          )}
          <DefinitionView definition={definition} />
        </>
      )}
      {pathologist && definition && <PathologistModal definition={definition} onClose={() => setPathologist(false)} />}
    </Stack>
  );
}
