// @vitest-environment node
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { type CompletionItem } from "vscode-languageserver";
import { getHover } from "../../src/utils/providers/getHover";
import { complete } from "./completionHarness";

const MAIN = "file:///proj/main.sd";

const GUIDE =
  "[Nested selectors, breakpoints & states](https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/StyleProps.md#nested-selectors-breakpoints--states)";

const COMBINATORS = [">", ">>", "+"];

const styled = (body: string) => `define style.incoming {
  color = "white"
${body}
}

scene start
  Hello.
end
`;

const completeIn = (body: string, trigger?: string) => complete(styled(body), { trigger });

const accepted = (body: string, item: CompletionItem) => {
  const text = styled(body).replace("@1", "");
  const edit = item.textEdit as {
    range: { start: { line: number; character: number }; end: { line: number; character: number } };
    newText: string;
  };
  const lines = text.split("\n");
  const at = (p: { line: number; character: number }) =>
    lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
  return text.slice(0, at(edit.range.start)) + edit.newText.replace(/\$\d/g, "") + text.slice(at(edit.range.end));
};

describe("completing a combinator at the start of a style's nested selector (#3347)", () => {
  it.each([
    ["  (>@1", ">"],
    ["  (>@1)", ">"],
    ["  (>>@1", ">"],
    ["  (+@1", "+"],
    ["  (+@1)", "+"],
    ["  >@1", ">"],
    ["  >>@1", ">"],
    ["  +@1", "+"],
    ["  (@hide) { opacity = 0 }\n  >@1", ">"],
    ["  >@1\n  opacity = 1", ">"],
    ["  (@hovered) {\n    (>@1\n  }", ">"],
    ["  (>@1", undefined],
  ])("offers every documented combinator in %j", (body, trigger) => {
    const { items, labels } = completeIn(body, trigger);
    expect(labels).toEqual(COMBINATORS);
    for (const item of items) {
      expect(item.documentation).toMatchObject({ value: expect.stringContaining(GUIDE) });
    }
  });

  it.each([
    ["  (>@1", ">", "  (> ) {  }"],
    ["  (>@1", ">>", "  (>> ) {  }"],
    ["  (>@1)", ">", "  (> )"],
    ["  (+@1) { opacity = 1 }", "+", "  (+ ) { opacity = 1 }"],
    ["  (>@1 text) { opacity = 1 }", ">>", "  (>> text) { opacity = 1 }"],
    ["  (>@1> text) { opacity = 1 }", ">", "  (> text) { opacity = 1 }"],
    ["  >@1", ">", "  (> ) {  }"],
    ["  +@1", "+", "  (+ ) {  }"],
  ])("accepting in %j the entry %j writes the selector", (body, label, expected) => {
    const item = completeIn(body, label[0]).items.find((i) => i.label === label)!;
    expect(accepted(body, item)).toBe(styled(expected));
  });

  it.each([
    ["  opacity = 1 +@1", "+"],
    ["  opacity = 2 >@1", ">"],
    ["  opacity = 1 +\n  +@1", "+"],
    ['  ([title=">@1"]) { opacity = 1 }', ">"],
    ["  (@media (width >@1", ">"],
  ])("offers none in %j", (body, trigger) => {
    const { labels } = completeIn(body, trigger);
    expect(labels.filter((label) => COMBINATORS.includes(label))).toEqual([]);
  });

  it("offers none in another kind of define", () => {
    const { labels } = complete("define character.mia {\n  (>@1\n}\n", { trigger: ">" });
    expect(labels.filter((label) => COMBINATORS.includes(label))).toEqual([]);
  });
});

describe("hovering a combinator in a style's nested selector (#3347)", () => {
  const hoverIn = async (source: string) => {
    const offset = source.indexOf("¦");
    const text = source.replace("¦", "");
    const documents = new SparkdownDocumentRegistry(["references"]);
    documents.set({ textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" } });
    const document = documents.get(MAIN)!;
    const hover = await getHover(
      document,
      documents.tree(MAIN),
      documents.annotations(MAIN),
      undefined,
      undefined,
      document.positionAt(offset),
    );
    return hover?.range
      ? { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range), from: document.offsetAt(hover.range.start) - offset }
      : null;
  };

  it.each([
    ["  (¦> text) { opacity = 1 }", ">", 0, "matches a direct child"],
    ["  (¦>> image) { opacity = 1 }", ">>", 0, "matches any descendant"],
    ["  (>¦> image) { opacity = 1 }", ">>", -1, "matches any descendant"],
    ["  (¦+ incoming) { opacity = 1 }", "+", 0, "matches the next sibling"],
    ["  (¦>text) { opacity = 1 }", ">", 0, "matches a direct child"],
    ["  (text ¦>> image) { opacity = 1 }", ">>", 0, "matches any descendant"],
    ["  (> text, ¦+ incoming) { opacity = 1 }", "+", 0, "matches the next sibling"],
    ["  (@not(¦> text)) { opacity = 1 }", ">", 0, "matches a direct child"],
    ["  (@show) {\n    (¦> dots) { opacity = 1 }\n  }", ">", 0, "matches a direct child"],
  ])("explains the combinator in %j", async (body, marked, from, meaning) => {
    const hover = await hoverIn(styled(body));
    expect(hover).toMatchObject({ marked, from });
    expect(hover?.value).toContain(meaning);
    expect(hover?.value).toContain(GUIDE);
  });

  it.each([
    ['  ([title="a ¦> b"]) { opacity = 1 }'],
    ["  (@media (width ¦> 600px)) { opacity = 1 }"],
    ["  (text ¦~ image) { opacity = 1 }"],
    ["  (¦&.secondary) { opacity = 1 }"],
    ["  opacity = 1 ¦+ 2"],
  ])("says nothing about a combinator in %j", async (body) => {
    expect((await hoverIn(styled(body)))?.value ?? "").not.toContain(GUIDE);
  });

  it("says nothing in another kind of define", async () => {
    expect((await hoverIn("define character.mia {\n  (¦> text) = 1\n}\n"))?.value ?? "").not.toContain(GUIDE);
  });
});
