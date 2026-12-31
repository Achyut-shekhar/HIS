// The licence and duty dialogs: Add licence, Edit, Start renewal, Record renewed, Abandon renewal, Change owner, Surrender, Add duty, Edit duty, Record done and
// Make inactive. Each checks the form with the shared request schema (the server decides the rest: overlaps, dates in the future, who may own) and sends one
// Idempotency-Key per attempt for a creating POST, the same on a Retry. Dates are hospital dates (YYYY-MM-DD).
import { useState } from "react";
import { Anchor, Checkbox, Group, NativeSelect, NumberInput, Radio, Stack, Text, Textarea, TextInput } from "@mantine/core";
import {
  abandonRenewalRequest,
  changeOwnerRequest,
  createDutyRequest,
  createLicenceRequest,
  deactivateDutyRequest,
  DUTY_KINDS,
  DUTY_LEAD_DEFAULT,
  LICENCE_KINDS,
  LICENCE_LEAD_DEFAULT,
  recordDutyDoneRequest,
  recordTermRequest,
  startRenewalRequest,
  surrenderLicenceRequest,
  updateDutyRequest,
  updateLicenceRequest,
} from "@his/shared/contracts/facilities-compliance";
import { hospitalDate } from "@his/shared/dates";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { dutyKindWords, facilitiesRefusalText, licenceKindWords } from "../words.js";
import {
  useAbandonRenewal,
  useAddDuty,
  useAddLicence,
  useAssetPicker,
  useChangeDutyOwner,
  useChangeLicenceOwner,
  useDeactivateDuty,
  useEditDuty,
  useEditLicence,
  useRecordDutyDone,
  useRecordTerm,
  useStartRenewal,
  useSurrenderLicence,
} from "./compliance.queries.js";
import { OwnerSelect, UnitSelect } from "./parts.jsx";

const firstProblem = (parsed) => (parsed.success ? null : parsed.error.issues[0]?.message ?? "Check the form");
const orNone = (text) => (text.trim() === "" ? null : text.trim());

/** Closing, the shared error line and the attempt's key for one dialog. `submit(parsed, variables)` sends the checked body when the check passed. */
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
      },
    });
  };
  const error = problem ?? (mutation.isError ? facilitiesRefusalText(mutation.error) : null);
  return { close, submit, error, pending: mutation.isPending };
}

/** The asset an item is for: find by the start of its name or code, choose from the answer, or remove. value: { id, code, name } or null. */
function AssetField({ value, onChange, disabled }) {
  const [q, setQ] = useState("");
  const found = useAssetPicker(q);
  const assets = found.data?.assets ?? [];
  return (
    <Stack gap={4}>
      <Group gap="xs" align="flex-end">
        <TextInput label="Asset (optional)" description={value ? `Linked to ${value.code} ${value.name}` : "Find an asset by its code or name"} value={q} onChange={(e) => setQ(e.currentTarget.value)} disabled={disabled} w={300} />
        {value && (
          <Anchor component="button" type="button" size="sm" onClick={() => onChange(null)}>
            Remove the asset
          </Anchor>
        )}
      </Group>
      {assets.length > 0 && (
        <NativeSelect
          aria-label="Assets found"
          data={[{ value: "", label: "Choose the asset" }, ...assets.map((a) => ({ value: a.id, label: `${a.code} ${a.name}` }))]}
          value=""
          onChange={(e) => {
            const chosen = assets.find((a) => a.id === e.currentTarget.value);
            if (chosen) {
              onChange(chosen);
              setQ("");
            }
          }}
          disabled={disabled}
          w={300}
        />
      )}
    </Stack>
  );
}

const sameAsset = (a, b) => (a?.id ?? null) === (b?.id ?? null);

// ---- One period of validity
const EMPTY_TERM = { licenceNumber: "", validFrom: "", noExpiry: false, validUntil: "", noExpiryReason: "", filedAt: "" };
const termBody = (t) => ({
  licenceNumber: t.licenceNumber.trim(),
  validFrom: t.validFrom,
  validUntil: t.noExpiry ? null : t.validUntil,
  noExpiryReason: t.noExpiry ? orNone(t.noExpiryReason) : null,
  filedAt: t.filedAt.trim(),
});

