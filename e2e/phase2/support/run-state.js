// What the journeys need to know about the running stack, and where it lives. Normal run: global-setup.js puts it in
// process.env (the Playwright workers inherit it); nothing is written to disk. Attach mode: `e2e:p2:up` writes
// e2e/.output/p2-<slot>/state.json (git-ignored, mode 0600, deleted by `e2e:p2:down`), because the journeys then run in
// another process. The file holds the throwaway run password and the two-step secrets of this slot's throwaway database,
// and the one open feedback link: nothing that works anywhere else.
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

export const ENV = Object.freeze({ PASSWORD: "E2E_P2_PASSWORD", TOTP: "E2E_P2_TOTP", SLIP: "E2E_P2_SLIP_URL", STATE_FILE: "E2E_P2_STATE_FILE" });

/** Puts a run's secrets in process.env (for the Playwright workers started afterwards). */
export function exportRun(run, stateFile = null) {
  process.env[ENV.PASSWORD] = run.password;
  process.env[ENV.TOTP] = JSON.stringify(run.totp);
  if (run.slipUrl) process.env[ENV.SLIP] = run.slipUrl;
  if (stateFile) process.env[ENV.STATE_FILE] = stateFile;
}

export function writeState(file, state) {
  writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    /* Windows: the file is under the user's own profile */
  }
}

export function readState(file) {
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

export const removeState = (file) => rmSync(file, { force: true });

/** Whether a process with this PID is alive (signal 0 sends nothing). */
export function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}
