import { splitSelectorTopLevel } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";

const MAY_NAME_LAYOUT = /\blayout\b|var\(|\binherit\b|\brevert\b|\brevert-layer\b/;

const COMBINATOR = /[\s>+~]/;

const subjectOf = (selector: string): string =>
  splitSelectorTopLevel(selector.trim(), (c) => COMBINATOR.test(c))
    .filter((part) => part.trim())
    .pop()
    ?.trim() ?? "";

const stripConditions = (compound: string): string =>
  compound
    .replace(/\[[^\]]*\]/g, "")
    .replace(/:{1,2}[\w-]+(?:\((?:[^()]|\([^()]*\))*\))?/g, "");

const subjectMayMatch = (selector: string, samples: Element[], parent: boolean): boolean => {
  const subject = subjectOf(selector);
  if (/::|:(?:before|after|first-line|first-letter)\b/.test(subject)) {
    return false;
  }
  const stripped = stripConditions(subject).trim();
  if (stripped === "&") {
    return parent;
  }
  const kept = stripped.replace(/&/g, "") || "*";
  return samples.some((sample) => {
    try {
      return sample.matches(kept);
    } catch {
      return true;
    }
  });
};

export const mayNameLayout = (style: CSSStyleDeclaration): boolean =>
  MAY_NAME_LAYOUT.test(style.getPropertyValue("transition-property")) ||
  MAY_NAME_LAYOUT.test(style.getPropertyValue("transition"));

const rulesTime = (rules: CSSRuleList | undefined, samples: Element[], parent: boolean): boolean => {
  for (const rule of Array.from(rules ?? [])) {
    const styled = rule as CSSRule & {
      selectorText?: string;
      style?: CSSStyleDeclaration;
      cssRules?: CSSRuleList;
    };
    if (styled.selectorText != null && styled.style) {
      const matches = splitSelectorTopLevel(styled.selectorText, (c) => c === ",").some((selector) =>
        subjectMayMatch(selector, samples, parent),
      );
      if (matches && mayNameLayout(styled.style)) {
        return true;
      }
      if (rulesTime(styled.cssRules, samples, matches)) {
        return true;
      }
    } else if (styled.style && parent && mayNameLayout(styled.style)) {
      return true;
    } else if (rulesTime(styled.cssRules, samples, parent)) {
      return true;
    }
  }
  return false;
};

export const stylesTimeElements = (
  doc: Document,
  samples: Element[],
  known: WeakMap<CSSStyleSheet, boolean>,
): boolean => {
  for (const style of Array.from(doc.querySelectorAll("style"))) {
    const sheet = (style as HTMLStyleElement).sheet;
    if (!sheet) {
      continue;
    }
    let timed = known.get(sheet);
    if (timed === undefined) {
      timed = rulesTime(sheet.cssRules, samples, false);
      known.set(sheet, timed);
    }
    if (timed) {
      return true;
    }
  }
  return false;
};
