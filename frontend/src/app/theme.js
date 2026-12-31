// The app's look: Graphic Era's navy and gold, as in the university's
// AttendX app (its frontend's index.css tokens and PortalLayout): navy for
// buttons, links and headings, a navy sidebar whose current place is a gold
// pill, a white header, a pale canvas behind white cards, emerald for
// success, and the Manrope font, self-hosted (main.jsx imports it from
// node_modules; nothing is loaded from a CDN). Printed slips keep Inter
// (slip.css, lab.css), which main.jsx also imports.
//
// Contrast (WCAG AA, 4.5:1 for normal text) is checked in theme.test.js
// through Mantine's own colour resolvers, so a palette or shade change that
// breaks it fails a test:
// - navy[6] is the brand colour itself: white text on it is 15:1, and as
//   text on white (links, outline buttons, headings) it is the same.
// - The light variants (light badges and alerts) put shade 9 on shade 1.
// - Gold is never text on white (1.8:1): it is only a filled background
//   (the sidebar's current place, the avatar, the inbox count), with navy
//   or dark text on it.
// - AttendX's grey for secondary text (#6b7280) is 3.8:1 on the light navy
//   tint, so dimmed text uses a darker grey of the same hue.
// - Status colours (red, orange, yellow, gray) keep Mantine's hues, with the
//   shades that carry text darkened (below), so a status keeps its look
//   (a warning stays orange or yellow) and its text passes. Every colour and
//   variant pair the screens use is found in the source and checked, so a
//   new pair below 4.5:1 fails a test.
import { createTheme, Title } from "@mantine/core";

/** Graphic Era's colours, as AttendX uses them; not every one is used as text. */
export const BRAND = Object.freeze({
  navy: "#1c1f58",
  navyDark: "#131540",
  gold: "#fbc02d",
  canvas: "#f8fafc",
  text: "#1f2937",
  secondary: "#6b7280",
});

// Shades 0-5 mix the brand colour with white (6% to 80% of the colour),
// 6 is the colour, 7 and 8 are AttendX's pressed and dark navy, 9 darker still.
export const NAVY = Object.freeze(["#f1f2f5", "#e4e4eb", "#c6c7d5", "#a0a1b9", "#77799b", "#494c79", "#1c1f58", "#151744", "#131540", "#0b0c26"]);

// Gold: 0-5 tints, 6 the gold, 7 a filled hover (dark text on it stays above
// 4.5:1), 8 and 9 dark enough for text on the light tints.
export const GOLD = Object.freeze(["#fffbf2", "#fff7e6", "#feefcb", "#fde5a7", "#fdd981", "#fccd57", "#fbc02d", "#eaa910", "#8f6200", "#6b4800"]);

// Success: Tailwind's emerald, as AttendX. 0-5 are emerald 50-500; 6 is
// emerald 700, so white text on a filled green is 5.5:1 (emerald 600 would
// be 3.8:1); 7-9 darker.
export const GREEN = Object.freeze(["#ecfdf5", "#d1fae5", "#a7f3d0", "#6ee7b7", "#34d399", "#10b981", "#047857", "#065f46", "#064e3b", "#022c22"]);

// Status colours: Mantine's palettes, with the shades that carry text
// darkened. Shade 6 is a filled background and outline or error text, 7 a
// filled hover, 9 the text of a light badge, alert or button (on shades 1
// and 2).
// - red: 6-9 darker (Mantine's 6 under white text is 3.3:1): white on 6 is
//   5.5:1, and 9 is 6.4:1 on shade 2.
// - orange: 8 and 9 darker (text: 8 on white 5.2:1, 9 on shade 2 5.4:1);
//   6 and 7 stay bright, as a filled orange takes dark text (autoContrast).
// - yellow: 8 and 9 darker (9 on shade 2 is 5.0:1); a yellow badge is light,
//   never an outline (shade 6 on white is 1.9:1).
// - gray: only 6 darker, so white on a filled gray is 5.0:1 (Mantine's 3.3:1).
export const RED = Object.freeze(["#fff5f5", "#ffe3e3", "#ffc9c9", "#ffa8a8", "#ff8787", "#ff6b6b", "#c92a2a", "#b02525", "#9c2020", "#8a1c1c"]);
export const ORANGE = Object.freeze(["#fff4e6", "#ffe8cc", "#ffd8a8", "#ffc078", "#ffa94d", "#ff922b", "#fd7e14", "#f76707", "#c2410c", "#9a3412"]);
export const YELLOW = Object.freeze(["#fff9db", "#fff3bf", "#ffec99", "#ffe066", "#ffd43b", "#fcc419", "#fab005", "#f59f00", "#b07800", "#8a5a00"]);
export const GRAY = Object.freeze(["#f8f9fa", "#f1f3f5", "#e9ecef", "#dee2e6", "#ced4da", "#adb5bd", "#687078", "#495057", "#343a40", "#212529"]);

