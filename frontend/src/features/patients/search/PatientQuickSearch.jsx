// The patient search box in the header, on every screen but the search
// itself. Enter hands what was typed to the search screen in memory
// (useSearchHandoff: the query cache, never the URL, history.state or browser
// storage) and opens it; the search screen runs the search. Enter on an empty
// box opens the search screen with the last search. Esc clears the box.
// Alt+S (the layout's key) focuses it; the layout passes `ref`.
import { useState } from "react";
import { TextInput } from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import { useNavigate } from "react-router";
import { useSearchHandoff } from "../patients.queries.js";

export const QUICK_SEARCH_LABEL = "Find a patient (Alt+S)";

export function PatientQuickSearch({ ref }) {
  const navigate = useNavigate();
  const handoff = useSearchHandoff();
  const [text, setText] = useState("");

  function submit(event) {
    event.preventDefault();
    if (text.trim() !== "") handoff.give(text);
    setText(""); // nothing typed stays in the header
    navigate("/patients");
  }

  return (
    <form role="search" aria-label="Patient search" onSubmit={submit} noValidate>
      <TextInput
        ref={ref}
        aria-label={QUICK_SEARCH_LABEL}
        placeholder="Find a patient: UHID, mobile, or name + age"
        leftSection={<IconSearch size={16} aria-hidden="true" />}
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(e) => {
          const { value } = e.currentTarget;
          setText(value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setText("");
        }}
      />
    </form>
  );
}
