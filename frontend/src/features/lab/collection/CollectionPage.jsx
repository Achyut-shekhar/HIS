// Sample collection (/lab/collection): today's patients with lab tests to
// collect or collect again, grouped by container (GET via POST
// /lab/collection/search, read again every 30 seconds).
//
// For each visit the collector ticks the tests, ticks "Name and UHID confirmed
// with the patient", and selects Collect: one sample per container, each with
// its number. Print label then prints the label with the barcode; it is offered
// only once the samples exist, which is after the identity check.
// - A test waiting for payment is greyed and cannot be ticked (the server and
//   the database refuse it too). An emergency visit's unpaid test is never
//   held: the visit shows Emergency, the test Pay later, and it is collected
//   like any other.
// - A recollection shows "Recollect: haemolysed". Urgent visits come first.
// - One Idempotency-Key per attempt: Retry after a lost answer never collects twice.
import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Card, Center, Checkbox, Group, Loader, Stack, Text, Title } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { RETRYABLE } from "@his/shared/problems";
import { formatUhid } from "@his/shared/uhid";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { InpatientPlace } from "../../../shared/InpatientPlace.jsx";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { useCollect, useCollectionList, useSampleLabel } from "../lab.queries.js";
import { LabelSlip } from "../print/LabelSlip.jsx";
import { collectionStateWords, containerWords, labRefusalText, priorityWords } from "../words.js";
import { byContainer, collectBlocker, collectContainers, initialTicked, isCollectable, isPayLater } from "./collection-form.js";

const STATE_COLOR = Object.freeze({ WAITING_FOR_PAYMENT: "orange", READY: "green", RECOLLECT: "red", COLLECTED: "gray" });

/** Print label for one sample: reads the label, then prints it. */
export function PrintLabelButton({ sample }) {
  const [wanted, setWanted] = useState(false);
  const label = useSampleLabel(sample.id, { enabled: wanted });
  const { printing, print } = usePrint();
  const timer = useRef(null);
  useEffect(() => {
    if (!wanted || !label.data?.label) return;
    setWanted(false);
    // Not inside the effect: print() renders the slip with flushSync, which React refuses during an effect.
    timer.current = setTimeout(() => print("label"), 0);
  }, [wanted, label.data, print]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <>
      <Button size="xs" variant="light" leftSection={<IconPrinter size={14} aria-hidden="true" />} loading={wanted && label.isFetching} onClick={() => (label.data?.label ? print("label") : setWanted(true))}>
        Print label
      </Button>
      {label.isError && (
        <Text size="xs" c="red" role="alert">
          {labRefusalText(label.error)}
        </Text>
      )}
      {printing === "label" && label.data?.label && (
        <PrintRoot>
          <LabelSlip label={label.data.label} />
        </PrintRoot>
      )}
    </>
  );
}

function Samples({ samples }) {
  return (
    <Stack gap="xs" role="list" aria-label="Samples collected">
      {samples.map((s) => (
        <Group key={s.id} justify="space-between" wrap="wrap" role="listitem">
          <Text size="sm">
            <strong className="his-mono">{s.sampleNo}</strong>: {containerWords(s.container)} · {(s.tests ?? []).map((x) => x.name).join(", ")}
          </Text>
          <PrintLabelButton sample={s} />
        </Group>
      ))}
    </Stack>
  );
}

