// The visit fields that follow the doctor: Visit type, Consultation, Payer
// and, for a panel, Panel name and Panel reference. Shared by New OPD visit
// and the appointment check-in, so both ask the same things the same way.
// Presentational: the page holds the values, `set(field, value)` changes one,
// `options` is the department's { doctors, services, panels } (or null while
// it loads).
import { Alert, Group, NativeSelect, Radio, TextInput } from "@mantine/core";
import { PANEL_REFERENCE_MAX } from "./new-visit-form.js";

const choose = (label) => [{ value: "", label }];

export function VisitFields({ shown, options, pending, fieldError, set }) {
  const serviceData = [...choose(options ? "Choose one" : "Choose the department first"), ...(options?.services ?? []).map((s) => ({ value: s.id, label: s.name }))];
  const panelData = [...choose("Choose one"), ...(options?.panels ?? []).map((p) => ({ value: p.id, label: p.name }))];
  const noPanel = options && options.panels.length === 0;
  return (
    <>
      <Radio.Group label="Visit type" name="visitType" withAsterisk value={shown.visitType} error={fieldError("visitType")} onChange={(value) => set("visitType", value)}>
        <Group mt={4}>
          <Radio value="NEW" label="New" disabled={pending} />
          <Radio value="FOLLOW_UP" label="Follow-up" disabled={pending} />
        </Group>
      </Radio.Group>
      <NativeSelect
        label="Consultation"
        name="serviceId"
        withAsterisk
        data={serviceData}
        value={shown.serviceId}
        error={fieldError("serviceId")}
        disabled={pending || !options}
        onChange={(e) => {
          const { value } = e.currentTarget;
          set("serviceId", value);
        }}
      />
      <Radio.Group label="Payer" name="payerKind" withAsterisk value={shown.payerKind} error={fieldError("payerKind")} onChange={(value) => set("payerKind", value)}>
        <Group mt={4}>
          <Radio value="CASH" label="Cash" disabled={pending} />
          <Radio value="PANEL" label="Panel" disabled={pending} />
        </Group>
      </Radio.Group>
      {shown.payerKind === "PANEL" && (
        <>
          {noPanel && (
            <Alert color="gray" role="status">
              No panel is active. Choose Cash, or ask billing.
            </Alert>
          )}
          <NativeSelect
            label="Panel name"
            name="priceListId"
            withAsterisk
            data={panelData}
            value={shown.priceListId}
            error={fieldError("priceListId")}
            disabled={pending || !options || noPanel}
            onChange={(e) => {
              const { value } = e.currentTarget;
              set("priceListId", value);
            }}
          />
          <TextInput
            label="Panel reference"
            description={`The policy or authorisation number, up to ${PANEL_REFERENCE_MAX} characters`}
            name="reference"
            withAsterisk
            autoComplete="off"
            spellCheck={false}
            maxLength={PANEL_REFERENCE_MAX}
            value={shown.reference}
            error={fieldError("reference")}
            disabled={pending}
            onChange={(e) => {
              const { value } = e.currentTarget;
              set("reference", value);
            }}
          />
        </>
      )}
    </>
  );
}
