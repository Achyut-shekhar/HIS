// Attach package and Remove package on the inpatient bill page. Both are proposals for the billing head (one approval kind, operation
// ATTACH or REMOVE). Attach carries only the package and a reason: the server picks the version in force and the payer's price on the
// admission date, and freezes it. No price is typed or sent.
import { useState } from "react";
import { NativeSelect } from "@mantine/core";
import { attachPackageRequest, removePackageRequest } from "@his/shared/contracts/packages";
import { usePackages, useProposeAttachPackage, useProposeRemovePackage } from "./packages.queries.js";
import { issuesByField, ProposalDialog } from "./ProposalDialog.jsx";
import { packageProposalRefusalText } from "./words.js";

export function AttachPackageDialog({ admissionId, onClose, onSent }) {
  const packages = usePackages({ status: "ACTIVE" });
  const propose = useProposeAttachPackage(admissionId);
  const [packageId, setPackageId] = useState("");
  const list = (packages.data?.packages ?? []).filter((p) => p.inForceVersionNo !== null);
  return (
    <ProposalDialog
      title="Attach package"
      intro="The billing head decides. The package price is the payer's price for the version in force on the admission date, frozen when it is attached. A final bill already made has to be made again."
      reasonLabel="Why is this package attached?"
      mutation={propose}
      refusalText={packageProposalRefusalText}
      check={(reason) => {
        const parsed = attachPackageRequest.safeParse({ packageId, reason });
        return parsed.success ? { body: parsed.data } : { errors: issuesByField(parsed.error) };
      }}
      onClose={onClose}
      onSent={onSent}
    >
      {({ errors, pending }) => (
        <NativeSelect
          label="Package"
          data={[{ value: "", label: packages.isPending ? "Reading the packages..." : "Choose the package" }, ...list.map((p) => ({ value: p.id, label: `${p.name} (${p.code})` }))]}
          value={packageId}
          error={errors.packageId}
          disabled={pending}
          withAsterisk
          onChange={(e) => setPackageId(e.currentTarget.value)}
        />
      )}
    </ProposalDialog>
  );
}

export function RemovePackageDialog({ admissionId, packageName, onClose, onSent }) {
  const propose = useProposeRemovePackage(admissionId);
  return (
    <ProposalDialog
      title="Remove package"
      intro={`The billing head decides. Removing ${packageName} returns every line to its own price. A final bill already made has to be made again.`}
      reasonLabel="Why is the package removed?"
      mutation={propose}
      refusalText={packageProposalRefusalText}
      check={(reason) => {
        const parsed = removePackageRequest.safeParse({ reason });
        return parsed.success ? { body: parsed.data } : { errors: issuesByField(parsed.error) };
      }}
      onClose={onClose}
      onSent={onSent}
    />
  );
}
