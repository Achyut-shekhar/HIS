// Paper feedback form (slice 35): staff enter what the patient wrote on a paper form for one visit or stay. The date on the form (today back to 30 days), the
// overall score (required), the aspects of that kind of source, a comment, "the patient wants to make a complaint" with its words, and "may we contact them".
// POST /quality/feedback/paper with one Idempotency-Key per attempt. A complaint opened by the answers is named in the result. Nothing about the patient is asked.
import { useState } from "react";
import { Alert, Button, Checkbox, Group, Modal, NativeSelect, Radio, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { OVERALL_LABELS, FEEDBACK_LIMITS, FEEDBACK_SCORES, PAPER_BACK_DAYS, feedbackAspectList, paperDateProblem, paperRequest } from "@his/shared/contracts/feedback";
import { addDays, hospitalDate } from "@his/shared/dates";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { useEnterPaper } from "./feedback.queries.js";
import { feedbackRefusalText, paperDateProblemWords } from "./words.js";

/** The earliest date a form may carry: 30 days back, but never before the visit or the day the stay ended (serviceDate, when known). */
export function paperMinDate(today, serviceDate) {
  const back = addDays(today, -PAPER_BACK_DAYS);
  return serviceDate && serviceDate > back ? serviceDate : back;
}

export function PaperFeedbackModal({ source, serviceDate = null, opened, onClose }) {
  const today = hospitalDate();
  const minDate = paperMinDate(today, serviceDate);
  const enter = useEnterPaper(source);
  const attempt = useAttemptKey();
  const [receivedOn, setReceivedOn] = useState(today);
  const [overall, setOverall] = useState("");
  const [aspects, setAspects] = useState({});
  const [comment, setComment] = useState("");
  const [complaint, setComplaint] = useState(false);
  const [complaintText, setComplaintText] = useState("");
  const [wantsContact, setWantsContact] = useState(false);
  const [problem, setProblem] = useState(null);
  const [result, setResult] = useState(null);
  const list = feedbackAspectList(source.kind);

  function submit(e) {
    e.preventDefault();
    if (enter.isPending) return;
    enter.reset();
    const answers = {
      overall: overall === "" ? undefined : Number(overall),
      aspects: Object.fromEntries(Object.entries(aspects).filter(([, v]) => v !== "").map(([k, v]) => [k, Number(v)])),
      comment: comment.trim() === "" ? null : comment.trim(),
      wantsContact,
      complaint,
      complaintText: complaint ? complaintText.trim() : null,
    };
    const parsed = paperRequest.safeParse({ source, answers, receivedOn });
    if (!parsed.success) return setProblem(parsed.error.issues[0]?.message ?? "Check the form");
    const late = paperDateProblem(today, receivedOn, serviceDate);
    if (late) return setProblem(paperDateProblemWords(late));
    setProblem(null);
    enter.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          setResult(answer);
        },
      },
    );
  }

  return (
    <Modal opened={opened} onClose={onClose} title="Paper feedback form" size="lg" closeOnClickOutside={false}>
      {result ? (
        <Stack>
          <Alert color="green" role="status">
            The paper form is saved.
            {result.complaintNumber && ` A complaint was opened: ${result.complaintNumber}. It goes to the head of the department.`}
          </Alert>
          <Group justify="flex-end">
            <Button onClick={onClose}>Close</Button>
          </Group>
        </Stack>
      ) : (
        <Stack component="form" onSubmit={submit} noValidate gap="sm">
          <Text size="sm" c="dimmed">
            Enter what the patient wrote. Do not enter the patient's name.
          </Text>
          <TextInput
            type="date"
            label="Date on the form"
            description={minDate > addDays(today, -PAPER_BACK_DAYS) ? "Today, or back to the day of the visit or the day the stay ended." : `Today, or up to ${PAPER_BACK_DAYS} days ago.`}
            withAsterisk
            min={minDate}
            max={today}
            value={receivedOn}
            onChange={(e) => setReceivedOn(e.currentTarget.value)}
            disabled={enter.isPending}
          />
          <Radio.Group label="Overall" withAsterisk value={overall} onChange={setOverall}>
            <Group mt="xs" gap="md">
              {FEEDBACK_SCORES.map((s) => (
                <Radio key={s} value={String(s)} label={`${s} ${OVERALL_LABELS[s]}`} disabled={enter.isPending} />
              ))}
            </Group>
          </Radio.Group>
          {list.map((a) => (
            <NativeSelect
              key={a.key}
              label={a.label}
              description="Leave it as it is when the patient did not answer."
              data={[{ value: "", label: "Not answered" }, ...FEEDBACK_SCORES.map((s) => ({ value: String(s), label: `${s} ${OVERALL_LABELS[s]}` }))]}
              value={aspects[a.key] ?? ""}
              onChange={(e) => setAspects({ ...aspects, [a.key]: e.currentTarget.value })}
              disabled={enter.isPending}
            />
          ))}
          <Textarea label="Comment" description="Optional." autosize minRows={2} maxLength={FEEDBACK_LIMITS.commentMax} value={comment} onChange={(e) => setComment(e.currentTarget.value)} disabled={enter.isPending} />
          <Checkbox label="The patient wants to make a complaint" checked={complaint} onChange={(e) => setComplaint(e.currentTarget.checked)} disabled={enter.isPending} />
          {complaint && (
            <Textarea
              label="The complaint"
              withAsterisk
              autosize
              minRows={3}
              maxLength={FEEDBACK_LIMITS.complaintTextMax}
              description={`At least ${FEEDBACK_LIMITS.complaintTextMin} characters.`}
              value={complaintText}
              onChange={(e) => setComplaintText(e.currentTarget.value)}
              disabled={enter.isPending}
            />
          )}
          <Checkbox label="The patient may be contacted about this" checked={wantsContact} onChange={(e) => setWantsContact(e.currentTarget.checked)} disabled={enter.isPending} />
          {(problem || enter.isError) && (
            <Alert color="red" role="alert">
              {problem ?? feedbackRefusalText(enter.error)}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={enter.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={enter.isPending}>
              Save paper form
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
