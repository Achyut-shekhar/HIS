// Search results: one row per patient, opened with Enter or a click, or with
// 1-9 for the nth row. Up and Down move between rows; Up on the first row
// goes back to the search box. Only the last 4 digits of a mobile are shown.
import { Alert, Badge, Group, Paper, Stack, Text, UnstyledButton } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { formatAgeSex, formatDate, maskMobile, relationLine, SEPARATOR } from "../format.js";

export const NOT_FOUND_MESSAGE = "Not found. Check the spelling, try the mobile, or press Alt+N to register (details carried over).";
export const TRUNCATED_MESSAGE = "More than 20 found: add the sex or the date of birth";

function rowsOf(list) {
  return Array.from(list?.querySelectorAll("[data-result-row]") ?? []);
}

/** Focuses the first result row inside `list`. Returns whether there was one. */
export function focusFirstRow(list) {
  const [first] = rowsOf(list);
  first?.focus();
  return Boolean(first);
}

export function SearchResults({ ref, result, today, onOpen, onLeaveList }) {
  if (!result) return null;
  const rows = result.data ?? [];

  function onKeyDown(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const list = event.currentTarget;
    const all = rowsOf(list);
    const at = all.indexOf(document.activeElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = at + (event.key === "ArrowDown" ? 1 : -1);
      if (next < 0) onLeaveList();
      else all[Math.min(next, all.length - 1)]?.focus();
      return;
    }
    if (/^[1-9]$/.test(event.key)) {
      const n = Number(event.key) - 1;
      if (n < rows.length) {
        event.preventDefault();
        onOpen(rows[n]);
      }
    }
  }

  if (rows.length === 0) {
    return (
      <Alert color="gray" role="status">
        {NOT_FOUND_MESSAGE}
      </Alert>
    );
  }
  return (
    <Stack gap="xs" ref={ref} onKeyDown={onKeyDown} role="list" aria-label="Patients found">
      {rows.map((p, i) => {
        const place = p.cityOrVillage || p.pinCode || "";
        const relation = relationLine(p.sex, p.relative);
        return (
          <Paper key={p.id} withBorder role="listitem">
            <UnstyledButton data-result-row={i} onClick={() => onOpen(p)} w="100%" p="xs" aria-label={`${i + 1}. ${p.fullName}`}>
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <div>
                  <Text fw={700}>
                    {i < 9 && (
                      <Text span c="dimmed" fw={400}>
                        {i + 1}.{" "}
                      </Text>
                    )}
                    <span>{p.fullName}</span>
                  </Text>
                  <Text size="sm">
                    {[formatAgeSex(p, today), relation, maskMobile(p.mobileLast4), place].filter(Boolean).join(SEPARATOR)}
                  </Text>
                </div>
                <Stack gap={2} align="flex-end">
                  <Text ff="monospace">{formatUhid(p.uhid)}</Text>
                  {p.foundByMergedUhid && (
                    <Badge color="blue" variant="light">
                      Found by merged UHID {formatUhid(p.foundByMergedUhid)}
                    </Badge>
                  )}
                  {p.deceased && (
                    <Badge color="dark" variant="filled">
                      Deceased {formatDate(p.deceased.date)}
                    </Badge>
                  )}
                  {p.status === "MERGED" && (
                    <Badge color="red" variant="light">
                      Merged into {formatUhid(p.mergedInto?.uhid)}
                    </Badge>
                  )}
                </Stack>
              </Group>
            </UnstyledButton>
          </Paper>
        );
      })}
      {result.truncated && (
        <Text size="sm" c="orange.8" role="status">
          {TRUNCATED_MESSAGE}
        </Text>
      )}
    </Stack>
  );
}
