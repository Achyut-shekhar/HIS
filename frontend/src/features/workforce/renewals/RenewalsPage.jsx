// Renewals (/workforce/renewals, hr.renewal.read): professional registrations and mandatory training certificates that expire within the chosen days or
// have expired and are not renewed (POST /hr/renewals/search), fewest days left first, and below them the open alerts (POST /hr/renewals/alerts/search).
// The server narrows what is listed to the people the user may see (HR and the medical superintendent: everyone; the nursing superintendent: nursing
// staff). A renewal is done by HR entering the new registration on the staff page; nothing is changed here.
import { useState } from "react";
import { Alert, Group, NativeSelect, NumberInput, Stack, Table, Text, Title } from "@mantine/core";
import { RENEWAL_KINDS, RENEWAL_KIND_LABELS, RENEWAL_LIST_DAYS } from "@his/shared/training-rules";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { ADMIN_PERMISSIONS } from "../../admin/index.js";
import { useAuth } from "../../platform/auth/index.js";
import { WORKFORCE_PERMISSIONS } from "../permissions.js";
import { useDepartments, useDesignations, useTrainingLookups } from "../training/training.queries.js";
import { QueryState } from "../leave/parts.jsx";
import { renewalKindWords } from "../words.js";
import { daysText, ShowMore, StaffLink, ThresholdBadge } from "./parts.jsx";
import { useRenewalAlerts, useRenewalsSearch } from "./renewals.queries.js";

const KIND_OPTIONS = [{ value: "", label: "Registrations and certificates" }, ...RENEWAL_KINDS.map((k) => ({ value: k, label: RENEWAL_KIND_LABELS[k] }))];
const STATE_OPTIONS = [
  { value: "ALL", label: "Expiring and expired" },
  { value: "EXPIRING", label: "Expiring" },
  { value: "EXPIRED", label: "Expired" },
];

export function RenewalsPage() {
  const [kind, setKind] = useState("");
  const [state, setState] = useState("ALL");
  const [departmentId, setDepartmentId] = useState("");
  const [designationId, setDesignationId] = useState("");
  // The filter lists: the training lookups for anyone with hr.training.read (the superintendents too, narrowed by the server); else the staff lists (hr.staff.read).
  const { can } = useAuth();
  const viaLookups = can(WORKFORCE_PERMISSIONS.trainingRead);
  const mayReadStaff = !viaLookups && can(ADMIN_PERMISSIONS.staffRead, { hospitalWide: true });
  const lookups = useTrainingLookups({ enabled: viaLookups });
  const departmentList = useDepartments({ enabled: mayReadStaff });
  const designationList = useDesignations({ enabled: mayReadStaff });
  const departments = viaLookups ? lookups.data?.departments ?? [] : departmentList.data?.data ?? [];
  const designations = viaLookups ? lookups.data?.designations ?? [] : designationList.data?.data ?? [];
  const [days, setDays] = useState(RENEWAL_LIST_DAYS);
  const withinDays = Number.isInteger(days) && days >= 1 && days <= RENEWAL_LIST_DAYS ? days : RENEWAL_LIST_DAYS;
  const filters = { kind, state, withinDays, departmentId, designationId };
  const search = useRenewalsSearch(filters);
  const rows = (search.data?.pages ?? []).flatMap((p) => p.rows ?? []);
  const alertsQuery = useRenewalAlerts({ kind, openOnly: true });
  const alerts = (alertsQuery.data?.pages ?? []).flatMap((p) => p.alerts ?? []);
  const waiting = alertsQuery.data?.pages?.[0]?.waiting ?? 0;

  return (
    <Stack maw={1100}>
      <PageHeader title="Renewals">
        <Text size="sm" c="dimmed">
          Professional registrations and mandatory training certificates that expire soon or have expired. HR renews a registration by adding the new one on the person's staff page.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <NativeSelect label="What" data={KIND_OPTIONS} value={kind} onChange={(e) => setKind(e.currentTarget.value)} w={280} />
        <NativeSelect label="State" data={STATE_OPTIONS} value={state} onChange={(e) => setState(e.currentTarget.value)} w={220} />
        {departments.length > 0 && <NativeSelect label="Department" data={[{ value: "", label: "All departments" }, ...departments.map((d) => ({ value: d.id, label: d.name }))]} value={departmentId} onChange={(e) => setDepartmentId(e.currentTarget.value)} w={220} />}
        {designations.length > 0 && <NativeSelect label="Designation" data={[{ value: "", label: "All designations" }, ...designations.map((d) => ({ value: d.id, label: d.name }))]} value={designationId} onChange={(e) => setDesignationId(e.currentTarget.value)} w={220} />}
        <NumberInput
          label="Expiring within (days)"
          min={1}
          max={RENEWAL_LIST_DAYS}
          allowDecimal={false}
          allowNegative={false}
          clampBehavior="strict"
          value={days}
          onChange={(v) => setDays(typeof v === "number" ? v : RENEWAL_LIST_DAYS)}
          w={200}
        />
      </Group>
      <QueryState query={search} what="renewals" />
      {search.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          Nothing expires within {withinDays} days, and nothing is expired and not renewed.
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Expiring and expired">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Person</Table.Th>
              <Table.Th>Department</Table.Th>
              <Table.Th>Designation</Table.Th>
              <Table.Th>What</Table.Th>
              <Table.Th>Last valid day</Table.Th>
              <Table.Th>Days left</Table.Th>
              <Table.Th>Alert</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((r) => (
              <Table.Tr key={`${r.kind}-${r.subjectId}`}>
                <Table.Td>
                  <StaffLink staff={r.staff} />
                </Table.Td>
                <Table.Td>{r.staff.department ?? "-"}</Table.Td>
                <Table.Td>{r.staff.designation ?? "-"}</Table.Td>
                <Table.Td>
                  {renewalKindWords(r.kind)}: {r.label}
                </Table.Td>
                <Table.Td>{formatDay(r.validUntil)}</Table.Td>
                <Table.Td>{daysText(r.daysLeft)}</Table.Td>
                <Table.Td>
                  <ThresholdBadge threshold={r.threshold} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={search} />

      <Title order={2} size="h4" mt="md">
        Open alerts
      </Title>
      {waiting > 0 && (
        <Alert color="yellow" role="status">
          {waiting} expired registration {waiting === 1 ? "report is" : "reports are"} waiting for the medical superintendent to acknowledge.
        </Alert>
      )}
      <QueryState query={alertsQuery} what="alerts" />
      {alertsQuery.isSuccess && alerts.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No open alerts.
        </Text>
      )}
      {alerts.length > 0 && (
        <Table withTableBorder aria-label="Open alerts">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Person</Table.Th>
              <Table.Th>What</Table.Th>
              <Table.Th>Alert</Table.Th>
              <Table.Th>Last valid day</Table.Th>
              <Table.Th>Raised on</Table.Th>
              <Table.Th>Reported to the medical superintendent</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {alerts.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td>
                  <StaffLink staff={a.staff} />
                </Table.Td>
                <Table.Td>
                  {renewalKindWords(a.kind)}: {a.label}
                </Table.Td>
                <Table.Td>
                  <ThresholdBadge threshold={a.threshold} />
                </Table.Td>
                <Table.Td>{formatDay(a.validUntil)}</Table.Td>
                <Table.Td>{formatDay(a.raisedOn)}</Table.Td>
                <Table.Td>{!a.needsAcknowledgement ? "-" : a.acknowledgement ? `Acknowledged by ${a.acknowledgement.byName}` : "Waiting for acknowledgement"}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={alertsQuery} />
    </Stack>
  );
}
