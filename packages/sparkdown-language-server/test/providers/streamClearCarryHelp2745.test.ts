import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, test } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { STREAM_ENTRY_STATE_DOCS } from "../../src/utils/providers/streamElementHelp";
import { accept, completeAt } from "./braceCompletionHarness";
import { compileProject } from "./completionHarness";

const SOURCE = `layout phone {
  thread {
    stream #replace=run #carry=1 {
      template.bubble #kind=dialogue { text }
    }
  }
}

define style.phone {
  (>> bubble) {
    (@carried) { opacity = 0.6 }
    (@latest) { opacity = 1 }
  }
}
`;

const program = compileProject(`${SOURCE}
scene start
  [[open phone]]
  Hello.
end
`);

let version = 0;

const hoverOn = async (text: string, needle: string) => {
  const uri = `file:///carry${++version}.sd`;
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
  return hover
    ? { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) }
    : null;
};

const styles = { context: { style: { bubble: { $type: "style", $name: "bubble" } } } } as any;

describe("editor help for `@carried` and `@latest` (I-2745)", () => {
  test("typing @ in a style offers `@carried` and `@latest`, written with their braces", () => {
    const source = "override style.chat {\n  (>> bubble) {\n    @ca|\n  }\n}\n";
    const items = completeAt(source, styles, "@");
    expect(items.map((item) => String(item.label))).toEqual(
      expect.arrayContaining(["@carried", "@latest"]),
    );
    const carried = items.find((item) => item.label === "@carried")!;
    expect(carried.documentation).toMatchObject({ value: STREAM_ENTRY_STATE_DOCS["carried"] });
    expect(accept(source, carried).text).toBe("override style.chat {\n  (>> bubble) {\n    (@carried) {  }\n  }\n}\n");
  });

  test("hovering `@carried` and `@latest` explains them", async () => {
    expect(await hoverOn(SOURCE, "@carried")).toEqual({
      value: STREAM_ENTRY_STATE_DOCS["carried"],
      marked: "@carried",
    });
    expect(await hoverOn(SOURCE, "@latest")).toEqual({
      value: STREAM_ENTRY_STATE_DOCS["latest"],
      marked: "@latest",
    });
  });

  test("the compiled project has no diagnostics for the states", () => {
    const messages = Object.values(program.diagnostics ?? {})
      .flat()
      .map((d) => (typeof d.message === "string" ? d.message : d.message.value));
    expect(messages.filter((m) => /carried|latest/.test(m))).toEqual([]);
  });
});
