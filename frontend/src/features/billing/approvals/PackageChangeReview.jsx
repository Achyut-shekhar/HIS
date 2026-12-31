// What the approver reads before deciding a package change (the detail of GET /approvals/:id for billing.package_change): the kind of change
// (a new package, a new version, a package price for a payer, deactivating), the package, what is proposed and the reason. Old bills keep the
// version and price they were made with. A change is refused at approval when another change to the same package was approved after this
// one was proposed: the review says so while it is waiting.
// Detail shape read (as the server sends it): { packageChange: { op, package: { code, name } | null, code, name, description, version: { validFrom, bedDays,
//   bedClass, exclusionsNote, inclusions } | null, price: { priceListName, pricePaise, validFrom, validTo } | null, reason }, stale: refusal code | null }.
import { Alert, Paper, Stack, Text } from "@mantine/core";
import { BED_CLASS_LABELS } from "@his/shared/inpatient-rules";
import { PACKAGE_CHANGE_OP_LABELS } from "@his/shared/package-rules";
import { Money } from "../../../shared/Money.jsx";
import { formatDay } from "../../../shared/when.js";
import { inclusionWords } from "../packages/InclusionText.jsx";
import { ARROW } from "../words.js";
import { Fact } from "./Fact.jsx";

export function PackageChangeReview({ request, detail: answer }) {
  const decided = request.status !== "PENDING";
  const pc = answer?.packageChange ?? {};
  const c = { ...pc, ...(pc.price ?? {}) };
  const v = c.version ?? null;
  const target = c.package ?? (c.code ? { code: c.code, name: c.name } : null);
  return (
    <Stack gap="sm">
      <Paper withBorder p="sm">
        <Stack gap={6}>
          <Fact label="Change">{PACKAGE_CHANGE_OP_LABELS[c.op] ?? ""}</Fact>
          {target && (
            <Fact label="Package">
              {target.name} ({target.code})
            </Fact>
          )}
          {c.description && <Fact label="Description">{c.description}</Fact>}
          {c.op === "PRICE_SET" && (
            <>
              <Fact label="Payer">{c.priceListName}</Fact>
              <Fact label="Price">
                {c.oldPricePaise !== undefined && c.oldPricePaise !== null && (
                  <>
                    <Money paise={c.oldPricePaise} /> {ARROW}{" "}
                  </>
                )}
                <Money paise={c.pricePaise} fw={700} />
              </Fact>
              <Fact label="Applies">
                from {formatDay(c.validFrom)}
                {c.validTo ? ` to ${formatDay(c.validTo)}` : ", no end date"}
              </Fact>
            </>
          )}
          {v && (
            <>
              <Fact label="Valid from">{formatDay(v.validFrom)}</Fact>
              <Fact label="Included bed days">
                {v.bedDays} in {BED_CLASS_LABELS[v.bedClass] ?? v.bedClass} or a lower class
              </Fact>
              {(v.inclusions ?? [])
                .filter((i) => i.kind !== "BED_DAYS")
                .map((i, n) => (
                  <Fact key={n} label="Includes">
                    {inclusionWords(i)}
                  </Fact>
                ))}
              {v.exclusionsNote && <Fact label="Not included">{v.exclusionsNote}</Fact>}
            </>
          )}
          {c.reason && (
            <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
              <Text span fw={600}>
                Reason:
              </Text>{" "}
              {c.reason}
            </Text>
          )}
        </Stack>
      </Paper>
      {!decided && (
        <Alert color="gray" role="note">
          Bills already made keep the version and price they were made with.
        </Alert>
      )}
      {answer?.stale && !decided && (
        <Alert color="orange" role="status" title="Approving would now be refused">
          Another change to this package was approved after this one was proposed. Reject this request and propose it again.
        </Alert>
      )}
    </Stack>
  );
}
