import { describe, expect, test } from "vitest";
import grammar from "../../language/sparkdown.language-grammar.json";
import { TEXT_COMMAND_CONTENT } from "../../language/sparkdown.text-command";
import { isWritableAssetName } from "../../src/attributes/assetReference";
import { hasUnreadTagSyntax, readStoryTag } from "../../src/display/storyTags";
import { parseSource } from "./grammarSnapshot";

const nodeTexts = (source: string, name: string) => {
  const texts: string[] = [];
  parseSource(source).iterate({
    enter: (node) => {
      if (node.name === name) texts.push(source.slice(node.from, node.to));
    },
  });
  return texts;
};

const scene = (line: string) => `scene main\n  ${line}\nend\n`;

const variables = grammar.variables as unknown as Record<string, string[]>;

const CLAUSE_WORDS = [
  ...new Set([...variables["IMAGE_CLAUSE_KEYWORDS"]!, ...variables["AUDIO_CLAUSE_KEYWORDS"]!]),
];

describe("the code reads the grammar patterns it compiles itself (#4064)", () => {
  test.each(["bg", "_bg", "BG_2", "night-sky", "café", "夜空", "bg@2x", "bg@2x@dark", "overture", "nonesuch", "over_a"])(
    "%s is a name both the code and an image command read",
    (name) => {
      expect(isWritableAssetName(name)).toBe(true);
      expect(nodeTexts(scene(`[[show backdrop ${name}]]`), "AssetCommandFileName")).toEqual([name]);
    },
  );

  test.each(["", "2bg", "-bg", "bg-", "bg@", "@bg", "bg.png", "night sky", "bg:tint", "bg+sky"])(
    "%j is not a name",
    (name) => {
      expect(isWritableAssetName(name)).toBe(false);
      expect(nodeTexts(scene(`[[show backdrop ${name}]]`), "AssetCommandFileName")).not.toEqual([name]);
    },
  );

  test("the word for no asset is not a name", () => {
    expect(isWritableAssetName("none")).toBe(false);
    expect(nodeTexts(scene("[[show backdrop none]]"), "AssetCommandKeywordNone")).toEqual(["none"]);
  });

  test("every word that starts a clause is not a name", () => {
    expect(CLAUSE_WORDS.length).toBeGreaterThan(0);
    expect(CLAUSE_WORDS.filter(isWritableAssetName)).toEqual([]);
  });

  test.each([
    { content: "wavy", name: "wavy" },
    { content: "/wavy", name: "/wavy" },
    { content: "!", name: "!" },
    { content: "speed=2", name: "speed", argument: "2" },
    { content: "speed = 2 ", name: "speed", argument: "2" },
    { content: "color=", name: "color", argument: "" },
    { content: "color=a=b", name: "color", argument: "a=b" },
    { content: "color=dark red", name: "color", argument: "dark red" },
    { content: "speed 2", name: "speed", words: "2" },
    { content: "speed fast now", name: "speed", words: "fast now" },
  ])("<$content> is read by the code as the tree reads it", ({ content, name, argument, words }) => {
    const groups = new RegExp(TEXT_COMMAND_CONTENT).exec(content);
    expect(groups?.length).toBe(8);
    expect(groups?.[2]).toBe(name);
    expect(groups?.[4]).toBe(argument === undefined ? undefined : "=");
    expect(groups?.[6]?.trim()).toBe(argument);
    expect(groups?.[7]).toBe(words);

    const closes = name.startsWith("/");
    const tag = readStoryTag(content);
    expect(tag).toMatchObject({ name: closes ? name.slice(1) : name, known: true, closes });
    expect(tag.argument).toBe(argument);
    expect(hasUnreadTagSyntax(content)).toBe(words !== undefined);

    const line = scene(`A <${content}>word.`);
    expect(nodeTexts(line, "TextCommandControl")).toEqual([name, ...(words?.split(" ") ?? [])]);
    expect(nodeTexts(line, "TextCommandArguments").map((text) => text.trim())).toEqual(
      argument ? [argument] : [],
    );
  });
});
