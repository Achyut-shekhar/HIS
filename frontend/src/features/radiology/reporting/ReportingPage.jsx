// Reporting (/radiology/reporting): the radiologist's lists in three tabs
// (POST /radiology/reporting/search, read again every 30 s): To report (finished
// studies with no report), Drafts and Released. Urgent studies come first (the server
// sorts). Open goes to the report editor; Released also links the report with its
// versions. The tab is in the page, never in the address.
import { useState } from "react";
import { Badge, Button, Group, Stack, Table, Tabs, Text } from "@mantine/core";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { ListFeedback, PatientCell, ShowMore, pagesOf } from "../parts.jsx";
import { useReportingList } from "../radiology.queries.js";
import { modalityWords, priorityWords } from "../words.js";

export const TABS = Object.freeze([
  { value: "to_report", label: "To report", empty: "No finished study is waiting for a report." },
  { value: "drafts", label: "Drafts", empty: "No report is saved as a draft." },
  { value: "released", label: "Released", empty: "No report has been released yet." },
]);

function TabList({ tab }) {
  const list = useReportingList(tab.value);
  const studies = pagesOf(list, "studies");
  return (
    <Stack mt="md">
      <ListFeedback query={list} count={studies.length} empty={tab.empty} />
      {studies.length > 0 && (
        <Table withTableBorder aria-label={tab.label}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Study</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Doctor</Table.Th>
              <Table.Th>{tab.value === "released" ? "Released" : "Finished"}</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {studies.map((s) => (
              <Table.Tr key={s.bookingId}>
                <Table.Td>
                  <Group gap={6}>
                    <Text size="sm" fw={600}>
                      {s.studyName}
                    </Text>
                    {s.priority === "URGENT" && (
                      <Badge color="red" variant="filled">
                        {priorityWords(s.priority)}
                      </Badge>
                    )}
                    {s.critical && (
                      <Badge color="red" variant="light">
                        Critical
                      </Badge>
                    )}
                    {s.latestVersionNo > 1 && (
                      <Badge color="violet" variant="light">
                        Amended
                      </Badge>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed">
                    <span className="his-mono">{s.accession}</span> · {modalityWords(s.modality)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <PatientCell patient={s.patient} inpatient={s.inpatient} />
                </Table.Td>
                <Table.Td>{s.doctor?.fullName}</Table.Td>
                <Table.Td>{formatInstant(tab.value === "released" ? s.releasedAt : s.finishedAt)}</Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    <Button component={Link} to={`/radiology/studies/${s.bookingId}`} size="xs" variant="light" aria-label={`Open ${s.studyName} of ${s.patient?.fullName}`}>
                      Open
                    </Button>
                    {tab.value === "released" && (
                      <Button component={Link} to={`/radiology/studies/${s.bookingId}/report`} size="xs" variant="subtle" aria-label={`View report of ${s.patient?.fullName}`}>
                        View report
                      </Button>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={list} />
    </Stack>
  );
}

export function ReportingPage() {
  const [tab, setTab] = useState(TABS[0].value);
  return (
    <Stack maw={1100}>
      <PageHeader title="Reporting">
        <Text size="sm" c="dimmed">
          Finished studies to report, saved drafts and released reports. Urgent studies are first. The list updates every 30 seconds.
        </Text>
      </PageHeader>
      <Tabs value={tab} onChange={setTab} keepMounted={false}>
        <Tabs.List aria-label="Reporting">
          {TABS.map((t) => (
            <Tabs.Tab key={t.value} value={t.value}>
              {t.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {TABS.map((t) => (
          <Tabs.Panel key={t.value} value={t.value}>
            <TabList tab={t} />
          </Tabs.Panel>
        ))}
      </Tabs>
    </Stack>
  );
}
