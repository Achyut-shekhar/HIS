// Dispense (/pharmacy/prescriptions/:prescriptionId/dispense): the pharmacist
// turns a signed prescription into a dispense (POST /pharmacy/prescriptions/:id/dispenses).
//
// - Each line shows the drug, the doctor's instructions in words, the stock on
//   hand and a quantity (pre-filled with the suggestion when the dose is
//   counted in the item's own unit), or Bounce with a reason (out of stock,
//   not in formulary, patient declined, substitute refused).
// - Prepare sends every line. The server picks batches first-expiry-first-out,
//   takes the stock down and prices each line; the dispense page opens next.
// - One Idempotency-Key per attempt; it changes when the form changes (another
//   body is another attempt). Retry after "Not sure this was saved" sends the same key.
// - Refused for stock (409 insufficient_stock): the line says how much is on hand.
// - A prescription that already has an active dispense links to it instead.
// No price is shown: billing prices the dispense and the cashier collects it.
import { useRef, useState } from "react";
import { Alert, Anchor, Badge, Button, Card, Center, Checkbox, Group, Loader, Select, Stack, Text, TextInput, Title } from "@mantine/core";
import { formatUhid } from "@his/shared/uhid";
import { Link, useNavigate, useParams } from "react-router";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { newAttemptKey } from "../../../shared/attempt-key.js";
import { describeError } from "../../../shared/errors.js";
import { isUuid } from "../../../shared/ids.js";
import { PageHeader } from "../../../shared/PageHeader.jsx";
import { drugTitle, lineSentence, payerWords } from "../../opd/index.js";
import { PRESCRIPTIONS } from "../crumbs.js";
import { useCreateDispense, useDispensePlan } from "../pharmacy.queries.js";
import { BOUNCE_REASONS, dispenseRefusalText, dispenseStatusWords, PHARMACY_PROBLEM, scheduleWords } from "../words.js";
import { buildRequest, initialRows, isQuantity, NOTE_MAX } from "./dispense-form.js";

function LineCard({ line, row, error, disabled, onChange }) {
  const id = line.prescriptionLineId;
  const title = drugTitle(line.item);
  const schedule = scheduleWords(line.item.schedule);
  const over = !row.bounce && isQuantity(row.quantity) && Number(row.quantity.trim()) > line.onHand;
  return (
    <Card withBorder role="listitem" aria-label={`Line: ${title}`}>
      <Stack gap="xs">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <div>
            <Text fw={600}>
              {title}{" "}
              {schedule && (
                <Badge variant="light" color="red" size="sm" tt="none">
                  {schedule}
                </Badge>
              )}
            </Text>
            <Text size="sm" c="dimmed">
              {lineSentence(line)}
            </Text>
          </div>
          <Text size="sm">
            On hand: <b>{line.onHand}</b>
          </Text>
        </Group>
        <Group align="flex-start" gap="md" wrap="wrap">
          <Checkbox
            label="Bounce this line"
            checked={row.bounce}
            disabled={disabled}
            onChange={(e) => onChange(id, { bounce: e.currentTarget.checked })}
            mt={28}
          />
          {!row.bounce && (
            <TextInput
              label={`Quantity of ${title}`}
              description={line.suggestedQuantity === null ? "No suggestion: count the units" : `Suggested ${line.suggestedQuantity}`}
              name={`quantity-${id}`}
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              maxLength={6}
              w={200}
              value={row.quantity}
              error={error}
              disabled={disabled}
              onChange={(e) => onChange(id, { quantity: e.currentTarget.value })}
            />
          )}
          {row.bounce && (
            <>
              <Select
                label={`Reason for bouncing ${title}`}
                name={`reason-${id}`}
                withAsterisk
                data={BOUNCE_REASONS.map((r) => ({ value: r.value, label: r.label }))}
                value={row.reason || null}
                error={error}
                disabled={disabled}
                allowDeselect={false}
                w={240}
                onChange={(v) => onChange(id, { reason: v ?? "" })}
              />
              <TextInput
                label={`Note for ${title} (optional)`}
                name={`note-${id}`}
                autoComplete="off"
                maxLength={NOTE_MAX}
                w={300}
                value={row.note}
                disabled={disabled}
                onChange={(e) => onChange(id, { note: e.currentTarget.value })}
              />
            </>
          )}
        </Group>
        {over && (
          <Text size="sm" c="orange.9" role="status">
            More than the {line.onHand} on hand: Prepare will refuse it. Lower the quantity or bounce the line.
          </Text>
        )}
      </Stack>
    </Card>
  );
}

