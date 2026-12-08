const NAMES_LAYOUT = /\blayout\b/;

const splitTopLevel = (text: string, at: (ch: string) => boolean): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let part = "";
  for (const ch of text) {
    if (quote) {
      part += ch;
      if (ch === quote) {
        quote = "";
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(" || ch === "[") {
      depth += 1;
    } else if (ch === ")" || ch === "]") {
      depth -= 1;
    } else if (depth === 0 && at(ch)) {
      parts.push(part);
      part = "";
      continue;
    }
    part += ch;
  }
  parts.push(part);
  return parts;
};

const subjectOf = (selector: string): string =>
  splitTopLevel(selector.trim(), (ch) => /[\s>+~]/.test(ch))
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
  if (subject.includes("&")) {
    return parent;
  }
  const kept = stripConditions(subject).trim() || "*";
  return samples.some((sample) => {
    try {
      return sample.matches(kept);
    } catch {
      return true;
    }
  });
};

const namesLayout = (style: CSSStyleDeclaration): boolean =>
  NAMES_LAYOUT.test(style.getPropertyValue("transition-property")) ||
  NAMES_LAYOUT.test(style.getPropertyValue("transition"));

const rulesTime = (rules: CSSRuleList | undefined, samples: Element[], parent: boolean): boolean => {
  for (const rule of Array.from(rules ?? [])) {
    const styled = rule as CSSRule & {
      selectorText?: string;
      style?: CSSStyleDeclaration;
      cssRules?: CSSRuleList;
    };
    if (styled.selectorText != null && styled.style) {
      const matches = splitTopLevel(styled.selectorText, (ch) => ch === ",").some((selector) =>
        subjectMayMatch(selector, samples, parent),
      );
      if (matches && namesLayout(styled.style)) {
        return true;
      }
      if (rulesTime(styled.cssRules, samples, matches)) {
        return true;
      }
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
