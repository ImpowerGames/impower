import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { describe, expect, test } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import {
  collectStylePictures,
  readSelectorPath,
  selectorKeyRefusals,
  styleImageSightings,
  type SelectorPathOptions,
} from "../../src/compiler/syntax/styleSyntax";

const URI = "file:///main.sd";

const refusalsOf = (keys: readonly string[], options?: SelectorPathOptions) => {
  const headers = keys.map((key) => `(${key}) {\n`);
  const above = `define style.box {\n${headers.slice(0, -1).join("")}`;
  const text = `${above}${headers.at(-1)}image = "frame"\n${"}\n".repeat(keys.length + 1)}`;
  const documents = new SparkdownDocumentRegistry(["validations"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const keyNode = getStack<string>(documents.tree(URI)!, above.length + 1, 1).find(
    ({ name }) => name === "LuauDefineParenKeyText",
  )!;
  expect(text.slice(keyNode.from, keyNode.to)).toBe(keys.at(-1));
  return selectorKeyRefusals(keyNode, (from, to) => text.slice(from, to), options).map(({ kind }) => kind);
};

const nested = (keys: readonly string[]): Record<string, unknown> =>
  keys.reduceRight<Record<string, unknown>>((block, key) => ({ [key]: block }), { image: "frame" });

const picturesOf = (keys: readonly string[], options?: SelectorPathOptions) => ({
  pictures: Object.values(collectStylePictures({ box: nested(keys) }, undefined, options)).flat(),
  sightings: styleImageSightings("box", nested(keys), options).length > 0,
  path: readSelectorPath(keys, options) !== undefined,
});

const READ = { pictures: ["frame"], sightings: true, path: true };
const DROPPED = { pictures: [], sightings: false, path: false };

describe("one reading of a nested style key's ancestry (#3090)", () => {
  test("the project's breakpoints reach the refusal check and the style-image readers", () => {
    const keys = ["left", "@screen_size(sm), @screen_size(640px)"];
    const options = { breakpoints: { sm: 640 } };

    expect(refusalsOf(keys)).toEqual(["at-rule-list", "at-rule-list"]);
    expect(picturesOf(keys)).toEqual(DROPPED);

    expect(refusalsOf(keys, options)).toEqual([]);
    expect(picturesOf(keys, options)).toEqual(READ);
  });

  test("the color scheme reaches the refusal check and the style-image readers", () => {
    const keys = ["left", "@theme(dark), @hovered"];
    const options = { colorScheme: "media" } as const;

    expect(refusalsOf(keys)).toEqual([]);
    expect(picturesOf(keys)).toEqual(READ);

    expect(refusalsOf(keys, options)).toEqual(["at-rule-list"]);
    expect(picturesOf(keys, options)).toEqual(DROPPED);
  });

  test("a combinator in any enclosing key reaches the refusal check and the style-image readers", () => {
    expect(refusalsOf(["left", "@hovered", "@showing(hud)"])).toEqual([]);
    expect(picturesOf(["left", "@hovered", "@showing(hud)"])).toEqual(READ);

    expect(refusalsOf(["> left", "@hovered", "@showing(hud)"])).toEqual(["game-wide"]);
    expect(picturesOf(["> left", "@hovered", "@showing(hud)"])).toEqual(DROPPED);
  });
});
