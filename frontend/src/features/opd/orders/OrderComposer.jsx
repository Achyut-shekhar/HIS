// Choosing and placing orders: the search for tests and procedures, the selection with a priority and a note for each,
// the imaging question, the lab repeat and contrast notes, and Place orders. It is the part of the Orders panel (slice 5)
// that the inpatient chart reuses (slice 19), so an OPD visit, an emergency case and an admission order the same way.
// The caller owns where the orders go: `place` is its mutation (mutate({ items, idempotencyKey })), and `encounterId`
// is the encounter whose recent orders and contrast check are read.
//
// - Place orders is off until the allergy list is reviewed (`reviewed`); the server checks the same.
// - One Idempotency-Key per attempt: Retry after a lost answer never places the orders twice. The key changes when
//   the selection changes.
// - No price is ever sent or shown. An imaging study needs a clinical question (the note, at least 5 characters).
import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Card, Group, Loader, SegmentedControl, Stack, Text, TextInput } from "@mantine/core";
import { NOT_SET_UP_TEXT } from "@his/shared/masters-rules";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { contrastWords, useContrastCheck } from "../../radiology/index.js";
import { ALLERGY_FIRST_WORDS, orderPriorityWords, orderRefusalText } from "../words.js";
import {
  CLINICAL_QUESTION_MIN,
  MAX_ORDER_ITEMS,
  ORDER_NOTE_MAX,
  PRIORITIES,
  addDraftItem,
  draftItems,
  duplicateTestWords,
  imagingProblems,
  isContrastService,
  isImagingService,
  isReady,
  removeDraftItem,
  setDraftNote,
  setDraftPriority,
} from "./orders-form.js";
import { useOrderableSearch, useRecentLabOrders } from "./orders.queries.js";

function Picker({ onAdd, picked, orderedIds, disabled }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const search = useOrderableSearch();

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
        label="Search tests and procedures"
        placeholder="Type a name or code (for example blood count or X-ray)"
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
          {orderRefusalText(search.error)}
        </Text>
      )}
      {query.trim().length >= 2 && search.isSuccess && results.length === 0 && (
        <Text size="xs" c="dimmed" role="status">
          No test or procedure matches.
        </Text>
      )}
      {results.length > 0 && (
        <Stack gap={4} role="list" aria-label="Test and procedure search results">
          {results.map((s) => {
            const added = picked.has(s.id) || orderedIds.has(s.id);
            const ready = isReady(s);
            return (
              <Group key={s.id} justify="space-between" wrap="nowrap" role="listitem" data-ready={ready ? "true" : "false"} style={ready ? undefined : { opacity: 0.6 }}>
                <Text size="sm" c={ready ? undefined : "dimmed"}>
                  <strong>{s.name}</strong>
                  {s.departmentName ? ` · ${s.departmentName}` : ""}
                  {!ready && <Text span size="xs" c="dimmed">{` · ${s.notReadyText ?? (isImagingService(s) ? NOT_SET_UP_TEXT.RADIOLOGY : NOT_SET_UP_TEXT.LAB)}`}</Text>}
                </Text>
                <Button
                  size="xs"
                  variant="light"
                  disabled={disabled || added || !ready}
                  aria-label={`Add ${s.name}`}
                  onClick={() => {
                    onAdd(s);
                    setQuery("");
                    setResults([]);
                  }}
                >
                  {!ready ? "Not set up" : orderedIds.has(s.id) ? "Ordered" : added ? "Added" : "Add"}
                </Button>
              </Group>
            );
          })}
        </Stack>
      )}
    </Stack>
  );
}

/**
 * place: the caller's mutation (mutate({ items, idempotencyKey }), isPending, error, reset).
 * orderedIds: Set of service ids already ordered (shown "Ordered", not added again).
 * reviewed: the allergy list is reviewed for its current state. defaultPriority: what a picked service starts with.
 * encounterId: the encounter whose recent lab orders and contrast check are read.
 * onRefused(code): a refusal that means the list on screen is stale (the caller reads its orders again).
 * refusalText(err): the words of a refused placement (default: the OPD words). staleCodes: more codes for onRefused.
 */
