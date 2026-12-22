import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject, complete } from "./completionHarness";

const STORY = `screen menu {
  slot
}

view settings in menu {
  text "Settings"
}

view aside {
  aside #clear { text }
}

scene start
  [[open settings]]
  @aside: Hello.
end
`;

const wordsOf = (item: { labelDetails?: { description?: string }; documentation?: unknown }) => {
  const documentation = item.documentation as { value?: string } | string | undefined;
  return `${item.labelDetails?.description ?? ""} ${typeof documentation === "string" ? documentation : (documentation?.value ?? "")}`;
};

const NAMES_A_PIECE = /\b(?:a|the|open|no|any|only one|different|other|\w+'s) layouts?\b|^layout\b|\[\[\w+ LAYOUT\]\]|`layout /;

const completed = (source: string) => {
  const program = compileProject(source.replace("@0", ""));
  return complete(source, { program }).items;
};

let version = 0;

const hoverAt = async (text: string, word: string) => {
  const uri = `file:///viewWording${++version}.sd`;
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

describe("the language server calls a piece of interface a view (I-3770)", { timeout: 60_000 }, () => {
  it("offers views and screens after `[[open `, each with its own word", () => {
    const items = completed(STORY.replace("[[open settings]]", "[[open @0]]"));
    const detail = (label: string) => items.find((item) => item.label === label)?.labelDetails?.description;
    expect(detail("settings")).toBe("view");
    expect(detail("dialogue")).toBe("view");
    expect(detail("menu")).toBe("screen");
  });

  it("names the view that declares a write target", () => {
    const item = completed(STORY.replace("@aside: Hello.", "(write asi@0")).find(({ label }) => label === "aside");
    expect(wordsOf(item!)).toContain("view aside");
    expect(wordsOf(item!)).toContain("View element `aside`, declared in `view aside`.");
  });

  it("offers neither block's word as a kind of define", () => {
    const labels = completed(`define @0\n\n${STORY}`).map(({ label }) => label);
    expect(labels).toContain("style");
    expect(labels).not.toContain("layout");
    expect(labels).not.toContain("screen");
    expect(labels).not.toContain("view");
  });

  it.each([
    ["a view", 'view hud as d@0 {\n  text "Hi"\n}', { settings: "view", aside: "view", dialogue: "view" }, ["hud", "menu", "card"]],
    ["a view in a screen", 'view hud in menu as s@0 {\n  text "Hi"\n}', { settings: "view" }, ["hud", "menu", "card"]],
    ["a component", 'component chip as c@0 {\n  text "Hi"\n}', { card: "component" }, ["chip", "settings", "menu"]],
  ])("offers what %s can extend after `as`, and no type", (_label, declaration, offered, refused) => {
    const items = completed(`${declaration}\n\ncomponent card {\n  text "Hi"\n}\n\n${STORY}`);
    const details = new Map(items.map((item) => [item.label, item.labelDetails?.description]));
    for (const [name, detail] of Object.entries(offered)) expect(details.get(name), name).toBe(detail);
    for (const name of [...refused, "layout", "screen", "component", "style"]) expect([...details.keys()]).not.toContain(name);
  });

  it("offers neither block's word after the `as` of a define with no kind", () => {
    const labels = completed(`define foo as s@0 {\n}\n\n${STORY}`).map(({ label }) => label);
    expect(labels).toContain("style");
    for (const word of ["layout", "screen", "component", "view"]) expect(labels).not.toContain(word);
  });

  it.each([
    ["the verbs after `[[`", STORY.replace("[[open settings]]", "[[@0]]")],
    ["an element of a view", STORY.replace("  aside #clear", "  @0\n  aside #clear")],
    ["an element of a screen", STORY.replace("  slot", "  @0\n  slot")],
    ["a prop", STORY.replace("aside #clear", "aside #@0")],
    ["a name in `@showing`", `define style.box {\n  (@showing(@0)) {\n    opacity = 1\n  }\n}\n\n${STORY}`],
    ["a block at the top level", `s@0\n\n${STORY}`],
  ])("completion of %s calls no piece a layout", (_label, source) => {
    const items = completed(source);
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(wordsOf(item).trim(), item.label).not.toMatch(NAMES_A_PIECE);
  });

  it.each([
    ["open", "Shows the view on screen"],
    ["close", "Takes the view off screen"],
    ["navigate", "Switches the screen to the view after `to`, closing the other views open in that screen."],
    ["clear", "Removes every entry from the view's streams"],
  ])("completion describes `%s` by what it does to a view", (verb, prose) => {
    const items = completed(STORY.replace("[[open settings]]", "[[@0]]"));
    expect(wordsOf(items.find(({ label }) => label === verb)!)).toContain(prose);
  });

  it("completion of `slot` in a screen says where the open view goes", () => {
    const items = completed(STORY.replace("  slot", "  s@0"));
    expect(wordsOf(items.find(({ label }) => label === "slot")!)).toContain("where the open view goes");
  });

  it.each([
    ["a view named after a kind of text", "view heading {\n  text\n}\n", "heading", "goes to every open view that does"],
    ["when such a view closes", "view heading {\n  text\n}\n", "heading", "when the next line belongs in a different view"],
    ["the choices view", "view choices {\n  choice\n}\n", "choices", "stays in its own view"],
    [
      "`[data-variant=…]`",
      "define style.box {\n  ([data-variant=send]) { opacity = 1 }\n}\n",
      "data-variant",
      "In a view, `#variant=send` limits an element",
    ],
    [
      "`[data-speaker=…]`",
      "define style.box {\n  ([data-speaker=BUN]) { opacity = 1 }\n}\n",
      "data-speaker",
      "In a view, `#speaker=BUN` limits an element",
    ],
    [
      "`(write …)`",
      STORY.replace("@aside: Hello.", "(write aside Hello.)"),
      "write",
      "into the view element named `TARGET`",
    ],
    [
      "`(erase …)`",
      STORY.replace("@aside: Hello.", "(erase aside)"),
      "erase",
      "empties the view element named `TARGET`",
    ],
    [
      "a bare parenthetical",
      "scene start\n  A man (age 18) looks up.\nend\n",
      "age",
      "No view declares `parenthetical`",
    ],
    [
      "`define stream`",
      "define stream.texts {\n}\n\nview texts {\n  text\n}\n",
      "stream",
      "sets the streams in the view of that name",
    ],
  ])("hover on %s uses the word", async (_label, text, word, prose) => {
    expect(await hoverAt(text, word)).toContain(prose);
  });

  it.each([
    ["screen", "`view settings in menu { … }` puts a view in the `menu` screen"],
    ["open", "Shows the view on screen"],
    ["aside", "goes to every open view that does"],
  ])("hover on `%s` calls it a view", async (word, prose) => {
    const value = await hoverAt(STORY, word);
    expect(value).toContain(prose);
    expect(value).not.toMatch(NAMES_A_PIECE);
  });
});
