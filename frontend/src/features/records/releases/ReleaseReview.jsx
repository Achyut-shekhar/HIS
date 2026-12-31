// What the approver reads before deciding a release of copies (the detail of GET /approvals/:id for records.release): the patient, who is asking and
// with which ID (its last 4 characters), the purpose, the basis and its papers, and the stays and documents (a medico-legal stay shows the flag only).
// A request that needs the medical superintendent says so; another officer cannot decide it (the server refuses). The approver is never the one who
// asked, and the approvals screen asks for the password. Refusing closes the request as Refused.
import { Alert, Badge, Paper, Stack, Text } from "@mantine/core";
import { BASIS_EVIDENCE, DOCUMENT_KIND_LABELS, END_KIND_LABELS, LEGAL_BASIS_LABELS, REQUESTER_KIND_LABELS } from "@his/shared/contracts/records";
import { ID_PROOF_TYPE_LABELS } from "@his/shared/stay-end-rules";
import { formatUhid } from "@his/shared/uhid";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { Fact, Stale, Unreadable, payloadOf } from "../approvals/review-bits.jsx";

const STALE_WORDS = Object.freeze({
  state_changed: "This request was cancelled or decided on another screen. Reject it.",
  patient_changed: "The patient's record changed since this was asked (for example the patient has died). Reject this request; ask again with the right basis.",
});

export function ReleaseReview({ request, detail }) {
  const decided = request.status !== "PENDING";
  const outer = payloadOf(detail);
  const p = outer.release ?? outer;
  if (!p.requesterName && !p.patient) return <Unreadable request={request} />;
  const evidence = BASIS_EVIDENCE[p.legalBasis] ?? {};
  const items = Array.isArray(p.items) ? p.items : [];
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={8}>
          {p.number ? <Fact label="Request">{p.number}</Fact> : null}
          <Fact label="Patient">
            {p.patient?.fullName}
            {p.patient?.uhid ? ` (UHID ${formatUhid(p.patient.uhid)})` : ""}
          </Fact>
          <Fact label="Asked by">
            {p.requesterName}
            {p.requesterKind ? ` (${REQUESTER_KIND_LABELS[p.requesterKind] ?? p.requesterKind}${p.relation ? `, ${p.relation}` : ""})` : ""}
          </Fact>
          {p.idProof ? (
            <Fact label="ID shown">
              {ID_PROOF_TYPE_LABELS[p.idProof.type] ?? p.idProof.type}, last 4 characters {p.idProof.last4}
            </Fact>
          ) : null}
          {p.purpose ? <Fact label="What the copies are for">{p.purpose}</Fact> : null}
          {p.legalBasis ? (
            <Fact label="Basis">
              {LEGAL_BASIS_LABELS[p.legalBasis] ?? p.legalBasis}
              {Object.entries(evidence).map(([k, label]) => {
                const v = p.evidence?.[k];
                return v ? (
                  <Text key={k} size="xs" c="dimmed">
                    {label}: {k === "date" ? formatDay(v) : v}
                  </Text>
                ) : null;
              })}
            </Fact>
          ) : null}
          {items.length > 0 && (
            <Stack gap={4}>
              <Text size="xs" c="dimmed">
                Stays and documents
              </Text>
              {items.map((s) => (
                <Text key={s.admissionId ?? s.ipNo} size="sm" component="div">
                  IP {s.ipNo}
                  {s.endKind ? `, ${END_KIND_LABELS[s.endKind] ?? s.endKind}` : ""}
                  {s.endedAt ? ` on ${formatInstant(s.endedAt)}` : ""}:{" "}
                  {s.medicoLegal ? (
                    <Badge color="gray" variant="light">
                      Medico-legal
                    </Badge>
                  ) : (
                    (s.documents ?? []).map((d) => DOCUMENT_KIND_LABELS[d] ?? d).join(", ")
                  )}
                </Text>
              ))}
            </Stack>
          )}
          {p.requestedBy ? (
            <Fact label="Requested by">
              {p.requestedBy.fullName ?? p.requestedBy.name}
              {p.requestedAt ? ` on ${formatInstant(p.requestedAt)}` : ""}
            </Fact>
          ) : null}
        </Stack>
      </Paper>
      <Stale detail={detail} words={STALE_WORDS} decided={decided} />
      {!decided && p.needsMs && (
        <Alert color="orange" role="note">
          Only the medical superintendent can decide this request (a medico-legal stay, a police requisition or a court order).
        </Alert>
      )}
      {!decided && (
        <Alert color="gray" role="note">
          Approving lets the records officer give the copies. Check who is asking, the basis and the papers carefully. Refusing closes the request.
        </Alert>
      )}
    </Stack>
  );
}