function TermFields({ value, onChange, disabled }) {
  const set = (patch) => onChange({ ...value, ...patch });
  return (
    <Stack gap="sm">
      <TextInput label="Licence number" name="licenceNumber" value={value.licenceNumber} onChange={(e) => set({ licenceNumber: e.currentTarget.value })} disabled={disabled} />
      <Group grow align="flex-start">
        <TextInput type="date" min="1900-01-01" max="2199-12-31" label="Valid from" name="validFrom" value={value.validFrom} onChange={(e) => set({ validFrom: e.currentTarget.value })} disabled={disabled} />
        <TextInput type="date" min="1900-01-01" max="2199-12-31" label="Valid until" name="validUntil" value={value.validUntil} onChange={(e) => set({ validUntil: e.currentTarget.value })} disabled={disabled || value.noExpiry} />
      </Group>
      <Checkbox label="This licence has no expiry" checked={value.noExpiry} onChange={(e) => set({ noExpiry: e.currentTarget.checked })} disabled={disabled} />
      {value.noExpiry && <TextInput label="Why there is no expiry" name="noExpiryReason" value={value.noExpiryReason} onChange={(e) => set({ noExpiryReason: e.currentTarget.value })} disabled={disabled} />}
      <TextInput label="Where the original is filed" description="For example Admin office, cabinet 2, file L-14. No file is uploaded." name="filedAt" value={value.filedAt} onChange={(e) => set({ filedAt: e.currentTarget.value })} disabled={disabled} />
    </Stack>
  );
}

/** lookups: not needed. onDone(answer) gets { licence }. */
export function AddLicenceDialog({ opened, onClose, onDone }) {
  const mutation = useAddLicence();
  const [form, setForm] = useState({ kind: "", name: "", authority: "", unitId: "", ownerId: "", lead: LICENCE_LEAD_DEFAULT });
  const [asset, setAsset] = useState(null);
  const [withTerm, setWithTerm] = useState(true);
  const [term, setTerm] = useState(EMPTY_TERM);
  const d = useDialog({ mutation, onClose, onDone });
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const send = () => {
    const body = {
      kind: form.kind,
      name: form.name.trim(),
      authority: form.authority.trim(),
      unitId: form.unitId || null,
      assetId: asset?.id ?? null,
      ownerId: form.ownerId || null,
      renewalLeadDays: form.lead === "" ? LICENCE_LEAD_DEFAULT : Number(form.lead),
      ...(withTerm ? { firstTerm: termBody(term) } : {}),
    };
    d.submit(createLicenceRequest.safeParse(body), (data, attempt) => ({ body: data, idempotencyKey: attempt.keyFor(data) }));
  };
  return (
    <ConfirmDialog opened={opened} title="Add licence" confirmLabel="Add licence" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={send}>
      <Stack gap="sm">
        <NativeSelect label="Kind of licence" name="kind" data={[{ value: "", label: "Choose the kind" }, ...LICENCE_KINDS.map((k) => ({ value: k, label: licenceKindWords(k) }))]} value={form.kind} onChange={(e) => set({ kind: e.currentTarget.value })} disabled={d.pending} />
        <TextInput label="Name" name="name" value={form.name} onChange={(e) => set({ name: e.currentTarget.value })} disabled={d.pending} />
        <TextInput label="Issuing authority" name="authority" value={form.authority} onChange={(e) => set({ authority: e.currentTarget.value })} disabled={d.pending} />
        <UnitSelect label="Unit (optional)" blank="Whole hospital" value={form.unitId} onChange={(v) => set({ unitId: v })} disabled={d.pending} w="100%" />
        <AssetField value={asset} onChange={setAsset} disabled={d.pending} />
        <OwnerSelect label="Owner" blank="No owner yet" value={form.ownerId} onChange={(v) => set({ ownerId: v })} disabled={d.pending} w="100%" name="ownerId" />
        <TextInput type="number" label="Start the renewal this many days before it expires" name="renewalLeadDays" value={form.lead} onChange={(e) => set({ lead: e.currentTarget.value })} disabled={d.pending} />
        <Checkbox label="Record the first period of validity now" checked={withTerm} onChange={(e) => setWithTerm(e.currentTarget.checked)} disabled={d.pending} />
        {withTerm && <TermFields value={term} onChange={setTerm} disabled={d.pending} />}
      </Stack>
    </ConfirmDialog>
  );
}

