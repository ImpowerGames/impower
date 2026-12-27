import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject, complete } from "./completionHarness";

const SCREEN_STORY = `screen menu {
  slot
}

layout settings in menu {
  text "Settings"
}

layout aside {
  aside #clear { text }
}

scene start
  [[open menu to settings]]
  @aside: Hello.
end
`;

const STORY = `layout menu {
  slot { settings }
}

layout settings {
  text "Settings"
}

layout aside {
  aside #clear { text }
}

scene start
  [[open menu to settings]]
  @aside: Hello.
end
`;

const wordsOf = (item: { labelDetails?: { description?: string }; documentation?: unknown }) => {
  const documentation = item.documentation as { value?: string } | string | undefined;
  return `${item.labelDetails?.description ?? ""} ${typeof documentation === "string" ? documentation : (documentation?.value ?? "")}`;
};

const NAMES_A_PIECE = /\b(?:a|the|open|no|any|only one|different|other|\w+'s) views?\b|^view\b|\[\[\w+ VIEW\]\]|`view /;

const completed = (source: string) => {
  const program = compileProject(source.replace("@0", ""));
  return complete(source, { program }).items;
};

let version = 0;

const hoverAt = async (text: string, word: string) => {
  const uri = `file:///layoutWording${++version}.sd`;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    compileProject(text),
    undefined,
    document.positionAt(text.indexOf(word) + 1),
  );
  return (hover?.contents as { value: string } | undefined)?.value;
};

