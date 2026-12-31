// Order medicine and Change (Inpatient care 3, slice 20): search the formulary, choose the medicine, write the dose, route,
// how often, the start, the days (or, for a when-needed order, the indication and least interval), then Check. Check
// saves nothing: it shows the allergy, dose, duplicate and interaction results and asks a reason for each allergy
// match, dose outside the range and MAJOR interaction. The order is saved (and frozen) only after Check, with every
// reason given. Any change to the order makes the shown checks stale: Check again. One Idempotency-Key per attempt.
// Change is the same form for the same medicine, saving a new order and stopping the old one in one step. No price.
import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Checkbox, Group, Loader, Modal, NativeSelect, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { MAX_ORDER_DAYS, MED_FREQUENCIES, MED_REASON_MAX, MIN_ORDER_DAYS, SOS_INDICATION_MAX, SOS_INTERVAL_HOURS } from "@his/shared/contracts/medication";
import { INSTRUCTIONS_MAX, ROUTES } from "@his/shared/prescription-rules";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { formatInstant } from "../../../shared/when.js";
import { drugTitle } from "../../opd/index.js";
import { RequestNonFormularyButton } from "../../stores/index.js";
import { medicationRefusalText } from "../words.js";
import { PROVISIONAL_INTERACTIONS_TEXT, allergyWords, doseWords, medFrequencyLabel, medRouteLabel, medUnitLabel, severityWords } from "./medication-words.js";
import {
  checkBody,
  draftErrors,
  isSos,
  majorFindings,
  newDraft,
  draftFromOrder,
  realDuplicate,
  saveBody,
  stillNeeds,
  takesDays,
  takesFirstDose,
} from "./medication-form.js";
import { useChangeMedicationOrder, useCheckMedicationOrder, useMedicineSearch, usePlaceMedicationOrder } from "./medication.queries.js";

function Picker({ admissionId, onChoose, disabled }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  // With the admission, the search also lists this patient's approved non-formulary medicines (slice 29).
  const search = useMedicineSearch(admissionId);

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
        placeholder="Type a drug name, strength or form (for example ceftriaxone)"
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
        <Text size="xs" c="red.9" role="alert">
          {medicationRefusalText(search.error)}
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
                  disabled={disabled}
                  aria-label={`Choose ${title}`}
                  onClick={() => {
                    onChoose(s);
                    setQuery("");
                    setResults([]);
                  }}
                >
                  Choose
                </Button>
              </Group>
            );
          })}
        </Stack>
      )}
    </Stack>
  );
}

/** The check's answer in words, with the reason fields it asks for. */
function Checks({ draft, check, changingId, busy, onReason, onInteractionReason }) {
  const dup = realDuplicate(check, changingId);
  const allergyMatch = check.allergy?.result === "MATCH";
  const outOfRange = check.dose?.result === "OUT_OF_RANGE";
  const noRule = check.dose?.result === "NO_RULE";
  const majors = majorFindings(check);
  const moderates = (check.interactions ?? []).filter((f) => f.severity !== "MAJOR");
  return (
    <Stack gap={6} aria-label="Checks">
      <Text size="sm" c={allergyMatch ? "red.9" : undefined} fw={allergyMatch ? 600 : undefined}>
        {allergyWords(check.allergy)}
        {allergyMatch ? " (needs a reason)" : ""}
      </Text>
      <Text size="sm" c={outOfRange ? "red.9" : noRule ? "dimmed" : undefined} fw={outOfRange ? 600 : undefined}>
        {doseWords(check.dose, draft.item?.doseUnit)}
        {outOfRange ? " (needs a reason)" : ""}
      </Text>
      {dup && (
        <Text size="sm" c="red.9" fw={600}>
          Already ordered: stop the current order first, or use Change. ({dup.itemName})
        </Text>
      )}
      {(check.interactions ?? []).length === 0 && (
        <Text size="sm">Interactions: none found with the other active orders</Text>
      )}
      {[...majors, ...moderates].map((f) => (
        <Text key={f.otherOrderId} size="sm" c={f.severity === "MAJOR" ? "red.9" : undefined} fw={f.severity === "MAJOR" ? 600 : undefined}>
          {severityWords(f.severity)} interaction with {f.otherItemName}: {f.advice}
          {f.severity === "MAJOR" ? " (needs a reason)" : ""}
        </Text>
      ))}
      {check.interactionSet?.provisional && (
        <Badge color="orange" variant="light" tt="none" w="fit-content">
          {PROVISIONAL_INTERACTIONS_TEXT}
        </Badge>
      )}
      {check.stopAt && (
        <Text size="sm" c="dimmed">
          Stops on {formatInstant(check.stopAt)}
        </Text>
      )}
      {allergyMatch && (
        <Textarea
          label="Reason for the allergy match"
          withAsterisk
          autosize
          minRows={1}
          maxLength={MED_REASON_MAX}
          value={draft.allergyReason}
          disabled={busy}
          onChange={(e) => onReason({ allergyReason: e.currentTarget.value })}
        />
      )}
      {outOfRange && (
        <Textarea
          label="Reason for the dose outside the range"
          withAsterisk
          autosize
          minRows={1}
          maxLength={MED_REASON_MAX}
          value={draft.doseReason}
          disabled={busy}
          onChange={(e) => onReason({ doseReason: e.currentTarget.value })}
        />
      )}
      {majors.map((f) => (
        <Textarea
          key={f.otherOrderId}
          label={`Reason for the major interaction with ${f.otherItemName}`}
          withAsterisk
          autosize
          minRows={1}
          maxLength={MED_REASON_MAX}
          value={draft.interactionReasons[f.otherOrderId] ?? ""}
          disabled={busy}
          onChange={(e) => onInteractionReason(f.otherOrderId, e.currentTarget.value)}
        />
      ))}
    </Stack>
  );
}

