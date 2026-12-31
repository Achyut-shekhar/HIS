// The patient's fields, shared by registration and edit. The parent owns the
// values (strings, as typed) and the errors; this only lays them out in the
// order the counter asks for them. Every input has a `name` equal to its
// form field, so the parent can focus the first invalid one.
//
// Keys (handled by the parent form's onKeyDown, see shared/keyboard.js):
// Enter moves to the next field; on the sex radios, M, F and O choose.
import { Checkbox, Group, NativeSelect, Radio, Stack, TextInput } from "@mantine/core";
import { RELATIONS } from "@his/shared/contracts/patients";
import { RELATION_LABEL, relationLabel } from "../format.js";
import { AgeOrDobInput } from "./AgeOrDobInput.jsx";

const SEX_KEYS = Object.freeze({ f: "FEMALE", m: "MALE", o: "OTHER" });
const RELATION_OPTIONS = [{ value: "", label: "None" }, ...RELATIONS.map((r) => ({ value: r, label: RELATION_LABEL[r] }))];

export function PatientForm({ values, errors, onChange, onBlur, today, disabled = false, withLegacyMrn = true, birthNote }) {
  // Read the value before calling the parent's setter: React runs state
  // updaters later, when event.currentTarget is already null.
  const text = (field) => ({
    name: field,
    value: values[field],
    error: errors[field],
    disabled,
    autoComplete: "off",
    onChange: (e) => {
      const { value } = e.currentTarget;
      onChange(field, value);
    },
    onBlur: () => onBlur(field),
  });

  function sexKeys(event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const sex = SEX_KEYS[event.key.toLowerCase()];
    if (!sex) return;
    event.preventDefault();
    onChange("sex", sex);
  }

  const preview = relationLabel(values.sex, values.relation);
  return (
    <Stack gap="sm">
      <TextInput label="Full name" withAsterisk spellCheck={false} data-autofocus autoFocus {...text("fullName")} />
      <div onKeyDown={sexKeys}>
        <Radio.Group
          name="sex"
          label="Sex"
          description="Press F, M or O"
          withAsterisk
          value={values.sex}
          error={errors.sex}
          onChange={(value) => onChange("sex", value)}
          onBlur={() => onBlur("sex")}
        >
          <Group mt={4}>
            <Radio value="FEMALE" label="Female (F)" disabled={disabled} />
            <Radio value="MALE" label="Male (M)" disabled={disabled} />
            <Radio value="OTHER" label="Other (O)" disabled={disabled} />
          </Group>
        </Radio.Group>
      </div>
      <AgeOrDobInput
        value={values.birthText}
        today={today}
        error={errors.birthText}
        disabled={disabled}
        note={birthNote}
        onChange={(value) => onChange("birthText", value)}
        onBlur={() => onBlur("birthText")}
      />
      <Group align="flex-start" gap="md">
        <TextInput label="Mobile" inputMode="tel" style={{ flex: 1 }} {...text("mobile")} disabled={disabled || values.noMobile} />
        <Checkbox
          mt={30}
          name="noMobile"
          label="No mobile (Alt+M)"
          data-enter-skip
          checked={values.noMobile}
          error={errors.noMobile}
          disabled={disabled}
          onChange={(e) => {
            const { checked } = e.currentTarget;
            onChange("noMobile", checked);
          }}
          onBlur={() => onBlur("noMobile")}
        />
      </Group>
      <Group align="flex-start" gap="md" grow>
        <NativeSelect label="Relation" data={RELATION_OPTIONS} {...text("relation")} />
        <TextInput
          label="Relative's name"
          description={preview ? `Shows as: ${preview} ${values.relativeName.trim() || "..."}` : "Father, mother, husband, wife or guardian"}
          spellCheck={false}
          {...text("relativeName")}
        />
      </Group>
      <Group align="flex-start" gap="md" grow>
        <TextInput label="Relative's phone" description="Optional, 10-digit mobile" inputMode="tel" spellCheck={false} {...text("relativePhone")} />
        <TextInput label="Email" description="Optional" type="email" inputMode="email" spellCheck={false} maxLength={254} {...text("email")} />
      </Group>
      <TextInput label="PIN code" inputMode="numeric" maxLength={6} {...text("pinCode")} />
      <TextInput label="Address line" {...text("addressLine")} />
      <TextInput label="City or village" {...text("cityOrVillage")} />
      {withLegacyMrn && <TextInput label="Old hospital number" description="From an old card, if the patient has one" spellCheck={false} {...text("legacyMrn")} />}
    </Stack>
  );
}
