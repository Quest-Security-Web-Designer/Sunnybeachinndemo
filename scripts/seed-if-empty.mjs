// Used by `npm run vercel-build`: seeds the demo data only on a fresh database (no Settings row yet).
import { PrismaClient } from "@prisma/client";
import { execSync } from "node:child_process";

const prisma = new PrismaClient();
const count = await prisma.settings.count().catch(() => 0);
await prisma.$disconnect();
if (count > 0) {
  console.log("Database already seeded; skipping demo seed.");
} else {
  console.log("Fresh database: seeding demo data…");
  execSync("npx tsx --conditions=react-server prisma/seed.ts", { stdio: "inherit" });
}
