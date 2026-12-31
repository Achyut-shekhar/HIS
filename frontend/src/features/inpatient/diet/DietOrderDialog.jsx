// The diet order form (Inpatient care 7): "Change diet" (or "Order diet" for the first order). Diet type, modifiers, food
// preference, what the kitchen must know about allergies (the patient's recorded allergies are shown beside it as a
// reminder, never copied), fluid limit, energy and protein targets, instructions; nil by mouth takes a reason and an
// optional end. The request names the order it replaces; a 409 means someone changed the diet meanwhile.
import { useState } from "react";
import { Alert, Badge, Button, Checkbox, Group, Modal, NativeSelect, Stack, Text, TextInput, Textarea } from "@mantine/core";
import {
  DIET_INSTRUCTIONS_MAX,
  DIET_MODIFIERS,
  DIET_TYPES,
  ENERGY_RANGE,
  FLUID_LIMIT_RANGE,
  FOOD_ALLERGIES_MAX,
  FOOD_PREFERENCES,
  NBM_MAX_HOURS,
  NBM_REASON_MAX,
  PROTEIN_RANGE,
  dietOrderRequest,
} from "@his/shared/contracts/handover-diet";
import { PROBLEM, RETRYABLE } from "@his/shared/problems";
import { fieldErrors } from "../../../shared/errors.js";
import { useAttemptKey } from "../attempt.js";
import { hospitalLocalNow, localToInstant } from "../times.js";
import { issuesByField, wholeOrNull } from "../chart/nursing-forms.js";
import { dietModifierWords, dietRefusalText, dietTypeWords, foodPreferenceWords } from "./diet-words.js";
import { useOrderDiet } from "./diet.queries.js";

const EMPTY = Object.freeze({ dietType: "NORMAL", modifiers: [], foodPreference: "", foodAllergies: "", fluidLimit: "", energy: "", protein: "", instructions: "", nbmReason: "", nbmUntilText: "" });

/** The typed form as the request (empty boxes are left out or null; NaN marks a number that is not whole). */
export function dietRequestOf(fields, replacesOrderId) {
  const nbm = fields.dietType === "NIL_BY_MOUTH";
  const body = {
    replacesOrderId,
    dietType: fields.dietType,
    modifiers: nbm ? [] : fields.modifiers,
    foodPreference: nbm || !fields.foodPreference ? null : fields.foodPreference,
    fluidLimitMl: nbm ? null : wholeOrNull(fields.fluidLimit),
    energyKcal: nbm ? null : wholeOrNull(fields.energy),
    proteinG: nbm ? null : wholeOrNull(fields.protein),
    nbmUntil: nbm && fields.nbmUntilText ? localToInstant(fields.nbmUntilText) || "invalid" : null,
  };
  if (fields.foodAllergies.trim()) body.foodAllergies = fields.foodAllergies.trim();
  if (fields.instructions.trim()) body.instructions = fields.instructions.trim();
  if (nbm && fields.nbmReason.trim()) body.nbmReason = fields.nbmReason.trim();
  return body;
}

function Allergies({ allergies }) {
  if (!allergies) return null;
  const text = !allergies.reviewed
    ? "Allergies not reviewed yet"
    : allergies.noKnownAllergies
      ? "No known allergies"
      : Array.isArray(allergies.items) && allergies.items.length > 0
        ? allergies.items.map((a) => a.substance).join(", ")
        : "Allergies reviewed";
  return (
    <Group gap="xs" aria-label="Recorded allergies">
      <Text size="xs" c="dimmed">
        Recorded allergies:
      </Text>
      <Badge color={allergies.items?.length > 0 ? "red" : "gray"} variant="light" tt="none">
        {text}
      </Badge>
    </Group>
  );
}

