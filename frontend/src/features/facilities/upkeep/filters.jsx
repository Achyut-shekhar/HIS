// The filter row shared by the upkeep lists: kind of asset, unit and category. Plain selects (labelled), values sent in a POST body only.
import { NativeSelect } from "@mantine/core";
import { ALL_ASSET_CATEGORIES, ASSET_CATEGORIES, ASSET_KINDS } from "@his/shared/facilities-rules";
import { assetCategoryWords, assetKindWords } from "../words.js";
import { useLookups } from "./upkeep.queries.js";

export function KindSelect({ value, onChange }) {
  return <NativeSelect label="Kind" data={[{ value: "", label: "Biomedical and facility" }, ...ASSET_KINDS.map((k) => ({ value: k, label: assetKindWords(k) }))]} value={value} onChange={(e) => onChange(e.currentTarget.value)} w={220} />;
}

export function UnitSelect({ value, onChange }) {
  const lookups = useLookups();
  const units = lookups.data?.units ?? [];
  return <NativeSelect label="Unit" data={[{ value: "", label: "All units" }, ...units.map((u) => ({ value: u.id, label: u.name }))]} value={value} onChange={(e) => onChange(e.currentTarget.value)} w={220} />;
}

export function CategorySelect({ kind, value, onChange }) {
  const list = kind ? ASSET_CATEGORIES[kind] : ALL_ASSET_CATEGORIES;
  return <NativeSelect label="Category" data={[{ value: "", label: "All categories" }, ...list.map((c) => ({ value: c, label: assetCategoryWords(c) }))]} value={value} onChange={(e) => onChange(e.currentTarget.value)} w={220} />;
}
