// Where one Phase 2 slot lives. E2E_SLOT (0 to 7, default 0) picks the database and the four ports, so several
// runs (or agents) can use one machine at the same time. Everything a slot writes goes under e2e/.output/p2-<slot>/
// (git-ignored). This file reads only process.env and is safe to import from the Playwright config, the global setup,
// the helpers and the journeys alike.
import path from "node:path";
import { fileURLToPath } from "node:url";

export const E2E_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const REPO_DIR = path.resolve(E2E_DIR, "..");
export const BACKEND_DIR = path.join(REPO_DIR, "backend");
export const FRONTEND_DIR = path.join(REPO_DIR, "frontend");

/** Refused whatever the slot: the dev servers' and the OPD suite's ports. (The patient server's dev port, 4200, is slot 0's API port: see README, "Ports".) */
export const REFUSED_PORTS = Object.freeze([4000, 5173, 5175, 4100, 5174]);

/** The slot number from E2E_SLOT: "0" to "7" and nothing else (unset means 0). */
export function slotFrom(env = process.env) {
  const raw = env.E2E_SLOT;
  if (raw === undefined || raw === "") return 0;
  if (!/^[0-7]$/.test(raw)) throw new Error("E2E_SLOT must be a single digit from 0 to 7");
  return Number(raw);
}

/** Everything that depends on the slot. */
export function slotConfig(slot = slotFrom()) {
  const out = path.join(E2E_DIR, ".output", `p2-${slot}`);
  const cfg = {
    slot,
    dbName: `his_test_e2e_p2_${slot}`,
    apiPort: 4200 + slot,
    webPort: 5200 + slot,
    patientPort: 4300 + slot,
    patientWebPort: 5300 + slot,
    outDir: out,
    logDir: path.join(out, "logs"),
    webBuildDir: path.join(out, "web"),
    patientBuildDir: path.join(out, "web-patient"),
    testResultsDir: path.join(out, "test-results"),
    stateFile: path.join(out, "state.json"),
    stopFile: path.join(out, "stop"),
  };
  cfg.apiUrl = `http://localhost:${cfg.apiPort}`;
  cfg.webUrl = `http://localhost:${cfg.webPort}`;
  cfg.patientUrl = `http://localhost:${cfg.patientPort}`;
  cfg.patientWebUrl = `http://localhost:${cfg.patientWebPort}`;
  for (const port of [cfg.apiPort, cfg.webPort, cfg.patientPort, cfg.patientWebPort]) {
    if (REFUSED_PORTS.includes(port)) throw new Error(`Port ${port} belongs to the dev servers or the OPD suite; the Phase 2 suite never uses it`);
  }
  return Object.freeze(cfg);
}

/** True when journeys run against a stack that `npm run e2e:p2:up` keeps running. */
export const isAttach = (env = process.env) => env.E2E_P2_ATTACH === "1";
