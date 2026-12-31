// Import punches (/workforce/attendance/import, hr.attendance.import): the biometric devices' punch file as CSV (employee number, date and time in hospital
// time, device code). Paste the text or choose a file; a chosen file is read in the browser and sent as text (never uploaded as a file, never evaluated).
// The page reads it with the shared parser first to show how many rows it holds and which cannot be read, and refuses a file over 2 MB or 20,000 rows before
// sending. The result lists added, already there and refused rows (by line number and reason only: never the line's text). Re-importing a file adds 0.
// One Idempotency-Key per attempt. The file's text is kept in memory only, on this screen.
import { useMemo, useRef, useState } from "react";
import { Alert, Button, FileInput, Group, Stack, Table, Text, Textarea, TextInput } from "@mantine/core";
import { importPunchesRequest } from "@his/shared/contracts/workforce";
import { PUNCH_FILE_MAX_BYTES, PUNCH_FILE_MAX_ROWS, parsePunchCsv } from "@his/shared/attendance-rules";
import { RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { Link } from "react-router";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { WORKFORCE_PERMISSIONS as P } from "../permissions.js";
import { useImportPunches, useImports } from "../attendance/attendance.queries.js";
import { punchRefusalWords, workforceRefusalText } from "../words.js";

const FILE_ERROR_WORDS = Object.freeze({
  TOO_LARGE: `The file is over ${PUNCH_FILE_MAX_BYTES / (1024 * 1024)} MB. Split it and import it in parts.`,
  TOO_MANY_ROWS: `The file has more than ${PUNCH_FILE_MAX_ROWS.toLocaleString("en-IN")} rows. Split it and import it in parts.`,
});

function Result({ result }) {
  return (
    <Alert color={result.refused > 0 ? "orange" : "green"} role="status" title="Import finished" aria-label="Import result">
      <Stack gap="xs">
        <Text size="sm">
          {result.fileName}: {result.added} added, {result.alreadyThere} already there, {result.refused} refused.
        </Text>
        {result.refusedRows.length > 0 && (
          <>
            <Table aria-label="Refused rows" withTableBorder>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Line</Table.Th>
                  <Table.Th>Why it was refused</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {result.refusedRows.map((r) => (
                  <Table.Tr key={`${r.line}-${r.reason}`}>
                    <Table.Td>{r.line}</Table.Td>
                    <Table.Td>{punchRefusalWords(r.reason)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            {result.refused > result.refusedRows.length && (
              <Text size="sm" c="dimmed">
                Showing the first {result.refusedRows.length} of {result.refused} refused rows. Correct the file and import it again: rows already added are not added twice.
              </Text>
            )}
          </>
        )}
      </Stack>
    </Alert>
  );
}

export function ImportPunchesPage() {
  const { can } = useAuth();
  const send = useImportPunches();
  const history = useImports();
  const keyRef = useRef(newAttemptKey());
  const [fileName, setFileName] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const err = send.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const read = useMemo(() => (text.trim() === "" ? null : parsePunchCsv(text)), [text]);

  function changed() {
    keyRef.current = newAttemptKey();
    send.reset();
    setResult(null);
    setError(null);
  }
  async function choose(file) {
    if (!file) return;
    if (file.size > PUNCH_FILE_MAX_BYTES) {
      setText("");
      setError(FILE_ERROR_WORDS.TOO_LARGE);
      return;
    }
    changed();
    setFileName(file.name.slice(0, 120));
    setText(await file.text());
  }
  function submit(e) {
    e.preventDefault();
    if (send.isPending) return;
    if (read?.error) {
      setError(FILE_ERROR_WORDS[read.error]);
      return;
    }
    const parsed = importPunchesRequest.safeParse({ fileName: fileName.trim(), csv: text });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the file");
      return;
    }
    setError(null);
    send.mutate({ body: parsed.data, idempotencyKey: keyRef.current }, { onSuccess: (answer) => setResult(answer.import) });
  }

  return (
    <Stack>
      <PageHeader
        title="Import punches"
        current="Import punches"
        action={
          can(P.attendanceRead) ? (
            <Button component={Link} to="/workforce/attendance" variant="default">
              Attendance
            </Button>
          ) : null
        }
      />
      <form noValidate onSubmit={submit}>
        <Stack maw={720}>
          <Text size="sm" c="dimmed">
            One row per punch: employee number, date and time as YYYY-MM-DD HH:MM in hospital time, and the device code (optional). A header row is allowed. Choose the
            file the device software saved, or paste its text. Importing the same file again adds nothing new.
          </Text>
          <FileInput label="Choose a file" placeholder="Choose the punch file" accept=".csv,.txt,text/csv,text/plain" clearable onChange={choose} disabled={send.isPending} />
          <TextInput
            label="File name"
            name="fileName"
            description="Kept in the list of imports"
            maxLength={120}
            autoComplete="off"
            value={fileName}
            disabled={send.isPending}
            onChange={(e) => {
              setFileName(e.currentTarget.value);
              changed();
            }}
          />
          <Textarea
            label="Or paste the punches"
            name="csv"
            autosize
            minRows={5}
            maxRows={14}
            autoComplete="off"
            spellCheck={false}
            value={text}
            disabled={send.isPending}
            onChange={(e) => {
              setText(e.currentTarget.value);
              changed();
            }}
          />
          {read && !read.error && (
            <Text size="sm" role="status">
              {read.rowCount} {read.rowCount === 1 ? "row" : "rows"} read{read.refused.length > 0 ? `, ${read.refused.length} that cannot be read (the result lists them by line)` : ""}.
            </Text>
          )}
          {read?.error && (
            <Alert color="red" role="alert">
              {FILE_ERROR_WORDS[read.error]}
            </Alert>
          )}
          {error && (
            <Alert color="red" role="alert">
              {error}
            </Alert>
          )}
          {err && (
            <Alert color={uncertain ? "orange" : "red"} role="alert">
              {uncertain ? "Not sure this was saved. Press Import punches again: the same file will not be added twice." : workforceRefusalText(err)}
            </Alert>
          )}
          <Group>
            <Button type="submit" loading={send.isPending} disabled={!!read?.error}>
              Import punches
            </Button>
          </Group>
        </Stack>
      </form>
      {result && <Result result={result} />}
      <Stack gap="xs">
        <Text fw={600}>Earlier imports</Text>
        {history.data && history.data.imports.length === 0 && <Text size="sm" c="dimmed">No file has been imported yet.</Text>}
        {history.isError && (
          <Alert color="orange" role="status">
            {workforceRefusalText(history.error)}
          </Alert>
        )}
        {history.data && history.data.imports.length > 0 && (
          <Table aria-label="Earlier imports">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>File</Table.Th>
                <Table.Th>When</Table.Th>
                <Table.Th>By</Table.Th>
                <Table.Th ta="right">Added</Table.Th>
                <Table.Th ta="right">Already there</Table.Th>
                <Table.Th ta="right">Refused</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {history.data.imports.map((i) => (
                <Table.Tr key={i.id}>
                  <Table.Td>{i.fileName}</Table.Td>
                  <Table.Td>{formatInstant(i.at)}</Table.Td>
                  <Table.Td>{i.byName ?? ""}</Table.Td>
                  <Table.Td ta="right">{i.added}</Table.Td>
                  <Table.Td ta="right">{i.alreadyThere}</Table.Td>
                  <Table.Td ta="right">{i.refused}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Stack>
  );
}
