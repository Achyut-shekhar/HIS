// The tabs of the stock pages (Stock, Near expiry, Expired) and the store picker they share. The chosen store travels in the address as ?store=CODE
// (a fixed store code, never patient data); no store means the OPD pharmacy, as before. The directory lists the stores with their kinds; the in-transit
// store is never offered (nothing is on its shelf).
import { Button, Group, NativeSelect } from "@mantine/core";
import { Link, useSearchParams } from "react-router";
import { useStoreDirectory } from "../pharmacy.queries.js";

const TABS = Object.freeze([
  { to: "/pharmacy/stock", label: "Stock" },
  { to: "/pharmacy/near-expiry", label: "Near expiry" },
  { to: "/pharmacy/expired", label: "Expired" },
]);
const KIND_WORDS = Object.freeze({ MAIN: "Main store", PHARMACY: "Pharmacy", OT: "OT store" });
export const DEFAULT_STORE = "OPD_PHARMACY";

/** The chosen store code ("" = the OPD pharmacy: no parameter is sent) and its setter, from the address. `allStores` makes "" mean every store (Expired). */
export function useStoreChoice() {
  const [params, setParams] = useSearchParams();
  const store = params.get("store") ?? "";
  return [store, (code) => setParams(code ? { store: code } : {}, { replace: true })];
}

export function StockTabs({ current, store, onStore, withAll = false, onlyExpired = false, children = null }) {
  const directory = useStoreDirectory();
  const stores = (directory.data?.stores ?? []).filter((s) => s.active && s.kind !== "TRANSIT");
  const options = [
    ...(withAll ? [{ value: "", label: "All stores" }] : []),
    ...stores.map((s) => ({ value: s.code === DEFAULT_STORE && !withAll ? "" : s.code, label: `${s.name} (${KIND_WORDS[s.kind] ?? s.kind})` })),
  ];
  return (
    <Group justify="space-between" align="flex-end" wrap="wrap">
      <Group gap="xs" role="navigation" aria-label="Stock views">
        {TABS.filter((t) => !onlyExpired || t.label === "Expired").map((t) => (
          <Button key={t.to} component={Link} to={store ? `${t.to}?store=${encodeURIComponent(store)}` : t.to} size="xs" variant={t.label === current ? "filled" : "default"} aria-current={t.label === current ? "page" : undefined}>
            {t.label}
          </Button>
        ))}
      </Group>
      <Group align="flex-end">
        {stores.length > 0 && <NativeSelect label="Store" data={options} value={store === DEFAULT_STORE && !withAll ? "" : store} onChange={(e) => onStore(e.currentTarget.value)} />}
        {children}
      </Group>
    </Group>
  );
}
