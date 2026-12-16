const REACHES_ACROSS = /:has\(|\[text\b|:empty.*(?:\+|~(?!=))/;

const sheets = new WeakMap<Element, { text: string; reaches: boolean }>();

const ruleReaches = (rules: CSSRuleList, outer: string): boolean =>
  Array.from(rules).some((rule) => {
    const { selectorText, cssRules } = rule as CSSStyleRule;
    const selector = `${outer} ${selectorText ?? ""}`;
    return REACHES_ACROSS.test(selector) || (!!cssRules && ruleReaches(cssRules, selector));
  });

const sheetReaches = (sheet: HTMLStyleElement, text: string): boolean =>
  text.includes("anchor-name") || !sheet.sheet || ruleReaches(sheet.sheet.cssRules, "");

export const reachesAcross = (root: Element): boolean =>
  root.querySelector('[style*="anchor-name"]') !== null ||
  Array.from(root.querySelectorAll("style")).some((sheet) => {
    const text = sheet.textContent ?? "";
    let known = sheets.get(sheet);
    if (known?.text !== text) {
      known = { text, reaches: sheetReaches(sheet, text) };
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
      const { position } = view.getComputedStyle(at);
      if (position === "absolute" || position === "fixed") {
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
