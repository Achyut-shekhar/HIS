// Today's digest (/mis/digest, where the bell alert opens), Past digests (/mis/digests) and one past digest (/mis/digests/:id). The server decides which digests the
// reader may see: the president is given live digests only (a shadow one is "not found").
import { Alert, Button, Stack, Table, Text } from "@mantine/core";
import { Link, useParams } from "react-router";
import { hospitalDate } from "@his/shared/dates";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { formatDay } from "../../shared/when.js";
import { MIS_PATHS } from "./mis-paths.js";
import { useDigest, useDigests, useLatestDigest } from "./mis.queries.js";
import { AudienceBadge, DigestView } from "./DigestView.jsx";
import { QueryState, ShowMore } from "./parts.jsx";

export function TodaysDigestPage() {
  const latest = useLatestDigest();
  const row = latest.data?.digests[0] ?? null;
  const digest = useDigest(row?.id ?? null);
  const today = hospitalDate();
  return (
    <Stack maw={1100}>
      <PageHeader title="Today's digest">
        <Text size="sm" c="dimmed">
          Yesterday's numbers, the numbers restated since the last digest, and the red flags with their owners. The digest is built at 9:00 each morning.
        </Text>
      </PageHeader>
      <QueryState query={latest} what="the digest" />
      {latest.data && row === null && <Text>No digest has been built for you yet.</Text>}
      {row && <QueryState query={digest} what="the digest" />}
      {row && row.date !== today && digest.data && (
        <Alert color="gray" role="status">
          Today's digest has not been built yet. This is the latest one, from {formatDay(row.date)}.
        </Alert>
      )}
      {digest.data && <DigestView digest={digest.data} />}
      {row && (
        <Button component={Link} to={MIS_PATHS.digests} variant="subtle" w="fit-content">
          Past digests
        </Button>
      )}
    </Stack>
  );
}

export function PastDigestsPage() {
  const query = useDigests();
  const rows = query.data?.pages.flatMap((p) => p.digests) ?? [];
  return (
    <Stack maw={900}>
      <PageHeader title="Past digests">
        <Text size="sm" c="dimmed">
          Every digest as it was written: old digests are never recalculated.
        </Text>
      </PageHeader>
      <QueryState query={query} what="the digests" />
      {query.data && rows.length === 0 && <Text>No digests yet.</Text>}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Past digests">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Date</Table.Th>
              <Table.Th>Audience</Table.Th>
              <Table.Th>Red flags</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((d) => (
              <Table.Tr key={d.id}>
                <Table.Td>
                  {formatDay(d.date)}
                  {d.late ? " (built late)" : ""}
                </Table.Td>
                <Table.Td>
                  <AudienceBadge audience={d.audience} />
                </Table.Td>
                <Table.Td>
                  {d.flagCount === 0 ? "None" : d.highCount > 0 ? `${d.flagCount} (${d.highCount} high)` : String(d.flagCount)}
                </Table.Td>
                <Table.Td>
                  <Button component={Link} to={MIS_PATHS.digestOne(d.id)} size="xs" aria-label={`Open the digest of ${formatDay(d.date)}`}>
                    Open
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ShowMore query={query} />
    </Stack>
  );
}

export function DigestPage() {
  const { id } = useParams();
  const query = useDigest(id);
  return (
    <Stack maw={1100}>
      <PageHeader title={query.data ? `Digest of ${formatDay(query.data.date)}` : "Digest"} parents={[{ label: "Past digests", to: MIS_PATHS.digests }]} />
      <QueryState query={query} what="the digest" />
      {query.data && <DigestView digest={query.data} />}
    </Stack>
  );
}
