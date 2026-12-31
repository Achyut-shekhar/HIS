// Publish a draft roster. Every shift below the target must be acknowledged with a note (at least 10 characters); the server refuses otherwise (409
// roster_shortfall lists what is missing, and any it lists that this screen did not know are asked for too). One send, carrying the roster's version.
import { useState } from "react";
import { Text } from "@mantine/core";
import { publishRosterRequest } from "@his/shared/contracts/workforce";
import { PROBLEM } from "@his/shared/problems";
import { AckNotes, ackKey, readAcks } from "./AckNotes.jsx";
import { RosterDialog } from "./RosterDialog.jsx";
import { rosterRefusalText } from "./refusal.js";
import { usePublishRoster } from "./rosters.queries.js";

export function PublishDialog({ roster, onClose, onDone }) {
  const publish = usePublishRoster();
  const [notes, setNotes] = useState({});
  const [errors, setErrors] = useState({});
  const known = roster.shortfalls.filter((s) => !s.acknowledged);
  const extra = publish.error?.code === PROBLEM.ROSTER_SHORTFALL && Array.isArray(publish.error.problem?.shortfalls) ? publish.error.problem.shortfalls : [];
  const missing = [...known, ...extra.filter((s) => !known.some((k) => ackKey(k) === ackKey(s)))];

  function send(body) {
    publish.mutate({ rosterId: roster.id, body }, { onSuccess: onDone });
  }
  function submit() {
    const read = readAcks(missing, notes);
    if (read.errors) return setErrors(read.errors);
    const parsed = publishRosterRequest.safeParse({ version: roster.version, acknowledgements: read.acknowledgements });
    if (!parsed.success) return setErrors({});
    setErrors({});
    send(parsed.data);
  }
  return (
    <RosterDialog title="Publish this roster" confirmLabel="Publish" mutation={publish} refusalText={rosterRefusalText} onSubmit={submit} onRetry={() => publish.variables && send(publish.variables.body)} onClose={onClose}>
      {missing.length === 0 ? (
        <Text size="sm">Every shift has the staff the target asks for. Once published, the unit&apos;s nurses can see the roster, and it changes only by a leave, a swap or an amendment with a reason.</Text>
      ) : (
        <>
          <Text size="sm">
            {missing.length} {missing.length === 1 ? "shift has" : "shifts have"} fewer staff than the target. Write why each is acceptable before you publish.
          </Text>
          <AckNotes weekStart={roster.weekStart} shortfalls={missing} notes={notes} errors={errors} disabled={publish.isPending} onChange={setNotes} />
        </>
      )}
    </RosterDialog>
  );
}
