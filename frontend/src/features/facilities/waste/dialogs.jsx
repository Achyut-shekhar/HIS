// The waste dialogs: Correct an entry, Hand over, Add operator and Edit operator, and the operator's weight. Each checks the form with the shared request schema
// (the server decides the rest: the date window, the operator's authorisation, who may correct) and sends one Idempotency-Key per attempt, the same on a Retry
// (a creating POST). Weights are typed in kilograms, read as grams only by the shared helper.
import { useState } from "react";
import { Checkbox, NativeSelect, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { correctWasteEntryRequest, createHandoverRequest, createOperatorRequest, operatorWeightRequest, updateOperatorRequest } from "@his/shared/contracts/facilities-compliance";
import { WASTE_CATEGORIES, gramsToKg, wasteCategoryTitle } from "@his/shared/facilities-compliance-rules";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { facilitiesRefusalText, wasteCategoryWords } from "../words.js";
import { FlagBadges, kg } from "./parts.jsx";
import { useAddOperatorWeight, useCorrectWaste, useCreateHandover, useCreateOperator, useUpdateOperator, useWasteEntries, useWasteOperators } from "./waste.queries.js";

const firstProblem = (parsed) => (parsed.success ? null : parsed.error.issues[0]?.message ?? "Check the form");
const orNone = (text) => (text.trim() === "" ? null : text.trim());

/** Closing, the shared error line and the attempt's key for one dialog. */
function useDialog({ mutation, onClose, onDone }) {
  const attempt = useAttemptKey();
  const [problem, setProblem] = useState(null);
  const close = () => {
    if (mutation.isPending) return;
    mutation.reset();
    setProblem(null);
    onClose();
  };
  const submit = (parsed, variables) => {
    mutation.reset();
    const message = firstProblem(parsed);
    setProblem(message);
    if (message) return;
    mutation.mutate(variables(parsed.data, attempt), {
      onSuccess: (answer) => {
        attempt.renew();
        mutation.reset();
        onDone?.(answer);
        onClose();
      },
    });
  };
  const error = problem ?? (mutation.isError ? facilitiesRefusalText(mutation.error) : null);
  return { close, submit, error, pending: mutation.isPending };
}

const categoryOptions = WASTE_CATEGORIES.map((c) => ({ value: c, label: wasteCategoryTitle(c) }));

/** Correct: void the entry with a reason and record the right values (the unit and date stay). */
export function CorrectEntryDialog({ entry, onClose }) {
  const mutation = useCorrectWaste();
  const d = useDialog({ mutation, onClose });
  const [reason, setReason] = useState("");
  const [category, setCategory] = useState(entry.category);
  const [bags, setBags] = useState(String(entry.bags));
  const [weight, setWeight] = useState(gramsToKg(entry.grams));
  return (
    <ConfirmDialog
      opened
      title="Correct these bags"
      confirmLabel="Save the correction"
      pending={d.pending}
      error={d.error}
      onCancel={d.close}
      onConfirm={() =>
        d.submit(correctWasteEntryRequest.safeParse({ reason: reason.trim(), category, bags: bags.trim() === "" ? undefined : Number(bags), weightKg: weight.trim() }), (body, attempt) => ({ id: entry.id, body, idempotencyKey: attempt.keyFor(body) }))
      }
    >
      <Stack gap="sm">
        <Text size="sm">
          {entry.unit.name}, {formatDay(entry.date)}. The old entry is kept as voided with your reason; the corrected one replaces it. The unit and the date stay.
        </Text>
        <Textarea label="Reason for the correction" name="reason" autosize minRows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.currentTarget.value)} disabled={d.pending} />
        <NativeSelect label="Category" name="category" data={categoryOptions} value={category} onChange={(e) => setCategory(e.currentTarget.value)} disabled={d.pending} />
        <TextInput label="Bags" name="bags" inputMode="numeric" value={bags} onChange={(e) => setBags(e.currentTarget.value)} disabled={d.pending} />
        <TextInput label="Weight (kg)" name="weightKg" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Hand over: every waiting entry recorded before the handover starts goes, except those left out here with a reason. onDone(answer) is { handover }. */
export function HandoverDialog({ onClose, onDone }) {
  const mutation = useCreateHandover();
  const d = useDialog({ mutation, onClose: () => {}, onDone });
  const operators = useWasteOperators(false);
  const waiting = useWasteEntries({ status: "WAITING" });
  const [operatorId, setOperatorId] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");
  const [collectorName, setCollectorName] = useState("");
  const [manifestNo, setManifestNo] = useState("");
  const [left, setLeft] = useState({}); // entryId -> reason text; present = left out
  const list = waiting.data?.items ?? [];
  const send = () =>
    d.submit(
      createHandoverRequest.safeParse({
        operatorId,
        vehicleNo: vehicleNo.trim(),
        collectorName: collectorName.trim(),
        manifestNo: orNone(manifestNo),
        leftOut: Object.entries(left).map(([entryId, reason]) => ({ entryId, reason: reason.trim() })),
      }),
      (body, attempt) => ({ body, idempotencyKey: attempt.keyFor(body) }),
    );
  const close = () => {
    d.close();
    if (!mutation.isPending) onClose();
  };
  return (
    <ConfirmDialog opened title="Hand over the waste" confirmLabel="Hand over" pending={d.pending} error={d.error} onCancel={close} onConfirm={send}>
      <Stack gap="sm">
        <Text size="sm">Every bag waiting that was recorded before you press Hand over goes on this handover. Leave an entry out only with a reason; it stays waiting.</Text>
        <NativeSelect
          label="Operator"
          name="operatorId"
          data={[{ value: "", label: "Choose the operator" }, ...(operators.data?.operators ?? []).map((o) => ({ value: o.id, label: o.authorisationEnded ? `${o.name} (authorisation ended)` : o.name, disabled: o.authorisationEnded }))]}
          value={operatorId}
          onChange={(e) => setOperatorId(e.currentTarget.value)}
          disabled={d.pending}
        />
        <TextInput label="Vehicle number" name="vehicleNo" value={vehicleNo} onChange={(e) => setVehicleNo(e.currentTarget.value)} disabled={d.pending} />
        <TextInput label="Collector's name" name="collectorName" value={collectorName} onChange={(e) => setCollectorName(e.currentTarget.value)} disabled={d.pending} />
        <TextInput label="Manifest or challan number (optional)" name="manifestNo" value={manifestNo} onChange={(e) => setManifestNo(e.currentTarget.value)} disabled={d.pending} />
        {list.length > 0 && (
          <Stack gap={6} role="group" aria-label="Entries to leave out">
            <Text size="sm" fw={600}>
              Leave out (optional)
            </Text>
            {list.map((e) => (
              <Stack key={e.id} gap={4}>
                <Checkbox
                  label={`${e.unit.name}, ${wasteCategoryWords(e.category)}, ${e.bags} ${e.bags === 1 ? "bag" : "bags"}, ${kg(e.grams)}`}
                  checked={e.id in left}
                  onChange={(ev) => {
                    const on = ev.currentTarget.checked;
                    setLeft((cur) => {
                      const next = { ...cur };
                      if (on) next[e.id] = "";
                      else delete next[e.id];
                      return next;
                    });
                  }}
                  disabled={d.pending}
                />
                {e.id in left && <TextInput aria-label={`Reason for leaving out ${e.unit.name} ${wasteCategoryWords(e.category)}`} placeholder="Why it is left out" value={left[e.id]} onChange={(ev) => setLeft({ ...left, [e.id]: ev.currentTarget.value })} disabled={d.pending} />}
                <FlagBadges flags={e.flags} />
              </Stack>
            ))}
          </Stack>
        )}
      </Stack>
    </ConfirmDialog>
  );
}

/** Add operator, or Edit operator when `operator` is given (the answer of GET /facilities/waste/operators). */
export function OperatorDialog({ operator, onClose }) {
  const create = useCreateOperator();
  const update = useUpdateOperator();
  const editing = Boolean(operator);
  const mutation = editing ? update : create;
  const d = useDialog({ mutation, onClose });
  const [name, setName] = useState(operator?.name ?? "");
  const [authorisationNo, setAuthorisationNo] = useState(operator?.authorisationNo ?? "");
  const [authorisedUntil, setAuthorisedUntil] = useState(operator?.authorisedUntil ?? "");
  const [phone, setPhone] = useState(operator?.phone ?? "");
  const [active, setActive] = useState(operator?.active ?? true);
  const send = () => {
    if (!editing) {
      return d.submit(createOperatorRequest.safeParse({ name: name.trim(), authorisationNo: authorisationNo.trim(), authorisedUntil, phone: orNone(phone) }), (body, attempt) => ({ body, idempotencyKey: attempt.keyFor(body) }));
    }
    const body = { version: operator.version };
    if (name.trim() !== operator.name) body.name = name.trim();
    if (authorisationNo.trim() !== operator.authorisationNo) body.authorisationNo = authorisationNo.trim();
    if (authorisedUntil !== operator.authorisedUntil) body.authorisedUntil = authorisedUntil;
    if (orNone(phone) !== operator.phone) body.phone = orNone(phone);
    if (active !== operator.active) body.active = active;
    d.submit(updateOperatorRequest.safeParse(body), (data) => ({ id: operator.id, body: data }));
  };
  return (
    <ConfirmDialog opened title={editing ? "Edit operator" : "Add operator"} confirmLabel={editing ? "Save the operator" : "Add operator"} pending={d.pending} error={d.error} onCancel={d.close} onConfirm={send}>
      <Stack gap="sm">
        <TextInput label="Operator's name" name="name" value={name} onChange={(e) => setName(e.currentTarget.value)} disabled={d.pending} />
        <TextInput label="Authorisation number" name="authorisationNo" description="Given by the pollution control board" value={authorisationNo} onChange={(e) => setAuthorisationNo(e.currentTarget.value)} disabled={d.pending} />
        <TextInput type="date" label="Authorised until" name="authorisedUntil" value={authorisedUntil} onChange={(e) => setAuthorisedUntil(e.currentTarget.value)} disabled={d.pending} />
        <TextInput label="Phone (optional)" name="phone" value={phone} onChange={(e) => setPhone(e.currentTarget.value)} disabled={d.pending} />
        {editing && <Checkbox label="Active" checked={active} onChange={(e) => setActive(e.currentTarget.checked)} disabled={d.pending} />}
      </Stack>
    </ConfirmDialog>
  );
}

/** The weight the operator measured for the whole handover, once. */
export function OperatorWeightDialog({ handover, onClose }) {
  const mutation = useAddOperatorWeight();
  const d = useDialog({ mutation, onClose });
  const [weight, setWeight] = useState("");
  return (
    <ConfirmDialog opened title="Operator's weight" confirmLabel="Save the weight" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(operatorWeightRequest.safeParse({ weightKg: weight.trim() }), (body) => ({ id: handover.id, body }))}>
      <Stack gap="sm">
        <Text size="sm">
          Handover {handover.number}: our total is {kg(handover.totalGrams)}. Write the weight the operator measured for the whole handover. It can be recorded once.
        </Text>
        <TextInput label="Operator's weight (kg)" name="weightKg" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}
