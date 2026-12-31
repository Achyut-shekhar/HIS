// The theme's text meets WCAG AA (4.5:1 for normal text) on light pages.
// Every colour pair is resolved through Mantine's own variant and CSS
// variable resolvers, as the browser gets them, so a palette, shade or
// resolver change that breaks contrast fails here. The pairs the screens
// use are found by scanning the source (the last block), so a new
// colour or variant on a screen is checked without being listed here.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, defaultCssVariablesResolver, mergeMantineTheme } from "@mantine/core";
import { BRAND, cssVariablesResolver, DIMMED_TEXT, GOLD, GRAY, GREEN, NAVY, ORANGE, PRIMARY_SHADE, RED, theme, YELLOW } from "./theme.js";

const AA = 4.5;

/** WCAG relative luminance of "#rgb" or "#rrggbb". */
function luminance(hex) {
  const h = hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join("")}` : hex;
  if (!/^#[0-9a-f]{6}$/i.test(h)) throw new Error(`not a hex colour: ${hex}`);
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two hex colours. */
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const merged = mergeMantineTheme(DEFAULT_THEME, theme);
const mantineCss = defaultCssVariablesResolver(merged);
const ours = cssVariablesResolver(merged);
// The light scheme's variables, ours on top (as MantineProvider merges them).
const vars = { ...mantineCss.variables, ...mantineCss.light, ...ours.variables, ...ours.light };

/** A CSS value as a hex colour: var(--x) chains followed to the end. */
function hexOf(value) {
  let v = value;
  for (let i = 0; i < 10; i += 1) {
    const m = /^var\((--[\w-]+)\)$/.exec(v);
    if (!m) return v;
    v = vars[m[1]];
    if (v === undefined) throw new Error(`unknown CSS variable ${m[1]}`);
  }
  throw new Error(`variable loop at ${value}`);
}

const BODY = hexOf("var(--mantine-color-body)");
const CANVAS = hexOf("var(--his-canvas)");
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** An rgba() colour laid over a hex one; a hex colour as it is. */
function over(value, base) {
  const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(value);
  if (!m) return value;
  const alpha = Number(m[4]);
  const under = [1, 3, 5].map((i) => parseInt(base.slice(i, i + 2), 16));
  return `#${[1, 2, 3].map((k, i) => Math.round(alpha * Number(m[k]) + (1 - alpha) * under[i]).toString(16).padStart(2, "0")).join("")}`;
}

/** A background as hex: "transparent" is the page; rgba() is laid over the page. */
function backgroundOf(value) {
  const v = value === "transparent" ? BODY : hexOf(value);
  const m = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(v);
  if (!m) return v;
  const alpha = Number(m[4]);
  const page = [1, 3, 5].map((i) => parseInt(BODY.length === 4 ? BODY[(i + 1) / 2].repeat(2) : BODY.slice(i, i + 2), 16));
  return `#${[1, 2, 3].map((k, i) => Math.round(alpha * Number(m[k]) + (1 - alpha) * page[i]).toString(16).padStart(2, "0")).join("")}`;
}

/** Text and background (and hover background) of `variant` in `color`, as Mantine resolves them. */
function variantColors(color, variant) {
  const r = merged.variantColorResolver({ color, theme: merged, variant });
  return { text: hexOf(r.color), background: backgroundOf(r.background), hover: backgroundOf(r.hover) };
}

