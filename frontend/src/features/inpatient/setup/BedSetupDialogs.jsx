// The six bed setup proposals as dialogs (W12). Each builds the change the shared schema defines and ProposeShell checks it
// before sending. Nothing changes until the medical superintendent approves.
import { useState } from "react";
import { NativeSelect, Text, TextInput, Textarea } from "@mantine/core";
import { BED_CLASSES, BED_CLASS_LABELS } from "@his/shared/inpatient-rules";
import { MAX_BEDS_PER_PROPOSAL, SETUP_UNIT_KINDS, SETUP_UNIT_KIND_LABELS, bedSetupRequest } from "@his/shared/contracts/inpatient-setup";
import { useProposeBedChange } from "./setup.queries.js";
import { ProposeShell } from "./ProposeShell.jsx";

const classOptions = (classes) => (classes?.length ? classes.map((c) => ({ value: c.code, label: c.name })) : BED_CLASSES.map((c) => ({ value: c, label: BED_CLASS_LABELS[c] })));

/** Split typed bed codes at commas, spaces and new lines; empty pieces are dropped. */
export const splitCodes = (text) => text.split(/[\s,;]+/).filter(Boolean);

/** kind: "WARD_CREATE" | "WARD_RENAME" | "WARD_SET_ACTIVE" | "BEDS_ADD" | "BED_CLASS_CHANGE" | "BED_SET_ACTIVE". `target`: the ward or bed. */
export function BedSetupDialog({ kind, target = null, ward = null, departments = [], classes = [], active = null, onClose, onDone }) {
  const mutation = useProposeBedChange();
  const common = { opened: true, schema: bedSetupRequest, mutation, onClose, onDone };
  const [code, setCode] = useState("");
  const [name, setName] = useState(target?.name ?? "");
  const [unitKind, setUnitKind] = useState("WARD");
  const [departmentId, setDepartmentId] = useState("");
  const [bedClass, setBedClass] = useState(target?.bedClass ?? classes[0]?.code ?? "GENERAL");
  const [codes, setCodes] = useState("");

  if (kind === "WARD_CREATE") {
    return (
      <ProposeShell {...common} title="Add a ward" intro="The medical superintendent approves a new ward before it exists. Add its beds afterwards." change={{ op: "WARD_CREATE", code, name, kind: unitKind, departmentId }}>
        <TextInput label="Ward code" description="2 to 32 letters, digits or hyphens, for example MW" withAsterisk value={code} onChange={(e) => setCode(e.currentTarget.value)} />
        <TextInput label="Ward name" withAsterisk value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <NativeSelect label="Kind" data={SETUP_UNIT_KINDS.map((k) => ({ value: k, label: SETUP_UNIT_KIND_LABELS[k] }))} value={unitKind} onChange={(e) => setUnitKind(e.currentTarget.value)} />
        <NativeSelect label="Department" withAsterisk data={[{ value: "", label: "Choose the department" }, ...departments.map((d) => ({ value: d.id, label: d.name }))]} value={departmentId} onChange={(e) => setDepartmentId(e.currentTarget.value)} />
      </ProposeShell>
    );
  }
  if (kind === "WARD_RENAME") {
    return (
      <ProposeShell {...common} title={`Rename ${target.name}`} change={{ op: "WARD_RENAME", unitId: target.id, name, baseVersion: target.version }}>
        <TextInput label="New ward name" withAsterisk value={name} onChange={(e) => setName(e.currentTarget.value)} />
      </ProposeShell>
    );
  }
  if (kind === "WARD_SET_ACTIVE") {
    return (
      <ProposeShell
        {...common}
        title={active ? `Reactivate ${target.name}?` : `Deactivate ${target.name}?`}
        confirmLabel={active ? "Ask to reactivate" : "Ask to deactivate"}
        intro={active ? "The ward comes back on the board once the change is approved." : "A deactivated ward leaves the board, the counts and allotment. It can be deactivated only when every bed in it is inactive."}
        change={{ op: "WARD_SET_ACTIVE", unitId: target.id, active: Boolean(active), baseVersion: target.version }}
      />
    );
  }
  if (kind === "BEDS_ADD") {
    return (
      <ProposeShell {...common} title={`Add beds to ${ward.name}`} intro={`Up to ${MAX_BEDS_PER_PROPOSAL} beds of one class in one proposal. A bed code is unique in the whole hospital.`} change={{ op: "BEDS_ADD", unitId: ward.id, bedClass, codes: splitCodes(codes) }}>
        <NativeSelect label="Bed class" data={classOptions(classes)} value={bedClass} onChange={(e) => setBedClass(e.currentTarget.value)} />
        <Textarea label="Bed codes" description="Separated by spaces, commas or new lines, for example MW-11 MW-12" withAsterisk minRows={2} autosize value={codes} onChange={(e) => setCodes(e.currentTarget.value)} />
        <Text size="xs" c="dimmed">
          {splitCodes(codes).length} bed codes typed
        </Text>
      </ProposeShell>
    );
  }
  if (kind === "BED_CLASS_CHANGE") {
    return (
      <ProposeShell
        {...common}
        title={`Change the class of bed ${target.code}`}
        intro="Only while the bed is vacant or blocked. A patient already in a bed keeps the class the stay started with."
        change={{ op: "BED_CLASS_CHANGE", bedId: target.id, bedClass, baseVersion: target.version }}
      >
        <NativeSelect label="New bed class" data={classOptions(classes)} value={bedClass} onChange={(e) => setBedClass(e.currentTarget.value)} />
      </ProposeShell>
    );
  }
  return (
    <ProposeShell
      {...common}
      title={active ? `Reactivate bed ${target.code}?` : `Deactivate bed ${target.code}?`}
      confirmLabel={active ? "Ask to reactivate" : "Ask to deactivate"}
      intro={active ? "The bed comes back on the board and can be allotted once the change is approved." : "A deactivated bed leaves the board, the counts and allotment. Only a vacant or blocked bed can be deactivated."}
      change={{ op: "BED_SET_ACTIVE", bedId: target.id, active: Boolean(active), baseVersion: target.version }}
    />
  );
}
