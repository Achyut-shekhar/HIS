import { defineConfig } from "vitest/config";

// How many test files run at once. Each worker gets its own copy of the test
// database (test/global-setup.js); with 1, files run one at a time on one.
const workers = Number(process.env.HIS_TEST_WORKERS || 4);
if (!Number.isInteger(workers) || workers < 1 || workers > 8) throw new Error("HIS_TEST_WORKERS must be a whole number from 1 to 8");

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.js"],
    include: ["src/**/*.test.js", "test/**/*.test.js"],
    pool: "forks",
    fileParallelism: workers > 1, // a worker runs its files one at a time on its own database
    maxWorkers: workers,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
