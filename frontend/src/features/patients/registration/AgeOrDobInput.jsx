import { TextInput } from "@mantine/core";
import { AGE_OR_DOB_EXAMPLES, parseAgeOrDob } from "./age-or-dob.js";

/**
 * The one smart "age or date of birth" field. Under it: how the typed value
 * reads ("34 years, born about Dec 1992 (estimated)"), or the accepted forms.
 * `note` replaces the reading (edit: how the stored date was recorded).
 */
export function AgeOrDobInput({ value, today, error, onChange, onBlur, disabled, note }) {
  const reading = parseAgeOrDob(value, today);
  const description = note ?? (reading.ok ? reading.reading : `For example ${AGE_OR_DOB_EXAMPLES}`);
  return (
    <TextInput
      name="birthText"
      label="Age or date of birth"
      description={description}
      autoComplete="off"
      spellCheck={false}
      value={value}
      error={error}
      disabled={disabled}
      onChange={(e) => {
        const { value: typed } = e.currentTarget;
        onChange(typed);
      }}
      onBlur={onBlur}
      withAsterisk
    />
  );
}
