import { buildSVGAttributeVocabulary } from "@impower/sparkdown/src/attributes";
import { describe, expect, test } from "vitest";
import { accept, bracesBalanced, completeAt, insideBraces } from "./braceCompletionHarness";

const BUNNY = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="eyelash-left eyes.open default" id="la"/>
<g data-name="eyelash-left eyes.closed" id="lc"/>
<g data-name="creases" id="cr"/>
<g data-name="end" id="en"/>
</svg>`;

const program = {
  context: {
    morph: { $default: {} },
    image: {
      bunny: {
        $type: "image",
        $name: "bunny",
        uri: "file:///bunny.svg",
        attribute_vocabulary: buildSVGAttributeVocabulary(BUNNY),
      },
    },
  },
} as any;

const layers = (line: string) => `define morph.blink {\n  layers {\n    ${line}\n  }\n}\n`;

const acceptLabel = (line: string, label: string) => {
  const source = layers(line);
  const item = completeAt(source, program).find((i) => i.label === label);
  expect(item, `${label} offered`).toBeDefined();
  const { text, cursor } = accept(source, item!);
  expect(bracesBalanced(text), text).toBe(true);
  expect(insideBraces(text, cursor), text).toBe(true);
  return { text, before: text.slice(0, cursor) };
};

describe("layer labels complete in define-form morph layers (I-3572)", () => {
  test("a hyphenated label is inserted in parentheses", () => {
    const { text, before } = acceptLabel("|", "eyelash-left");
    expect(text).toBe(layers("(eyelash-left) {  }"));
    expect(before.endsWith("(eyelash-left) { ")).toBe(true);
  });

  test("a partly typed hyphenated label is replaced by the parenthesised form", () => {
    expect(acceptLabel("eye|", "eyelash-left").text).toBe(layers("(eyelash-left) {  }"));
  });

  test("an already typed opening parenthesis is kept once", () => {
    expect(acceptLabel("(eye|", "eyelash-left").text).toBe(layers("(eyelash-left) {  }"));
  });

  test("an already typed pair of parentheses is kept once", () => {
    expect(acceptLabel("(eye|)", "eyelash-left").text).toBe(layers("(eyelash-left) {  }"));
  });

  test("a Luau reserved word label is inserted in parentheses", () => {
    expect(acceptLabel("|", "end").text).toBe(layers("(end) {  }"));
  });

  test("a plain identifier label is inserted unchanged", () => {
    expect(acceptLabel("|", "creases").text).toBe(layers("creases {  }"));
  });
});
