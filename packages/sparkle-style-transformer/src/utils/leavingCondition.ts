export const LEAVING_ATTRIBUTE = "data-leaving";

export const REMOVED = "removed";

const LEAVING = `[${LEAVING_ATTRIBUTE}]`;

const COMBINATOR = /[\s>+~|]/;

const LEGACY_PSEUDO_ELEMENT = /^:(?:before|after|first-line|first-letter)(?![\w-])/i;

export const pseudoElementAt = (selector: string): number => {
  let depth = 0;
  let quote = "";
  let found = -1;
  for (let i = 0; i < selector.length; i++) {
    const char = selector[i]!;
    if (char === "\\") {
      i++;
    } else if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "(" || char === "[") {
      depth++;
    } else if (char === ")" || char === "]") {
      depth--;
    } else if (depth === 0 && COMBINATOR.test(char)) {
      found = -1;
    } else if (depth === 0 && found < 0 && char === ":") {
      if (selector[i + 1] === ":" || LEGACY_PSEUDO_ELEMENT.test(selector.slice(i))) {
        found = i;
      }
    }
  }
  return found;
};

const limited = (selector: string, limit: string): string => {
  const at = pseudoElementAt(selector);
  return at < 0 ? selector + limit : selector.slice(0, at) + limit + selector.slice(at);
};

export const underCondition = (selector: string, root: string): string =>
  [
    `:where(${root}:not(${LEAVING})) ${limited(selector, `:where(:not(${LEAVING}, ${LEAVING} *))`)}`,
    limited(selector, `:where(${LEAVING}${root}, ${LEAVING}${root} *)`),
  ].join(", ");
