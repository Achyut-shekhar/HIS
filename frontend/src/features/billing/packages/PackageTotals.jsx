// The package's two totals beside the other totals of an account or a bill: the package price (billed once, at the price frozen on attach)
// and what the package covered of the lines (positive paise from the server, shown negative). Renders nothing when there is no package.
// Totals: net charges = package price + charges - reversals - credits - discounts - covered by package.
import { Text } from "@mantine/core";
import { SignedMoney } from "../ip-bill/signed-money.jsx";

function Fact({ label, children }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      {children}
    </div>
  );
}

export function PackageTotals({ totals }) {
  const price = totals?.packagePricePaise ?? 0;
  const covered = totals?.coveredByPackagePaise ?? 0;
  if (price === 0 && covered === 0) return null;
  return (
    <>
      <Fact label="Package price">
        <SignedMoney paise={price} />
      </Fact>
      <Fact label="Covered by package">
        <SignedMoney paise={covered === 0 ? 0 : -covered} />
      </Fact>
    </>
  );
}
