// The admissions list, POST /inpatient/admissions/search. The admission desk sees every admission ("Admissions"); a
// doctor those of their department ("Inpatients": bed, ward, consultant, day of stay); a ward nurse those of their
// wards. Newest first, read again every 30 seconds. The search text (an IP number, a UHID or a name) travels in the
// request body, never in the address.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, Center, Group, Loader, SegmentedControl, Stack, Table, Text, TextInput } from "@mantine/core";
import { Link } from "react-router";
import { WARD_REFRESH_SECONDS } from "@his/shared/contracts/ward-care";
import { formatUhid } from "@his/shared/uhid";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { BandBadge } from "../chart/BandBadge.jsx";
import { MedicationRowFlags } from "../chart/MedicationFlags.jsx";
import { SINGLE_SIGN_WORDS } from "../chart/chart-words.js";
import { useAdmissionList } from "../inpatient.queries.js";
import { INPATIENT_PERMISSIONS } from "../permissions.js";
import { SEX_SHORT, admissionStatusWords, dayWords, depositStatusWords, readRefusalText, transferStatusWords } from "../words.js";

// Written out here: the colour contrast check reads the names in the file.
const ADMISSION_STATUS_COLOR = Object.freeze({ STARTED: "blue", ALLOTTED: "orange", IN_WARD: "green", CANCELLED: "gray" });

const FILTERS = Object.freeze({
  LIVE: { label: "In progress", statuses: ["STARTED", "ALLOTTED", "IN_WARD"] },
  IN_WARD: { label: "In ward", statuses: ["IN_WARD"] },
  ALL: { label: "All", statuses: undefined },
});

/** The ward-care flags of a doctor's Inpatients row (slice 19): needs review, the band, not seen today. */
function WardCare({ r }) {
  return (
    <Stack gap={2}>
      <Group gap={4}>
        {r.needsReview && (
          <Badge color="red" variant="filled">
            Needs review
          </Badge>
        )}
        <BandBadge band={r.band} />
        {r.notSeenToday && (
          <Badge color="orange" variant="light">
            Not seen today
          </Badge>
        )}
      </Group>
      <MedicationRowFlags r={r} />
      {r.band === "LOW_MEDIUM" && (
        <Text size="xs" c="orange.8">
          {SINGLE_SIGN_WORDS}
        </Text>
      )}
      {r.scoredAt && (
        <Text size="xs" c="dimmed">
          Scored {formatInstant(r.scoredAt)}
        </Text>
      )}
    </Stack>
  );
}

export function AdmissionsPage({ title = "Admissions", base = "/inpatient/admissions" }) {
  const { can } = useAuth();
  const mayChart = can(INPATIENT_PERMISSIONS.chartRead);
  const [filter, setFilter] = useState("LIVE");
  const [typed, setTyped] = useState("");
  const [text, setText] = useState("");
  const [searchNo, setSearchNo] = useState(0); // the typed text stays out of the query key
  const body = { ...(FILTERS[filter].statuses ? { statuses: FILTERS[filter].statuses } : {}), ...(text ? { text } : {}) };
  const query = useAdmissionList(body, { filter, searchNo, title }, title === "Inpatients" ? WARD_REFRESH_SECONDS * 1000 : undefined);
  const rows = (query.data?.pages ?? []).flatMap((p) => p.entries ?? []);
  const showDeposit = rows.some((r) => r.depositStatus);
  const showCare = rows.some((r) => "needsReview" in r);
  return (
    <Stack maw={1300}>
      <PageHeader title={title}>
        <Text size="sm" c="dimmed">
          {showCare ? `Patients needing a review first, then those not seen today. The list updates every ${WARD_REFRESH_SECONDS} seconds.` : "Newest first. The list updates every 30 seconds."}
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <SegmentedControl aria-label="Show" data={Object.entries(FILTERS).map(([value, f]) => ({ value, label: f.label }))} value={filter} onChange={setFilter} />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setText(typed.trim());
            setSearchNo((n) => n + 1);
          }}
        >
          <Group align="flex-end" gap="xs">
            <TextInput label="Find by IP number, UHID or name" autoComplete="off" value={typed} onChange={(e) => setTyped(e.currentTarget.value)} />
            <Button type="submit" variant="default">
              Search
            </Button>
          </Group>
        </form>
      </Group>
      {query.error && !query.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{readRefusalText(query.error)}</Text>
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
      {query.data && rows.length === 0 && (
        <Text c="dimmed" role="status">
          No admission matches.
        </Text>
      )}
      {rows.length > 0 && (
        <Table striped highlightOnHover aria-label="Admissions">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>IP number</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>UHID</Table.Th>
              <Table.Th>Department</Table.Th>
              <Table.Th>Consultant</Table.Th>
              <Table.Th>Ward and bed</Table.Th>
              <Table.Th>Stay</Table.Th>
              <Table.Th>Status</Table.Th>
              {showCare && <Table.Th>Ward care</Table.Th>}
              {showDeposit && <Table.Th>Deposit</Table.Th>}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td ff="monospace">{r.admissionNo}</Table.Td>
                <Table.Td>
                  <Anchor component={Link} to={`${base}/${r.id}`} fw={600} aria-label={`Open the admission of ${r.patient.fullName}`}>
                    {r.patient.fullName}
                  </Anchor>
                  <Text size="xs" c="dimmed">
                    {[r.patient.ageText, SEX_SHORT[r.patient.sex]].filter(Boolean).join(" · ")}
                  </Text>
                </Table.Td>
                <Table.Td ff="monospace">{formatUhid(r.patient.uhid)}</Table.Td>
                <Table.Td>{r.department.name}</Table.Td>
                <Table.Td>{r.consultant.fullName}</Table.Td>
                <Table.Td>{r.bed ? `${r.bed.unitName}, ${r.bed.code}` : "-"}</Table.Td>
                <Table.Td>{dayWords(r.dayOfStay)}</Table.Td>
                <Table.Td>
                  <Group gap={4}>
                    <Badge color={ADMISSION_STATUS_COLOR[r.status] ?? "gray"} variant="light">
                      {admissionStatusWords(r.status)}
                    </Badge>
                    {r.isEmergency && (
                      <Badge color="red" variant="light">
                        Emergency
                      </Badge>
                    )}
                    {r.transferStatus && (
                      <Badge color="grape" variant="light">
                        Transfer: {transferStatusWords(r.transferStatus)}
                      </Badge>
                    )}
                  </Group>
                </Table.Td>
                {showCare && (
                  <Table.Td>
                    <WardCare r={r} />
                    {mayChart && r.status === "IN_WARD" && (
                      <Anchor component={Link} to={`/inpatient/admissions/${r.id}/chart`} size="sm" aria-label={`Open the chart of ${r.patient.fullName}`}>
                        Chart
                      </Anchor>
                    )}
                  </Table.Td>
                )}
                {showDeposit && <Table.Td>{depositStatusWords(r.depositStatus)}</Table.Td>}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {query.hasNextPage && (
        <Group>
          <Button variant="default" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
            Show more
          </Button>
        </Group>
      )}
    </Stack>
  );
}
