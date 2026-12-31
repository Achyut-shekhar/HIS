// Discharge 2: the summary part of the Discharge tab: Start the summary, the draft editor, the latest signed version (read only, Print),
// Amend, and the list of versions (older ones readable, signed ones printable).
import { useState } from "react";
import { Alert, Badge, Button, Card, Group, Modal, Stack, Table, Text, Textarea, Title } from "@mantine/core";
import { SUMMARY_LIMITS, SUMMARY_VERSION_STATUS_LABELS, amendSummaryRequest, summaryDraftRequest, summaryPrintable } from "@his/shared/contracts/discharge";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { FeedbackActions } from "../../quality/index.js";
import { formatInstant } from "../../../shared/when.js";
import { useAttemptKey } from "../attempt.js";
import { SummaryEditor } from "./SummaryEditor.jsx";
import { SummarySlip } from "./SummarySlip.jsx";
import { SummaryView } from "./SummaryView.jsx";
import { useAmendSummary, usePrintSummaryData, useStartSummary, useSummaryVersion } from "./discharge.queries.js";
import { dischargeRefusalText } from "./words.js";

function StartButton({ admissionId }) {
  const start = useStartSummary(admissionId);
  const attempt = useAttemptKey();
  const body = summaryDraftRequest.parse({ sections: {} });
  return (
    <Stack gap="xs">
      <Text size="sm">No summary has been started.</Text>
      {start.error && (
        <Alert color="red" role="alert">
          {dischargeRefusalText(start.error)}
        </Alert>
      )}
      <Group>
        <Button loading={start.isPending} onClick={() => start.mutate({ body, idempotencyKey: attempt.keyFor(body) }, { onSuccess: () => attempt.renew() })}>
          Start the summary
        </Button>
      </Group>
    </Stack>
  );
}

function AmendForm({ admissionId, signed, onClose }) {
  const amend = useAmendSummary(admissionId);
  const attempt = useAttemptKey();
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  function submit() {
    amend.reset();
    const parsed = amendSummaryRequest.safeParse({ basedOnVersionNo: signed.versionNo, reason: reason.trim() });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    setError(null);
    amend.mutate({ body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) }, { onSuccess: () => (attempt.renew(), onClose()) });
  }
  return (
    <Stack gap="xs" aria-label="Amend the summary">
      <Textarea
        label="Why is the summary amended?"
        description={`At least ${SUMMARY_LIMITS.amendReasonMin} characters. The signed version stays in force until the amendment is signed.`}
        value={reason}
        error={error}
        disabled={amend.isPending}
        onChange={(e) => setReason(e.currentTarget.value)}
        autosize
        minRows={2}
      />
      {amend.error && (
        <Alert color="red" role="alert">
          {dischargeRefusalText(amend.error)}
        </Alert>
      )}
      <Group>
        <Button loading={amend.isPending} onClick={submit}>
          Start the amendment
        </Button>
        <Button variant="subtle" color="gray" onClick={onClose} disabled={amend.isPending}>
          Cancel
        </Button>
      </Group>
    </Stack>
  );
}

function VersionModal({ versionId, onClose }) {
  const q = useSummaryVersion(versionId);
  return (
    <Modal opened onClose={onClose} size="xl" title="Summary version">
      {q.data ? <SummaryView sections={q.data.summary.sections} label="Summary version" /> : q.error ? <Alert color="red" role="alert">{dischargeRefusalText(q.error)}</Alert> : <Text size="sm">Loading</Text>}
    </Modal>
  );
}

export function SummaryPanel({ discharge }) {
  const { summary, youCan, admissionId } = discharge;
  const [amending, setAmending] = useState(false);
  const [viewing, setViewing] = useState(null);
  const [printed, setPrinted] = useState(null);
  const printData = usePrintSummaryData();
  const { printing, print } = usePrint();

  function doPrint(versionId) {
    printData.mutate(
      { versionId },
      {
        onSuccess: (data) => {
          setPrinted(data);
          queueMicrotask(() => print("summary"));
        },
      },
    );
  }
  const draftHead = summary?.draft ? summary.latestVersion : null;
  const signedHead = summary?.latestSigned ?? null;
  return (
    <Card withBorder aria-label="Discharge summary">
      <Stack gap="sm">
        <Title order={4} component="h3">
          Discharge summary
        </Title>
        {!summary ? (
          youCan.writeSummary ? (
            <StartButton admissionId={admissionId} />
          ) : (
            <Text size="sm" c="dimmed">
              No summary has been started.
            </Text>
          )
        ) : (
          <>
            {draftHead && summary.draft && <SummaryEditor key={`${draftHead.id}`} discharge={discharge} head={draftHead} draft={summary.draft} />}
            {signedHead && summary.signed && (
              <Stack gap="xs" aria-label="Signed summary">
                <Group gap="xs">
                  <Badge color="teal">Signed</Badge>
                  <Text size="sm">
                    Version {signedHead.versionNo}, signed by {signedHead.signedBy?.fullName} {formatInstant(signedHead.signedAt)}
                    {draftHead ? ". This version stays in force until the amendment is signed." : ""}
                  </Text>
                </Group>
                {!draftHead && <SummaryView sections={summary.signed} label="Signed summary text" />}
                <Group>
                  {youCan.print && summaryPrintable(signedHead.status) && (
                    <Button variant="default" loading={printData.isPending} onClick={() => doPrint(signedHead.id)}>
                      Print summary
                    </Button>
                  )}
                  {youCan.amend && !draftHead && !amending && (
                    <Button variant="default" onClick={() => setAmending(true)}>
                      Amend summary
                    </Button>
                  )}
                </Group>
                {amending && <AmendForm admissionId={admissionId} signed={signedHead} onClose={() => setAmending(false)} />}
              </Stack>
            )}
            {printData.error && (
              <Alert color="red" role="alert">
                {dischargeRefusalText(printData.error)}
              </Alert>
            )}
            {summary.versions.length > 1 && (
              <Table withTableBorder aria-label="Summary versions">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Version</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th>Drafted by</Table.Th>
                    <Table.Th>Signed</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {summary.versions.map((v) => (
                    <Table.Tr key={v.id}>
                      <Table.Td>{v.versionNo}</Table.Td>
                      <Table.Td>{SUMMARY_VERSION_STATUS_LABELS[v.status]}</Table.Td>
                      <Table.Td>{v.draftedBy.fullName}</Table.Td>
                      <Table.Td>{v.signedAt ? `${v.signedBy?.fullName}, ${formatInstant(v.signedAt)}` : "-"}</Table.Td>
                      <Table.Td>
                        <Group gap="xs">
                          <Button size="xs" variant="subtle" onClick={() => setViewing(v.id)}>
                            View version {v.versionNo}
                          </Button>
                          {summaryPrintable(v.status) && youCan.print && (
                            <Button size="xs" variant="subtle" onClick={() => doPrint(v.id)}>
                              Print version {v.versionNo}
                            </Button>
                          )}
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            )}
          </>
        )}
        {discharge.status === "ENDED" && <FeedbackActions source={{ kind: "DISCHARGE", admissionId }} />}
        {viewing && <VersionModal versionId={viewing} onClose={() => setViewing(null)} />}
        {printing === "summary" && printed && (
          <PrintRoot>
            <SummarySlip print={printed} />
          </PrintRoot>
        )}
      </Stack>
    </Card>
  );
}
