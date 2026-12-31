// The anaesthesia record (anaesthetist; for local anaesthesia also the surgeon) and the operation note (the surgeon or a doctor of
// the department), both on the case page. Each is a draft saved as often as needed, then signed in the signer's own name, now:
// a signed record is frozen and a later word is an addendum under it. The save sends the version the writer read (0 for the first
// save); another save in between is refused in words. No price is shown.
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, NativeSelect, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import {
  ADDENDUM_MAX,
  ANAESTHESIA_TEXT_MAX,
  ANAESTHESIA_TYPES,
  ASA_CLASSES,
  NOTE_SHORT_MAX,
  NOTE_STEPS_MAX,
  NOTE_TEXT_MAX,
  PROCEDURE_TEXT_MAX,
  SIDES,
  addendumRequest,
  anaesthesiaSignMissing,
  operationNoteSignMissing,
  saveAnaesthesiaRecordRequest,
  saveOperationNoteRequest,
  signRecordRequest,
} from "@his/shared/contracts/ot";
import { RETRYABLE } from "@his/shared/problems";
import { ConfirmDialog } from "../../shared/ConfirmDialog.jsx";
import { fieldErrors } from "../../shared/errors.js";
import { formatInstant } from "../../shared/when.js";
import { useAttemptKey } from "../inpatient/attempt.js";
import { issuesByField } from "../inpatient/chart/nursing-forms.js";
import { anaesthesiaBody, anaesthesiaFields, noteBody, noteFields } from "./case-forms.js";
import { useCaseWrite } from "./case.queries.js";
import { anaesthesiaWords, asaWords, caseRefusalText, sideWords } from "./words.js";

const FIELD_WORDS = Object.freeze({
  anaesthesiaType: "the anaesthesia",
  asaClass: "the ASA class",
  drugsAndDoses: "the drugs and doses",
  procedureText: "the procedure performed",
  side: "the side",
  findings: "the findings",
  steps: "the steps of the operation",
});
const missingWords = (fields) => fields.map((f) => FIELD_WORDS[f] ?? f).join(", ");

function Addenda({ addenda }) {
  if (addenda.length === 0) return null;
  return (
    <Stack gap={4} aria-label="Addenda">
      <Text size="sm" fw={600}>
        Addenda
      </Text>
      {addenda.map((a) => (
        <Text key={a.id} size="sm">
          {a.text} ({a.writtenBy.fullName}, {formatInstant(a.writtenAt)})
        </Text>
      ))}
    </Stack>
  );
}

function AddendumBox({ caseId, path, label }) {
  const write = useCaseWrite(caseId);
  const attempt = useAttemptKey();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState(null);
  function save() {
    const parsed = addendumRequest.safeParse({ text });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Write the addendum");
      return;
    }
    setProblem(null);
    write.mutate(
      { path, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          setText("");
        },
      },
    );
  }
  const err = write.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Stack gap="xs">
      <Textarea label={label} autosize minRows={2} maxLength={ADDENDUM_MAX} value={text} error={problem} disabled={write.isPending} onChange={(e) => setText(e.currentTarget.value)} />
      {err && (
        <Alert color="red" role="alert">
          {uncertain ? "Not sure this was saved. Press Save addendum again: it will not be saved twice." : caseRefusalText(err)}
        </Alert>
      )}
      <Group>
        <Button size="xs" variant="default" loading={write.isPending} onClick={save}>
          Save addendum
        </Button>
      </Group>
    </Stack>
  );
}

function SignDialog({ title, body, pending, error, onConfirm, onCancel }) {
  return (
    <ConfirmDialog opened title={title} confirmLabel="Sign" cancelLabel="Not yet" pending={pending} error={error} onConfirm={onConfirm} onCancel={onCancel}>
      <Text size="sm">{body}</Text>
    </ConfirmDialog>
  );
}

