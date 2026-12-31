// The feedback slip, as printed (shared/slip.css): the hospital's name, the question, the department and the date, the QR code and the link in small type, and
// how long it works. No patient data: no name, UHID, doctor or visit number. The link carries the token in its fragment; it is drawn here from the answer of
// POST /quality/feedback/links and never stored anywhere.
import { QRCodeSVG } from "qrcode.react";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatDay } from "../../../shared/when.js";

export const SLIP_QUESTIONS = Object.freeze({ OPD_VISIT: "How was your visit?", DISCHARGE: "How was your stay?" });

export function FeedbackSlip({ link }) {
  return (
    <article className="his-slip" aria-label="Feedback slip">
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">{SLIP_QUESTIONS[link.kind] ?? SLIP_QUESTIONS.OPD_VISIT}</h2>
      <dl className="his-slip-rows">
        <dt>Department</dt>
        <dd>{link.departmentName}</dd>
        <dt>Date</dt>
        <dd>{formatDay(link.serviceDate)}</dd>
      </dl>
      <div style={{ display: "flex", justifyContent: "center", margin: "3mm 0" }}>
        <QRCodeSVG value={link.url} size={150} level="M" marginSize={2} title="Feedback link" />
      </div>
      <p className="his-mono" style={{ fontSize: "6.5pt", overflowWrap: "anywhere", textAlign: "center" }}>
        {link.url}
      </p>
      <p className="his-slip-foot">This link works once, until {formatDay(link.expiresOn)}. You do not need to give your name.</p>
      <p className="his-slip-foot">If you cannot use the link, ask for a paper form at the front desk.</p>
    </article>
  );
}
