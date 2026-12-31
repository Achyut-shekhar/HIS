// The version a package change proposes (a new package's first version, or a new version): valid from a date, the included bed days and
// their class, what else is included (services up to a quantity, a category up to an amount, medicines and OT items up to an amount), and
// what is excluded. BED_DAYS is not listed: the bed days field is it. Amount limits are typed in rupees and read into paise by the shared
// money helper; an empty limit means no limit. `value` is the form's state; `versionFromState` makes the request's `version`.
import { Button, Group, NativeSelect, NumberInput, Paper, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { SERVICE_CATEGORIES } from "@his/shared/contracts/billing";
import { hospitalDate } from "@his/shared/dates";
import { BED_CLASS_LABELS, BED_CLASSES } from "@his/shared/inpatient-rules";
import { PACKAGE_BED_DAYS_MAX, PACKAGE_BED_DAYS_MIN, PACKAGE_EXCLUSIONS_MAX, PACKAGE_MAX_INCLUSIONS } from "@his/shared/package-rules";
import { readRupees } from "../cashier/cashier-money.js";
import { categoryLabel } from "../words.js";

export const emptyVersion = () => ({ validFrom: hospitalDate(), bedDays: 3, bedClass: "GENERAL", exclusionsNote: "", inclusions: [] });

const KIND_OPTIONS = [
  { value: "SERVICE", label: "A service" },
  { value: "CATEGORY", label: "A category of services" },
  { value: "MEDICINES", label: "Medicines and OT items" },
];
const newInclusion = () => ({ kind: "SERVICE", serviceCode: "", category: "INVESTIGATION", quantity: "", limit: "" });

/** Reads the form's rupees: "" is no limit (null); an unreadable amount is { error }. */
function limitOf(typed) {
  if (typed.trim() === "") return { paise: null };
  const read = readRupees(typed);
  return read.ok ? { paise: read.paise } : { error: read.message ?? "Enter the limit in rupees" };
}

/** The request's `version` from the state: { version } or { problems: [message] } for what could not be read. */
export function versionFromState(v) {
  const problems = [];
  const inclusions = v.inclusions.map((i, n) => {
    const at = `Inclusion ${n + 1}`;
    if (i.kind === "SERVICE") {
      const q = i.quantity.trim() === "" ? null : Number(i.quantity);
      if (q !== null && !Number.isInteger(q)) problems.push(`${at}: enter a whole quantity`);
      return { kind: "SERVICE", serviceCode: i.serviceCode.trim(), quantityLimit: q };
    }
    const l = limitOf(i.limit);
    if (l.error) problems.push(`${at}: ${l.error}`);
    return i.kind === "CATEGORY" ? { kind: "CATEGORY", category: i.category, limitPaise: l.paise ?? null } : { kind: "MEDICINES", limitPaise: l.paise ?? null };
  });
  return {
    problems,
    version: {
      validFrom: v.validFrom,
      bedDays: Number(v.bedDays),
      bedClass: v.bedClass,
      exclusionsNote: v.exclusionsNote.trim() === "" ? null : v.exclusionsNote.trim(),
      inclusions,
    },
  };
}

export function VersionFields({ value, onChange, disabled }) {
  const set = (patch) => onChange({ ...value, ...patch });
  const setInclusion = (n, patch) => set({ inclusions: value.inclusions.map((i, k) => (k === n ? { ...i, ...patch } : i)) });
  return (
    <Stack gap="sm">
      <Group align="flex-start" grow>
        <TextInput label="Valid from" type="date" value={value.validFrom} disabled={disabled} withAsterisk onChange={(e) => set({ validFrom: e.currentTarget.value })} />
        <NumberInput
          label="Included bed days"
          min={PACKAGE_BED_DAYS_MIN}
          max={PACKAGE_BED_DAYS_MAX}
          allowDecimal={false}
          value={value.bedDays}
          disabled={disabled}
          withAsterisk
          onChange={(v) => set({ bedDays: v })}
        />
        <NativeSelect label="Bed class (or lower)" data={BED_CLASSES.map((c) => ({ value: c, label: BED_CLASS_LABELS[c] }))} value={value.bedClass} disabled={disabled} onChange={(e) => set({ bedClass: e.currentTarget.value })} />
      </Group>
      <Text size="sm" fw={600}>
        What else the package includes
      </Text>
      {value.inclusions.map((i, n) => (
        <Paper key={n} withBorder p="xs" aria-label={`Inclusion ${n + 1}`}>
          <Group align="flex-end" wrap="wrap">
            <NativeSelect label="Includes" data={KIND_OPTIONS} value={i.kind} disabled={disabled} onChange={(e) => setInclusion(n, { kind: e.currentTarget.value })} />
            {i.kind === "SERVICE" && (
              <>
                <TextInput label="Service code" autoComplete="off" value={i.serviceCode} disabled={disabled} onChange={(e) => setInclusion(n, { serviceCode: e.currentTarget.value })} />
                <TextInput label="Up to this quantity (empty: no limit)" inputMode="numeric" value={i.quantity} disabled={disabled} onChange={(e) => setInclusion(n, { quantity: e.currentTarget.value })} />
              </>
            )}
            {i.kind === "CATEGORY" && (
              <NativeSelect label="Category" data={SERVICE_CATEGORIES.map((c) => ({ value: c, label: categoryLabel(c) }))} value={i.category} disabled={disabled} onChange={(e) => setInclusion(n, { category: e.currentTarget.value })} />
            )}
            {i.kind !== "SERVICE" && (
              <TextInput label="Up to this amount in rupees (empty: no limit)" inputMode="decimal" value={i.limit} disabled={disabled} onChange={(e) => setInclusion(n, { limit: e.currentTarget.value })} />
            )}
            <Button variant="subtle" color="red" size="xs" disabled={disabled} onClick={() => set({ inclusions: value.inclusions.filter((_, k) => k !== n) })}>
              Remove inclusion
            </Button>
          </Group>
        </Paper>
      ))}
      <Group>
        <Button variant="default" size="xs" disabled={disabled || value.inclusions.length >= PACKAGE_MAX_INCLUSIONS} onClick={() => set({ inclusions: [...value.inclusions, newInclusion()] })}>
          Add inclusion
        </Button>
      </Group>
      <Textarea
        label="What is not included (optional)"
        value={value.exclusionsNote}
        maxLength={PACKAGE_EXCLUSIONS_MAX}
        autosize
        minRows={2}
        disabled={disabled}
        onChange={(e) => set({ exclusionsNote: e.currentTarget.value })}
      />
    </Stack>
  );
}
