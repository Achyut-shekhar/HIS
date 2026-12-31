// Receive samples (/lab/receive): a box to scan or type a sample number into
// (a scanner types the number and presses Enter), the samples received on this
// screen, and Reject with a reason on each of them.
//
// - Receive sends only the sample number. Unknown, or already received, gets a
//   clear refusal and the box keeps what was typed.
// - Reject needs a reason (clotted, haemolysed, mislabelled, insufficient,
//   other: a note is needed for other). The server makes the recollection
//   sample at once; the collection list then shows "Recollect: haemolysed".
// - The list is of this screen's session: it is not read back from the server,
//   and is gone when the page is left.
import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Card, Group, Modal, Select, Stack, Table, Text, TextInput, Textarea } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatTime } from "../../../shared/when.js";
import { useReceiveSample, useRejectSample } from "../lab.queries.js";
import { SAMPLE_NO_PATTERN } from "@his/shared/lab-rules";
import { REJECT_REASONS, labRefusalText, rejectReasonTitle } from "../words.js";
import { OTHER_NEEDS_NOTE_TEXT, rejectBody, rejectProblem } from "./reject-form.js";

function RejectDialog({ sample, onClose, onRejected }) {
  const [reason, setReason] = useState(null);
  const [note, setNote] = useState("");
  const reject = useRejectSample(sample?.id);
  const keyRef = useRef(newAttemptKey());
  useEffect(() => {
    if (sample) {
      setReason(null);
      setNote("");
      reject.reset();
      keyRef.current = newAttemptKey();
    }
  }, [sample?.id]);
  const problem = rejectProblem(reason, note);
  function submit() {
    reject.mutate(
      { ...rejectBody(sample.version, reason, note), idempotencyKey: keyRef.current },
      {
        onSuccess: (answer) => {
          onRejected(sample, answer);
          onClose();
        },
      },
    );
  }
  return (
    <Modal opened={Boolean(sample)} onClose={onClose} title={sample ? `Reject sample ${sample.sampleNo}` : ""}>
      <Stack>
        <Text size="sm" c="dimmed">
          The tests on this sample will be collected again: a new sample is made for them at once.
        </Text>
        <Select
          label="Reason"
          placeholder="Choose the reason"
          data={REJECT_REASONS.map((r) => ({ value: r, label: rejectReasonTitle(r) }))}
          value={reason}
          onChange={(v) => {
            reject.reset();
            setReason(v);
          }}
          allowDeselect={false}
        />
        <Textarea
          label={reason === "OTHER" ? "Note (required)" : "Note (optional)"}
          description={reason === "OTHER" ? OTHER_NEEDS_NOTE_TEXT : undefined}
          maxLength={200}
          autosize
          minRows={2}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
        />
        {reject.isError && (
          <Alert color="red" role="alert">
            {labRefusalText(reject.error)}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Keep the sample
          </Button>
          <Button color="red" loading={reject.isPending} disabled={Boolean(problem)} onClick={submit}>
            Reject sample
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export function ReceivePage() {
  const [sampleNo, setSampleNo] = useState("");
  const [received, setReceived] = useState([]);
  const [rejecting, setRejecting] = useState(null);
  const [recollections, setRecollections] = useState({});
  const [formatProblem, setFormatProblem] = useState(null);
  const SAMPLE_NO_TEXT = "Enter the sample number as printed, like SM-2627-000001";
  const receive = useReceiveSample();
  const inputRef = useRef(null);

  function submit(e) {
    e.preventDefault();
    const typed = sampleNo.trim().toUpperCase();
    if (!typed) return;
    if (!SAMPLE_NO_PATTERN.test(typed)) {
      setFormatProblem(SAMPLE_NO_TEXT);
      inputRef.current?.select();
      return;
    }
    receive.mutate(
      { sampleNo: typed },
      {
        onSuccess: ({ sample }) => {
          setReceived((prev) => [sample, ...prev.filter((s) => s.id !== sample.id)]);
          setSampleNo("");
          inputRef.current?.focus();
        },
        onError: () => inputRef.current?.select(),
      },
    );
  }

  return (
    <Stack maw={900}>
      <PageHeader title="Receive samples">
        <Text size="sm" c="dimmed">
          Scan the barcode on the label, or type the sample number and press Enter. Reject a sample that is clotted, haemolysed, mislabelled or too little.
        </Text>
      </PageHeader>
      <Card withBorder>
        <form onSubmit={submit}>
          <Group align="flex-end" wrap="nowrap">
            <TextInput
              ref={inputRef}
              label="Sample number"
              placeholder="SM-2627-000001"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              value={sampleNo}
              onChange={(e) => {
                receive.reset();
                setFormatProblem(null);
                setSampleNo(e.currentTarget.value);
              }}
              style={{ flex: 1 }}
              ff="monospace"
            />
            <Button type="submit" loading={receive.isPending} disabled={sampleNo.trim() === ""}>
              Receive
            </Button>
          </Group>
        </form>
        {formatProblem && (
          <Alert color="red" role="alert" mt="sm">
            {formatProblem}
          </Alert>
        )}
        {receive.isError && (
          <Alert color="red" role="alert" mt="sm">
            {labRefusalText(receive.error)}
          </Alert>
        )}
      </Card>
      {received.length === 0 ? (
        <Alert color="gray" role="status">
          No sample received on this screen yet.
        </Alert>
      ) : (
        <Table withTableBorder aria-label="Samples received">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Received</Table.Th>
              <Table.Th>Sample</Table.Th>
              <Table.Th>Patient</Table.Th>
              <Table.Th>Tests</Table.Th>
              <Table.Th aria-label="Actions" />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {received.map((s) => {
              const rejected = recollections[s.id];
              return (
                <Table.Tr key={s.id}>
                  <Table.Td>{formatTime(s.receivedAt)}</Table.Td>
                  <Table.Td ff="monospace">{s.sampleNo}</Table.Td>
                  <Table.Td>
                    <Text size="sm" fw={600}>
                      {s.patient?.fullName}
                    </Text>
                    <Text size="xs" c="dimmed" ff="monospace">
                      {formatUhid(s.patient?.uhid)}
                    </Text>
                  </Table.Td>
                  <Table.Td>{(s.tests ?? []).join(", ")}</Table.Td>
                  <Table.Td>
                    {rejected ? (
                      <Stack gap={2}>
                        <Badge color="red" variant="light">
                          Rejected: {rejectReasonTitle(rejected.sample.rejectReason).toLowerCase()}
                        </Badge>
                        <Text size="xs" c="dimmed">
                          Collect again: the tests are on the Sample collection list.
                        </Text>
                      </Stack>
                    ) : (
                      <Button size="xs" color="red" variant="light" onClick={() => setRejecting(s)} aria-label={`Reject sample ${s.sampleNo}`}>
                        Reject
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      )}
      <RejectDialog sample={rejecting} onClose={() => setRejecting(null)} onRejected={(s, answer) => setRecollections((prev) => ({ ...prev, [s.id]: answer }))} />
    </Stack>
  );
}
