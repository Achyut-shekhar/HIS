// The chart's Diet tab (slice 21): the current diet, its history and Change diet for those who may order it.
import { DietPanel } from "./DietPanel.jsx";

export function DietTab({ chart }) {
  return <DietPanel admissionId={chart.admissionId} />;
}
