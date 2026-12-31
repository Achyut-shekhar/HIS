// Propose a catalogue change (POST /billing/catalogue-changes) for a second
// person to approve: new services, changes to a service, deactivations, new
// panels; one line or a batch of up to 100.
//
// - Opened from "Edit service" (?serviceId=&op=SERVICE_UPDATE) it starts with
//   that service's values; from "Deactivate" (?serviceId= or ?priceListId=
//   with the op) with that target; from "New service" or "New panel" with an
//   empty line of that op.
// - Check, Submit, the Idempotency-Key and the outcomes work as in the
//   propose-a-price-change form (changes/submit-attempt.js is shared). The
//   check shows each line's before and after with the changed fields
//   highlighted, or the line's problem beside it; a service that still has
//   prices links to the price form, filled in to end them.
//
// Keys: Enter next field, Ctrl+Enter check then submit.
import { useEffect, useReducer, useRef, useState } from "react";
import { Alert, Anchor, Button, Checkbox, Code, Fieldset, Group, NativeSelect, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { getHotkeyHandler } from "@mantine/hooks";
import { Link, useNavigate, useSearchParams } from "react-router";
import { MAX_FORM_LINES } from "@his/shared/billing-limits";
import { CATALOGUE_OPS, PANEL_PAYER_TYPES, SERVICE_CATEGORIES, serviceIdParams } from "@his/shared/contracts/billing";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { enterMovesToNextField, focusField } from "../../../shared/keyboard.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { useCheckCatalogueChange, useDepartments, usePriceLists, useProposeCatalogueChange, useService } from "../billing.queries.js";
import { CatalogueDiffTable, valueText } from "../components/CatalogueDiff.jsx";
import { CATALOGUE_AND_PRICES } from "../crumbs.js";
import { messageFor, serverFieldErrors } from "../components/form-errors.js";
import { issuesOf, LineIssues } from "../components/LineIssues.jsx";
import { ServicePicker } from "../components/ServicePicker.jsx";
import { SubmitOutcome } from "../components/SubmitOutcome.jsx";
import { newAttempt, nextAttempt } from "../changes/submit-attempt.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { CATEGORY_LABEL, OP_LABEL, PAYER_LABEL } from "../words.js";
import {
  buildCatalogueRequest,
  catalogueReducer,
  fieldName,
  firstError,
  initCatalogue,
  isCleanCheck,
  OP_FIELDS,
  requestKey,
  serviceIdsOf,
} from "./catalogue-lines.js";

const RETRY = Symbol("retry");
const OP_OPTIONS = CATALOGUE_OPS.map((op) => ({ value: op, label: OP_LABEL[op] }));
const CATEGORY_OPTIONS = [{ value: "", label: "Choose" }, ...SERVICE_CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABEL[c] }))];
const PAYER_OPTIONS = [{ value: "", label: "Choose" }, ...PANEL_PAYER_TYPES.map((t) => ({ value: t, label: PAYER_LABEL[t] }))];
export const FALLBACK_HELP = "Patients on this panel are then charged cash prices for services the panel has no price for";

const uuidParam = (v) => (serviceIdParams.safeParse({ id: v ?? "" }).success ? v.toLowerCase() : null);

