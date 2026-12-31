import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Where /api is forwarded. The end-to-end tests (e2e/) set HIS_API_PROXY_TARGET
// to their own API; everyone else gets the dev backend.
const apiTarget = process.env.HIS_API_PROXY_TARGET || "http://localhost:4000";

// Extra host names the dev and preview servers answer to, comma-separated (for
// example a tunnel's hostname during user acceptance testing). Vite refuses any
// other Host header, against DNS rebinding, so the default is none: localhost only.
const allowedHosts = (process.env.HIS_ALLOWED_HOSTS || "")
  .split(",")
  .map((h) => h.trim())
  .filter(Boolean);

// In development Vite serves the app and forwards /api to the backend, so the
// browser sees one origin, as it will behind the production reverse proxy.
// (vite preview uses the same proxy.)
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    allowedHosts, // vite preview falls back to this too
    proxy: {
      "/api": { target: apiTarget, changeOrigin: false },
    },
  },
  build: { sourcemap: false },
  // Component tests type with user-event in jsdom, many files at once: under a
  // full parallel run a typing test can take several times as long as alone,
  // so the limits leave room for that (the assertions are unchanged).
  test: { testTimeout: 20_000 },
});
