import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router";
import "@mantine/core/styles.css";
import "./app/typography.css";
// Fonts, self-hosted: Vite bundles the font files from node_modules; nothing is fetched from a CDN.
// Manrope for the screens (theme.js), Inter for printed slips and reports (slip.css, lab.css).
// A browser downloads a font only when something on screen uses it.
import "@fontsource-variable/manrope";
import "@fontsource-variable/inter";
import { AuthProvider } from "./features/platform/auth/index.js";
import { createQueryClient } from "./app/query-client.js";
import { router } from "./app/router.jsx";
import { cssVariablesResolver, theme } from "./app/theme.js";
import { AppErrorBoundary } from "./shared/ErrorBoundary.jsx";

// The defaults (retries, no automatic resend of writes) are in app/query-client.js.
const queryClient = createQueryClient();

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="light">
      <AppErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <RouterProvider router={router} />
          </AuthProvider>
        </QueryClientProvider>
      </AppErrorBoundary>
    </MantineProvider>
  </StrictMode>,
);
