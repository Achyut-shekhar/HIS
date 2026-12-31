// The leave request form, for myself (My shifts and leave: /hr/me/leave) and for someone else (Record leave, HR: /hr/leave): the kind, the first and last
// day, an optional reason, then the rostered shifts inside the dates (draft and published rosters) with a cover picker for each, from the cover options the
// server offers (free, rosterable people the same roster could take). The dates are checked here with the shared rule and the request with the shared
// schema, but the server decides. One Idempotency-Key per attempt. The reason goes in the request body only. Sending raises a request for approval;
// the screen says who will decide only in general words (the server picks the decider).
import { useEffect, useState } from "react";
import { Alert, Button, Group, NativeSelect, Stack, Table, Text, Textarea, TextInput } from "@mantine/core";
import { hospitalDate } from "@his/shared/dates";
import { LEAVE_MAX_DAYS, LEAVE_REASON_MAX, LEAVE_TYPES, LEAVE_TYPE_LABELS, leaveDateProblem, recordLeaveRequest, requestLeaveRequest } from "@his/shared/contracts/workforce";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { leaveTypeWords, workforceRefusalText } from "../words.js";
import { useCoverOptions, useRecordLeave, useRequestLeave } from "./leave.queries.js";
import { dayAndShift, QueryState, timesOf } from "./parts.jsx";

const DATE_PROBLEM_TEXT = Object.freeze({
  BAD_DATES: "Choose both days.",
  TO_BEFORE_FROM: "The last day is before the first day.",
  TOO_LONG: `Leave is at most ${LEAVE_MAX_DAYS} days.`,
  TOO_EARLY: "Sick leave may start up to 7 days back; other leave starts today or later.",
});

const TYPE_OPTIONS = LEAVE_TYPES.map((t) => ({ value: t, label: LEAVE_TYPE_LABELS[t] }));

/**
 * staff: null for myself; { id, fullName } for Record leave (the form waits for it). onSent(answer): the 201 answer ({ leave, approvalRequest }).
 * today: the hospital date (default now).
 */
