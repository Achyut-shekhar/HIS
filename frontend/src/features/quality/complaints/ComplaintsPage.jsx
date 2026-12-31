// Complaints (/quality/complaints): every complaint for quality.complaint.read (the quality team and the medical superintendent), and a head of department's own
// department's for quality.complaint.handle (the server narrows; the page is then titled "My department's complaints"). Tabs Open, Overdue, Replied, Closed
// and Withdrawn are one search; beside them the filters department, kind of complaint, source and the day received (from and to together, at most 366 days).
// The patient's name and UHID are shown only when the server sends them.
import { useState } from "react";
import { Anchor, Button, Group, NativeSelect, Stack, Table, Tabs, Text, TextInput } from "@mantine/core";
import { COMPLAINT_TABS, COMPLAINT_TAB_LABELS, complaintsSearchRequest } from "@his/shared/contracts/complaints";
import { formatUhid } from "@his/shared/uhid";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { QUALITY_PERMISSIONS as P } from "../permissions.js";
import { COMPLAINT_PATHS } from "./complaint-paths.js";
import { useComplaintLookups, useComplaints } from "./complaints.queries.js";
import { OverdueBadge, QueryState, ShowMore, StatusBadge, rowsOf, useOnlyOwnDepartment } from "./parts.jsx";
import { complaintCategoryWords, complaintSourceWords } from "./words.js";

const EMPTY = {
  OPEN: "No complaint is open.",
  OVERDUE: "No complaint is overdue.",
  REPLIED: "No complaint is waiting to be closed after a reply.",
  CLOSED: "No complaint is closed.",
  WITHDRAWN: "No complaint is withdrawn.",
};

export function ComplaintsPage() {
  const { can } = useAuth();
  const own = useOnlyOwnDepartment();
  const [tab, setTab] = useState("OPEN");
  const [departmentId, setDepartmentId] = useState("");
  const [category, setCategory] = useState("");
  const [source, setSource] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const lookups = useComplaintLookups();
  const candidate = { tab, ...(departmentId && { departmentId }), ...(category && { category }), ...(source && { source }), ...(from && to && { from, to }) };
  const valid = complaintsSearchRequest.safeParse(candidate);
  const query = useComplaints(valid.success ? candidate : { tab });
  const rows = rowsOf(query);
  const rangeProblem = from || to ? (valid.success ? null : valid.error.issues[0]?.message) : null;
  const title = own ? "My department's complaints" : "Complaints";
  return (
    <Stack maw={1300}>
      <PageHeader
        title={title}
        action={
          can(P.complaintRecord) ? (
            <Button component={Link} to={COMPLAINT_PATHS.record}>
              Record a complaint
            </Button>
          ) : undefined
        }
      >
        <Text size="sm" c="dimmed">
          {own ? "Complaints about your department." : "Every complaint, whether it came from a feedback form, in person, by phone, by letter or by email."} A reply is due within 7 days of receiving it.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        {!own && (
          <NativeSelect label="Department" name="departmentId" w={220} data={[{ value: "", label: "All departments" }, ...(lookups.data?.departments ?? []).map((d) => ({ value: d.id, label: d.name }))]} value={departmentId} onChange={(e) => setDepartmentId(e.currentTarget.value)} />
        )}
        <NativeSelect label="Kind of complaint" name="category" w={220} data={[{ value: "", label: "All kinds" }, ...(lookups.data?.categories ?? []).map((c) => ({ value: c.value, label: c.label }))]} value={category} onChange={(e) => setCategory(e.currentTarget.value)} />
        <NativeSelect label="Source" name="source" w={200} data={[{ value: "", label: "All sources" }, ...(lookups.data?.sources ?? []).map((c) => ({ value: c.value, label: c.label }))]} value={source} onChange={(e) => setSource(e.currentTarget.value)} />
        <TextInput type="date" label="Received from" name="from" w={170} value={from} onChange={(e) => setFrom(e.currentTarget.value)} />
        <TextInput type="date" label="Received to" name="to" w={170} value={to} onChange={(e) => setTo(e.currentTarget.value)} error={rangeProblem} />
      </Group>
      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          {COMPLAINT_TABS.map((t) => (
            <Tabs.Tab key={t} value={t}>
              {COMPLAINT_TAB_LABELS[t]}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value={tab} pt="md">
          <Stack>
            <QueryState query={query} what="the complaints" />
            {query.data && rows.length === 0 && (
              <Text c="dimmed" role="status">
                {EMPTY[tab]}
              </Text>
            )}
            {rows.length > 0 && (
              <Table striped highlightOnHover aria-label="Complaints">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Number</Table.Th>
                    <Table.Th>Received</Table.Th>
                    <Table.Th>Department</Table.Th>
                    <Table.Th>Kind of complaint</Table.Th>
                    <Table.Th>Source</Table.Th>
                    <Table.Th>Patient</Table.Th>
                    <Table.Th>Reply due</Table.Th>
                    <Table.Th>Status</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map((r) => (
                    <Table.Tr key={r.id}>
                      <Table.Td>
                        <Anchor component={Link} to={COMPLAINT_PATHS.one(r.id)} fw={600} aria-label={`Open complaint ${r.number}`}>
                          {r.number}
                        </Anchor>
                      </Table.Td>
                      <Table.Td>{formatDay(r.receivedOn)}</Table.Td>
                      <Table.Td>{r.department.name}</Table.Td>
                      <Table.Td>{complaintCategoryWords(r.category)}</Table.Td>
                      <Table.Td>{complaintSourceWords(r.source)}</Table.Td>
                      <Table.Td>{r.patient ? `${r.patient.fullName}, ${formatUhid(r.patient.uhid)}` : "Not given"}</Table.Td>
                      <Table.Td>
                        {formatDay(r.replyDueOn)} {r.overdue && <OverdueBadge days={r.daysOverdue} />}
                        {r.wantsContact && (
                          <Text size="xs" c="dimmed">
                            Wants to be contacted
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <StatusBadge status={r.status} />
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
            <ShowMore query={query} />
          </Stack>
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
