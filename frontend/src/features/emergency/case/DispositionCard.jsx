// The Disposition card (emergency doctor): exactly one way the case ends, and it cannot be changed afterwards.
//   Admit: department, consultant, ward type (ICU and HDU included), urgency and the provisional diagnosis. It creates
//     an admission request that joins the admission desk's list with an Emergency badge.
//   Home: a reason.
//   To OPD: a department, optionally a doctor, and the reason: it creates a referral the front office starts a visit from.
//   LAMA: who signed, their relation, and a witness; shows the patient's age and the dues.
//   Death: the time and cause of death, and whether the patient was brought dead; shows the age and the dues.
//   Referred out: where to, and the transport.
// The note must be signed first. Dues are shown, never typed: the server records them with the disposition.
// One Idempotency-Key per attempt: Retry after a lost answer never records it twice.
import { useRef, useState } from "react";
import { Alert, Badge, Button, Card, Group, NativeSelect, Radio, SimpleGrid, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { RETRYABLE, PROBLEM } from "@his/shared/problems";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { Money } from "../../../shared/Money.jsx";
import { formatInstant } from "../../../shared/when.js";
import { DiagnosisField, DIAGNOSIS_TEXT_MAX, URGENCY_WORDS, WARD_TYPE_WORDS } from "../../opd/index.js";
import { useDepartmentDoctors, useDisposition, useEdOptions, useWitnesses } from "../emergency.queries.js";
import { dispositionWords, duesWords, edRefusalText, LAMA_RELATION_OPTIONS, lamaRelationWords, TRANSPORT_OPTIONS, transportWords } from "../words.js";
import { checkDisposition, EMPTY_DISPOSITION, serverDispositionErrors, withDepartment, withKind } from "./disposition-form.js";
import { DISPOSITION_KINDS } from "@his/shared/emergency-rules";

const CHOOSE = (label = "Choose one") => [{ value: "", label }];
const KIND_HELP = Object.freeze({
  ADMIT: "Creates an admission request for the admission desk.",
  HOME: "The patient goes home.",
  OPD: "Creates a referral to an OPD department; the front office starts the visit.",
  LAMA: "Leaving against medical advice.",
  DEATH: "The patient died in the emergency department, or was brought dead.",
  REFERRED_OUT: "The patient goes to another hospital.",
});

function DispositionSummary({ d }) {
  return (
    <Stack gap="xs">
      <Group gap="xs">
        <Badge color="violet" variant="filled" size="lg">
          {dispositionWords(d.kind)}
        </Badge>
        <Text size="sm" c="dimmed">
          {formatInstant(d.disposedAt)} · {d.disposedBy?.fullName}
        </Text>
      </Group>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
        <Text size="sm">Reason: {d.reason}</Text>
        <Text size="sm">
          Age at disposition: {d.ageYearsAtDisposition} years
        </Text>
        <Text size="sm">
          Dues at disposition: <Money paise={d.duesPaise} /> ({duesWords(d.duesStatus)})
        </Text>
        {d.admissionRequestId && <Text size="sm">An admission request was created for the admission desk.</Text>}
        {d.opdReferralId && <Text size="sm">An OPD referral was created: the front office starts the visit.</Text>}
        {d.lama && (
          <Text size="sm">
            LAMA form signed by {d.lama.signedByName} ({lamaRelationWords(d.lama.signedByRelation)}), witness {d.lama.witness?.fullName}
          </Text>
        )}
        {d.death && (
          <Text size="sm">
            Died {formatInstant(d.death.deathAt)}: {d.death.deathCause}
            {d.death.broughtDead ? " (brought dead)" : ""}
          </Text>
        )}
        {d.referredOut && (
          <Text size="sm">
            Referred to {d.referredOut.referredTo} by {transportWords(d.referredOut.transport).toLowerCase()}
          </Text>
        )}
      </SimpleGrid>
      <Text size="xs" c="dimmed">
        A disposition cannot be changed once it is recorded.
      </Text>
    </Stack>
  );
}

function DispositionForm({ kase: c }) {
  const dispose = useDisposition(c.encounterId);
  const keyRef = useRef(newAttemptKey());
  const [form, setForm] = useState({ ...EMPTY_DISPOSITION });
  const [errors, setErrors] = useState({});
  const [confirm, setConfirm] = useState(null); // the body waiting for the doctor's "Record"
  const needsDepartments = form.kind === "ADMIT" || form.kind === "OPD";
  const departments = useEdOptions({ enabled: form.kind === "ADMIT" || form.kind === "OPD" });
  const doctors = useDepartmentDoctors(needsDepartments && form.departmentId ? form.departmentId : null).data?.doctors ?? [];
  // The witness is any serving member of staff (doctors and nurses), from GET /ed/witnesses.
  const witnesses = useWitnesses({ enabled: form.kind === "LAMA" }).data?.staff ?? [];

  const change = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors({});
    keyRef.current = newAttemptKey(); // a different disposition is a different attempt
    dispose.reset();
  };

  function ask() {
    if (dispose.isPending) return;
    const { body, errors: found } = checkDisposition(form, { version: c.version, arrivedAt: c.arrivedAt });
    setErrors(found ?? {});
    if (body) {
      dispose.reset();
      setConfirm(body);
    }
  }
  function send(body) {
    dispose.mutate({ body, idempotencyKey: keyRef.current }, { onSuccess: () => setConfirm(null) });
  }

  const err = dispose.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const serverErrors = err?.code === PROBLEM.VALIDATION_FAILED ? serverDispositionErrors(err.errors) : {};
  const shown = (f) => errors[f] ?? serverErrors[f];
  const refusal = err && !uncertain && !(err.code === PROBLEM.VALIDATION_FAILED && Object.keys(serverErrors).length > 0) ? err : null;
  const signedNeeded = !c.noteSigned;
  const pending = dispose.isPending;

  return (
    <Stack gap="sm">
      {!c.doctor && (
        <Alert color="yellow" role="status">
          A doctor must take the case before it has a disposition.
        </Alert>
      )}
      {c.doctor && signedNeeded && (
        <Alert color="yellow" role="status">
          Sign the consultation note before recording the disposition.
        </Alert>
      )}
      <Radio.Group label="Disposition" name="kind" withAsterisk value={form.kind} error={shown("kind")} onChange={(kind) => change(withKind(form, kind))}>
        <SimpleGrid cols={{ base: 1, sm: 2 }} mt={4} spacing={6}>
          {DISPOSITION_KINDS.map((k) => (
            <Radio key={k} value={k} label={dispositionWords(k)} description={KIND_HELP[k]} disabled={pending} />
          ))}
        </SimpleGrid>
      </Radio.Group>

      {form.kind && (
        <Textarea
          label={form.kind === "OPD" ? "Reason for the referral" : "Reason"}
          name="reason"
          withAsterisk
          minRows={2}
          autosize
          maxLength={500}
          value={form.reason}
          error={shown("reason")}
          disabled={pending}
          onChange={(e) => change({ reason: e.currentTarget.value })}
        />
      )}

      {(form.kind === "ADMIT" || form.kind === "OPD") && (
        <>
          <NativeSelect
            label={form.kind === "OPD" ? "Refer to department" : "Admit under department"}
            name="departmentId"
            withAsterisk
            data={[...CHOOSE(), ...(departments.data?.departments ?? []).map((d) => ({ value: d.id, label: d.name }))]}
            value={form.departmentId}
            error={shown("departmentId")}
            disabled={pending}
            onChange={(e) => change(withDepartment(form, e.currentTarget.value))}
          />
          {form.kind === "OPD" && (
            <NativeSelect
              label="Doctor (optional)"
              name="doctorStaffId"
              data={[...CHOOSE("Any doctor of the department"), ...doctors.map((d) => ({ value: d.staffId, label: d.fullName }))]}
              value={form.doctorStaffId}
              error={shown("doctorStaffId")}
              disabled={pending || !form.departmentId}
              onChange={(e) => change({ doctorStaffId: e.currentTarget.value })}
            />
          )}
        </>
      )}

      {form.kind === "ADMIT" && (
        <>
          <NativeSelect
            label="Consultant"
            name="consultantStaffId"
            withAsterisk
            data={[...CHOOSE(form.departmentId ? "Choose one" : "Choose the department first"), ...doctors.map((d) => ({ value: d.staffId, label: d.fullName }))]}
            value={form.consultantStaffId}
            error={shown("consultantStaffId")}
            disabled={pending || !form.departmentId}
            onChange={(e) => change({ consultantStaffId: e.currentTarget.value })}
          />
          <NativeSelect
            label="Ward type"
            name="wardType"
            withAsterisk
            data={[...CHOOSE(), ...Object.entries(WARD_TYPE_WORDS).map(([value, label]) => ({ value, label }))]}
            value={form.wardType}
            error={shown("wardType")}
            disabled={pending}
            onChange={(e) => change({ wardType: e.currentTarget.value })}
          />
          <Radio.Group label="Urgency" name="urgency" withAsterisk value={form.urgency} error={shown("urgency")} onChange={(urgency) => change({ urgency })}>
            <Group mt={4}>
              {Object.entries(URGENCY_WORDS).map(([value, label]) => (
                <Radio key={value} value={value} label={label} disabled={pending} />
              ))}
            </Group>
          </Radio.Group>
          <DiagnosisField
            form={form}
            error={shown("diagnosis")}
            disabled={pending}
            onPick={(item) => change(item ? { diagnosisCode: item.code, diagnosisTitle: item.title ?? "", diagnosisText: "" } : { diagnosisCode: "", diagnosisTitle: "" })}
            onText={(text) => change({ diagnosisText: text })}
          />
          <Textarea label="Note for the admission desk (optional)" name="note" minRows={2} autosize maxLength={DIAGNOSIS_TEXT_MAX} value={form.note} error={shown("note")} disabled={pending} onChange={(e) => change({ note: e.currentTarget.value })} />
        </>
      )}

      {form.kind === "LAMA" && (
        <>
          <Alert color="gray" role="note" title="Before the patient leaves">
            Age {c.patient.ageText || "not known"}. Dues: <Money paise={c.dues.duesPaise} /> ({duesWords(c.dues.status)}). The dues are recorded with the disposition.
          </Alert>
          <TextInput label="Form signed by" name="signedByName" withAsterisk autoComplete="off" value={form.signedByName} error={shown("signedByName")} disabled={pending} onChange={(e) => change({ signedByName: e.currentTarget.value })} />
          <NativeSelect label="Who signed" name="signedByRelation" withAsterisk data={[...CHOOSE(), ...LAMA_RELATION_OPTIONS]} value={form.signedByRelation} error={shown("signedByRelation")} disabled={pending} onChange={(e) => change({ signedByRelation: e.currentTarget.value })} />
          <NativeSelect
            label="Witness"
            name="witnessStaffId"
            withAsterisk
            description="A member of staff"
            data={[...CHOOSE(), ...witnesses.map((d) => ({ value: d.staffId, label: d.fullName }))]}
            value={form.witnessStaffId}
            error={shown("witnessStaffId")}
            disabled={pending}
            onChange={(e) => change({ witnessStaffId: e.currentTarget.value })}
          />
        </>
      )}

      {form.kind === "DEATH" && (
        <>
          <Alert color="gray" role="note" title="Before recording the death">
            Age {c.patient.ageText || "not known"}. Dues: <Money paise={c.dues.duesPaise} /> ({duesWords(c.dues.status)}). The dues are recorded with the disposition.
          </Alert>
          <TextInput type="datetime-local" label="Time of death" name="deathAtText" withAsterisk value={form.deathAtText} error={shown("deathAtText")} disabled={pending} onChange={(e) => change({ deathAtText: e.currentTarget.value })} />
          <Textarea label="Cause of death" name="deathCause" withAsterisk minRows={2} autosize maxLength={300} value={form.deathCause} error={shown("deathCause")} disabled={pending} onChange={(e) => change({ deathCause: e.currentTarget.value })} />
          <Radio.Group label="Brought dead?" name="broughtDead" withAsterisk value={form.broughtDead} error={shown("broughtDead")} onChange={(broughtDead) => change({ broughtDead })}>
            <Group mt={4}>
              <Radio value="yes" label="Yes" disabled={pending} />
              <Radio value="no" label="No" disabled={pending} />
            </Group>
          </Radio.Group>
        </>
      )}

      {form.kind === "REFERRED_OUT" && (
        <>
          <TextInput label="Referred to" name="referredTo" withAsterisk autoComplete="off" maxLength={200} value={form.referredTo} error={shown("referredTo")} disabled={pending} onChange={(e) => change({ referredTo: e.currentTarget.value })} />
          <NativeSelect label="Transport" name="transport" withAsterisk data={[...CHOOSE(), ...TRANSPORT_OPTIONS]} value={form.transport} error={shown("transport")} disabled={pending} onChange={(e) => change({ transport: e.currentTarget.value })} />
        </>
      )}

      {errors.form && (
        <Alert color="red" role="alert">
          {errors.form}
        </Alert>
      )}
      {refusal && !confirm && (
        <Alert color="red" role="alert">
          {edRefusalText(refusal)}
        </Alert>
      )}
      <Group justify="flex-end">
        <Button disabled={!form.kind || !c.doctor || signedNeeded} onClick={ask}>
          Record disposition
        </Button>
      </Group>

      <ConfirmDialog
        opened={confirm !== null}
        title="Record this disposition?"
        confirmLabel="Record"
        cancelLabel="Go back"
        pending={pending}
        error={confirm && err ? (uncertain ? "The answer did not arrive. Select Record again: it will not be recorded twice." : edRefusalText(err)) : null}
        onConfirm={() => confirm && send(confirm)}
        onCancel={() => {
          if (!pending) setConfirm(null);
        }}
      >
        <Text size="sm">
          {confirm ? `${dispositionWords(confirm.kind)}. ` : ""}A disposition cannot be changed once it is recorded. The nurse records the hand-over next.
        </Text>
      </ConfirmDialog>
    </Stack>
  );
}

/** canRecord: the user may record dispositions (ed.disposition.record) and the case is open. */
export function DispositionCard({ kase: c, canRecord }) {
  if (!c.disposition && !canRecord) return null;
  return (
    <Card withBorder aria-label="Disposition">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Disposition
        </Title>
        {c.disposition ? <DispositionSummary d={c.disposition} /> : <DispositionForm kase={c} />}
      </Stack>
    </Card>
  );
}
