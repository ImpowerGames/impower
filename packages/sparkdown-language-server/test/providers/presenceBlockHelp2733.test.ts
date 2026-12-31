import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { accept, completeAt } from "./braceCompletionHarness";

const program = {
  context: {
    style: { base: { $type: "style", $name: "base" } },
  },
} as any;

let version = 0;

const hoverOn = async (text: string, word: string) => {
  const uri = `file:///presence${++version}.sd`;
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri, text, version, languageId: "sparkdown" } });
  const document = documents.get(uri)!;
  const hover = await getHover(
    document,
    documents.tree(uri),
    documents.annotations(uri),
    undefined,
    undefined,
    document.positionAt(text.indexOf(word) + 1),
  );
  return hover
    ? {
        value: (hover.contents as { value: string }).value,
        marked: document.getText(hover.range),
      }
    : null;
};

const FRAME = `define style.frame {
  opacity = 1
  (@initial) { opacity = 0 }
  (@show) { transition_duration = "280ms" }
  (@hide) { opacity = 0 }
  (@hovered) { opacity = 0.5 }
}
`;

describe("editor help for @initial, @show and @hide (#2733)", () => {
  test("typing @ in a style offers the three blocks", () => {
    for (const source of ["define style.frame {\n  (@|)\n}\n", "define style.frame {\n  (@in|)\n}\n"]) {
      const labels = completeAt(source, program, "@").map((item) => String(item.label));
      expect(labels).toEqual(expect.arrayContaining(["@initial", "@show", "@hide"]));
    }
  });

  test("accepting a block writes it with its braces at the @", () => {
    const source = "define style.frame {\n  (@sh|) {  }\n}\n";
    const item = completeAt(source, program, "@").find((i) => i.label === "@show")!;
    expect(item.documentation).toMatchObject({
      value: expect.stringContaining("applies only while an element is arriving"),
    });
    expect(accept(source, item).text).toBe("define style.frame {\n  (@show) {  }\n}\n");
  });

  test("the blocks are offered inside a nested selector block", () => {
    const labels = completeAt("override style.exchange {\n  (>> line) {\n    (@hovered) {\n      (@|)\n    }\n  }\n}\n", program, "@").map(
      (item) => String(item.label),
    );
    expect(labels).toEqual(expect.arrayContaining(["@initial", "@show", "@hide"]));
  });

  test("hovering each block explains it and links the guide", async () => {
    const initial = await hoverOn(FRAME, "@initial");
    expect(initial?.marked).toBe("@initial");
    expect(initial?.value).toContain("the instant it appears");
    expect(initial?.value).toContain("StyleProps.md#appearing-and-leaving");
    expect((await hoverOn(FRAME, "@show"))?.value).toContain("only while an element is arriving");
    expect((await hoverOn(FRAME, "@hide"))?.value).toContain("keeps its size and its place until that motion ends");
    expect(initial?.value).toContain("a `with` clause plays its animation beside them");
    expect(initial?.value).toContain("so may an `image`");
  });

  test("another state has no presence hover", async () => {
    expect(await hoverOn(FRAME, "@hovered")).toBeNull();
  });
});
