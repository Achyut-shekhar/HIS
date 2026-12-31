// What the medical superintendent reads before deciding a formulary change (GET /approvals/:id, kind
// pharmacy.formulary_change): one table of old against new for the change's op. For dose rules, the rules of
// the version the change was written against and the same merge the server applies, rule by rule.
import { Alert, Table, Text } from "@mantine/core";
import { ERROR_TEXT, mergeDoseRules } from "@his/shared/contracts/masters";
import { DiffTable } from "../../../shared/masters/parts.jsx";
import { readDetail } from "../../../shared/masters/detail.js";
import { ReviewFrame } from "../../../shared/masters/ReviewFrame.jsx";
import { statusWords, YES_NO } from "../../../shared/masters/words.js";
import { formWords, kindWords, routeWords, scheduleLabel, unitWords } from "./formulary-form.js";

const terms = (list) => (list && list.length > 0 ? list.join(", ") : "");
const same = (v) => ({ before: v, after: v });

// The generic of a new medicine that uses an existing generic: the server's heading is "<generic> <strength> <form>".
function existingGenericName(review) {
  const { change: c, subject } = review;
  const label = subject?.label ?? "";
  const tail = ` ${c.strength} ${String(c.form ?? "").toLowerCase()}`;
  return label.endsWith(tail) && label.length > tail.length ? label.slice(0, -tail.length) : null;
}

function Rows({ review }) {
  const { change: c, before: b, op } = review;
  switch (op) {
    case "GENERIC_CREATE":
      return <DiffTable showBefore={false} afterHeader="Proposed" rows={[{ label: "Generic name", after: c.name }, { label: "Allergy terms", after: terms(c.allergyTerms) }, { label: "High alert", after: YES_NO(c.highAlert === true) }, { label: "Essential", after: YES_NO(c.essential === true) }]} />;
    case "GENERIC_UPDATE":
      return (
        <DiffTable
          rows={[
            { label: "Generic name (never changes)", ...same(b?.name ?? review.subject?.label ?? "") },
            { label: "Allergy terms", before: terms(b?.allergyTerms), after: terms(c.allergyTerms) },
            // A request written before this setting existed has no highAlert: it leaves the setting as it is.
            { label: "High alert", before: YES_NO(b?.highAlert === true), after: YES_NO(c.highAlert === undefined || c.highAlert === null ? b?.highAlert === true : c.highAlert === true) },
            // Same for essential (slice 29): a missing or null value leaves it as it is.
            { label: "Essential", before: YES_NO(b?.essential === true), after: YES_NO(c.essential === undefined || c.essential === null ? b?.essential === true : c.essential === true) },
            { label: "Active", before: YES_NO(b?.active), after: YES_NO(c.active) },
          ]}
        />
      );
    case "STOCK_ITEM_CREATE":
      return (
        <DiffTable
          showBefore={false}
          afterHeader="Proposed"
          rows={[
            { label: "Kind", after: kindWords(c.kind) },
            { label: "Code", after: c.code },
            { label: "Item name", after: c.name ?? "" },
            { label: "Unit word", after: c.unitWord ?? "" },
          ]}
        />
      );
    case "STOCK_ITEM_UPDATE":
      return (
        <DiffTable
          rows={[
            { label: "Kind", ...same(kindWords(b?.kind)) },
            { label: "Code (never changes)", ...same(b?.code ?? review.subject?.code ?? "") },
            { label: "Unit word", ...same(b?.unitWord ?? "") },
            { label: "Item name", before: b?.name ?? "", after: c.name ?? "" },
            { label: "Active", before: YES_NO(b?.active), after: YES_NO(c.active) },
          ]}
        />
      );
    case "ITEM_CREATE":
      return (
        <DiffTable
          showBefore={false}
          afterHeader="Proposed"
          rows={[
            { label: "Code", after: c.code },
            { label: "Generic", after: c.newGeneric ? `${c.newGeneric.name} (a new generic)` : (review.genericName ?? existingGenericName(review) ?? "An existing generic") },
            ...(c.newGeneric ? [{ label: "Allergy terms of the new generic", after: terms(c.newGeneric.allergyTerms) }, { label: "High alert (new generic)", after: YES_NO(c.newGeneric.highAlert === true) }] : []),
            { label: "Form", after: formWords(c.form) },
            { label: "Strength", after: c.strength },
            { label: "Dose unit", after: unitWords(c.doseUnit) },
            { label: "Brand name", after: c.brandName ?? "" },
            { label: "Default route", after: routeWords(c.defaultRoute) },
            { label: "Schedule", after: scheduleLabel(c.schedule) },
            { label: "In formulary", after: YES_NO(c.inFormulary) },
          ]}
        />
      );
    case "ITEM_UPDATE":
      return (
        <DiffTable
          rows={[
            { label: "Code and generic (never change)", ...same(`${b?.code ?? ""} ${b?.genericName ?? ""}`.trim()) },
            { label: "Brand name", before: b?.brandName ?? "", after: c.brandName ?? "" },
            { label: "Default route", before: b ? routeWords(b.defaultRoute) : "", after: routeWords(c.defaultRoute) },
            { label: "Schedule", before: b ? scheduleLabel(b.schedule) : "", after: scheduleLabel(c.schedule) },
            { label: "In formulary", before: YES_NO(b?.inFormulary), after: YES_NO(c.inFormulary) },
            { label: "Active", before: YES_NO(b?.active), after: YES_NO(c.active) },
          ]}
        />
      );
    case "VENDOR_CREATE":
      return <DiffTable showBefore={false} afterHeader="Proposed" rows={[{ label: "Vendor name", after: c.name }, { label: "GSTIN", after: c.gstin ?? "" }]} />;
    case "VENDOR_UPDATE":
      return <DiffTable rows={[{ label: "Vendor name (never changes)", ...same(b?.name ?? review.subject?.label ?? "") }, { label: "Active", before: YES_NO(b?.active), after: YES_NO(c.active) }]} />;
    default:
      return null;
  }
}