export function OrderComposer({ place, orderedIds, reviewed, defaultPriority = "ROUTINE", encounterId, onRefused, refusalText = orderRefusalText, staleCodes = [] }) {
  const [draft, setDraft] = useState([]);
  const keyRef = useRef(newAttemptKey());
  const picked = new Set(draft.map((d) => d.service.id));
  // L9: a lab test the patient already had ordered in the last days (any visit) is a warning, never a block.
  const recent = useRecentLabOrders(encounterId, draft.map((d) => d.service.id), { enabled: draft.length > 0 });
  // R3: imaging needs a clinical question; a contrast study shows the kidney status.
  const imagingMissing = imagingProblems(draft);
  const hasContrast = draft.some((d) => isContrastService(d.service));
  const contrast = useContrastCheck(encounterId, { enabled: hasContrast });
  const [questionShown, setQuestionShown] = useState(false);
  const recentBy = new Map((recent.data?.recent ?? []).map((r) => [r.serviceId, r]));

  function change(next) {
    keyRef.current = newAttemptKey(); // a different selection is a different attempt
    place.reset();
    setDraft(next);
  }

  function send(body) {
    place.mutate(
      { items: body, idempotencyKey: keyRef.current },
      {
        onSuccess: () => {
          keyRef.current = newAttemptKey();
          setDraft([]);
        },
        onError: (err) => {
          if (err.code === PROBLEM.CONFLICT || err.code === PROBLEM.INVALID_STATE || err.code === "order_exists" || staleCodes.includes(err.code)) onRefused?.(err.code);
        },
      },
    );
  }

  const err = place.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <>
      <Picker disabled={place.isPending || draft.length >= MAX_ORDER_ITEMS} picked={picked} orderedIds={orderedIds} onAdd={(s) => change(addDraftItem(draft, s, defaultPriority))} />
      {draft.length > 0 && (
        <Stack gap="xs" role="list" aria-label="Orders to place">
          {draft.map((d) => (
            <Card key={d.service.id} withBorder padding="sm" role="listitem">
              <Stack gap="xs">
                <Group justify="space-between" wrap="wrap">
                  <Text size="sm" fw={600}>
                    {d.service.name}
                    {d.service.departmentName ? ` · ${d.service.departmentName}` : ""}
                  </Text>
                  <Group gap="xs">
                    <SegmentedControl
                      size="xs"
                      aria-label={`Priority for ${d.service.name}`}
                      value={d.priority}
                      disabled={place.isPending}
                      data={PRIORITIES.map((p) => ({ value: p, label: orderPriorityWords(p) }))}
                      onChange={(value) => change(setDraftPriority(draft, d.service.id, value))}
                    />
                    <Button size="xs" variant="subtle" color="red" disabled={place.isPending} onClick={() => change(removeDraftItem(draft, d.service.id))}>
                      Remove
                    </Button>
                  </Group>
                </Group>
                {recentBy.has(d.service.id) && (
                  <Text size="xs" c="orange.8" role="status">
                    {duplicateTestWords(recentBy.get(d.service.id), formatDay)}
                  </Text>
                )}
                {isContrastService(d.service) && contrast.data?.check && (
                  <Text size="xs" c={contrast.data.check.status === "OK" ? "dimmed" : "orange.8"} role="status">
                    Contrast study: {contrast.data.check.text || contrastWords(contrast.data.check.status)}
                    {contrast.data.check.creatinine ? ` (creatinine ${contrast.data.check.creatinine.value} mg/dL, ${formatInstant(contrast.data.check.creatinine.at)})` : ""}
                  </Text>
                )}
                <TextInput
                  label={isImagingService(d.service) ? `Clinical question for ${d.service.name}` : `Note for ${d.service.name}`}
                  placeholder={isImagingService(d.service) ? "Why is this study needed? What should the radiologist look for?" : "Optional note for the lab or imaging desk"}
                  required={isImagingService(d.service)}
                  error={questionShown ? imagingMissing[d.service.id] : undefined}
                  description={isImagingService(d.service) ? `At least ${CLINICAL_QUESTION_MIN} characters` : undefined}
                  autoComplete="off"
                  maxLength={ORDER_NOTE_MAX}
                  value={d.note}
                  disabled={place.isPending}
                  onChange={(e) => change(setDraftNote(draft, d.service.id, e.currentTarget.value))}
                />
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
      {err && uncertain && (
        <Alert color="orange" title="Not sure the orders were placed" role="alert">
          <Stack gap="xs">
            <Text size="sm">The answer did not arrive. Retry will not place them twice.</Text>
            <Group>
              <Button size="xs" onClick={() => send(draftItems(draft))}>
                Retry
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {err && !uncertain && (
        <Alert color="red" role="alert">
          {refusalText(err)}
        </Alert>
      )}
      {!reviewed && (
        <Alert color="yellow" role="status">
          {ALLERGY_FIRST_WORDS}.
        </Alert>
      )}
      <Group justify="flex-end" align="center" gap="sm">
        {draft.length > 0 && <Badge variant="light">{draft.length} to place</Badge>}
        <Button
          loading={place.isPending}
          disabled={draft.length === 0 || !reviewed || place.isPending}
          onClick={() => {
            setQuestionShown(true);
            if (Object.keys(imagingMissing).length === 0) send(draftItems(draft));
          }}
        >
          Place orders
        </Button>
      </Group>
    </>
  );
}
