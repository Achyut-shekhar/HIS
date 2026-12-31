// `npm run e2e:p2:down` (E2E_SLOT picks the slot): stops the slot's running stack and drops its database. Asks `up` to
// stop through the stop file; only when `up` is gone without having cleaned up (killed) does it stop the recorded
// processes by PID itself. The database is dropped whatever happened (the slot's own name only).
import { existsSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { slotConfig } from "./config.js";
import { databaseUrls, dropDatabase } from "./database.js";
import { alive, readState, removeState } from "./run-state.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function bringDown(cfg, say = (line) => process.stdout.write(`e2e:p2[${cfg.slot}]: ${line}\n`)) {
  const state = readState(cfg.stateFile);
  if (state && alive(state.pid)) {
    writeFileSync(cfg.stopFile, "stop");
    const until = Date.now() + 90_000;
    while (alive(state.pid) && Date.now() < until) await sleep(500);
    if (alive(state.pid)) {
      say("the stack did not stop by itself; stopping its processes");
      try {
        process.kill(state.pid);
      } catch {
        /* gone */
      }
    }
  }
  // `up` removes the state file when it shuts down cleanly. A file still there means it died: stop what it started, by PID.
  const left = readState(cfg.stateFile);
  if (left) {
    for (const pid of Object.values(left.pids ?? {})) {
      if (alive(pid)) {
        try {
          process.kill(pid);
        } catch {
          /* gone */
        }
      }
    }
    await sleep(1000);
  }
  await dropDatabase(databaseUrls(cfg.dbName));
  removeState(cfg.stateFile);
  if (existsSync(cfg.stopFile)) rmSync(cfg.stopFile, { force: true });
  rmSync(cfg.webBuildDir, { recursive: true, force: true });
  rmSync(cfg.patientBuildDir, { recursive: true, force: true });
  say(`slot ${cfg.slot} is down and ${cfg.dbName} is dropped`);
}

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) {
  await bringDown(slotConfig()).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