function LineFields({ index, line, panels, departments, fieldErrors, issues, preview, dispatch, disabled, canRemove, mayEndPrices }) {
  const n = index + 1;
  const name = (f) => `lines.${index}.${f}`;
  const takes = (f) => OP_FIELDS[line.op].includes(f);
  const err = (f) => messageFor(fieldErrors, n, f) ?? (issues.some((e) => e.field === f) ? true : undefined);
  const edit = (field) => (e) => {
    const { value } = e.currentTarget;
    dispatch({ type: "edit", id: line.id, field, value });
  };
  const toggle = (field) => (e) => {
    const { checked } = e.currentTarget;
    dispatch({ type: "edit", id: line.id, field, value: checked });
  };
  const departmentOptions = [
    { value: "", label: "None" },
    ...departments.map((d) => ({ value: d.code, label: d.name })),
    ...(line.departmentCode && !departments.some((d) => d.code === line.departmentCode) ? [{ value: line.departmentCode, label: line.departmentCode }] : []),
  ];
  const panelOptions = [
    { value: "", label: "Choose" },
    ...panels.map((p) => ({ value: p.code, label: `${p.code} - ${p.name}` })),
    ...(line.priceListCode && !panels.some((p) => p.code === line.priceListCode) ? [{ value: line.priceListCode, label: line.priceListCode }] : []),
  ];
  const panel = panels.find((p) => p.code === line.priceListCode);
  const endPrices = (e) => {
    if (e.code !== "prices_in_force" || !line.service) return null;
    return mayEndPrices ? (
      <>
        {" "}
        <Anchor component={Link} to={`/billing/changes/new?serviceId=${line.service.id}&action=END`} size="sm">
          End its prices first
        </Anchor>
      </>
    ) : (
      <Text span size="sm">
        {" "}
        (someone who proposes price changes must end them)
      </Text>
    );
  };

  return (
    <Fieldset legend={`Line ${n}`} disabled={disabled}>
      <Stack gap="xs">
        <Group align="flex-start" gap="sm" wrap="wrap">
          <NativeSelect
            label="What this line does"
            name={name("op")}
            data={OP_OPTIONS}
            value={line.op}
            error={err("op")}
            onChange={(e) => {
              const { value } = e.currentTarget;
              dispatch({ type: "op", id: line.id, op: value });
            }}
            w={210}
          />
          {takes("code") && (
            <TextInput
              label="Code"
              name={name("code")}
              autoComplete="off"
              spellCheck={false}
              description={line.op === "SERVICE_CREATE" ? "2 to 24 letters, digits or -; never reused" : "2 to 16 letters, digits, _ or -"}
              value={line.code}
              error={err("code")}
              onChange={edit("code")}
              w={200}
            />
          )}
          {takes("service") && (
            <div style={{ flex: "1 1 280px" }}>
              <ServicePicker
                name={name("code")}
                value={line.service}
                error={err("code")}
                disabled={disabled}
                description={line.op === "SERVICE_UPDATE" ? "Its code never changes" : undefined}
                onChoose={(service) => dispatch({ type: "service", id: line.id, service })}
                onClear={() => dispatch({ type: "service", id: line.id, service: null })}
              />
            </div>
          )}
          {takes("priceListCode") && <NativeSelect label="Panel" name={name("code")} data={panelOptions} value={line.priceListCode} error={err("code")} onChange={edit("priceListCode")} w={260} />}
          {takes("name") && <TextInput label="Name" name={name("name")} autoComplete="off" value={line.name} error={err("name")} onChange={edit("name")} style={{ flex: "1 1 240px" }} />}
          {takes("category") && <NativeSelect label="Category" name={name("category")} data={CATEGORY_OPTIONS} value={line.category} error={err("category")} onChange={edit("category")} w={170} />}
          {takes("departmentCode") && (
            <NativeSelect label="Department" name={name("departmentCode")} data={departmentOptions} value={line.departmentCode} error={err("departmentCode")} onChange={edit("departmentCode")} w={190} />
          )}
          {takes("payerType") && <NativeSelect label="Payer type" name={name("payerType")} data={PAYER_OPTIONS} value={line.payerType} error={err("payerType")} onChange={edit("payerType")} w={190} />}
          {canRemove && (
            <Button variant="subtle" color="red" mt={24} disabled={disabled} onClick={() => dispatch({ type: "remove", id: line.id })} aria-label={`Remove line ${n}`}>
              Remove
            </Button>
          )}
        </Group>
        {takes("doctorPricing") && (
          <Checkbox
            label="Doctor-specific prices allowed"
            description="A doctor can then have their own price for this service"
            name={name("doctorPricing")}
            checked={line.doctorPricing}
            error={err("doctorPricing")}
            onChange={toggle("doctorPricing")}
          />
        )}
        {takes("fallbackToCash") && (
          <Checkbox
            label="Use cash prices when this panel has none"
            description={FALLBACK_HELP}
            name={name("fallbackToCash")}
            checked={line.fallbackToCash}
            error={err("fallbackToCash")}
            onChange={toggle("fallbackToCash")}
          />
        )}
        {line.op === "SERVICE_DEACTIVATE" && line.service && (
          <Text size="sm" c="dimmed">
            Now: {valueText("category", line.service.category)}, {valueText("department", line.service.department)}, doctor-specific prices{" "}
            {valueText("doctorPricing", line.service.doctorPricing).toLowerCase()}.
          </Text>
        )}
        {line.op === "PRICE_LIST_DEACTIVATE" && panel && (
          <Text size="sm" c="dimmed">
            Now: {valueText("payerType", panel.payerType)}; without a panel price: {valueText("fallbackToCash", panel.fallbackToCash).toLowerCase()}.
          </Text>
        )}
        <LineIssues issues={issues} extra={endPrices} />
        {preview && <CatalogueDiffTable previews={[preview]} label={`Line ${n}: before and after`} showLine={false} />}
      </Stack>
    </Fieldset>
  );
}