function DispenseForm({ plan, prescriptionId }) {
  const navigate = useNavigate();
  const create = useCreateDispense(prescriptionId);
  const keyRef = useRef(newAttemptKey());
  const [rows, setRows] = useState(() => initialRows(plan.lines));
  const [errors, setErrors] = useState({});
  const pending = create.isPending;

  function change(id, patch) {
    setRows((r) => ({ ...r, [id]: { ...r[id], ...patch } }));
    setErrors((e) => ({ ...e, [id]: undefined }));
    keyRef.current = newAttemptKey(); // another body is another attempt
    create.reset();
  }

  function send(body) {
    create.mutate(
      { body, idempotencyKey: keyRef.current },
      {
        onSuccess: ({ dispense }) => navigate(`/pharmacy/dispenses/${dispense.id}`),
        onError: (err) => {
          const lineId = err.problem?.prescriptionLineId;
          if (err.code === PHARMACY_PROBLEM.INSUFFICIENT_STOCK && typeof lineId === "string") {
            setErrors({ [lineId]: `Only ${err.problem?.onHand ?? 0} on hand. Lower the quantity or bounce the line.` });
          }
        },
      },
    );
  }

  function submit() {
    if (pending) return;
    const built = buildRequest(plan.lines, rows);
    if (built.errors) {
      setErrors(built.errors);
      return;
    }
    setErrors({});
    send(built.body);
  }

  const err = create.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Stack>
        <Stack gap="sm" role="list" aria-label="Prescription lines">
          {plan.lines.map((l) => (
            <LineCard key={l.prescriptionLineId} line={l} row={rows[l.prescriptionLineId]} error={errors[l.prescriptionLineId]} disabled={pending} onChange={change} />
          ))}
        </Stack>
        {uncertain && (
          <Alert color="orange" title="Not sure this was saved" role="alert">
            <Stack gap="xs">
              <Text size="sm">The answer did not arrive. Retry will not prepare the dispense twice.</Text>
              {describeError(err).reference && <Text size="xs">Reference for IT: {describeError(err).reference}</Text>}
              <Group>
                <Button size="xs" onClick={() => create.variables && send(create.variables.body)}>
                  Retry
                </Button>
              </Group>
            </Stack>
          </Alert>
        )}
        {err && !uncertain && (
          <Alert color="red" role="alert">
            {dispenseRefusalText(err)}
          </Alert>
        )}
        <Group>
          <Button type="submit" loading={pending}>
            Prepare
          </Button>
          <Button component={Link} to="/pharmacy/prescriptions" variant="default" disabled={pending}>
            Back to prescriptions
          </Button>
        </Group>
      </Stack>
    </form>
  );
}

export function DispensePage() {
  const { prescriptionId } = useParams();
  const valid = isUuid(prescriptionId);
  const query = useDispensePlan(prescriptionId, { enabled: valid });
  const plan = query.data;
  const header = <PageHeader title="Dispense" parents={[PRESCRIPTIONS]} />;

  if (!valid || query.error?.code === PROBLEM.NOT_FOUND || query.error?.code === PROBLEM.VALIDATION_FAILED) {
    return (
      <Stack maw={900}>
        {header}
        <Alert color="gray" role="status" maw={520}>
          There is no prescription at this address.
        </Alert>
      </Stack>
    );
  }
  if (!plan) {
    return (
      <Stack maw={900}>
        {header}
        {query.error ? (
          <Alert color="red" role="alert" maw={520}>
            <Stack gap="xs">
              <Text size="sm">{describeError(query.error).message}</Text>
              <Group>
                <Button size="xs" onClick={() => query.refetch()}>
                  Try again
                </Button>
              </Group>
            </Stack>
          </Alert>
        ) : (
          <Center mt="xl">
            <Loader />
          </Center>
        )}
      </Stack>
    );
  }

  const { patient, doctor, payer } = plan.prescription;
  return (
    <Stack maw={900}>
      {header}
      <Card withBorder aria-label="Patient">
        <Stack gap={2}>
          <Title order={3} size="h4">
            {patient.fullName}
          </Title>
          <Text size="sm" c="dimmed">
            UHID{" "}
            <Text span ff="monospace" inherit>
              {formatUhid(patient.uhid)}
            </Text>
            {[patient.ageText, patient.sex].filter(Boolean).map((t) => ` · ${t}`)}
          </Text>
          <Text size="sm">
            Prescribed by {doctor?.fullName}. Payer: {payerWords(payer)}.
          </Text>
        </Stack>
      </Card>
      {plan.dispense ? (
        <Alert color="blue" role="status" title="Already dispensed">
          <Stack gap="xs">
            <Text size="sm">This prescription already has a dispense ({dispenseStatusWords(plan.dispense.status).toLowerCase()}).</Text>
            <Anchor component={Link} to={`/pharmacy/dispenses/${plan.dispense.id}`}>
              Open the dispense
            </Anchor>
          </Stack>
        </Alert>
      ) : (
        <DispenseForm plan={plan} prescriptionId={prescriptionId} />
      )}
    </Stack>
  );
}
