// @vitest-environment jsdom
// The signed-in frame, for each demo role: the exact navbar and home tiles,
// the user menu naming the roles from /auth/me, no permission or role code
// anywhere on screen, the place you are in marked, each navbar place shown
// exactly when its route lets the user in, the bare frame of a forced
// password change and of the two-step login gate, and the page header
// (title and breadcrumbs) on every screen.
import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { detail } from "../features/patients/test-fixtures.js";
import { CONS } from "../features/billing/test-fixtures.js";
import { adminReads, login as loginFixture, page, staff as staffFixture } from "../features/admin/test-fixtures.js";
import { me, mockApi, renderApp } from "../test/render.jsx";
import { isCrumbPath } from "../shared/PageHeader.jsx";
import { PLACES } from "./navigation.js";

const NO_ACCESS = "You do not have access to this screen. Ask IT if you need it.";
const UNIT = ["00000000-0000-4000-8000-000000000051"];

// The demo roles' permissions, as backend/src/platform/seed/platform-seed.js
// grants them (the frontend may not import backend code); "none" holds nothing.
const ROLES = Object.freeze({
  front_office: ["patients.patient.read", "patients.patient.register", "patients.patient.update"],
  cashier: ["patients.patient.read", "billing.tariff.read"],
  opd_nurse: ["patients.patient.read", "patients.allergy.read", "opd.visit.read", "opd.vitals.read", "opd.vitals.record"],
  doctor: ["patients.patient.read"],
  pharmacist: ["patients.patient.read"],
  billing_executive: ["billing.tariff.read", "billing.tariff.propose", "billing.catalogue.propose"],
  billing_head: ["billing.tariff.read", "billing.tariff.approve", "billing.catalogue.approve"],
  it_admin: ["platform.users.read", "platform.users.manage", "platform.roles.manage", "platform.audit.read", "hr.staff.read", "hr.department.manage"],
  hr_manager: ["hr.staff.read", "hr.staff.manage", "hr.registration.verify", "platform.users.read"],
  hr_executive: ["hr.staff.read", "hr.staff.manage"],
  none: [],
});
// Their names, as /auth/me sends each user's roles.
const ROLE_NAMES = Object.freeze({
  front_office: "Front office (registration)",
  cashier: "Cashier",
  opd_nurse: "OPD nurse",
  doctor: "Doctor",
  pharmacist: "Pharmacist",
  billing_executive: "Billing executive",
  billing_head: "Billing head",
  it_admin: "IT administrator",
  hr_manager: "HR manager",
  hr_executive: "HR executive",
});
const rolesOf = (role) => (ROLE_NAMES[role] ? [{ code: role, name: ROLE_NAMES[role], unit: null }] : []);
/** /auth/me for a demo role: its permissions and its role. */
const meAs = (role, opts = {}) => me(ROLES[role], { roles: rolesOf(role), ...opts });
const EVERY_HOSPITAL_CODE = [...new Set([...ROLES.front_office, ...ROLES.cashier, ...ROLES.billing_executive, ...ROLES.billing_head])];

const FRONT = "Front office";
const EXPECTED = Object.freeze({
  front_office: { nav: [[FRONT, ["Find a patient", "Register a patient"]]], tiles: ["Find a patient", "Register a patient"] },
  cashier: { nav: [[FRONT, ["Find a patient"]], ["Billing", ["Catalogue and prices"]]], tiles: ["Find a patient", "Catalogue and prices"] },
  opd_nurse: { nav: [[FRONT, ["Find a patient"]], ["OPD", ["Vitals"]]], tiles: ["Vitals", "Find a patient"] },
  doctor: { nav: [[FRONT, ["Find a patient"]]], tiles: ["Find a patient"] },
  pharmacist: { nav: [[FRONT, ["Find a patient"]]], tiles: ["Find a patient"] },
  billing_executive: {
    nav: [
      ["Billing", ["Catalogue and prices", "Propose a price change", "Propose a catalogue change"]],
      ["Approvals", ["My requests"]],
    ],
    tiles: ["Propose a price change", "Propose a catalogue change", "My requests"],
  },
  billing_head: {
    nav: [
      ["Billing", ["Catalogue and prices"]],
      ["Approvals", ["Inbox, 3 waiting"]],
    ],
    tiles: ["Approvals waiting", "Catalogue and prices"],
  },
  it_admin: {
    nav: [
      ["Approvals", ["Inbox, 3 waiting", "My requests"]],
      ["Administration", ["Staff", "Logins", "Departments"]],
    ],
    tiles: ["Approvals waiting", "My requests", "Logins", "Staff", "Departments", "Security"],
  },
  // HR managers verify professional registrations; both HR roles enter them for someone else to verify.
  hr_manager: {
    nav: [
      ["Approvals", ["Inbox, 3 waiting", "My requests"]],
      ["Administration", ["Staff", "Logins"]],
    ],
    tiles: ["Approvals waiting", "My requests", "Staff", "New staff"],
  },
  hr_executive: {
    nav: [
      ["Approvals", ["My requests"]],
      ["Administration", ["Staff"]],
    ],
    tiles: ["My requests", "Staff", "New staff"],
  },
  none: { nav: [], tiles: [] },
});

