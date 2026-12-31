// The feedback card on a completed OPD visit and on an ended stay (slice 35): the status line (from POST /quality/feedback/sources/status), Feedback slip (makes a
// link, then prints the slip with its QR code) and Paper feedback form. Shown only to a holder of quality.feedback.slip; each button only when the server says it
// may be used (canPrint, canEnterPaper). The slip's link lives in this component until it has printed, then is dropped. A repeated request of the same attempt
// answers no link (url null): the card then says to print again, and the next press makes a new slip (which voids the earlier one).
// source: { kind: "OPD_VISIT", encounterId } or { kind: "DISCHARGE", admissionId }.
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Card, Group, Stack, Text, Title } from "@mantine/core";
import { IconFileText, IconPrinter } from "@tabler/icons-react";
import { SLIP_WINDOW_DAYS, linkRequest } from "@his/shared/contracts/feedback";
import { addDays } from "@his/shared/dates";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatDay } from "../../../shared/when.js";
import { useAttemptKey } from "../../inpatient/attempt.js";
import { useAuth } from "../../platform/auth/index.js";
import { QUALITY_PERMISSIONS } from "../permissions.js";
import { FeedbackSlip } from "./FeedbackSlip.jsx";
import { PaperFeedbackModal } from "./PaperFeedbackModal.jsx";
import { useMakeSlip, useSourceStatus } from "./feedback.queries.js";
import { feedbackChannelWords, feedbackRefusalText, slipRefusalWords } from "./words.js";

export const PRINT_AGAIN_TEXT = "The link of that slip cannot be shown again. Press Feedback slip to print a new one; the earlier slip stops working.";

/** The status line of a visit or stay. */
export function statusLine(status) {
  if (status.state === "ANSWERED") {
    const by = status.response?.channel ? ` (${feedbackChannelWords(status.response.channel).toLowerCase()})` : "";
    return `Feedback received on ${formatDay(status.response?.receivedOn)}${by}.`;
  }
  if (status.state === "OPEN_LINK") return `Slip printed, valid until ${formatDay(status.openLinkExpiresOn)}.`;
  if (status.state === "ELIGIBLE") return status.lastSlipDay ? `No feedback yet. A slip can be printed until ${formatDay(status.lastSlipDay)}.` : "No feedback yet.";
  return slipRefusalWords(status.refusal) || "No feedback slip can be made.";
}

export function FeedbackActions({ source }) {
  const { can } = useAuth();
  const allowed = can(QUALITY_PERMISSIONS.feedbackSlip);
  const status = useSourceStatus(source, { enabled: allowed });
  const make = useMakeSlip(source);
  const attempt = useAttemptKey();
  const { printing, print } = usePrint();
  const [link, setLink] = useState(null);
  const [again, setAgain] = useState(false);
  const [paper, setPaper] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!allowed) return null;

  function makeSlip() {
    if (make.isPending) return;
    make.reset();
    setAgain(false);
    const body = linkRequest.parse({ source });
    make.mutate(
      { body, idempotencyKey: attempt.keyFor(body) },
      {
        onSuccess: (answer) => {
          attempt.renew();
          if (!answer.url) return setAgain(true);
          setLink(answer);
          // Not inside the callback's render: print() renders the slip with flushSync.
          timer.current = setTimeout(() => {
            print("feedback");
            setLink(null);
          }, 0);
        },
      },
    );
  }

  const data = status.data;
  return (
    <Card withBorder aria-label="Feedback">
      <Stack gap="xs">
        <Title order={3} size="h4">
          Feedback
        </Title>
        {status.isPending && <Text size="sm">Reading the feedback status...</Text>}
        {status.isError && (
          <Alert color="red" role="alert">
            {feedbackRefusalText(status.error)}
          </Alert>
        )}
        {data && <Text size="sm">{statusLine(data)}</Text>}
        {again && (
          <Alert color="yellow" role="status">
            {PRINT_AGAIN_TEXT}
          </Alert>
        )}
        {make.isError && (
          <Alert color="red" role="alert">
            {feedbackRefusalText(make.error)}
          </Alert>
        )}
        {data && (data.canPrint || data.canEnterPaper) && (
          <Group>
            {data.canPrint && (
              <Button variant="light" leftSection={<IconPrinter size={14} aria-hidden="true" />} loading={make.isPending} onClick={makeSlip}>
                Feedback slip
              </Button>
            )}
            {data.canEnterPaper && (
              <Button variant="light" leftSection={<IconFileText size={14} aria-hidden="true" />} onClick={() => setPaper(true)}>
                Paper feedback form
              </Button>
            )}
          </Group>
        )}
      </Stack>
      {paper && <PaperFeedbackModal source={source} serviceDate={data?.lastSlipDay ? addDays(data.lastSlipDay, -SLIP_WINDOW_DAYS) : null} opened onClose={() => setPaper(false)} />}
      {printing === "feedback" && link && (
        <PrintRoot>
          <FeedbackSlip link={link} />
        </PrintRoot>
      )}
    </Card>
  );
}
