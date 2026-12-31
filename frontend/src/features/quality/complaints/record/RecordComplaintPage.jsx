// Record a complaint (/quality/complaints/new, quality.complaint.record): a complaint someone made in person, by phone, by letter or by email. The department it is
// about (required), the patient's UHID (optional; an unknown one is refused in plain words), the kind of complaint, how it was received and when (today back to 30
// days), the complainant's words, and whether they want to be contacted (and on which number, when it is not the patient's own). The answer is the complaint's number
// and its reply due date, never the patient. One Idempotency-Key per attempt. It goes to the head of the department; the visit or stay it is about is not offered here.
import { useState } from "react";
import { Alert, Button, Card, Checkbox, Group, NativeSelect, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { COMPLAINT_LIMITS, PAPER_BACK_DAYS, recordRequest } from "@his/shared/contracts/complaints";
import { addDays, hospitalDate } from "@his/shared/dates";
import { PageHeader } from "../../../../shared/PageHeader.jsx";
import { formatDay } from "../../../../shared/when.js";
import { useAttemptKey } from "../../../inpatient/attempt.js";
import { complaintRefusalText } from "../words.js";
import { useRecordComplaint, useRecordLookups } from "./record.queries.js";

const blank = { departmentId: "", uhid: "", category: "", receivedVia: "", receivedOn: null, text: "", wantsContact: false, contactNumber: "" };

export function RecordComplaintPage() {
  const today = hospitalDate();
  const lookups = useRecordLookups();
  const record = useRecordComplaint();
  const attempt = useAttemptKey();
  const [form, setForm] = useState({ ...blank, receivedOn: today });
  const [problem, setProblem] = useState(null);
  const [saved, setSaved] = useState(null);
  const data = lookups.data;
  const set = (name) => (e) => setForm({ ...form, [name]: e.currentTarget.value });

  function submit(e) {
    e.preventDefault();
    if (record.isPending) return;
    record.reset();
    const parsed = recordRequest.safeParse({
      departmentId: form.departmentId,
      uhid: form.uhid.trim(),
      category: form.category,
      receivedVia: form.receivedVia,
      receivedOn: form.receivedOn,
      text: form.text.trim(),
      wantsContact: form.wantsContact,
      contactNumber: form.wantsContact ? form.contactNumber.trim() : "",
    });
    if (!parsed.success) return setProblem(parsed.error.issues[0]?.message ?? "Check the form");
    setProblem(null);
    record.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: ({ complaint }) => {
          attempt.renew();
          setSaved(complaint);
          setForm({ ...blank, receivedOn: today });
        },
      },
    );
  }

  return (
    <Stack maw={720}>
      <PageHeader title="Record a complaint">
        <Text size="sm" c="dimmed">
          Write down a complaint someone made in person, by phone, by letter or by email. It goes to the head of the department.
        </Text>
      </PageHeader>
      {saved && (
        <Alert color="green" title="Complaint recorded" role="status" withCloseButton onClose={() => setSaved(null)}>
          Complaint {saved.number} was recorded for {saved.department.name}. A reply is due by {formatDay(saved.replyDueOn)}.
        </Alert>
      )}
      <Card withBorder component="form" onSubmit={submit} noValidate>
        <Stack gap="sm">
          {lookups.isError && (
            <Alert color="red" role="alert">
              {complaintRefusalText(lookups.error)}
            </Alert>
          )}
          <NativeSelect
            label="Department"
            description="The department the complaint is about."
            name="departmentId"
            withAsterisk
            data={[{ value: "", label: "Choose the department" }, ...(data?.departments ?? []).map((d) => ({ value: d.id, label: d.name }))]}
            value={form.departmentId}
            onChange={set("departmentId")}
            disabled={record.isPending}
          />
          <TextInput label="Patient UHID" description="Optional. Only if the complaint is about one patient." name="uhid" maxLength={20} autoComplete="off" value={form.uhid} onChange={set("uhid")} disabled={record.isPending} />
          <NativeSelect
            label="Kind of complaint"
            name="category"
            withAsterisk
            data={[{ value: "", label: "Choose the kind of complaint" }, ...(data?.categories ?? []).map((c) => ({ value: c.value, label: c.label }))]}
            value={form.category}
            onChange={set("category")}
            disabled={record.isPending}
          />
          <NativeSelect
            label="Received"
            name="receivedVia"
            withAsterisk
            data={[{ value: "", label: "Choose how it was received" }, ...(data?.receivedVia ?? []).map((c) => ({ value: c.value, label: c.label }))]}
            value={form.receivedVia}
            onChange={set("receivedVia")}
            disabled={record.isPending}
          />
          <TextInput
            type="date"
            label="Date received"
            description={`Today, or up to ${PAPER_BACK_DAYS} days ago.`}
            name="receivedOn"
            withAsterisk
            min={addDays(today, -PAPER_BACK_DAYS)}
            max={today}
            value={form.receivedOn}
            onChange={set("receivedOn")}
            disabled={record.isPending}
          />
          <Textarea
            label="The complaint"
            description={`In the complainant's words. At least ${COMPLAINT_LIMITS.textMin} characters.`}
            name="text"
            withAsterisk
            autosize
            minRows={4}
            maxLength={COMPLAINT_LIMITS.textMax}
            value={form.text}
            onChange={set("text")}
            disabled={record.isPending}
          />
          <Checkbox label="The complainant wants to be contacted" checked={form.wantsContact} onChange={(e) => setForm({ ...form, wantsContact: e.currentTarget.checked })} disabled={record.isPending} />
          {form.wantsContact && (
            <TextInput
              label="Contact number"
              description="Optional. A 10-digit number, when it is not the patient's own."
              name="contactNumber"
              inputMode="numeric"
              maxLength={COMPLAINT_LIMITS.contactDigits}
              autoComplete="off"
              value={form.contactNumber}
              onChange={set("contactNumber")}
              disabled={record.isPending}
            />
          )}
          {(problem || record.isError) && (
            <Alert color="red" role="alert">
              {problem ?? complaintRefusalText(record.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button type="submit" loading={record.isPending}>
              Record complaint
            </Button>
          </Group>
        </Stack>
      </Card>
    </Stack>
  );
}
