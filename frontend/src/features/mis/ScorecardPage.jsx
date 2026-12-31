// One scorecard (/mis/scorecards/:id): a doctor in the caller's scope (the medical superintendent, the president, a head of department) or the doctor's own.
// The server answers 404 for any scorecard the caller may not see.
import { useParams } from "react-router";
import { monthLabel } from "@his/shared/kpi-rules";
import { PageHeader } from "../../shared/PageHeader.jsx";
import { useAuth } from "../platform/auth/index.js";
import { MIS_PATHS } from "./mis-paths.js";
import { useScorecard } from "./mis.queries.js";
import { QueryState } from "./parts.jsx";
import { ScorecardView } from "./ScorecardView.jsx";

export function ScorecardPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const query = useScorecard(id ?? null);
  const sc = query.data;
  const mine = Boolean(sc) && Boolean(user?.staffId) && sc.doctor.staffId === user.staffId;
  return (
    <>
      <PageHeader
        title={sc ? `Scorecard: ${monthLabel(sc.month)}` : "Scorecard"}
        parents={mine ? [{ label: "My scorecard", to: MIS_PATHS.myScorecard }] : [{ label: "Scorecards", to: MIS_PATHS.scorecards }]}
        current={sc ? monthLabel(sc.month) : "Scorecard"}
      />
      <QueryState query={query} what="the scorecard" />
      {sc && <ScorecardView scorecard={sc} mine={mine} />}
    </>
  );
}
