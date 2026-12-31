// Pharmacy > Ward dispensing > one patient (slice 20, M6): the patient's verified orders with the supply so far, and the form to
// dispense. The quantity is pre-filled with the units for the next 24 hours of doses where units are counted (tablets, capsules),
// 3 doses for a when-needed order and 1 for STAT; for injections and liquids the pharmacist enters it. Each line takes its units from
// ONE batch (empty batch: the earliest expiry that has enough); to use two batches, add a second line. Dispense posts the lines
// with one Idempotency-Key per attempt. Print labels prints one label per line (a Code 128 barcode of the label code); a second
// print is marked REPRINT. Cancel a line (with a reason) only while no dose was charted from it.
import { useRef, useState } from "react";
import { Alert, Badge, Button, Center, Group, Loader, NativeSelect, Paper, Stack, Text, TextInput } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import { flushSync } from "react-dom";
import { useParams } from "react-router";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { PrintRoot, usePrint } from "../../../shared/print.jsx";
import { formatDay } from "../../../shared/when.js";
import { PHARMACY_PERMISSIONS } from "../permissions.js";
import { useAuth } from "../../platform/auth/index.js";
import { medicationRefusalText, medOrderStatusWords } from "../words.js";
import { CancelLineDialog } from "./CancelLineDialog.jsx";
import { LabelSlip } from "./LabelSlip.jsx";
import { useLabelPrint, useWardDispense, useWardDispensingOf } from "./medication.queries.js";
import { allergyLine, hasAllergy, itemTitle, orderSentence, uhidText, wardBed } from "./order-words.js";
import { dispenseBody, initialLines, lineProblems, newLine } from "./ward-dispense-form.js";

function Supply({ order }) {
  const s = order.supply;
  if (!s) return null;
  return (
    <Text size="sm">
      Supplied {s.supplied}, given {s.given}, returned {s.returned}, left {s.unitsLeft}.{" "}
      {s.coversNext24h === true ? "Covers the next 24 hours." : s.coversNext24h === false ? "Does not cover the next 24 hours." : ""}
    </Text>
  );
}

function ExistingLines({ lines, canDispense, printLine, printing, onCancel }) {
  if (lines.length === 0) return null;
  return (
    <Stack gap={4} aria-label="Lines already dispensed">
      <Text size="sm" fw={600}>
        Already dispensed
      </Text>
      {lines.map((l) => (
        <Group key={l.id} gap={8} align="center">
          <Text size="sm" c={l.cancelled ? "dimmed" : undefined} td={l.cancelled ? "line-through" : undefined}>
            {l.quantity} units, batch {l.batchNo}, expires {formatDay(l.expiry)}, label <span className="his-mono">{l.labelCode}</span>, left {l.unitsLeft}
          </Text>
          {l.cancelled ? (
            <Badge color="gray">Cancelled: {l.cancelled.reason}</Badge>
          ) : (
            canDispense && (
              <>
                <Button
                  size="compact-xs"
                  variant="default"
                  leftSection={<IconPrinter size={14} aria-hidden="true" />}
                  loading={printing === l.id}
                  aria-label={`${l.prints > 0 ? "Reprint label" : "Print label"} ${l.labelCode}`}
                  onClick={() => printLine(l)}
                >
                  {l.prints > 0 ? "Reprint label" : "Print label"}
                </Button>
                {(l.given ?? 0) === 0 && (
                  <Button size="compact-xs" variant="subtle" color="red" aria-label={`Cancel line ${l.labelCode}`} onClick={() => onCancel(l)}>
                    Cancel line
                  </Button>
                )}
              </>
            )
          )}
        </Group>
      ))}
    </Stack>
  );
}