/** The navy shade buttons and links use on a light page. */
export const PRIMARY_SHADE = 6;

/** Secondary text ("dimmed"): AttendX's grey darkened to pass 4.5:1 on white, the canvas and the light tints. */
export const DIMMED_TEXT = "#5c6573";

/**
 * The signed-in frame's own colours (app/shell.module.css reads them as CSS
 * variables), as AttendX's PortalLayout: the canvas behind the cards, the
 * navy sidebar with grey links that turn white on hover, and the gold pill
 * with navy text for the place you are in.
 */
export const SHELL = Object.freeze({
  canvas: BRAND.canvas,
  sidebar: NAVY[6],
  sidebarEdge: NAVY[8],
  sidebarText: "#d1d5db",
  sidebarLabel: "#9ca3af",
  sidebarHover: "rgba(255, 255, 255, 0.1)",
  activeBackground: GOLD[6],
  activeText: NAVY[6],
});

const FONT = "'Manrope Variable', Manrope, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

// AttendX's soft shadows, tinted with the navy.
const SHADOW = "28, 31, 88";

export const theme = createTheme({
  primaryColor: "navy",
  primaryShade: { light: PRIMARY_SHADE, dark: 8 },
  colors: { navy: [...NAVY], gold: [...GOLD], green: [...GREEN], red: [...RED], orange: [...ORANGE], yellow: [...YELLOW], gray: [...GRAY] },
  black: BRAND.text,
  // A filled element picks black or white text by its background: dark text on gold, white on navy and green.
  autoContrast: true,
  fontFamily: FONT,
  headings: { fontFamily: FONT, fontWeight: "700" },
  defaultRadius: "md",
  shadows: {
    xs: `0 1px 2px 0 rgba(${SHADOW}, 0.05)`,
    sm: `0 1px 3px 0 rgba(${SHADOW}, 0.06), 0 1px 2px 0 rgba(${SHADOW}, 0.04)`,
    md: `0 4px 6px -1px rgba(${SHADOW}, 0.08), 0 2px 4px -1px rgba(${SHADOW}, 0.04)`,
    lg: `0 10px 15px -3px rgba(${SHADOW}, 0.1), 0 4px 6px -2px rgba(${SHADOW}, 0.04)`,
    xl: `0 20px 25px -5px rgba(${SHADOW}, 0.1), 0 10px 10px -5px rgba(${SHADOW}, 0.04)`,
  },
  components: {
    // Headings in navy, as AttendX's page titles; a Title's own c= still wins.
    Title: Title.extend({ defaultProps: { c: `navy.${PRIMARY_SHADE}` } }),
  },
});

/** Mantine's CSS variables, with the dimmed text and placeholders made readable, and the frame's colours. */
export function cssVariablesResolver() {
  return {
    variables: {
      "--his-canvas": SHELL.canvas,
      "--his-sidebar": SHELL.sidebar,
      "--his-sidebar-edge": SHELL.sidebarEdge,
      "--his-sidebar-text": SHELL.sidebarText,
      "--his-sidebar-label": SHELL.sidebarLabel,
      "--his-sidebar-hover": SHELL.sidebarHover,
      "--his-active-bg": SHELL.activeBackground,
      "--his-active-text": SHELL.activeText,
    },
    light: { "--mantine-color-dimmed": DIMMED_TEXT, "--mantine-color-placeholder": DIMMED_TEXT },
    dark: {},
  };
}
