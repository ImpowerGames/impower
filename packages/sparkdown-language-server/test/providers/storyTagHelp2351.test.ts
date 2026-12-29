// @vitest-environment node
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import * as storyTags from "@impower/sparkdown/src/display/storyTags";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { complete } from "./completionHarness";

const { DELIVERY_TAGS, EFFECT_TAGS, LOOK_TAGS } = storyTags;

const ALL_TAGS = [...LOOK_TAGS, ...DELIVERY_TAGS, ...EFFECT_TAGS];

const helpOf = (tag: string) => {
  const help = storyTags.STORY_TAG_HELP?.[tag];
  expect(help?.does, `the description of <${tag}>`).toBeTruthy();
  return help!;
};

const LINES: [where: string, wrap: (text: string) => string][] = [
  ["an action line", (text) => `scene start\n  ${text}\nend\n`],
  ["a dialogue line", (text) => `scene start\n  ALICE: ${text}\nend\n`],
  ["a dialogue block", (text) => `scene start\n  ALICE:\n    ${text}\nend\n`],
  ["a choice", (text) => `scene start\n  choose\n    * ${text}\n  end\nend\n`],
  ["a choice's brackets", (text) => `scene start\n  choose\n    * Go [${text}]\n  end\nend\n`],
  ["a story-text literal", (text) => "local line = @`" + text + "`\n"],
  ["a one-line alternator's option", (text) => `scene start\n  queue\n    | cycle | ${text} | Bye end\n  end\nend\n`],
  ["a glued alternator's option", (text) => `scene start\n  Hello <> cycle | ${text} | bye <> there.\nend\n`],
];

let version = 0;

const hoverIn = async (text: string, needle: string, delta = 1) => {
  const uri = `file:///tag${++version}.sd`;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const index = text.indexOf(needle);
  if (index < 0) throw new Error(`needle not found: ${needle}`);
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    undefined,
    undefined,
    document.positionAt(index + delta),
  );
  return hover
    ? { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) }
    : null;
};

describe("the shared tag help (I-2351)", () => {
  it("describes every tag in the shared lists and no other", () => {
    for (const tag of ALL_TAGS) helpOf(tag);
    expect(Object.keys(storyTags.STORY_TAG_HELP).sort()).toEqual([...ALL_TAGS].sort());
  });
});

describe("story tag hover (I-2351)", () => {
  for (const [where, wrap] of LINES) {
    it(`describes every known tag in ${where}`, async () => {
      for (const tag of ALL_TAGS) {
        const { does, argument } = helpOf(tag);
        const written = argument ? `<${tag}=1>` : `<${tag}>`;
        const hover = await hoverIn(wrap(`Say ${written}word now`), written);
        expect(hover?.marked, written).toBe(written);
        expect(hover?.value, written).toContain(does);
        if (argument) {
          expect(hover?.value, written).toContain(`<${tag}=${argument.form}>`);
          expect(hover?.value, written).toContain(argument.takes);
        }
      }
    });

    it(`gives an unknown tag no hover of its own in ${where}`, async () => {
      for (const written of ["<b2>", "<speed:2>"]) {
        const hover = await hoverIn(wrap(`Say ${written}word now`), written);
        expect(hover?.marked, written).not.toBe(written);
      }
    });
  }

  it("says what a closing tag ends, or that it does nothing", async () => {
    const bold = await hoverIn("Say <b>word</b> now", "</b>", 2);
    expect(bold?.marked).toBe("</b>");
    expect(bold?.value).toContain("`</b>` ends `<b>`");
    expect(bold?.value).toContain("Shows the text in bold.");
    const speed = await hoverIn("Say <speed=2>word</speed> now", "</speed>", 2);
    expect(speed?.value).toContain("`</speed>` ends `<speed>`.");
    const wait = await hoverIn("Say <wait=2>word</wait> now", "</wait>", 2);
    expect(wait?.value).toContain("`</wait>` does nothing");
  });

  it("names the tag that styling marks are short for", async () => {
    const cases = [
      ["Say **word** now", "**", "`<b=2>text</b>`"],
      ["Say /word/ now", "/", "`<i=1>text</i>`"],
      ["Say _word_ now", "_", "`<u=1>text</u>`"],
      ["Say -word- now", "-", "`<s>text</s>`"],
      ["Say ^word^ now", "^", "`<align=center>text</align>`"],
      ["Say ~~word~~ now", "~~", "`<wavy=1>text</wavy>`"],
      ["Say ::word:: now", "::", "`<shaky=1>text</shaky>`"],
    ] as const;
    for (const [line, mark, tag] of cases) {
      for (const text of [`scene start\n  ${line}\nend\n`, `scene start\n  choose\n    * ${line}\n  end\nend\n`]) {
        for (const needle of [`${mark}word`, `${mark} now`]) {
          const hover = await hoverIn(text, needle, 0);
          expect(hover?.marked, `${line} at ${needle}`).toBe(mark);
          expect(hover?.value, `${line} at ${needle}`).toContain(tag);
        }
      }
    }
    expect(await hoverIn("scene start\n  Say *word now\nend\n", "*", 0)).toBeNull();
    expect(await hoverIn("scene start\n  Say *word* now\nend\n", "word", 1)).toBeNull();
  });

  it("gives no tag hover inside a Luau string or raw text", async () => {
    expect(await hoverIn('scene start\n  Say {"<b>x</b>"} now\nend\n', "<b>")).toBeNull();
    expect(await hoverIn("scene start\n  Say `<b>x</b>` now\nend\n", "<b>")).toBeNull();
    expect(await hoverIn('local line = @`Say {"<b>x</b>"} now`\n', "<b>")).toBeNull();
    expect(await hoverIn("local line = `Say <b>x</b> now`\n", "<b>")).toBeNull();
  });
});