// The inbox's total (3) differs from the rows it sends (none), so a count
// taken from the rows would show nothing.
const QUIET = {
  "GET /billing/price-lists": { body: { data: [] } },
  "GET /billing/services": { body: { data: [], nextCursor: null } },
  "GET /billing/departments": { body: { data: [] } },
  "GET /approvals/inbox": { body: { data: [], total: 3 } },
  "GET /approvals/mine?status=PENDING": { body: { data: [{ id: "x1" }, { id: "x2" }], nextCursor: null } },
  "GET /admin/users?status=LOCKED": { body: { data: [{ id: "l1" }, { id: "l2" }], nextCursor: null } },
  "GET /hr/departments": { body: { data: [] } },
  "GET /hr/staff": { body: { data: [], nextCursor: null } },
  "GET /admin/users": { body: { data: [], nextCursor: null } },
};

async function signedIn(path, meReply, routes = {}) {
  const api = mockApi({ ...QUIET, "GET /auth/me": meReply, ...routes });
  const app = renderApp({ path });
  await screen.findByRole("button", { name: "Test Clerk" }); // the frame is up
  return { api, ...app };
}

const nav = () => screen.getByRole("navigation", { name: "Main" });
const nameOf = (el) => el.getAttribute("aria-label") ?? el.textContent.trim();
const labelOf = (el) => document.getElementById(el.getAttribute("aria-labelledby")).textContent;

/** The navbar as [first link, [[group, [links]]]], and every link in it. */
function navShape() {
  const links = within(nav()).getAllByRole("link").map(nameOf);
  const groups = within(nav())
    .queryAllByRole("group")
    .map((g) => [labelOf(g), within(g).queryAllByRole("link").map(nameOf)]);
  return { links, groups };
}

function tileNames() {
  const list = screen.queryByRole("list", { name: "Your tasks" });
  return list ? within(list).getAllByRole("link").map(labelOf) : [];
}

const PERMISSION_CODE = /\b(?:patients|billing|platform|hr)\.[a-z_]+\.[a-z_]+\b/i;
const ROLE_CODES = Object.keys(ROLES).filter((r) => r !== "none"); // "none" is also a CSS word

/** No permission or role code in the page's text or attributes (the open menu included). */
function expectNoCodes() {
  const html = document.body.innerHTML;
  expect(html).not.toMatch(PERMISSION_CODE);
  expect(html).not.toContain("PLATFORM.");
  for (const role of ROLE_CODES) expect(html).not.toMatch(new RegExp(`\\b${role}\\b`));
}

