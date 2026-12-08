import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { TEMPLATE_ELEMENT_DESCRIPTION } from "../../src/utils/providers/streamElementHelp";
import { compileProject, complete } from "./completionHarness";

const URI = "file:///proj/main.sd";

const program = compileProject(`layout phone {
  stream {
    template.dialogue.bubble { text }
  }
}
`);

const hoverAt = async (text: string, needle: string) => {
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(URI)!;
  const hover = await getHover(
    document,
    documents.tree(URI),
    documents.annotations(URI),
    undefined,
    undefined,
    document.positionAt(text.indexOf(needle) + 1),
  );
  return hover
    ? {
        value: (hover.contents as { value: string }).value,
        marked: document.getText(hover.range),
      }
    : null;
};

const messagesOf = (source: string) =>
  (compileProject(source).diagnostics?.[URI] ?? []).map((d) =>
    typeof d.message === "string" ? d.message : d.message.value,
  );

describe("editor help for the template element (#3206)", () => {
  it("offers template directly inside a stream, with a kind to fill in", () => {
    const item = complete("layout log {\n  stream {\n    tem@0\n  }\n}\n", { program }).items.find(
      (i) => i.label === "template",
    );
    expect(item).toBeDefined();
    expect(item!.insertText).toBe("template.${1:dialogue} {\n\t$0\n}");
    expect((item!.documentation as { value: string }).value).toBe(TEMPLATE_ELEMENT_DESCRIPTION);
  });

  it("offers template directly inside a cast, with an entry name to fill in", () => {
    const item = complete("layout main {\n  stage {\n    cast {\n      tem@0\n    }\n  }\n}\n", { program }).items.find(
      (i) => i.label === "template",
    );
    expect(item?.insertText).toBe("template.${1:actor} {\n\t$0\n}");
  });

  it("does not offer template outside a stream or a cast, or inside a template", () => {
    for (const source of [
      "layout log {\n  tem@0\n}\n",
      "layout log {\n  frame {\n    tem@0\n  }\n}\n",
      "layout log {\n  stream {\n    template.dialogue {\n      tem@0\n    }\n  }\n}\n",
    ]) {
      expect(complete(source, { program }).items.some((i) => i.label === "template"), source).toBe(false);
    }
  });

  it("describes template on hover", async () => {
    const source = "layout phone {\n  stream {\n    template.dialogue { text }\n  }\n}\n";
    expect(await hoverAt(source, "template.")).toEqual({ value: TEMPLATE_ELEMENT_DESCRIPTION, marked: "template" });
  });

  it("reports the template warnings to the editor", () => {
    const found = messagesOf(`layout phone {
  stream {
    dialogue.bubble { text }
    template.bubble { text }
    template.dialogue { dialogue #variant=left { text } }
  }
  template.action { text }
  strip #add=after { text }
}
`);
    expect(found).toEqual(
      expect.arrayContaining([
        "A stream makes its entries only from `template` elements, so `dialogue.bubble` makes none. Write `template.dialogue.bubble`.",
        "This `template` takes no line: it carries no kind of line and holds no element named after one. Name the kind on it, as in `template.dialogue`, or put an element such as `dialogue { text }` inside it.",
        "`#variant` limits the lines of an entry only on its `template`, so it limits nothing on an element inside one.",
        "A `template` makes entries only when it is written directly inside a `stream` or a `cast`, so this one is ignored.",
        "`#add` only applies to a `template` inside a stream.",
      ]),
    );
  });
});
