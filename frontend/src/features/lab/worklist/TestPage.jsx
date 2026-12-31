// One lab test (/lab/tests/:orderItemId): the result entry page.
//
// - The technician types a value for each parameter of a received test and
//   selects Save results: the server answers with each flag (Normal, Low, High,
//   Critical, No range) and Delta against the patient's last released result.
//   Flags are never worked out here, and a flag is shown only for the saved
//   value ("Not saved" while the box differs).
// - Verify (technician) needs every value saved. A test that needs no
//   pathologist is released at that moment; otherwise it waits in "Awaiting
//   pathologist". A critical value opens a critical entry: Critical values.
// - Release (pathologist, never the person who entered or verified it) writes
//   report version 1. Amend (pathologist) needs a reason and writes the next
//   version; earlier versions stay readable on the report page.
// - One Idempotency-Key per attempt for Release and Amend; Save, Verify, Release
//   and Amend send the test's version (a stale one is a 409 and the page reads again).
import { useRef, useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Group, Loader, Stack, Table, Text, TextInput, Textarea, Title } from "@mantine/core";
import { PROVISIONAL_RANGES_LINE } from "@his/shared/lab-rules";
import { formatUhid } from "@his/shared/uhid";
import { Link, useParams } from "react-router";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { LAB_WORKLIST } from "../crumbs.js";
import { useAmendTest, useLabTest, useReleaseTest, useSaveResult, useVerifyTest } from "../lab.queries.js";
import { LAB_PERMISSIONS } from "../permissions.js";
import { DeltaNote, FlagBadge } from "../report/ReportTable.jsx";
import { containerWords, isStale, labRefusalText, priorityWords, rangeWords, refusedParameters, testStatusWords } from "../words.js";
import { emptyCodes, formProblems, initialValues, isDirty, resultValues } from "./result-form.js";
import { useAuth } from "../../platform/auth/index.js";

const HW = Object.freeze({ hospitalWide: true });

function Who({ label, person }) {
  if (!person) return null;
  return (
    <Text size="xs" c="dimmed">
      {label}: {person.fullName}
    </Text>
  );
}

function ParametersTable({ test, form, setForm, editable, problems, refused, disabled }) {
  return (
    <Table withTableBorder aria-label="Parameters">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Parameter</Table.Th>
          <Table.Th>Result</Table.Th>
          <Table.Th>Unit</Table.Th>
          <Table.Th>Reference range</Table.Th>
          <Table.Th>Flag</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {test.parameters.map((p) => {
          const typed = form[p.code] ?? "";
          const saved = typed.trim().replace(/\s+/g, " ") === String(p.value ?? "");
          const error = problems[p.code] ?? (refused.includes(p.code) ? "The server refused this value" : null);
          return (
            <Table.Tr key={p.code}>
              <Table.Td>{p.name}</Table.Td>
              <Table.Td>
                {editable ? (
                  <TextInput
                    aria-label={`Result for ${p.name}`}
                    size="xs"
                    w={150}
                    autoComplete="off"
                    spellCheck={false}
                    inputMode={p.kind === "NUMERIC" ? "decimal" : "text"}
                    value={typed}
                    disabled={disabled}
                    error={error}
                    onChange={(e) => setForm({ ...form, [p.code]: e.currentTarget.value })}
                  />
                ) : (
                  <Text fw={700} size="sm">
                    {p.value ?? ""}
                  </Text>
                )}
              </Table.Td>
              <Table.Td>{p.unit}</Table.Td>
              <Table.Td>{rangeWords(p.range)}</Table.Td>
              <Table.Td>
                <Group gap={6}>
                  {saved && <FlagBadge flag={p.flag} />}
                  {p.flag && saved && <DeltaNote row={p} />}
                  {typed.trim() !== "" && !saved && (
                    <Text size="xs" c="dimmed">
                      Not saved
                    </Text>
                  )}
                </Group>
              </Table.Td>
            </Table.Tr>
          );
        })}
      </Table.Tbody>
    </Table>
  );
}

/**
 * What to do when a change is answered. The answer changes the test, which re-keys TestView (it starts again from the
 * server values) while the screens behind it are read again; the per-call callbacks of mutate() are dropped once the
 * component is gone, so the message was never shown. The promise is not tied to the component: the page (TestPage)
 * keeps the outcome, and a setter of a gone component does nothing.
 */
function afterAnswer(promise, onSuccess, onError) {
  promise.then(onSuccess, onError);
}

