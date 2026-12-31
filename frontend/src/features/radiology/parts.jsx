// Small pieces the radiology screens share.
import { Alert, Button, Center, Group, Loader, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { describeError } from "../../shared/errors.js";
import { InpatientPlace } from "../../shared/InpatientPlace.jsx";

/** Name, UHID, age and sex of a PatientBrief, on two lines (for a table cell). */
export function PatientCell({ patient, inpatient = null }) {
  return (
    <>
      <Text size="sm" fw={600}>
        {patient?.fullName}
      </Text>
      <Text size="xs" c="dimmed">
        <span className="his-mono">{formatUhid(patient?.uhid)}</span> · {patient?.ageText}, {patient?.sex}
      </Text>
      <InpatientPlace inpatient={inpatient} />
    </>
  );
}

/** Loading, error (with Try again) and empty lines of a list read by a query (or an infinite query). */
export function ListFeedback({ query, count, empty }) {
  return (
    <>
      {query.isLoading && (
        <Center>
          <Loader />
        </Center>
      )}
      {query.isError && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isSuccess && count === 0 && (
        <Alert color="gray" role="status">
          {empty}
        </Alert>
      )}
    </>
  );
}

/** Show more, for a cursor-paged list. */
export function ShowMore({ query }) {
  if (!query.hasNextPage) return null;
  return (
    <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
      Show more
    </Button>
  );
}

/** Rows of every page of an infinite query, by field name. */
export const pagesOf = (query, field) => query.data?.pages.flatMap((p) => p[field] ?? []) ?? [];
