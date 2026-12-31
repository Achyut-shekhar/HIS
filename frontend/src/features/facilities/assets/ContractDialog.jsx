// Add contract (POST /facilities/assets/:id/contracts, Idempotency-Key) and Edit contract (PATCH /facilities/contracts/:id, with the version shown): the kind,
// the vendor (picked from the stores vendor master, or its name written), the contract number, the dates and a note. Only what changed is sent on an edit.
import { useState } from "react";
import { NativeSelect, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { createContractRequest, updateContractRequest } from "@his/shared/contracts/facilities";
import { CONTRACT_KINDS } from "@his/shared/facilities-rules";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { contractKindWords, facilitiesRefusalText } from "../words.js";
import { useCreateContract, useUpdateContract, useVendorSearch } from "./assets.queries.js";

/** asset: the asset; contract: null to add one, or the Contract to correct. */
export function ContractDialog({ asset, contract = null, opened, onClose }) {
  const editing = contract !== null;
  const create = useCreateContract();
  const update = useUpdateContract();
  const mutation = editing ? update : create;
  const attempt = useAttemptKey();
  const [kind, setKind] = useState(contract?.kind ?? "AMC");
  const [vendorId, setVendorId] = useState(contract?.vendor.id ?? "");
  const [vendorName, setVendorName] = useState(contract?.vendor.name ?? "");
  const [search, setSearch] = useState("");
  const [number, setNumber] = useState(contract?.contractNumber ?? "");
  const [startsOn, setStartsOn] = useState(contract?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(contract?.endsOn ?? "");
  const [notes, setNotes] = useState(contract?.notes ?? "");
  const [problem, setProblem] = useState(null);
  const vendors = useVendorSearch(search, opened);

  function close() {
    if (mutation.isPending) return;
    mutation.reset();
    setProblem(null);
    onClose();
  }
  function confirm() {
    mutation.reset();
    const now = {
      kind,
      vendorId: vendorId === "" ? null : vendorId,
      vendorName: vendorId === "" ? (vendorName.trim() === "" ? null : vendorName.trim()) : null,
      contractNumber: number.trim() === "" ? null : number.trim(),
      startsOn,
      endsOn,
      notes: notes.trim() === "" ? null : notes.trim(),
    };
    let parsed;
    if (editing) {
      const before = { kind: contract.kind, vendorId: contract.vendor.id, vendorName: contract.vendor.id ? null : contract.vendor.name, contractNumber: contract.contractNumber, startsOn: contract.startsOn, endsOn: contract.endsOn, notes: contract.notes };
      const changes = Object.fromEntries(Object.keys(now).filter((k) => now[k] !== before[k]).map((k) => [k, now[k]]));
      parsed = updateContractRequest.safeParse({ version: contract.version, ...changes });
    } else {
      parsed = createContractRequest.safeParse(now);
    }
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the form");
      return;
    }
    setProblem(null);
    mutation.mutate(editing ? { id: contract.id, body: parsed.data } : { id: asset.id, body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, {
      onSuccess: () => {
        attempt.renew();
        mutation.reset();
        onClose();
      },
    });
  }

  const pending = mutation.isPending;
  const found = vendors.data?.vendors ?? [];
  const vendorChoices = [
    { value: "", label: vendorId === "" ? "Not from the list (write the name below)" : `${vendorName} (chosen)` },
    ...found.filter((v) => v.id !== vendorId).map((v) => ({ value: v.id, label: v.name })),
  ];
  return (
    <ConfirmDialog
      opened={opened}
      title={editing ? "Edit contract" : "Add contract"}
      confirmLabel={editing ? "Save changes" : "Add contract"}
      pending={pending}
      error={problem ?? (mutation.isError ? facilitiesRefusalText(mutation.error) : null)}
      onConfirm={confirm}
      onCancel={close}
    >
      <Stack gap="sm">
        <Text size="sm">
          {asset.code} {asset.name}
        </Text>
        <NativeSelect label="Kind" data={CONTRACT_KINDS.map((k) => ({ value: k, label: contractKindWords(k) }))} value={kind} onChange={(e) => setKind(e.currentTarget.value)} disabled={pending} />
        <TextInput label="Find the vendor" description="Type at least 2 letters of the vendor's name" value={search} onChange={(e) => setSearch(e.currentTarget.value)} maxLength={80} disabled={pending} />
        <NativeSelect
          label="Vendor"
          data={vendorChoices}
          value={vendorId}
          onChange={(e) => {
            const id = e.currentTarget.value;
            setVendorId(id);
            if (id !== "") setVendorName(found.find((v) => v.id === id)?.name ?? vendorName);
          }}
          disabled={pending}
        />
        {vendorId === "" && <TextInput label="Vendor name" maxLength={120} value={vendorName} onChange={(e) => setVendorName(e.currentTarget.value)} disabled={pending} />}
        <TextInput label="Contract number" maxLength={60} value={number} onChange={(e) => setNumber(e.currentTarget.value)} disabled={pending} />
        <TextInput type="date" label="Starts on" withAsterisk value={startsOn} onChange={(e) => setStartsOn(e.currentTarget.value)} disabled={pending} />
        <TextInput type="date" label="Ends on" withAsterisk value={endsOn} onChange={(e) => setEndsOn(e.currentTarget.value)} disabled={pending} />
        <Textarea label="Notes" maxLength={500} autosize minRows={2} value={notes} onChange={(e) => setNotes(e.currentTarget.value)} disabled={pending} />
      </Stack>
    </ConfirmDialog>
  );
}
