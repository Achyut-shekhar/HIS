// Expired licences (/facilities/expired-licences, facilities.licence.read): the licences that are expired today, longest expired first, for the medical
// superintendent (GET /facilities/licences/expired). Days since is 1 the day after the valid-until date.
import { Anchor, Stack, Table, Text } from "@mantine/core";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { licenceKindWords } from "../words.js";
import { useExpiredLicences } from "./compliance.queries.js";
import { QueryState, personText } from "./parts.jsx";

export function ExpiredLicencesPage() {
  const query = useExpiredLicences();
  const rows = query.data?.licences ?? [];
  return (
    <Stack maw={1000}>
      <PageHeader title="Expired licences">
        <Text size="sm" c="dimmed">
          Licences with no period of validity in force today, the longest expired first.
        </Text>
      </PageHeader>
      <QueryState query={query} what="expired licences" />
      {query.isSuccess && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No licence is expired.
        </Text>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Expired licences">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Licence</Table.Th>
              <Table.Th>Kind</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>Expired on</Table.Th>
              <Table.Th>Days since</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((l) => (
              <Table.Tr key={l.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/facilities/licences/${l.id}`} size="sm">
                    {l.name}
                  </Anchor>
                </Table.Td>
                <Table.Td>{licenceKindWords(l.kind)}</Table.Td>
                <Table.Td>{personText(l.owner)}</Table.Td>
                <Table.Td>{formatDay(l.expiredOn)}</Table.Td>
                <Table.Td>{l.daysSince}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
