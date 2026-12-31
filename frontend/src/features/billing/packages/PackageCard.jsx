// The Package card of the inpatient bill page (Billing 1): the attached package with its version, the frozen price, the bed days and what it
// has covered so far, the limits used so far, a package waiting for approval, and Attach package / Remove package (proposals for the billing
// head). The card is the server's account: `account.package` and `account.pendingPackage`. Buttons need the permission, an open stay and no
// proposal waiting; the server checks again and says why not. A package is shown to anyone reading the bill, and the card is left out when
// nothing is attached or pending and the user cannot attach.
import { useState } from "react";
import { Alert, Button, Card, Group, Stack, Text, Title } from "@mantine/core";
import { ATTACH_OPERATION_LABELS } from "@his/shared/package-rules";
import { BED_CLASS_LABELS } from "@his/shared/inpatient-rules";
import { Money } from "../../../shared/Money.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useAuth } from "../../platform/auth/index.js";
import { BILLING_PERMISSIONS } from "../permissions.js";
import { LimitsList } from "./LimitsList.jsx";
import { AttachPackageDialog, RemovePackageDialog } from "./PackageDialogs.jsx";
import { PROPOSAL_SENT_TEXT } from "./words.js";

function Fact({ label, children }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {children}
    </div>
  );
}

export function PackageCard({ admissionId, account }) {
  const { can } = useAuth();
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);
  const pkg = account.package ?? null;
  const pending = account.pendingPackage ?? null;
  const livePass = account.gatePass && account.gatePass.status !== "VOID";
  // The stay must be open and no gate pass issued; the server's flag wins when it sends one.
  const open = account.status === "IN_WARD" && !livePass;
  const mayPropose = can(BILLING_PERMISSIONS.packageAttachPropose, { hospitalWide: true }) && open && !pending;
  // Attach and Remove have their own flags from the server: with a package attached, the attach flag is false and only the remove flag is true.
  const mayAttach = mayPropose && !pkg && account.youCan?.attachPackage !== false && can(BILLING_PERMISSIONS.packageRead, { hospitalWide: true });
  const mayRemove = mayPropose && pkg && account.youCan?.removePackage !== false;
  if (!pkg && !pending && !mayAttach) return null;
  return (
    <Card withBorder aria-label="Package">
      <Stack gap="sm">
        <Title order={3} size="h4">
          Package
        </Title>
        {notice && (
          <Alert color="green" role="status" withCloseButton onClose={() => setNotice(null)}>
            {notice}
          </Alert>
        )}
        {pkg ? (
          <>
            <Group gap="xl" align="flex-start">
              <Fact label="Package">
                <Text size="sm" fw={600}>
                  {pkg.package.name}{" "}
                  <Text span ff="monospace" size="xs" inherit c="dimmed">
                    {pkg.package.code}
                  </Text>
                </Text>
              </Fact>
              <Fact label="Version">
                <Text size="sm">{pkg.versionNo}</Text>
              </Fact>
              <Fact label={`Package price (${pkg.priceListName})`}>
                <Money paise={pkg.pricePaise} fw={700} />
              </Fact>
              <Fact label="Covered so far">
                <Money paise={pkg.coveredPaise} />
              </Fact>
            </Group>
            <Text size="sm">
              Includes {pkg.bedDays} bed {pkg.bedDays === 1 ? "day" : "days"} in {BED_CLASS_LABELS[pkg.bedClass] ?? pkg.bedClass} or a lower class. Attached {formatInstant(pkg.attachedAt)}.
            </Text>
            <LimitsList limits={pkg.limits} />
          </>
        ) : (
          !pending && (
            <Text size="sm" c="dimmed">
              No package is attached. Charges are billed at the payer's prices.
            </Text>
          )
        )}
        {pending && (
          <Alert color="orange" role="status" title="Waiting for approval">
            <Text size="sm">
              {ATTACH_OPERATION_LABELS[pending.operation] ?? pending.operation}
              {pending.package ? `: ${pending.package.name} (${pending.package.code})` : ""}. Proposed by {pending.proposedBy.fullName}, {formatInstant(pending.proposedAt)}. {PROPOSAL_SENT_TEXT}
            </Text>
            {pending.reason && (
              <Text size="xs" c="dimmed" mt={4}>
                Reason: {pending.reason}
              </Text>
            )}
          </Alert>
        )}
        <Group>
          {mayAttach && <Button onClick={() => setDialog("attach")}>Attach package</Button>}
          {mayRemove && (
            <Button variant="default" onClick={() => setDialog("remove")}>
              Remove package
            </Button>
          )}
        </Group>
      </Stack>
      {dialog === "attach" && (
        <AttachPackageDialog
          admissionId={admissionId}
          onClose={() => setDialog(null)}
          onSent={() => {
            setDialog(null);
            setNotice(`The package was sent to the billing head. ${PROPOSAL_SENT_TEXT}`);
          }}
        />
      )}
      {dialog === "remove" && pkg && (
        <RemovePackageDialog
          admissionId={admissionId}
          packageName={pkg.package.name}
          onClose={() => setDialog(null)}
          onSent={() => {
            setDialog(null);
            setNotice(`The removal was sent to the billing head. ${PROPOSAL_SENT_TEXT}`);
          }}
        />
      )}
    </Card>
  );
}
