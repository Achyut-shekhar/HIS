// Licence alerts (/facilities/licence-alerts): the alerts the 00:20 job wrote (renewal due, 30 and 7 days, expired, duty due soon and overdue), open ones by
// default (POST /facilities/compliance/alerts/search). A login with only facilities.compliance.work sees only its own alerts and has no owner filter.
// Nobody is messaged: the alerts show here and on the menu number.
import { useState } from "react";
import { Anchor, Checkbox, Group, NativeSelect, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { ALERT_SUBJECT_KINDS, ALERT_THRESHOLDS } from "@his/shared/contracts/facilities-compliance";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { FACILITIES_PERMISSIONS } from "../permissions.js";
import { alertThresholdWords, alertWords, dutyKindWords, licenceKindWords } from "../words.js";
import { useAlerts } from "./compliance.queries.js";
import { OwnerSelect, QueryState, ShowMore, personText } from "./parts.jsx";

const SUBJECT_WORDS = { LICENCE: "Licences", DUTY: "Duties" };

export function AlertsPage() {
  const { can } = useAuth();
  const [subjectKind, setSubjectKind] = useState("");
  const [threshold, setThreshold] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [openOnly, setOpenOnly] = useState(true);
  const query = useAlerts({ subjectKind, threshold, ownerId, openOnly });
  const rows = query.data?.items ?? [];
  const seesAll = can(FACILITIES_PERMISSIONS.licenceRead, { hospitalWide: true });
  return (
    <Stack maw={1200}>
      <PageHeader title="Licence alerts">
        <Text size="sm" c="dimmed">
          Licences to renew and duties coming due. An alert closes when the licence is renewed or the duty is done.
        </Text>
      </PageHeader>
      <Group align="flex-end">
        <NativeSelect label="About" data={[{ value: "", label: "Licences and duties" }, ...ALERT_SUBJECT_KINDS.map((k) => ({ value: k, label: SUBJECT_WORDS[k] ?? k }))]} value={subjectKind} onChange={(e) => setSubjectKind(e.currentTarget.value)} w={220} />
        <NativeSelect label="Alert" data={[{ value: "", label: "Every alert" }, ...ALERT_THRESHOLDS.map((t) => ({ value: t, label: alertThresholdWords(t) }))]} value={threshold} onChange={(e) => setThreshold(e.currentTarget.value)} w={220} />
        {seesAll && <OwnerSelect value={ownerId} onChange={setOwnerId} />}
        <Checkbox label="Show closed alerts too" checked={!openOnly} onChange={(e) => setOpenOnly(!e.currentTarget.checked)} />
      </Group>
      <QueryState query={query} what="alerts" />
      {query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No alert.
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Licence alerts">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>About</Table.Th>
              <Table.Th>Alert</Table.Th>
              <Table.Th>Due on</Table.Th>
              <Table.Th>Raised on</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>Now</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((a) => (
              <Table.Tr key={a.id}>
                <Table.Td>
                  <Anchor component={Link} to={a.subjectKind === "LICENCE" ? `/facilities/licences/${a.subjectId}` : `/facilities/duties/${a.subjectId}`} size="sm">
                    {a.subjectName}
                  </Anchor>
                  <Text size="xs" c="dimmed">
                    {a.subjectKind === "LICENCE" ? licenceKindWords(a.subjectType) : dutyKindWords(a.subjectType)}
                  </Text>
                </Table.Td>
                <Table.Td>{alertWords(a.subjectKind, a.threshold)}</Table.Td>
                <Table.Td>{formatDay(a.dueOn)}</Table.Td>
                <Table.Td>{formatDay(a.raisedOn)}</Table.Td>
                <Table.Td>{personText(a.owner)}</Table.Td>
                <Table.Td>{a.open ? "Open" : "Closed"}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={query} />
    </Stack>
  );
}
