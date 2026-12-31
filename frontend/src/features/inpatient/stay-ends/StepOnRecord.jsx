// A step dialog opened from a list that does not carry the record's row version (the Stay ends page, the Discharges board): the record is read
// first (GET /inpatient/end-records/:id), then the step's own dialog opens with it. The server refuses a version that moved.
import { Alert, Button, Group, Loader, Modal, Stack, Text } from "@mantine/core";
import { AcknowledgeDialog, BodyHandoverDialog, EndDepartureDialog, RegistrarReportDialog } from "./StepDialogs.jsx";
import { useEndRecord } from "./stay-ends.queries.js";
import { stayEndRefusalText } from "./words.js";

const DIALOGS = { acknowledge: AcknowledgeDialog, left: EndDepartureDialog, registrar: RegistrarReportDialog, handover: BodyHandoverDialog };
// A step that follows the record's own flag (the list row does not carry it): the dialog opens only when the server says the caller may.
const FLAG = { registrar: "recordRegistrarReport", handover: "recordBodyHandover" };

/** step: "acknowledge" | "left" | "registrar" | "handover". onClose() closes it; the lists read again by themselves after the write. */
export function StepOnRecord({ endRecordId, step, onClose }) {
  const query = useEndRecord(endRecordId);
  const Dialog = DIALOGS[step];
  const record = query.data?.endRecord;
  const blocked = record && FLAG[step] && record.youCan?.[FLAG[step]] !== true;
  if (record && !blocked) return <Dialog record={record} onClose={onClose} />;
  return (
    <Modal opened centered onClose={onClose} title="Reading the record">
      <Stack>
        {blocked ? (
          <Alert color="gray" role="status">
            <Text size="sm">This step cannot be recorded on this record now (it may be done already, or it is not yours to do).</Text>
          </Alert>
        ) : query.error ? (
          <Alert color="red" role="alert">
            <Text size="sm">{stayEndRefusalText(query.error)}</Text>
          </Alert>
        ) : (
          <Loader size="sm" />
        )}
        <Group>
          <Button variant="subtle" color="gray" onClick={onClose}>
            Close
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
