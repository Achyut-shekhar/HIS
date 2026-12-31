// `npm run e2e:p2:up` (E2E_SLOT picks the slot): builds and seeds a slot's stack, writes its state file, prints "ready",
// and keeps it running until Ctrl+C, SIGTERM, or the stop file (`npm run e2e:p2:down` makes it). Then it stops its
// processes and drops the slot's database.
import { existsSync, mkdirSync } from "node:fs";
import { slotConfig } from "./config.js";
import { alive, readState, removeState, writeState } from "./run-state.js";
import { startStack } from "./stack.js";
import { bringDown } from "./down.js";

const cfg = slotConfig();
const say = (line) => process.stdout.write(`e2e:p2[${cfg.slot}]: ${line}\n`);

const old = readState(cfg.stateFile);
if (old) {
  if (alive(old.pid)) {
    console.error(`Slot ${cfg.slot} is already up (pid ${old.pid}). Use it, or run \`E2E_SLOT=${cfg.slot} npm run e2e:p2:down\` first.`);
    process.exit(1);
  }
  say("clearing what an earlier, unfinished stack left");
  await bringDown(cfg, say);
}

const t0 = Date.now();
const stack = await startStack(cfg).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
mkdirSync(cfg.outDir, { recursive: true });
writeState(cfg.stateFile, { ready: true, pid: process.pid, pids: stack.pids(), slot: cfg.slot, urls: { api: cfg.apiUrl, app: cfg.webUrl, patientServer: cfg.patientUrl, patientPage: cfg.patientWebUrl }, run: stack.run });
say(`ready in ${((Date.now() - t0) / 1000).toFixed(1)} s (the demo seed ${stack.seedSeconds}). App ${cfg.webUrl}. Run: E2E_SLOT=${cfg.slot} E2E_P2_ATTACH=1 npm run e2e:p2 -- <file>. Stop: Ctrl+C here, or npm run e2e:p2:down`);

let stopping = false;
async function shutdown(why) {
  if (stopping) return;
  stopping = true;
  say(`stopping (${why})`);
  removeState(cfg.stateFile);
  try {
    await stack.stop();
  } catch (err) {
    console.error(`stop failed: ${err.message}`);
    process.exitCode = 1;
  }
  process.exit();
}
process.on("SIGINT", () => shutdown("Ctrl+C"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGBREAK", () => shutdown("SIGBREAK"));
setInterval(() => {
  if (existsSync(cfg.stopFile)) shutdown("stop file");
}, 500);