describe("story tag completion (I-2351)", () => {
  const newTextOf = (source: string, label: string) =>
    complete(source).items.find((item) => item.label === label)?.textEdit?.newText;

  for (const [where, wrap] of LINES) {
    it(`offers every tag after < in ${where}`, () => {
      const { items, labels } = complete(wrap("Say <@0"), { trigger: "<" });
      expect(labels).toEqual(expect.arrayContaining(ALL_TAGS));
      expect(new Set(labels).size).toBe(labels.length);
      for (const tag of ALL_TAGS) {
        const documentation = items.find((item) => item.label === tag)?.documentation;
        expect((documentation as { value: string }).value, tag).toContain(helpOf(tag).does);
      }
    });
  }

  it("inserts the = form of a tag that needs an argument, and only once", () => {
    const line = (text: string) => `scene start\n  Say ${text}\nend\n`;
    expect(newTextOf(line("<@0"), "speed")).toBe("speed=");
    expect(newTextOf(line("<@0"), "b")).toBe("b");
    expect(newTextOf(line("<@0"), "nobr")).toBe("nobr");
    expect(newTextOf(line("<sp@0=2>word"), "speed")).toBe("speed");
  });

  it("keeps completing through a hyphen, and replaces what is typed", () => {
    const item = complete("scene start\n  Say <font-@0\nend\n", { trigger: "-" }).items.find(
      ({ label }) => label === "font-weight",
    );
    expect(item?.textEdit).toEqual({
      range: { start: { line: 1, character: 7 }, end: { line: 1, character: 12 } },
      newText: "font-weight=",
    });
  });

  it("offers only the tags that start with a slash after </", () => {
    const closing = ALL_TAGS.filter((tag) => helpOf(tag).closes && !helpOf(tag).closedBy).map((tag) => `/${tag}`);
    expect(closing).toEqual(expect.arrayContaining(["/pitch", "/speed", "/b", "/wavy"]));
    for (const typed of ["</@0", "</pi@0"]) {
      const { labels } = complete(`scene start\n  Say <!>word${typed}\nend\n`);
      expect([...labels].sort(), typed).toEqual(["/!", ...closing].sort());
    }
  });

  it("offers no tag in a Luau region, a comment, a cue or raw text", () => {
    const sources = [
      "function check(a, b)\n  return a <@0 b\nend\n",
      "scene start\n  Say {a <@0 b}\nend\n",
      'scene start\n  Say {"<@0"}\nend\n',
      "scene start\n  // note <@0\nend\n",
      "scene start\n  ALICE [<@0]: Hi.\nend\n",
      "scene start\n  Say `<@0b>` now\nend\n",
      "local line = `Say <@0`\n",
      "local line = @`Say {a <@0 b}`\n",
      "scene start\n  queue\n    | cycle | Hi {a <@0 b} | Bye end\n  end\nend\n",
      "scene start\n  choose\n    * Say `<@0b>` now\n  end\nend\n",
    ];
    for (const source of sources) {
      const { labels } = complete(source, { trigger: "<" });
      expect(labels.filter((label) => ["speed", "font-weight", "smallcaps", "wavy"].includes(label)), source).toEqual([]);
    }
  });
});
