// What the medical superintendent reads before signing a mis.kpi_definition request: the proposed text beside the signed version (read from the KPI's versions), the
// words for what the code counts and its formula version, and the target. Signing adds the next version; rejecting leaves the dictionary as it was.
// `detail` is what the kind's describe() returns (backend/src/modules/mis/features/kpis/kpi-definition.kind.js): { kpi: the catalogue's words, proposed: the text
// waiting for signature, current: the signed version or null, formulaVersionIsCurrent, proposedBy }.
import { Alert, Paper, SimpleGrid, Stack, Text } from "@mantine/core";
import { formatInstant } from "../../shared/when.js";
import { targetText } from "./kpi-parts.jsx";

const Field = ({ label, children }) => (
  <div>
    <Text size="xs" c="dimmed">
      {label}
    </Text>
    <Text component="div" size="sm" style={{ whiteSpace: "pre-wrap" }}>
      {children || "-"}
    </Text>
  </div>
);

function Definition({ title, d, unit }) {
  return (
    <Paper withBorder p="sm" role="group" aria-label={title}>
      <Stack gap="xs">
        <Text fw={600}>{title}</Text>
        {d ? (
          <>
            <Field label="Meaning">{d.meaning}</Field>
            <Field label="Numerator">{d.numerator}</Field>
            <Field label="Denominator">{d.denominator}</Field>
            <Field label="Exclusions">{d.exclusions}</Field>
            <Field label="Target">{targetText(unit, d.target ?? null)}</Field>
          </>
        ) : (
          <Text size="sm" c="dimmed">
            None.
          </Text>
        )}
      </Stack>
    </Paper>
  );
}

export function KpiDefinitionReview({ request, detail }) {
  const k = detail?.kpi ?? null;
  const p = detail?.proposed ?? null;
  const signed = detail?.current ?? null;
  const decided = request.status !== "PENDING";
  const who = request.requestedBy?.displayName ?? "Someone";
  if (!k || !p) {
    return (
      <Alert color="gray" role="status">
        The proposed definition could not be read. Reload the page.
      </Alert>
    );
  }
  return (
    <Stack gap="sm">
      <Text fw={500}>
        {who} proposes a definition for {k.label}. It counts only once you sign it.
      </Text>
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Definition title={signed ? `Signed version ${signed.version}, ${formatInstant(signed.signedAt)}` : "Signed version"} d={signed} unit={k.unit} />
        <Definition title="Proposed" d={p} unit={k.unit} />
      </SimpleGrid>
      <Paper withBorder p="sm" role="group" aria-label="What the code counts">
        <Stack gap="xs">
          <Field label="What the code counts">{k.source}</Field>
          <Field label="Formula version">{String(p.formulaVersion)}</Field>
          {detail.formulaVersionIsCurrent === false ? (
            <Alert color="orange" role="note">
              The code has changed what it counts since this was proposed (formula version {k.formulaVersion} now). It cannot be signed: reject it, and propose the definition again.
            </Alert>
          ) : (
            signed &&
            signed.formulaVersion !== p.formulaVersion && (
              <Alert color="orange" role="note">
                The signed version was written for formula version {signed.formulaVersion}. The code now counts differently, so the KPI shows no number until this is signed.
              </Alert>
            )
          )}
          <Field label="Reason">{p.reason}</Field>
        </Stack>
      </Paper>
      {!decided && (
        <Alert color="gray" role="note">
          Signing makes this the next version of the definition. Rejecting leaves the dictionary as it is.
        </Alert>
      )}
    </Stack>
  );
}
