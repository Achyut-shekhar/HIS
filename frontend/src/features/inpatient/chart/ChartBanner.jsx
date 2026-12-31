// The top of an inpatient's chart (W10): who the patient is, where, whose, the allergies, the latest early-warning
// score with its band, and what needs doing (a doctor's review, observations due, not seen today, a risk to reassess).
// Every part comes from the chart answer (GET /inpatient/admissions/:id/chart); no money is ever on it.
import { Alert, Badge, Button, Card, Group, Stack, Text, Title } from "@mantine/core";
import { RISK_KIND_LABELS } from "@his/shared/contracts/ward-care";
import { formatUhid } from "@his/shared/uhid";
import { formatInstant } from "../../../shared/when.js";
import { SEX_SHORT, dayWords } from "../words.js";
import { BandBadge } from "./BandBadge.jsx";
import { ALLERGIES_NOT_REVIEWED_WORDS, PROVISIONAL_SCALE_WORDS, SINGLE_SIGN_WORDS, balanceWords, scoreWords } from "./chart-words.js";

function Allergies({ allergies }) {
  if (!allergies.reviewed) {
    return (
      <Badge color="orange" variant="light">
        {ALLERGIES_NOT_REVIEWED_WORDS}
      </Badge>
    );
  }
  if (allergies.noKnownAllergies) return <Text size="sm">No known allergies</Text>;
  if (!Array.isArray(allergies.items)) return <Text size="sm">Allergies reviewed</Text>;
  if (allergies.items.length === 0) return <Text size="sm">Allergies reviewed</Text>;
  return (
    <Group gap={4}>
      {allergies.items.map((a) => (
        <Badge key={`${a.substance}-${a.reaction ?? ""}`} color="red" variant={a.severity === "SEVERE" ? "filled" : "light"}>
          {a.substance}
          {a.reaction ? `: ${a.reaction}` : ""}
        </Badge>
      ))}
    </Group>
  );
}

/** chart: the chart answer. onOpenTab(tab): the flag's "Open observations" link. */
export function ChartBanner({ chart, onOpenTab }) {
  const p = chart.patient;
  const latest = chart.latest;
  const singleSign = latest?.score?.band === "LOW_MEDIUM";
  return (
    <Card withBorder aria-label="Patient">
      <Stack gap="xs">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <Stack gap={0}>
            <Title order={2} size="h3">
              {p.fullName}
            </Title>
            <Text size="sm" c="dimmed">
              {[p.ageText, SEX_SHORT[p.sex]].filter(Boolean).join(" · ")} · UHID {formatUhid(p.uhid)} · IP number {chart.ipNo}
            </Text>
          </Stack>
          <Group gap="xs" aria-label="Flags">
            {chart.needsReview && (
              <Badge color="red" variant="filled">
                Needs review
              </Badge>
            )}
            {chart.notSeenToday && (
              <Badge color="orange" variant="light">
                Not seen today
              </Badge>
            )}
            {chart.observationsOverdue && (
              <Badge color="red" variant="light">
                Observations overdue
              </Badge>
            )}
            {chart.diet?.nilByMouth && (
              <Badge color="red" variant="filled">
                Nil by mouth
              </Badge>
            )}
            {chart.status !== "IN_WARD" && (
              <Badge color="gray" variant="light">
                Read only
              </Badge>
            )}
          </Group>
        </Group>
        <Group gap="xl" wrap="wrap">
          <div>
            <Text size="xs" c="dimmed">
              Ward and bed
            </Text>
            <Text size="sm">{chart.bed ? `${chart.bed.unitName}, bed ${chart.bed.code}` : "-"}</Text>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Consultant
            </Text>
            <Text size="sm">{chart.consultant.fullName}</Text>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Department
            </Text>
            <Text size="sm">{chart.department.name}</Text>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Stay
            </Text>
            <Text size="sm">{dayWords(chart.dayOfStay)}</Text>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Allergies
            </Text>
            <Allergies allergies={chart.allergies} />
          </div>
          {chart.diet && (
            <div>
              <Text size="xs" c="dimmed">
                Diet
              </Text>
              <Text size="sm" c={chart.diet.flag ? "orange.8" : undefined}>
                {chart.diet.words}
              </Text>
            </div>
          )}
        </Group>
        <Group gap="xl" wrap="wrap" aria-label="Early-warning score">
          <div>
            <Text size="xs" c="dimmed">
              Latest early-warning score
            </Text>
            {latest ? (
              <Group gap="xs">
                <Text size="sm">{scoreWords(latest.score)}</Text>
                <BandBadge band={latest.score.band} />
                <Text size="xs" c="dimmed">
                  {formatInstant(latest.observedAt)}
                </Text>
              </Group>
            ) : (
              <Text size="sm">No scored observation yet</Text>
            )}
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Observations due
            </Text>
            <Text size="sm" c={chart.observationsOverdue ? "red.8" : undefined}>
              {chart.observationsDueAt ? `${chart.observationsOverdue ? "Overdue since " : ""}${formatInstant(chart.observationsDueAt)}` : "-"}
            </Text>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Last round
            </Text>
            <Text size="sm">{chart.lastRoundAt ? `${formatInstant(chart.lastRoundAt)}${chart.lastRoundBy ? `, ${chart.lastRoundBy.fullName}` : ""}` : "No round note yet"}</Text>
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Fluid balance today
            </Text>
            <Text size="sm">{balanceWords(chart.fluidBalanceTodayMl)}</Text>
          </div>
        </Group>
        {chart.needsReview && (
          <Alert color="red" role="alert" title="A doctor's review is needed">
            <Group justify="space-between" wrap="wrap">
              <Text size="sm">The score is Medium or High and no doctor has recorded a review.</Text>
              <Button size="xs" variant="light" color="red" onClick={() => onOpenTab("observations")}>
                Open observations
              </Button>
            </Group>
          </Alert>
        )}
        {singleSign && (
          <Alert color="yellow" role="status">
            {SINGLE_SIGN_WORDS}
          </Alert>
        )}
        {chart.risksDue?.length > 0 && (
          <Text size="sm" c="orange.8" role="status">
            To reassess: {chart.risksDue.map((k) => RISK_KIND_LABELS[k] ?? k).join(", ")}
          </Text>
        )}
        {chart.scale?.provisional && (
          <Text size="xs" c="dimmed">
            {PROVISIONAL_SCALE_WORDS}
          </Text>
        )}
      </Stack>
    </Card>
  );
}