const ruleText = (r) => (r ? `${r.minSingle} to ${r.maxSingle} per dose, ${r.maxDaily} per day` : "");

function DoseRulesTable({ review }) {
  const { change: c, before: b } = review;
  const base = b?.rules ?? [];
  const { rules, errors } = mergeDoseRules(base, c.changes);
  const names = new Map(base.map((r) => [r.genericId, r.genericName]));
  const key = (r) => `${r.genericId}|${r.route}|${r.doseUnit}`;
  const was = new Map(base.map((r) => [key(r), r]));
  const now = new Map(rules.map((r) => [key(r), r]));
  const label = (r) => `${names.get(r.genericId) ?? `Generic ${String(r.genericId).slice(0, 8)}`}, ${routeWords(r.route)}, ${unitWords(r.doseUnit)}`;
  const shown = [...new Set(c.changes.map(key))].map((k) => ({ k, old: was.get(k) ?? null, next: now.get(k) ?? null, ref: c.changes.find((x) => key(x) === k) }));
  return (
    <>
      {c.changes.length === 0 ? (
        <Alert color="blue" role="note">
          No rule is changed. Approving makes version {b?.version ?? "?"} ({base.length} rules) the new approved version as it is
          {b?.status ? ` (the base version is ${statusWords(b.status).toLowerCase()})` : ""}.
        </Alert>
      ) : (
        <Table withTableBorder aria-label="Dose rule changes" verticalSpacing={4}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Rule</Table.Th>
              <Table.Th>Before</Table.Th>
              <Table.Th>After</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {shown.map(({ k, old, next, ref }) => (
              <Table.Tr key={k} data-changed="true" style={{ backgroundColor: "var(--mantine-color-yellow-light)" }}>
                <Table.Td>{label(ref)}</Table.Td>
                <Table.Td>{old ? ruleText(old) : "No rule"}</Table.Td>
                <Table.Td>{next ? ruleText(next) : "Removed"}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      {errors.length > 0 && (
        <Alert color="red" role="alert" title="Approving would be refused">
          {errors.map((e) => (
            <Text key={`${e.path}-${e.code}`} size="sm">
              {e.path}: {ERROR_TEXT[e.code] ?? e.code}
            </Text>
          ))}
        </Alert>
      )}
      <Text size="xs" c="dimmed">
        {rules.length} rules after the change, written as the next version.
      </Text>
    </>
  );
}

export function FormularyChangeReview({ request, detail }) {
  const review = readDetail(detail);
  if (!review.change) return null;
  return (
    <ReviewFrame request={request} review={review}>
      {review.op === "DOSE_RULES" ? <DoseRulesTable review={review} /> : <Rows review={review} />}
    </ReviewFrame>
  );
}
