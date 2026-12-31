// Lint rules that encode project rules, so review does not have to catch them.
import js from "@eslint/js";
import globals from "globals";

// ---- Frontend data rules (tested in frontend/src/lint-rules.test.js).
const BROWSER_STORAGE = "Nothing is stored in the browser: ward PCs are shared.";
const FRONTEND_IMPORTS = [
  { group: ["**/backend/**", "@prisma/*", "pg"], message: "The frontend reaches the backend only over HTTP." },
  { group: ["@tanstack/*persist*"], message: "Server data (patient data included) lives only in the in-memory query cache: no persister." },
  { regex: "(?:^|/)\\.\\./patient(?:/|$)|^@his/patient|(?:^|/)frontend/patient(?:/|$)", message: "frontend/src never imports the patient page (frontend/patient): it is a separate build." },
];
// The patient page (slice 35, E7) is a separate build that any patient can reach: it imports nothing from frontend/src (@his/shared only for pure rules).
const PATIENT_PAGE_IMPORTS = [
  ...FRONTEND_IMPORTS.slice(0, 2),
  { regex: "(?:^|/)src(?:/|$)", message: "The patient page imports nothing from frontend/src: it is a separate, minimal build." },
  { regex: "(?:^|/)frontend(?:/|$)|^@his/frontend", message: "The patient page imports nothing from frontend/src: it is a separate, minimal build." },
];
// Screens never call api() themselves: server state goes through TanStack
// Query hooks, which live in a feature's *.queries.js (and the auth hooks in
// AuthProvider.jsx). The files allowed to import api() are listed below.
const API_ONLY_IN_HOOKS = {
  regex: "(?:^|/)shared/api(?:\\.js)?$",
  importNames: ["api"],
  message: "Call the server through a useQuery/useMutation hook (a feature's *.queries.js), never api() from a screen.",
};
const API_CALLERS = [
  "frontend/src/**/*.queries.js",
  "frontend/src/features/platform/auth/AuthProvider.jsx",
  "frontend/src/shared/api.js",
  "frontend/src/shared/api.test.js",
];

