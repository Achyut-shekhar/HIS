// Under the case's status, for a patient identified as someone who already has a UHID: Propose merge into UHID X
// (patients.merge.propose, hospital-wide). It opens the Merge records steps prefilled: the record that stays is the one
// with the noted UHID, the record merged into it is this case's temporary one. Hidden when a merge or reversal of this
// record is waiting for approval (it says so) and once the record is merged (it says where).
import { useState } from "react";
import { Button, Stack, Text } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { PATIENT_PERMISSIONS, ProposeMergeFlow, usePatient, WAITING_NOTICE } from "../../patients/index.js";
import { useAuth } from "../../platform/auth/index.js";

export function ProposeMergeCard({ kase: c }) {
  const { can } = useAuth();
  const may = can(PATIENT_PERMISSIONS.mergePropose, { hospitalWide: true });
  const record = usePatient(c.patient.id, { enabled: may });
  const [open, setOpen] = useState(false);
  if (!may || !record.data) return null;
  const p = record.data;
  if (p.status === "MERGED") {
    return (
      <Text size="sm" role="status">
        This temporary record was merged into UHID {p.mergedInto ? formatUhid(p.mergedInto.uhid) : "another record"}.
      </Text>
    );
  }
  if (p.mergePending) {
    return (
      <Text size="sm" role="status">
        {WAITING_NOTICE}.
      </Text>
    );
  }
  return (
    <Stack gap="xs" aria-label="Merge into the noted record">
      {!open && <Button variant="light" onClick={() => setOpen(true)}>{`Propose merge into UHID ${formatUhid(c.notedUhid)}`}</Button>}
      {open && <ProposeMergeFlow thisId={c.patient.id} otherUhid={c.notedUhid} stays="other" />}
    </Stack>
  );
}
