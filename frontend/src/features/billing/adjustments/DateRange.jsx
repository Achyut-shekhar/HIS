// A From / To pair of date boxes for the Discounts and Refunds reports
// (hospital dates, YYYY-MM-DD). `valid` is for the caller to gate the read.
import { Group, TextInput } from "@mantine/core";
import { isDateOnly } from "@his/shared/dates";

/** True when both are dates and from <= to. */
export const validRange = (from, to) => isDateOnly(from) && isDateOnly(to) && from <= to;

export function DateRange({ from, to, onFrom, onTo, children }) {
  return (
    <Group align="flex-start">
      <TextInput type="date" label="From" name="from" w={200} value={from} error={isDateOnly(from) ? null : "Choose a date"} onChange={(e) => onFrom(e.currentTarget.value)} />
      <TextInput
        type="date"
        label="To"
        name="to"
        w={200}
        value={to}
        error={isDateOnly(to) ? (from > to ? "Not before the From date" : null) : "Choose a date"}
        onChange={(e) => onTo(e.currentTarget.value)}
      />
      {children}
    </Group>
  );
}
