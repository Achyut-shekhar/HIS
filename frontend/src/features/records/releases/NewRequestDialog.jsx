// New request (E9): find the patient, choose the ended stays and the documents asked for, then who is asking, on what basis and with which papers.
// The form checks what the shared schema and rules check (the same words the server uses); the server checks again and has the last word (whether the
// patient has died, a future date, the medico-legal rule, the ID against the request). The ID proof is its kind and its LAST 4 characters only: the full
// number is never typed. A stay marked Medico-legal is decided by the medical superintendent only. The Idempotency-Key is one per attempt.
import { useState } from "react";
import { Alert, Badge, Button, Checkbox, Group, Loader, NativeSelect, Paper, Stack, Text, TextInput, Textarea } from "@mantine/core";
import {
  BASIS_EVIDENCE,
  DOCUMENT_KIND_LABELS,
  EVIDENCE_KEYS,
  EVIDENCE_TEXT_MAX,
  LEGAL_BASIS_LABELS,
  RELATION_REQUESTERS,
  REQUESTER_KINDS,
  REQUESTER_KIND_LABELS,
  RELEASE_MAX_STAYS,
  createReleaseRequest,
  releaseBasisProblems,
  releaseNeedsMs,
  requesterBases,
  releasePatientSearchRequest,
  ID_PROOF_TYPES,
} from "@his/shared/contracts/records";
import { hospitalDate } from "@his/shared/dates";
import { ID_PROOF_TYPE_LABELS } from "@his/shared/stay-end-rules";
import { formatUhid } from "@his/shared/uhid";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { describeError, fieldErrors } from "../../../shared/errors.js";
import { FormModal, stayLabel } from "./bits.jsx";
import { useCreateRelease, useReleasePatientSearch } from "./releases.queries.js";

const EMPTY = Object.freeze({ requesterKind: "", requesterName: "", relation: "", idType: "", idLast4: "", purpose: "", legalBasis: "", reference: "", date: "", authority: "", officer: "" });

const orNull = (s) => (typeof s === "string" && s.trim() !== "" ? s.trim() : null);

/** The patient step: one box, one POST per Search (nothing typed goes in an address), a result is chosen with its button. */
function PatientStep({ onPick }) {
  const search = useReleasePatientSearch();
  const [text, setText] = useState("");
  const [refusal, setRefusal] = useState(null);
  const [rows, setRows] = useState(null);
  const [cursor, setCursor] = useState(null);

  function run(more = false) {
    if (search.isPending) return;
    const request = { text: text.trim(), ...(more && cursor ? { cursor } : {}) };
    const check = releasePatientSearchRequest.safeParse(request);
    if (!check.success) {
      setRefusal(check.error.issues[0]?.message ?? "Check what you typed");
      return;
    }
    setRefusal(null);
    search.mutate({ request: check.data }, { onSuccess: (a) => (setRows((old) => (more ? [...(old ?? []), ...a.rows] : a.rows)), setCursor(a.nextCursor)) });
  }

  return (
    <Stack gap="xs">
      <Group align="flex-end" wrap="nowrap">
        <TextInput
          label="Search for the patient"
          description="A UHID, a mobile number, an IP number or a name. Only patients with an ended stay are found."
          style={{ flex: 1 }}
          autoComplete="off"
          spellCheck={false}
          value={text}
          error={refusal}
          onChange={(e) => (setText(e.currentTarget.value), setRefusal(null))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              run();
            }
          }}
        />
        <Button onClick={() => run()} loading={search.isPending && !cursor}>
          Search
        </Button>
      </Group>
      {search.error && (
        <Alert color="red" role="alert">
          {describeError(search.error).message}
        </Alert>
      )}
      {rows && rows.length === 0 && (
        <Text size="sm" c="dimmed" role="status">
          No patient with an ended stay was found.
        </Text>
      )}
      {rows?.map((r) => (
        <Paper key={r.patient.id} withBorder p="xs">
          <Group justify="space-between">
            <Stack gap={0}>
              <Text fw={600}>
                {r.patient.fullName}
                {r.deceased && (
                  <Badge ml="xs" color="gray" variant="light">
                    Deceased
                  </Badge>
                )}
              </Text>
              <Text size="xs" c="dimmed">
                UHID {formatUhid(r.patient.uhid)}, {r.patient.ageText} {r.patient.sex}. {r.stays.length} ended {r.stays.length === 1 ? "stay" : "stays"}.
              </Text>
            </Stack>
            <Button size="xs" variant="default" aria-label={`Choose ${r.patient.fullName}`} onClick={() => onPick(r)}>
              Choose
            </Button>
          </Group>
        </Paper>
      ))}
      {cursor && (
        <Group>
          <Button variant="default" size="xs" loading={search.isPending} onClick={() => run(true)}>
            Show more
          </Button>
        </Group>
      )}
      {search.isPending && !rows && <Loader size="xs" />}
    </Stack>
  );
}

