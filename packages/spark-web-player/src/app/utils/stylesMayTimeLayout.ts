const MAY_NAME_LAYOUT = /\blayout\b|var\(|\binherit\b|\brevert\b|\brevert-layer\b/;

export const mayNameLayout = (style: CSSStyleDeclaration): boolean =>
  MAY_NAME_LAYOUT.test(style.getPropertyValue("transition-property")) ||
  MAY_NAME_LAYOUT.test(style.getPropertyValue("transition"));

const rulesMayTime = (rules: CSSRuleList | undefined): boolean => {
  for (const rule of Array.from(rules ?? [])) {
    const styled = rule as CSSRule & { style?: CSSStyleDeclaration; cssRules?: CSSRuleList };
    if ((styled.style && mayNameLayout(styled.style)) || rulesMayTime(styled.cssRules)) {
      return true;
    }
  }
  return false;
};

export const stylesMayTimeLayout = (doc: Document, known: WeakMap<CSSStyleSheet, boolean>): boolean => {
  for (const style of Array.from(doc.querySelectorAll("style"))) {
    const sheet = (style as HTMLStyleElement).sheet;
    if (!sheet) {
      continue;
    }
    let timed = known.get(sheet);
    if (timed === undefined) {
      timed = rulesMayTime(sheet.cssRules);
      known.set(sheet, timed);
    }
    if (timed) {
      return true;
    }
  }
  return false;
};
