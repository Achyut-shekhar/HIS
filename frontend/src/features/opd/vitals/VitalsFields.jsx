// The vitals inputs of one set: height, weight (BMI worked out as typed), blood pressure, pulse, temperature (°C or
// °F) and SpO2, each shown against the range in force for the patient's age as it is typed. The parent owns the
// values (strings, as typed), the errors and what to do on a change; Record vitals and the emergency triage form
// both lay their fields out with this.
import { Button, Group, SimpleGrid, Stack, Text, TextInput } from "@mantine/core";
import { FlagBadge } from "./parts.jsx";
import { flagAgainst, rangeText, readVitals, valueText } from "./vitals-form.js";

/** Under a field: the value against its range, as typed. Nothing until a value is there. */
export function RangeLine({ measure, value, ranges, known }) {
  if (value === null || value === undefined) {
    const range = ranges[measure];
    return known && range ? (
      <Text size="xs" c="dimmed">
        Range {rangeText(measure, range)}
      </Text>
    ) : null;
  }
  if (!known) return null; // the ranges could not be read: no flag at all, rather than a wrong one
  const range = ranges[measure];
  const flag = flagAgainst(measure, value, range);
  return (
    <Group gap={6} wrap="wrap">
      <FlagBadge flag={flag} showNormal />
      {range && (
        <Text size="xs" c="dimmed">
          Range {rangeText(measure, range)}
        </Text>
      )}
    </Group>
  );
}

/**
 * values: the form's strings (EMPTY_VITALS). errors: { field: words }. onSet(field, value). ranges and known: the
 * ranges in force for this patient ({ MEASURE: { low, high } }) and whether they could be read.
 */
export function VitalsFields({ values, errors, onSet, ranges, known, disabled = false }) {
  const typed = readVitals(values);
  const fieldError = (f) => errors[f];
  const set = onSet;
  const pending = disabled;
  const field = (name, label, measure, inputField, inputMode = "numeric") => (
    <Stack gap={4} role="group" aria-label={label}>
      <TextInput
        label={label}
        name={name}
        inputMode={inputMode}
        autoComplete="off"
        value={values[name]}
        error={fieldError(name)}
        disabled={pending}
        onChange={(e) => {
          const { value } = e.currentTarget;
          set(name, value);
        }}
      />
      <RangeLine measure={measure} value={typed[inputField]} ranges={ranges} known={known} />
    </Stack>
  );

  const fahrenheit = values.unit === "F";
  return (
    <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
      {field("heightCm", "Height (cm)", "HEIGHT", "heightCm", "decimal")}
      {field("weightKg", "Weight (kg)", "WEIGHT", "weightKg", "decimal")}
      <Stack gap={4} role="group" aria-label="BMI">
        <Text size="sm" fw={500}>
          BMI
        </Text>
        <Text fw={700} aria-live="polite">
          {typed.bmi !== null ? valueText("BMI", typed.bmi) : "Enter height and weight"}
        </Text>
        <RangeLine measure="BMI" value={typed.bmi} ranges={ranges} known={known} />
      </Stack>
      {field("systolic", "Systolic BP (mmHg)", "SYSTOLIC", "systolic")}
      {field("diastolic", "Diastolic BP (mmHg)", "DIASTOLIC", "diastolic")}
      {field("pulse", "Pulse (/min)", "PULSE", "pulse")}
      <Stack gap={4} role="group" aria-label="Temperature">
        <Group gap="xs" align="flex-end" wrap="nowrap">
          <TextInput
            style={{ flex: 1 }}
            label={fahrenheit ? "Temperature (°F)" : "Temperature (°C)"}
            name="temperature"
            inputMode="decimal"
            autoComplete="off"
            value={values.temperature}
            error={fieldError("temperature")}
            disabled={pending}
            onChange={(e) => {
              const { value } = e.currentTarget;
              set("temperature", value);
            }}
          />
          <Button.Group aria-label="Temperature unit">
            <Button variant={fahrenheit ? "default" : "filled"} aria-pressed={!fahrenheit} onClick={() => set("unit", "C")} disabled={pending}>
              °C
            </Button>
            <Button variant={fahrenheit ? "filled" : "default"} aria-pressed={fahrenheit} onClick={() => set("unit", "F")} disabled={pending}>
              °F
            </Button>
          </Button.Group>
        </Group>
        {fahrenheit && typed.temperatureC !== null && (
          <Text size="xs" c="dimmed">
            Saved as {valueText("TEMPERATURE", typed.temperatureC)} °C
          </Text>
        )}
        <RangeLine measure="TEMPERATURE" value={typed.temperatureC} ranges={ranges} known={known} />
      </Stack>
      {field("spo2", "SpO2 (%)", "SPO2", "spo2")}
    </SimpleGrid>
  );
}
