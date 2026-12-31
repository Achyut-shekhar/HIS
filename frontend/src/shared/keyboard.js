// Keyboard flow for data-entry forms: Enter moves to the next field, as on
// the paper-form-style screens front-office staff are used to. Buttons are
// never a stop (Enter on a button would press it), nor are disabled fields,
// hidden inputs, or fields marked data-enter-skip (a checkbox with its own
// shortcut, for example). A radio group is one stop: its checked radio, or
// its first radio when none is checked.

const NOT_FIELDS = new Set(["button", "submit", "reset", "image", "hidden"]);

/**
 * A form control as nextFocusIndex sees it. `el` is a DOM element from
 * form.elements.
 */
export function describeControl(el) {
  return {
    tag: String(el.tagName ?? "").toUpperCase(),
    type: String(el.type ?? "").toLowerCase(),
    name: el.name ?? "",
    checked: Boolean(el.checked),
    disabled: Boolean(el.disabled) || Boolean(el.closest?.("fieldset:disabled")),
    skip: el.dataset?.enterSkip !== undefined,
  };
}

function isField(f) {
  if (f.disabled || f.skip) return false;
  if (f.tag === "SELECT" || f.tag === "TEXTAREA") return true;
  return f.tag === "INPUT" && !NOT_FIELDS.has(f.type);
}

/** The radio of `f`'s group that takes focus: the checked one, else the first. */
function groupStop(fields, f) {
  const group = fields.map((g, i) => [g, i]).filter(([g]) => g.tag === "INPUT" && g.type === "radio" && g.name === f.name && isField(g));
  const checked = group.find(([g]) => g.checked);
  return (checked ?? group[0])?.[1] ?? -1;
}

/**
 * The index of the field after `current` in `fields` (descriptors from
 * describeControl, in form order), or -1 when there is none.
 */
export function nextFocusIndex(fields, current) {
  const from = fields[current];
  for (let i = current + 1; i < fields.length; i++) {
    const f = fields[i];
    if (!isField(f)) continue;
    if (f.type === "radio") {
      if (from && from.type === "radio" && from.name === f.name && f.name !== "") continue; // same group: one stop
      if (f.name !== "" && groupStop(fields, f) !== i) continue;
    }
    return i;
  }
  return -1;
}

/** Moves focus from `current` to the next field of its form. Returns whether it moved. */
export function focusNextField(current) {
  const form = current?.form;
  if (!form) return false;
  const elements = Array.from(form.elements);
  const i = nextFocusIndex(elements.map(describeControl), elements.indexOf(current));
  if (i < 0) return false;
  elements[i].focus();
  return true;
}

/**
 * For a form's onKeyDown: a plain Enter on a field moves to the next field
 * instead of submitting. Returns true when it handled the key.
 */
export function enterMovesToNextField(event) {
  if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  const target = event.target;
  if (!target?.form || !isField(describeControl(target)) || target.tagName === "TEXTAREA") return false;
  event.preventDefault();
  focusNextField(target);
  return true;
}

/** Focuses a form's field by name (the first radio of a group). Returns whether it found one. */
export function focusField(form, name) {
  const item = form?.elements?.namedItem?.(name);
  const el = item && typeof item.focus !== "function" && item.length ? item[0] : item;
  if (!el || typeof el.focus !== "function") return false;
  el.focus();
  return true;
}
