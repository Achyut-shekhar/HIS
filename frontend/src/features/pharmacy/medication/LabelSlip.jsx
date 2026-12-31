// The ward medicine label (M6), as printed and as previewed on screen, from the label the server answered
// (POST /pharmacy/ward-dispense-lines/:id/label-prints -> label): patient name, UHID, IP no., ward and bed, the drug (generic,
// brand, strength, form), dose, route and frequency (or STAT, or "When needed: ..., at least n h apart"), batch, expiry, date
// dispensed, quantity, HIGH ALERT where flagged, and a Code 128 barcode of the label code. A reprint is marked "REPRINT".
// The barcode is the label code only: no patient data. The nurse scans it at the bedside.
import { formatUhid } from "@his/shared/uhid";
import { Barcode } from "../../../shared/barcode/Barcode.jsx";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatDay } from "../../../shared/when.js";
import { doseUnitText, routeText } from "./order-words.js";
import "./label.css";

export function LabelSlip({ label }) {
  const { patient, item } = label;
  const where = [label.ward?.name ?? label.ward, label.bed?.code ?? label.bed].filter((v) => typeof v === "string" && v !== "");
  return (
    <article className="his-slip his-med-label" aria-label="Medicine label">
      <p className="his-slip-org">
        {SLIP_ORG}
        {label.reprint ? " - REPRINT" : ""}
      </p>
      <p className="his-med-label-name">{patient.fullName}</p>
      <div className="his-med-label-line">
        <span>
          UHID <span className="his-mono">{formatUhid(patient.uhid)}</span>
        </span>
        <span>
          IP no. <span className="his-mono">{label.ipNo}</span>
        </span>
        {where.length > 0 && <span>{where.join(", bed ")}</span>}
      </div>
      <p className="his-med-label-drug">
        {item.genericName}
        {item.brand ? ` (${item.brand})` : ""} {item.strength} {String(item.form ?? "").toLowerCase()}
      </p>
      <div className="his-med-label-line">
        <span>
          Dose {label.dose} {doseUnitText(label.doseUnit)}
        </span>
        <span>{routeText(label.route)}</span>
        <span>{label.frequencyText}</span>
        {label.highAlert && <span className="his-med-label-alert">HIGH ALERT</span>}
      </div>
      <div className="his-med-label-line">
        <span>Batch {label.batchNo}</span>
        <span>Expires {formatDay(label.expiry)}</span>
        <span>Dispensed {formatDay(label.dispensedOn)}</span>
        <span>Quantity {label.quantity}</span>
      </div>
      <Barcode value={label.barcode?.value ?? label.labelCode} label="Barcode of the label code" heightMm={10} />
      <p className="his-med-label-code his-mono">{label.labelCode}</p>
    </article>
  );
}
