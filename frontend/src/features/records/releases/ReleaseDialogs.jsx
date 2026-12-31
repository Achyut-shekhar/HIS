// The steps on a request: Cancel (before the decision), Record release (the copies were given) and Details (everything the log holds about it).
// The time of release, the one who released and the approver are the server's. For a release in person the receiver's ID kind and last 4 characters
// are typed and checked by the server against the request's ID proof. The ID is never kept in full.
import { useState } from "react";
import { Badge, Group, NativeSelect, Paper, Stack, Text, TextInput, Textarea, Modal, Title } from "@mantine/core";
import {
  CANCEL_REASON_MIN,
  DOCUMENT_KIND_LABELS,
  ID_PROOF_TYPES,
  LEGAL_BASIS_LABELS,
  RELEASE_MAX_COPIES,
  RELEASE_MODES,
  RELEASE_MODE_LABELS,
  RELEASE_STATUS_LABELS,
  REQUESTER_KIND_LABELS,
  BASIS_EVIDENCE,
  cancelReleaseRequest,
  recordReleaseRequest,
} from "@his/shared/contracts/records";
import { ID_PROOF_TYPE_LABELS } from "@his/shared/stay-end-rules";
import { formatUhid } from "@his/shared/uhid";
import { fieldErrors } from "../../../shared/errors.js";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { FormModal, Fact, stayLabel } from "./bits.jsx";
import { useCancelRelease, useRecordRelease } from "./releases.queries.js";

const issuesOf = (error) => Object.fromEntries(error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]).reverse());

export function CancelDialog({ release, onClose }) {
  const cancel = useCancelRelease(release.id);
  const [reason, setReason] = useState("");
  const [client, setClient] = useState({});
  const errors = { ...(cancel.error?.code === "validation_failed" ? fieldErrors(cancel.error) : {}), ...client };
  function submit() {
    cancel.reset();
    const parsed = cancelReleaseRequest.safeParse({ reason: reason.trim(), version: release.version });
    setClient(parsed.success ? {} : issuesOf(parsed.error));
    if (parsed.success) cancel.mutate({ body: parsed.data }, { onSuccess: onClose });
  }
  return (
    <FormModal title="Cancel request" size="md" onClose={onClose} onSubmit={submit} pending={cancel.isPending} error={cancel.error?.code === "validation_failed" ? null : cancel.error} submitLabel="Cancel the request">
      <Text size="sm">
        Request {release.number} for {release.patient.fullName} will be closed. Nothing is released.
      </Text>
      <Textarea label="Reason" withAsterisk description={`At least ${CANCEL_REASON_MIN} characters`} maxLength={300} autosize minRows={2} value={reason} error={errors.reason} onChange={(e) => setReason(e.currentTarget.value)} />
    </FormModal>
  );
}

export function RecordReleaseDialog({ release, onClose }) {
  const record = useRecordRelease(release.id);
  const [f, setF] = useState({ mode: "", copies: "", receivedBy: release.requesterName, idType: release.idProof?.type ?? "", idLast4: "" });
  const [client, setClient] = useState({});
  const set = (patch) => setF((s) => ({ ...s, ...patch }));
  const errors = { ...(record.error?.code === "validation_failed" ? fieldErrors(record.error) : {}), ...client };
  const inPerson = f.mode === "IN_PERSON";
  function submit() {
    record.reset();
    const copies = /^[0-9]+$/.test(f.copies.trim()) ? Number(f.copies.trim()) : f.copies;
    const raw = {
      mode: f.mode,
      copies,
      receivedBy: f.receivedBy.trim(),
      receivedIdProof: inPerson ? { type: f.idType, last4: f.idLast4.trim() } : null,
      version: release.version,
    };
    const parsed = recordReleaseRequest.safeParse(raw);
    const issues = parsed.success ? {} : Object.fromEntries(parsed.error.issues.map((i) => [i.path[0] === "receivedIdProof" ? (i.path[1] === "last4" ? "idLast4" : "idType") : String(i.path[0] ?? "form"), i.message]).reverse());
    setClient(issues);
    if (parsed.success) record.mutate({ body: parsed.data }, { onSuccess: onClose });
  }
  return (
    <FormModal title="Record release" size="md" onClose={onClose} onSubmit={submit} pending={record.isPending} error={record.error?.code === "validation_failed" ? null : record.error}>
      <Text size="sm">
        Request {release.number} was approved. Record that the copies were given for {release.patient.fullName}.
      </Text>
      <NativeSelect
        label="How the copies were given"
        withAsterisk
        value={f.mode}
        error={errors.mode}
        data={[{ value: "", label: "Choose" }, ...RELEASE_MODES.map((m) => ({ value: m, label: RELEASE_MODE_LABELS[m] }))]}
        onChange={(e) => set({ mode: e.currentTarget.value })}
      />
      <TextInput label="Number of pages or copies" withAsterisk inputMode="numeric" description={`1 to ${RELEASE_MAX_COPIES}`} value={f.copies} error={errors.copies} onChange={(e) => set({ copies: e.currentTarget.value })} />
      <TextInput label="Received by" withAsterisk maxLength={100} autoComplete="off" value={f.receivedBy} error={errors.receivedBy} onChange={(e) => set({ receivedBy: e.currentTarget.value })} />
      {inPerson && (
        <Group grow align="flex-start">
          <NativeSelect
            label="ID shown (kind)"
            withAsterisk
            value={f.idType}
            error={errors.idType}
            data={[{ value: "", label: "Choose" }, ...ID_PROOF_TYPES.map((t) => ({ value: t, label: ID_PROOF_TYPE_LABELS[t] }))]}
            onChange={(e) => set({ idType: e.currentTarget.value })}
          />
          <TextInput label="Last 4 characters of the ID" withAsterisk maxLength={4} autoComplete="off" value={f.idLast4} error={errors.idLast4} onChange={(e) => set({ idLast4: e.currentTarget.value })} />
        </Group>
      )}
    </FormModal>
  );
}

