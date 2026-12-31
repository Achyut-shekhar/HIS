// The Prescription panel of the consultation page (slice 6, workflows step 8):
// the visit's own doctor searches the formulary, adds lines (dose, unit, route,
// frequency, days, instructions), selects Check for the allergy, duplicate and
// dose-range checks, gives a reason for each allergy match or dose outside the
// range, and selects Sign and send. Signed prescriptions are listed with Print
// and Cancel (with a reason).
//
// - The server decides the checks: Check saves nothing, and Sign and send runs
//   them again. Any change to a line (not to a reason) makes the shown checks
//   stale, so Check has to be run again before signing.
// - Sign and send is off until the allergy list is reviewed for the current
//   list ("Review the allergy list before prescribing") and every warning has
//   its reason; a duplicate has to be removed.
// - One Idempotency-Key per attempt: Retry after a lost answer never signs the
//   prescription twice. The key changes when the draft changes.
// - Results are said in words as well as colour. "No dose rule" is never read
//   as safe; the dose rules are provisional until the hospital approves them.
// - No price is shown or sent.
import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Card, Group, Loader, NativeSelect, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { RequestNonFormularyButton } from "../../stores/index.js";
import { PRESCRIBE_ALLERGY_FIRST_WORDS, PRESCRIPTION_PROBLEM, prescriptionRefusalText } from "../words.js";
import { CancelPrescriptionDialog } from "./CancelPrescriptionDialog.jsx";
import { PrescriptionSlip } from "./PrescriptionSlip.jsx";
import { PrescriptionsList } from "./PrescriptionsList.jsx";
import {
  FREQUENCIES,
  INSTRUCTIONS_MAX,
  MAX_LINES,
  REASON_MAX,
  ROUTES,
  addLine,
  allergyCheckWords,
  checkBody,
  doseCheckWords,
  drugTitle,
  duplicateWords,
  draftErrors,
  draftIsValid,
  frequencyLabel,
  hasItem,
  isDuplicate,
  needsAllergyReason,
  needsDoseReason,
  patchLine,
  removeLine,
  routeLabel,
  signBody,
  signingNeeds,
  unitLabel,
} from "./prescription-form.js";
import { useCheckPrescription, useFormularySearch, useSignPrescription, useVisitPrescriptions } from "./prescriptions.queries.js";

const REASON_FIELDS = new Set(["allergyReason", "doseReason"]);

function Picker({ visitId, onAdd, lines, disabled }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  // With the visit, the search also lists this patient's approved non-formulary medicines (slice 29).
  const search = useFormularySearch(visitId);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      return;
    }
    const timer = setTimeout(() => {
      search.mutate(trimmed, { onSuccess: (rows) => setResults(Array.isArray(rows) ? rows : []) });
    }, 180);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <Stack gap="xs">
      <TextInput
        label="Search the formulary"
        placeholder="Type a drug name, strength or form (for example paracetamol 500)"
        autoComplete="off"
        spellCheck={false}
        value={query}
        disabled={disabled}
        onChange={(e) => setQuery(e.currentTarget.value)}
      />
      {search.isPending && (
        <Group gap="xs">
          <Loader size="xs" />
          <Text size="xs" c="dimmed">
            Searching...
          </Text>
        </Group>
      )}
      {search.isError && (
        <Text size="xs" c="red" role="alert">
          {prescriptionRefusalText(search.error)}
        </Text>
      )}
      {query.trim().length >= 2 && search.isSuccess && results.length === 0 && (
        <Text size="xs" c="dimmed" role="status">
          No formulary drug matches.
        </Text>
      )}
      {results.length > 0 && (
        <Stack gap={4} role="list" aria-label="Formulary search results">
          {results.map((s) => {
            const added = hasItem(lines, s.id);
            const title = drugTitle(s);
            return (
              <Group key={s.id} justify="space-between" wrap="nowrap" role="listitem">
                <Text size="sm">
                  <strong>{title}</strong>
                  {s.genericName && s.genericName !== s.name ? ` · ${s.genericName}` : ""}{" "}
                  {s.nonFormularyApproved === true && (
                    <Badge color="orange" variant="light" tt="none">
                      Non-formulary, approved
                    </Badge>
                  )}
                </Text>
                <Button
                  size="xs"
                  variant="light"
                  disabled={disabled || added}
                  aria-label={`Add ${title}`}
                  onClick={() => {
                    onAdd(s);
                    setQuery("");
                    setResults([]);
                  }}
                >
                  {added ? "Added" : "Add"}
                </Button>
              </Group>
            );
          })}
        </Stack>
      )}
    </Stack>
  );
}

