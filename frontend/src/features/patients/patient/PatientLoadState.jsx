// Loading, not found and error states of one patient's read (GET
// /patients/:id), for every screen about one patient.
import { Alert, Button, Center, Group, Loader, Stack, Text } from "@mantine/core";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";

/** Loading, not found and error states for a patient read; null when the record is there. */
export function PatientLoadState({ query, valid }) {
  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Alert color="gray" role="status" maw={520}>
        There is no patient at this address. Find the patient by UHID, mobile or name.
      </Alert>
    );
  }
  if (query.data) return null;
  if (query.error) {
    const { message, reference } = describeError(query.error);
    return (
      <Alert color="red" role="alert" maw={520}>
        <Stack gap="xs">
          <Text size="sm">{message}</Text>
          {reference && <Text size="xs">Reference for IT: {reference}</Text>}
          <Group>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Stack>
      </Alert>
    );
  }
  return (
    <Center mt="xl">
      <Loader />
    </Center>
  );
}
