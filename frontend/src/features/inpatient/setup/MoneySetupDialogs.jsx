// The two room class proposals (W12): a class's display name and room service, and its deposit rule (minimum deposit and
// low-balance line). Amounts are typed in rupees and read into paise only by the shared money helper. Sending the values
// as they are is allowed: it asks the billing head to approve them as they are, which turns a provisional rule into an
// approved one. Nothing changes until the billing head approves.
import { useState } from "react";
import { NativeSelect, Text, TextInput } from "@mantine/core";
import { moneySetupRequest } from "@his/shared/contracts/inpatient-setup";
import { formatPaisePlain, rupeesToPaise } from "@his/shared/money";
import { RUPEE } from "../../../shared/rupees.js";
import { useProposeMoneyChange } from "./setup.queries.js";
import { ProposeShell } from "./ProposeShell.jsx";

/** Typed rupees as { paise } or { problem } (null when the box is empty). */
function readAmount(typed, label) {
  const text = typed.trim();
  if (text === "") return { problem: `Enter ${label} in rupees` };
  const read = rupeesToPaise(text);
  return read.ok ? { paise: read.paise } : { problem: read.message ?? `Enter ${label} in rupees` };
}

export function MoneySetupDialog({ kind, cls, services = [], onClose, onDone }) {
  const mutation = useProposeMoneyChange();
  const common = { opened: true, schema: moneySetupRequest, mutation, onClose, onDone };
  const [name, setName] = useState(cls.name);
  const [serviceId, setServiceId] = useState(cls.service?.id ?? "");
  const [minimum, setMinimum] = useState(cls.rule ? formatPaisePlain(cls.rule.minimumPaise) : "");
  const [low, setLow] = useState(cls.rule ? formatPaisePlain(cls.rule.lowBalancePaise) : "");

  if (kind === "CLASS_UPDATE") {
    const options = services.some((s) => s.id === serviceId) || !cls.service ? services : [cls.service, ...services];
    return (
      <ProposeShell {...common} title={`Change the class ${cls.name}`} intro="The room service is what the bed-day is charged as. It must be an active accommodation service; its price is set in the catalogue and tariffs." change={{ op: "CLASS_UPDATE", bedClass: cls.code, name, serviceId, baseVersion: cls.version }}>
        <TextInput label="Class name" withAsterisk value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <NativeSelect label="Room service" withAsterisk data={[{ value: "", label: "Choose the room service" }, ...options.map((s) => ({ value: s.id, label: `${s.name} (${s.code})` }))]} value={serviceId} onChange={(e) => setServiceId(e.currentTarget.value)} />
      </ProposeShell>
    );
  }
  const min = readAmount(minimum, "the minimum deposit");
  const lowRead = readAmount(low, "the low-balance line");
  const formProblem = min.problem ?? lowRead.problem ?? (cls.rule ? null : "This class has no deposit rule to change");
  const change = formProblem || !cls.rule ? null : { op: "DEPOSIT_RULE", bedClass: cls.code, minimumPaise: min.paise, lowBalancePaise: lowRead.paise, baseVersion: cls.rule.version };
  return (
    <ProposeShell {...common} title={`Deposit rule for ${cls.name}`} confirmLabel="Send for approval" formProblem={formProblem} change={change} intro="The values below are the current ones. Send them unchanged to ask for them to be approved as they are.">
      <TextInput label={`Minimum deposit (${RUPEE})`} description="Taken before a bed of this class is allotted" withAsterisk inputMode="decimal" value={minimum} onChange={(e) => setMinimum(e.currentTarget.value)} />
      <TextInput label={`Low-balance line (${RUPEE})`} description="The deposit balance below which the patient is flagged. It must be below the minimum." withAsterisk inputMode="decimal" value={low} onChange={(e) => setLow(e.currentTarget.value)} />
      {!cls.rule && <Text size="xs" c="dimmed">This class has no deposit rule yet, so none can be proposed here. Ask IT.</Text>}
    </ProposeShell>
  );
}
