import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { CONTENT_ELEMENT_DESCRIPTION, KIND_PROP_DOCUMENTATION } from "../../src/utils/providers/contentHelp";
import { getHover } from "../../src/utils/providers/getHover";
import { compileProject, complete } from "./completionHarness";

const URI = "file:///proj/main.sd";

const PROJECT = `layout note {
  content { text }
}

layout phone {
  content #kind=memo { text }
}

component said {
  content { text }
}

component panel {
  row { slot }
}
`;

const completing = (source: string, options: { trigger?: string } = {}) => {
  const text = PROJECT + source;
  return complete(text, { program: compileProject(text.replaceAll(/@\d/g, "")), ...options });
};

const BUILT_IN = ["action", "dialogue", "heading", "title", "transitional"];

const hoverAt = async (text: string, needle: string, compiled = compileProject(text)) => {
  const documents = new SparkdownDocumentRegistry(["references", "declarations"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(URI)!;
  const hover = await getHover(
    document,
    documents.tree(URI),
    documents.annotations(URI),
    compiled,
    undefined,
    document.positionAt(text.indexOf(needle) + 1),
  );
  return hover
    ? { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) }
    : null;
};

describe("completion for `content` and `#kind` (I-3604)", { timeout: 60_000 }, () => {
  test.each([
    ["a layout", "layout log {\n  con@0\n}\n"],
    ["an element in a layout", "layout log {\n  frame {\n    @0\n  }\n}\n"],
    ["a stream's template", "layout log {\n  stream {\n    template #kind=dialogue { con@0 }\n  }\n}\n"],
    ["a component", "component shown {\n  con@0\n}\n"],
  ])("offers `content` in %s", (_place, source) => {
    const [item, ...more] = completing(source).items.filter(({ label }) => label === "content");
    expect(more).toEqual([]);
    expect(item!.insertText).toBe("content {\n\ttext\n}");
    expect((item!.documentation as { value: string }).value).toBe(CONTENT_ELEMENT_DESCRIPTION);
  });

  test("does not offer `content` in a style or in the story", () => {
    for (const source of ["define style.phone {\n  con@0\n}\n", "scene start\n  con@0\nend\n"]) {
      expect(completing(source).labels, source).not.toContain("content");
    }
  });

  test.each([
    ["on a content", "layout log {\n  content #kind=@0\n}\n", ["log"]],
    ["on a content, as `=` is typed", "layout log {\n  content #kind=@0\n}\n", ["log"], "="],
    ["in quotes", 'layout log {\n  content #kind="@0"\n}\n', ["log"]],
    ["on a line that continues it", "layout log {\n  content\n    #kind=@0\n}\n", ["log"]],
    ["on a template", "layout log {\n  stream {\n    template.bubble #kind=@0 { text }\n  }\n}\n", []],
    ["on a cast's template", "layout log {\n  cast {\n    template.actor #kind=@0 { content { text } }\n  }\n}\n", []],
    ["on a component made of a content", "layout log {\n  said #kind=@0\n}\n", ["log"]],
    ["in a component", "component shown {\n  content #kind=@0\n}\n", []],
    ["in a style's selector", "define style.log {\n  (>> content) {\n    (#kind=@0) { opacity = 1 }\n  }\n}\n", []],
  ])("offers the kinds after `#kind=` %s", (_place, source, ownLayout, trigger?: string) => {
    const { labels } = completing(source, trigger ? { trigger } : {});
    expect([...labels].sort()).toEqual([...BUILT_IN, "memo", "note", ...ownLayout].sort());
  });

  test("offers a kind that a line is written to before any layout takes it, and keeps what follows the cursor", () => {
    const source = "layout log {\n  content #kind=le@0tter { text }\n}\n\nscene start\n  @letter: Dear.\n  @speakername: Me.\nend\n";
    const { items } = completing(source);
    expect(items.map(({ label }) => label)).toEqual(["letter"]);
    const line = PROJECT.split("\n").length;
    expect(items[0]!.textEdit).toMatchObject({
      newText: "letter",
      range: { start: { line, character: 16 }, end: { line, character: 22 } },
    });
  });

  test("never offers the half-typed word itself, and still offers it once another place names it", () => {
    const labels = (source: string) => [...completing(source).labels].sort();
    expect(labels("layout log {\n  content #kind=d@0 { text }\n}\n")).toEqual(["dialogue"]);
    expect(labels('layout log {\n  content #kind="d@0" { text }\n}\n')).toEqual(["dialogue"]);
    expect(labels("layout log {\n  stream {\n    template #kind=m@0 { text }\n  }\n}\n")).toEqual(["memo"]);
    expect(labels("layout log {\n  content #kind=me@0 { text }\n  content #kind=me { text }\n}\n")).toEqual(["me", "memo"]);
    expect(labels("layout log {\n  content #kind=my-n@0 { text }\n  content #kind=my-note { text }\n}\n")).toEqual(["my-note"]);
  });

  test("offers `kind` as a prop only where it has an effect", () => {
    const offers = (source: string) => completing(source).labels.includes("kind");
    expect(offers("layout log {\n  content #ki@0\n}\n")).toBe(true);
    expect(offers("layout log {\n  said #ki@0\n}\n")).toBe(true);
    expect(offers("layout log {\n  stream {\n    template #ki@0 { text }\n  }\n}\n")).toBe(true);
    expect(offers("layout log {\n  cast {\n    template #ki@0 { content { text } }\n  }\n}\n")).toBe(true);
    expect(offers("layout log {\n  frame #ki@0\n}\n")).toBe(false);
    expect(offers("layout log {\n  panel #ki@0\n}\n")).toBe(false);
  });

  test("offers the kinds that content takes in `@showing`, also where a component's use names one", () => {
    const { labels } = completing("layout shelf {\n  said #kind=parcel\n}\n\ndefine style.log {\n  (@showing(@0)) { opacity = 1 }\n}\n");
    expect(labels).toEqual(expect.arrayContaining(["note", "memo", "parcel"]));
  });

  test("offers the kinds that content takes as the target of `write`", () => {
    const { labels } = completing("scene start\n  Hi. (write @0)\nend\n");
    expect(labels).toEqual(expect.arrayContaining(["note", "memo", "dialogue"]));
    expect(labels).not.toContain("content");
  });
});

describe("hover for `content` and `#kind` (I-3604)", { timeout: 60_000 }, () => {
  const SOURCE = `layout phone {
  content #kind=dialogue { text }
}

define style.phone {
  (>> content) { (#kind=dialogue) { opacity = 1 } }
}
`;

  test("describes the element and the prop", async () => {
    expect(await hoverAt(SOURCE, "content #kind")).toEqual({ value: CONTENT_ELEMENT_DESCRIPTION, marked: "content" });
    expect(await hoverAt(SOURCE, "#kind=dialogue")).toEqual({ value: KIND_PROP_DOCUMENTATION, marked: "#kind=dialogue" });
  });

  test("says what the prop's selector picks", async () => {
    const hover = await hoverAt(SOURCE, "(#kind=dialogue)");
    expect(hover?.value).toContain("take `dialogue` lines");
    expect(hover?.value).toContain("does not select it");
  });

  test("describes a layout by the kind its content takes", async () => {
    const note = await hoverAt("layout note {\n  paper { content { text } }\n}\n", "note {");
    expect(note?.value).toContain("A line written with `@note:` goes to every open layout");
    expect(note?.value).toContain("that holds a `content` for it or an element named `note`");
    expect(await hoverAt("layout phone {\n  content #kind=dialogue { text }\n}\n", "phone {")).toBeNull();
  });

  test("describes a layout and a content limited to a variant", async () => {
    const source = "layout duel {\n  content #kind=dialogue #variant=left { text }\n}\n";
    for (const needle of ["duel {", "#variant=left"]) {
      const hover = await hoverAt(source, needle);
      expect(hover?.value, needle).toContain("`duel`");
      expect(hover?.value, needle).toContain("The built-in text box gives way to it");
    }
    const kindless = await hoverAt("layout note {\n  content #variant=left { text }\n}\n", "#variant=left");
    expect(kindless?.value).toContain("`note` opens by itself for a `left` line written to `note`");
  });
});
