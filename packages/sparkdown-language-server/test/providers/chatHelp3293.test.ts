import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { describe, expect, it } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
import { AVATAR_ELEMENT_DESCRIPTION, STREAM_ENTRY_STATE_DOCS } from "../../src/utils/providers/streamElementHelp";
import { completeAt } from "./braceCompletionHarness";
import { compileProject, complete } from "./completionHarness";

const URI = "file:///proj/main.sd";

const SOURCE = `layout phone {
  stream {
    template.bubble #kind=dialogue {
      avatar { image }
      text
    }
  }
}

define style.phone {
  (>> bubble) {
    (@typing) { opacity = 0.5 }
    (@speaker_repeated) { opacity = 0.8 }
  }
}
`;

const program = compileProject(`${SOURCE}
scene start
  [[open phone]]
  Hello.
end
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
    ? { value: (hover.contents as { value: string }).value, marked: document.getText(hover.range) }
    : null;
};

const styles = { context: { style: { bubble: { $type: "style", $name: "bubble" } } } } as any;

describe("editor help for the built-in chat's names (I-3293)", () => {
  it("offers `avatar` with its description in a template's body", () => {
    const item = complete("layout phone {\n  stream {\n    template.bubble #kind=dialogue {\n      ava@0\n    }\n  }\n}\n", {
      program,
    }).items.find((i) => i.label === "avatar");
    expect(item).toBeDefined();
    expect((item!.documentation as { value: string }).value).toBe(AVATAR_ELEMENT_DESCRIPTION);
  });

  it("offers the project's pictures inside a character's quoted `avatar`", () => {
    const pictures = compileProject(
      'define character.RAFFLES {\n  avatar = ""\n}\n',
      [
        { name: "raffles_face", ext: "png", type: "image" },
        { name: "bunny_face", ext: "png", type: "image" },
      ],
    );
    for (const source of [
      'define character.RAFFLES {\n  avatar = "r@0"\n}\n',
      "define character.RAFFLES {\n  avatar = '@0'\n}\n",
    ]) {
      const labels = complete(source, { program: pictures }).labels;
      expect(labels, source).toEqual(expect.arrayContaining(["raffles_face", "bunny_face"]));
      expect(labels, source).not.toContain("none");
    }
    const after = complete('define character.RAFFLES {\n  avatar = "raffles_face"@0\n}\n', { program: pictures });
    const insideQuotes = after.items.filter(
      (item) => (item.textEdit as { range?: { start: { line: number; character: number } } } | undefined)?.range?.start.character === 12,
    );
    expect(insideQuotes.map((item) => item.label)).toEqual([]);
  });

  it("describes `avatar` on hover inside a layout", async () => {
    expect(await hoverAt(SOURCE, "avatar {")).toEqual({ value: AVATAR_ELEMENT_DESCRIPTION, marked: "avatar" });
  });

  it("typing @ in a style offers `@typing` and `@speaker_repeated` with their help", () => {
    const items = completeAt("override style.chat {\n  (>> bubble) {\n    (@ty|)\n  }\n}\n", styles, "@");
    for (const state of ["typing", "speaker_repeated"]) {
      const item = items.find((i) => i.label === `@${state}`);
      expect(item, state).toBeDefined();
      expect(item!.documentation).toMatchObject({ value: STREAM_ENTRY_STATE_DOCS[state] });
    }
  });

  it("hovering `@typing` and `@speaker_repeated` explains them", async () => {
    expect(await hoverAt(SOURCE, "@typing")).toEqual({ value: STREAM_ENTRY_STATE_DOCS["typing"], marked: "@typing" });
    expect(await hoverAt(SOURCE, "@speaker_repeated")).toEqual({
      value: STREAM_ENTRY_STATE_DOCS["speaker_repeated"],
      marked: "@speaker_repeated",
    });
  });
});
