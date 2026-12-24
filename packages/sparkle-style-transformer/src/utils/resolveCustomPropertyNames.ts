import { tokenize, TokenType } from "@csstools/css-tokenizer";
import { applyEdits, type SourceEdit } from "./cssSyntax.js";
import { getCssPropertyName } from "./getCssPropertyName.js";
import { escapeCssIdentifier } from "./themeVariableName.js";

const CUSTOM_PROPERTY_PREFIX = "__";

export const resolveCustomPropertyNames = (css: string): string => {
  if (!css.includes(CUSTOM_PROPERTY_PREFIX)) {
    return css;
  }
  const edits: SourceEdit[] = [];
  const tokens = tokenize({ css });
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (
      token[0] !== TokenType.Function ||
      (token[4] as { value: string }).value.toLowerCase() !== "var"
    ) {
      continue;
    }
    let next = i + 1;
    while (
      tokens[next]?.[0] === TokenType.Whitespace ||
      tokens[next]?.[0] === TokenType.Comment
    ) {
      next += 1;
    }
    const name = tokens[next];
    if (
      name?.[0] === TokenType.Ident &&
      (name[4] as { value: string }).value.startsWith(CUSTOM_PROPERTY_PREFIX)
    ) {
      edits.push({
        start: name[2],
        end: name[3] + 1,
        text: escapeCssIdentifier(
          getCssPropertyName((name[4] as { value: string }).value),
        ),
      });
    }
  }
  return applyEdits(css, edits);
};