/** Everything about one request, read from the log row (no further call). A medico-legal stay shows the flag only. */
export function DetailsDialog({ release: r, onClose }) {
  const evidence = BASIS_EVIDENCE[r.legalBasis] ?? {};
  return (
    <Modal opened centered size="lg" onClose={onClose} title={<Title order={4} component="span">Request {r.number}</Title>}>
      <Stack gap="sm" aria-label={`Details of request ${r.number}`}>
        <Group gap="xs">
          <Badge variant="light">{RELEASE_STATUS_LABELS[r.status]}</Badge>
          {r.needsMs && (
            <Badge color="gray" variant="light">
              Medical superintendent decides
            </Badge>
          )}
        </Group>
        <Fact label="Patient">
          {r.patient.fullName}, UHID {formatUhid(r.patient.uhid)}
        </Fact>
        <Fact label="Asked by">
          {r.requesterName} ({REQUESTER_KIND_LABELS[r.requesterKind]}
          {r.relation ? `, ${r.relation}` : ""})
        </Fact>
        {r.idProof && (
          <Fact label="ID shown">
            {ID_PROOF_TYPE_LABELS[r.idProof.type]}, last 4 characters {r.idProof.last4}
          </Fact>
        )}
        <Fact label="What the copies are for">{r.purpose}</Fact>
        <Fact label="Basis">
          {LEGAL_BASIS_LABELS[r.legalBasis]}
          {Object.entries(evidence).map(([k, label]) => {
            const v = r.evidence?.[k];
            return v ? (
              <Text key={k} size="xs" c="dimmed">
                {label}: {k === "date" ? formatDay(v) : v}
              </Text>
            ) : null;
          })}
        </Fact>
        <Stack gap={6}>
          <Text size="xs" c="dimmed">
            Stays and documents
          </Text>
          {r.items.map((s) => (
            <Paper key={s.admissionId} withBorder p="xs">
              <Text size="sm">{stayLabel(s)}</Text>
              {s.medicoLegal ? (
                <Badge color="gray" variant="light">
                  Medico-legal
                </Badge>
              ) : (
                <Text size="xs" c="dimmed">
                  {s.documents.map((d) => DOCUMENT_KIND_LABELS[d]).join(", ")}
                </Text>
              )}
            </Paper>
          ))}
        </Stack>
        <Fact label="Requested">
          {formatInstant(r.requestedAt)} by {r.requestedBy.fullName}
        </Fact>
        {r.decision && (
          <Fact label={r.decision.status === "APPROVED" ? "Approved" : "Refused"}>
            {formatInstant(r.decision.at)} by {r.decision.by.fullName}
            {r.decision.note ? `. ${r.decision.note}` : ""}
          </Fact>
        )}
        {r.cancelled && (
          <Fact label="Cancelled">
            {formatInstant(r.cancelled.at)} by {r.cancelled.by.fullName}. {r.cancelled.reason}
          </Fact>
        )}
        {r.released && (
          <Fact label="Released">
            {formatInstant(r.released.at)} by {r.released.by.fullName}: {RELEASE_MODE_LABELS[r.released.mode]}, {r.released.copies} {r.released.copies === 1 ? "copy" : "copies"}, received by {r.released.receivedBy}
            {r.released.receivedIdProof ? ` (${ID_PROOF_TYPE_LABELS[r.released.receivedIdProof.type]}, last 4 characters ${r.released.receivedIdProof.last4})` : ""}
          </Fact>
        )}
      </Stack>
    </Modal>
  );
}