/** The frame both records share: heading and status, the draft form while it can be written, the signed text after. */
function RecordFrame({ caseId, title, record, canWrite, closed, signedView, form, formFor, saveBody, schema, signedLabel, missing, path, addendaPath, addendumLabel, signTitle, signText }) {
  const write = useCaseWrite(caseId);
  const [fields, setFields] = useState(formFor);
  const [errors, setErrors] = useState({});
  const [dirty, setDirty] = useState(false);
  const [signing, setSigning] = useState(false);
  const signed = record?.status === "SIGNED";
  const set = (patch) => {
    setDirty(true);
    setFields((f) => ({ ...f, ...patch }));
  };
  const version = record?.version ?? 0;

  function save() {
    write.reset();
    const parsed = schema.safeParse(saveBody(version, fields));
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
      return;
    }
    setErrors({});
    write.mutate(
      { method: "PUT", path, body: parsed.data },
      {
        onSuccess: () => setDirty(false),
      },
    );
  }
  function sign() {
    const parsed = signRecordRequest.parse({ version });
    write.mutate({ path: `${path}/sign`, body: parsed }, { onSuccess: () => setSigning(false) });
  }

  const shown = { ...(write.error?.status === 422 ? fieldErrors(write.error) : {}), ...errors };
  const needs = missing(record);
  return (
    <Card withBorder aria-label={title}>
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={3} size="h4">
            {title}
          </Title>
          <Badge color={signed ? "green" : record ? "orange" : "gray"} variant="light" tt="none">
            {signed ? "Signed" : record ? "Draft saved" : "Not started"}
          </Badge>
        </Group>
        {signed ? (
          <Stack gap="xs">
            {signedView(record)}
            <Text size="xs" c="dimmed">
              {signedLabel(record)}
            </Text>
            <Addenda addenda={record.addenda} />
            {canWrite && <AddendumBox caseId={caseId} path={addendaPath} label={addendumLabel} />}
          </Stack>
        ) : canWrite && !closed ? (
          <Stack gap="sm">
            {form(fields, set, shown, write.isPending)}
            {record && needs.length > 0 && (
              <Text size="xs" c="dimmed">
                Before signing, fill in: {missingWords(needs)}.
              </Text>
            )}
            {write.isError && !signing && (
              <Alert color="red" role="alert">
                {caseRefusalText(write.error)}
              </Alert>
            )}
            <Group>
              <Button size="xs" loading={write.isPending && !signing} onClick={save}>
                Save {title.toLowerCase().startsWith("operation") ? "note" : "record"}
              </Button>
              <Button size="xs" variant="default" disabled={!record || dirty || needs.length > 0} onClick={() => setSigning(true)}>
                Sign
              </Button>
              {dirty && (
                <Text size="xs" c="dimmed">
                  Save your changes before signing.
                </Text>
              )}
            </Group>
          </Stack>
        ) : (
          <Text size="sm" c="dimmed">
            {record ? "Saved as a draft. It is not signed yet." : closed ? "No record was made." : "Nothing is written yet."}
          </Text>
        )}
      </Stack>
      {signing && <SignDialog title={signTitle} body={signText} pending={write.isPending} error={write.isError ? caseRefusalText(write.error) : null} onConfirm={sign} onCancel={() => !write.isPending && setSigning(false)} />}
    </Card>
  );
}

export function AnaesthesiaPanel({ case_ }) {
  const record = case_.anaesthesiaRecord;
  const text = (name, set) => (e) => set({ [name]: e.currentTarget.value });
  // The server lets a department doctor (not the anaesthetist, who holds recordPac) write local anaesthesia only.
  const types = case_.booking.youCan.recordPac ? ANAESTHESIA_TYPES : ANAESTHESIA_TYPES.filter((t) => t === "LOCAL");
  return (
    <RecordFrame
      caseId={case_.id}
      title="Anaesthesia record"
      record={record}
      canWrite={case_.youCan.recordAnaesthesia}
      closed={case_.status === "CLOSED"}
      formFor={() => {
        const f = anaesthesiaFields(record, case_.booking);
        return types.includes(f.anaesthesiaType) ? f : { ...f, anaesthesiaType: "" };
      }}
      saveBody={anaesthesiaBody}
      schema={saveAnaesthesiaRecordRequest}
      missing={(r) => anaesthesiaSignMissing(r ?? {})}
      path="anaesthesia-record"
      addendaPath="anaesthesia-record/addenda"
      addendumLabel="Addendum to the anaesthesia record"
      signTitle="Sign the anaesthesia record?"
      signText="It is signed in your name, now. It cannot be changed afterwards; anything you add later is an addendum."
      signedLabel={(r) => `Signed by ${r.signedBy.fullName} on ${formatInstant(r.signedAt)}.`}
      signedView={(r) => (
        <Stack gap={2}>
          <Text size="sm">
            {anaesthesiaWords(r.anaesthesiaType)}, {asaWords(r.asaClass)}
          </Text>
          {r.airwayDevice && <Text size="sm">Airway device: {r.airwayDevice}</Text>}
          {r.drugsAndDoses && <Text size="sm">Drugs and doses: {r.drugsAndDoses}</Text>}
          {r.fluidsAndBlood && <Text size="sm">Fluids and blood products: {r.fluidsAndBlood}</Text>}
          {r.estimatedBloodLossMl !== null && <Text size="sm">Estimated blood loss: {r.estimatedBloodLossMl} ml</Text>}
          {r.events && <Text size="sm">Events and complications: {r.events}</Text>}
        </Stack>
      )}
      form={(f, set, shown, busy) => (
        <>
          <Group align="flex-start" grow>
            <NativeSelect label="Anaesthesia" withAsterisk data={[{ value: "", label: "Choose" }, ...types.map((t) => ({ value: t, label: anaesthesiaWords(t) }))]} value={f.anaesthesiaType} error={shown.anaesthesiaType} disabled={busy} onChange={text("anaesthesiaType", set)} />
            <NativeSelect label="ASA class" withAsterisk data={[{ value: "", label: "Choose" }, ...ASA_CLASSES.map((c) => ({ value: c, label: asaWords(c) }))]} value={f.asaClass} error={shown.asaClass} disabled={busy} onChange={text("asaClass", set)} />
          </Group>
          <TextInput label="Airway device (optional)" maxLength={200} autoComplete="off" value={f.airwayDevice} error={shown.airwayDevice} disabled={busy} onChange={text("airwayDevice", set)} />
          <Textarea label="Drugs and doses" withAsterisk autosize minRows={3} maxLength={ANAESTHESIA_TEXT_MAX} value={f.drugsAndDoses} error={shown.drugsAndDoses} disabled={busy} onChange={text("drugsAndDoses", set)} />
          <Textarea label="Fluids and blood products (optional)" autosize minRows={2} maxLength={ANAESTHESIA_TEXT_MAX} value={f.fluidsAndBlood} error={shown.fluidsAndBlood} disabled={busy} onChange={text("fluidsAndBlood", set)} />
          <TextInput label="Estimated blood loss in ml (optional)" inputMode="numeric" autoComplete="off" value={f.estimatedBloodLossMl} error={shown.estimatedBloodLossMl} disabled={busy} onChange={text("estimatedBloodLossMl", set)} />
          <Textarea label="Events and complications (optional)" autosize minRows={2} maxLength={ANAESTHESIA_TEXT_MAX} value={f.events} error={shown.events} disabled={busy} onChange={text("events", set)} />
        </>
      )}
    />
  );
}

