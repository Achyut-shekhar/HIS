// The package of a frozen bill (interim or final), as the bill snapshot, its print and the screen show it: the package, its version, the frozen
// price, what it covered, and (on an interim bill) the limits used so far, which replace the old "packages are not set up" note. Everything is
// the snapshot's: `bill.package` (AdmissionPackage as it was when the bill was made) and `bill.limits` (or the package's own `limits`).
import { Stack, Text } from "@mantine/core";
import { Money } from "../../../shared/Money.jsx";
import { LimitsList } from "./LimitsList.jsx";

export function PackageSummary({ bill, small = false }) {
  const pkg = bill.package ?? null;
  if (!pkg) return null;
  const limits = bill.limits ?? pkg.limits ?? [];
  return (
    <Stack gap={4} aria-label="Package on this bill">
      <Text size={small ? "xs" : "sm"}>
        Package: {pkg.package.name} ({pkg.package.code}), version {pkg.versionNo}, <Money paise={pkg.pricePaise} />
        {pkg.priceListName ? ` (${pkg.priceListName})` : ""}.
        {bill.totals?.coveredByPackagePaise > 0 ? (
          <>
            {" "}
            Covered by the package: <Money paise={bill.totals.coveredByPackagePaise} />.
          </>
        ) : null}
      </Text>
      {bill.kind === "INTERIM" && <LimitsList limits={limits} />}
    </Stack>
  );
}
