// "Change payer" on the admission page and the inpatient bill page (Billing 1): the billing executive proposes a different payer (Cash
// or a panel) with a reason of 20 or more characters; the billing head decides in the Approvals inbox. It is possible only before any charge
// is posted and before any bill is made, while the patient is admitted: the server says when it is not (the words come from its reason).
// Nothing is typed as a price. One Idempotency-Key per attempt, so a Retry after "Not sure this was saved" never proposes twice.
import { useState } from "react";
import { Button, NativeSelect, Text } from "@mantine/core";
import { payerChangeRequest } from "@his/shared/contracts/packages";
import { useAuth } from "../../platform/auth/index.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { usePayers, useProposePayerChange } from "../packages/packages.queries.js";
import { issuesByField, ProposalDialog } from "../packages/ProposalDialog.jsx";
import { PROPOSAL_SENT_TEXT, payerChangeRefusalText } from "../packages/words.js";
import { payerLabel } from "../words.js";

// The stays a payer can still change in (the server checks again and says why not).
const OPEN_STATUSES = Object.freeze(["STARTED", "ALLOTTED", "IN_WARD"]);

/** The payers the admission can change to: never its current one (Cash included: a cash admission is not offered Cash). */
export const otherPayers = (payers, { currentPriceListId = null, currentPayerType = null } = {}) =>
  payers.filter((p) => p.id !== currentPriceListId && !(currentPayerType === "CASH" && p.payerType === "CASH"));

function ChangePayerDialog({ admissionId, currentPriceListId, currentPayerType, onClose, onSent }) {
  const payers = usePayers();
  const propose = useProposePayerChange(admissionId);
  const [priceListId, setPriceListId] = useState("");
  const list = otherPayers(payers.data?.payers ?? [], { currentPriceListId, currentPayerType });
  return (
    <ProposalDialog
      title="Change payer"
      intro="The billing head decides. Nothing changes until it is approved. The payer can change only while no charge is posted and no bill is made. Charges already posted keep their prices."
      reasonLabel="Why does the payer change?"
      mutation={propose}
      refusalText={payerChangeRefusalText}
      check={(reason) => {
        const parsed = payerChangeRequest.safeParse({ priceListId, reason });
        return parsed.success ? { body: parsed.data } : { errors: issuesByField(parsed.error) };
      }}
      onClose={onClose}
      onSent={onSent}
    >
      {({ errors, pending }) => (
        <NativeSelect
          label="New payer"
          data={[{ value: "", label: payers.isPending ? "Reading the payers..." : "Choose the payer" }, ...list.map((p) => ({ value: p.id, label: p.payerType === "CASH" ? "Cash" : `${p.name} (${payerLabel(p.payerType)})` }))]}
          value={priceListId}
          error={errors.priceListId}
          disabled={pending}
          withAsterisk
          onChange={(e) => setPriceListId(e.currentTarget.value)}
        />
      )}
    </ProposalDialog>
  );
}

/**
 * The button and its dialog. status: the admission's status (the button is for a stay that is open). `youCan` is the server's flag when it
 * sends one (false hides the button). After a proposal the screen says it was sent.
 */
export function ChangePayerButton({ admissionId, status, currentPriceListId = null, currentPayerType = null, youCan = undefined }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  if (!can(BILLING_PERMISSIONS.payerChangePropose, { hospitalWide: true }) || youCan === false || !OPEN_STATUSES.includes(status)) return null;
  return (
    <>
      <Button variant="default" size="xs" onClick={() => setOpen(true)}>
        Change payer
      </Button>
      {sent && (
        <Text size="xs" c="dimmed" role="status">
          Payer change sent to the billing head. {PROPOSAL_SENT_TEXT}
        </Text>
      )}
      {open && (
        <ChangePayerDialog
          admissionId={admissionId}
          currentPriceListId={currentPriceListId}
          currentPayerType={currentPayerType}
          onClose={() => setOpen(false)}
          onSent={() => {
            setOpen(false);
            setSent(true);
          }}
        />
      )}
    </>
  );
}
