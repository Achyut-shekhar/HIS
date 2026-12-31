// The child processes of a run: the frontend build, the seed of the logins,
// the API on 4100 and vite preview on 5174. Each is a plain `node` process
// started here (no shell, no npx, so the PID is the process itself), and is
// stopped by that PID only: nothing else on the machine is touched.
//
// Child environments are built from scratch on top of process.env, minus
// anything a child must not inherit (the run's password, database URLs);
// what a child needs is passed to it explicitly.
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { redact } from "./database.js";
import { DEV_PORTS, LOG_DIR } from "./config.js";

const STRIPPED = ["E2E_PASSWORD", "E2E_IT_OFFICER_TOTP_SECRET", "E2E_IT_OFFICER_TOTP_STEP", "TOTP_ENC_KEY", "DATABASE_URL", "MIGRATION_DATABASE_URL", "SHADOW_DATABASE_URL", "HIS_OWNER_PASSWORD", "HIS_APP_PASSWORD", "PG_SUPERUSER_URL", "NODE_ENV"];

/** process.env without the variables no child may inherit, plus `extra`. */
export function childEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of STRIPPED) delete env[k];
  return { ...env, ...extra };
}

/** The path of vite's CLI, as the frontend workspace resolves it. */
export function viteCli(frontendDir) {
  const pkg = createRequire(path.join(frontendDir, "package.json")).resolve("vite/package.json");
  return path.join(path.dirname(pkg), "bin", "vite.js");
}

function logTail(file, lines = 25) {
  try {
    return redact(readFileSync(file, "utf8")).trim().split(/\r?\n/).slice(-lines).join("\n");
  } catch {
    return "(no log)";
  }
}

/** Whether something accepts connections on `port` at `host`. */
function answers(port, host) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.setTimeout(1000);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(false));
  });
}

/**
 * Refuses to start when a port is taken (IPv4 or IPv6): a server left there
 * would answer the health check in place of the run's own, so the run could
 * test something else.
 */
export async function assertPortsFree(ports) {
  for (const port of ports) {
    if (DEV_PORTS.includes(port)) throw new Error(`Port ${port} belongs to the dev servers; the e2e suite never uses it`);
    for (const host of ["127.0.0.1", "::1"]) {
      if (await answers(port, host)) {
        throw new Error(`Port ${port} is already in use (${host}). Stop that process (an earlier e2e run?) and try again; the suite does not stop processes it did not start.`);
      }
    }
  }
}

export class Processes {
  constructor() {
    this.children = new Map(); // name -> { child, log }
    // A safety net if the runner dies without calling stop(): kill what this run started, by PID.
    this.onExit = () => {
      for (const { child } of this.children.values()) {
        if (child.exitCode === null && child.signalCode === null) {
          try {
            process.kill(child.pid);
          } catch {
            /* already gone */
          }
        }
      }
    };
    process.once("exit", this.onExit);
  }

  /** Starts `node args` in `cwd` with `env`, output to e2e/.output/logs/<name>.log. */
  start(name, { cwd, args, env }) {
    mkdirSync(LOG_DIR, { recursive: true });
    const log = path.join(LOG_DIR, `${name}.log`);
    const fd = openSync(log, "w");
    const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", fd, fd], windowsHide: true });
    closeSync(fd);
    this.children.set(name, { child, log });
    return { child, log };
  }

  /** Runs `node args` to the end; throws with the log's tail unless it exits 0. */
  async run(name, opts) {
    const { child, log } = this.start(name, opts);
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (c, signal) => resolve(signal ? signal : c));
    });
    this.children.delete(name);
    if (code !== 0) throw new Error(`${name} failed (exit ${code}):\n${logTail(log)}`);
  }

  /** Polls `check()` until it is true; fails at once if the process `name` exits. */
  async waitFor(name, what, check, { timeoutMs = 60_000, everyMs = 250 } = {}) {
    const { child, log } = this.children.get(name);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`${name} exited before ${what}:\n${logTail(log)}`);
      if (await check().catch(() => false)) return;
      if (Date.now() > deadline) throw new Error(`${name}: no ${what} after ${timeoutMs / 1000} s:\n${logTail(log)}`);
      await new Promise((r) => setTimeout(r, everyMs));
    }
  }

  /** Stops every process this run started, by its PID, and waits for each to exit. */
  async stopAll() {
    const all = [...this.children.entries()].reverse();
    for (const [name, { child }] of all) {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise((resolve) => child.once("exit", resolve));
        try {
          process.kill(child.pid);
        } catch {
          /* already gone */
        }
        const timer = new Promise((resolve) => setTimeout(() => resolve("timeout"), 15_000));
        if ((await Promise.race([exited, timer])) === "timeout") console.error(`e2e: ${name} (pid ${child.pid}) did not exit after it was stopped`);
      }
      this.children.delete(name);
    }
    process.removeListener("exit", this.onExit);
  }
}

/** GET url; true when it answers 200 (and, with `body`, the text includes it). */
export async function answersOk(url, body) {
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5000) });
  const text = await res.text();
  return res.status === 200 && (body === undefined || text.includes(body));
}