describe("the language server calls a piece of interface a layout (I-3860)", { timeout: 60_000 }, () => {
  it("offers layouts and screens after `[[open `, each with its own word", () => {
    const items = completed(SCREEN_STORY.replace("[[open menu to settings]]", "[[open @0]]"));
    const detail = (label: string) => items.find((item) => item.label === label)?.labelDetails?.description;
    expect(detail("settings")).toBe("layout");
    expect(detail("textbox")).toBe("layout");
    expect(detail("menu")).toBe("screen");
  });

  it("names the layout that declares a write target", () => {
    const item = completed(STORY.replace("@aside: Hello.", "(write asi@0")).find(({ label }) => label === "aside");
    expect(wordsOf(item!)).toContain("layout aside");
    expect(wordsOf(item!)).toContain("Layout element `aside`, declared in `layout aside`.");
  });

  it("offers neither block's word as a kind of define", () => {
    const labels = completed(`define @0\n\n${STORY}`).map(({ label }) => label);
    expect(labels).toContain("style");
    expect(labels).not.toContain("layout");
    expect(labels).not.toContain("screen");
    expect(labels).not.toContain("view");
  });

  it.each([
    ["a layout", 'layout hud as d@0 {\n  text "Hi"\n}', { settings: "layout", aside: "layout", dialogue: "layout" }, ["hud", "menu", "card"]],
    ["a layout in a screen", 'layout hud in menu as s@0 {\n  text "Hi"\n}', { settings: "layout" }, ["hud", "menu", "card"]],
    ["a component", 'component chip as c@0 {\n  text "Hi"\n}', { card: "component" }, ["chip", "settings", "menu"]],
  ])("offers what %s can extend after `as`, and no type", (_label, declaration, offered, refused) => {
    const items = completed(`${declaration}\n\ncomponent card {\n  text "Hi"\n}\n\n${SCREEN_STORY}`);
    const details = new Map(items.map((item) => [item.label, item.labelDetails?.description]));
    for (const [name, detail] of Object.entries(offered)) expect(details.get(name), name).toBe(detail);
    for (const name of [...refused, "layout", "view", "screen", "component", "style"]) expect([...details.keys()]).not.toContain(name);
  });

  it("offers neither block's word after the `as` of a define with no kind", () => {
    const labels = completed(`define foo as s@0 {\n}\n\n${STORY}`).map(({ label }) => label);
    expect(labels).toContain("style");
    for (const word of ["layout", "screen", "component", "view"]) expect(labels).not.toContain(word);
  });

  it.each([
    ["the verbs after `[[`", STORY.replace("[[open menu to settings]]", "[[@0]]")],
    ["an element of a layout", STORY.replace("  aside #clear", "  @0\n  aside #clear")],
    ["an element of a screen", STORY.replace("  slot", "  @0\n  slot")],
    ["a prop", STORY.replace("aside #clear", "aside #@0")],
    ["a name in `@showing`", `define style.box {\n  (@showing(@0)) {\n    opacity = 1\n  }\n}\n\n${STORY}`],
    ["a block at the top level", `s@0\n\n${STORY}`],
  ])("completion of %s calls no piece a view", (_label, source) => {
    const items = completed(source);
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(wordsOf(item).trim(), item.label).not.toMatch(NAMES_A_PIECE);
  });

  it.each([
    ["open", "Shows the layout on screen"],
    ["close", "Takes the layout off screen"],
    ["open", "shows `settings` inside `menu`, closing the other layouts open there."],
    ["clear", "Removes every entry from the layout's streams"],
  ])("completion describes `%s` by what it does to a layout", (verb, prose) => {
    const items = completed(STORY.replace("[[open menu to settings]]", "[[@0]]"));
    expect(wordsOf(items.find(({ label }) => label === verb)!)).toContain(prose);
  });

  it("completion of `slot` in a screen says where the open layout goes", () => {
    const items = completed(SCREEN_STORY.replace("  slot", "  s@0"));
    expect(wordsOf(items.find(({ label }) => label === "slot")!)).toContain("where the open layout goes");
  });

  it.each([
    ["a layout named after a kind of text", "layout heading {\n  text\n}\n", "heading", "goes to every open layout that holds an element named"],
    ["when such a layout closes", "layout heading {\n  text\n}\n", "heading", "when the next line goes to a different layout"],
    ["the choices layout", "layout choices {\n  choice\n}\n", "choices", "stays in its own layout"],
    [
      "`[data-variant=…]`",
      "define style.box {\n  ([data-variant=send]) { opacity = 1 }\n}\n",
      "data-variant",
      "In a layout, `#variant=send` limits an element",
    ],
    [
      "`[data-speaker=…]`",
      "define style.box {\n  ([data-speaker=BUN]) { opacity = 1 }\n}\n",
      "data-speaker",
      "In a layout, `#speaker=BUN` limits an element",
    ],
    [
      "`(write …)`",
      STORY.replace("@aside: Hello.", "(write aside Hello.)"),
      "write",
      "into the layout element named `TARGET`",
    ],
    [
      "`(erase …)`",
      STORY.replace("@aside: Hello.", "(erase aside)"),
      "erase",
      "empties the layout element named `TARGET`",
    ],
    [
      "a bare parenthetical",
      "scene start\n  A man (age 18) looks up.\nend\n",
      "age",
      "No layout declares `parenthetical`",
    ],
    [
      "`@initial`",
      "define style.box {\n  (@initial) { opacity = 0 }\n}\n",
      "initial",
      "when its layout opens with no `using` clause",
    ],
    [
      "`@showing`",
      "define style.box {\n  (@showing(textbox)) { opacity = 1 }\n}\n",
      "showing",
      "applies while a layout or an element named `name` is on screen: a layout while it is open",
    ],
    [
      "a cue's variant",
      'define character.BUNNY {\n  name = "Bunny"\n}\n\nscene start\n  BUNNY [shout]: Hi.\nend\n',
      "shout",
      "a layout's `#variant=name` element takes only lines with that label",
    ],
    [
      "`#variant`",
      "layout phone {\n  dialogue #variant=send {\n    text\n  }\n}\n",
      "variant=",
      "unless a layout you opened already holds that line, and closes at the first line that belongs in a different layout",
    ],
    [
      "`stream`",
      "layout phone {\n  stream {\n    template.dialogue { text }\n  }\n}\n",
      "stream",
      "The entries stay until `[[clear LAYOUT]]` or `[[close LAYOUT]]`",
    ],
    [
      "`#from`",
      "layout phone {\n  stream {\n    template.dialogue #from=reply { text }\n  }\n}\n",
      "from=",
      "The element is the first in the layout that carries the word",
    ],
    [
      "`fallbacks.text`",
      'define config.interpreter {\n  fallbacks = { text = "parenthetical" }\n}\n',
      "text =",
      "When any layout declares an element with this name, bare `(text)` writes to that element",
    ],
    [
      "`fallbacks.text_cue`",
      'define config.interpreter {\n  fallbacks = { text_cue = "speakerparen" }\n}\n',
      "text_cue",
      "When any layout declares an element with this name, the cue parenthetical writes to that element",
    ],
  ])("hover on %s uses the word", async (_label, text, word, prose) => {
    expect(await hoverAt(text, word)).toContain(prose);
  });

  it("completion of a custom property names the layout that sets it", () => {
    const items = completed(`layout card {\n  column #__gutter=20px {\n    text #__@0\n  }\n}\n\n${STORY}`);
    expect(wordsOf(items.find(({ label }) => label === "__gutter")!)).toContain("layout `card`");
  });

  it.each([
    ["screen", SCREEN_STORY, "`layout settings in menu { … }` puts a layout in the `menu` screen"],
    ["open", STORY, "Shows the layout on screen"],
    ["aside", STORY, "goes to every open layout that holds an element named"],
  ])("hover on `%s` calls it a layout", async (word, story, prose) => {
    const value = await hoverAt(story, word);
    expect(value).toContain(prose);
    expect(value).not.toMatch(NAMES_A_PIECE);
  });
});
