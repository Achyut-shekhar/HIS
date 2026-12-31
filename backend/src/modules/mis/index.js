// The mis module (Phase 2 slice 36): the president's red flags, the frozen daily numbers and the 9:00 digest. Other modules never import it; it never imports them. The modules that own the data hand it
// their SIGNALS (red-flag rules) and MEASURES (daily counts) as arrays on the object they return from createXModule (`signals`, `measures`, next to `jobs`); backend/src/modules/index.js collects them and
// calls createMisModule({ signals, measures }). The two signals about the platform itself (alerts nobody acknowledged, daily jobs not done) are this module's own.
import { buildMeasureRegistry, buildMonthlyRegistry, buildSignalRegistry, missingMeasures, missingMonthly, missingSignals } from "./registry.js";
import { digestJob } from "./features/digest/digest.job.js";
import { dailySnapshotJob } from "./features/snapshots/snapshot.job.js";
import { kpiDefinitionKind } from "./features/kpis/kpi-definition.kind.js";
import { monthlyPackJob, monthlyReleaseJob } from "./features/monthly/monthly.job.js";
import { misRouter } from "./mis.router.js";
import { alertsMonthly } from "./monthly/alerts.monthly.js";
import { alertUnacknowledgedSignal } from "./signals/platform-alert-unacknowledged.js";
import { jobMissedSignal } from "./signals/platform-job-missed.js";

/**
 * The module as createApp mounts it, under /api/v1/mis. Throws at start when a definition has a code that is not in the shared catalogue or is defined twice. `registered` lists the codes that
 * have a definition (for the completeness test); a catalogue code with no definition is skipped at evaluation and logged as "not registered".
 */
export function createMisModule({ signals = [], measures = [], monthly = [], approvals = null } = {}) {
  const signalRegistry = buildSignalRegistry([...signals, alertUnacknowledgedSignal, jobMissedSignal]);
  const measureRegistry = buildMeasureRegistry(measures);
  // Slice 37: the monthly measures the modules return as `monthly` on their module object, and this module's own (the critical-value alert counts). Checked like the others.
  const monthlyRegistry = buildMonthlyRegistry([...monthly, ...alertsMonthly]);
  // The KPI definition kind goes on the one approvals engine the app creates (modules/index.js); a test that builds the module without one has no proposals.
  if (approvals) approvals.registerKind(kpiDefinitionKind);
  return {
    path: "/mis",
    router: (deps) => misRouter({ ...deps, signals: signalRegistry, approvals }),
    jobs: [
      dailySnapshotJob({ measures: measureRegistry }),
      digestJob({ signals: signalRegistry, measures: measureRegistry }),
      monthlyPackJob({ monthly: monthlyRegistry, measures: measureRegistry }),
      monthlyReleaseJob(),
    ],
    registered: Object.freeze({ signals: Object.freeze([...signalRegistry.keys()]), measures: Object.freeze([...measureRegistry.keys()]), monthly: Object.freeze([...monthlyRegistry.keys()]) }),
    missing: Object.freeze({ signals: Object.freeze(missingSignals(signalRegistry)), measures: Object.freeze(missingMeasures(measureRegistry)), monthly: Object.freeze(missingMonthly(monthlyRegistry)) }),
    // For the demo seed and the tests: the registries themselves.
    registries: Object.freeze({ signals: signalRegistry, measures: measureRegistry, monthly: monthlyRegistry }),
  };
}

export { alertUnacknowledgedSignal, jobMissedSignal };
export { buildDigest } from "./features/digest/digest.service.js";
export { buildPack } from "./features/monthly/pack.build.js";
export { releaseDuePacks } from "./features/monthly/monthly.service.js";
export { freezeDate, recountBefore } from "./features/snapshots/snapshots.service.js";
// For the demo seed (slice 36, E11): the president's login, then the frozen numbers, the restatement, the digests and the rule change, through the real code.
export { DEMO_MIS_STAFF, seedDemoMis, seedDemoMisStaff } from "./seed/demo-mis.js";
export { DEMO_UNSIGNED_KPIS, DEMO_WAITING_KPI, seedDemoMonthly } from "./seed/demo-monthly.js";
