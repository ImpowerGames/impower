import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { accept, completeAt } from "./braceCompletionHarness";
import { propOnCastTemplate, propOutsideStreamTemplate } from "@impower/sparkdown/src/compiler/syntax";
import { messageText } from "@impower/sparkdown/test/reportText";

let version = 0;

const hoverAt = async (text: string, needle: string) => {
  const uri = `file:///add${++version}.sd`;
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

const inStream = (head: string) => `layout phone {\n  thread {\n    stream {\n      ${head}\n    }\n  }\n}\n`;

const labels = (source: string, trigger?: string) => completeAt(source, undefined, trigger).map((i) => i.label);

describe("`#add` in the editor (I-3171)", () => {
  test("hovering `#add` on a line that continues a stream's template describes it as on the template's own line (I-580)", async () => {
    const own = await hoverAt(inStream("template.bubble #kind=dialogue #add=after { text }"), "#add");
    const continued = await hoverAt(inStream("template.bubble #kind=dialogue\n        #add=after { text }"), "#add");
    expect(own?.value).toContain("adds its entry when its line ends");
    expect(continued).toEqual(own);
  });

  test.each([
    "template.bubble #kind=dialogue #|",
    "template.bubble #kind=dialogue #ad|",
    "template.bubble #kind=dialogue #variant=send #| { text }",
  ])("`add` is offered after # on a template inside a stream: %s", (head) => {
    const source = inStream(head);
    const item = completeAt(source, undefined, "#").find((i) => i.label === "add");
    expect(item).toBeDefined();
    expect(accept(source, item!).text).toBe(source.replace(/#\w*\|/, "#add"));
  });

  test.each([
    ["an element in a layout", "layout phone {\n  strip #|\n}\n"],
    ["an element inside a stream template", inStream("template.bubble { content #kind=dialogue #| { text } }")],
    ["a template inside a cast", "replace layout main {\n  cast {\n    template.actor #| { portrait { image } }\n  }\n}\n"],
    ["a template outside a stream", "replace layout main {\n  template.bubble #|\n}\n"],
  ])("`add` is not offered on %s", (_, source) => {
    const found = labels(source, "#");
    expect(found).not.toContain("add");
  });

  test.each(["template.bubble #kind=dialogue #add=|", "template.bubble #kind=dialogue #add=af| { text }"])(
    "`after` is offered after `#add=`: %s",
    (head) => {
      const source = inStream(head);
      const items = completeAt(source, undefined);
      expect(items.map((i) => i.label)).toEqual(["after"]);
      expect(accept(source, items[0]!).text).toBe(source.replace(/#add=\w*\|/, "#add=after"));
    },
  );

  test("hover over `#add` on a stream template describes the prop", async () => {
    const hover = await hoverAt(inStream("template.bubble #kind=dialogue #add=after { text }"), "add=");
    expect(hover?.marked).toBe("#add=after");
    expect(hover?.value).toContain("adds its entry when its line ends instead of when it starts");
    expect(hover?.value).toContain("Without `#add`, the entry is added when its line starts.");
  });

  test.each([
    ["the `=`", "=after"],
    ["`after`", "fter {"],
  ])("hover over %s of `#add=after` describes the prop", async (_, needle) => {
    const hover = await hoverAt(inStream("template.bubble #kind=dialogue #add=after { text }"), needle);
    expect(hover?.marked).toBe("#add=after");
    expect(hover?.value).toContain("adds its entry when its line ends instead of when it starts");
  });

  const inComponent = (head: string) => `component thread {\n  stream {\n    ${head}\n  }\n}\n`;

  test("`add` is offered and described on a template inside a component's stream", async () => {
    const source = inComponent("template.bubble #kind=dialogue #|");
    expect(labels(source, "#")).toContain("add");
    const hover = await hoverAt(inComponent("template.bubble #kind=dialogue #add=after { text }"), "add=");
    expect(hover?.value).toContain("adds its entry when its line ends instead of when it starts");
  });

  test.each([
    ["template.bubble #kind=dialogue #add = af|", "template.bubble #kind=dialogue #add = after"],
    ['template.bubble #kind=dialogue #add="|', 'template.bubble #kind=dialogue #add="after'],
  ])("`after` is offered in %s", (head, expected) => {
    const source = inStream(head);
    const items = completeAt(source, undefined);
    expect(items.map((i) => i.label)).toEqual(["after"]);
    expect(accept(source, items[0]!).text).toBe(inStream(expected));
  });

  test("`after` is not offered for `#add=` typed inside a string", () => {
    const found = labels(inStream('template.bubble #kind=dialogue #tooltip="#add=|'));
    expect(found).not.toContain("after");
  });

  test("hover over `#add` on an element that is not a stream template says where it applies", async () => {
    const hover = await hoverAt("layout phone {\n  strip #add=after { text }\n}\n", "add=");
    expect(hover?.value).toBe(messageText(propOutsideStreamTemplate("add").message));
  });

  test("hover over `#add` on a stream template in a component describes the prop", async () => {
    const hover = await hoverAt("component chat_view {\n  stream {\n    template #kind=dialogue #add=after { text }\n  }\n}\n", "add=");
    expect(hover?.value).toContain("adds its entry when its line ends instead of when it starts");
  });

  test("hover over `#add` on a cast template says where it applies", async () => {
    const hover = await hoverAt(
      "replace layout main {\n  cast {\n    template.actor #add=after { portrait { image } }\n  }\n}\n",
      "add=",
    );
    expect(hover?.value).toBe(
      messageText(propOnCastTemplate("add").message),
    );
  });
});
