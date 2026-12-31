// Merge records: the steps of proposing a merge of two records of the same person (patients.merge.propose).
//   1. Search for the other record (the same one-box search as Find a patient), or arrive with it chosen (the emergency
//      case page's "Propose merge into UHID X").
//   2. Side by side: the two records, and Which record stays (default: the known record, then the older one; the
//      emergency case page starts with the noted record staying). Choosing the other record to stay reads the
//      preview again, because the clashes depend on it.
//   3. Clashes: blocking ones in red (Propose merge stays off until they are gone), warnings each with a tick-box.
//   4. A reason, then Propose merge. A second person approves it from their inbox; until then both records say
//      "A merge is waiting for approval".
// One Idempotency-Key per attempt; any change of the records, the choice, the ticks or the reason starts a new attempt.
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Group, Radio, Stack, Text, Textarea, Title } from "@mantine/core";
import { proposeMergeRequest } from "@his/shared/contracts/patient-merge";
import { defaultSurvivor, MERGE_REASON_MAX, unacknowledgedWarnings } from "@his/shared/patient-merge-rules";
import { formatUhid } from "@his/shared/uhid";
import { hospitalDate } from "@his/shared/dates";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { useLookupPatients } from "../patients.queries.js";
import { PatientPicker } from "../search/PatientPicker.jsx";
import { parseSearchInput } from "../search/parse-search.js";
import { ClashList, SideBySide } from "./MergePreview.jsx";
import { isMergeStale, mergeRefusalText } from "./merge-words.js";
import { usePreviewMerge, useProposeMerge } from "./merge.queries.js";

export const WAITING_NOTICE = "A merge is waiting for approval";

/**
 * `thisId`: the record the screen is about. `otherId` (optional): the other record, already chosen (the preview opens at
 * once). `stays` ("this" | "other", optional): which record stays to begin with; else the default rule decides.
 * `onProposed()` is called once the proposal is sent.
 */
