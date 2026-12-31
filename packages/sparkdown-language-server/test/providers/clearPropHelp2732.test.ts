import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { accept, completeAt } from "./braceCompletionHarness";

let version = 0;

const hoverAt = async (text: string, needle: string) => {
  const uri = `file:///clear${++version}.sd`;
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

describe("#clear in the editor (I-2732)", () => {
  test.each([
    "portrait #|",
    "portrait #cl|",
    "portrait #| { image }",
    "portrait.left #gap=4 #cl| { image }",
  ])("completion offers clear after # on a layout element: %s", (head) => {
    const source = `replace layout main {\n  playfield {\n    ${head}\n  }\n}\n`;
    const item = completeAt(source, undefined, "#").find((i) => i.label === "clear");
    expect(item).toBeDefined();
    const result = accept(source, item!);
    expect(result.text).toBe(source.replace(/#\w*\|/, "#clear"));
  });

  test.each(["component card", "layout desk"])("completion and hover offer clear in a %s", async (head) => {
    const source = `${head} {\n  portrait #|\n}\n`;
    expect(completeAt(source, undefined, "#").map((i) => i.label)).toContain("clear");
    const hover = await hoverAt(source.replace("#|", "#clear={flag} { image }"), "clear");
    expect(hover?.marked).toBe("#clear");
    expect(hover?.value).toContain("lasts as long as the line that put it there");
  });

  test("completion does not offer clear after # outside a layout and a component", () => {
    const source = "override style.card {\n  portrait #|\n}\n";
    expect(completeAt(source, undefined, "#").map((i) => i.label)).not.toContain("clear");
  });

  test("hover over #clear describes when the element empties", async () => {
    const source = "replace layout main {\n  playfield {\n    portrait #clear { image }\n  }\n}\n";
    const hover = await hoverAt(source, "clear");
    expect(hover?.marked).toBe("#clear");
    expect(hover?.value).toContain("lasts as long as the line that put it there");
    expect(hover?.value).toContain("Without `#clear`");
  });

  test.each([
    ["an element", "portrait #clear={flag} { image }", "`true` empties the content at that line"],
    ["an element, in quotes", 'portrait #clear="{flag}" { image }', "`true` empties the content at that line"],
    ["an element with a prop after it", "portrait #clear={flag} #gap=4 { image }", "`true` empties the content at that line"],
    ["an element, over several lines", "portrait #clear={\n      flag}\n { image }", "`true` empties the content at that line"],
    ["a stream", "stream #clear={flag} { template { text } }", "`true` empties the stream"],
  ])("hover over a live #clear on %s describes the value it takes (I-3762)", async (_place, head, sentence) => {
    const source = `store flag = true\nreplace layout main {\n  playfield {\n    ${head}\n  }\n}\n`;
    const hover = await hoverAt(source, "clear");
    expect(hover?.marked).toBe("#clear");
    expect(hover?.value).toContain(sentence);
    expect((await hoverAt(source, "flag}"))?.value ?? "").not.toContain(sentence);
  });

  test("hover over another prop is not the #clear description", async () => {
    const source = "replace layout main {\n  playfield {\n    portrait #gap=4 { image }\n  }\n}\n";
    const hover = await hoverAt(source, "gap");
    expect(hover?.value ?? "").not.toContain("lasts as long as the line");
  });
});