/** What Check found for one line, in words, with the reason fields it asks for. */
function LineChecks({ line, check, busy, onReason }) {
  const title = drugTitle(line.item);
  const allergyMatch = needsAllergyReason(check);
  const outOfRange = needsDoseReason(check);
  const noRule = check.dose?.result === "NO_RULE";
  return (
    <Stack gap={4} aria-label={`Checks for ${title}`}>
      <Text size="sm" c={allergyMatch ? "red.9" : undefined} fw={allergyMatch ? 600 : undefined}>
        {allergyCheckWords(check)}
        {allergyMatch ? " (needs a reason)" : ""}
      </Text>
      <Text size="sm" c={outOfRange ? "red.9" : noRule ? "dimmed" : undefined} fw={outOfRange ? 600 : undefined}>
        {doseCheckWords(check, line)}
        {outOfRange ? " (needs a reason)" : ""}
      </Text>
      {isDuplicate(check) && (
        <Text size="sm" c="red.9" fw={600}>
          {duplicateWords(check)}. Remove this line.
        </Text>
      )}
      {allergyMatch && (
        <Textarea
          label={`Reason for the allergy match on ${title}`}
          withAsterisk
          autosize
          minRows={1}
          maxLength={REASON_MAX}
          value={line.allergyReason}
          disabled={busy}
          
          onChange={(e) => onReason({ allergyReason: e.currentTarget.value })}
        />
      )}
      {outOfRange && (
        <Textarea
          label={`Reason for the dose outside the range on ${title}`}
          withAsterisk
          autosize
          minRows={1}
          maxLength={REASON_MAX}
          value={line.doseReason}
          disabled={busy}
          
          onChange={(e) => onReason({ doseReason: e.currentTarget.value })}
        />
      )}
    </Stack>
  );
}

/**
 * visit: the visit view. canPrescribe: the visit's own doctor, visit with the
 * doctor (may write). canCancel: the visit's own doctor, during or after the
 * consultation. reviewed: the allergy list is reviewed for its current state.
 */
