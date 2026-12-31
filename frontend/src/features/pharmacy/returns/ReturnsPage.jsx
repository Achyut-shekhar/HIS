// Pharmacy > Returns (slice 20, M9): medicines a nurse returned from the ward. To check: the pharmacist says how many units go back on
// the shelf and how many are discarded (with a reason: opened, damaged, cold chain broken, expired); the two add up to the units
// returned. Every returned unit is credited to the patient's account at the batch price (the server does it). Checked: what was done.
import { useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, NativeSelect, Paper, Stack, Tabs, Text, TextInput } from "@mantine/core";
import { describeError } from "../../../shared/errors.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { MEDICATION_POLL_MS, useCheckReturn, useMedicationReturns } from "../medication/medication.queries.js";
import { uhidText } from "../medication/order-words.js";
import { PHARMACY_PERMISSIONS } from "../permissions.js";
import { useAuth } from "../../platform/auth/index.js";
import { DISCARD_REASON_LABELS, DISCARD_REASONS, medicationRefusalText, returnReasonWords } from "../words.js";
import { checkBody } from "./return-form.js";

const TABS = Object.freeze([
  { value: "PENDING_CHECK", label: "To check", empty: "No returned medicine is waiting to be checked." },
  { value: "CHECKED", label: "Checked", empty: "No returned medicine has been checked yet." },
]);

function Details({ r }) {
  return (
    <Stack gap={2}>
      <Group gap={8}>
        <Text fw={700}>{r.patient.fullName}</Text>
        <Text size="xs" c="dimmed">
          UHID <span className="his-mono">{uhidText(r.patient)}</span>, IP no. {r.ipNo}
        </Text>
      </Group>
      <Text size="sm">
        {r.itemName}: {r.units} {r.units === 1 ? "unit" : "units"} returned, batch {r.batchNo}, expires {formatDay(r.expiry)}, label <span className="his-mono">{r.labelCode}</span>
      </Text>
      <Text size="sm">
        Reason: {returnReasonWords(r.reason)}
        {r.note ? ` (${r.note})` : ""}. Returned by {r.returnedBy?.fullName} at {formatInstant(r.returnedAt)}.
      </Text>
    </Stack>
  );
}

function CheckForm({ r }) {
  const check = useCheckReturn(r.id);
  const [f, setF] = useState({ restocked: String(r.units), discarded: "0", discardReason: "" });
  const [error, setError] = useState(null);
  const set = (patch) => {
    setF((p) => ({ ...p, ...patch }));
    setError(null);
    check.reset();
  };
  function submit() {
    const out = checkBody(r, f);
    if (out.error) {
      setError(out.error);
      return;
    }
    check.mutate(out.body);
  }
  const discarding = String(f.discarded).trim() !== "" && String(f.discarded).trim() !== "0";
  return (
    <Stack gap={6}>
      <Group align="flex-start" gap="sm">
        <TextInput label="Back on the shelf" aria-label={`Back on the shelf, ${r.itemName}`} description="Units" inputMode="numeric" w={140} value={f.restocked} onChange={(e) => set({ restocked: e.currentTarget.value })} />
        <TextInput label="Discarded" aria-label={`Discarded, ${r.itemName}`} description="Units" inputMode="numeric" w={120} value={f.discarded} onChange={(e) => set({ discarded: e.currentTarget.value })} />
        {discarding && (
          <NativeSelect
            label="Why discarded"
            aria-label={`Why discarded, ${r.itemName}`}
            value={f.discardReason}
            data={[{ value: "", label: "Choose a reason" }, ...DISCARD_REASONS.map((v) => ({ value: v, label: DISCARD_REASON_LABELS[v] }))]}
            onChange={(e) => set({ discardReason: e.currentTarget.value })}
          />
        )}
      </Group>
      {(error || check.isError) && (
        <Alert color="red" role="alert">
          {error ?? medicationRefusalText(check.error)}
        </Alert>
      )}
      <Group>
        <Button loading={check.isPending} aria-label={`Check return of ${r.itemName}`} onClick={submit}>
          Check return
        </Button>
      </Group>
    </Stack>
  );
}

function ReturnCard({ r, canCheck }) {
  return (
    <Paper withBorder p="sm" aria-label={`Return of ${r.itemName}`}>
      <Stack gap={6}>
        <Details r={r} />
        {r.status === "PENDING_CHECK" ? (
          canCheck ? (
            <CheckForm r={r} />
          ) : (
            <Badge color="gray">Waiting to be checked</Badge>
          )
        ) : (
          r.check && (
            <Text size="sm">
              Checked by {r.check.checkedBy?.fullName} at {formatInstant(r.check.checkedAt)}: {r.check.restocked} back on the shelf, {r.check.discarded} discarded
              {r.check.discardReason ? ` (${DISCARD_REASON_LABELS[r.check.discardReason] ?? "reason not known"})` : ""}.
              {r.check.creditPaise !== undefined && r.check.creditPaise !== null && (
                <>
                  {" "}
                  Credited <Money paise={r.check.creditPaise} />.
                </>
              )}
            </Text>
          )
        )}
      </Stack>
    </Paper>
  );
}

export function ReturnsPage() {
  const { can } = useAuth();
  const canCheck = can(PHARMACY_PERMISSIONS.returnCheck, { hospitalWide: true });
  const [tab, setTab] = useState("PENDING_CHECK");
  const list = useMedicationReturns(tab);
  const rows = list.data?.rows ?? [];
  const current = TABS.find((t) => t.value === tab);
  return (
    <Stack maw={1000}>
      <PageHeader
        title="Returns"
        action={
          <Button variant="default" loading={list.isFetching && !list.isLoading} onClick={() => list.refetch()}>
            Refresh
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          Medicines the wards sent back. Say how many units go back on the shelf and how many are discarded. The list updates every {MEDICATION_POLL_MS / 1000} seconds.
        </Text>
      </PageHeader>
      <Tabs value={tab} onChange={(t) => t && setTab(t)} keepMounted={false}>
        <Tabs.List>
          {TABS.map((t) => (
            <Tabs.Tab key={t.value} value={t.value}>
              {t.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {TABS.map((t) => (
          <Tabs.Panel key={t.value} value={t.value} pt="sm">
            {t.value === tab && (
              <Stack gap="sm">
                {list.isLoading && (
                  <Center mt="xl">
                    <Loader />
                  </Center>
                )}
                {list.isError && !list.data && (
                  <Alert color="red" role="alert">
                    <Group justify="space-between">
                      <Text size="sm">{describeError(list.error).message}</Text>
                      <Button size="xs" onClick={() => list.refetch()}>
                        Try again
                      </Button>
                    </Group>
                  </Alert>
                )}
                {list.isSuccess && rows.length === 0 && (
                  <Alert color="gray" role="status">
                    {current.empty}
                  </Alert>
                )}
                {rows.map((r) => (
                  <ReturnCard key={r.id} r={r} canCheck={canCheck} />
                ))}
              </Stack>
            )}
          </Tabs.Panel>
        ))}
      </Tabs>
    </Stack>
  );
}
