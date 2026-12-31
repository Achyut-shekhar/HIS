// The run's patients, billing catalogue and staff records, written through the
// running API (the real routes, contracts, idempotency and maker-checker), as
// the people who would write them: kavita.rawat registers the patients (the
// OPD's too); amit.thapa proposes the services and their cash prices
// (and the OPD's consultations, panel and prices: data.js OPD) and
// sunita.pant approves each request with the payload hash it was shown;
// meenakshi.dobhal adds a staff record. enrolTwoStep sets up an IT admin's two-step
// login as the setup screen does (start, then confirm with a code).
import { randomUUID } from "node:crypto";
import { hospitalDate } from "@his/shared/dates";
import { FLOW_PATIENTS, OPD, PATIENTS, REFERRAL_DEPARTMENT, SERVICES, STAFF, USERS } from "./data.js";
import { Authenticator } from "./totp.js";

const CSRF_COOKIE = "__Host-his_csrf";

/** A cookie-keeping client for one login, like the backend tests' Browser (backend/test/helpers.js). */
export class ApiSession {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map(); // "name|path" -> { name, value, path }
  }

  store(res) {
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(";").map((s) => s.trim());
      const i = pair.indexOf("=");
      const name = pair.slice(0, i);
      const value = pair.slice(i + 1);
      const attr = Object.fromEntries(
        attrs.map((a) => {
          const j = a.indexOf("=");
          return j < 0 ? [a.toLowerCase(), true] : [a.slice(0, j).toLowerCase(), a.slice(j + 1)];
        }),
      );
      const key = `${name}|${attr.path ?? "/"}`;
      const expired = attr["max-age"] === "0" || (attr.expires && new Date(attr.expires).getTime() <= Date.now());
      if (expired) this.cookies.delete(key);
      else this.cookies.set(key, { name, value, path: attr.path ?? "/" });
    }
  }

  cookieHeader(urlPath) {
    return [...this.cookies.values()]
      .filter((c) => urlPath === c.path || urlPath.startsWith(c.path.endsWith("/") ? c.path : `${c.path}/`))
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
  }

  async send(method, urlPath, body, headers = {}) {
    const h = { accept: "application/json", ...headers };
    const cookie = this.cookieHeader(urlPath);
    if (cookie) h.cookie = cookie;
    if (method !== "GET") {
      const csrf = [...this.cookies.values()].find((c) => c.name === CSRF_COOKIE)?.value;
      if (csrf) h["x-csrf-token"] = csrf;
    }
    if (body !== undefined) h["content-type"] = "application/json";
    const res = await fetch(`${this.baseUrl}${urlPath}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
    this.store(res);
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* not JSON: the status says enough */
    }
    return { status: res.status, body: json };
  }

  /** Sends and checks the status; a refusal names the step and the problem code only (no values). */
  async expect(status, what, method, urlPath, body, headers) {
    const res = await this.send(method, urlPath, body, headers);
    if (res.status !== status) {
      const lines = (res.body?.errors ?? res.body?.lines ?? []).map((e) => `${e.line ?? ""}:${e.field ?? ""}:${e.code ?? ""}`).join(", ");
      throw new Error(`Seeding ${what}: ${method} ${urlPath} answered ${res.status} ${res.body?.code ?? ""}${lines ? ` (${lines})` : ""}`);
    }
    return res.body;
  }

  async login(username, password) {
    await this.expect(200, "a CSRF token", "GET", "/api/v1/auth/csrf");
    await this.expect(200, `the login of ${username}`, "POST", "/api/v1/auth/login", { username, password });
    return this;
  }

  logout() {
    return this.expect(204, "a logout", "POST", "/api/v1/auth/logout");
  }
}

export const created = () => ({ "Idempotency-Key": randomUUID() });

/** Approves request `id` as `head`, signing the payload hash GET /approvals/:id showed. */
async function approve(head, id, what) {
  const { request } = await head.expect(200, `${what} (read for approval)`, "GET", `/api/v1/approvals/${id}`);
  const out = await head.expect(200, `${what} (approval)`, "POST", `/api/v1/approvals/${id}/approve`, { expectedPayloadHash: request.payloadHash });
  if (out.request?.status !== "APPROVED") throw new Error(`Seeding ${what}: the request is ${out.request?.status ?? "in an unknown state"}, not APPROVED`);
}

/** Registers PATIENTS and OPD.patients, and creates and prices SERVICES and the OPD's consultations and panel. Returns counts. */
export async function seedThroughApi(apiUrl, password) {
  const clerk = await new ApiSession(apiUrl).login(USERS.clerk.username, password);
  for (const [key, p] of Object.entries(PATIENTS)) {
    await clerk.expect(201, `patient ${key}`, "POST", "/api/v1/patients", { patient: p }, created());
  }
  const opdPatients = [...OPD.patients.cash, ...OPD.patients.panel, ...OPD.patients.clinical, ...Object.values(FLOW_PATIENTS)];
  for (const [i, p] of opdPatients.entries()) {
    await clerk.expect(201, `OPD patient ${i + 1}`, "POST", "/api/v1/patients", { patient: p }, created());
  }
  await clerk.logout();

  const exec = await new ApiSession(apiUrl).login(USERS.billingExec.username, password);
  const head = await new ApiSession(apiUrl).login(USERS.billingHead.username, password);
  const services = Object.values(SERVICES);
  const catalogue = await exec.expect(201, "the services", "POST", "/api/v1/billing/catalogue-changes", {
    note: "E2E seed: services",
    lines: services.map((s) => ({ op: "SERVICE_CREATE", code: s.code, name: s.name, category: s.category, departmentCode: null, doctorPricing: false })),
  }, created());
  await approve(head, catalogue.approvalRequest.id, "the services");

  const prices = await exec.expect(201, "the cash prices", "POST", "/api/v1/billing/tariff-changes", {
    effectiveFrom: hospitalDate(),
    reason: "NEW_SERVICE",
    note: "E2E seed: cash prices",
    lines: services.map((s) => ({ priceListCode: "CASH", serviceCode: s.code, doctorEmployeeNo: null, action: "SET", amountPaise: s.cashPaise })),
  }, created());
  await approve(head, prices.approvalRequest.id, "the cash prices");

  const consultations = Object.values(OPD.services);
  const opdCatalogue = await exec.expect(201, "the OPD consultations", "POST", "/api/v1/billing/catalogue-changes", {
    note: "E2E seed: OPD consultations and a panel",
    lines: [
      { op: "PRICE_LIST_CREATE", ...OPD.panel },
      ...consultations.map((c) => ({ op: "SERVICE_CREATE", code: c.code, name: c.name, category: c.category, departmentCode: c.departmentCode, doctorPricing: c.doctorPricing })),
      // A consultation in a second department (never priced): the target of a referral in opd-outcomes.spec.js.
      { op: "SERVICE_CREATE", code: REFERRAL_DEPARTMENT.consultation.code, name: REFERRAL_DEPARTMENT.consultation.name, category: "CONSULTATION", departmentCode: REFERRAL_DEPARTMENT.code, doctorPricing: false },
    ],
  }, created());
  await approve(head, opdCatalogue.approvalRequest.id, "the OPD consultations");
  const set = (priceListCode, serviceCode, amountPaise) => ({ priceListCode, serviceCode, doctorEmployeeNo: null, action: "SET", amountPaise });
  const opdPrices = await exec.expect(201, "the OPD prices", "POST", "/api/v1/billing/tariff-changes", {
    effectiveFrom: hospitalDate(),
    reason: "NEW_SERVICE",
    note: "E2E seed: OPD prices",
    lines: consultations.filter((c) => c.cashPaise !== null).flatMap((c) => [set("CASH", c.code, c.cashPaise), set(OPD.panel.code, c.code, c.panelPaise)]),
  }, created());
  await approve(head, opdPrices.approvalRequest.id, "the OPD prices");
  await exec.logout();
  await head.logout();

  const hr = await new ApiSession(apiUrl).login(USERS.hr.username, password);
  const { data: designations } = await hr.expect(200, "the designations", "GET", "/api/v1/hr/designations");
  const { data: departments } = await hr.expect(200, "the departments", "GET", "/api/v1/hr/departments");
  const s = STAFF.noLogin;
  const designationId = designations.find((d) => d.code === s.designationCode)?.id;
  const departmentId = departments.find((d) => d.code === s.departmentCode)?.id;
  if (!designationId || !departmentId) throw new Error("Seeding the staff record: its designation or department is missing");
  await hr.expect(201, "a staff record", "POST", "/api/v1/hr/staff", { employeeNo: s.employeeNo, fullName: s.fullName, designationId, departmentId, joinedOn: hospitalDate() }, created());
  await hr.logout();
  return { patients: Object.keys(PATIENTS).length + opdPatients.length, services: services.length + consultations.length, panels: 1, staff: 1 };
}

/**
 * Sets up two-step login for `username` (a login that needs it and has not
 * set it up) through the API: POST /auth/mfa/enrol/start, then confirm with
 * the code for the current step. Returns { secret, lastStep } for the test
 * workers (in memory only); the recovery codes are not kept.
 */
export async function enrolTwoStep(apiUrl, username, password) {
  const who = await new ApiSession(apiUrl).login(username, password);
  const { secret } = await who.expect(200, `the two-step set-up of ${username}`, "POST", "/api/v1/auth/mfa/enrol/start", {});
  // The first code is for the current step: nextCode() never waits for it.
  const app = new Authenticator(secret, { waitForStep: () => Promise.reject(new Error("enrolTwoStep never waits for a step")) });
  const code = await app.nextCode();
  const confirmed = await who.expect(200, `the two-step confirmation of ${username}`, "POST", "/api/v1/auth/mfa/enrol/confirm", { code });
  if (!Array.isArray(confirmed?.recoveryCodes) || confirmed.recoveryCodes.length !== 10) throw new Error(`Seeding ${username}: no recovery codes after the two-step set-up`);
  await who.logout();
  return { secret, lastStep: app.lastStep };
}
