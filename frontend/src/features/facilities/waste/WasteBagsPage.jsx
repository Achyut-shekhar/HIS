// Waste bags (/facilities/waste/bags, facilities.waste.record): record today's bags of biomedical waste by category for one of the caller's units, today's entries
// and the entries still waiting for handover, and Correct (void with a reason and record the right one; only the recorder or the in-charge, as the server's
// youCan.correct says). Weights are typed in kilograms and sent as text; the server answers grams, shown through the shared helper. Nothing typed goes in an address.
import { useState } from "react";
import { Alert, Button, Card, Group, NativeSelect, Stack, Text, TextInput } from "@mantine/core";
import { createWasteEntryRequest } from "@his/shared/contracts/facilities-compliance";
import { WASTE_CATEGORIES, wasteCategoryTitle } from "@his/shared/facilities-compliance-rules";
import { addDays, hospitalDate } from "@his/shared/dates";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { facilitiesRefusalText } from "../words.js";
import { CorrectEntryDialog } from "./dialogs.jsx";
import { EntriesTable, QueryState, ShowMore, kg } from "./parts.jsx";
import { useRecordWaste, useWasteEntries, useWasteLookups } from "./waste.queries.js";

const CATEGORY_OPTIONS = WASTE_CATEGORIES.map((c) => ({ value: c, label: wasteCategoryTitle(c) }));

function RecordForm({ units }) {
  const mutation = useRecordWaste();
  const attempt = useAttemptKey();
  const today = hospitalDate();
  const [unitId, setUnitId] = useState(units.length === 1 ? units[0].id : "");
  const [date, setDate] = useState(today);
  const [category, setCategory] = useState("");
  const [bags, setBags] = useState("");
  const [weight, setWeight] = useState("");
  const [problem, setProblem] = useState(null);
  const [saved, setSaved] = useState(null);

  const submit = (e) => {
    e.preventDefault();
    setSaved(null);
    const parsed = createWasteEntryRequest.safeParse({ unitId, date, category, bags: bags.trim() === "" ? undefined : Number(bags), weightKg: weight.trim() });
    if (!parsed.success) return setProblem(parsed.error.issues[0]?.message ?? "Check the form");
    setProblem(null);
    mutation.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: ({ entry }) => {
          attempt.renew();
          setSaved(`Recorded ${entry.bags} ${entry.bags === 1 ? "bag" : "bags"}, ${kg(entry.grams)}, ${entry.category.toLowerCase()}.`);
          setBags("");
          setWeight("");
          mutation.reset();
        },
      },
    );
  };
  const error = problem ?? (mutation.isError ? facilitiesRefusalText(mutation.error) : null);
  return (
    <Card withBorder component="form" onSubmit={submit} aria-label="Record bags">
      <Stack gap="sm">
        <Text fw={600}>Record bags</Text>
        <Group align="flex-start" grow>
          <NativeSelect label="Unit" name="unitId" data={[{ value: "", label: "Choose the unit" }, ...units.map((u) => ({ value: u.id, label: u.name }))]} value={unitId} onChange={(e) => setUnitId(e.currentTarget.value)} />
          <TextInput type="date" label="Date" name="date" min={addDays(today, -1)} max={today} value={date} onChange={(e) => setDate(e.currentTarget.value)} description="Today, or yesterday until 10:00" />
        </Group>
        <NativeSelect label="Category" name="category" data={[{ value: "", label: "Choose the colour" }, ...CATEGORY_OPTIONS]} value={category} onChange={(e) => setCategory(e.currentTarget.value)} />
        <Group align="flex-start" grow>
          <TextInput label="Bags" name="bags" inputMode="numeric" value={bags} onChange={(e) => setBags(e.currentTarget.value)} description="1 to 999" />
          <TextInput label="Weight (kg)" name="weightKg" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.currentTarget.value)} description="For example 2.5; up to 3 decimals" />
        </Group>
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        {saved && (
          <Alert color="green" role="status">
            {saved}
          </Alert>
        )}
        <Group>
          <Button type="submit" loading={mutation.isPending}>
            Record bags
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

export function WasteBagsPage() {
  const lookups = useWasteLookups();
  const today = hospitalDate();
  const todays = useWasteEntries({ status: "ALL", from: today, to: today });
  const waiting = useWasteEntries({ status: "WAITING" });
  const [correcting, setCorrecting] = useState(null);
  const units = (lookups.data?.units ?? []).filter((u) => u.mayRecord);
  return (
    <Stack maw={1200}>
      <PageHeader title="Waste bags">
        <Text size="sm" c="dimmed">
          Record the bags of biomedical waste collected from your unit, one entry for each collection. Write no patient names.
        </Text>
      </PageHeader>
      <QueryState query={lookups} what="the units" />
      {lookups.isSuccess && units.length === 0 && (
        <Alert color="gray" role="status">
          You can record bags for no unit. Ask IT if you need it.
        </Alert>
      )}
      {units.length > 0 && <RecordForm units={units} />}
      <Text fw={600}>Recorded today</Text>
      <QueryState query={todays} what="today's bags" />
      {todays.isSuccess && todays.data.items.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No bags recorded today.
        </Text>
      )}
      {todays.data?.items.length > 0 && <EntriesTable entries={todays.data.items} label="Recorded today" onCorrect={setCorrecting} />}
      <ShowMore query={todays} />
      <Text fw={600}>Waiting for handover</Text>
      <QueryState query={waiting} what="the waiting bags" />
      {waiting.isSuccess && waiting.data.items.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          Nothing is waiting for handover.
        </Text>
      )}
      {waiting.data?.items.length > 0 && <EntriesTable entries={waiting.data.items} label="Waiting for handover" onCorrect={setCorrecting} />}
      <ShowMore query={waiting} />
      {correcting && <CorrectEntryDialog entry={correcting} onClose={() => setCorrecting(null)} />}
    </Stack>
  );
}