/** licence: the LicenceDetail. Only what changed is sent, with the version shown. */
export function EditLicenceDialog({ opened, licence, onClose, onDone }) {
  const mutation = useEditLicence();
  const [form, setForm] = useState({ kind: licence.kind, name: licence.name, authority: licence.authority, unitId: licence.unit?.id ?? "", lead: licence.leadDays });
  const [asset, setAsset] = useState(licence.asset);
  const d = useDialog({ mutation, onClose, onDone });
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const send = () => {
    const body = { version: licence.version };
    if (form.kind !== licence.kind) body.kind = form.kind;
    if (form.name.trim() !== licence.name) body.name = form.name.trim();
    if (form.authority.trim() !== licence.authority) body.authority = form.authority.trim();
    if ((form.unitId || null) !== (licence.unit?.id ?? null)) body.unitId = form.unitId || null;
    if (!sameAsset(asset, licence.asset)) body.assetId = asset?.id ?? null;
    if (Number(form.lead) !== licence.leadDays) body.renewalLeadDays = Number(form.lead);
    d.submit(updateLicenceRequest.safeParse(body), (data) => ({ id: licence.id, body: data }));
  };
  return (
    <ConfirmDialog opened={opened} title="Edit licence" confirmLabel="Save" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={send}>
      <Stack gap="sm">
        <NativeSelect label="Kind of licence" name="kind" data={LICENCE_KINDS.map((k) => ({ value: k, label: licenceKindWords(k) }))} value={form.kind} onChange={(e) => set({ kind: e.currentTarget.value })} disabled={d.pending} />
        <TextInput label="Name" name="name" value={form.name} onChange={(e) => set({ name: e.currentTarget.value })} disabled={d.pending} />
        <TextInput label="Issuing authority" name="authority" value={form.authority} onChange={(e) => set({ authority: e.currentTarget.value })} disabled={d.pending} />
        <UnitSelect label="Unit (optional)" blank="Whole hospital" value={form.unitId} onChange={(v) => set({ unitId: v })} disabled={d.pending} w="100%" />
        <AssetField value={asset} onChange={setAsset} disabled={d.pending} />
        <TextInput type="number" label="Start the renewal this many days before it expires" name="renewalLeadDays" value={form.lead} onChange={(e) => set({ lead: e.currentTarget.value })} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** subject: { id, name }; kind "licence" or "duty". The person is chosen from the list of people who may own (the server refuses anyone else). */
export function ChangeOwnerDialog({ opened, kind, subject, currentOwnerId, onClose, onDone }) {
  const licenceMutation = useChangeLicenceOwner();
  const dutyMutation = useChangeDutyOwner();
  const mutation = kind === "licence" ? licenceMutation : dutyMutation;
  const [ownerId, setOwnerId] = useState(currentOwnerId ?? "");
  const d = useDialog({ mutation, onClose, onDone });
  return (
    <ConfirmDialog opened={opened} title="Change owner" confirmLabel="Change owner" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(changeOwnerRequest.safeParse({ ownerId }), (data) => ({ id: subject.id, body: data }))}>
      <Stack gap="sm">
        <Text size="sm">{subject.name}. The owner gets the alerts and may record renewals and work done.</Text>
        <OwnerSelect label="New owner" blank="Choose the new owner" value={ownerId} onChange={setOwnerId} disabled={d.pending} w="100%" name="ownerId" />
      </Stack>
    </ConfirmDialog>
  );
}

export function StartRenewalDialog({ opened, licence, onClose, onDone }) {
  const mutation = useStartRenewal();
  const [appliedOn, setAppliedOn] = useState(() => hospitalDate());
  const [applicationRef, setApplicationRef] = useState("");
  const [note, setNote] = useState("");
  const d = useDialog({ mutation, onClose, onDone });
  return (
    <ConfirmDialog
      opened={opened}
      title="Start renewal"
      confirmLabel="Start renewal"
      pending={d.pending}
      error={d.error}
      onCancel={d.close}
      onConfirm={() => d.submit(startRenewalRequest.safeParse({ appliedOn, applicationRef: applicationRef.trim(), note: orNone(note) }), (data, attempt) => ({ id: licence.id, body: data, idempotencyKey: attempt.keyFor(data) }))}
    >
      <Stack gap="sm">
        <Text size="sm">{licence.name}. Record the application you made to the authority.</Text>
        <TextInput type="date" label="Applied on" name="appliedOn" max={hospitalDate()} value={appliedOn} onChange={(e) => setAppliedOn(e.currentTarget.value)} disabled={d.pending} />
        <TextInput label="Application reference" name="applicationRef" value={applicationRef} onChange={(e) => setApplicationRef(e.currentTarget.value)} disabled={d.pending} />
        <Textarea label="Note (optional)" name="note" value={note} onChange={(e) => setNote(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** Record renewed (also the first period of a licence with none): the new period of validity; an open renewal is closed with it. */
export function RecordTermDialog({ opened, licence, onClose, onDone }) {
  const mutation = useRecordTerm();
  const [term, setTerm] = useState(EMPTY_TERM);
  const d = useDialog({ mutation, onClose, onDone });
  return (
    <ConfirmDialog
      opened={opened}
      title="Record renewed"
      confirmLabel="Record renewed"
      pending={d.pending}
      error={d.error}
      onCancel={d.close}
      onConfirm={() => d.submit(recordTermRequest.safeParse(termBody(term)), (data, attempt) => ({ id: licence.id, body: data, idempotencyKey: attempt.keyFor(data) }))}
    >
      <Stack gap="sm">
        <Text size="sm">{licence.name}. Enter the new period of validity from the renewed licence.</Text>
        <TermFields value={term} onChange={setTerm} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

function ReasonDialog({ opened, title, confirmLabel, intro, schema, mutation, variables, onClose, onDone, tone = "normal" }) {
  const [reason, setReason] = useState("");
  const d = useDialog({ mutation, onClose, onDone });
  return (
    <ConfirmDialog opened={opened} title={title} confirmLabel={confirmLabel} tone={tone} pending={d.pending} error={d.error} onCancel={d.close} onConfirm={() => d.submit(schema.safeParse({ reason: reason.trim() }), (data) => variables(data))}>
      <Stack gap="sm">
        <Text size="sm">{intro}</Text>
        <Textarea label="Reason" name="reason" value={reason} onChange={(e) => setReason(e.currentTarget.value)} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** renewal: the open renewal's { id }. */
export function AbandonRenewalDialog({ opened, licence, renewal, onClose, onDone }) {
  const mutation = useAbandonRenewal();
  return <ReasonDialog opened={opened} title="Abandon renewal" confirmLabel="Abandon renewal" intro={`${licence.name}. The renewal stays in the history with your reason.`} schema={abandonRenewalRequest} mutation={mutation} variables={(data) => ({ id: renewal.id, body: data })} onClose={onClose} onDone={onDone} />;
}

export function SurrenderDialog({ opened, licence, onClose, onDone }) {
  const mutation = useSurrenderLicence();
  return <ReasonDialog opened={opened} title="Surrender licence" confirmLabel="Surrender" tone="danger" intro={`${licence.name}. A surrendered licence takes no change, renewal or new period, and leaves every alert list. This cannot be undone.`} schema={surrenderLicenceRequest} mutation={mutation} variables={(data) => ({ id: licence.id, body: data })} onClose={onClose} onDone={onDone} />;
}

export function DeactivateDutyDialog({ opened, duty, onClose, onDone }) {
  const mutation = useDeactivateDuty();
  return <ReasonDialog opened={opened} title="Make inactive" confirmLabel="Make inactive" tone="danger" intro={`${duty.name}. An inactive duty has no due date, flag or alert.`} schema={deactivateDutyRequest} mutation={mutation} variables={(data) => ({ id: duty.id, body: data })} onClose={onClose} onDone={onDone} />;
}

// ---- Statutory duties
const MODE_HELP = {
  FROM_DONE: "From the date done: the next due date is the date you did it plus the months. Use it when the gap matters, for example a fire drill every 6 months.",
  FIXED: "Fixed dates: the next due date is the previous due date plus the months, whatever day it was done. Use it for a return or inspection that falls due on the same dates every period.",
};

function ModeFields({ frequency, onFrequency, mode, onMode, disabled }) {
  const once = frequency === "" || frequency === null;
  return (
    <Stack gap="sm">
      <NumberInput label="Repeats every (months)" description="Leave it empty for a duty done once." name="frequencyMonths" allowDecimal={false} allowNegative={false} min={1} value={frequency} onChange={onFrequency} disabled={disabled} />
      {!once && (
        <Radio.Group label="How the next due date is worked out" value={mode} onChange={onMode}>
          <Stack gap={6} mt={4}>
            <Radio value="FROM_DONE" label="From the date done" description={MODE_HELP.FROM_DONE} disabled={disabled} />
            <Radio value="FIXED" label="Fixed dates" description={MODE_HELP.FIXED} disabled={disabled} />
          </Stack>
        </Radio.Group>
      )}
    </Stack>
  );
}
const frequencyOf = (v) => (v === "" || v === null ? null : Number(v));

export function AddDutyDialog({ opened, onClose, onDone }) {
  const mutation = useAddDuty();
  const [form, setForm] = useState({ name: "", kind: "", unitId: "", ownerId: "", lead: DUTY_LEAD_DEFAULT, frequency: "", mode: "FROM_DONE", firstDueOn: "" });
  const [asset, setAsset] = useState(null);
  const d = useDialog({ mutation, onClose, onDone });
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const send = () => {
    const frequencyMonths = frequencyOf(form.frequency);
    const body = {
      name: form.name.trim(),
      kind: form.kind,
      unitId: form.unitId || null,
      assetId: asset?.id ?? null,
      ownerId: form.ownerId || null,
      leadDays: form.lead === "" ? DUTY_LEAD_DEFAULT : Number(form.lead),
      frequencyMonths,
      mode: frequencyMonths === null ? "FROM_DONE" : form.mode,
      firstDueOn: form.firstDueOn,
    };
    d.submit(createDutyRequest.safeParse(body), (data, attempt) => ({ body: data, idempotencyKey: attempt.keyFor(data) }));
  };
  return (
    <ConfirmDialog opened={opened} title="Add duty" confirmLabel="Add duty" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={send}>
      <Stack gap="sm">
        <TextInput label="Name" name="name" description="For example Fire drill" value={form.name} onChange={(e) => set({ name: e.currentTarget.value })} disabled={d.pending} />
        <NativeSelect label="Kind of duty" name="kind" data={[{ value: "", label: "Choose the kind" }, ...DUTY_KINDS.map((k) => ({ value: k, label: dutyKindWords(k) }))]} value={form.kind} onChange={(e) => set({ kind: e.currentTarget.value })} disabled={d.pending} />
        <UnitSelect label="Unit (optional)" blank="Whole hospital" value={form.unitId} onChange={(v) => set({ unitId: v })} disabled={d.pending} w="100%" />
        <AssetField value={asset} onChange={setAsset} disabled={d.pending} />
        <OwnerSelect label="Owner" blank="No owner yet" value={form.ownerId} onChange={(v) => set({ ownerId: v })} disabled={d.pending} w="100%" name="ownerId" />
        <TextInput type="date" min="1900-01-01" max="2199-12-31" label="First due on" name="firstDueOn" value={form.firstDueOn} onChange={(e) => set({ firstDueOn: e.currentTarget.value })} disabled={d.pending} />
        <ModeFields frequency={form.frequency} onFrequency={(v) => set({ frequency: v })} mode={form.mode} onMode={(v) => set({ mode: v })} disabled={d.pending} />
        <TextInput type="number" label="Warn this many days before it is due" name="leadDays" value={form.lead} onChange={(e) => set({ lead: e.currentTarget.value })} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

/** duty: the DutyDetail. Only what changed is sent, with the version shown. A new next due date also becomes the start of the fixed-date steps. */
export function EditDutyDialog({ opened, duty, onClose, onDone }) {
  const mutation = useEditDuty();
  const [form, setForm] = useState({ name: duty.name, kind: duty.kind, unitId: duty.unit?.id ?? "", lead: duty.leadDays, frequency: duty.frequencyMonths ?? "", mode: duty.mode, dueOn: duty.dueOn ?? "" });
  const [asset, setAsset] = useState(duty.asset);
  const d = useDialog({ mutation, onClose, onDone });
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const send = () => {
    const body = { version: duty.version };
    if (form.name.trim() !== duty.name) body.name = form.name.trim();
    if (form.kind !== duty.kind) body.kind = form.kind;
    if ((form.unitId || null) !== (duty.unit?.id ?? null)) body.unitId = form.unitId || null;
    if (!sameAsset(asset, duty.asset)) body.assetId = asset?.id ?? null;
    if (Number(form.lead) !== duty.leadDays) body.leadDays = Number(form.lead);
    const frequencyMonths = frequencyOf(form.frequency);
    if (frequencyMonths !== duty.frequencyMonths) body.frequencyMonths = frequencyMonths;
    const mode = frequencyMonths === null ? "FROM_DONE" : form.mode;
    if (mode !== duty.mode) body.mode = mode;
    if (form.dueOn && form.dueOn !== duty.dueOn) body.dueOn = form.dueOn;
    d.submit(updateDutyRequest.safeParse(body), (data) => ({ id: duty.id, body: data }));
  };
  return (
    <ConfirmDialog opened={opened} title="Edit duty" confirmLabel="Save" pending={d.pending} error={d.error} onCancel={d.close} onConfirm={send}>
      <Stack gap="sm">
        <TextInput label="Name" name="name" value={form.name} onChange={(e) => set({ name: e.currentTarget.value })} disabled={d.pending} />
        <NativeSelect label="Kind of duty" name="kind" data={DUTY_KINDS.map((k) => ({ value: k, label: dutyKindWords(k) }))} value={form.kind} onChange={(e) => set({ kind: e.currentTarget.value })} disabled={d.pending} />
        <UnitSelect label="Unit (optional)" blank="Whole hospital" value={form.unitId} onChange={(v) => set({ unitId: v })} disabled={d.pending} w="100%" />
        <AssetField value={asset} onChange={setAsset} disabled={d.pending} />
        <TextInput type="date" min="1900-01-01" max="2199-12-31" label="Next due on" name="dueOn" value={form.dueOn} onChange={(e) => set({ dueOn: e.currentTarget.value })} disabled={d.pending} />
        <ModeFields frequency={form.frequency} onFrequency={(v) => set({ frequency: v })} mode={form.mode} onMode={(v) => set({ mode: v })} disabled={d.pending} />
        <TextInput type="number" label="Warn this many days before it is due" name="leadDays" value={form.lead} onChange={(e) => set({ lead: e.currentTarget.value })} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}

export function RecordDutyDoneDialog({ opened, duty, onClose, onDone }) {
  const mutation = useRecordDutyDone();
  const [form, setForm] = useState({ doneOn: hospitalDate(), reference: "", note: "", filedAt: "" });
  const d = useDialog({ mutation, onClose, onDone });
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  return (
    <ConfirmDialog
      opened={opened}
      title="Record done"
      confirmLabel="Record done"
      pending={d.pending}
      error={d.error}
      onCancel={d.close}
      onConfirm={() => d.submit(recordDutyDoneRequest.safeParse({ doneOn: form.doneOn, reference: form.reference.trim(), note: orNone(form.note), filedAt: orNone(form.filedAt) }), (data, attempt) => ({ id: duty.id, body: data, idempotencyKey: attempt.keyFor(data) }))}
    >
      <Stack gap="sm">
        <Text size="sm">{duty.name}. The next due date moves on when you record it.</Text>
        <TextInput type="date" label="Done on" name="doneOn" max={hospitalDate()} value={form.doneOn} onChange={(e) => set({ doneOn: e.currentTarget.value })} disabled={d.pending} />
        <TextInput label="Certificate or acknowledgement number" name="reference" value={form.reference} onChange={(e) => set({ reference: e.currentTarget.value })} disabled={d.pending} />
        <TextInput label="Where it is filed (optional)" name="filedAt" value={form.filedAt} onChange={(e) => set({ filedAt: e.currentTarget.value })} disabled={d.pending} />
        <Textarea label="Note (optional)" name="note" value={form.note} onChange={(e) => set({ note: e.currentTarget.value })} disabled={d.pending} />
      </Stack>
    </ConfirmDialog>
  );
}