export default [
  { ignores: ["**/node_modules/**", "**/dist/**", "**/coverage/**", "**/dist-patient/**", "e2e/.output/**"] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      eqeqeq: ["error", "always"],
      "no-console": ["error", { allow: ["warn", "error"] }],
    },
  },
  {
    files: ["backend/**/*.js", "shared/**/*.js", "e2e/**/*.js", "*.config.js", "**/*.config.js"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["backend/scripts/**/*.js"],
    rules: { "no-console": "off" },
  },
  {
    files: ["frontend/**/*.{js,jsx}"],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "Injected HTML is an XSS risk. Render text, or sanitise with DOMPurify in one reviewed component.",
        },
        {
          // setX((v) => ... e.currentTarget ...) crashes: React runs the updater
          // after the event, when the browser has reset currentTarget to null.
          selector: "CallExpression[callee.name=/^set[A-Z]/] > :function MemberExpression[property.name='currentTarget']",
          message: "Read event.currentTarget before calling the state setter (const { value } = e.currentTarget), not inside the updater.",
        },
      ],
      "no-restricted-globals": [
        "error",
        { name: "localStorage", message: BROWSER_STORAGE },
        { name: "sessionStorage", message: BROWSER_STORAGE },
        { name: "indexedDB", message: BROWSER_STORAGE },
      ],
      "no-restricted-properties": [
        "error",
        { object: "window", property: "localStorage", message: BROWSER_STORAGE },
        { object: "window", property: "sessionStorage", message: BROWSER_STORAGE },
        { object: "window", property: "indexedDB", message: BROWSER_STORAGE },
        { object: "globalThis", property: "localStorage", message: BROWSER_STORAGE },
        { object: "globalThis", property: "sessionStorage", message: BROWSER_STORAGE },
        { object: "history", property: "pushState", message: "Navigate with React Router; nothing about a patient goes in history.state." },
        { object: "history", property: "replaceState", message: "Navigate with React Router; nothing about a patient goes in history.state." },
        { object: "window", property: "history", message: "Navigate with React Router; nothing about a patient goes in history.state." },
      ],
      "no-restricted-imports": ["error", { patterns: [...FRONTEND_IMPORTS, API_ONLY_IN_HOOKS] }],
    },
  },
  // The files where server calls live (flat config replaces the rule's
  // options, so the other frontend patterns are repeated here).
  {
    files: API_CALLERS,
    rules: { "no-restricted-imports": ["error", { patterns: FRONTEND_IMPORTS }] },
  },
  // The patient page: the storage bans stay; history.replaceState is allowed (it removes the token from the address bar), pushState is not.
  {
    files: ["frontend/patient/**/*.{js,jsx}"],
    rules: {
      "no-restricted-properties": [
        "error",
        { object: "window", property: "localStorage", message: BROWSER_STORAGE },
        { object: "window", property: "sessionStorage", message: BROWSER_STORAGE },
        { object: "window", property: "indexedDB", message: BROWSER_STORAGE },
        { object: "globalThis", property: "localStorage", message: BROWSER_STORAGE },
        { object: "globalThis", property: "sessionStorage", message: BROWSER_STORAGE },
        { object: "history", property: "pushState", message: "The patient page leaves nothing in history." },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "MemberExpression[object.name='document'][property.name='cookie']", message: "The patient page sets and reads no cookie." },
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: "Injected HTML is an XSS risk. Render text." },
      ],
      "no-restricted-imports": ["error", { patterns: PATIENT_PAGE_IMPORTS }],
    },
  },
  {
    files: ["frontend/patient/**/*.test.{js,jsx}"],
    rules: { "no-restricted-globals": "off", "no-restricted-properties": "off", "no-restricted-syntax": "off" },
  },
  // Tests inspect browser storage to prove nothing was put there.
  {
    files: ["frontend/src/**/*.test.{js,jsx}"],
    rules: { "no-restricted-globals": "off", "no-restricted-properties": "off" },
  },
  // Module boundaries (see "Code layout" in the plan). eslint-plugin-boundaries
  // replaces these path patterns when a second hospital module lands.
  // Subpath imports (#modules/..., #platform/...) are matched with `regex`,
  // never `group`: group patterns are gitignore lines, where a leading # makes
  // the line a comment that matches nothing. Every rule here is tested in
  // test/lint-rules.test.js.
  {
    files: ["backend/src/platform/**/*.js"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { regex: "^#modules(?:/|$)", message: "platform/ never imports a module." },
            { group: ["**/modules/**"], message: "platform/ never imports a module." },
            { regex: "(?:^|/)patient(?:-server)?(?:/|\\.js$|$)", message: "Nothing but the patient server itself imports it." },
          ],
        },
      ],
    },
  },
  // Both modules/ rules sit in one block: flat config replaces a rule's
  // options, so a second block for modules/ would silently drop the first.
  // - Another module only through its index.js: #modules/<name>/<anything else> is refused.
  // - A feature calls another feature's service, never its repository
  //   ("../registration/registration.repo.js", or the same file reached
  //   through ../../features/). A feature's own repo is "./x.repo.js"; seed/
  //   may use a repo directly (the demo seed uses registration's service,
  //   createPatientRecord, so UHIDs are issued in one place).
  {
    files: ["backend/src/modules/**/*.js"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { regex: "^#modules/[^/]+/(?!index\\.js$)", message: "Reach another module only through its index.js." },
            { regex: "^\\.\\./(?:\\.\\./features/)?[^/]+/[^/]+\\.repo\\.js$", message: "Call the other feature's service, never its repository." },
            { regex: "(?:^|/)patient(?:-server)?(?:/|\\.js$|$)", message: "Nothing but the patient server itself imports it." },
          ],
        },
      ],
    },
  },
  // The patient feedback server (slice 35, E3) is the one process patients reach. It imports nothing from platform/, modules/ or the staff API's own files (config,
  // logger, app, worker, server, demo-seed): there is no import path from it to the staff API, its login code or its tables (it uses @his/shared and its own files).
  // Nothing else imports it (the staff API, the platform and the modules are kept apart from it). Tested in test/lint-rules.test.js.
  {
    files: ["backend/src/patient/**/*.js"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { regex: "^#(?:platform|modules|config|test)(?:/|$)", message: "The patient server imports nothing from platform/, modules/ or the staff API's config." },
            { regex: "(?:^|/)(?:platform|modules)(?:/|$)", message: "The patient server imports nothing from platform/, modules/ or the staff API's config." },
            { regex: "^\\.\\./(?:config|logger|app|worker|server|demo-seed)(?:\\.js)?$", message: "The patient server imports nothing from platform/, modules/ or the staff API's config." },
          ],
        },
      ],
    },
  },
  {
    files: ["backend/src/patient-server.js"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { regex: "^#(?:platform|modules|config|test)(?:/|$)", message: "The patient server imports nothing from platform/, modules/ or the staff API's config." },
            { regex: "(?:^|/)(?:platform|modules)(?:/|$)", message: "The patient server imports nothing from platform/, modules/ or the staff API's config." },
            { regex: "^\\./(?:config|logger|app|worker|server|demo-seed)(?:\\.js)?$", message: "The patient server imports nothing from platform/, modules/ or the staff API's config." },
          ],
        },
      ],
    },
  },
  {
    files: ["backend/src/app.js", "backend/src/server.js", "backend/src/worker.js", "backend/src/config.js", "backend/src/logger.js", "backend/src/demo-seed.js"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ regex: "(?:^|/)patient(?:-server)?(?:/|\\.js$|$)", message: "The staff API never imports the patient feedback server." }] }],
    },
  },
  {
    files: ["shared/**/*.js"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["**/backend/**", "**/frontend/**", "@prisma/*", "express", "react", "pg"], message: "shared/ runs in both the browser and the server; it imports neither." },
            { regex: "^#", message: "shared/ runs in both the browser and the server; it imports neither." },
          ],
        },
      ],
    },
  },
];