export function LeaveForm({ staff = null, onSent, onCancel = null, today = hospitalDate(new Date()) }) {
  const self = staff === null;
  const request = useRequestLeave();
  const record = useRecordLeave();
  const mutation = self ? request : record;
  const attempt = useAttemptKey();
  const [type, setType] = useState("CASUAL");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [covers, setCovers] = useState({}); // entryId -> coverStaffId
  const [problem, setProblem] = useState(null);

  const dateProblem = from && to ? leaveDateProblem(type, from, to, today) : null;
  const range = from && to && dateProblem === null ? { from, to } : null;
  const options = useCoverOptions({ staffId: self ? null : (staff?.id ?? ""), range: self || staff ? range : null });
  const shifts = range && options.isSuccess ? options.data.shifts : [];

  // A change of dates or kind starts the covers again: they belong to the shifts of those dates.
  useEffect(() => {
    setCovers({});
  }, [from, to, staff?.id]);

  const chosenCovers = Object.entries(covers)
    .filter(([entryId, coverStaffId]) => coverStaffId && shifts.some((s) => s.entryId === entryId && s.options.some((o) => o.id === coverStaffId)))
    .map(([entryId, coverStaffId]) => ({ entryId, coverStaffId }));

  function submit() {
    if (mutation.isPending) return;
    const fields = { type, from, to, reason: reason.trim() === "" ? null : reason.trim(), covers: chosenCovers };
    const parsed = (self ? requestLeaveRequest : recordLeaveRequest).safeParse(self ? fields : { staffId: staff?.id, ...fields });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? "Check the form");
      return;
    }
    if (dateProblem) {
      setProblem(DATE_PROBLEM_TEXT[dateProblem]);
      return;
    }
    setProblem(null);
    mutation.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          onSent(answer);
        },
      },
    );
  }

  const uncovered = shifts.filter((s) => !covers[s.entryId]).length;
  return (
    <form
      noValidate
      aria-label={self ? "Request leave" : "Record leave"}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Stack gap="sm">
        <Group align="flex-start" gap="sm">
          <NativeSelect label="Kind of leave" data={TYPE_OPTIONS} value={type} onChange={(e) => setType(e.currentTarget.value)} disabled={mutation.isPending} w={200} />
          <TextInput type="date" label="First day" name="from" value={from} onChange={(e) => setFrom(e.currentTarget.value)} disabled={mutation.isPending} w={180} />
          <TextInput type="date" label="Last day" name="to" value={to} onChange={(e) => setTo(e.currentTarget.value)} disabled={mutation.isPending} w={180} />
        </Group>
        {dateProblem && (
          <Alert color="orange" role="alert">
            {DATE_PROBLEM_TEXT[dateProblem]}
          </Alert>
        )}
        <Textarea
          label="Reason (optional)"
          description="Only you, HR and the person who decides can read this. It never appears on a roster."
          autosize
          minRows={2}
          maxLength={LEAVE_REASON_MAX}
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          disabled={mutation.isPending}
        />

        {range && (
          <Stack gap="xs">
            <Text fw={600}>{self ? "Your shifts in these dates" : "Their shifts in these dates"}</Text>
            <QueryState query={options} what="the shifts" />
            {options.isSuccess && shifts.length === 0 && (
              <Text size="sm" c="dimmed" role="status">
                {self ? "You have no rostered shift in these dates, so no cover is needed." : "They have no rostered shift in these dates, so no cover is needed."}
              </Text>
            )}
            {shifts.length > 0 && (
              <>
                <Table withTableBorder aria-label="Shifts in the leave dates">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Shift</Table.Th>
                      <Table.Th>Time</Table.Th>
                      <Table.Th>Where</Table.Th>
                      <Table.Th>Cover</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {shifts.map((s) => (
                      <Table.Tr key={s.entryId}>
                        <Table.Td>
                          {dayAndShift(s)}
                          {!s.published && (
                            <Text span size="xs" c="dimmed">
                              {" "}
                              (draft roster)
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>{timesOf(s)}</Table.Td>
                        <Table.Td>{s.scopeName}</Table.Td>
                        <Table.Td>
                          <NativeSelect
                            aria-label={`Cover for ${dayAndShift(s)}`}
                            data={[{ value: "", label: s.options.length === 0 ? "No one is free" : "No cover" }, ...s.options.map((o) => ({ value: o.id, label: o.fullName }))]}
                            value={covers[s.entryId] ?? ""}
                            onChange={(e) => {
                              const { value } = e.currentTarget;
                              setCovers((c) => ({ ...c, [s.entryId]: value }));
                            }}
                            disabled={mutation.isPending}
                          />
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
                {uncovered > 0 && (
                  <Text size="sm" c="dimmed" role="status">
                    {uncovered === 1 ? "1 shift has no cover" : `${uncovered} shifts have no cover`}. They show as short-staffed on the roster if the leave is approved.
                  </Text>
                )}
              </>
            )}
          </Stack>
        )}

        {problem && (
          <Alert color="red" role="alert">
            {problem}
          </Alert>
        )}
        {mutation.isError && (
          <Alert color="red" role="alert">
            {workforceRefusalText(mutation.error)}
          </Alert>
        )}
        <Group>
          <Button type="submit" loading={mutation.isPending} disabled={!self && !staff}>
            {self ? "Send leave request" : "Record leave"}
          </Button>
          {onCancel && (
            <Button type="button" variant="subtle" color="gray" onClick={onCancel} disabled={mutation.isPending}>
              Cancel
            </Button>
          )}
        </Group>
        <Text size="xs" c="dimmed">
          {leaveTypeWords(type)} leave goes to the person who decides leave for the staff member. It counts only once it is approved.
        </Text>
      </Stack>
    </form>
  );
}
