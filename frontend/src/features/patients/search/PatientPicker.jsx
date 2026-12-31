// Choose a patient with the same one-box search as Find a patient (a UHID, a
// mobile, #old number, or name + age): Enter (or Search) is one POST
// /patients/search, and a result is picked with a click, Enter or 1-9. Used by
// other modules' screens that need a patient (the emergency arrival's "Known
// patient", the identify step). Nothing typed goes in the address, and the
// search is not kept as the Find a patient screen's last search.
import { useRef, useState } from "react";
import { Alert, Button, Group, Loader, Stack, Text, TextInput } from "@mantine/core";
import { patientSearchRequest } from "@his/shared/contracts/patients";
import { hospitalDate } from "@his/shared/dates";
import { describeError } from "../../../shared/errors.js";
import { useLookupPatients } from "../patients.queries.js";
import { parseSearchInput, SEARCH_PLACEHOLDER } from "./parse-search.js";
import { focusFirstRow, SearchResults } from "./SearchResults.jsx";

/** onPick(patient): the chosen row of the search answer ({ id, uhid, fullName, sex, ... }). */
export function PatientPicker({ onPick, label = "Search for a patient", autoFocus = false }) {
  const today = hospitalDate();
  const search = useLookupPatients();
  const boxRef = useRef(null);
  const listRef = useRef(null);
  const [text, setText] = useState("");
  const [refusal, setRefusal] = useState(null);
  const [result, setResult] = useState(null);
  const parsed = parseSearchInput(text, today);

  function run() {
    if (search.isPending || parsed.kind === "empty") return;
    if (parsed.kind === "error") {
      setRefusal(parsed.message);
      return;
    }
    const check = patientSearchRequest.safeParse(parsed.request);
    if (!check.success) {
      setRefusal(check.error.issues[0]?.message ?? "Check what you typed");
      return;
    }
    setRefusal(null);
    setResult(null);
    search.mutate({ request: check.data }, { onSuccess: (answer) => setResult(answer) });
  }

  const reading = parsed.kind === "search" ? parsed.reading : null;
  return (
    <Stack gap="xs">
      <Group align="flex-end" wrap="nowrap">
        <TextInput
          ref={boxRef}
          label={label}
          placeholder={SEARCH_PLACEHOLDER}
          style={{ flex: 1 }}
          autoFocus={autoFocus}
          autoComplete="off"
          spellCheck={false}
          value={text}
          rightSection={search.isPending ? <Loader size="xs" /> : null}
          onChange={(e) => {
            const { value } = e.currentTarget;
            setText(value);
            setRefusal(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              run();
            } else if (e.key === "ArrowDown" && focusFirstRow(listRef.current)) e.preventDefault();
          }}
        />
        <Button variant="light" loading={search.isPending} onClick={run}>
          Search
        </Button>
      </Group>
      {refusal ? (
        <Text size="sm" c="red.8" role="alert">
          {refusal}
        </Text>
      ) : (
        reading && (
          <Text size="sm" c="dimmed">
            {reading}
          </Text>
        )
      )}
      {search.error && (
        <Alert color="red" role="alert">
          {search.error.code === "validation_failed" && search.error.errors.length > 0 ? search.error.errors[0].message : describeError(search.error).message}
        </Alert>
      )}
      <SearchResults ref={listRef} result={result} today={today} onOpen={onPick} onLeaveList={() => boxRef.current?.focus()} />
    </Stack>
  );
}
