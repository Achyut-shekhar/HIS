// Choose one service by typing its code or part of its name: the catalogue
// search (GET /billing/services?q=) runs as the user types (after a short
// pause, from 2 characters), and the matching active services are listed
// under the box.
//
// Keys: Down moves into the list; Enter on a match chooses it. Enter in the
// box chooses the match whose code is exactly what was typed, or the only
// match. Once chosen, the box shows the service, read-only, with "Change".
// onChoose gets the ServiceSummary { id, code, name, category, department,
// doctorPricing, active }.
import { useEffect, useRef, useState } from "react";
import { Button, Group, Loader, Stack, Text, TextInput, UnstyledButton } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { serviceListQuery } from "@his/shared/contracts/billing";
import { useServices } from "../billing.queries.js";

export const SEARCH_PAUSE_MS = 250;
const SHOWN = 8;

/** The search text to send, or null when it would be refused (too short, hidden characters). */
function searchText(text) {
  const parsed = serviceListQuery.safeParse({ q: text });
  return parsed.success && parsed.data.q ? parsed.data.q : null;
}

export function ServicePicker({ label = "Service", name, value, onChoose, onClear, error, disabled = false, description }) {
  const [text, setText] = useState("");
  const [debounced] = useDebouncedValue(text, SEARCH_PAUSE_MS);
  const q = searchText(debounced);
  const results = useServices({ q }, { enabled: q !== null && !value && !disabled });
  const options = q === null ? [] : (results.data?.pages[0]?.data ?? []).filter((s) => s.active).slice(0, SHOWN);
  const chosenRef = useRef(null);
  const listRef = useRef(null);
  const justChose = useRef(false);

  useEffect(() => {
    if (value && justChose.current) {
      justChose.current = false;
      chosenRef.current?.focus();
    }
  }, [value]);

  function choose(service) {
    justChose.current = true;
    setText("");
    const { id, code, name, category, department, doctorPricing, active } = service;
    onChoose({ id, code, name, category, department, doctorPricing, active });
  }

  function onKeyDown(event) {
    if (event.key === "ArrowDown" && options.length > 0) {
      event.preventDefault();
      listRef.current?.querySelector("button")?.focus();
      return;
    }
    if (event.key !== "Enter" || event.ctrlKey || event.altKey || event.metaKey) return;
    const typed = text.trim().toUpperCase();
    const exact = options.find((s) => s.code === typed) ?? (options.length === 1 ? options[0] : null);
    if (exact) {
      event.preventDefault();
      choose(exact);
    }
  }

  function onOptionKeyDown(event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const sibling = event.key === "ArrowDown" ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
    sibling?.focus();
  }

  if (value) {
    return (
      <Group gap="xs" align="flex-end" wrap="nowrap">
        <TextInput
          ref={chosenRef}
          label={label}
          name={name}
          readOnly
          value={`${value.code} - ${value.name}`}
          error={error}
          description={description}
          style={{ flex: 1 }}
        />
        {onClear && (
          <Button variant="subtle" size="xs" disabled={disabled} onClick={onClear} mb={error ? 22 : 4}>
            Change
          </Button>
        )}
      </Group>
    );
  }

  return (
    <Stack gap={4}>
      <TextInput
        label={label}
        name={name}
        placeholder="Type a code or a name"
        autoComplete="off"
        spellCheck={false}
        value={text}
        error={error}
        description={description}
        disabled={disabled}
        rightSection={q !== null && results.isFetching ? <Loader size="xs" /> : null}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          const { value: typed } = e.currentTarget;
          setText(typed);
        }}
      />
      {options.length > 0 && (
        <Stack gap={0} ref={listRef} role="listbox" aria-label={`${label}: matches`}>
          {options.map((s) => (
            <UnstyledButton key={s.id} type="button" role="option" aria-selected={false} px="xs" py={2} onKeyDown={onOptionKeyDown} onClick={() => choose(s)}>
              <Text size="sm">
                <Text span ff="monospace">
                  {s.code}
                </Text>{" "}
                - {s.name}
                {s.doctorPricing ? " (doctor-specific prices)" : ""}
              </Text>
            </UnstyledButton>
          ))}
        </Stack>
      )}
      {q !== null && results.isSuccess && options.length === 0 && (
        <Text size="xs" c="dimmed">
          No active service matches.
        </Text>
      )}
    </Stack>
  );
}
