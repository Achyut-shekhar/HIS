// The six times of the case (in the theatre, anaesthesia start, incision, closure, anaesthesia end, out of the theatre) and where
// the patient went. Typed in hospital time; "Now" fills the box. The server decides: in order, not in the future, at most 2 hours
// late, incision only after the time-out and leaving only after the sign-out (each said in words when refused).
import { useState } from "react";
import { Alert, Button, Card, Group, NativeSelect, SimpleGrid, Stack, TextInput, Title } from "@mantine/core";
import { CASE_TIME_FIELDS, OUT_TO_VALUES, setCaseTimesRequest } from "@his/shared/contracts/ot";
import { fieldErrors } from "../../shared/errors.js";
import { hospitalLocalNow } from "../inpatient/times.js";
import { issuesByField } from "../inpatient/chart/nursing-forms.js";
import { timesBody, timesFields } from "./case-forms.js";
import { useCaseWrite } from "./case.queries.js";
import { OUT_TO_WORDS, TIME_LABELS, caseRefusalText } from "./words.js";

export function CaseTimes({ case_ }) {
  const write = useCaseWrite(case_.id);
  const [fields, setFields] = useState(() => timesFields(case_));
  const [errors, setErrors] = useState({});
  const editable = case_.youCan.setTimes && case_.status === "IN_PROGRESS";
  const set = (patch) => setFields((f) => ({ ...f, ...patch }));

  function save() {
    write.reset();
    const body = timesBody(case_, fields);
    if (!body) {
      setErrors({ inOtAt: "Change or enter a time first" });
      return;
    }
    const parsed = setCaseTimesRequest.safeParse(body);
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
      return;
    }
    setErrors({});
    write.mutate({ method: "PUT", path: "times", body: parsed.data }, { onSuccess: (answer) => setFields(timesFields(answer.case)) });
  }
  const shown = { ...(write.error?.status === 422 ? fieldErrors(write.error) : {}), ...errors };
  return (
    <Card withBorder aria-label="Times">
      <Stack gap="sm">
        <Title order={3} size="h4">
          Times
        </Title>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {CASE_TIME_FIELDS.map((f) => (
            <Group key={f} align="flex-end" gap="xs" wrap="nowrap">
              <TextInput
                style={{ flex: 1 }}
                type="datetime-local"
                label={TIME_LABELS[f]}
                value={fields[f]}
                error={shown[f]}
                disabled={!editable || write.isPending}
                onChange={(e) => set({ [f]: e.currentTarget.value })}
              />
              {editable && (
                <Button size="xs" variant="default" disabled={write.isPending} onClick={() => set({ [f]: hospitalLocalNow() })} aria-label={`Now for ${TIME_LABELS[f].toLowerCase()}`}>
                  Now
                </Button>
              )}
            </Group>
          ))}
        </SimpleGrid>
        <Group align="flex-start" grow>
          <NativeSelect label="Patient went to" data={[{ value: "", label: "Not recorded" }, ...OUT_TO_VALUES.map((v) => ({ value: v, label: OUT_TO_WORDS[v] }))]} value={fields.outTo} error={shown.outTo} disabled={!editable || write.isPending} onChange={(e) => set({ outTo: e.currentTarget.value })} />
          {fields.outTo === "OTHER" && <TextInput label="Where" maxLength={100} autoComplete="off" value={fields.outToText} error={shown.outToText} disabled={!editable || write.isPending} onChange={(e) => set({ outToText: e.currentTarget.value })} />}
        </Group>
        {write.isError && (
          <Alert color="red" role="alert">
            {caseRefusalText(write.error)}
          </Alert>
        )}
        {editable && (
          <Group>
            <Button size="xs" loading={write.isPending} onClick={save}>
              Save times
            </Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}
