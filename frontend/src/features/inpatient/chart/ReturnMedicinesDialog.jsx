// Return medicines (slice 20, Pharmacy 9, the nurse's side): unused medicine goes back to the pharmacy. The nurse scans the
// medicine label (or picks it from this patient's labels), says how many units and why. The return then waits for the
// pharmacist's check; the credit to the patient's account is done by billing, and no money is shown here.
import { useState } from "react";
import { NativeSelect, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { MED_NOTE_MAX, RETURN_REASONS, RETURN_REASON_LABELS, medicationReturnRequest } from "@his/shared/contracts/medication";
import { PROBLEM } from "@his/shared/problems";
import { ConfirmDialog } from "../../../shared/ConfirmDialog.jsx";
import { drugTitle } from "../../opd/index.js";
import { useAttemptKey } from "../attempt.js";
import { medicationRefusalText } from "../words.js";
import { useReturnMedicines } from "./medication-charting.queries.js";

/** The labels of this admission that can still go back: not cancelled, with units left, on orders the nurse may return. */
export function returnableLines(orders) {
  return orders
    .filter((o) => o.youCan?.return)
    .flatMap((o) => (o.supply?.lines ?? []).filter((l) => !l.cancelled && l.unitsLeft > 0).map((l) => ({ ...l, order: o })));
}

export function ReturnMedicinesDialog({ admissionId, orders, onClose }) {
  const send = useReturnMedicines(admissionId);
  const attempt = useAttemptKey();
  const lines = returnableLines(orders);
  const [scanned, setScanned] = useState("");
  const [lineId, setLineId] = useState("");
  const [units, setUnits] = useState("");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  const picked = lines.find((l) => l.lineId === lineId);

  function confirm() {
    send.reset();
    const useScan = scanned.trim() !== "";
    const noLabel = !useScan && !lineId;
    const n = units.trim() === "" ? undefined : /^\d{1,4}$/.test(units.trim()) ? Number(units.trim()) : Number.NaN;
    const parsed = medicationReturnRequest.safeParse({
      lineId: useScan ? null : lineId || null,
      labelCode: useScan ? scanned.trim() : null,
      units: n,
      reason: reason || undefined,
      note: note.trim() || null,
    });
    if (!parsed.success) {
      const out = {};
      for (const i of parsed.error.issues) out[String(i.path[0] ?? "form")] ??= i.message;
      if (noLabel) out.labelCode = "Scan the label, or choose it from the list";
      setErrors(out);
      return;
    }
    setErrors({});
    send.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          onClose();
        },
      },
    );
  }

  const err = send.error;
  const refusal = !send.isError
    ? null
    : err.code === PROBLEM.RETURN_EXCEEDS_UNITS && Number.isInteger(err.problem?.unitsLeft)
      ? `More units than are left on this label (${err.problem.unitsLeft} left).`
      : medicationRefusalText(err);
  return (
    <ConfirmDialog
      opened
      title="Return medicines"
      confirmLabel="Return to the pharmacy"
      pending={send.isPending}
      error={refusal}
      onConfirm={confirm}
      onCancel={() => {
        if (!send.isPending) onClose();
      }}
    >
      <Stack gap="sm">
        <Text size="sm">Medicine that is no longer needed goes back to the pharmacy, which checks it and puts it back on the shelf or discards it.</Text>
        <TextInput
          label="Scan the medicine label"
          description="Scan the label, or type its code."
          autoComplete="off"
          data-autofocus
          value={scanned}
          error={errors.labelCode}
          disabled={send.isPending}
          onChange={(e) => setScanned(e.currentTarget.value)}
        />
        <NativeSelect
          label="Or choose the label"
          data={[{ value: "", label: lines.length ? "Choose a label" : "No label has units to return" }, ...lines.map((l) => ({ value: l.lineId, label: `${drugTitle(l.order.item)} · ${l.labelCode} · ${l.unitsLeft} left` }))]}
          value={lineId}
          disabled={send.isPending || scanned.trim() !== ""}
          onChange={(e) => setLineId(e.currentTarget.value)}
        />
        <TextInput
          label="Units to return"
          description={picked ? `Up to ${picked.unitsLeft} units are left on this label.` : undefined}
          withAsterisk
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          value={units}
          error={errors.units}
          disabled={send.isPending}
          onChange={(e) => setUnits(e.currentTarget.value)}
        />
        <NativeSelect
          label="Why is it returned?"
          withAsterisk
          data={[{ value: "", label: "Choose a reason" }, ...RETURN_REASONS.map((r) => ({ value: r, label: RETURN_REASON_LABELS[r] }))]}
          value={reason}
          error={errors.reason}
          disabled={send.isPending}
          onChange={(e) => setReason(e.currentTarget.value)}
        />
        <Textarea label="Note (optional)" autosize minRows={2} maxLength={MED_NOTE_MAX} value={note} error={errors.note} disabled={send.isPending} onChange={(e) => setNote(e.currentTarget.value)} />
      </Stack>
    </ConfirmDialog>
  );
}
