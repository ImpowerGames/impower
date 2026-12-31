import { mapChildren, readBuiltPattern, type PatternNode } from "../../src/grammarPattern.ts";

const ONE_CHARACTER = /^\[(?:\\([^\p{L}\p{N}])|([^\\]))\]$/u;

const literal = (character: string): PatternNode => ({
  type: "text",
  text: /^[^\p{L}\p{N}]$/u.test(character) ? `\\${character}` : character,
});

const simplest = (node: PatternNode): PatternNode => {
  const inner = mapChildren(node, simplest);
  switch (inner.type) {
    case "group":
      return inner.content;
    case "sequence": {
      const items = inner.items.flatMap((item) => (item.type === "sequence" ? item.items : [item]));
      return items.length === 1 ? items[0]! : { type: "sequence", items };
    }
    case "options":
      return { type: "options", options: inner.options.flatMap((option) => (option.type === "options" ? option.options : [option])) };
    case "class": {
      const [, escaped, plain] = ONE_CHARACTER.exec(inner.text) ?? [];
      const character = escaped ?? plain;
      return character === undefined ? inner : literal(character);
    }
    case "text":
      return "^$.".includes(inner.text) ? inner : literal(inner.text);
    default:
      return inner;
  }
};

export const patternForm = (pattern: string): string => {
  try {
    return JSON.stringify(simplest(readBuiltPattern(pattern)));
  } catch {
    return pattern;
  }
};