function VisitCard({ visit, onCollected }) {
  const tests = visit.tests ?? [];
  const [ticked, setTicked] = useState(() => initialTicked(tests));
  const [idChecked, setIdChecked] = useState(false);
  const collect = useCollect(visit.encounterId);
  const keyRef = useRef(newAttemptKey());
  const blocker = collectBlocker(tests, ticked, idChecked);
  const urgent = tests.some((t) => t.priority === "URGENT");

  // Tests that arrive later (a payment, a rejection) start ticked; the tick of one the user cleared stays cleared.
  const knownRef = useRef(new Set(tests.map((t) => t.orderItemId)));
  useEffect(() => {
    const fresh = tests.filter((t) => !knownRef.current.has(t.orderItemId));
    if (fresh.length === 0) return;
    fresh.forEach((t) => knownRef.current.add(t.orderItemId));
    setTicked((prev) => new Set([...prev, ...initialTicked(fresh)]));
  }, [tests]);

  function change(fn) {
    keyRef.current = newAttemptKey(); // a different selection is a different attempt
    collect.reset();
    fn();
  }

  function send() {
    const containers = collectContainers(tests, ticked);
    collect.mutate(
      { body: { idChecked: true, containers }, idempotencyKey: keyRef.current },
      {
        onSuccess: (answer) => {
          keyRef.current = newAttemptKey();
          setIdChecked(false);
          onCollected({ encounterId: visit.encounterId, patient: visit.patient, samples: answer.samples ?? [] });
        },
      },
    );
  }

  const err = collect.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <Card withBorder aria-label={`Visit of ${visit.patient.fullName}`}>
      <Stack gap="sm">
        <Group justify="space-between" wrap="wrap">
          <Stack gap={0}>
            <Text fw={700}>
              {visit.patient.fullName}
              {visit.emergency === true && (
                <Badge ml="xs" color="red" variant="filled">
                  Emergency
                </Badge>
              )}
              {urgent && (
                <Badge ml="xs" color="red" variant="filled">
                  Urgent
                </Badge>
              )}
            </Text>
            <Text size="xs" c="dimmed">
              <span className="his-mono">{formatUhid(visit.patient.uhid)}</span> · {visit.patient.ageText}, {visit.patient.sex} · {visit.doctor?.fullName ?? "No doctor yet"} · visit {visit.visitNo}
            </Text>
            <InpatientPlace inpatient={visit.inpatient} />
          </Stack>
        </Group>
        {byContainer(tests).map((g) => (
          <Stack gap={4} key={g.container} role="group" aria-label={containerWords(g.container)}>
            <Text size="sm" fw={600}>
              {containerWords(g.container)}
            </Text>
            {g.tests.map((t) => (
              <Group key={t.orderItemId} justify="space-between" wrap="nowrap" style={isCollectable(t) ? undefined : { opacity: 0.55 }}>
                <Checkbox
                  label={t.name}
                  checked={ticked.has(t.orderItemId) && isCollectable(t)}
                  disabled={!isCollectable(t) || collect.isPending}
                  onChange={(e) =>
                    change(() => {
                      const next = new Set(ticked);
                      if (e.currentTarget.checked) next.add(t.orderItemId);
                      else next.delete(t.orderItemId);
                      setTicked(next);
                    })
                  }
                />
                <Group gap={6} wrap="nowrap">
                  {t.priority === "URGENT" && (
                    <Badge color="red" variant="light">
                      {priorityWords(t.priority)}
                    </Badge>
                  )}
                  {isPayLater(t) ? (
                    <Badge color="orange" variant="light">
                      Pay later
                    </Badge>
                  ) : (
                    <Badge color={STATE_COLOR[t.state] ?? "gray"} variant="light">
                      {collectionStateWords(t)}
                    </Badge>
                  )}
                </Group>
              </Group>
            ))}
          </Stack>
        ))}
        <Checkbox
          label="Name and UHID confirmed with the patient"
          checked={idChecked}
          disabled={collect.isPending}
          onChange={(e) => change(() => setIdChecked(e.currentTarget.checked))}
        />
        {err && uncertain && (
          <Alert color="orange" title="Not sure the samples were collected" role="alert">
            <Group>
              <Text size="sm">The answer did not arrive. Retry will not collect them twice.</Text>
              <Button size="xs" onClick={send}>
                Retry
              </Button>
            </Group>
          </Alert>
        )}
        {err && !uncertain && (
          <Alert color="red" role="alert">
            {labRefusalText(err)}
          </Alert>
        )}
        <Group justify="flex-end" gap="sm">
          {blocker && (
            <Text size="xs" c="dimmed">
              {blocker}
            </Text>
          )}
          <Button loading={collect.isPending} disabled={Boolean(blocker)} onClick={send}>
            Collect
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

export function CollectionPage() {
  const list = useCollectionList();
  const [collected, setCollected] = useState([]);
  const visits = list.data?.pages.flatMap((p) => p.visits) ?? [];
  return (
    <Stack maw={900}>
      <PageHeader
        title="Sample collection"
        action={
          <Button variant="default" loading={list.isFetching && !list.isLoading} onClick={() => list.refetch()}>
            Refresh
          </Button>
        }
      >
        <Text size="sm" c="dimmed">
          Today's patients with lab tests to collect, urgent first. Confirm the patient's name and UHID with the patient, select Collect, then Print label. The list updates every 30 seconds.
        </Text>
      </PageHeader>
      {collected.length > 0 && (
        <Card withBorder aria-label="Just collected">
          <Stack gap="sm">
            <Title order={4} component="h3">
              Just collected
            </Title>
            {collected.map((c) => (
              <Stack gap={4} key={`${c.encounterId}-${c.samples.map((s) => s.id).join()}`}>
                <Text size="sm" fw={600}>
                  {c.patient.fullName}
                  {c.samples[0]?.collectedAt ? ` · ${formatInstant(c.samples[0].collectedAt)}` : ""}
                </Text>
                <Samples samples={c.samples} />
              </Stack>
            ))}
          </Stack>
        </Card>
      )}
      {list.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {list.isError && !list.data && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(list.error).message}</Text>
            <Button size="xs" onClick={() => list.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {list.isSuccess && visits.length === 0 && (
        <Alert color="gray" role="status">
          No lab test is waiting for collection.
        </Alert>
      )}
      {visits.map((v) => (
        <VisitCard key={v.encounterId} visit={v} onCollected={(c) => setCollected((prev) => [c, ...prev])} />
      ))}
      {list.hasNextPage && (
        <Button variant="default" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
          Show more
        </Button>
      )}
    </Stack>
  );
}
