// Background jobs (slice 17, W11; platform.jobs.read: IT and the medical superintendent): each job the hospital's
// background worker runs, its schedule in words, its last run and last success, its recent runs and, in red, whether it
// is overdue. There are no buttons; a census run links to that day's census page. No patient data is shown.
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { JOBS_POLL_MS, useJobs } from "./jobs.queries.js";
import { countsWords, jobStatusWords, jobsRefusalText } from "./words.js";

const STATUS_COLOR = Object.freeze({ SUCCEEDED: "green", RUNNING: "blue", FAILED: "red", SKIPPED: "gray", NEEDS_REVIEW: "orange" });
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

function JobCard({ job }) {
  return (
    <Card withBorder aria-label={job.label}>
      <Stack gap="xs">
        <Group justify="space-between" align="flex-start">
          <div>
            <Title order={3} size="h4">
              {job.label}
            </Title>
            <Text size="sm" c="dimmed">
              {job.schedule}
              {job.deadlineText ? `. ${job.deadlineText}` : ""}
            </Text>
          </div>
          {job.overdue ? (
            <Badge color="red" variant="filled" size="lg">
              Overdue
            </Badge>
          ) : (
            <Badge color="green" variant="light" size="lg">
              On time
            </Badge>
          )}
        </Group>
        {job.runs.some((r) => r.status === "NEEDS_REVIEW") && (
          <Text size="sm" c="orange.8" role="status">
            Needs review: {job.runs.filter((r) => r.status === "NEEDS_REVIEW").map((r) => r.runKey).join(", ")}.{" "}
            {job.link === "not_billed" || job.name === "billing.not_billed_check" ? (
              <Anchor component={Link} to="/billing/not-billed" size="sm">
                Open Not billed
              </Anchor>
            ) : (
              "A person should look at the result."
            )}
          </Text>
        )}
        {job.overdue && job.overdueKeys.length > 0 && (
          <Text size="sm" c="red.8" role="status">
            Not done: {job.overdueKeys.join(", ")}
          </Text>
        )}
        <Group gap="xl">
          <div>
            <Text size="xs" c="dimmed">
              Last run
            </Text>
            <Text size="sm">{job.lastRun ? `${jobStatusWords(job.lastRun.status)}, ${formatInstant(job.lastRun.startedAt)}` : "Never"}</Text>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Last success
            </Text>
            <Text size="sm">{job.lastSuccessAt ? formatInstant(job.lastSuccessAt) : "Never"}</Text>
          </div>
        </Group>
        {job.runs.length === 0 ? (
          <Text size="sm" c="dimmed">
            No runs yet.
          </Text>
        ) : (
          <Table aria-label={`Runs of ${job.label}`}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Key</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th>Started</Table.Th>
                <Table.Th>Finished</Table.Th>
                <Table.Th>Counts</Table.Th>
                <Table.Th>Error</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {job.runs.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>
                    {job.link === "census" && DATE_KEY.test(r.runKey) ? (
                      <Anchor component={Link} to={`/inpatient/census/${r.runKey}`} aria-label={`Open the census of ${r.runKey}`}>
                        {r.runKey}
                      </Anchor>
                    ) : (
                      r.runKey
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Badge color={STATUS_COLOR[r.status] ?? "gray"} variant="light">
                      {jobStatusWords(r.status)}
                    </Badge>
                  </Table.Td>
                  <Table.Td>{formatInstant(r.startedAt)}</Table.Td>
                  <Table.Td>{r.finishedAt ? formatInstant(r.finishedAt) : "-"}</Table.Td>
                  <Table.Td>{countsWords(r.counts)}</Table.Td>
                  <Table.Td>{r.errorCode ?? "-"}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Card>
  );
}

export function JobsPage() {
  const query = useJobs();
  const data = query.data;
  const overdueCount = data ? data.jobs.filter((j) => j.overdue).length : 0;
  const reviewCount = data ? data.jobs.filter((j) => j.lastRun?.status === "NEEDS_REVIEW").length : 0;
  return (
    <Stack maw={1200}>
      <PageHeader title="Background jobs">
        <Text size="sm" c="dimmed">
          The work the hospital system does by itself: the midnight census, releasing lapsed bed holds, the nightly Not billed check, interim bills, renewal alerts for registrations and certificates, ending the access of staff after their last working day, and housekeeping of old records. The screen updates every {JOBS_POLL_MS / 1000} seconds.
        </Text>
      </PageHeader>
      {query.error && !data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{jobsRefusalText(query.error)}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {query.isPending && !query.error && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {data && overdueCount > 0 && (
        <Alert color="red" role="alert">
          {overdueCount === 1 ? "1 job is overdue." : `${overdueCount} jobs are overdue.`} Tell IT.
        </Alert>
      )}
      {data && reviewCount > 0 && (
        <Alert color="orange" role="status">
          {reviewCount === 1 ? "1 job needs review." : `${reviewCount} jobs need review.`} The job ran to the end; its result is for a person to look at.
        </Alert>
      )}
      {data && data.jobs.length === 0 && (
        <Text size="sm" c="dimmed">
          No jobs are set up.
        </Text>
      )}
      {data?.jobs.map((j) => (
        <JobCard key={j.name} job={j} />
      ))}
    </Stack>
  );
}
