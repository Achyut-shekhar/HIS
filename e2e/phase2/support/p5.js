// Helpers of journey builder P5 (onboarding 4.8, stores 4.26, rosters 4.27, training and exit 4.28, maintenance 4.29,
// housekeeping, waste and licences 4.30). Screens only; the API is used only to check a refusal's problem code.
import { expect, navigate, authenticatorOf, needsTwoStep, password } from "./journey.js";

/** Hospital (Asia/Kolkata) date as YYYY-MM-DD, `days` days from today (negative: before). */
export function hospitalDayOffset(days = 0) {
  const t = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
}

/** The id at the end of the page's address. */
export function idOf(page) {
  const id = new URL(page.url()).pathname.split("/").at(-1);
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  return id;
}

/**
 * After an action that needs a recent re-authentication: waits for `done`, answering "Confirm it is you" first if the
 * server asked (the password, and the two-step code for a login that has one).
 */
export async function confirmIfAsked(page, username, done) {
  const reauth = page.getByRole("dialog", { name: "Confirm it is you" });
  await expect(done.or(reauth).first()).toBeVisible();
  if (await reauth.isVisible()) {
    await reauth.getByLabel("Your password").fill(password());
    if (needsTwoStep(username)) await reauth.getByLabel("6-digit code").fill(await authenticatorOf(username).nextCode());
    await reauth.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(reauth).toHaveCount(0);
  }
  await expect(done).toBeVisible();
}

/** Opens a request in the Approvals inbox by a word of its row, then clicks the link named `kindLink`. */
export async function openInboxRequest(page, rowText, kindLink) {
  await navigate(page, "Inbox");
  await expect(page.getByRole("heading", { name: "Approvals inbox" })).toBeVisible();
  const row = page.getByRole("row").filter({ hasText: rowText }).first();
  await expect(row).toBeVisible();
  await row.getByRole("link", { name: kindLink }).click();
}

/** Approves the open review with "the password again": Approve, Confirm approval, and the re-authentication when asked. */
export async function approveOpen(page, username) {
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await page.getByRole("button", { name: "Confirm approval" }).click();
  await confirmIfAsked(page, username, page.getByRole("status").filter({ hasText: /^Approved\.$/ }));
}

/** A small valid JPEG made here (structure only: the server checks the container, it does not decode the picture), with a phone's GPS tag the server must strip. */
export function tinyJpeg() {
  const seg = (marker, data) => Buffer.concat([Buffer.from([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff]), data]);
  const exif = seg(0xe1, Buffer.concat([Buffer.from("Exif\0\0", "latin1"), Buffer.from("GPSLatitude 29.9457 N GPSLongitude 78.1642 E", "latin1")]));
  const jfif = seg(0xe0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "latin1"));
  const dqt = seg(0xdb, Buffer.concat([Buffer.from([0]), Buffer.alloc(64, 7)]));
  const sof0 = seg(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0]));
  const dht = seg(0xc4, Buffer.concat([Buffer.from([0x00]), Buffer.alloc(16, 0), Buffer.from([1])]));
  const sos = seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0]));
  const buffer = Buffer.concat([Buffer.from([0xff, 0xd8]), jfif, exif, dqt, sof0, dht, sos, Buffer.from([0x12, 0xff, 0x00, 0x34]), Buffer.from([0xff, 0xd9])]);
  return { name: "fault.jpg", mimeType: "image/jpeg", buffer };
}

/** A main-menu link by label (the first, for menus that repeat a name). */
export const menuLink = (page, label) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: new RegExp(`^${label}`) }).first();
export async function go(page, label) {
  await menuLink(page, label).click();
}

/** On a page with a "Find an item" search (stores): searches by code and adds the first match. */
export async function addItem(scope, code, label = "Find an item to add") {
  await scope.getByLabel(label).fill(code);
  await scope.getByRole("button", { name: "Search items" }).click();
  await scope.getByRole("button", { name: /^Add / }).first().click();
}

/** Chooses an option of a labelled select, whether it is a native select or a Mantine one. */
export async function pick(scope, label, option) {
  const box = scope.getByRole("combobox", { name: label, exact: true });
  await expect(box).toBeVisible();
  const native = await box.evaluate((el) => el.tagName === "SELECT");
  if (native) {
    if (option instanceof RegExp) await selectLike(box, option);
    else await box.selectOption({ label: option });
  } else {
    await box.click();
    await (typeof scope.page === "function" ? scope.page() : scope).getByRole("option", { name: option }).first().click();
  }
}

/** The Monday of next week (hospital time) as the screens write a day: "28 Dec 2026". */
export function nextMondayWords() {
  const today = hospitalDayOffset(0);
  const [y, m, d] = today.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() + (7 - sinceMonday));
  return `${date.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** Chooses the option of a native select whose text matches `pattern` (selectOption takes an exact label only). */
export async function selectLike(select, pattern) {
  let label;
  await expect
    .poll(async () => {
      label = (await select.locator("option").allTextContents()).find((t) => pattern.test(t));
      return label ?? null;
    }, { message: `an option matching ${pattern}` })
    .not.toBeNull();
  await select.selectOption({ label });
}
