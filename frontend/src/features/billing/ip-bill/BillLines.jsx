// The lines of an inpatient account or a bill snapshot, grouped by category with a total per category. Amounts are signed integer paise
// (reversals and credits are negative), shown through the shared money helpers (SignedMoney). Nothing is computed here: the groups come
// from `categories` (the server's totals) and the lines are placed under their `category`. A concession (a line of kind CONCESSION, slice 28)
// is not a charge of a category: it sits in its own group "Concession" after the categories, with its reason in the description, and is
// negative. The approver's name is not printed (BL16).
import { Table, Text } from "@mantine/core";
import { CONCESSION_LINE_LABEL } from "@his/shared/billing-control-rules";
import { IP_BILL_LINE_CATEGORIES, IP_BILL_LINE_CATEGORY_LABELS } from "@his/shared/contracts/discharge";
import { formatDay } from "../../../shared/when.js";
import { SignedMoney } from "./signed-money.jsx";
import { BILL_LINE_KIND_WORDS } from "./words.js";

const CONCESSION = "CONCESSION";
const isConcession = (l) => l.kind === CONCESSION;
const categoryLabel = (c) => IP_BILL_LINE_CATEGORY_LABELS[c] ?? c;

export function BillLines({ lines = [], categories = [], label = "Charges by category" }) {
  // The server counts a concession line in its category (OTHER); it is drawn in its own group, so it is taken out of that category total here.
  const totals = new Map(categories.map((c) => [c.category, c.totalPaise]));
  for (const l of lines) if (isConcession(l) && totals.has(l.category) && Number.isSafeInteger(totals.get(l.category))) totals.set(l.category, totals.get(l.category) - l.amountPaise);
  // A line the package covered carries coveredPaise (positive); the column shows it negative.
  const hasCovered = lines.some((l) => l.coveredPaise > 0);
  const charged = lines.filter((l) => !isConcession(l));
  const concessions = lines.filter(isConcession);
  const groups = IP_BILL_LINE_CATEGORIES.filter((c) => charged.some((l) => l.category === c) || (totals.has(c) && !(totals.get(c) === 0 && lines.some((l) => isConcession(l) && l.category === c))));
  if (groups.length === 0 && concessions.length === 0) {
    return (
      <Text c="dimmed" role="status">
        No charges have been posted yet.
      </Text>
    );
  }
  const row = (l) => (
    <Table.Tr key={l.id}>
      <Table.Td>{formatDay(l.date)}</Table.Td>
      <Table.Td>
        {l.description}
        {BILL_LINE_KIND_WORDS[l.kind] ? (
          <Text span size="xs" c="dimmed">
            {" "}
            ({BILL_LINE_KIND_WORDS[l.kind]})
          </Text>
        ) : null}
      </Table.Td>
      <Table.Td ta="right">{l.quantity}</Table.Td>
      <Table.Td ta="right">
        <SignedMoney paise={l.amountPaise} />
      </Table.Td>
      {hasCovered && <Table.Td ta="right">{l.coveredPaise > 0 ? <SignedMoney paise={-l.coveredPaise} /> : null}</Table.Td>}
    </Table.Tr>
  );
  return (
    <Table aria-label={label} striped>
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Date</Table.Th>
          <Table.Th>Description</Table.Th>
          <Table.Th ta="right">Quantity</Table.Th>
          <Table.Th ta="right">Amount</Table.Th>
          {hasCovered && <Table.Th ta="right">Covered by package</Table.Th>}
        </Table.Tr>
      </Table.Thead>
      {groups.map((category) => (
        <Table.Tbody key={category} data-category={category}>
          <Table.Tr bg="var(--mantine-color-gray-light)">
            <Table.Td colSpan={3} fw={700}>
              {categoryLabel(category)}
            </Table.Td>
            <Table.Td ta="right" fw={700}>
              <SignedMoney paise={totals.get(category) ?? null} />
            </Table.Td>
            {hasCovered && <Table.Td />}
          </Table.Tr>
          {charged.filter((l) => l.category === category).map(row)}
        </Table.Tbody>
      ))}
      {concessions.length > 0 && (
        <Table.Tbody data-category={CONCESSION}>
          <Table.Tr bg="var(--mantine-color-gray-light)">
            <Table.Td colSpan={hasCovered ? 5 : 4} fw={700}>
              {CONCESSION_LINE_LABEL}
            </Table.Td>
          </Table.Tr>
          {concessions.map(row)}
        </Table.Tbody>
      )}
    </Table>
  );
}
