// The signed discharge summary as printed: a plain A4 page (DC11) with the organisation name, the sections, who signed and when it was
// printed. From the server's print answer ({ summary: { head, sections }, printedAt, printedBy }); nothing is computed here.
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { SummaryView } from "./SummaryView.jsx";

export function SummarySlip({ print, title = "Discharge summary" }) {
  const { head, sections } = print.summary;
  return (
    <article className="his-slip" aria-label={`${title} print`} style={{ maxWidth: "190mm", border: "none" }}>
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">{title}</h2>
      <p style={{ textAlign: "center" }}>
        Version {head.versionNo}
        {head.amendmentReason ? ` (amended: ${head.amendmentReason})` : ""}
      </p>
      <SummaryView sections={sections} label="Printed summary" />
      <p style={{ marginTop: "10mm" }}>
        Signed by {head.signedBy?.fullName} on {formatInstant(head.signedAt)}
      </p>
      <p style={{ fontSize: "9pt" }}>
        Printed {formatInstant(print.printedAt)} by {print.printedBy.fullName}
      </p>
    </article>
  );
}