/** admission: { id, allergies }; current: the active order (or null); onClose(). */
export function DietOrderDialog({ admission, current, onClose }) {
  const order = useOrderDiet(admission.id);
  const attempt = useAttemptKey();
  const [fields, setFields] = useState(() =>
    current
      ? {
          ...EMPTY,
          dietType: current.dietType,
          modifiers: current.modifiers ?? [],
          foodPreference: current.foodPreference ?? "",
          foodAllergies: current.foodAllergies ?? "",
          fluidLimit: current.fluidLimitMl ? String(current.fluidLimitMl) : "",
          energy: current.energyKcal ? String(current.energyKcal) : "",
          protein: current.proteinG ? String(current.proteinG) : "",
          instructions: current.instructions ?? "",
        }
      : EMPTY,
  );
  const [errors, setErrors] = useState({});
  const nbm = fields.dietType === "NIL_BY_MOUTH";
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setFields((f) => ({ ...f, [name]: value }));
  };

  function submit() {
    order.reset();
    const body = dietRequestOf(fields, current?.id ?? null);
    if (body.nbmUntil === "invalid") {
      setErrors({ nbmUntil: "Enter when nil by mouth ends as a date and time" });
      return;
    }
    if (body.nbmUntil && new Date(body.nbmUntil).getTime() <= Date.now()) {
      setErrors({ nbmUntil: "Choose a time that has not passed" });
      return;
    }
    const parsed = dietOrderRequest.safeParse(body);
    if (!parsed.success) {
      setErrors(issuesByField(parsed.error));
      return;
    }
    setErrors({});
    order.mutate(
      { body: parsed.data, idempotencyKey: attempt.keyFor(parsed.data) },
      {
        onSuccess: () => {
          attempt.renew();
          onClose();
        },
      },
    );
  }

  const err = order.error;
  const uncertain = err && (RETRYABLE.includes(err.code) || err.status >= 500);
  const shown = { ...(err?.code === PROBLEM.VALIDATION_FAILED ? fieldErrors(err) : {}), ...errors };
  return (
    <Modal opened onClose={() => !order.isPending && onClose()} size="lg" title={current ? "Change diet" : "Order diet"}>
      <Stack gap="sm">
        <NativeSelect label="Diet" withAsterisk data={DIET_TYPES.map((t) => ({ value: t, label: dietTypeWords(t) }))} value={fields.dietType} error={shown.dietType} disabled={order.isPending} onChange={set("dietType")} />
        {nbm ? (
          <>
            <TextInput label="Reason for nil by mouth" withAsterisk maxLength={NBM_REASON_MAX} autoComplete="off" value={fields.nbmReason} error={shown.nbmReason} disabled={order.isPending} onChange={set("nbmReason")} />
            <TextInput
              label="Nil by mouth until (optional)"
              type="datetime-local"
              min={hospitalLocalNow()}
              description={`At most ${NBM_MAX_HOURS} hours ahead. After this time the kitchen list says the diet is to confirm.`}
              value={fields.nbmUntilText}
              error={shown.nbmUntil}
              disabled={order.isPending}
              onChange={set("nbmUntilText")}
            />
          </>
        ) : (
          <>
            <Checkbox.Group label="Modifiers" value={fields.modifiers} onChange={(v) => setFields((f) => ({ ...f, modifiers: v }))}>
              <Group gap="md" mt={4}>
                {DIET_MODIFIERS.map((m) => (
                  <Checkbox key={m} value={m} label={dietModifierWords(m)} disabled={order.isPending} />
                ))}
              </Group>
            </Checkbox.Group>
            <NativeSelect
              label="Food preference"
              data={[{ value: "", label: "Not stated" }, ...FOOD_PREFERENCES.map((f) => ({ value: f, label: foodPreferenceWords(f) }))]}
              value={fields.foodPreference}
              error={shown.foodPreference}
              disabled={order.isPending}
              onChange={set("foodPreference")}
            />
            <Group grow align="flex-start">
              <TextInput label="Fluid limit (mL a day)" inputMode="numeric" maxLength={4} autoComplete="off" description={`${FLUID_LIMIT_RANGE.min} to ${FLUID_LIMIT_RANGE.max}`} value={fields.fluidLimit} error={shown.fluidLimitMl} disabled={order.isPending} onChange={set("fluidLimit")} />
              <TextInput label="Energy (kcal)" inputMode="numeric" maxLength={4} autoComplete="off" description={`${ENERGY_RANGE.min} to ${ENERGY_RANGE.max}`} value={fields.energy} error={shown.energyKcal} disabled={order.isPending} onChange={set("energy")} />
              <TextInput label="Protein (g)" inputMode="numeric" maxLength={3} autoComplete="off" description={`${PROTEIN_RANGE.min} to ${PROTEIN_RANGE.max}`} value={fields.protein} error={shown.proteinG} disabled={order.isPending} onChange={set("protein")} />
            </Group>
          </>
        )}
        <Stack gap={4}>
          <Allergies allergies={admission.allergies} />
          <TextInput
            label="Food allergies for the kitchen"
            description="Type what the kitchen must know. The kitchen sees only this text."
            maxLength={FOOD_ALLERGIES_MAX}
            autoComplete="off"
            value={fields.foodAllergies}
            error={shown.foodAllergies}
            disabled={order.isPending}
            onChange={set("foodAllergies")}
          />
        </Stack>
        <Textarea label="Instructions" autosize minRows={2} maxLength={DIET_INSTRUCTIONS_MAX} value={fields.instructions} error={shown.instructions} disabled={order.isPending} onChange={set("instructions")} />
        {err && (
          <Alert color="red" role="alert">
            {uncertain ? "Not sure this was saved. Press Save diet again: it will not be saved twice." : dietRefusalText(err)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" disabled={order.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={order.isPending} onClick={submit}>
            Save diet
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
