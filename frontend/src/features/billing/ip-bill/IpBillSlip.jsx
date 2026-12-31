// An inpatient bill as printed (an interim or a final bill, A4): the organisation name, the bill number, the patient, the payer, the
// lines by category, the totals and what is due or left over. It prints the frozen snapshot the server sends; nothing is computed here.
import { IP_BILL_KIND_LABELS, PACKAGES_NOT_SET_UP_TEXT } from "@his/shared/contracts/discharge";
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatDay, formatInstant } from "../../../shared/when.js";
import { PackageSummary } from "../packages/PackageSummary.jsx";
import { BillLines } from "./BillLines.jsx";
import { SignedMoney } from "./signed-money.jsx";
import { madeLine } from "./system-bill.js";

export function IpBillSlip({ print }) {
  const bill = print.bill;
  return (
    <article className="his-slip" aria-label="Bill print" style={{ maxWidth: "190mm", border: "none" }}>
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">{IP_BILL_KIND_LABELS[bill.kind]}</h2>
      <p style={{ textAlign: "center" }}>{bill.number}</p>
      <p>
        {bill.patient.fullName}, UHID {formatUhid(bill.patient.uhid)}, IP number {bill.ipNo}
      </p>
      <p>
        Payer: {bill.payer.kind === "PANEL" ? `Panel (${bill.payer.priceList.name})` : "Cash"}
        {bill.billedThrough ? `. Billed through ${formatDay(bill.billedThrough)}` : ""}
      </p>
      <BillLines lines={bill.lines} categories={bill.categories} label="Bill lines" />
      <PackageSummary bill={bill} small />
      <p>
        Total charges: <SignedMoney paise={bill.totalPaise} />. Deposits: <SignedMoney paise={bill.depositsPaise} />. Settlements: <SignedMoney paise={bill.settlementsPaise} />.
      </p>
      {bill.amountDuePaise > 0 && (
        <p>
          <strong>
            Amount due: <SignedMoney paise={bill.amountDuePaise} />
          </strong>
        </p>
      )}
      {bill.depositToRefundPaise > 0 && (
        <p>
          <strong>
            Deposit to refund: <SignedMoney paise={bill.depositToRefundPaise} />
          </strong>
        </p>
      )}
      {bill.kind === "INTERIM" && !bill.package && <p style={{ fontSize: "9pt" }}>{bill.packagesText ?? PACKAGES_NOT_SET_UP_TEXT}</p>}
      <p style={{ fontSize: "9pt" }}>
        {madeLine(bill)}. Printed {formatInstant(print.printedAt ?? new Date().toISOString())}
        {print.printedBy ? ` by ${print.printedBy.fullName}` : ""}.
      </p>
    </article>
  );
}
