// Catalogue lines as before and after (CataloguePreview: { line, op, code,
// before, after, changed, flags }), one table row per field, for the
// catalogue form's check and the approver's review.
//
// While a request is waiting, `before` is the catalogue as it is now and
// `after` what the line makes of it: the columns read "Before" and "After",
// and changed fields are highlighted. Once a request is decided, `before` is
// still the catalogue as it is now, which is after the change if it was
// approved. So a decided request's columns read "Current (today)" and
// "Requested", with no highlighting: nobody should read today's value as the
// old one. (A creation has no current row in the detail: "-" once decided.)
import { Badge, Group, Table, Text } from "@mantine/core";
import { ARROW, catalogueFlagLabel, categoryLabel, opLabel, payerLabel } from "../words.js";

const SERVICE_FIELDS = Object.freeze([
  ["name", "Name"],
  ["category", "Category"],
  ["department", "Department"],
  ["doctorPricing", "Doctor-specific prices"],
  ["active", "Status"],
]);
const PANEL_FIELDS = Object.freeze([
  ["name", "Name"],
  ["payerType", "Payer"],
  ["fallbackToCash", "Without a panel price"],
  ["active", "Status"],
]);

export const isServiceOp = (op) => op.startsWith("SERVICE_");
export const fieldsOf = (op) => (isServiceOp(op) ? SERVICE_FIELDS : PANEL_FIELDS);

/** A field's value in words. */
export function valueText(field, value) {
  if (value === null || value === undefined) return field === "department" ? "None" : "-";
  switch (field) {
    case "category":
      return categoryLabel(value);
    case "department":
      return `${value.name} (${value.code})`;
    case "doctorPricing":
      return value ? "Allowed" : "Not allowed";
    case "payerType":
      return payerLabel(value);
    case "fallbackToCash":
      return value ? "Cash price" : "Not priced";
    case "active":
      return value ? "Active" : "Deactivated";
    default:
      return String(value);
  }
}

/** The flags of a line as badges; fallback_to_cash stands out. */
export function CatalogueFlags({ flags }) {
  if (!flags?.length) return null;
  return (
    <Group gap={4}>
      {flags.map((f) => (
        <Badge key={f} size={f === "fallback_to_cash" ? "lg" : "sm"} color={f === "fallback_to_cash" ? "red" : "orange"} variant={f === "fallback_to_cash" ? "filled" : "light"}>
          {catalogueFlagLabel(f)}
        </Badge>
      ))}
    </Group>
  );
}

/** One table for `previews`: Line, What, Code, Field, Before/After (or Current (today)/Requested once decided). */
export function CatalogueDiffTable({ previews, decided = false, label, staleOf = () => null, showLine = true }) {
  const fromLabel = decided ? "Current (today)" : "Before";
  const toLabel = decided ? "Requested" : "After";
  return (
    <Table aria-label={label} withTableBorder withColumnBorders>
      <Table.Thead>
        <Table.Tr>
          {showLine && <Table.Th>Line</Table.Th>}
          <Table.Th>What</Table.Th>
          <Table.Th>Code</Table.Th>
          <Table.Th>Field</Table.Th>
          <Table.Th>{fromLabel}</Table.Th>
          <Table.Th>{toLabel}</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {previews.map((p) => {
          const fields = fieldsOf(p.op);
          const stale = staleOf(p.line);
          return fields.map(([key, name], i) => {
            const changed = !decided && p.changed.includes(key);
            return (
              <Table.Tr key={`${p.line}-${key}`} data-line={p.line} data-field={key} data-changed={changed ? "true" : undefined} bg={changed ? "yellow.0" : undefined}>
                {i === 0 && (
                  <>
                    {showLine && (
                      <Table.Td rowSpan={fields.length} valign="top">
                        {p.line}
                      </Table.Td>
                    )}
                    <Table.Td rowSpan={fields.length} valign="top">
                      <Text size="sm">{opLabel(p.op)}</Text>
                      <CatalogueFlags flags={p.flags} />
                      {stale && (
                        <Badge color="red" variant="light" size="sm" mt={4}>
                          Would be refused: {stale}
                        </Badge>
                      )}
                    </Table.Td>
                    <Table.Td rowSpan={fields.length} valign="top" ff="monospace">
                      {p.code}
                    </Table.Td>
                  </>
                )}
                <Table.Td>{name}</Table.Td>
                <Table.Td>{p.before === null ? (decided ? "-" : "(new)") : valueText(key, p.before[key])}</Table.Td>
                <Table.Td fw={changed ? 700 : undefined}>
                  {changed && p.before !== null && (
                    <Text span size="xs" c="dimmed" aria-hidden>
                      {ARROW}{" "}
                    </Text>
                  )}
                  {valueText(key, p.after[key])}
                </Table.Td>
              </Table.Tr>
            );
          });
        })}
      </Table.Tbody>
    </Table>
  );
}
