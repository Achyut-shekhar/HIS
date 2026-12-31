// My licences and duties (/facilities/my-compliance, facilities.compliance.work): the licences and duties the caller owns, flagged ones first
// (GET /facilities/compliance/mine). The owner starts a renewal or records work done on the item's own page.
import { Anchor, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { dutyKindWords, licenceKindWords } from "../words.js";
import { useMyCompliance } from "./compliance.queries.js";
import { FlagBadges, QueryState } from "./parts.jsx";

export function MyCompliancePage() {
  const query = useMyCompliance();
  const items = query.data?.items ?? [];
  return (
    <Stack maw={1000}>
      <PageHeader title="My licences and duties">
        <Text size="sm" c="dimmed">
          The licences and statutory duties you own. Open one to start a renewal or record it done.
        </Text>
      </PageHeader>
      <QueryState query={query} what="your licences and duties" />
      {query.isSuccess && items.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          You do not own any licence or duty.
        </Text>
      )}
      {items.length > 0 && (
        <Table withTableBorder aria-label="My licences and duties">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Name</Table.Th>
              <Table.Th>Kind</Table.Th>
              <Table.Th>Due or valid until</Table.Th>
              <Table.Th>Flags</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {items.map((i) => (
              <Table.Tr key={`${i.subjectKind}-${i.subjectId}`}>
                <Table.Td>
                  <Anchor component={Link} to={i.subjectKind === "LICENCE" ? `/facilities/licences/${i.subjectId}` : `/facilities/duties/${i.subjectId}`} size="sm">
                    {i.name}
                  </Anchor>
                  <Text size="xs" c="dimmed">
                    {i.subjectKind === "LICENCE" ? "Licence" : "Duty"}
                  </Text>
                </Table.Td>
                <Table.Td>{i.subjectKind === "LICENCE" ? licenceKindWords(i.subjectType) : dutyKindWords(i.subjectType)}</Table.Td>
                <Table.Td>{i.dueOn ? formatDay(i.dueOn) : "No date"}</Table.Td>
                <Table.Td>
                  <FlagBadges flags={i.flags} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
