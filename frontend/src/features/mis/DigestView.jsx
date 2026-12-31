// One digest as it was written (slice 36): date, Live or Shadow, "Built late", yesterday's numbers, restatements, red flags, Print. Nothing here is recounted: it is
// the frozen digest. The print is the same text on a full page, made from what the screen already read.
import { Alert, Badge, Button, Group, Stack, Text, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { DIGEST_DEADLINE_TIME } from "@his/shared/contracts/mis";
import { SLIP_ORG, PrintRoot, usePrint } from "../../shared/print.jsx";
import { formatDay, formatInstant } from "../../shared/when.js";
import { AUDIENCE_WORDS } from "./words.js";
import { FlagList, NumbersBlock, RestatementsBlock } from "./parts.jsx";
import "./mis.css";

export const AudienceBadge = ({ audience }) => (
  <Badge color={audience === "LIVE" ? "green" : "gray"} variant="light">
    {AUDIENCE_WORDS[audience]}
  </Badge>
);

function DigestSlip({ digest, printedAt }) {
  return (
    <article className="his-slip his-mis" aria-label="Digest printout">
      <h1>{SLIP_ORG} daily digest, {formatDay(digest.date)}</h1>
      <p>
        {AUDIENCE_WORDS[digest.audience]} digest, built {formatInstant(digest.builtAt)}
        {digest.late ? " (built late)" : ""}. Printed {formatInstant(printedAt)}.
      </p>
      <NumbersBlock numbers={digest.numbers} />
      <RestatementsBlock restatements={digest.restatements} />
      <Title order={3}>Red flags</Title>
      <FlagList flags={digest.flags} plain />
    </article>
  );
}

export function DigestView({ digest }) {
  const { printing, print } = usePrint();
  return (
    <Stack gap="lg" maw={1100}>
      <Group gap="xs" justify="space-between" wrap="wrap">
        <Group gap="xs">
          <Text fw={600}>{formatDay(digest.date)}</Text>
          <AudienceBadge audience={digest.audience} />
          {digest.late && (
            <Badge color="orange" variant="filled">
              Built late
            </Badge>
          )}
          <Text size="sm" c="dimmed">
            Built {formatInstant(digest.builtAt)}
          </Text>
        </Group>
        <Button variant="default" leftSection={<IconPrinter size={16} aria-hidden="true" />} onClick={() => print("digest")}>
          Print
        </Button>
      </Group>
      {digest.late && (
        <Alert color="orange" role="status">
          This digest was built after {DIGEST_DEADLINE_TIME}, later than it should have been.
        </Alert>
      )}
      {digest.audience === "SHADOW" && (
        <Alert color="gray" role="status">
          Shadow digest: only the medical superintendent sees it. The president does not receive it.
        </Alert>
      )}
      <NumbersBlock numbers={digest.numbers} />
      <RestatementsBlock restatements={digest.restatements} />
      <Stack gap="xs">
        <Title order={3}>Red flags</Title>
        <FlagList flags={digest.flags} />
      </Stack>
      {printing === "digest" && (
        <PrintRoot>
          <DigestSlip digest={digest} printedAt={new Date().toISOString()} />
        </PrintRoot>
      )}
    </Stack>
  );
}
