// What an approver reads before deciding a catalogue change (the detail of
// GET /approvals/:id for billing.catalogue_change): one table for services
// and one for panels, each line field by field, with its flags (a panel that
// falls back to cash prices stands out), filtered by op.
//
// The detail's `before` is the catalogue as it is NOW. While the request
// waits, that is the value the change replaces: "Before" and "After", changed
// fields highlighted, and the lines approving would now refuse marked. Once
// decided, it is the catalogue after the decision, so the columns read
// "Current (today)" and "Requested" and nothing is highlighted.
import { useState } from "react";
import { Alert, NativeSelect, Paper, Stack, Text, Title } from "@mantine/core";
import { CatalogueDiffTable, isServiceOp } from "../components/CatalogueDiff.jsx";
import { LINE_CODE_WORDS, OP_LABEL } from "../words.js";

const lineWords = (code) => LINE_CODE_WORDS[code] ?? String(code).replace(/_/g, " ");

export function CatalogueChangeReview({ request, detail }) {
  const [op, setOp] = useState("");
  const decided = request.status !== "PENDING";
  const lines = detail?.lines ?? [];
  const stale = new Map((detail?.staleLines ?? []).map((s) => [s.line, s.code]));
  const ops = [...new Set(lines.map((l) => l.op))];
  const shown = lines.filter((l) => op === "" || l.op === op);
  const services = shown.filter((l) => isServiceOp(l.op));
  const panels = shown.filter((l) => !isServiceOp(l.op));
  const staleOf = (line) => (stale.has(line) ? lineWords(stale.get(line)) : null);

  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Text size="sm">
          <Text span fw={600}>
            Lines:
          </Text>{" "}
          {detail.lineCount}
          {" - "}
          {detail.source === "CSV" ? `made with a CSV file${detail.fileName ? ` (${detail.fileName})` : ""}` : "made with the form"}
        </Text>
        {detail.note && (
          <Text size="sm" mt="xs" style={{ whiteSpace: "pre-wrap" }}>
            <Text span fw={600}>
              Note:
            </Text>{" "}
            {detail.note}
          </Text>
        )}
      </Paper>

      {decided ? (
        <Alert color="gray" role="note" title="This request is decided">
          &quot;Current (today)&quot; is the catalogue as it is now, after the decision. It is not the value before the change.
        </Alert>
      ) : (
        <Text size="xs" c="dimmed">
          &quot;Before&quot; is the catalogue as it is now; changed fields are highlighted.
        </Text>
      )}

      {stale.size > 0 && (
        <Alert color="orange" role="status" title="Approving would now be refused for these lines">
          {[...stale].map(([line, code]) => `Line ${line}: ${lineWords(code)}`).join("; ")}.
        </Alert>
      )}

      {ops.length > 1 && (
        <NativeSelect
          label="Show"
          data={[{ value: "", label: "Every line" }, ...ops.map((o) => ({ value: o, label: OP_LABEL[o] ?? o }))]}
          value={op}
          onChange={(e) => {
            const { value } = e.currentTarget;
            setOp(value);
          }}
          w={240}
        />
      )}

      {services.length > 0 && (
        <Stack gap={4}>
          <Title order={4}>Services</Title>
          <CatalogueDiffTable previews={services} decided={decided} label="Services" staleOf={staleOf} />
        </Stack>
      )}
      {panels.length > 0 && (
        <Stack gap={4}>
          <Title order={4}>Panels</Title>
          <CatalogueDiffTable previews={panels} decided={decided} label="Panels" staleOf={staleOf} />
        </Stack>
      )}
    </Stack>
  );
}