export function ProposeMergeFlow({ thisId, otherId: givenOther = null, otherUhid = null, stays = null, onProposed = () => {} }) {
  const lookup = useLookupPatients();
  const preview = usePreviewMerge();
  const propose = useProposeMerge();
  const keyRef = useRef(newAttemptKey());
  const [otherId, setOtherId] = useState(givenOther);
  const [choice, setChoice] = useState(null); // "this" | "other": which record stays
  const [view, setView] = useState(null); // the Preview answer
  const [acknowledged, setAcknowledged] = useState([]);
  const [reason, setReason] = useState("");
  const [sent, setSent] = useState(false);
  const started = useRef(false);

  const restart = () => {
    keyRef.current = newAttemptKey();
    propose.reset();
  };

  function load(other, side, auto) {
    const ids = side === "other" ? { survivorId: other, mergedId: thisId } : { survivorId: thisId, mergedId: other };
    preview.mutate(ids, {
      onSuccess: ({ preview: p }) => {
        if (auto) {
          const winner = defaultSurvivor(p.survivor, p.merged) === "A" ? side : side === "this" ? "other" : "this";
          if (winner !== side) return load(other, winner, false);
        }
        setChoice(side);
        setView(p);
        setAcknowledged([]);
        restart();
      },
    });
  }

  // The other record arrived chosen (by id, or by the UHID noted on an emergency case: found with the one-box search,
  // which answers the surviving record if that UHID was merged since): preview it once.
  useEffect(() => {
    if (started.current) return;
    if (givenOther) {
      started.current = true;
      load(givenOther, stays ?? "this", stays === null);
    } else if (otherUhid) {
      started.current = true;
      const parsed = parseSearchInput(otherUhid, hospitalDate());
      if (parsed.kind !== "search") return;
      lookup.mutate(
        { request: parsed.request },
        {
          onSuccess: ({ data }) => {
            if (data?.length !== 1) return;
            setOtherId(data[0].id);
            load(data[0].id, stays ?? "this", stays === null);
          },
        },
      );
    }
  }, [givenOther, otherUhid]);

  function pick(p) {
    setOtherId(p.id);
    setView(null);
    load(p.id, "this", true);
  }

  const warnings = view ? view.clashes.filter((c) => !c.blocking) : [];
  const blocking = view ? view.clashes.filter((c) => c.blocking) : [];
  const body = view
    ? {
        survivorId: view.survivor.id,
        mergedId: view.merged.id,
        survivorVersion: view.survivor.version,
        mergedVersion: view.merged.version,
        reason: reason.trim(),
        acknowledgedWarnings: acknowledged,
      }
    : null;
  const valid = body !== null && proposeMergeRequest.safeParse(body).success;
  const unticked = view ? unacknowledgedWarnings(warnings.map((c) => c.code), acknowledged) : [];
  const ready = valid && blocking.length === 0 && unticked.length === 0 && !propose.isPending && !sent;

  function send() {
    if (!ready) return;
    propose.mutate(
      { body, idempotencyKey: keyRef.current },
      {
        onSuccess: () => {
          setSent(true);
          onProposed();
        },
      },
    );
  }

  const toggle = (code) => {
    setAcknowledged((a) => (a.includes(code) ? a.filter((x) => x !== code) : [...a, code]));
    restart();
  };

  if (sent) {
    return (
      <Alert color="green" role="status" title="Merge proposed">
        {WAITING_NOTICE}: a second person must approve it. Both records show this until it is decided.
      </Alert>
    );
  }

  return (
    <Stack gap="sm">
      {otherUhid && !otherId && !lookup.isPending && (
        <Alert color="orange" role="alert">
          {lookup.error ? mergeRefusalText(lookup.error) : `The record with UHID ${formatUhid(otherUhid)} could not be found. Search for it below.`}
        </Alert>
      )}
      {(!otherUhid || (!otherId && !lookup.isPending)) && !otherId && <PatientPicker label="Search for the other record" onPick={pick} autoFocus />}
      {preview.error && (
        <Alert color="red" role="alert">
          {mergeRefusalText(preview.error)}
        </Alert>
      )}
      {view && (
        <Stack gap="sm">
          <SideBySide survivor={view.survivor} merged={view.merged} />
          <Radio.Group
            label="Which record stays"
            description="The other record is kept, read-only, and points to this one."
            value={choice}
            onChange={(side) => side !== choice && otherId && load(otherId, side, false)}
          >
            <Group mt="xs">
              {[
                ["this", choice === "this" ? view.survivor : view.merged],
                ["other", choice === "other" ? view.survivor : view.merged],
              ].map(([side, r]) => (
                <Radio key={side} value={side} label={`${r.fullName}, UHID ${formatUhid(r.uhid)}${r.isUnknown ? " (unknown patient)" : ""}`} />
              ))}
            </Group>
          </Radio.Group>
          <Title order={4}>Clashes</Title>
          <ClashList clashes={view.clashes} acknowledged={acknowledged} onToggle={toggle} />
          <Textarea
            label="Reason"
            description="Why these two records are the same person."
            maxLength={MERGE_REASON_MAX}
            autosize
            minRows={2}
            value={reason}
            onChange={(e) => {
              setReason(e.currentTarget.value);
              restart();
            }}
          />
          {propose.error && (
            <Alert color="red" role="alert">
              <Group justify="space-between">
                <Text size="sm">{mergeRefusalText(propose.error)}</Text>
                {isMergeStale(propose.error) && otherId && (
                  <Button size="xs" variant="light" onClick={() => load(otherId, choice, false)}>
                    Read the records again
                  </Button>
                )}
              </Group>
            </Alert>
          )}
          <Group>
            <Button onClick={send} disabled={!ready} loading={propose.isPending}>
              Propose merge
            </Button>
            {blocking.length > 0 && (
              <Text size="sm" c="red.8">
                Resolve the red lines first.
              </Text>
            )}
          </Group>
        </Stack>
      )}
    </Stack>
  );
}