export function CatalogueChangePage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const mayEndPrices = can(BILLING_PERMISSIONS.tariffPropose, { hospitalWide: true });
  const [params] = useSearchParams();
  const op = CATALOGUE_OPS.includes(params.get("op")) ? params.get("op") : "SERVICE_CREATE";
  const serviceId = OP_FIELDS[op].includes("service") ? uuidParam(params.get("serviceId")) : null;
  const priceListId = op === "PRICE_LIST_DEACTIVATE" ? uuidParam(params.get("priceListId")) : null;
  const priceLists = usePriceLists();
  const departments = useDepartments();
  const service = useService(serviceId, { enabled: serviceId !== null });
  const check = useCheckCatalogueChange();
  const propose = useProposeCatalogueChange();
  const [state, dispatch] = useReducer(catalogueReducer, { op }, initCatalogue);
  const [attempt, setAttempt] = useState(() => newAttempt());
  const [attempted, setAttempted] = useState(false);
  const formRef = useRef(null);
  const retryRef = useRef(null);
  const focusAfter = useRef(null);
  const prefilled = useRef(false);

  useEffect(() => {
    if (prefilled.current) return;
    if (serviceId !== null && service.data) {
      prefilled.current = true;
      dispatch({ type: "prefill", lines: [{ op, service: service.data }] });
    } else if (priceListId !== null && priceLists.data) {
      prefilled.current = true;
      const list = priceLists.data.find((p) => p.id === priceListId);
      if (list) dispatch({ type: "prefill", lines: [{ op, priceListCode: list.code }] });
    }
  }, [op, serviceId, priceListId, service.data, priceLists.data]);

  const pending = check.isPending || propose.isPending;
  useEffect(() => {
    if (pending || focusAfter.current === null) return;
    const target = focusAfter.current;
    focusAfter.current = null;
    if (target === RETRY) retryRef.current?.focus();
    else focusField(formRef.current, target);
  });

  const built = buildCatalogueRequest(state);
  const fieldErrors = [...(attempted ? built.errors : []), ...state.serverFields];
  const lineErrors = state.check?.result?.errors ?? [];
  const clean = isCleanCheck(state);
  const checkFailed = check.error && check.error.code !== PROBLEM.VALIDATION_FAILED ? describeError(check.error) : null;
  const panels = (priceLists.data ?? []).filter((p) => p.active && p.payerType !== "CASH");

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
        focusAfter.current = fieldName(firstError(errors) ?? { line: 1, field: "op" });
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
        if (err.code === PROBLEM.CATALOGUE_LINES_INVALID) {
          const errors = err.problem.errors ?? [];
          dispatch({ type: "checked", key: JSON.stringify(variables.body), result: { ok: false, lines: [], errors } });
          if (errors.length > 0) focusAfter.current = fieldName(firstError(errors));
        } else if (err.code === PROBLEM.VALIDATION_FAILED) {
          const errors = serverFieldErrors(err);
          dispatch({ type: "serverFields", errors });
          focusAfter.current = fieldName(firstError(errors) ?? { line: 1, field: "op" });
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
    send({ body: built.body, idempotencyKey: attempt.key, serviceIds: serviceIdsOf(state) });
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
    navigate("/billing/catalogue/changes/new");
  }

  const hotkeys = getHotkeyHandler([["ctrl+Enter", submit]]);
  function onFormKeyDown(event) {
    hotkeys(event);
    if (!event.defaultPrevented) enterMovesToNextField(event);
  }

  const counts = state.check?.result?.counts;
  return (
    <Stack maw={1200}>
      <PageHeader title="Propose a catalogue change" parents={[CATALOGUE_AND_PRICES]}>
        <Text size="sm" c="dimmed">
          A billing head approves it before the catalogue changes. Codes are never reused, and a service or panel is deactivated only once it has no price in force.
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
          The service this form was opened for could not be read; choose it below.
        </Alert>
      )}

      <form
        ref={formRef}
        noValidate
        autoComplete="off"
        aria-label="Propose a catalogue change"
        onKeyDown={onFormKeyDown}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Stack>
          <Textarea
            label="Note (optional)"
            description="Why, for the approver"
            name="note"
            autosize
            minRows={1}
            maxLength={500}
            value={state.header.note}
            error={messageFor(fieldErrors, null, "note")}
            disabled={pending}
            onChange={(e) => {
              const { value } = e.currentTarget;
              dispatch({ type: "note", value });
            }}
            maw={700}
          />

          {state.lines.map((l, i) => (
            <LineFields
              key={l.id}
              index={i}
              line={l}
              panels={panels}
              departments={departments.data ?? []}
              fieldErrors={fieldErrors}
              issues={issuesOf(lineErrors, i + 1)}
              preview={state.check?.result?.lines?.find((p) => p.line === i + 1) ?? null}
              dispatch={dispatch}
              disabled={pending}
              canRemove={state.lines.length > 1}
              mayEndPrices={mayEndPrices}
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
