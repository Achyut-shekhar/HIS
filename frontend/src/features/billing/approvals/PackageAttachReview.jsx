// What the approver reads before deciding attaching or removing a package (the detail of GET /approvals/:id for billing.package_attach, one
// kind with an operation ATTACH or REMOVE): the patient and IP number, the package and its version, the payer's price (frozen when it is
// approved) and the bed days, and the reason. Approving makes a final bill already made not current: it has to be made again.
// Detail shape read (as the server sends it): { packageProposal: { operation, reason, admission: { ipNo, patient }, package: { code, name } | null,
//   versionNo, priceList: { name }, pricePaise, version: { bedDays, bedClass, exclusionsNote, inclusions } | null }, stale: refusal code | null }.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { BED_CLASS_LABELS } from "@his/shared/inpatient-rules";
import { ATTACH_OPERATION_LABELS } from "@his/shared/package-rules";
import { formatUhid } from "@his/shared/uhid";
import { Money } from "../../../shared/Money.jsx";
import { inclusionWords } from "../packages/InclusionText.jsx";
import { Fact } from "./Fact.jsx";

export function PackageAttachReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const pp = answer?.packageProposal ?? {};
  const a = { ...pp, ...(pp.version ?? {}), patient: pp.admission?.patient, ipNo: pp.admission?.ipNo, priceListName: pp.priceList?.name };
  const removing = a.operation === "REMOVE";
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="What">{ATTACH_OPERATION_LABELS[a.operation] ?? ""}</Fact>
          <Fact label="Patient">
            {a.patient?.fullName}
            {a.patient?.uhid ? ` (UHID ${formatUhid(a.patient.uhid)})` : ""}
          </Fact>
          {a.ipNo && <Fact label="IP number">{a.ipNo}</Fact>}
          {a.package && (
            <Fact label="Package">
              {a.package.name} ({a.package.code}){a.versionNo ? `, version ${a.versionNo}` : ""}
            </Fact>
          )}
          {a.pricePaise !== undefined && a.pricePaise !== null && (
            <Fact label={a.priceListName ? `Package price (${a.priceListName})` : "Package price"}>
              <Money paise={a.pricePaise} fw={700} />
            </Fact>
          )}
          {a.bedDays ? (
            <Fact label="Included bed days">
              {a.bedDays}
              {a.bedClass ? ` in ${BED_CLASS_LABELS[a.bedClass] ?? a.bedClass} or a lower class` : ""}
            </Fact>
          ) : null}
          {(a.inclusions ?? [])
            .filter((i) => i.kind !== "BED_DAYS")
            .map((i) => (
              <Fact key={i.id ?? `${i.kind}-${i.serviceCode ?? i.category ?? ""}`} label="Includes">
                {inclusionWords(i)}
              </Fact>
            ))}
          {a.reason && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Reason:
              </Text>{" "}
              {a.reason}
            </Text>
          )}
        </Stack>
      </Paper>
      {!decided && (
        <Alert color="gray" role="note">
          {removing
            ? "Approving takes the package off this admission: every line goes back to its own price. A final bill already made is no longer current and has to be made again."
            : "Approving freezes this price for the admission and covers what the package includes. A final bill already made is no longer current and has to be made again."}
        </Alert>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          The stay, the package or the payer's price changed since this was proposed. Reject this request.
        </Alert>
      )}
    </Stack>
  );
}
