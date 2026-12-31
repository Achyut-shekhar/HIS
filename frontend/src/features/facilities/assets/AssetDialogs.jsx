// The dialogs of the asset page (slice 32, assets builder): Edit (only what changed is sent, with the version shown), Move (a unit or place change needs a
// reason), Retire (with a reason; refused while a breakdown is open), and Link radiology machine. Each checks with the shared schema first; the server decides.
import { useState } from "react";
import { NativeSelect, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { linkMachineRequest, retireAssetRequest, updateAssetRequest } from "@his/shared/contracts/facilities";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { facilitiesRefusalText } from "../words.js";
import { useFacilityLookups, useLinkMachine, useMachineOptions, useRetireAsset, useUpdateAsset } from "./assets.queries.js";
import { AssetFields, bodyOf, unitOptions, valuesOf } from "./parts.jsx";

/** Runs a write once the schema accepts the body; shows the schema's first message, or the server's refusal in words. */
function useSubmit(mutation, onDone) {
  const [problem, setProblem] = useState(null);
  return {
    problem: problem ?? (mutation.isError ? facilitiesRefusalText(mutation.error) : null),
    reset: () => {
      mutation.reset();
      setProblem(null);
    },
    send(parsed, variables) {
      mutation.reset();
      if (!parsed.success) {
        setProblem(parsed.error.issues[0]?.message ?? "Check the form");
        return;
      }
      setProblem(null);
      mutation.mutate({ ...variables, body: parsed.data }, { onSuccess: onDone });
    },
  };
}

export function EditAssetDialog({ asset, opened, onClose }) {
  const update = useUpdateAsset();
  const initial = valuesOf(asset);
  const [values, setValues] = useState(initial);
  const [reason, setReason] = useState("");
  const submit = useSubmit(update, onClose);
  const close = () => {
    if (update.isPending) return;
    submit.reset();
    onClose();
  };
  function confirm() {
    const now = bodyOf(values);
    const before = bodyOf(initial);
    const changes = Object.fromEntries(Object.keys(now).filter((k) => now[k] !== before[k]).map((k) => [k, now[k]]));
    submit.send(updateAssetRequest.safeParse({ version: asset.version, ...changes, reason: reason.trim() === "" ? null : reason.trim() }), { id: asset.id });
  }
  return (
    <ConfirmDialog opened={opened} title="Edit asset" confirmLabel="Save changes" pending={update.isPending} error={submit.problem} onConfirm={confirm} onCancel={close}>
      <Stack gap="sm">
        <AssetFields values={values} set={(name, v) => setValues((x) => ({ ...x, [name]: v }))} kind={asset.kind} disabled={update.isPending} />
        <Textarea label="Reason for the change" description="Kept with the change in the record" maxLength={500} autosize minRows={2} value={reason} onChange={(e) => setReason(e.currentTarget.value)} disabled={update.isPending} />
      </Stack>
    </ConfirmDialog>
  );
}

export function MoveAssetDialog({ asset, opened, onClose }) {
  const lookups = useFacilityLookups();
  const update = useUpdateAsset();
  const [unitId, setUnitId] = useState(asset.unit.id);
  const [place, setPlace] = useState(asset.place);
  const [reason, setReason] = useState("");
  const submit = useSubmit(update, onClose);
  const close = () => {
    if (update.isPending) return;
    submit.reset();
    onClose();
  };
  function confirm() {
    const changes = {};
    if (unitId !== asset.unit.id) changes.unitId = unitId;
    if (place.trim() !== asset.place) changes.place = place.trim();
    submit.send(updateAssetRequest.safeParse({ version: asset.version, ...changes, reason: reason.trim() }), { id: asset.id });
  }
  return (
    <ConfirmDialog opened={opened} title="Move asset" confirmLabel="Move asset" pending={update.isPending} error={submit.problem} onConfirm={confirm} onCancel={close}>
      <Stack gap="sm">
        <NativeSelect label="Unit" data={unitOptions(lookups.data?.units)} value={unitId} onChange={(e) => setUnitId(e.currentTarget.value)} disabled={update.isPending} />
        <TextInput label="Exact place" description="Do not write patient names." maxLength={120} value={place} onChange={(e) => setPlace(e.currentTarget.value)} disabled={update.isPending} />
        <Textarea label="Why it moves" withAsterisk maxLength={500} autosize minRows={2} value={reason} onChange={(e) => setReason(e.currentTarget.value)} disabled={update.isPending} />
      </Stack>
    </ConfirmDialog>
  );
}

export function RetireAssetDialog({ asset, opened, onClose }) {
  const retire = useRetireAsset();
  const [reason, setReason] = useState("");
  const submit = useSubmit(retire, onClose);
  const close = () => {
    if (retire.isPending) return;
    submit.reset();
    onClose();
  };
  return (
    <ConfirmDialog
      opened={opened}
      title="Retire asset"
      confirmLabel="Retire asset"
      tone="danger"
      pending={retire.isPending}
      error={submit.problem}
      onConfirm={() => submit.send(retireAssetRequest.safeParse({ version: asset.version, reason: reason.trim() }), { id: asset.id })}
      onCancel={close}
    >
      <Stack gap="sm">
        <Text size="sm">
          {asset.code} {asset.name} will be retired. Nothing new can be recorded for it afterwards. It cannot be retired while a breakdown is open.
        </Text>
        <Textarea label="Why it is retired" withAsterisk maxLength={500} autosize minRows={2} value={reason} onChange={(e) => setReason(e.currentTarget.value)} disabled={retire.isPending} />
      </Stack>
    </ConfirmDialog>
  );
}

export function LinkMachineDialog({ asset, opened, onClose }) {
  const options = useMachineOptions(asset.id, opened);
  const link = useLinkMachine();
  const [machineId, setMachineId] = useState(asset.radiologyMachine?.id ?? "");
  const submit = useSubmit(link, onClose);
  const close = () => {
    if (link.isPending) return;
    submit.reset();
    onClose();
  };
  const machines = options.data?.machines ?? [];
  const choices = [
    { value: "", label: asset.radiologyMachine ? "No machine (unlink)" : "Choose the machine" },
    ...machines.map((m) => ({ value: m.id, label: `${m.code} ${m.name} (${m.modality})${m.linkedAssetCode && m.linkedAssetCode !== asset.code ? `, linked to ${m.linkedAssetCode}` : ""}` })),
  ];
  return (
    <ConfirmDialog
      opened={opened}
      title="Link radiology machine"
      confirmLabel={machineId === "" ? "Unlink machine" : "Link machine"}
      pending={link.isPending}
      error={submit.problem ?? (options.isError ? facilitiesRefusalText(options.error) : null)}
      onConfirm={() => submit.send(linkMachineRequest.safeParse({ machineId: machineId === "" ? null : machineId }), { id: asset.id })}
      onCancel={close}
    >
      <Stack gap="sm">
        <Text size="sm">While this asset has an open breakdown, the machine it is linked to takes no new bookings. One machine belongs to one asset.</Text>
        <NativeSelect label="Imaging machine" data={choices} value={machineId} onChange={(e) => setMachineId(e.currentTarget.value)} disabled={link.isPending || options.isPending} />
      </Stack>
    </ConfirmDialog>
  );
}
