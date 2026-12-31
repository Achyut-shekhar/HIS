// Propose a price change (POST /billing/tariff-changes) for a second person
// to approve: one line or a batch of up to 100.
//
// - Opened from a service page (?serviceId=, and ?priceListId= for one
//   list), the first line starts with that service and list. Opened from the
//   catalogue form's "End its prices first" (?serviceId=&action=END), it
//   starts with an END line for each of the service's current and scheduled
//   prices.
// - Check (a button; Ctrl+Enter before a clean check) asks the server about
//   exactly the current inputs: each line's old and new price and its flags,
//   or the line's problem beside it. Any edit clears the check.
// - Submit for approval (Ctrl+Enter) is offered only after a clean check. One
//   Idempotency-Key per attempt (submit-attempt.js), reused by every send of
//   it. A 201 opens the request; a 422 shows each line's problem beside it and
//   focuses the first; network trouble shows "Not sure this was saved" with
//   Retry (same key, same body).
//
// - The price box always has its one-line hint above it: how the typed
//   amount reads ("Reads as ..."), updated as it is typed, or what to type.
//   Leaving the box never adds a line above the buttons, so a click on Check
//   straight from the box lands on it (an e2e journey clicks it so). An
//   amount that cannot be read shows its error once the box is left.
//
// Keys: Enter next field, Ctrl+Enter check then submit.
import { useEffect, useReducer, useRef, useState } from "react";
import { Alert, Badge, Button, Code, Fieldset, Group, NativeSelect, Paper, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { getHotkeyHandler } from "@mantine/hooks";
import { useNavigate, useSearchParams } from "react-router";
import { MAX_FORM_LINES } from "@his/shared/billing-limits";
import { serviceIdParams, TARIFF_CHANGE_REASONS } from "@his/shared/contracts/billing";
import { addDays, hospitalDate } from "@his/shared/dates";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { enterMovesToNextField, focusField } from "../../../shared/keyboard.js";
import { Money } from "../../../shared/Money.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatDay } from "../../../shared/when.js";
import { usePriceLists, useProposeTariffChange, useService, useServiceTariffs, useCheckTariffChange } from "../billing.queries.js";
import { changeTenths, formatChange } from "../change-percent.js";
import { serverFieldErrors, messageFor } from "../components/form-errors.js";
import { CATALOGUE_AND_PRICES } from "../crumbs.js";
import { issuesOf, LineIssues } from "../components/LineIssues.jsx";
import { ServicePicker } from "../components/ServicePicker.jsx";
import { SubmitOutcome } from "../components/SubmitOutcome.jsx";
import { ACTION_LABEL, ARROW, REASON_LABEL, tariffFlagLabel, WARNING_FLAGS } from "../words.js";
import { amountReading, buildRequest, changeReducer, endLinesFor, fieldName, firstError, initChange, isCleanCheck, requestKey } from "./change-lines.js";
import { newAttempt, nextAttempt } from "./submit-attempt.js";

/** focusAfter target for the Retry button (field names are the other targets). */
const RETRY = Symbol("retry");
const REASON_OPTIONS = [{ value: "", label: "Choose the reason" }, ...TARIFF_CHANGE_REASONS.map((r) => ({ value: r, label: REASON_LABEL[r] }))];
const ACTION_OPTIONS = [
  { value: "SET", label: ACTION_LABEL.SET },
  { value: "END", label: ACTION_LABEL.END },
];

const uuidParam = (v) => (serviceIdParams.safeParse({ id: v ?? "" }).success ? v.toLowerCase() : null);

function dateWords(value, today) {
  const words = formatDay(value.trim());
  if (!words) return "YYYY-MM-DD, today or later";
  if (value.trim() === today) return `${words} (today)`;
  if (value.trim() === addDays(today, 1)) return `${words} (tomorrow)`;
  return words;
}

/** One checked line: the old and the new price, the change, and the flags. */
function PreviewLine({ preview }) {
  const tenths = changeTenths(preview.oldAmountPaise, preview.amountPaise);
  return (
    <Group gap="xs" data-testid={`preview-${preview.line}`}>
      <Text size="sm">
        <Money paise={preview.oldAmountPaise} empty="No price" /> {ARROW} <Money paise={preview.amountPaise} empty="Ended" />
        {tenths !== null && ` (${formatChange(tenths)})`}
      </Text>
      {preview.flags.map((f) => (
        <Badge key={f} size="sm" color={WARNING_FLAGS.has(f) ? "orange" : "blue"} variant="light">
          {tariffFlagLabel(f)}
        </Badge>
      ))}
    </Group>
  );
}

/** The price box's hint, always one line: how the amount reads, or what to type. */
function amountHint(action, reading) {
  if (action === "END") return "Ends the price";
  return reading?.ok ? `Reads as ${reading.text}` : "Rupees, up to 2 decimals";
}

function LineFields({ index, line, listOptions, fieldErrors, issues, preview, dispatch, disabled, canRemove }) {
  const n = index + 1;
  const name = (f) => `lines.${index}.${f}`;
  // The form's own message for a field; a server LineError marks the field and is listed under the line.
  const err = (f) => messageFor(fieldErrors, n, f) ?? (issues.some((e) => e.field === f) ? true : undefined);
  // Read as typed, for the hint; its error shows once the box is left.
  const reading = amountReading(line);
  const readingError = line.amountLeft && reading && !reading.ok ? reading.message : undefined;
  const doctorPricing = line.service?.doctorPricing === true;
  const edit = (field) => (e) => {
    const { value } = e.currentTarget;
    dispatch({ type: "edit", id: line.id, field, value });
  };
  return (
    <Fieldset legend={`Line ${n}`} disabled={disabled}>
      <Stack gap="xs">
        <Group align="flex-start" gap="sm" wrap="wrap">
          <NativeSelect label="Price list" name={name("priceListCode")} data={listOptions} value={line.priceListCode} error={err("priceListCode")} onChange={edit("priceListCode")} w={200} />
          <div style={{ flex: "1 1 280px" }}>
            <ServicePicker
              name={name("serviceCode")}
              value={line.service}
              error={err("serviceCode")}
              disabled={disabled}
              onChoose={(service) => dispatch({ type: "service", id: line.id, service })}
              onClear={() => dispatch({ type: "service", id: line.id, service: null })}
            />
          </div>
          <TextInput
            label="Doctor's employee no."
            name={name("doctorEmployeeNo")}
            autoComplete="off"
            spellCheck={false}
            disabled={disabled || !doctorPricing}
            description={!line.service ? "Choose the service first" : doctorPricing ? "Empty: the price for every doctor" : "One price for every doctor"}
            value={line.doctorEmployeeNo}
            error={err("doctorEmployeeNo")}
            onChange={edit("doctorEmployeeNo")}
            w={190}
          />
          <NativeSelect label="Action" name={name("action")} data={ACTION_OPTIONS} value={line.action} error={err("action")} onChange={edit("action")} w={150} />
          <TextInput
            label="New price (rupees)"
            name={name("amountPaise")}
            inputMode="decimal"
            autoComplete="off"
            placeholder={line.action === "END" ? "No price: ends it" : "e.g. 1250.50"}
            disabled={disabled || line.action === "END"}
            value={line.amountText}
            description={amountHint(line.action, reading)}
            error={messageFor(fieldErrors, n, "amountPaise") ?? readingError ?? err("amountPaise")}
            onChange={edit("amountText")}
            onBlur={() => dispatch({ type: "amountLeft", id: line.id })}
            w={180}
          />
          {canRemove && (
            <Button variant="subtle" color="red" mt={24} disabled={disabled} onClick={() => dispatch({ type: "remove", id: line.id })} aria-label={`Remove line ${n}`}>
              Remove
            </Button>
          )}
        </Group>
        <LineIssues issues={issues} />
        {preview && <PreviewLine preview={preview} />}
      </Stack>
    </Fieldset>
  );
}

export function ProposeChangePage() {
  const navigate = useNavigate();
  const today = hospitalDate();
  const [params] = useSearchParams();
  const serviceId = uuidParam(params.get("serviceId"));
  const priceListId = uuidParam(params.get("priceListId"));
  const endAll = serviceId !== null && params.get("action") === "END";
  const priceLists = usePriceLists();
  const service = useService(serviceId, { enabled: serviceId !== null });
  const tariffs = useServiceTariffs(serviceId, { enabled: endAll });
  const check = useCheckTariffChange();
  const propose = useProposeTariffChange();
  const [state, dispatch] = useReducer(changeReducer, { today }, initChange);
  const [attempt, setAttempt] = useState(() => newAttempt());
  // The form's own errors show once Check or Submit was pressed.
  const [attempted, setAttempted] = useState(false);
  const formRef = useRef(null);
  const retryRef = useRef(null);
  // Where focus goes once a send has ended: the fields are disabled while it
  // is pending, so the mutation's callbacks are too early to focus them.
  const focusAfter = useRef(null);
  const prefilled = useRef(false);

  useEffect(() => {
    if (prefilled.current || serviceId === null || !service.data) return;
    if ((priceListId !== null && !priceLists.data) || (endAll && !tariffs.data)) return;
    prefilled.current = true;
    if (endAll) {
      dispatch({ type: "prefill", lines: endLinesFor(tariffs.data, service.data) });
      return;
    }
    const list = priceLists.data?.find((p) => p.id === priceListId);
    dispatch({ type: "prefill", lines: [{ service: service.data, priceListCode: list?.code ?? "" }] });
  }, [serviceId, priceListId, endAll, service.data, priceLists.data, tariffs.data]);

  const pending = check.isPending || propose.isPending;
  useEffect(() => {
    if (pending || focusAfter.current === null) return;
    const target = focusAfter.current;
    focusAfter.current = null;
    if (target === RETRY) retryRef.current?.focus();
    else focusField(formRef.current, target);
  });

  const built = buildRequest(state);
  const fieldErrors = [...(attempted ? built.errors : []), ...state.serverFields];
  const lineErrors = state.check?.result?.errors ?? [];
  const clean = isCleanCheck(state);
  const checkFailed = check.error && check.error.code !== PROBLEM.VALIDATION_FAILED ? describeError(check.error) : null;

  const lists = priceLists.data ?? [];
  const listOptions = [
    { value: "", label: "Choose" },
    ...lists.map((p) => ({ value: p.code, label: `${p.code}${p.active ? "" : " (deactivated)"}` })),
    // A prefilled code the list does not hold (still loading) stays choosable.
    ...state.lines.filter((l) => l.priceListCode && !lists.some((p) => p.code === l.priceListCode)).map((l) => ({ value: l.priceListCode, label: l.priceListCode })),
  ].filter((o, i, all) => all.findIndex((x) => x.value === o.value) === i);

  function runCheck() {
    if (pending) return;
    setAttempted(true);
    propose.reset();
    if (!built.ok) {
      focusField(formRef.current, fieldName(firstError(built.errors)));
      return;
    }
    const key = requestKey(state);
    check.mutate(built.body, {
      onSuccess: (result) => {
        dispatch({ type: "checked", key, result });
        if (!result.ok && result.errors.length > 0) focusAfter.current = fieldName(firstError(result.errors));
      },
      onError: (err) => {
        if (err.code !== PROBLEM.VALIDATION_FAILED) return;
        const errors = serverFieldErrors(err);
        dispatch({ type: "serverFields", errors });
        focusAfter.current = fieldName(firstError(errors) ?? { line: null, field: "effectiveFrom" });
      },
    });
  }

  function send(variables) {
    propose.mutate(variables, {
      onSuccess: (data) => {
        setAttempt((a) => nextAttempt(a, "submitted"));
        navigate(`/approvals/${data.approvalRequest.id}`, { replace: true });
      },
      onError: (err) => {
        if (err.code === PROBLEM.TARIFF_LINES_INVALID) {
          const errors = err.problem.errors ?? [];
          dispatch({ type: "checked", key: JSON.stringify(variables.body), result: { ok: false, lines: [], errors } });
          if (errors.length > 0) focusAfter.current = fieldName(firstError(errors));
        } else if (err.code === PROBLEM.VALIDATION_FAILED) {
          const errors = serverFieldErrors(err);
          dispatch({ type: "serverFields", errors });
          focusAfter.current = fieldName(firstError(errors) ?? { line: null, field: "effectiveFrom" });
        } else if (RETRYABLE.includes(err.code)) {
          focusAfter.current = RETRY;
        }
      },
    });
  }

  function submit() {
    if (pending) return;
    if (!clean) {
      runCheck();
      return;
    }
    check.reset();
    send({ body: built.body, idempotencyKey: attempt.key, serviceIds: state.lines.map((l) => l.service?.id).filter(Boolean) });
  }

  function retry() {
    if (pending || !propose.variables) return;
    send(propose.variables); // the same key and the same body
  }

  function openRequest(id) {
    setAttempt((a) => nextAttempt(a, "open"));
    navigate(`/approvals/${id}`);
  }

  function startNew() {
    setAttempt((a) => nextAttempt(a, "new"));
    navigate("/billing/changes/new"); // a new location: the page mounts afresh, blank, with a new key
  }

  const hotkeys = getHotkeyHandler([["ctrl+Enter", submit]]);
  function onFormKeyDown(event) {
    hotkeys(event);
    if (!event.defaultPrevented) enterMovesToNextField(event);
  }

  const headerError = (f) => messageFor(fieldErrors, null, f);
  const counts = state.check?.result?.counts;
  return (
    <Stack maw={1200}>
      <PageHeader title="Propose a price change" parents={[CATALOGUE_AND_PRICES]}>
        <Text size="sm" c="dimmed">
          A billing head approves it before any price changes. Prices never change in the past: the change starts on its date.
        </Text>
      </PageHeader>

      <SubmitOutcome error={propose.error} pending={propose.isPending} onRetry={retry} onOpen={openRequest} onStartNew={startNew} startNewLabel="Start a new change" retryRef={retryRef} />
      {checkFailed && (
        <Alert color="red" role="alert">
          {checkFailed.message}
          {checkFailed.reference && (
            <Text size="xs" mt={4}>
              Reference for IT: <Code>{checkFailed.reference}</Code>
            </Text>
          )}
        </Alert>
      )}
      {serviceId !== null && service.error && (
        <Alert color="gray" role="status">
          The service this form was opened for could not be read; choose services below.
        </Alert>
      )}

      <form
        ref={formRef}
        noValidate
        autoComplete="off"
        aria-label="Propose a price change"
        onKeyDown={onFormKeyDown}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Paper withBorder p="md">
            <Group align="flex-start" gap="md" wrap="wrap">
              <TextInput
                label="Starts on"
                name="effectiveFrom"
                placeholder="YYYY-MM-DD"
                autoComplete="off"
                description={dateWords(state.header.effectiveFrom, today)}
                value={state.header.effectiveFrom}
                error={headerError("effectiveFrom")}
                disabled={pending}
                onChange={(e) => {
                  const { value } = e.currentTarget;
                  dispatch({ type: "header", field: "effectiveFrom", value });
                }}
                w={200}
              />
              <NativeSelect
                label="Reason"
                name="reason"
                data={REASON_OPTIONS}
                value={state.header.reason}
                error={headerError("reason")}
                disabled={pending}
                onChange={(e) => {
                  const { value } = e.currentTarget;
                  dispatch({ type: "header", field: "reason", value });
                }}
                w={220}
              />
              <Textarea
                label={state.header.reason === "OTHER" ? "Note (required for Other)" : "Note (optional)"}
                name="note"
                autosize
                minRows={1}
                maxLength={500}
                value={state.header.note}
                error={headerError("note")}
                disabled={pending}
                onChange={(e) => {
                  const { value } = e.currentTarget;
                  dispatch({ type: "header", field: "note", value });
                }}
                style={{ flex: "1 1 260px" }}
              />
            </Group>
          </Paper>

          {state.lines.map((l, i) => (
            <LineFields
              key={l.id}
              index={i}
              line={l}
              listOptions={listOptions}
              fieldErrors={fieldErrors}
              issues={issuesOf(lineErrors, i + 1)}
              preview={state.check?.result?.lines?.find((p) => p.line === i + 1) ?? null}
              dispatch={dispatch}
              disabled={pending}
              canRemove={state.lines.length > 1}
            />
          ))}

          <Group>
            <Button variant="default" disabled={pending || state.lines.length >= MAX_FORM_LINES} onClick={() => dispatch({ type: "add" })}>
              Add line
            </Button>
            <Text size="xs" c="dimmed">
              {state.lines.length} of at most {MAX_FORM_LINES} lines
            </Text>
          </Group>

          {counts && (
            <Alert color={state.check.result.ok ? "green" : "orange"} role="status">
              {state.check.result.ok
                ? `Checked: ${counts.lines} line${counts.lines === 1 ? "" : "s"}, nothing wrong. Submit it for approval.`
                : `Checked: ${counts.errors} of ${counts.lines} lines need attention.`}
            </Alert>
          )}

          <Group justify="space-between">
            <Text size="xs" c="dimmed">
              Enter: next field. Ctrl+Enter: check, then submit.
            </Text>
            <Group>
              <Button variant="default" onClick={runCheck} loading={check.isPending} disabled={propose.isPending}>
                Check
              </Button>
              <Button type="submit" disabled={!clean || check.isPending} loading={propose.isPending}>
                Submit for approval (Ctrl+Enter)
              </Button>
            </Group>
          </Group>
        </Stack>
      </form>
    </Stack>
  );
}
