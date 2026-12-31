import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { accept, completeAt } from "./braceCompletionHarness";
import { propOnCastTemplate, propOutsideStreamTemplate } from "@impower/sparkdown/src/compiler/syntax";
import { messageText } from "@impower/sparkdown/test/reportText";

let version = 0;

const hoverAt = async (text: string, needle: string) => {
  const uri = `file:///from${++version}.sd`;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    undefined,
    undefined,
    document.positionAt(text.indexOf(needle) + 1),
  );
  if (!hover) {
    return null;
  }
  return {
    value: (hover.contents as { value: string }).value,
    marked: document.getText(hover.range),
  };
};

const phone = (head: string) =>
  `layout phone {\n  handset {\n    stream.thread {\n      template.bubble.incoming #kind=dialogue { text }\n      ${head}\n    }\n    compose {\n      content.draft #kind=dialogue #clear { text }\n    }\n  }\n}\n`;

const compiled = (source: string) => {
  const uri = "file:///main.sd";
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri, type: "script", name: "main", ext: "sd", text: source.replace("|", ""), version: 1, languageId: "sparkdown" },
    ] as never,
  });
  return compiler.compile({ textDocument: { uri } }).program;
};

const labels = (source: string, trigger?: string) => completeAt(source, undefined, trigger).map((i) => i.label);

describe("`#from` in the editor (I-3197)", () => {
  test.each(["template.bubble.outgoing #kind=dialogue #|", "template.bubble.outgoing #kind=dialogue #fr| { text }"])(
    "`from` is offered after # on a template inside a stream: %s",
    (head) => {
      const source = phone(head);
      const item = completeAt(source, undefined, "#").find((i) => i.label === "from");
      expect(item).toBeDefined();
      expect(accept(source, item!).text).toBe(source.replace(/#\w*\|/, "#from"));
    },
  );

  test.each([
    ["an element in a layout", "layout phone {\n  strip #|\n}\n"],
    ["a template inside a cast", "replace layout main {\n  cast {\n    template.actor #| { portrait { image } }\n  }\n}\n"],
  ])("`from` is not offered on %s", (_, source) => {
    expect(labels(source, "#")).not.toContain("from");
  });

  test("the names and classes written in the layout are offered after `#from=`", () => {
    const source = phone("template.bubble.outgoing #kind=dialogue #from=| { text }");
    const found = completeAt(source, compiled(source)).map((i) => i.label);
    expect(found).toEqual(expect.arrayContaining(["handset", "stream", "thread", "bubble", "incoming", "compose", "content", "draft"]));
    expect(found).not.toContain("outgoing");
    expect(found).not.toContain("template");
  }, 60_000);

  test("a typed prefix narrows the names and the accepted one replaces the word", () => {
    const source = phone("template.bubble.outgoing #kind=dialogue #from=dr| { text }");
    const items = completeAt(source, compiled(source));
    expect(items.map((i) => i.label)).toEqual(["draft"]);
    expect(accept(source, items[0]!).text).toBe(source.replace("#from=dr|", "#from=draft"));
  }, 60_000);

  test("the names are offered from the program compiled before `#from=` was typed", () => {
    const before = phone("template.bubble.outgoing #kind=dialogue { text }");
    const source = phone("template.bubble.outgoing #kind=dialogue #from=| { text }");
    const found = completeAt(source, compiled(before)).map((i) => i.label);
    expect(found).toEqual(expect.arrayContaining(["content", "draft"]));
  }, 60_000);

  test("with no compiled program the names written in the layout's text are offered", () => {
    const found = labels(phone("template.bubble.outgoing #kind=dialogue #from=| { text }"));
    expect(found).toEqual(expect.arrayContaining(["handset", "stream", "thread", "bubble", "incoming", "compose", "content", "draft"]));
    expect(found).not.toContain("outgoing");
    expect(found).not.toContain("template");
  });

  const backlog = (value: string) =>
    `replace layout main {\n  backlog {\n    stream.history {\n      template #kind=dialogue #add=after #from=${value} { text }\n    }\n  }\n  box {\n    content #kind=dialogue { text }\n  }\n}\n`;

  test.each([
    ["with the compiled program", true],
    ["with no compiled program", false],
  ])("an element written like the template's own head is still offered %s", (_, withProgram) => {
    const source = backlog("|");
    const found = completeAt(source, withProgram ? compiled(source) : undefined).map((i) => i.label);
    expect(found).toEqual(expect.arrayContaining(["backlog", "stream", "history", "box", "content"]));
    expect(found).not.toContain("template");
  }, 60_000);

  test("hover over `#from` on a cast template says it has no effect there", async () => {
    const hover = await hoverAt("replace layout main {\n  cast {\n    template.actor #from=stage { portrait { image } }\n  }\n  playfield { }\n}\n", "from=");
    expect(hover?.value).toBe(
      messageText(propOnCastTemplate("from").message),
    );
  });

  test("hover over `#from` on a stream template describes the prop", async () => {
    const hover = await hoverAt(phone("template.bubble.outgoing #kind=dialogue #from=draft { text }"), "from=");
    expect(hover?.marked).toBe("#from=draft");
    expect(hover?.value).toContain("starts level with the element `NAME` names");
  });

  test("hover over `#from` on an element that is not a stream template says where it applies", async () => {
    const hover = await hoverAt("layout phone {\n  strip #from=strip { text }\n}\n", "from=");
    expect(hover?.value).toBe(messageText(propOutsideStreamTemplate("from").message));
  });
});
