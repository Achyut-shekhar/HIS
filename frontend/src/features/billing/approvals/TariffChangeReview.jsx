// What an approver reads before deciding a tariff change (the detail of
// GET /approvals/:id for billing.tariff_change): the date, the reason and
// note, and every line with its old and new price, the change in per cent
// (integer maths on paise, one decimal) and its flags.
//
// Sorted by line, or by the size of the change (biggest first, new prices and
// ends last); filtered by price list. While the request is waiting, the lines
// that approving would now refuse (staleLines) are marked. "Old" is the price
// the maker saw when proposing.
import { useState } from "react";
import { Alert, Badge, Group, NativeSelect, Paper, SegmentedControl, Stack, Table, Text } from "@mantine/core";
import { Money } from "../../../shared/Money.jsx";
import { formatDay } from "../../../shared/when.js";
import { changeTenths, formatChange } from "../change-percent.js";
import { actionLabel, ARROW, LINE_CODE_WORDS, reasonLabel, tariffFlagLabel, WARNING_FLAGS } from "../words.js";

const SORTS = [
  { value: "line", label: "By line" },
  { value: "change", label: "By size of change" },
];

const lineWords = (code) => LINE_CODE_WORDS[code] ?? String(code).replace(/_/g, " ");

/** Lines in the chosen order: by line, or by |change| (biggest first; lines without a change last, by line). */
export function sortLines(lines, sort) {
  const rows = lines.map((l) => ({ l, tenths: changeTenths(l.oldAmountPaise, l.amountPaise) }));
  if (sort === "change") {
    rows.sort((a, b) => {
      if (a.tenths === null || b.tenths === null) return (a.tenths === null) - (b.tenths === null) || a.l.line - b.l.line;
      return Math.abs(b.tenths) - Math.abs(a.tenths) || a.l.line - b.l.line;
    });
  } else {
    rows.sort((a, b) => a.l.line - b.l.line);
  }
  return rows;
}

export function TariffChangeReview({ request, detail }) {
  const [sort, setSort] = useState("line");
  const [list, setList] = useState("");
  const lines = detail?.lines ?? [];
  const stale = new Map((detail?.staleLines ?? []).map((s) => [s.line, s.code]));
  const listCodes = [...new Set(lines.map((l) => l.priceList.code))].sort();
  const shown = sortLines(
    lines.filter((l) => list === "" || l.priceList.code === list),
    sort,
  );
  const decided = request.status !== "PENDING";

  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Group gap="xl" wrap="wrap">
          <Text size="sm">
            <Text span fw={600}>
              Starts on:
            </Text>{" "}
            {formatDay(detail.effectiveFrom)}
          </Text>
          <Text size="sm">
            <Text span fw={600}>
              Reason:
            </Text>{" "}
            {reasonLabel(detail.reason)}
          </Text>
          <Text size="sm">
            <Text span fw={600}>
              Lines:
            </Text>{" "}
            {detail.lineCount}
          </Text>
          <Text size="sm">
            <Text span fw={600}>
              Made with:
            </Text>{" "}
            {detail.source === "CSV" ? `a CSV file${detail.fileName ? ` (${detail.fileName})` : ""}` : "the form"}
          </Text>
        </Group>
        {detail.note && (
          <Text size="sm" mt="xs" style={{ whiteSpace: "pre-wrap" }}>
            <Text span fw={600}>
              Note:
            </Text>{" "}
            {detail.note}
          </Text>
        )}
      </Paper>

      {stale.size > 0 && (
        <Alert color="orange" role="status" title="Approving would now be refused for these lines">
          {[...stale].map(([line, code]) => `Line ${line}: ${lineWords(code)}`).join("; ")}.
        </Alert>
      )}

      <Group justify="space-between" align="flex-end">
        <SegmentedControl data={SORTS} value={sort} onChange={setSort} aria-label="Sort the lines" />
        {listCodes.length > 1 && (
          <NativeSelect
            label="Price list"
            data={[{ value: "", label: "Every list" }, ...listCodes.map((c) => ({ value: c, label: c }))]}
            value={list}
            onChange={(e) => {
              const { value } = e.currentTarget;
              setList(value);
            }}
            w={200}
          />
        )}
      </Group>

      <Text size="xs" c="dimmed">
        Old is the price when this was proposed{decided ? "" : "; New is what approving sets"}.
      </Text>
      <Table striped aria-label="Lines" withTableBorder>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Line</Table.Th>
            <Table.Th>Service</Table.Th>
            <Table.Th>Price list</Table.Th>
            <Table.Th>Doctor</Table.Th>
            <Table.Th>Action</Table.Th>
            <Table.Th>Old {ARROW} new</Table.Th>
            <Table.Th>Change</Table.Th>
            <Table.Th>Flags</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {shown.map(({ l, tenths }) => (
            <Table.Tr key={l.line} data-line={l.line} data-stale={stale.has(l.line) ? "true" : undefined}>
              <Table.Td>{l.line}</Table.Td>
              <Table.Td>
                <Text span ff="monospace" size="sm">
                  {l.service.code}
                </Text>{" "}
                {l.service.name}
              </Table.Td>
              <Table.Td ff="monospace">{l.priceList.code}</Table.Td>
              <Table.Td>{l.doctor ? `${l.doctor.fullName} (${l.doctor.employeeNo})` : "Standard (any doctor)"}</Table.Td>
              <Table.Td>{actionLabel(l.action)}</Table.Td>
              <Table.Td>
                <Money paise={l.oldAmountPaise} empty="No price" /> {ARROW} <Money paise={l.amountPaise} empty="Ended" />
              </Table.Td>
              <Table.Td style={{ fontVariantNumeric: "tabular-nums" }}>{tenths === null ? "-" : formatChange(tenths)}</Table.Td>
              <Table.Td>
                <Group gap={4}>
                  {l.flags.map((f) => (
                    <Badge key={f} size="sm" color={WARNING_FLAGS.has(f) ? "orange" : "blue"} variant="light">
                      {tariffFlagLabel(f)}
                    </Badge>
                  ))}
                  {stale.has(l.line) && (
                    <Badge size="sm" color="red" variant="light">
                      Would be refused: {lineWords(stale.get(l.line))}
                    </Badge>
                  )}
                </Group>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}
