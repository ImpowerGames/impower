import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { TEMPLATE_ELEMENT_DESCRIPTION } from "../../src/utils/providers/streamElementHelp";
import { compileProject, complete } from "./completionHarness";
import { limitInsideTemplate, propOutsideStreamTemplate } from "@impower/sparkdown/src/compiler/syntax";
import { coded, messageText, reportText } from "@impower/sparkdown/test/reportText";

const URI = "file:///proj/main.sd";

const program = compileProject(`layout phone {
  stream {
    template.bubble #kind=dialogue { text }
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
    reportText(d),
  );

describe("editor help for the template element (#3206)", { timeout: 60000 }, () => {
  it("offers template directly inside a stream, with a kind to fill in", () => {
    const item = complete("layout log {\n  stream {\n    tem@0\n  }\n}\n", { program }).items.find(
      (i) => i.label === "template",
    );
    expect(item).toBeDefined();
    expect(item!.insertText).toBe("template.${1:entry} #kind=${2:dialogue} {\n\t$0\n}");
    expect((item!.documentation as { value: string }).value).toBe(TEMPLATE_ELEMENT_DESCRIPTION);
  });

  it("offers template directly inside a cast, with an entry name to fill in", () => {
    const item = complete("replace layout main {\n  playfield {\n    cast {\n      tem@0\n    }\n  }\n}\n", { program }).items.find(
      (i) => i.label === "template",
    );
    expect(item?.insertText).toBe("template.${1:actor} {\n\t$0\n}");
  });

  it("offers template inside a stream written on one line with its layout", () => {
    const item = complete("layout inline { stream { tem@0 } }\n", { program }).items.find((i) => i.label === "template");
    expect(item?.insertText).toBe("template.${1:entry} #kind=${2:dialogue} {\n\t$0\n}");
  });

  it("offers template inside a stream after a comment that holds a closing brace", () => {
    const item = complete("layout log {\n  stream {\n    -- a closing } in a note\n    tem@0\n  }\n}\n", { program }).items.find(
      (i) => i.label === "template",
    );
    expect(item?.insertText).toBe("template.${1:entry} #kind=${2:dialogue} {\n\t$0\n}");
  });

  it("describes #variant by where it is written, as the warnings do", async () => {
    const source = `layout phone {
  stream {
    template #kind=dialogue #variant=receive { dots #variant=left { text } }
  }
  cast {
    template.actor #variant=right { portrait { image } }
  }
  box #variant=shout { text }
}
`;
    expect((await hoverAt(source, "#variant=receive"))?.value).toContain(
      "limits this template to lines labelled `receive`",
    );
    expect((await hoverAt(source, "#variant=left"))?.value).toBe(
      messageText(limitInsideTemplate("variant").message),
    );
    expect((await hoverAt(source, "#variant=right"))?.value).toContain(
      messageText(propOutsideStreamTemplate("variant").message),
    );
    const plain = (await hoverAt(source, "#variant=shout"))?.value;
    expect(plain).toContain("limits this element to lines labelled `shout`");
    expect(plain).not.toContain("template");
  });

  it("does not offer template outside a stream or a cast, or inside a template", () => {
    for (const source of [
      "layout log {\n  tem@0\n}\n",
      "layout log {\n  frame {\n    tem@0\n  }\n}\n",
      "layout log {\n  stream {\n    template #kind=dialogue {\n      tem@0\n    }\n  }\n}\n",
    ]) {
      expect(complete(source, { program }).items.some((i) => i.label === "template"), source).toBe(false);
    }
  });

  it.each([
    ["a stream's template", "stream {\n    template.bubble", "limits this template to lines"],
    ["a cast's template", "cast {\n    template.actor", "template"],
  ])("describes #variant on a line that continues %s as on its own line (I-580)", async (_, head, wording) => {
    const source = (gap: string) => `layout phone {\n  ${head}${gap}#variant=receive { text }\n  }\n}\n`;
    const own = await hoverAt(source(" "), "#variant=receive");
    expect(own?.value).toContain(wording);
    expect(await hoverAt(source("\n      "), "#variant=receive")).toEqual(own);
  });

  it("describes template on hover", async () => {
    const source = "layout phone {\n  stream {\n    template #kind=dialogue { text }\n  }\n}\n";
    expect(await hoverAt(source, "template #")).toEqual({ value: TEMPLATE_ELEMENT_DESCRIPTION, marked: "template" });
  });

  it("reports the template warnings to the editor", () => {
    const found = messagesOf(`layout phone {
  stream {
    content.bubble #kind=dialogue { text }
    template.bubble { text }
    template #kind=dialogue { content #variant=left { text } }
  }
  template #kind=action { text }
  strip #add=after { text }
}
`);
    expect(found).toEqual(
      expect.arrayContaining([
        coded("component-without-template", { owner: "stream", head: "content.bubble" }),
        coded("template-kind"),
        coded("limit-inside-template", { prop: "variant" }),
        "A `template` makes entries only when it is written directly inside a `stream` or a `cast`, so this one is ignored.",
        coded("prop-outside-stream-template", { prop: "add" }),
      ]),
    );
  });
});
