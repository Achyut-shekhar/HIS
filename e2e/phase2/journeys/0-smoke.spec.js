// Smoke journey of the Phase 2 harness: the demo seed is in place, two logins reach their home pages and menus (one
// of them an ordinary login, one a ward nurse), and the bed board shows the seeded wards (demo script parts 2 and 4.14).
import { expect, mainNav, navigate, test } from "../support/journey.js";

test("the medical superintendent and a ward nurse log in and see their menus; the bed board shows the seeded wards", async ({ people }) => {
  const superintendent = await people.as("mahesh.dangwal");
  await expect(superintendent.getByRole("heading", { name: "Welcome, Dr Mahesh Dangwal" })).toBeVisible();
  for (const label of ["Critical values", "Discharges", "Bed board"]) {
    await expect(mainNav(superintendent).getByRole("link", { name: new RegExp(`^${label}`) }).first()).toBeVisible();
  }

  const nurse = await people.as("pushpa.bisht");
  await expect(nurse.getByRole("heading", { name: "Welcome, Pushpa Bisht" })).toBeVisible();
  for (const label of ["My ward", "Bed board"]) {
    await expect(mainNav(nurse).getByRole("link", { name: new RegExp(`^${label}`) }).first()).toBeVisible();
  }
  await expect(mainNav(nurse).getByRole("link", { name: /^Cashier session/ })).toHaveCount(0);

  // The nurse's bed board is her own wards (Medical, Orthopaedic); the superintendent's is every ward.
  await navigate(nurse, "Bed board");
  for (const code of ["M-01", "O-01"]) await expect(nurse.getByRole("button", { name: new RegExp(`^Bed ${code},`) })).toBeVisible();
  await expect(nurse.getByRole("button", { name: /^Bed I-01,/ })).toHaveCount(0);

  await navigate(superintendent, "Bed board");
  // One bed of each seeded ward: Medical M-01, Orthopaedic O-01, Semi-private S-01, Private P-01, HDU H-01, ICU I-01.
  for (const code of ["M-01", "O-01", "S-01", "P-01", "H-01", "I-01"]) {
    await expect(superintendent.getByRole("button", { name: new RegExp(`^Bed ${code},`) })).toBeVisible();
  }
});
