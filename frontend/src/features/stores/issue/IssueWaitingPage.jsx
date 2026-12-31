// Issue (/stores/issue): the store keeper's list of indents waiting (submitted or partly issued), oldest first as the server sends them, and the
// issues made, with "Shortfalls only" for the materials manager (an acknowledgement or a receipt of less than was issued).
import { useState } from "react";
import { Alert, Anchor, Badge, Checkbox, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { useAuth } from "../../platform/auth/index.js";
import { STORES_PERMISSIONS } from "../permissions.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { indentStatusWords, issueStatusWords } from "../words.js";
import { LoadMore, personName, QueryState } from "../stock/parts.jsx";
import { pagedRows, useIndents, useIssues } from "../stock/stock.queries.js";

export function IssueWaitingPage() {
  const { can } = useAuth();
  const mayIssue = can(STORES_PERMISSIONS.issue);
  const submitted = useIndents({ status: "SUBMITTED" });
  const partly = useIndents({ status: "PARTLY_ISSUED" });
  const waiting = [...pagedRows(submitted, "indents"), ...pagedRows(partly, "indents")];
  const [shortOnly, setShortOnly] = useState(false);
  const issues = useIssues(shortOnly ? { short: "1" } : {});
  const made = pagedRows(issues, "issues");
  const loading = submitted.isLoading || partly.isLoading;
  const failed = submitted.isError ? submitted : partly.isError ? partly : null;
  return (
    <Stack maw={1000}>
      <PageHeader title="Issue">
        <Text size="sm" c="dimmed">
          {mayIssue ? "Indents waiting for the main store. Open one to see the batches the system will take, earliest expiry first." : "Indents waiting for the main store, and the issues made with their shortfalls."}
        </Text>
      </PageHeader>
      <Title order={3} size="h4">
        Indents waiting
      </Title>
      <QueryState query={failed ?? { isLoading: loading, isError: false }} what="the indents" />
      {!loading && !failed && waiting.length === 0 && (
        <Alert color="gray" role="status">
          No indent is waiting.
        </Alert>
      )}
      {waiting.length > 0 && (
        <Table withTableBorder aria-label="Indents waiting">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Indent</Table.Th>
              <Table.Th>Unit</Table.Th>
              <Table.Th>Raised</Table.Th>
              <Table.Th>By</Table.Th>
              <Table.Th ta="right">Lines</Table.Th>
              <Table.Th>State</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {waiting.map((i) => (
              <Table.Tr key={i.id}>
                <Table.Td>
                  {mayIssue ? (
                    <Anchor component={Link} to={`/stores/issue/${i.id}`}>
                      {i.number}
                    </Anchor>
                  ) : (
                    i.number
                  )}
                </Table.Td>
                <Table.Td>{i.unit?.name}</Table.Td>
                <Table.Td>{formatInstant(i.raisedAt)}</Table.Td>
                <Table.Td>{personName(i.raisedBy)}</Table.Td>
                <Table.Td ta="right">
                  {i.lineCount}
                  {i.highlightedCount > 0 && (
                    <Badge ml={6} color="orange" variant="light" tt="none">
                      {i.highlightedCount} highlighted
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>{indentStatusWords(i.status)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <LoadMore query={submitted} />
      <LoadMore query={partly} />
      <Title order={3} size="h4" mt="md">
        Issues made
      </Title>
      <Checkbox label="Shortfalls only" checked={shortOnly} onChange={(e) => setShortOnly(e.currentTarget.checked)} />
      <QueryState query={issues} what="the issues" />
      {issues.isSuccess && made.length === 0 && (
        <Alert color="gray" role="status">
          No issue to show.
        </Alert>
      )}
      {made.length > 0 && (
        <Table withTableBorder aria-label="Issues made">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Issue</Table.Th>
              <Table.Th>Indent</Table.Th>
              <Table.Th>To</Table.Th>
              <Table.Th>Issued</Table.Th>
              <Table.Th ta="right">Units</Table.Th>
              <Table.Th>State</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {made.map((i) => (
              <Table.Tr key={i.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/stores/issues/${i.id}`}>
                    {i.number}
                  </Anchor>
                </Table.Td>
                <Table.Td>{i.indentNumber}</Table.Td>
                <Table.Td>{i.toStore ? `${i.toUnit?.name} (store, ${i.toStore.code})` : i.toUnit?.name}</Table.Td>
                <Table.Td>{formatInstant(i.issuedAt)}</Table.Td>
                <Table.Td ta="right">{i.totalUnits}</Table.Td>
                <Table.Td>
                  {issueStatusWords(i.status)}
                  {i.short && (
                    <Badge ml={6} color="red" variant="light" tt="none">
                      Short by {i.shortUnits}
                    </Badge>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <LoadMore query={issues} />
    </Stack>
  );
}
