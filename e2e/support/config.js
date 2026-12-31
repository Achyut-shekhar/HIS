// Where the end-to-end run lives. Its own ports and its own database, so it
// never touches the dev servers (API 4000, Vite 5173) or his_dev, which
// people use interactively while the suite runs.
import path from "node:path";
import { fileURLToPath } from "node:url";

export const E2E_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const REPO_DIR = path.resolve(E2E_DIR, "..");
export const BACKEND_DIR = path.join(REPO_DIR, "backend");
export const FRONTEND_DIR = path.join(REPO_DIR, "frontend");

/** Everything a run writes (build, logs, traces, screenshots, report): git-ignored (e2e/.gitignore). */
export const OUTPUT_DIR = path.join(E2E_DIR, ".output");
export const WEB_BUILD_DIR = path.join(OUTPUT_DIR, "web");
export const LOG_DIR = path.join(OUTPUT_DIR, "logs");

/** The only database the suite creates, seeds and drops. */
export const E2E_DB_NAME = "his_test_e2e";

export const API_PORT = 4100;
// E2E_WEB_PORT lets a run move off 5174 when another program holds it (default unchanged).
export const WEB_PORT = Number(process.env.E2E_WEB_PORT) || 5174;
export const API_URL = `http://localhost:${API_PORT}`;
export const WEB_URL = `http://localhost:${WEB_PORT}`;

/** The dev servers' ports: the suite refuses to use them. */
export const DEV_PORTS = Object.freeze([4000, 5173]);