export function OperationNotePanel({ case_ }) {
  const note = case_.operationNote;
  const booking = case_.booking;
  const text = (name, set) => (e) => set({ [name]: e.currentTarget.value });
  return (
    <RecordFrame
      caseId={case_.id}
      title="Operation note"
      record={note}
      canWrite={case_.youCan.writeNote}
      closed={case_.status === "CLOSED"}
      formFor={() => noteFields(note, booking)}
      saveBody={noteBody}
      schema={saveOperationNoteRequest}
      missing={(n) => operationNoteSignMissing(n ?? {})}
      path="operation-note"
      addendaPath="operation-note/addenda"
      addendumLabel="Addendum to the operation note"
      signTitle="Sign the operation note?"
      signText="It is signed in your name, now. It cannot be changed afterwards; anything you add later is an addendum."
      signedLabel={(n) => `Signed by ${n.signedBy.fullName} on ${formatInstant(n.signedAt)}.`}
      signedView={(n) => (
        <Stack gap={2}>
          <Text size="sm">
            {n.procedureText}, {sideWords(n.side)}
          </Text>
          <Text size="sm">Findings: {n.findings}</Text>
          <Text size="sm">Steps: {n.steps}</Text>
          {n.implants.length > 0 && <Text size="sm">Implants: {n.implants.map((i) => `${i.itemName}, batch ${i.batchNo}, serial ${i.serialNo}`).join("; ")}</Text>}
          {n.specimens && <Text size="sm">Specimens sent: {n.specimens}</Text>}
          {n.estimatedBloodLossMl !== null && <Text size="sm">Estimated blood loss: {n.estimatedBloodLossMl} ml</Text>}
          {n.complications && <Text size="sm">Complications: {n.complications}</Text>}
          {n.postOpInstructions && <Text size="sm">Post-operative instructions: {n.postOpInstructions}</Text>}
        </Stack>
      )}
      form={(f, set, shown, busy) => (
        <>
          <TextInput label="Procedure performed" withAsterisk maxLength={PROCEDURE_TEXT_MAX} autoComplete="off" value={f.procedureText} error={shown.procedureText} disabled={busy} onChange={text("procedureText", set)} />
          <NativeSelect label="Side" withAsterisk data={[{ value: "", label: "Choose" }, ...SIDES.map((s) => ({ value: s, label: sideWords(s) }))]} value={f.side} error={shown.side} disabled={busy} onChange={text("side", set)} />
          <Textarea label="Findings" withAsterisk autosize minRows={2} maxLength={NOTE_TEXT_MAX} value={f.findings} error={shown.findings} disabled={busy} onChange={text("findings", set)} />
          <Textarea label="Steps of the operation" withAsterisk autosize minRows={4} maxLength={NOTE_STEPS_MAX} value={f.steps} error={shown.steps} disabled={busy} onChange={text("steps", set)} />
          <Text size="xs" c="dimmed">
            The implants used are listed on the note by themselves, from the lines recorded under Consumables and implants used.
          </Text>
          <TextInput label="Specimens sent (optional)" maxLength={NOTE_SHORT_MAX} autoComplete="off" value={f.specimens} error={shown.specimens} disabled={busy} onChange={text("specimens", set)} />
          <TextInput label="Estimated blood loss in ml (optional)" inputMode="numeric" autoComplete="off" value={f.estimatedBloodLossMl} error={shown.estimatedBloodLossMl} disabled={busy} onChange={text("estimatedBloodLossMl", set)} />
          <Textarea label="Complications (optional)" autosize minRows={2} maxLength={NOTE_TEXT_MAX} value={f.complications} error={shown.complications} disabled={busy} onChange={text("complications", set)} />
          <Textarea label="Post-operative instructions (optional)" autosize minRows={2} maxLength={NOTE_TEXT_MAX} value={f.postOpInstructions} error={shown.postOpInstructions} disabled={busy} onChange={text("postOpInstructions", set)} />
        </>
      )}
    />
  );
}
