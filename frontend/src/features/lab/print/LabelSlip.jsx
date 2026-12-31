// The sample label, as printed and as previewed on screen: the sample number
// as a Code 128 barcode, the patient's name and UHID, the tests, the container
// and the collection time. Plain HTML and CSS (shared/slip.css), from the
// label the server answered (GET /lab/samples/:id/label). Printed only after
// the identity check: the server refuses to give a label for an unchecked sample.
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { containerWords } from "../words.js";
import { Barcode } from "../../../shared/barcode/Barcode.jsx";

export function LabelSlip({ label }) {
  return (
    <article className="his-slip" aria-label="Sample label">
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">Sample label{label.urgent ? " - URGENT" : ""}</h2>
      <Barcode value={label.barcodeValue ?? label.sampleNo} label="Barcode of the sample number" />
      <p className="his-slip-token his-mono" style={{ fontSize: "13pt" }}>
        {label.sampleNo}
      </p>
      <dl className="his-slip-rows">
        <dt>Patient</dt>
        <dd>{label.patient?.fullName}</dd>
        <dt>UHID</dt>
        <dd className="his-mono">{formatUhid(label.patient?.uhid)}</dd>
        <dt>Age, sex</dt>
        <dd>
          {label.patient?.ageText}, {label.patient?.sex}
        </dd>
        <dt>Container</dt>
        <dd>{label.containerLabel ?? containerWords(label.container)}</dd>
        <dt>Tests</dt>
        <dd>{(label.tests ?? []).join(", ")}</dd>
        <dt>Collected</dt>
        <dd>{formatInstant(label.collectedAt)}</dd>
      </dl>
    </article>
  );
}