function TestView({ test, outcome, setOutcome, onStale }) {
  const { can } = useAuth();
  const [form, setForm] = useState(() => initialValues(test.parameters));
  const [amending, setAmending] = useState(false);
  const [reason, setReason] = useState("");
  const save = useSaveResult(test.orderItemId);
  const verify = useVerifyTest(test.orderItemId);
  const release = useReleaseTest(test.orderItemId);
  const amend = useAmendTest(test.orderItemId);
  const releaseKey = useRef(newAttemptKey());
  const amendKey = useRef(newAttemptKey());

  const enterable = can(LAB_PERMISSIONS.resultEnter, HW) && (test.status === "RECEIVED" || test.status === "RESULTED");
  const editable = enterable || amending;
  const mayVerify = can(LAB_PERMISSIONS.resultVerify, HW) && test.status === "RESULTED";
  const mayRelease = can(LAB_PERMISSIONS.reportRelease, HW) && test.status === "VERIFIED";
  const mayAmend = can(LAB_PERMISSIONS.reportAmend, HW) && test.status === "RELEASED" && !amending;
  const mayReadReport = can(LAB_PERMISSIONS.reportRead, HW);
  const mayRecordCritical = can(LAB_PERMISSIONS.criticalRecord, HW) || can(LAB_PERMISSIONS.criticalOversee, HW);

  const problems = formProblems(test.parameters, form);
  const hasProblems = Object.keys(problems).length > 0;
  const dirty = isDirty(test.parameters, form);
  const values = resultValues(test.parameters, form);
  const empty = emptyCodes(test.parameters, form);
  const busy = save.isPending || verify.isPending || release.isPending || amend.isPending;
  const failure = [save, verify, release, amend].map((m) => m.error).find(Boolean);
  const refused = refusedParameters(failure);
  const reasonOk = reason.trim().length >= 5;
  const reread = isStale(failure);
  // A stale row (someone else changed it): the page reads it again and says so; the message lives in the page, which outlasts the re-read.
  const staleNotice = (err) => {
    if (!isStale(err)) return;
    setOutcome({ title: "Changed on another screen", text: labRefusalText(err), color: "orange" });
    onStale();
  };

  const clear = () => {
    save.reset();
    verify.reset();
    release.reset();
    amend.reset();
    setOutcome(null);
  };

  return (
    <Stack gap="md">
      <Card withBorder aria-label="Test">
        <Stack gap={4}>
          <Group gap="xs">
            <Title order={3} size="h4">
              {test.name}
            </Title>
            <Badge variant="light">{testStatusWords(test.status)}</Badge>
            {test.priority === "URGENT" && (
              <Badge color="red" variant="filled">
                {priorityWords(test.priority)}
              </Badge>
            )}
            {test.needsPathologist && <Badge variant="outline">Needs a pathologist</Badge>}
          </Group>
          <Text size="sm">
            <strong>{test.patient.fullName}</strong> · <span className="his-mono">{formatUhid(test.patient.uhid)}</span> · {test.patient.ageText}
            {test.patient.ageEstimated ? " (age estimated)" : ""}, {test.patient.sex}
          </Text>
          <Text size="xs" c="dimmed">
            Sample <span className="his-mono">{test.sample?.sampleNo}</span> · {containerWords(test.sample?.container)} · collected {formatInstant(test.sample?.collectedAt)}, received {formatInstant(test.sample?.receivedAt)}
          </Text>
          <Group gap="md">
            <Who label="Entered by" person={test.enteredBy} />
            <Who label="Verified by" person={test.verifiedBy} />
            <Who label="Released by" person={test.releasedBy} />
          </Group>
        </Stack>
      </Card>

      <ParametersTable test={test} form={form} setForm={(f) => { clear(); setForm(f); }} editable={editable} problems={problems} refused={refused} disabled={busy} />
      {test.provisional && (
        <Text size="xs" c="dimmed">
          {PROVISIONAL_RANGES_LINE}.
        </Text>
      )}

      {amending && (
        <Textarea
          label="Reason for the amendment"
          description="At least 5 characters. The doctor sees this with the amended report."
          maxLength={200}
          autosize
          minRows={2}
          value={reason}
          disabled={busy}
          onChange={(e) => {
            clear();
            setReason(e.currentTarget.value);
          }}
        />
      )}

      {failure && !reread && (
        <Alert color="red" role="alert">
          {labRefusalText(failure)}
        </Alert>
      )}
      {outcome && (
        <Alert color={outcome.color ?? (outcome.critical ? "red" : "green")} role="status" title={outcome.title}>
          <Stack gap={4}>
            <Text size="sm">{outcome.text}</Text>
            {outcome.critical && mayRecordCritical && (
              <Anchor component={Link} to="/lab/critical" size="sm">
                Open Critical values to record who was told
              </Anchor>
            )}
          </Stack>
        </Alert>
      )}

      <Group justify="flex-end" gap="sm">
        {enterable && (
          <Button
            variant="default"
            loading={save.isPending}
            disabled={busy || !dirty || hasProblems || values.length === 0}
            onClick={() => {
              clear();
              afterAnswer(
                save.mutateAsync({ version: test.version, values }),
                () => setOutcome({ title: "Saved", text: "Flags and delta checks are shown against each value." }),
                staleNotice,
              );
            }}
          >
            Save results
          </Button>
        )}
        {mayVerify && (
          <Button
            loading={verify.isPending}
            disabled={busy || dirty}
            title={dirty ? "Save the results first" : undefined}
            onClick={() => {
              clear();
              afterAnswer(
                verify.mutateAsync({ version: test.version }),
                (a) =>
                  setOutcome({
                    title: a.released ? "Verified and released" : "Verified",
                    text: a.released ? "This test needs no pathologist: the report is released." : "It now waits for a pathologist to release it.",
                    critical: Boolean(a.critical),
                    ...(a.critical ? { text: `${a.released ? "Released. " : "Verified. "}A critical value was found: tell the doctor and record who was told.` } : {}),
                  }),
                staleNotice,
              );
            }}
          >
            Verify
          </Button>
        )}
        {mayRelease && (
          <Button
            loading={release.isPending}
            disabled={busy}
            onClick={() => {
              clear();
              afterAnswer(
                release.mutateAsync({ version: test.version, idempotencyKey: releaseKey.current }),
                (a) => {
                  releaseKey.current = newAttemptKey();
                  setOutcome({ title: "Released", text: `Report version ${a.report?.versionNo ?? 1} is released to the doctor.` });
                },
                staleNotice,
              );
            }}
          >
            Release
          </Button>
        )}
        {mayAmend && (
          <Button
            variant="default"
            onClick={() => {
              clear();
              setForm(initialValues(test.parameters));
              setAmending(true);
            }}
          >
            Amend
          </Button>
        )}
        {amending && (
          <>
            <Button
              variant="default"
              disabled={busy}
              onClick={() => {
                clear();
                setForm(initialValues(test.parameters));
                setReason("");
                setAmending(false);
              }}
            >
              Cancel amendment
            </Button>
            <Button
              loading={amend.isPending}
              disabled={busy || hasProblems || !reasonOk || empty.length > 0 || !dirty}
              onClick={() => {
                clear();
                afterAnswer(
                  amend.mutateAsync({ version: test.version, reason: reason.trim().replace(/\s+/g, " "), values, idempotencyKey: amendKey.current }),
                  (a) => {
                    amendKey.current = newAttemptKey();
                    setAmending(false);
                    setReason("");
                    setOutcome({ title: "Amended", text: `Report version ${a.report?.versionNo} is released. Earlier versions stay on record.`, critical: false });
                  },
                  staleNotice,
                );
              }}
            >
              Save amendment
            </Button>
          </>
        )}
      </Group>

      {mayReadReport && (test.versions ?? []).length > 0 && (
        <Card withBorder aria-label="Report versions">
          <Stack gap={4}>
            <Title order={4} component="h3">
              Report versions
            </Title>
            {test.versions.map((v) => (
              <Group key={v.versionNo} gap="xs">
                <Anchor component={Link} to={`/lab/tests/${test.orderItemId}/report?version=${v.versionNo}`} size="sm">
                  Version {v.versionNo}
                </Anchor>
                <Text size="xs" c="dimmed">
                  released {formatInstant(v.releasedAt)}
                  {v.amendReason ? `, amended: ${v.amendReason}` : ""}
                </Text>
              </Group>
            ))}
          </Stack>
        </Card>
      )}
    </Stack>
  );
}

export function TestPage() {
  const { orderItemId } = useParams();
  const valid = isUuid(orderItemId);
  const query = useLabTest(orderItemId, { enabled: valid });
  const test = query.data?.test;
  const [outcome, setOutcome] = useState(null);
  return (
    <Stack maw={960}>
      <PageHeader title="Lab test" parents={[LAB_WORKLIST]} />
      {!valid && (
        <Alert color="red" role="alert">
          This is not a valid test address.
        </Alert>
      )}
      {valid && query.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {valid && query.isError && !test && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(query.error).message}</Text>
            <Button size="xs" onClick={() => query.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {/* Keyed by the row's version: a change on another screen, or after Save, starts the form from the server's values. */}
      {test && <TestView key={`${test.orderItemId}-${test.version}-${test.status}`} test={test} outcome={outcome} setOutcome={setOutcome} onStale={() => query.refetch()} />}
    </Stack>
  );
}