describe("the frame for each demo role", () => {
  it.each(Object.keys(ROLES))("%s: the exact navbar and home tiles, and no code anywhere", async (role) => {
    const { user, api } = await signedIn("/", meAs(role));
    await screen.findByRole("heading", { level: 2, name: "Welcome, Test Clerk" });
    const expected = EXPECTED[role];
    // The inbox has loaded once the home tile shows its total (the navbar reads the same query).
    const tile = (name) => within(screen.getByRole("list", { name: "Your tasks" })).getByRole("link", { name });
    if (["billing_head", "it_admin", "hr_manager"].includes(role)) await waitFor(() => expect(tile("Approvals waiting").textContent).toContain("3 waiting"));

    const shape = navShape();
    expect(shape.groups).toEqual(expected.nav);
    expect(shape.links).toEqual(["Home", ...expected.nav.flatMap(([, links]) => links)]); // nothing outside the groups
    expect(tileNames()).toEqual(expected.tiles);

    if (["billing_executive", "it_admin", "hr_manager", "hr_executive"].includes(role)) {
      await waitFor(() => expect(screen.getByRole("link", { name: "My requests", description: /2 waiting for approval/ })).toBeTruthy());
      if (role === "billing_executive" || role === "hr_executive") expect(api.to("GET", "/approvals/inbox")).toHaveLength(0);
    } else {
      expect(api.to("GET", "/approvals/mine?status=PENDING")).toHaveLength(0); // a count is read only for its tile
    }
    if (role === "it_admin") {
      await waitFor(() => expect(screen.getByRole("link", { name: "Logins", description: /2 locked/ })).toBeTruthy());
      expect(tile("Security").getAttribute("href")).toBe("/account/security");
    } else {
      expect(api.to("GET", "/admin/users?status=LOCKED")).toHaveLength(0); // HR may read logins, but has no logins tile
    }
    expect(screen.queryByText("More screens are coming")).toBeNull(); // the note the IT and HR tiles replaced
    if (role.startsWith("hr_")) expect(tile("New staff").getAttribute("href")).toBe("/admin/staff/new");
    if (role === "none") {
      expect(screen.getByText("No tasks yet")).toBeTruthy();
      expect(screen.getByText(/Ask IT/)).toBeTruthy();
    }
    // The header search: only for those who may find patients.
    const mayFind = expected.nav.some(([, links]) => links.includes("Find a patient"));
    expect(screen.queryByRole("search", { name: "Patient search" }) !== null).toBe(mayFind);

    // The user menu says who is logged in and their roles, by name.
    await user.click(screen.getByRole("button", { name: "Test Clerk" }));
    const roles = await screen.findByRole("list", { name: "Your roles" });
    expect(screen.getByText("Username: clerk")).toBeTruthy();
    expect(within(roles).getAllByRole("listitem").map((li) => li.textContent)).toEqual(ROLE_NAMES[role] ? [ROLE_NAMES[role]] : ["None yet; ask IT"]);
    // My requests and Security for every login, proposer or not (the navbar shows My requests only to proposers).
    expect(screen.getByRole("menuitem", { name: "My requests" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Security" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Change password" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Log out" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Log out on every computer" })).toBeTruthy();
    expectNoCodes();
  });

  it("the menu names every role from /auth/me, with the unit of a role held in one unit", async () => {
    const roles = [
      { code: "doctor", name: "Doctor", unit: { code: "WARD3", name: "Zqward three" } },
      { code: "doctor", name: "Doctor", unit: { code: "OPD1", name: "Zqopd one" } },
      { code: "cashier", name: "Cashier", unit: null },
    ];
    const { user } = await signedIn("/", me(ROLES.cashier, { roles }));
    await user.click(screen.getByRole("button", { name: "Test Clerk" }));
    const list = await screen.findByRole("list", { name: "Your roles" });
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Doctor (Zqward three)", "Doctor (Zqopd one)", "Cashier"]);
    expectNoCodes();
  });

  it("Security in the menu opens the user's own two-step login page", async () => {
    const { user, router } = await signedIn("/", meAs("cashier"), { "GET /auth/mfa": { body: { enrolled: false, required: false, recoveryCodesLeft: 0 } } });
    await user.click(screen.getByRole("button", { name: "Test Clerk" }));
    await user.click(await screen.findByRole("menuitem", { name: "Security" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/account/security"));
    expect(await screen.findByRole("heading", { level: 2, name: "Security" })).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Set up two-step login" })).toBeTruthy();
  });
});

describe("grants for some units only", () => {
  it("count for nothing: Home alone in the navbar, no tiles, no search box, nothing asked of the server", async () => {
    const { api } = await signedIn("/", { status: 200, body: { ...me().body, permissions: EVERY_HOSPITAL_CODE.map((code) => ({ code, units: UNIT })) } });
    await screen.findByRole("heading", { level: 2, name: "Welcome, Test Clerk" });
    expect(navShape()).toEqual({ links: ["Home"], groups: [] });
    expect(tileNames()).toEqual([]);
    expect(screen.getByText("No tasks yet")).toBeTruthy();
    expect(screen.queryByRole("search", { name: "Patient search" })).toBeNull();
    expect(api.to("GET", "/approvals/inbox")).toHaveLength(0);
    expect(api.to("GET", "/approvals/mine?status=PENDING")).toHaveLength(0);
  });
});

describe("where you are", () => {
  it("marks the one place you are in with aria-current=page, a patient's page under Find a patient", async () => {
    const patient = detail({ id: "00000000-0000-4000-8000-000000000061" });
    const { router } = await signedIn("/", me(ROLES.front_office), { [`GET /patients/${patient.id}`]: { body: { patient } } });
    const current = () => within(nav()).getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page").map(nameOf);
    expect(current()).toEqual(["Home"]);
    for (const [path, place] of [
      ["/patients/new", "Register a patient"],
      ["/patients", "Find a patient"],
      [`/patients/${patient.id}`, "Find a patient"],
      ["/change-password", null],
    ]) {
      await router.navigate(path);
      await waitFor(() => expect(router.state.location.pathname).toBe(path));
      await waitFor(() => expect(current()).toEqual(place ? [place] : []));
    }
  });

  it("each navbar place shows exactly when its route lets the user in", async () => {
    const guarded = ["findPatient", "registerPatient", "catalogue", "proposePrice", "proposeCatalogue", "staff", "logins", "departments"].map((id) => PLACES[id]);
    for (const role of Object.keys(ROLES)) {
      const { router, unmount } = await signedIn("/", meAs(role));
      const shown = navShape().links;
      for (const place of guarded) {
        await router.navigate(place.to);
        if (shown.includes(place.label)) {
          expect(await screen.findByRole("heading", { level: 2, name: place.label }), `${role} ${place.to}`).toBeTruthy();
        } else {
          expect(await screen.findByText(NO_ACCESS), `${role} ${place.to}`).toBeTruthy();
        }
      }
      // The inbox: shown to approvers; everyone else is sent to their own requests.
      await router.navigate("/approvals");
      if (shown.some((l) => l.startsWith("Inbox"))) expect(await screen.findByRole("heading", { level: 2, name: "Approvals inbox" })).toBeTruthy();
      else await waitFor(() => expect(router.state.location.pathname).toBe("/approvals/mine"));
      unmount();
    }
  }, 60_000);
});

describe("the frame itself", () => {
  it("has landmarks: the header (banner) with the wordmark linking home, the navbar, the main area", async () => {
    await signedIn("/", me(ROLES.cashier));
    const banner = screen.getByRole("banner");
    expect(within(banner).getByRole("link", { name: "GEIMS HIS, home" }).getAttribute("href")).toBe("/");
    expect(within(banner).getByRole("search", { name: "Patient search" })).toBeTruthy();
    expect(nav().tagName).toBe("NAV");
    expect(screen.getByRole("main")).toBeTruthy();
  });

  it("on narrow screens the navbar opens from the menu button and closes when a place is chosen", async () => {
    const { user, router } = await signedIn("/", me(ROLES.cashier));
    // jsdom has no layout: it applies the wide-screen rule that hides this
    // button (and so gives it no accessible name), so it is found by the navbar it controls.
    const burger = document.querySelector(`button[aria-controls="${nav().id}"]`);
    expect([burger.getAttribute("aria-label"), burger.getAttribute("aria-expanded")]).toEqual(["Open the menu", "false"]);
    await user.click(burger);
    expect([burger.getAttribute("aria-label"), burger.getAttribute("aria-expanded")]).toEqual(["Close the menu", "true"]);
    await user.click(within(nav()).getByRole("link", { name: "Catalogue and prices" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/billing"));
    expect([burger.getAttribute("aria-label"), burger.getAttribute("aria-expanded")]).toEqual(["Open the menu", "false"]);
  });

  it("the two-step login gate: a role needing it without it set up shows only the set-up, in the bare frame", async () => {
    const { user, router } = await signedIn("/", meAs("it_admin", { mfa: { enrolled: false, required: true } }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/account/two-step"));
    expect(await screen.findByRole("heading", { level: 2, name: "Set up two-step login" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
    for (const path of ["/admin/logins", "/", "/account/security"]) {
      await router.navigate(path);
      await waitFor(() => expect(router.state.location.pathname).toBe("/account/two-step"));
      expect(await screen.findByRole("heading", { level: 2, name: "Set up two-step login" })).toBeTruthy();
    }
    await user.click(await screen.findByRole("button", { name: "Test Clerk" }));
    expect(await screen.findByRole("menuitem", { name: "Log out" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Security" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Change password" })).toBeNull();
  });

  it("a forced password change comes before the two-step login gate", async () => {
    const { router } = await signedIn("/", meAs("it_admin", { mustChangePassword: true, mfa: { enrolled: false, required: true } }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/change-password"));
    await router.navigate("/account/two-step");
    await waitFor(() => expect(router.state.location.pathname).toBe("/change-password"));
  });

  it("any call answered mfa_enrolment_required sends the user to the set-up, reading /auth/me again", async () => {
    const enrolled = meAs("it_admin", { mfa: { enrolled: false, required: false } });
    const gated = meAs("it_admin", { mfa: { enrolled: false, required: true } });
    const { router, api } = await signedIn("/", [enrolled, gated], {
      "GET /admin/users": { status: 403, body: { code: "mfa_enrolment_required", title: "Set up two-step login first" } },
    });
    await router.navigate("/admin/logins");
    await waitFor(() => expect(router.state.location.pathname).toBe("/account/two-step"));
    expect(api.to("GET", "/auth/me").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
  });

  it("a forced password change shows only the header and the form: no navbar, no search, no keys", async () => {
    const { user, router } = await signedIn("/", me(ROLES.front_office, { mustChangePassword: true }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/change-password"));
    expect(await screen.findByRole("heading", { level: 2, name: "Change your password" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).toBeNull();
    expect(screen.queryByRole("search", { name: "Patient search" })).toBeNull();
    expect(document.querySelector('button[aria-label="Open the menu"]')).toBeNull(); // no navbar to open
    await user.keyboard("{Alt>}n{/Alt}");
    expect(router.state.location.pathname).toBe("/change-password");
    await user.click(screen.getByRole("button", { name: "Test Clerk" }));
    expect(await screen.findByRole("menuitem", { name: "Log out" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Change password" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "My requests" })).toBeNull();
  });

  it("My requests from the menu, for a login that may no longer propose: their requests, to withdraw", async () => {
    // A former billing executive: the role is gone, a request is still waiting.
    const waiting = { "GET /approvals/mine?status=PENDING": { body: { data: [], nextCursor: null } } };
    const { user, router } = await signedIn("/", me(ROLES.cashier), waiting);
    expect(navShape().links).not.toContain("My requests");
    await user.click(screen.getByRole("button", { name: "Test Clerk" }));
    await user.click(await screen.findByRole("menuitem", { name: "My requests" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/approvals/mine"));
    expect(await screen.findByRole("heading", { level: 2, name: "My requests" })).toBeTruthy();
  });

  it("Change password from the menu opens it in the frame, with the way back home", async () => {
    const { user, router } = await signedIn("/", me(ROLES.cashier));
    await user.click(screen.getByRole("button", { name: "Test Clerk" }));
    await user.click(await screen.findByRole("menuitem", { name: "Change password" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/change-password"));
    const crumbs = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    expect(crumbs.getByRole("link", { name: "Home" }).getAttribute("href")).toBe("/");
    expect(nav()).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Log out" })).toBeNull(); // the menu has it
  });
});

describe("the page header on every screen", () => {
  const PATIENT = detail({ id: "00000000-0000-4000-8000-000000000061" });
  const REQUEST_ID = "00000000-0000-4000-8000-0000000000a1";
  const REQUEST = {
    id: REQUEST_ID,
    kind: "billing.tariff_change",
    title: "Tariff change",
    summary: "From 2026-12-15: 1 line (1 set) on CASH; form",
    status: "PENDING",
    requestedAt: "2026-12-14T04:30:00.000Z",
    requestedBy: { id: "00000000-0000-4000-8000-0000000000e1", displayName: "Zqexec Billing" },
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
    mine: false,
    canDecide: true,
    blockedBy: null,
    payloadHash: "ab".repeat(32),
    detail: { effectiveFrom: "2026-12-15", reason: "REVISION", note: null, source: "FORM", fileName: null, fileSha256: null, lineCount: 0, blockedBy: null, lines: [], staleLines: [] },
  };
  const STAFF_RECORD = staffFixture({ login: { id: loginFixture().id, username: "zqmeena.zqpatel", status: "ACTIVE" } });
  const LOGIN = loginFixture();
  const ROUTES = {
    ...adminReads({ staffRecord: STAFF_RECORD, loginDetail: LOGIN }),
    "GET /auth/mfa": { body: { enrolled: false, required: false, recoveryCodesLeft: 0 } },
    "GET /hr/staff": page([]),
    "GET /admin/users": page([]),
    [`GET /patients/${PATIENT.id}`]: { body: { patient: PATIENT } },
    [`GET /billing/services/${CONS.id}`]: { body: { service: CONS } },
    [`GET /billing/services/${CONS.id}/tariffs`]: { body: { today: "2026-12-14", service: CONS, lists: [], pending: [] } },
    [`GET /approvals/${REQUEST_ID}`]: { body: { request: REQUEST } },
    "GET /approvals/mine?status=PENDING": { body: { data: [], nextCursor: null } },
  };

  it.each([
    ["/patients", "Find a patient", ["Home", "Find a patient"]],
    ["/patients/new", "Register a patient", ["Home", "Find a patient", "Register a patient"]],
    [`/patients/${PATIENT.id}`, "Patient record", ["Home", "Find a patient", "Patient record"]],
    [`/patients/${PATIENT.id}/edit`, "Correct registration details", ["Home", "Find a patient", "Patient record", "Correct details"]],
    ["/billing", "Catalogue and prices", ["Home", "Catalogue and prices"]],
    [`/billing/services/${CONS.id}`, "ZQ-CONS - Zqcons consultation", ["Home", "Catalogue and prices", "Service"]],
    ["/billing/changes/new", "Propose a price change", ["Home", "Catalogue and prices", "Propose a price change"]],
    ["/billing/catalogue/changes/new", "Propose a catalogue change", ["Home", "Catalogue and prices", "Propose a catalogue change"]],
    ["/approvals", "Approvals inbox", ["Home", "Approvals inbox"]],
    ["/approvals/mine", "My requests", ["Home", "My requests"]],
    [`/approvals/${REQUEST_ID}`, "Tariff change", ["Home", "Approvals inbox", "Request"]],
    ["/change-password", "Change your password", ["Home", "Change password"]],
    ["/admin/staff", "Staff", ["Home", "Staff"]],
    ["/admin/staff/new", "New staff", ["Home", "Staff", "New staff"]],
    [`/admin/staff/${STAFF_RECORD.id}`, STAFF_RECORD.fullName, ["Home", "Staff", "Staff record"]],
    [`/admin/staff/${STAFF_RECORD.id}/edit`, "Edit staff record", ["Home", "Staff", "Staff record", "Edit"]],
    ["/admin/logins", "Logins", ["Home", "Logins"]],
    [`/admin/logins/${LOGIN.id}`, LOGIN.username, ["Home", "Logins", "Login"]],
    ["/account/security", "Security", ["Home", "Security"]],
    ["/account/two-step", "Set up two-step login", ["Home", "Security", "Set up two-step login"]],
  ])("%s: title %s, breadcrumbs that link only by fixed words and ids", async (path, title, trail) => {
    // Every permission, so each screen opens; approving and proposing together only to reach both lists.
    await signedIn(path, me([...EVERY_HOSPITAL_CODE, ...ROLES.it_admin, ...ROLES.hr_manager]), ROUTES);
    expect(await screen.findByRole("heading", { level: 2, name: title })).toBeTruthy();
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    const parts = [...within(crumbs).getAllByRole("link"), within(crumbs).getByText(trail.at(-1))];
    expect(parts.map((el) => el.textContent)).toEqual(trail);
    expect(parts.at(-1).getAttribute("aria-current")).toBe("page");
    for (const a of within(crumbs).getAllByRole("link")) expect(isCrumbPath(a.getAttribute("href"))).toBe(true);
    // No patient's name or number in any address on the screen.
    for (const a of document.querySelectorAll("a[href]")) {
      expect(a.getAttribute("href")).not.toMatch(/Qwertyu|Zxcvbnm|9123454321/i);
    }
  });
});