export function PrescriptionPanel({ visit, canPrescribe, canCancel, reviewed }) {
  const list = useVisitPrescriptions(visit.id);
  const check = useCheckPrescription(visit.id);
  const sign = useSignPrescription(visit.id, visit.patient?.id);
  const { printing, print } = usePrint();
  const [lines, setLines] = useState([]);
  const [checked, setChecked] = useState(null); // { ruleSet, byLine: [check per line] } for the lines as they are now
  const [showErrors, setShowErrors] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const keyRef = useRef(newAttemptKey());
  const prescriptions = list.data?.prescriptions ?? [];

  function edit(next, { reasonOnly = false } = {}) {
    keyRef.current = newAttemptKey(); // a different draft is a different attempt
    sign.reset();
    if (!reasonOnly) {
      check.reset();
      setChecked(null);
    }
    setLines(next);
  }
  const change = (key, patch) => edit(patchLine(lines, key, patch), { reasonOnly: Object.keys(patch).every((k) => REASON_FIELDS.has(k)) });

  function runCheck() {
    setShowErrors(true);
    if (!draftIsValid(lines)) return;
    sign.reset();
    check.mutate(checkBody(lines), {
      onSuccess: (answer) => {
        const byLine = lines.map((_, i) => (answer?.lines ?? []).find((c) => c.index === i) ?? null);
        setChecked({ ruleSet: answer?.ruleSet ?? null, byLine });
      },
    });
  }

  function send() {
    sign.mutate(
      { body: signBody(lines, checked.byLine), idempotencyKey: keyRef.current },
      {
        onSuccess: () => {
          keyRef.current = newAttemptKey();
          setLines([]);
          setChecked(null);
          setShowErrors(false);
          check.reset();
        },
        onError: (err) => {
          if (err.code === PRESCRIPTION_PROBLEM.PRESCRIPTION_CHECKS) setChecked(null); // the checks moved on: run Check again
          if (err.status === 409) list.refetch();
        },
      },
    );
  }

  const errors = draftErrors(lines);
  const complete = checked && checked.byLine.every(Boolean);
  const needs = signingNeeds(lines, complete ? checked.byLine : null);
  const canSign = canPrescribe && lines.length > 0 && reviewed && needs.length === 0;
  const err = sign.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const printable = prescriptions.find((p) => printing === `rx-${p.id}`);

  return (
    <Card withBorder aria-label="Prescription">
      <Stack gap="md">
        <Group justify="space-between" wrap="wrap">
          <Title order={4} component="h3">
            Prescription
          </Title>
          {checked?.ruleSet?.status === "PROVISIONAL" && (
            <Badge color="orange" variant="light" tt="none">
              Provisional dose rules
            </Badge>
          )}
        </Group>

        {list.isLoading && (
          <Text size="sm" c="dimmed">
            Reading prescriptions...
          </Text>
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
        {list.isSuccess && prescriptions.length === 0 && (
          <Text size="sm" c="dimmed">
            Nothing prescribed in this visit yet.
          </Text>
        )}
        {prescriptions.length > 0 && (
          <PrescriptionsList prescriptions={prescriptions} onPrint={(p) => print(`rx-${p.id}`)} onCancel={canCancel ? setCancelling : undefined} />
        )}

        {canPrescribe && (
          <>
            <Picker visitId={visit.id} disabled={sign.isPending || lines.length >= MAX_LINES} lines={lines} onAdd={(s) => edit(addLine(lines, s))} />
            <RequestNonFormularyButton encounter={{ kind: "VISIT", id: visit.id }} disabled={sign.isPending} />
            {lines.length > 0 && (
              <Stack gap="xs" role="list" aria-label="Prescription lines to sign">
                {lines.map((l, i) => {
                  const title = drugTitle(l.item);
                  const lineCheck = checked?.byLine[i] ?? null;
                  const e = showErrors ? errors[i] : {};
                  return (
                    <Card key={l.key} withBorder padding="sm" role="listitem" aria-label={`Prescription line: ${title}`}>
                      <Stack gap="xs">
                        <Group justify="space-between" wrap="wrap">
                          <Text size="sm" fw={600}>
                            {title}
                            {l.item.genericName && l.item.genericName !== l.item.name ? ` · ${l.item.genericName}` : ""}
                          </Text>
                          <Button size="xs" variant="subtle" color="red" disabled={sign.isPending} onClick={() => edit(removeLine(lines, l.key))}>
                            Remove
                          </Button>
                        </Group>
                        <Group gap="sm" align="flex-start" wrap="wrap">
                          <TextInput
                            label={`Dose for ${title}`}
                            inputMode="decimal"
                            autoComplete="off"
                            w={110}
                            value={l.dose}
                            error={e.dose}
                            disabled={sign.isPending}
                            onChange={(ev) => change(l.key, { dose: ev.currentTarget.value })}
                          />
                          {/* The dose is in the drug's own unit: the server refuses any other. */}
                          <NativeSelect
                            label={`Unit for ${title}`}
                            w={140}
                            value={l.doseUnit}
                            data={[{ value: l.doseUnit, label: unitLabel(l.doseUnit) }]}
                            disabled
                          />
                          <NativeSelect
                            label={`Route for ${title}`}
                            w={190}
                            value={l.route}
                            data={(ROUTES.includes(l.route) ? ROUTES : [l.route, ...ROUTES]).map((r) => ({ value: r, label: routeLabel(r) }))}
                            disabled={sign.isPending}
                            onChange={(ev) => change(l.key, { route: ev.currentTarget.value })}
                          />
                          <NativeSelect
                            label={`Frequency for ${title}`}
                            w={210}
                            value={l.frequency}
                            data={FREQUENCIES.map((f) => ({ value: f, label: frequencyLabel(f) }))}
                            disabled={sign.isPending}
                            onChange={(ev) => change(l.key, { frequency: ev.currentTarget.value })}
                          />
                          <TextInput
                            label={`Days for ${title}`}
                            inputMode="numeric"
                            autoComplete="off"
                            w={100}
                            value={l.durationDays}
                            error={e.durationDays}
                            disabled={sign.isPending}
                            onChange={(ev) => change(l.key, { durationDays: ev.currentTarget.value })}
                          />
                        </Group>
                        <TextInput
                          label={`Instructions for ${title}`}
                          placeholder="Optional (for example after food)"
                          autoComplete="off"
                          maxLength={INSTRUCTIONS_MAX}
                          value={l.instructions}
                          error={e.instructions}
                          disabled={sign.isPending}
                          onChange={(ev) => change(l.key, { instructions: ev.currentTarget.value })}
                        />
                        {lineCheck && <LineChecks line={l} check={lineCheck} busy={sign.isPending} onReason={(patch) => change(l.key, patch)} />}
                      </Stack>
                    </Card>
                  );
                })}
              </Stack>
            )}
            {check.isError && (
              <Alert color="red" role="alert">
                {prescriptionRefusalText(check.error)}
              </Alert>
            )}
            {err && uncertain && (
              <Alert color="orange" title="Not sure the prescription was signed" role="alert">
                <Stack gap="xs">
                  <Text size="sm">The answer did not arrive. Retry will not sign it twice.</Text>
                  <Group>
                    <Button size="xs" onClick={send}>
                      Retry
                    </Button>
                  </Group>
                </Stack>
              </Alert>
            )}
            {err && !uncertain && (
              <Alert color="red" role="alert">
                {prescriptionRefusalText(err)}
              </Alert>
            )}
            {!reviewed && (
              <Alert color="yellow" role="status">
                {PRESCRIBE_ALLERGY_FIRST_WORDS}.
              </Alert>
            )}
            {lines.length > 0 && needs.length > 0 && (
              <Alert color="gray" role="status" title="Before signing">
                <Stack gap={2}>
                  {needs.map((n) => (
                    <Text key={n} size="sm">
                      • {n}
                    </Text>
                  ))}
                </Stack>
              </Alert>
            )}
            <Group justify="flex-end" align="center" gap="sm">
              {lines.length > 0 && <Badge variant="light">{lines.length} to sign</Badge>}
              <Button variant="light" loading={check.isPending} disabled={lines.length === 0 || sign.isPending || check.isPending} onClick={runCheck}>
                Check
              </Button>
              <Button loading={sign.isPending} disabled={!canSign || sign.isPending} onClick={send}>
                Sign and send
              </Button>
            </Group>
          </>
        )}
      </Stack>
      {canCancel && <CancelPrescriptionDialog visitId={visit.id} prescription={cancelling} onClose={() => setCancelling(null)} />}
      {printable && (
        <PrintRoot>
          <PrescriptionSlip visit={visit} prescription={printable} />
        </PrintRoot>
      )}
    </Card>
  );
}
