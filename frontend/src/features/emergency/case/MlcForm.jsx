// The medico-legal details form, in a dialog: used by Mark as MLC and Update MLC details. Nothing about the case is
// public: only the doctor of an open case writes it, and every open of the record is logged.
import { useState } from "react";
import { Alert, Button, Group, Modal, NativeSelect, Radio, Stack, Text, TextInput, Textarea, Title } from "@mantine/core";
import { TEXT_MAX } from "@his/shared/contracts/emergency";
import { PROBLEM } from "@his/shared/problems";
import { edRefusalText, INTIMATION_OPTIONS, MLC_NATURE_OPTIONS } from "../words.js";
import { checkMlcForm, emptyMlcForm, serverMlcErrors } from "./mlc-form.js";

/**
 * initial: a filled form (an update), or none. onSubmit(details): the parent sends it. pending and error: the
 * parent's send. The dialog closes itself only through onClose.
 */
export function MlcFormDialog({ title, submitLabel, initial = null, pending, error, onSubmit, onClose, note = null }) {
  const [values, setValues] = useState(() => initial ?? emptyMlcForm());
  const [errors, setErrors] = useState({});
  const set = (patch) => {
    setValues((v) => ({ ...v, ...patch }));
    setErrors({});
  };
  const serverErrors = error?.code === PROBLEM.VALIDATION_FAILED ? serverMlcErrors(error.errors) : {};
  const shown = (f) => errors[f] ?? serverErrors[f];

  function submit() {
    if (pending) return;
    const { details, errors: found } = checkMlcForm(values);
    setErrors(found ?? {});
    if (details) onSubmit(details);
  }

  return (
    <Modal opened onClose={pending ? () => {} : onClose} size="lg" centered title={<Title order={4} component="span">{title}</Title>}>
      <Stack gap="sm">
        {note && (
          <Text size="sm" c="dimmed">
            {note}
          </Text>
        )}
        <NativeSelect label="Nature of the case" name="nature" withAsterisk data={[{ value: "", label: "Choose one" }, ...MLC_NATURE_OPTIONS]} value={values.nature} error={shown("nature")} disabled={pending} onChange={(e) => set({ nature: e.currentTarget.value })} />
        <Textarea label="History as told" name="historyAsTold" withAsterisk minRows={3} autosize maxLength={TEXT_MAX} value={values.historyAsTold} error={shown("historyAsTold")} disabled={pending} onChange={(e) => set({ historyAsTold: e.currentTarget.value })} />
        <Textarea label="Injuries noted" name="injuriesNoted" withAsterisk minRows={3} autosize maxLength={TEXT_MAX} value={values.injuriesNoted} error={shown("injuriesNoted")} disabled={pending} onChange={(e) => set({ injuriesNoted: e.currentTarget.value })} />
        <TextInput label="Police station" name="policeStation" withAsterisk autoComplete="off" maxLength={100} value={values.policeStation} error={shown("policeStation")} disabled={pending} onChange={(e) => set({ policeStation: e.currentTarget.value })} />
        <Group grow align="flex-start">
          <TextInput type="datetime-local" label="Police told at" name="intimatedAtText" withAsterisk value={values.intimatedAtText} error={shown("intimatedAtText")} disabled={pending} onChange={(e) => set({ intimatedAtText: e.currentTarget.value })} />
          <NativeSelect label="How were the police told?" name="intimationMode" withAsterisk data={[{ value: "", label: "Choose one" }, ...INTIMATION_OPTIONS]} value={values.intimationMode} error={shown("intimationMode")} disabled={pending} onChange={(e) => set({ intimationMode: e.currentTarget.value })} />
        </Group>
        <Group grow align="flex-start">
          <TextInput label="Officer's name (optional)" name="officerName" autoComplete="off" maxLength={100} value={values.officerName} error={shown("officerName")} disabled={pending} onChange={(e) => set({ officerName: e.currentTarget.value })} />
          <TextInput label="GD entry number (optional)" name="gdEntryNo" autoComplete="off" maxLength={40} value={values.gdEntryNo} error={shown("gdEntryNo")} disabled={pending} onChange={(e) => set({ gdEntryNo: e.currentTarget.value })} />
        </Group>
        <Radio.Group label="Did the police bring the patient?" name="broughtByPolice" withAsterisk value={values.broughtByPolice} error={shown("broughtByPolice")} onChange={(broughtByPolice) => set({ broughtByPolice })}>
          <Group mt={4}>
            <Radio value="yes" label="Yes" disabled={pending} />
            <Radio value="no" label="No" disabled={pending} />
          </Group>
        </Radio.Group>
        {error && !(error.code === PROBLEM.VALIDATION_FAILED && Object.keys(serverErrors).length > 0) && (
          <Alert color="red" role="alert">
            {edRefusalText(error)}
          </Alert>
        )}
        <Group justify="space-between">
          <Button variant="subtle" color="gray" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button loading={pending} onClick={submit}>
            {submitLabel}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