describe("theme", () => {
  it("is built on Graphic Era's colours, as AttendX: navy, gold, emerald", () => {
    expect(merged.primaryColor).toBe("navy");
    expect([NAVY[PRIMARY_SHADE], NAVY[8], GOLD[6]]).toEqual([BRAND.navy, BRAND.navyDark, BRAND.gold]);
    expect({ navy: merged.colors.navy, gold: merged.colors.gold, green: merged.colors.green }).toEqual({ navy: [...NAVY], gold: [...GOLD], green: [...GREEN] });
    expect(hexOf("var(--mantine-color-text)")).toBe(BRAND.text);
    expect(hexOf("var(--his-canvas)")).toBe(BRAND.canvas);
    // The status colours are Mantine's, with the shades that carry text darkened.
    expect({ red: merged.colors.red, orange: merged.colors.orange, yellow: merged.colors.yellow, gray: merged.colors.gray }).toEqual({
      red: [...RED],
      orange: [...ORANGE],
      yellow: [...YELLOW],
      gray: [...GRAY],
    });
    expect(RED.slice(0, 6)).toEqual(DEFAULT_THEME.colors.red.slice(0, 6));
    expect(ORANGE.slice(0, 8)).toEqual(DEFAULT_THEME.colors.orange.slice(0, 8));
    expect(YELLOW.slice(0, 8)).toEqual(DEFAULT_THEME.colors.yellow.slice(0, 8));
    expect(GRAY.filter((_, i) => i !== 6)).toEqual(DEFAULT_THEME.colors.gray.filter((_, i) => i !== 6));
    // Each shade darker than the one before (luminance falls from 0 to 9).
    for (const palette of [NAVY, GOLD, GREEN, RED, ORANGE, YELLOW, GRAY]) {
      expect(palette).toHaveLength(10);
      for (let i = 1; i < 10; i += 1) expect(luminance(palette[i])).toBeLessThan(luminance(palette[i - 1]));
    }
  });

  it("form error text (red) is at least 4.5:1 on the page", () => {
    expect(contrast(hexOf("var(--mantine-color-error)"), BODY)).toBeGreaterThanOrEqual(AA);
  });

  it.each([
    ["filled (buttons, badges)", "filled"],
    ["light (icons, light badges)", "light"],
    ["outline", "outline"],
    ["subtle", "subtle"],
  ])("navy %s: text at least 4.5:1, resting and on hover", (_, variant) => {
    const c = variantColors("navy", variant);
    expect(contrast(c.text, c.background)).toBeGreaterThanOrEqual(AA);
    expect(contrast(c.text, c.hover)).toBeGreaterThanOrEqual(AA);
  });

  it("navy links, headings and the primary shade as text on the page and the canvas: at least 4.5:1", () => {
    expect(merged.components.Title.defaultProps.c).toBe(`navy.${PRIMARY_SHADE}`);
    for (const bg of [BODY, CANVAS]) {
      expect(contrast(hexOf("var(--mantine-color-anchor)"), bg)).toBeGreaterThanOrEqual(AA);
      expect(contrast(hexOf("var(--mantine-primary-color-filled)"), bg)).toBeGreaterThanOrEqual(AA);
      expect(contrast(hexOf(`var(--mantine-color-navy-${PRIMARY_SHADE})`), bg)).toBeGreaterThanOrEqual(AA);
    }
    expect(contrast(hexOf("var(--mantine-color-white)"), hexOf("var(--mantine-primary-color-filled)"))).toBeGreaterThanOrEqual(AA);
  });

  it.each([
    ["filled (the Approve button: white text)", "filled"],
    ["light (success alerts, status badges)", "light"],
    ["outline", "outline"],
  ])("green %s: text at least 4.5:1, resting and on hover", (_, variant) => {
    const c = variantColors("green", variant);
    expect(contrast(c.text, c.background)).toBeGreaterThanOrEqual(AA);
    expect(contrast(c.text, c.hover)).toBeGreaterThanOrEqual(AA);
  });

  it("gold is never text on white: a filled gold gets dark text, and no screen colours text gold", () => {
    expect(contrast(BRAND.gold, "#ffffff")).toBeLessThan(AA); // why: 1.8:1
    expect(variantColors("gold", "filled").text).toBe(BRAND.text);
    const files = fs.readdirSync(SRC, { recursive: true }).filter((f) => /\.(jsx?|css)$/.test(f) && !/\.test\./.test(f));
    const goldText = files.filter((f) => /\bc=\{?["']gold|(?<![\w-])color:\s*var\(--(mantine-color-gold|his-active-bg)/.test(fs.readFileSync(path.join(SRC, f), "utf8")));
    expect(goldText).toEqual([]);
  });

  it("the frame (shell.module.css): sidebar links and labels, hovered links, the current place's pill and the avatar at least 4.5:1", () => {
    const sidebar = hexOf("var(--his-sidebar)");
    const hovered = over(hexOf("var(--his-sidebar-hover)"), sidebar);
    const pill = hexOf("var(--his-active-bg)");
    expect([sidebar, pill]).toEqual([BRAND.navy, BRAND.gold]);
    expect(contrast(hexOf("var(--his-sidebar-text)"), sidebar)).toBeGreaterThanOrEqual(AA);
    expect(contrast(hexOf("var(--his-sidebar-label)"), sidebar)).toBeGreaterThanOrEqual(AA);
    expect(contrast(hexOf("var(--mantine-color-white)"), hovered)).toBeGreaterThanOrEqual(AA);
    // The pill and the avatar: navy text on gold.
    expect(contrast(hexOf("var(--his-active-text)"), pill)).toBeGreaterThanOrEqual(AA);
    // The counts are filled badges (gold on the sidebar, navy on the pill, red when overdue): the scan below checks their text.
  });

  it("body, dimmed and placeholder text: at least 4.5:1 on the page, the canvas, a grey panel and the light tints", () => {
    const dimmed = hexOf("var(--mantine-color-dimmed)");
    expect(dimmed).toBe(DIMMED_TEXT);
    // why dimmed text is darker than AttendX's grey: 3.8:1 on the light navy tint
    expect(contrast(BRAND.secondary, hexOf("var(--mantine-color-navy-light)"))).toBeLessThan(AA);
    const backgrounds = [
      BODY,
      CANVAS,
      hexOf("var(--mantine-color-gray-0)"),
      hexOf("var(--mantine-color-navy-light)"),
      hexOf("var(--mantine-color-green-light)"),
      hexOf("var(--mantine-color-gold-light)"),
    ];
    for (const bg of backgrounds) {
      expect(contrast(hexOf("var(--mantine-color-text)"), bg)).toBeGreaterThanOrEqual(AA);
      expect(contrast(dimmed, bg)).toBeGreaterThanOrEqual(AA);
    }
    expect(contrast(hexOf("var(--mantine-color-placeholder)"), BODY)).toBeGreaterThanOrEqual(AA);
  });

  it("uses Manrope (self-hosted, as AttendX) with system fonts after it, for text and headings", () => {
    for (const family of [merged.fontFamily, merged.headings.fontFamily]) {
      expect(family.startsWith("'Manrope Variable', Manrope,")).toBe(true);
      expect(family).toContain("system-ui");
      expect(family).toContain("sans-serif");
    }
  });
});

// ---- Every colour pair the screens use, found in the source (not a hand
// list), so a new pair below 4.5:1 fails here. Each JSX element with a
// color=, c= or variant= prop is read; a prop's value is its string literal,
// or the colour and variant names written in its expression, or in the
// file's const it reads (a status map such as { PENDING: { color: "yellow" } }).
// A value that cannot be told, or a component whose default variant is not
// known here, fails the test, so nothing is skipped silently.

const VARIANTS = new Set(["filled", "light", "outline", "subtle", "default", "transparent", "white"]);
// The variant a component uses when none is given (Mantine 9). Interactive ones are also checked on hover.
const DEFAULT_VARIANT = Object.freeze({ Alert: "light", Badge: "filled", Button: "filled", ActionIcon: "filled", ThemeIcon: "filled", Avatar: "light", NavLink: "light" });
const INTERACTIVE = new Set(["Button", "ActionIcon", "NavLink"]);
// c= values that are not a colour to check here: dimmed is checked above on every background; inherit takes a checked colour.
const TEXT_SKIP = new Set(["dimmed", "inherit"]);
const isColourName = (s) => {
  const [name, shade, extra] = s.split(".");
  return extra === undefined && (name in merged.colors || ["white", "black", "dimmed", "inherit"].includes(name)) && (shade === undefined || /^\d$/.test(shade));
};

/** The text of a balanced {...} starting at text[i] === "{", strings and template literals skipped. Returns the end index (exclusive). */
function balanced(text, i) {
  let depth = 0;
  for (let k = i; k < text.length; k += 1) {
    const ch = text[k];
    if (ch === '"' || ch === "'" || ch === "`") {
      for (k += 1; k < text.length && text[k] !== ch; k += 1) if (text[k] === "\\") k += 1;
    } else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return k + 1;
    }
  }
  throw new Error("unbalanced braces");
}

/** JSX opening tags: { name, line, props: { [name]: { literal } | { expr } } }; only the tag's own props, not those of elements nested in them. */
function jsxTags(text) {
  const tags = [];
  const open = /<([A-Z][\w.]*)(?=[\s/>])/g;
  for (let m = open.exec(text); m; m = open.exec(text)) {
    const props = {};
    let i = m.index + m[0].length;
    while (i < text.length) {
      while (/\s/.test(text[i])) i += 1;
      if (text[i] === ">" || text[i] === "/") break;
      if (text[i] === "{") {
        i = balanced(text, i); // a spread: {...props}
        continue;
      }
      const name = /^[\w:.-]+/.exec(text.slice(i));
      if (!name) break;
      i += name[0].length;
      if (text[i] !== "=") continue; // a bare attribute
      i += 1;
      if (text[i] === '"' || text[i] === "'") {
        const end = text.indexOf(text[i], i + 1);
        props[name[0]] = { literal: text.slice(i + 1, end) };
        i = end + 1;
      } else if (text[i] === "{") {
        const end = balanced(text, i);
        props[name[0]] = { expr: text.slice(i + 1, end - 1) };
        i = end;
      }
    }
    tags.push({ name: m[1], line: text.slice(0, m.index).split("\n").length, props });
  }
  return tags;
}

/** The string literals of a piece of code. */
const literalsOf = (code) => [...code.matchAll(/"([^"\\\n]*)"|'([^'\\\n]*)'/g)].map((x) => x[1] ?? x[2]);

/** The initialiser of `const id = ...` in `text` (up to the end of its statement), or null. */
function constValue(text, id) {
  const m = new RegExp(`\\bconst ${id}\\s*=`).exec(text);
  if (!m) return null;
  let depth = 0;
  for (let k = m.index + m[0].length; k < text.length; k += 1) {
    const ch = text[k];
    if (ch === '"' || ch === "'" || ch === "`") {
      for (k += 1; k < text.length && text[k] !== ch; k += 1) if (text[k] === "\\") k += 1;
    } else if ("({[".includes(ch)) depth += 1;
    else if (")}]".includes(ch)) depth -= 1;
    else if (ch === ";" && depth === 0) return text.slice(m.index + m[0].length, k);
  }
  return null;
}

/**
 * The names a prop's value can be (`keep` filters literals): those written
 * in it, and those of the file's consts it reads, two deep. More names than
 * the value can take only means more pairs checked.
 */
function valuesOf(prop, text, keep, depth = 0) {
  if (prop.literal !== undefined) return [prop.literal];
  const found = literalsOf(prop.expr).filter(keep);
  if (depth > 1) return found;
  const ids = [...new Set(prop.expr.match(/[A-Za-z_$][\w$]*/g) ?? [])];
  const followed = ids.flatMap((id) => {
    const value = constValue(text, id);
    return value === null ? [] : valuesOf({ expr: value }, text, keep, depth + 1);
  });
  return [...new Set([...found, ...followed])];
}

/** Hex of a theme colour as text: "red" is its filled shade (--mantine-color-red-text), "red.8" that shade. */
function textHex(colour) {
  const [name, shade] = colour.split(".");
  if (name === "white" || name === "black") return hexOf(`var(--mantine-color-${name})`);
  return hexOf(shade === undefined ? `var(--mantine-color-${name}-text)` : `var(--mantine-color-${name}-${shade})`);
}

/** Every text/background pair the screens use: [{ where, fg, bg }]. */
function usedPairs() {
  const files = fs.readdirSync(SRC, { recursive: true }).filter((f) => /\.jsx?$/.test(f) && !/\.test\./.test(f));
  const pairs = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(SRC, file), "utf8");
    const tags = jsxTags(text);
    const filledBackgrounds = [];
    const whiteText = [];
    for (const tag of tags) {
      const where = (what) => `${file.replaceAll("\\", "/")}:${tag.line} <${tag.name} ${what}>`;
      const unknown = (prop) => new Error(`${where(prop)}: cannot tell which ${prop} this is; write the names as literals, or in a const map in this file`);
      const { color, c, variant } = tag.props;
      if (c) {
        const values = valuesOf(c, text, isColourName);
        if (values.length === 0) throw unknown("c");
        for (const v of values.filter((x) => !TEXT_SKIP.has(x))) {
          if (v === "white") {
            whiteText.push(where("c=white"));
            continue;
          }
          pairs.push({ where: where(`c=${v}`), fg: textHex(v), bg: BODY });
          if (tag.name === "Menu.Item") pairs.push({ where: where(`c=${v}, hovered`), fg: textHex(v), bg: hexOf("var(--mantine-color-gray-1)") });
        }
      }
      if (tag.name === "Menu.Item" && color) {
        for (const v of valuesOf(color, text, isColourName)) {
          // Mantine: the item's text is the colour's shade 6 (or the light variant's text for a shade), its hover the light variant's hover.
          const r = merged.variantColorResolver({ color: v, theme: merged, variant: "light" });
          const fg = v.includes(".") ? hexOf(r.color) : hexOf(`var(--mantine-color-${v}-6)`);
          pairs.push({ where: where(`color=${v}`), fg, bg: hexOf("var(--mantine-color-white)") }, { where: where(`color=${v}, hovered`), fg, bg: backgroundOf(r.hover) });
        }
        continue;
      }
      if (!color && !variant) continue;
      if (!(tag.name in DEFAULT_VARIANT)) {
        if (color) throw new Error(`${where("color")}: a component this test does not know; add its default variant to DEFAULT_VARIANT`);
        continue; // a variant of something that is not coloured (a table, a menu)
      }
      const colours = color ? valuesOf(color, text, isColourName) : [merged.primaryColor];
      if (colours.length === 0) throw unknown("color");
      const variants = variant ? valuesOf(variant, text, (s) => VARIANTS.has(s)) : [DEFAULT_VARIANT[tag.name]];
      if (variants.length === 0) throw unknown("variant");
      for (const v of colours) {
        for (const vr of variants) {
          const what = `color=${v} variant=${vr}`;
          const r = variantColors(v, vr);
          pairs.push({ where: where(what), fg: r.text, bg: r.background });
          if (INTERACTIVE.has(tag.name)) pairs.push({ where: where(`${what}, hovered`), fg: r.text, bg: r.hover });
          // An alert's message is the theme's text on its background, except a filled alert's (its variant text).
          if (tag.name === "Alert" && vr !== "filled") pairs.push({ where: where(`${what}, message`), fg: hexOf("var(--mantine-color-text)"), bg: r.background });
          if (vr === "filled") filledBackgrounds.push(r.background);
        }
      }
    }
    // White text belongs inside a filled element of the same file (the merged-record alert's link).
    for (const w of whiteText) {
      if (filledBackgrounds.length === 0) throw new Error(`${w}: white text with no filled element in this file to sit on`);
      for (const bg of filledBackgrounds) pairs.push({ where: w, fg: hexOf("var(--mantine-color-white)"), bg });
    }
  }
  return pairs;
}

