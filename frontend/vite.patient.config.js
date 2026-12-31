import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The patient page (slice 35, E7): its own small build, served on its own host
// by the patient server's front proxy. Root frontend/patient, output
// frontend/dist-patient. In development it listens on 5175 and forwards /papi to
// the patient server (port 4200); the staff app's /api is NOT proxied here.
const here = path.dirname(fileURLToPath(import.meta.url));
const patientApi = process.env.PATIENT_API_PROXY_TARGET || "http://localhost:4200";

// Same rule as vite.config.js: extra host names, comma-separated, default none.
const allowedHosts = (process.env.HIS_ALLOWED_HOSTS || "")
  .split(",")
  .map((h) => h.trim())
  .filter(Boolean);

export default defineConfig({
  root: path.join(here, "patient"),
  plugins: [react()],
  server: {
    port: 5175,
    strictPort: true,
    allowedHosts,
    proxy: { "/papi": { target: patientApi, changeOrigin: false } },
  },
  preview: { port: 5175, strictPort: true, allowedHosts, proxy: { "/papi": { target: patientApi, changeOrigin: false } } },
  build: { outDir: path.join(here, "dist-patient"), emptyOutDir: true, sourcemap: false },
});
