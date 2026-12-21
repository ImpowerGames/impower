type Style = Record<string, unknown> | null | undefined;

type Updated = HTMLElement & { __sdUpdatedStyle?: Set<string> };

type UpdateStyle = (el: HTMLElement, style: Style) => void;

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

export function undoUpdatedStyle(el: Updated, created: Style, updateStyle: UpdateStyle): void {
  const updated = el.__sdUpdatedStyle;
  if (!updated) {
    return;
  }
  delete el.__sdUpdatedStyle;
  updateStyle(el, Object.fromEntries([...updated].map((key) => [key, null])));
  updateStyle(el, created);
}

export function showsUpdatedStyle(el: Updated, created: Style, updateStyle: UpdateStyle): boolean {
  if (!el.__sdUpdatedStyle) {
    return false;
  }
  const undone: Updated = el.ownerDocument.createElement("div");
  undone.style.cssText = el.style.cssText;
  copyUpdatedStyle(el, undone);
  undoUpdatedStyle(undone, created, updateStyle);
  return undone.style.cssText !== el.style.cssText;
}