describe("every colour pair the screens use", () => {
  const pairs = usedPairs();

  it("is found in the source: the scan sees the status badges, alerts, buttons and coloured text", () => {
    expect(pairs.length).toBeGreaterThan(100);
    const seen = (re) => pairs.some((p) => re.test(p.where));
    for (const re of [
      /RequestStatus\.jsx:\d+ <Badge color=yellow variant=light>/, // a status from the file's STATUS map
      /RequestStatus\.jsx:\d+ <Badge color=red variant=filled>/,
      /ApprovalPage\.jsx:\d+ <Button color=gray variant=filled>/, // COLOR[state.mode], the confirm button
      /ApprovalPage\.jsx:\d+ <Button color=red variant=light, hovered>/, // COLOR[mode] with its variant expression
      /ApprovalPage\.jsx:\d+ <Alert color=orange variant=light>/,
      /DuplicateReview\.jsx:\d+ <Badge color=orange variant=light>/, // STATE_LOOK[r.state].color
      /CatalogueDiff\.jsx:\d+ <Badge color=red variant=filled>/,
      /PatientSearchPage\.jsx:\d+ <Text c=orange\.8>/,
      /PatientBanner\.jsx:\d+ <Badge color=yellow variant=light>/,
      /PatientBanner\.jsx:\d+ <Anchor c=white>/,
      /UserMenu\.jsx:\d+ <Menu\.Item c=red\.9, hovered>/,
      /HomePage\.jsx:\d+ <ThemeIcon color=navy variant=light>/,
    ]) {
      expect(seen(re), String(re)).toBe(true);
    }
  });

  it("has text at least 4.5:1 on its background, resting and on hover", () => {
    const failing = pairs
      .map((p) => ({ ...p, ratio: contrast(p.fg, p.bg) }))
      .filter((p) => p.ratio < AA)
      .map((p) => `${p.where}: ${p.ratio.toFixed(2)}:1 (${p.fg} on ${p.bg})`);
    expect(failing).toEqual([]);
  });

  it("refuses what it cannot read, rather than skipping it", () => {
    const tags = jsxTags(`<Badge color={pick()} variant="light">x</Badge><Button leftSection={<Avatar color="navy" />} variant={v}>y</Button>`);
    expect(tags.map((t) => [t.name, Object.keys(t.props)])).toEqual([
      ["Badge", ["color", "variant"]],
      ["Button", ["leftSection", "variant"]],
      ["Avatar", ["color"]],
    ]);
    expect(valuesOf(tags[0].props.color, "", isColourName)).toEqual([]);
    expect(valuesOf({ expr: "LOOK[s].color" }, `const LOOK = { a: { color: "red" }, b: { color: "gray.7" } };`, isColourName)).toEqual(["red", "gray.7"]);
  });
});
