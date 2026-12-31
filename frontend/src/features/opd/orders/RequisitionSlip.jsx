// The requisition for the lab or imaging desk, as printed and as previewed:
// patient, visit, the ordered items with priority, note and payment status.
// Never a price. Plain HTML and CSS (shared/slip.css), from what the screen
// already read; cancelled items are left out.
import { formatUhid } from "@his/shared/uhid";
import { SLIP_ORG } from "../../../shared/print.jsx";
import { formatInstant } from "../../../shared/when.js";
import { orderPaymentWords, orderPriorityWords } from "../words.js";
import { isActiveItem } from "./orders-form.js";

export function RequisitionSlip({ visit, items }) {
  const active = items.filter(isActiveItem);
  return (
    <article className="his-slip" aria-label="Requisition slip">
      <p className="his-slip-org">{SLIP_ORG}</p>
      <h2 className="his-slip-title">Requisition</h2>
      <dl className="his-slip-rows">
        <dt>Patient</dt>
        <dd>{visit.patient?.fullName}</dd>
        <dt>UHID</dt>
        <dd className="his-mono">{formatUhid(visit.patient?.uhid)}</dd>
        <dt>Visit no.</dt>
        <dd className="his-mono">{visit.visitNo}</dd>
        <dt>Doctor</dt>
        <dd>{visit.doctor?.fullName}</dd>
        <dt>Department</dt>
        <dd>{visit.department?.name}</dd>
        {active.map((i) => (
          <Row key={i.id} item={i} />
        ))}
      </dl>
      {active[0]?.orderedAt && <p className="his-slip-foot">Ordered {formatInstant(active[0].orderedAt)}.</p>}
    </article>
  );
}

function Row({ item }) {
  return (
    <>
      <dt>{item.service.departmentName ?? "Order"}</dt>
      <dd>
        {item.service.name} ({orderPriorityWords(item.priority)}, {orderPaymentWords(item.payment?.status)})
        {item.note ? ` Note: ${item.note}` : ""}
      </dd>
    </>
  );
}
