// Find a patient with one box (parse-search.js): a UHID, a mobile, #old
// number, or a name with an age and an optional sex.
//
// Each Enter is one POST /patients/search (a mutation: one logged lookup, never
// repeated on its own). What can be refused here is refused before anything is
// sent: a UHID with a wrong check digit, a name without an age, anything the
// shared contract refuses. The last search stays in the query cache, so coming
// back shows it again without a second lookup.
//
// Text typed in the header's search box arrives through useSearchHandoff (in
// memory, never the URL): it fills the box and is searched once, on arrival.
//
// Keys: Enter searches; Down enters the results (then Up/Down, Enter, 1-9);
// Esc clears; Alt+N registers a new patient with the typed name, age and sex.
import { useEffect, useRef, useState } from "react";
import { Alert, Code, Loader, Stack, Text, TextInput } from "@mantine/core";
import { useNavigate } from "react-router";
import { patientSearchRequest } from "@his/shared/contracts/patients";
import { hospitalDate } from "@his/shared/dates";
import { PROBLEM } from "@his/shared/problems";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { useAuth } from "../../platform/auth/index.js";
import { useClearLastSearch, useDraft, useLastSearch, useSearchHandoff, useSearchPatients } from "../patients.queries.js";
import { waitMessage } from "../messages.js";
import { parseSearchInput, SEARCH_PLACEHOLDER } from "./parse-search.js";
import { focusFirstRow, SearchResults } from "./SearchResults.jsx";

const isNewRegistrationKey = (e) => e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyN" || e.key === "n" || e.key === "N");

function ServerProblem({ error }) {
  if (error.code === PROBLEM.RATE_LIMITED) return <Alert color="red" role="alert">{waitMessage(error)}</Alert>;
  if (error.code === PROBLEM.VALIDATION_FAILED && error.errors.length > 0) {
    return (
      <Alert color="orange" role="alert">
        {error.errors[0].message}
      </Alert>
    );
  }
  const { message, reference } = describeError(error);
  return (
    <Alert color="red" role="alert">
      {message}
      {reference && (
        <Text size="xs" mt={4}>
          Reference for IT: <Code>{reference}</Code>
        </Text>
      )}
    </Alert>
  );
}

export function PatientSearchPage() {
  const navigate = useNavigate();
  const today = hospitalDate();
  const { can } = useAuth();
  const last = useLastSearch();
  const search = useSearchPatients();
  const clearLastSearch = useClearLastSearch();
  const draft = useDraft();
  const handoff = useSearchHandoff();
  const boxRef = useRef(null);
  const listRef = useRef(null);
  const [text, setText] = useState(() => handoff.peek() ?? last.data?.text ?? "");
  // A refusal found here (nothing was sent), shown once Enter was pressed.
  const [refusal, setRefusal] = useState(null);

  const parsed = parseSearchInput(text, today);
  const result = last.data?.result ?? null;

  function runSearch(typed = text) {
    const read = parseSearchInput(typed, today);
    if (search.isPending || read.kind === "empty") return;
    if (read.kind === "error") {
      setRefusal(read.message);
      return;
    }
    const check = patientSearchRequest.safeParse(read.request);
    if (!check.success) {
      setRefusal(check.error.issues[0]?.message ?? "Check what you typed");
      return;
    }
    setRefusal(null);
    search.mutate({ text: typed, request: check.data });
  }

  // Text handed over from the header: searched once. take() forgets it, so the
  // second effect run of StrictMode, or a later visit, finds nothing to send.
  useEffect(() => {
    const handed = handoff.take();
    if (handed !== null) runSearch(handed);
  }, []); // on arrival only

  function clearAll() {
    setText("");
    setRefusal(null);
    search.reset();
    clearLastSearch();
    boxRef.current?.focus();
  }

  function registerNew() {
    if (text.trim() !== "") {
      const carry = parsed.draft ?? {};
      if (Object.keys(carry).length > 0) draft.save(carry);
      else draft.clear();
    }
    navigate("/patients/new");
  }

  function onBoxKeyDown(event) {
    if (event.key === "Enter" && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      runSearch();
    } else if (event.key === "ArrowDown") {
      if (focusFirstRow(listRef.current)) event.preventDefault();
    }
  }

  function onPageKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      clearAll();
      return;
    }
    // Alt+N here carries what was typed into the new registration; it runs
    // before the layout's own Alt+N, which it stops.
    if (isNewRegistrationKey(event) && can("patients.patient.register", { hospitalWide: true })) {
      event.preventDefault();
      event.stopPropagation();
      registerNew();
    }
  }

  const reading = parsed.kind === "search" ? parsed.reading : parsed.kind === "error" ? parsed.message : null;
  return (
    <Stack maw={760} onKeyDown={onPageKeyDown}>
      <PageHeader title="Find a patient" />
      <TextInput
        ref={boxRef}
        aria-label="Search for a patient"
        placeholder={SEARCH_PLACEHOLDER}
        size="md"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(e) => {
          const { value } = e.currentTarget;
          setText(value);
          setRefusal(null);
        }}
        onKeyDown={onBoxKeyDown}
        rightSection={search.isPending ? <Loader size="xs" /> : null}
      />
      {refusal ? (
        <Text size="sm" c="red.8" role="alert">
          {refusal}
        </Text>
      ) : (
        reading && (
          <Text size="sm" c="dimmed" data-testid="search-reading">
            {reading}
          </Text>
        )
      )}
      {search.error && <ServerProblem error={search.error} />}
      {result && last.isStale && (
        <Text size="sm" c="orange.8">
          These results are from before the last change. Press Enter to search again.
        </Text>
      )}
      <SearchResults
        ref={listRef}
        result={result}
        today={today}
        onOpen={(p) => navigate(`/patients/${p.id}`)}
        onLeaveList={() => boxRef.current?.focus()}
      />
      {!result && !search.isPending && !search.error && (
        <Text size="sm" c="dimmed">
          Enter: search. Down: results. Esc: clear. Alt+N: register a new patient.
        </Text>
      )}
    </Stack>
  );
}