function DispenseForm({ data, admissionId }) {
  const { can } = useAuth();
  const canDispense = can(PHARMACY_PERMISSIONS.wardDispense, { hospitalWide: true });
  const dispense = useWardDispense(admissionId);
  const labelPrint = useLabelPrint(admissionId);
  const keyRef = useRef(newAttemptKey());
  const [lines, setLines] = useState(() => initialLines(data.orders));
  const [errors, setErrors] = useState({});
  const [done, setDone] = useState(null);
  const [labels, setLabels] = useState([]);
  const [printingLine, setPrintingLine] = useState(null);
  const [printError, setPrintError] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const { printing, print } = usePrint();

  function change(key, patch) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setErrors((e) => ({ ...e, [key]: undefined }));
    keyRef.current = newAttemptKey(); // another body is another attempt
    dispense.reset();
  }

  function submit() {
    const problems = lineProblems(lines);
    const body = dispenseBody(admissionId, lines);
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      return;
    }
    if (!body) {
      setErrors({ form: "Enter a quantity on at least one line." });
      return;
    }
    setErrors({});
    dispense.mutate(
      { body, idempotencyKey: keyRef.current },
      {
        onSuccess: (r) => {
          setDone(r.dispense);
          keyRef.current = newAttemptKey();
          setLines((ls) => ls.map((l) => ({ ...l, quantity: "" })));
        },
        onError: (err) => {
          const orderId = err.problem?.orderId;
          if (err.code === "insufficient_stock" && typeof orderId === "string") {
            const l = lines.find((x) => x.orderId === orderId);
            if (l) setErrors({ [l.key]: `Not enough in that batch (${err.problem?.onHand ?? 0} on hand). Choose another batch or split the quantity into two lines.` });
          }
        },
      },
    );
  }

  // One print of one or more lines: each label is asked of the server (a print is recorded), then all go to the printer at once.
  async function printLines(ls) {
    setPrintError(null);
    try {
      const got = [];
      for (const l of ls) {
        setPrintingLine(l.id);
        const r = await labelPrint.mutateAsync({ lineId: l.id, idempotencyKey: newAttemptKey() });
        got.push(r.label);
      }
      flushSync(() => setLabels(got));
      print("labels");
    } catch (err) {
      setPrintError(medicationRefusalText(err));
    } finally {
      setPrintingLine(null);
    }
  }

  const verified = data.orders.filter((o) => o.order?.status === "VERIFIED");
  const others = data.orders.filter((o) => o.order?.status !== "VERIFIED");
  const err = dispense.error;
  return (
    <Stack gap="sm">
      {done && (
        <Alert color="green" role="status" title={`Dispensed (${done.dispenseNo})`}>
          <Group justify="space-between">
            <Text size="sm">{done.lines.length === 1 ? "1 line was dispensed." : `${done.lines.length} lines were dispensed.`} Print the labels now and send them with the medicines.</Text>
            {canDispense && (
              <Button leftSection={<IconPrinter size={16} aria-hidden="true" />} loading={printingLine !== null} onClick={() => printLines(done.lines.filter((l) => !l.cancelled))}>
                Print labels
              </Button>
            )}
          </Group>
        </Alert>
      )}
      {printError && (
        <Alert color="red" role="alert">
          {printError}
        </Alert>
      )}
      {verified.map(({ order, batches = [], lines: existing = [] }) => {
        const mine = lines.filter((l) => l.orderId === order.id);
        return (
          <Paper withBorder p="sm" key={order.id} aria-label={`Order ${itemTitle(order.item)}`}>
            <Stack gap={6}>
              <Group gap={6}>
                <Text fw={700}>{itemTitle(order.item)}</Text>
                {order.item?.highAlert && (
                  <Badge color="red" variant="filled">
                    HIGH ALERT
                  </Badge>
                )}
                {order.frequency === "STAT" && <Badge color="red">STAT</Badge>}
              </Group>
              <Text size="sm">{orderSentence(order)}</Text>
              <Supply order={order} />
              <ExistingLines lines={existing} canDispense={canDispense} printLine={(l) => printLines([l])} printing={printingLine} onCancel={setCancelling} />
              {canDispense && (
                <Stack gap={6}>
                  {mine.map((l, i) => (
                    <Group key={l.key} align="flex-start" gap="sm">
                      <TextInput
                        label={`Quantity${mine.length > 1 ? ` (line ${i + 1})` : ""}`}
                        aria-label={`Quantity of ${itemTitle(order.item)}${mine.length > 1 ? ` line ${i + 1}` : ""}`}
                        description="Units"
                        inputMode="numeric"
                        w={130}
                        value={l.quantity}
                        error={errors[l.key]}
                        disabled={dispense.isPending}
                        onChange={(e) => change(l.key, { quantity: e.currentTarget.value })}
                      />
                      <NativeSelect
                        label="Batch"
                        aria-label={`Batch of ${itemTitle(order.item)}${mine.length > 1 ? ` line ${i + 1}` : ""}`}
                        description="One batch per line"
                        value={l.batchId}
                        disabled={dispense.isPending}
                        data={[{ value: "", label: "Earliest expiry that has enough" }, ...batches.map((b) => ({ value: b.batchId, label: `${b.batchNo}, expires ${formatDay(b.expiry)} (${b.onHand} on hand)` }))]}
                        onChange={(e) => change(l.key, { batchId: e.currentTarget.value })}
                      />
                      {mine.length > 1 && (
                        <Button mt={24} size="compact-sm" variant="subtle" color="red" aria-label={`Remove line ${i + 1} of ${itemTitle(order.item)}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                          Remove line
                        </Button>
                      )}
                    </Group>
                  ))}
                  <Group>
                    <Button
                      size="compact-sm"
                      variant="default"
                      aria-label={`Add a line for ${itemTitle(order.item)}`}
                      onClick={() => setLines((ls) => [...ls, newLine(order.id, "")])}
                    >
                      Add a line (another batch)
                    </Button>
                  </Group>
                </Stack>
              )}
            </Stack>
          </Paper>
        );
      })}
      {verified.length === 0 && (
        <Alert color="gray" role="status">
          This patient has no verified order to dispense.
        </Alert>
      )}
      {others.length > 0 && (
        <Stack gap={2}>
          <Text size="sm" fw={600}>
            Not dispensed (not verified or stopped)
          </Text>
          {others.map(({ order }) => (
            <Text size="sm" key={order.id}>
              {itemTitle(order.item)}: {medOrderStatusWords(order.status)}
            </Text>
          ))}
        </Stack>
      )}
      {errors.form && (
        <Alert color="red" role="alert">
          {errors.form}
        </Alert>
      )}
      {err && (
        <Alert color="red" role="alert">
          {medicationRefusalText(err)}
        </Alert>
      )}
      {canDispense && verified.length > 0 && (
        <Group>
          <Button loading={dispense.isPending} onClick={submit}>
            Dispense
          </Button>
        </Group>
      )}
      <CancelLineDialog line={cancelling} admissionId={admissionId} onClose={() => setCancelling(null)} />
      {printing === "labels" && (
        <PrintRoot>
          {labels.map((label) => (
            <LabelSlip key={label.lineId + String(label.reprint) + label.printedAt} label={label} />
          ))}
        </PrintRoot>
      )}
    </Stack>
  );
}

export function WardDispensePatientPage() {
  const { admissionId } = useParams();
  const read = useWardDispensingOf(admissionId);
  const a = read.data?.admission;
  return (
    <Stack maw={1000}>
      <PageHeader title={a ? `Ward dispensing: ${a.patient.fullName}` : "Ward dispensing"} parents={[{ label: "Ward dispensing", to: "/pharmacy/ward-dispensing" }]}>
        {a && (
          <>
            <Text size="sm" c="dimmed">
              UHID <span className="his-mono">{uhidText(a.patient)}</span>, IP no. {a.ipNo}, {wardBed(a.ward, a.bed)}
            </Text>
            <Text size="sm" c={hasAllergy(a.allergies) ? "red" : "dimmed"} fw={hasAllergy(a.allergies) ? 600 : undefined}>
              Allergies: {allergyLine(a.allergies)}
            </Text>
          </>
        )}
      </PageHeader>
      {read.isLoading && (
        <Center mt="xl">
          <Loader />
        </Center>
      )}
      {read.isError && (
        <Alert color="red" role="alert">
          <Group justify="space-between">
            <Text size="sm">{describeError(read.error).message}</Text>
            <Button size="xs" onClick={() => read.refetch()}>
              Try again
            </Button>
          </Group>
        </Alert>
      )}
      {read.data && <DispenseForm key={admissionId} data={read.data} admissionId={admissionId} />}
    </Stack>
  );
}