/**
 * admissionId: the admission. allergy: { reviewed, review } from useEncounterAllergyReview (ordering needs a reviewed
 * allergy list). changing: the order being changed (null: a new order). onClose: closes the dialog.
 */
export function MedicationOrderForm({ admissionId, allergy, changing = null, onClose }) {
  const [draft, setDraft] = useState(() => (changing ? draftFromOrder(changing) : null));
  const [checked, setChecked] = useState(null); // the check's answer for the draft as it is now
  const [showErrors, setShowErrors] = useState(false);
  const check = useCheckMedicationOrder(admissionId);
  const place = usePlaceMedicationOrder(admissionId);
  const change = useChangeMedicationOrder(changing?.id ?? "none");
  const save = changing ? change : place;
  const keyRef = useRef(newAttemptKey());

  function edit(patch, { reasonOnly = false } = {}) {
    keyRef.current = newAttemptKey(); // a different draft is a different attempt
    save.reset();
    if (!reasonOnly) {
      check.reset();
      setChecked(null);
    }
    setDraft((d) => ({ ...d, ...patch }));
  }

  const errors = draft ? draftErrors(draft) : {};
  const e = showErrors ? errors : {};
  const needs = draft ? stillNeeds(draft, checked) : [];
  const dup = realDuplicate(checked, changing?.id ?? null);
  const canSave = Boolean(draft && checked && needs.length === 0 && !dup && allergy.reviewed);

  function runCheck() {
    setShowErrors(true);
    if (Object.keys(errors).length > 0) return;
    save.reset();
    check.mutate(checkBody(draft), { onSuccess: (answer) => setChecked(answer) });
  }

  function send() {
    let body;
    try {
      body = saveBody(draft, checked, changing ? changing.version : null);
    } catch {
      return; // the button is off while the order is not complete
    }
    save.mutate(
      { body, idempotencyKey: keyRef.current },
      {
        onSuccess: () => {
          keyRef.current = newAttemptKey();
          onClose();
        },
        onError: () => {
          setChecked(null); // the checks may have moved on (a new order, a stop): run Check again
        },
      },
    );
  }

  const busy = save.isPending;
  const title = changing ? "Change medicine order" : "Order medicine";
  const sos = draft ? isSos(draft.frequency) : false;
  return (
    <Modal opened onClose={() => (busy ? undefined : onClose())} size="xl" title={title} aria-label={title} centered closeOnClickOutside={false}>
      <Stack gap="md">
        {!changing && allergy.review}
        {!allergy.reviewed && (
          <Alert color="yellow" role="status">
            Review the allergy list before ordering
          </Alert>
        )}
        {changing && (
          <Text size="sm" c="dimmed">
            Change saves a new order and stops {drugTitle(changing.item)} as it is now (reason: Changed). The new order is checked again.
          </Text>
        )}
        {!draft && <Picker admissionId={admissionId} onChoose={(item) => setDraft(newDraft(item))} disabled={!allergy.reviewed} />}
        {!draft && !changing && <RequestNonFormularyButton encounter={{ kind: "ADMISSION", id: admissionId }} disabled={!allergy.reviewed} />}
        {draft && (
          <Stack gap="sm">
            <Group justify="space-between" wrap="wrap">
              <Text size="sm" fw={600}>
                {drugTitle(draft.item)}
                {draft.item.genericName && draft.item.genericName !== draft.item.name ? ` · ${draft.item.genericName}` : ""}
              </Text>
              {!changing && (
                <Button size="xs" variant="subtle" disabled={busy} onClick={() => (setDraft(null), setChecked(null), check.reset(), save.reset())}>
                  Choose another medicine
                </Button>
              )}
            </Group>
            <Group gap="sm" align="flex-start" wrap="wrap">
              <TextInput
                label="Dose"
                inputMode="decimal"
                autoComplete="off"
                w={140}
                withAsterisk
                rightSection={<Text size="xs">{medUnitLabel(draft.item.doseUnit)}</Text>}
                rightSectionWidth={48}
                value={draft.dose}
                error={e.dose}
                disabled={busy}
                onChange={(ev) => edit({ dose: ev.currentTarget.value })}
              />
              <NativeSelect
                label="Route"
                w={200}
                withAsterisk
                data={ROUTES.map((r) => ({ value: r, label: medRouteLabel(r) }))}
                value={draft.route}
                error={e.route}
                disabled={busy}
                onChange={(ev) => edit({ route: ev.currentTarget.value })}
              />
              <NativeSelect
                label="How often"
                w={210}
                withAsterisk
                data={MED_FREQUENCIES.map((f) => ({ value: f, label: medFrequencyLabel(f) }))}
                value={draft.frequency}
                error={e.frequency}
                disabled={busy}
                onChange={(ev) => edit({ frequency: ev.currentTarget.value })}
              />
              {takesDays(draft.frequency) && (
                <TextInput
                  label="Days"
                  description={`${MIN_ORDER_DAYS} to ${MAX_ORDER_DAYS}`}
                  inputMode="numeric"
                  autoComplete="off"
                  w={110}
                  withAsterisk
                  value={draft.days}
                  error={e.days}
                  disabled={busy}
                  onChange={(ev) => edit({ days: ev.currentTarget.value })}
                />
              )}
              <TextInput
                label="Start"
                description="Leave empty to start now (up to 24 hours ahead)"
                type="datetime-local"
                w={250}
                value={draft.startAt}
                error={e.startAt}
                disabled={busy}
                onChange={(ev) => edit({ startAt: ev.currentTarget.value })}
              />
            </Group>
            {takesFirstDose(draft.frequency) && (
              <Checkbox label="Give the first dose now" checked={draft.firstDoseNow} disabled={busy} onChange={(ev) => edit({ firstDoseNow: ev.currentTarget.checked })} />
            )}
            {sos && (
              <Group gap="sm" align="flex-start" wrap="wrap">
                <TextInput
                  label="When it may be given (indication)"
                  placeholder="For example: Temperature above 38.5"
                  w={320}
                  withAsterisk
                  maxLength={SOS_INDICATION_MAX}
                  value={draft.indication}
                  error={e.indication}
                  disabled={busy}
                  onChange={(ev) => edit({ indication: ev.currentTarget.value })}
                />
                <TextInput
                  label="Least hours between doses"
                  description={`${SOS_INTERVAL_HOURS.min} to ${SOS_INTERVAL_HOURS.max}`}
                  inputMode="numeric"
                  w={180}
                  withAsterisk
                  value={draft.minIntervalHours}
                  error={e.minIntervalHours}
                  disabled={busy}
                  onChange={(ev) => edit({ minIntervalHours: ev.currentTarget.value })}
                />
              </Group>
            )}
            <Textarea
              label="Instructions"
              description="Optional"
              autosize
              minRows={1}
              maxLength={INSTRUCTIONS_MAX}
              value={draft.instructions}
              error={e.instructions}
              disabled={busy}
              onChange={(ev) => edit({ instructions: ev.currentTarget.value })}
            />
            <Group>
              <Button variant="light" loading={check.isPending} disabled={busy || !allergy.reviewed} onClick={runCheck}>
                Check
              </Button>
              {!checked && !check.isPending && (
                <Text size="xs" c="dimmed">
                  Check shows the allergy, dose, duplicate and interaction results. Nothing is saved yet.
                </Text>
              )}
            </Group>
            {check.isError && (
              <Alert color="red" role="alert">
                {medicationRefusalText(check.error)}
              </Alert>
            )}
            {checked && (
              <Checks
                draft={draft}
                check={checked}
                changingId={changing?.id ?? null}
                busy={busy}
                onReason={(patch) => edit(patch, { reasonOnly: true })}
                onInteractionReason={(id, text) => edit({ interactionReasons: { ...draft.interactionReasons, [id]: text } }, { reasonOnly: true })}
              />
            )}
            {checked && needs.length > 0 && !dup && (
              <Text size="xs" c="red.9" role="status">
                Give each reason above (at least 3 characters) before saving.
              </Text>
            )}
          </Stack>
        )}
        {save.isError && (
          <Alert color="red" role="alert">
            {medicationRefusalText(save.error)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={busy} disabled={!canSave} onClick={send}>
            {changing ? "Save the change" : "Place order"}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

