// The hospital modules the API mounts under /api/v1, in order. A new module
// is added here (and gets its own folder under src/modules/).
//
// One approvals engine per app: modules that need a second person's decision
// receive it here and register their kinds while they are built. Its own
// module (/approvals) is mounted last, because module() freezes the registry.
//
// Two platform features are mounted the same way: the admin API (/admin:
// staff logins, sessions and role grants) and the approvals engine.
import { createAdminModule } from "#platform/admin/index.js";
import { createAlertsModule } from "#platform/alerts/index.js";
import { createApprovals } from "#platform/approvals/index.js";
import { collectModuleJobs, createJobsModule } from "#platform/jobs/index.js";
import { createBillingModule } from "./billing/index.js";
import { createHrModule } from "./hr/index.js";
import { createLabModule } from "./lab/index.js";
import { createInpatientModule, createOtModule, dischargeFactsForBilling } from "./inpatient/index.js";
import { createEmergencyModule, noteExistingRecord } from "./emergency/index.js";
import express from "express";
import { assertAllergiesReviewed, cancelFutureAppointmentsOf, cancelItemIn, createOpdModule, placeOrderItemsIn, reviewAllergiesIn } from "./opd/index.js";
import { createPharmacyModule } from "./pharmacy/index.js";
import { createPatientsModule } from "./patients/index.js";
import { createContrastCheckModule, createRadiologyModule } from "./radiology/index.js";
import { createQualityModule } from "./quality/index.js";
import { createRecordsModule } from "./records/index.js";
import { createFacilitiesModule } from "./facilities/index.js";
import { createMisModule } from "./mis/index.js";

/** A fresh list of the modules, each with its default settings (and a fresh approvals registry). */
export function createModules() {
  const approvals = createApprovals();
  // Billing never imports inpatient: the readiness facts of the final bill and the gate pass come in here (slice 24).
  const billing = createBillingModule({ approvals, dischargeFacts: dischargeFactsForBilling }); // registers billing.tariff_change, billing.catalogue_change, billing.discount, billing.refund and billing.discharge_credit
  const hr = createHrModule({ approvals }); // registers hr.professional_registration
  // Pharmacy, lab and radiology register pharmacy.formulary_change, lab.test_setup_change and radiology.study_setup_change (slice 13) below.
  const admin = createAdminModule({ approvals }); // registers platform.privileged_access
  // The OPD module and radiology's contrast-check route (GET /opd/visits/:id/contrast-check) share the /opd path: composed here, so OPD never imports radiology.
  const opd = createOpdModule();
  const contrast = createContrastCheckModule();
  // Everything else the OPD module returns (its jobs, signals and measures) is carried through: only the router is widened with radiology's route.
  const opdWithContrast = { ...opd, path: opd.path, router: (deps) => express.Router().use(opd.router(deps)).use(contrast.router(deps)) };
  const list = [createPatientsModule({ noteExistingRecord, approvals, opd: { cancelFutureAppointmentsOf } }), billing, hr, opdWithContrast, createPharmacyModule({ approvals }), createLabModule({ approvals }), createRadiologyModule({ approvals }), createInpatientModule({ approvals, opd: { assertAllergiesReviewed, cancelFutureAppointmentsOf, cancelItemIn, placeOrderItemsIn, reviewAllergiesIn } }), createOtModule(), createEmergencyModule(), createQualityModule(), createRecordsModule({ approvals }), createFacilitiesModule(), admin, createAlertsModule()];
  // Slice 36: the mis module (the president's red flags, the frozen daily numbers and the digest) is given the signals (red-flag rules) and measures (daily counts) the other modules define, each returned as arrays
  // on their module object next to `jobs`. It checks at start that every definition is in the shared catalogue and defined once; backend/test/mis-catalogue.test.js proves every catalogue code has one.
  // Slice 37 (the monthly MIS): the same for `monthly` (the monthly counts the KPIs read, each with a hospital form and sometimes a per-doctor form), and the mis module registers mis.kpi_definition on the one approvals engine.
  const mis = createMisModule({ signals: list.flatMap((m) => m.signals ?? []), measures: list.flatMap((m) => m.measures ?? []), monthly: list.flatMap((m) => m.monthly ?? []), approvals }); // registers mis.kpi_definition
  const all = [...list, mis];
  // The /platform module (the Background jobs screen) knows the modules' jobs, which each module exports as `jobs` from its index.js.
  return [...all, createJobsModule({ jobs: collectModuleJobs(all) }), approvals.module()]; // module() freezes the registry
}

export const modules = createModules();
