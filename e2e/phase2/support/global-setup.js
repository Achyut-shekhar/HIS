// Before the journeys. Normal run: the slot's stack is built and started (stack.js), its secrets go to process.env, and
// the returned function (the teardown) stops the processes and drops the slot's database. Attach mode (E2E_P2_ATTACH=1):
// nothing is built; the stack `npm run e2e:p2:up` keeps running is checked, its secrets are loaded from the slot's
// state file, and nothing is stopped or dropped afterwards.
import { rmSync } from "node:fs";
import { answersOk } from "../../support/servers.js";
import { isAttach, slotConfig } from "./config.js";
import { exportRun, readState, alive } from "./run-state.js";
import { startStack } from "./stack.js";

export default async function globalSetup() {
  const cfg = slotConfig();
  if (isAttach()) {
    const state = readState(cfg.stateFile);
    if (!state?.ready || !alive(state.pid)) throw new Error(`E2E_P2_ATTACH=1, but slot ${cfg.slot} is not up: run \`E2E_SLOT=${cfg.slot} npm run e2e:p2:up\` and wait for "ready"`);
    for (const [what, url, body] of [["the API", `${cfg.apiUrl}/api/v1/health`, '"ok"'], ["the app", `${cfg.webUrl}/`, 'id="root"'], ["the patient page", `${cfg.patientWebUrl}/`, 'id="root"']]) {
      if (!(await answersOk(url, body).catch(() => false))) throw new Error(`Slot ${cfg.slot}: ${what} does not answer; run \`npm run e2e:p2:down\` and \`npm run e2e:p2:up\` again`);
    }
    exportRun(state.run, cfg.stateFile);
    process.stdout.write(`e2e:p2[${cfg.slot}]: attached to the running stack on ${cfg.webUrl}\n`);
    return undefined;
  }
  const t0 = Date.now();
  const stack = await startStack(cfg);
  exportRun(stack.run);
  process.stdout.write(`e2e:p2[${cfg.slot}]: global setup took ${((Date.now() - t0) / 1000).toFixed(1)} s (the demo seed ${stack.seedSeconds})\n`);
  return async function globalTeardown() {
    await stack.stop();
    rmSync(cfg.webBuildDir, { recursive: true, force: true });
    rmSync(cfg.patientBuildDir, { recursive: true, force: true });
  };
}
