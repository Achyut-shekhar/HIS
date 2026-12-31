// Seeds platform reference data and, on an empty database, the first IT admin.
// The admin's one-time password is printed once; they must change it at first login.
import { randomBytes } from "node:crypto";
import { createPrisma } from "../src/platform/db/client.js";
import { seedPharmacy } from "../src/modules/pharmacy/index.js";
import { hashPassword } from "../src/platform/auth/passwords.js";
import { seedFirstAdmin, seedPlatform } from "../src/platform/seed/platform-seed.js";

const prisma = createPrisma({ url: process.env.DATABASE_URL, poolMax: 2 });
try {
  await seedPlatform(prisma);
  await seedPharmacy(prisma);
  const password = randomBytes(15).toString("base64url");
  const admin = await seedFirstAdmin(prisma, { username: "itadmin", passwordHash: await hashPassword(password) });
  console.log("Platform roles, departments and designations, and the demo formulary and dose rules, are in place.");
  if (admin) {
    console.log("\nFirst IT admin created. Log in once and change the password:");
    console.log(`  username: itadmin\n  password: ${password}\n`);
  }
} finally {
  await prisma.$disconnect();
}