export function NewRequestDialog({ onClose, onDone }) {
  const create = useCreateRelease();
  const attempt = useAttemptKey();
  const [row, setRow] = useState(null);
  const [picked, setPicked] = useState({}); // admissionId -> [document kinds]
  const [f, setF] = useState(EMPTY);
  const [client, setClient] = useState({});
  const set = (patch) => setF((s) => ({ ...s, ...patch }));

  const deceased = row?.deceased === true;
  const stays = (row?.stays ?? []).filter((s) => s.documents.length > 0);
  const chosenStays = stays.filter((s) => picked[s.admissionId]);
  const anyMedicoLegal = chosenStays.some((s) => s.medicoLegal);
  const bases = f.requesterKind ? requesterBases(f.requesterKind, { patientDeceased: deceased }) : [];
  const needed = f.legalBasis ? (BASIS_EVIDENCE[f.legalBasis] ?? {}) : {};
  const needsMs = releaseNeedsMs({ anyMedicoLegal, legalBasis: f.legalBasis || null });
  const errors = { ...(create.error?.code === "validation_failed" ? fieldErrors(create.error) : {}), ...client };

  function toggleStay(stay, on) {
    setPicked((p) => {
      const next = { ...p };
      if (on) next[stay.admissionId] = [];
      else delete next[stay.admissionId];
      return next;
    });
  }
  function toggleDocument(stay, doc, on) {
    setPicked((p) => {
      const have = p[stay.admissionId] ?? [];
      return { ...p, [stay.admissionId]: on ? [...have, doc] : have.filter((d) => d !== doc) };
    });
  }

  function submit() {
    if (!row) return;
    create.reset();
    const problems = {};
    if (chosenStays.length === 0) problems.items = "Choose at least one stay";
    else if (chosenStays.some((s) => picked[s.admissionId].length === 0)) problems.items = "Choose at least one document for each stay you chose";
    const evidence = Object.fromEntries(EVIDENCE_KEYS.map((k) => [k, k in needed ? orNull(f[k]) : null]));
    const idProof = f.idType || f.idLast4 ? { type: f.idType, last4: f.idLast4.trim() } : null;
    const raw = {
      patientId: row?.patient.id,
      items: chosenStays.map((s) => ({ admissionId: s.admissionId, documents: picked[s.admissionId] })),
      requesterKind: f.requesterKind,
      requesterName: f.requesterName.trim(),
      relation: RELATION_REQUESTERS.includes(f.requesterKind) ? orNull(f.relation) : null,
      idProof,
      purpose: f.purpose.trim(),
      legalBasis: f.legalBasis,
      evidence,
    };
    const parsed = createReleaseRequest.safeParse(raw);
    if (!parsed.success) {
      for (const i of parsed.error.issues) {
        const key = String(i.path[0] ?? "form");
        const field = key === "evidence" ? String(i.path[1] ?? "evidence") : key === "idProof" ? (i.path[1] === "last4" ? "idLast4" : "idType") : key;
        problems[field] ??= i.message;
      }
    } else {
      // The same rule the server runs, with what only this screen knows about the patient.
      const rules = releaseBasisProblems(parsed.data, { patientDeceased: deceased, today: hospitalDate() });
      for (const p of rules) {
        const field = p.code.startsWith("EVIDENCE") ? "evidence" : p.code.startsWith("ID_") ? "idType" : p.code.startsWith("RELATION") ? "relation" : "legalBasis";
        problems[field] ??= p.text;
      }
    }
    setClient(problems);
    if (Object.keys(problems).length > 0 || !parsed.success) return;
    create.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: (a) => (attempt.renew(), onDone(a.release)) });
  }

  return (
    <FormModal title="New request" size="xl" onClose={onClose} onSubmit={submit} pending={create.isPending} error={create.error?.code === "validation_failed" ? null : create.error} submitLabel="Send request">
      {!row ? (
        <PatientStep onPick={(r) => (setRow(r), setPicked({}), setF(EMPTY), setClient({}))} />
      ) : (
        <>
          <Group justify="space-between">
            <Text fw={600}>
              {row.patient.fullName}, UHID {formatUhid(row.patient.uhid)}
              {deceased && (
                <Badge ml="xs" color="gray" variant="light">
                  Deceased
                </Badge>
              )}
            </Text>
            <Button size="xs" variant="subtle" onClick={() => (setRow(null), setPicked({}))}>
              Choose another patient
            </Button>
          </Group>
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              Stays and documents (at most {RELEASE_MAX_STAYS} stays)
            </Text>
            {stays.length === 0 && (
              <Text size="sm" c="dimmed" role="status">
                This patient has no ended stay with documents to release.
              </Text>
            )}
            {stays.map((s) => (
              <Paper key={s.admissionId} withBorder p="xs">
                <Checkbox
                  label={stayLabel(s)}
                  checked={Boolean(picked[s.admissionId])}
                  disabled={!picked[s.admissionId] && chosenStays.length >= RELEASE_MAX_STAYS}
                  onChange={(e) => toggleStay(s, e.currentTarget.checked)}
                />
                {s.medicoLegal && (
                  <Badge ml={28} mt={4} color="gray" variant="light">
                    Medico-legal
                  </Badge>
                )}
                {picked[s.admissionId] && (
                  <Group ml={28} mt="xs" gap="md">
                    {s.documents.map((d) => (
                      <Checkbox
                        key={d}
                        size="xs"
                        label={DOCUMENT_KIND_LABELS[d]}
                        aria-label={`${DOCUMENT_KIND_LABELS[d]} of ${s.ipNo}`}
                        checked={picked[s.admissionId].includes(d)}
                        onChange={(e) => toggleDocument(s, d, e.currentTarget.checked)}
                      />
                    ))}
                  </Group>
                )}
              </Paper>
            ))}
            {errors.items && (
              <Text size="sm" c="red" role="alert">
                {errors.items}
              </Text>
            )}
          </Stack>

          <Group grow align="flex-start">
            <NativeSelect
              label="Who is asking"
              withAsterisk
              value={f.requesterKind}
              error={errors.requesterKind}
              data={[{ value: "", label: "Choose" }, ...REQUESTER_KINDS.map((k) => ({ value: k, label: REQUESTER_KIND_LABELS[k] }))]}
              onChange={(e) => set({ requesterKind: e.currentTarget.value, legalBasis: "", reference: "", date: "", authority: "", officer: "" })}
            />
            <TextInput label="Name of the person asking" withAsterisk maxLength={100} autoComplete="off" value={f.requesterName} error={errors.requesterName} onChange={(e) => set({ requesterName: e.currentTarget.value })} />
          </Group>
          {RELATION_REQUESTERS.includes(f.requesterKind) && (
            <TextInput label="Relation to the patient" withAsterisk maxLength={60} autoComplete="off" value={f.relation} error={errors.relation} onChange={(e) => set({ relation: e.currentTarget.value })} />
          )}
          <Group grow align="flex-start">
            <NativeSelect
              label="ID shown (kind)"
              description="Only the kind and the last 4 characters are kept."
              value={f.idType}
              error={errors.idType}
              data={[{ value: "", label: "None" }, ...ID_PROOF_TYPES.map((t) => ({ value: t, label: ID_PROOF_TYPE_LABELS[t] }))]}
              onChange={(e) => set({ idType: e.currentTarget.value })}
            />
            <TextInput label="Last 4 characters of the ID" maxLength={4} autoComplete="off" value={f.idLast4} error={errors.idLast4} onChange={(e) => set({ idLast4: e.currentTarget.value })} />
          </Group>
          <Textarea label="What the copies are for" withAsterisk maxLength={300} autosize minRows={2} value={f.purpose} error={errors.purpose} onChange={(e) => set({ purpose: e.currentTarget.value })} />
          <NativeSelect
            label="Basis"
            withAsterisk
            value={f.legalBasis}
            error={errors.legalBasis}
            disabled={!f.requesterKind}
            data={[{ value: "", label: "Choose" }, ...bases.map((b) => ({ value: b, label: LEGAL_BASIS_LABELS[b] }))]}
            onChange={(e) => set({ legalBasis: e.currentTarget.value, reference: "", date: "", authority: "", officer: "" })}
          />
          {Object.entries(needed).map(([key, label]) =>
            key === "date" ? (
              <TextInput key={key} type="date" label={label} withAsterisk value={f.date} error={errors.date ?? errors.evidence} onChange={(e) => set({ date: e.currentTarget.value })} />
            ) : (
              <TextInput key={key} label={label} withAsterisk maxLength={EVIDENCE_TEXT_MAX} autoComplete="off" value={f[key]} error={errors[key] ?? errors.evidence} onChange={(e) => set({ [key]: e.currentTarget.value })} />
            ),
          )}
          {needsMs && (
            <Alert color="gray" role="note">
              The medical superintendent decides this request (a medico-legal stay, a police requisition or a court order).
            </Alert>
          )}
          {errors.evidence && Object.keys(needed).length === 0 && (
            <Text size="sm" c="red" role="alert">
              {errors.evidence}
            </Text>
          )}
          <Text size="xs" c="dimmed">
            No fee is taken here. The copies are given after a second person (or the medical superintendent) approves.
          </Text>
        </>
      )}
    </FormModal>
  );
}
