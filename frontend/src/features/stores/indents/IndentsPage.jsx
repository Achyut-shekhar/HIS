// Indents (/stores/indents): the indents the person may see (their units', or all for the store keeper and the materials manager), newest first, and
// the issues sent to their units waiting for an Acknowledge. "Raise an indent" is offered to holders of pharmacy.indent.create.
import { useState } from "react";
import { Alert, Anchor, Badge, Button, NativeSelect, Stack, Table, Text, Title } from "@mantine/core";
import { Link } from "react-router";
import { INDENT_STATUSES } from "@his/shared/stores-rules";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { STORES_PERMISSIONS } from "../permissions.js";
import { indentStatusWords, issueStatusWords } from "../words.js";
import { LoadMore, personName, QueryState } from "../stock/parts.jsx";
import { pagedRows, useIndents, useIssues } from "../stock/stock.queries.js";

const STATUS_OPTIONS = [{ value: "", label: "Every status" }, ...INDENT_STATUSES.map((s) => ({ value: s, label: indentStatusWords(s) }))];

function IssuesForUnits() {
  const q = useIssues({ status: "ISSUED" });
  const rows = pagedRows(q, "issues");
  return (
    <Stack gap="xs" aria-label="Issues to acknowledge">
      <Title order={3} size="h4">
        Issues to acknowledge
      </Title>
      <QueryState query={q} what="the issues" />
      {q.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No issue is waiting for you to acknowledge.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Issues waiting for the unit">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Issue</Table.Th>
              <Table.Th>Indent</Table.Th>
              <Table.Th>Unit</Table.Th>
              <Table.Th>Issued</Table.Th>
              <Table.Th ta="right">Units</Table.Th>
              <Table.Th>State</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((i) => (
              <Table.Tr key={i.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/stores/issues/${i.id}`}>
                    {i.number}
                  </Anchor>
                </Table.Td>
                <Table.Td>{i.indentNumber}</Table.Td>
                <Table.Td>{i.toUnit?.name}</Table.Td>
                <Table.Td>{formatInstant(i.issuedAt)}</Table.Td>
                <Table.Td ta="right">{i.totalUnits}</Table.Td>
                <Table.Td>{issueStatusWords(i.status)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <LoadMore query={q} />
    </Stack>
  );
}

export function IndentsPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState("");
  const q = useIndents({ status });
  const rows = pagedRows(q, "indents");
  const mayRaise = can(STORES_PERMISSIONS.indentCreate);
  return (
    <Stack maw={1000}>
      <PageHeader
        title="Indents"
        action={
          mayRaise && (
            <Button component={Link} to="/stores/indents/new">
              Raise an indent
            </Button>
          )
        }
      >
        <Text size="sm" c="dimmed">
          What a unit asks the main store for, newest first. A line above its usual use is marked for the requester and the store keeper; it does not stop the indent.
        </Text>
      </PageHeader>
      <NativeSelect label="Status" w={240} data={STATUS_OPTIONS} value={status} onChange={(e) => setStatus(e.currentTarget.value)} />
      <QueryState query={q} what="the indents" />
      {q.isSuccess && rows.length === 0 && (
        <Alert color="gray" role="status">
          No indent to show.
        </Alert>
      )}
      {rows.length > 0 && (
        <Table withTableBorder aria-label="Indents">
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
            {rows.map((i) => (
              <Table.Tr key={i.id}>
                <Table.Td>
                  <Anchor component={Link} to={`/stores/indents/${i.id}`}>
                    {i.number}
                  </Anchor>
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
      <LoadMore query={q} />
      {mayRaise && <IssuesForUnits />}
    </Stack>
  );
}
