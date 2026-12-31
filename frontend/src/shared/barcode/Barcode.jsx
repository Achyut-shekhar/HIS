// A Code 128 barcode as SVG (barcode/code128.js), crisp at any print size.
// `value` is the sample number; the quiet zone (10 modules each side) is added.
import { QUIET_ZONE_MODULES, barRuns, encodeCode128 } from "./code128.js";

/** moduleMm: the width of the thinnest bar (0.33 mm prints well on a label printer). */
export function Barcode({ value, moduleMm = 0.33, heightMm = 12, label = "Barcode" }) {
  const modules = encodeCode128(value);
  const total = modules.length + 2 * QUIET_ZONE_MODULES;
  return (
    <svg
      role="img"
      aria-label={`${label} ${value}`}
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${total} 10`}
      preserveAspectRatio="none"
      width={`${(total * moduleMm).toFixed(2)}mm`}
      height={`${heightMm}mm`}
      shapeRendering="crispEdges"
      style={{ display: "block", margin: "0 auto" }}
    >
      <rect width={total} height="10" fill="#fff" />
      {barRuns(modules).map((r) => (
        <rect key={r.x} x={r.x + QUIET_ZONE_MODULES} y="0" width={r.width} height="10" fill="#000" />
      ))}
    </svg>
  );
}
