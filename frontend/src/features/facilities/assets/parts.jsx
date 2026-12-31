// Small pieces the asset screens share (slice 32, assets builder): the loading and refusal line of a read, the status and flag badges, and the asset fields
// of the Register asset form and the Edit dialog. Plain text only: nothing typed goes in an address.
import { Alert, Badge, Center, Group, Loader, NativeSelect, NumberInput, TextInput } from "@mantine/core";
import { ALL_ASSET_CATEGORIES, ASSET_CATEGORIES, CRITICALITIES, INTERVAL_MAX_MONTHS, INTERVAL_MIN_MONTHS } from "@his/shared/facilities-rules";
import { assetCategoryWords, assetFlagWords, assetStatusWords, criticalityWords, facilitiesRefusalText } from "../words.js";

/** The loading line, or the refusal in plain words, of a read; nothing once it succeeded. */
export function QueryState({ query, what }) {
  if (query.isPending && query.fetchStatus !== "idle") {
    return (
      <Center py="md" role="status" aria-label={`Loading ${what}`}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (query.isError) {
    return (
      <Alert color="red" role="alert">
        {facilitiesRefusalText(query.error)}
      </Alert>
    );
  }
  return null;
}

const STATUS_COLOR = { IN_SERVICE: "green", OUT_OF_SERVICE: "red", RETIRED: "gray" };
const FLAG_COLOR = { PM_OVERDUE: "red", CALIBRATION_OVERDUE: "red", PM_DUE_SOON: "yellow", CALIBRATION_DUE_SOON: "yellow", CONTRACT_ENDING: "yellow", NO_CONTRACT: "orange" };

export const StatusBadge = ({ status }) => (
  <Badge color={STATUS_COLOR[status] ?? "gray"} variant="light">
    {assetStatusWords(status)}
  </Badge>
);

/** The flags of an asset, each a badge; nothing when there is none. */
export function FlagBadges({ flags }) {
  if (flags.length === 0) return null;
  return (
    <Group gap={4}>
      {flags.map((f) => (
        <Badge key={f} color={FLAG_COLOR[f] ?? "gray"} variant="light">
          {assetFlagWords(f)}
        </Badge>
      ))}
    </Group>
  );
}

export const categoryOptions = (kind) => (kind ? ASSET_CATEGORIES[kind] : ALL_ASSET_CATEGORIES).map((c) => ({ value: c, label: assetCategoryWords(c) }));
export const unitOptions = (units, first = "Choose the unit") => [{ value: "", label: first }, ...(units ?? []).map((u) => ({ value: u.id, label: u.name }))];

/** The editable values of an asset as the form holds them (strings; an interval blank for none). */
export const valuesOf = (asset) => ({
  name: asset.name,
  category: asset.category,
  make: asset.make,
  model: asset.model ?? "",
  serialNumber: asset.serialNumber ?? "",
  criticality: asset.criticality,
  commissionedOn: asset.commissionedOn,
  pmEveryMonths: asset.pmEveryMonths === null ? "" : String(asset.pmEveryMonths),
  calibrationEveryMonths: asset.calibrationEveryMonths === null ? "" : String(asset.calibrationEveryMonths),
});
const months = (v) => (v === "" || v === null || v === undefined ? null : Number(v));
/** The values as the API's fields. */
export const bodyOf = (v) => ({
  name: v.name.trim(),
  category: v.category,
  make: v.make.trim(),
  model: v.model.trim() === "" ? null : v.model.trim(),
  serialNumber: v.serialNumber.trim() === "" ? null : v.serialNumber.trim(),
  criticality: v.criticality,
  commissionedOn: v.commissionedOn,
  pmEveryMonths: months(v.pmEveryMonths),
  calibrationEveryMonths: months(v.calibrationEveryMonths),
});

/** The asset fields (not the kind or the location): values and set(name, value) come from the caller. */
export function AssetFields({ values, set, kind, disabled }) {
  const text = (name) => ({ name, value: values[name], onChange: (e) => set(name, e.currentTarget.value), disabled });
  const interval = (name) => ({ name, value: values[name], onChange: (v) => set(name, v === "" ? "" : String(v)), disabled, min: INTERVAL_MIN_MONTHS, max: INTERVAL_MAX_MONTHS, allowDecimal: false });
  return (
    <>
      <TextInput label="Name" withAsterisk maxLength={120} {...text("name")} />
      <NativeSelect label="Category" withAsterisk data={[{ value: "", label: "Choose the category" }, ...categoryOptions(kind)]} {...text("category")} />
      <TextInput label="Make" withAsterisk maxLength={120} {...text("make")} />
      <TextInput label="Model" maxLength={120} {...text("model")} />
      <TextInput label="Serial number" description="Each make can have a serial number once" maxLength={120} {...text("serialNumber")} />
      <NativeSelect label="Criticality" data={CRITICALITIES.map((c) => ({ value: c, label: criticalityWords(c) }))} {...text("criticality")} />
      <TextInput type="date" label="Commissioned on" withAsterisk {...text("commissionedOn")} />
      <NumberInput label="Preventive maintenance every (months)" description="Leave empty for none" {...interval("pmEveryMonths")} />
      <NumberInput label="Calibration every (months)" description="Leave empty for none" {...interval("calibrationEveryMonths")} />
    </>
  );
}
