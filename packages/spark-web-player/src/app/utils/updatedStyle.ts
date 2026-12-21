import { getCssPropertyNames } from "../../../../sparkle-style-transformer/src/utils/getCssPropertyNames";

type Style = Record<string, unknown> | null | undefined;

type Updated = Element & { __sdUpdatedStyle?: Set<string> };

export function noteUpdatedStyle(el: Updated, style: Style): void {
  for (const key of Object.keys(style ?? {})) {
    (el.__sdUpdatedStyle ??= new Set()).add(key);
  }
}

export function copyUpdatedStyle(from: Updated, to: Updated): void {
  if (from.__sdUpdatedStyle) {
    to.__sdUpdatedStyle = new Set(from.__sdUpdatedStyle);
  }
}

export function showsUpdatedStyle(el: HTMLElement & Updated, created: Style): boolean {
  return [...(el.__sdUpdatedStyle ?? [])].some(
    (key) =>
      (created && key in created) ||
      getCssPropertyNames(key).some((name) => el.style.getPropertyValue(name) !== ""),
  );
}

export function undoUpdatedStyle(
  el: HTMLElement & Updated,
  created: Style,
  updateStyle: (el: HTMLElement, style: Style) => void,
): void {
  const updated = el.__sdUpdatedStyle;
  if (!updated) {
    return;
  }
  delete el.__sdUpdatedStyle;
  updateStyle(el, Object.fromEntries([...updated].map((key) => [key, null])));
  updateStyle(el, created);
}
