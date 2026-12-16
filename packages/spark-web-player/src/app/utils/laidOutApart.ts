const REACHES_ACROSS = /:has\(|\[text\b|:empty[^,{}]*[+~]/;

const sheets = new WeakMap<Element, { text: string; reaches: boolean }>();

export const reachesAcross = (root: Element): boolean =>
  Array.from(root.querySelectorAll("style")).some((sheet) => {
    const text = sheet.textContent ?? "";
    let known = sheets.get(sheet);
    if (known?.text !== text) {
      known = { text, reaches: REACHES_ACROSS.test(text) };
      sheets.set(sheet, known);
    }
    return known.reaches;
  });

export const laidOutApart = (parts: Iterable<Element>, pictures: readonly Element[], root: Element): boolean => {
  const view = root.ownerDocument.defaultView;
  if (!view) {
    return false;
  }
  const apart = new Set<Element>();
  for (const part of parts) {
    for (let at: Element | null = part; ; at = at.parentElement) {
      if (!at || at === root || pictures.some((picture) => at!.contains(picture))) {
        return false;
      }
      if (apart.has(at)) {
        break;
      }
      apart.add(at);
      const style = view.getComputedStyle(at);
      if ((style.getPropertyValue("anchor-name") || "none") !== "none") {
        return false;
      }
      if (style.position === "absolute" || style.position === "fixed") {
        break;
      }
    }
  }
  if (apart.size === 0) {
    return true;
  }
  const holders = new Set<Element>();
  for (const picture of pictures) {
    for (let at = picture.parentElement; at && !holders.has(at); at = at === root ? null : at.parentElement) {
      holders.add(at);
      const { overflowX, overflowY } = view.getComputedStyle(at);
      if (overflowX === "auto" || overflowY === "auto") {
        return false;
      }
    }
  }
  return true;
};
