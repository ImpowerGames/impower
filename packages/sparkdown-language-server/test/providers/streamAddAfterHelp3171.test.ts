import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { describe, expect, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { accept, completeAt } from "./braceCompletionHarness";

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
  test.each([
    "template.dialogue.bubble #|",
    "template.dialogue.bubble #ad|",
    "template.dialogue.bubble #variant=send #| { text }",
  ])("`add` is offered after # on a template inside a stream: %s", (head) => {
    const source = inStream(head);
    const item = completeAt(source, undefined, "#").find((i) => i.label === "add");
    expect(item).toBeDefined();
    expect(accept(source, item!).text).toBe(source.replace(/#\w*\|/, "#add"));
  });

  test.each([
    ["an element in a layout", "layout phone {\n  strip #|\n}\n"],
    ["an element inside a stream template", inStream("template.bubble { dialogue #| { text } }")],
    ["a template inside a cast", "layout main {\n  cast {\n    template.actor #| { portrait { image } }\n  }\n}\n"],
    ["a template outside a stream", "layout main {\n  template.bubble #|\n}\n"],
  ])("`add` is not offered on %s", (_, source) => {
    const found = labels(source, "#");
    expect(found).not.toContain("add");
  });

  test.each(["template.dialogue.bubble #add=|", "template.dialogue.bubble #add=af| { text }"])(
    "`after` is offered after `#add=`: %s",
    (head) => {
      const source = inStream(head);
      const items = completeAt(source, undefined);
      expect(items.map((i) => i.label)).toEqual(["after"]);
      expect(accept(source, items[0]!).text).toBe(source.replace(/#add=\w*\|/, "#add=after"));
    },
  );

  test("hover over `#add` on a stream template describes the prop", async () => {
    const hover = await hoverAt(inStream("template.dialogue.bubble #add=after { text }"), "add=");
    expect(hover?.marked).toBe("#add=after");
    expect(hover?.value).toContain("adds its entry when its line ends instead of when it starts");
    expect(hover?.value).toContain("Without `#add`, the entry is added when its line starts.");
  });

  test("hover over `#add` on a cast template says where it applies", async () => {
    const hover = await hoverAt(
      "layout main {\n  cast {\n    template.actor #add=after { portrait { image } }\n  }\n}\n",
      "add=",
    );
    expect(hover?.value).toBe(
      "`#add` only applies to a `template` inside a stream, so it has no effect on a cast's `template`.",
    );
  });
});
