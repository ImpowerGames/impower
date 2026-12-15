import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { ProgramTransportEncoder } from "@impower/sparkdown/src/workspace/utils/programTransport";
import { describe, expect, test } from "vitest";
import { answerPreviewLine } from "../../src/utils/providers/answerPreviewLine";
import { getPreviewLine } from "../../src/utils/providers/getPreviewLine";

const URI = "file:///main.sd";

const OTHER = "file:///other.sd";

const registryOf = (files: Record<string, string>) => {
  const documents = new SparkdownDocumentRegistry(["declarations"]);
  for (const [uri, text] of Object.entries(files)) {
    documents.set({ textDocument: { uri, text, version: 1, languageId: "sparkdown" } });
  }
  return documents;
};

const linesOf = (source: string) => {
  const documents = registryOf({ [URI]: source });
  const document = documents.get(URI)!;
  const tree = documents.tree(URI)!;
  return (line: number) => getPreviewLine(document, tree, line);
};

const SCRIPT = `---
title: Sample
---
define harbor with
  color = "blue"
end
include "other.sd"
store trust = 0
// a note to self

^: THE MIDNIGHT JUKEBOX
$: INT. IMANI'S HOUSE - LOUNGE - MORNING
%: CUT TO:

scene interrogation
  Imani sorts *index cards* into neat piles.
  INSPECTOR:
    [[imani:happy]]
    Where were _you_ at nine?
  ZADIE: You are *not* going to believe this.
  choose
    Where now?
    * [Tell the truth.]
      trust += 2
    * [Lie.]
      You lie badly.
  end
end

scene quiet
end
`;

describe("the preview line request", () => {
  const SCENE = "scene start\n  Hello.\nend\n";
  const sourceOf = (files: Record<string, string>) => {
    const documents = registryOf(files);
    return {
      document: (uri: string) => documents.get(uri),
      tree: (uri: string) => documents.tree(uri),
    };
  };

  test("classifies the caret's line", async () => {
    expect(
      await answerPreviewLine(sourceOf({ [URI]: SCENE }), { textDocument: { uri: URI }, line: 1 }),
    ).toEqual({ kind: "empty" });
    expect(
      await answerPreviewLine(sourceOf({ [URI]: `store x = 0\n${SCENE}` }), {
        textDocument: { uri: URI },
        line: 0,
      }),
    ).toEqual({ kind: "setup" });
  });

  test("answers nothing for a document it does not hold", async () => {
    expect(
      await answerPreviewLine(sourceOf({ [URI]: SCENE }), { textDocument: { uri: OTHER }, line: 1 }),
    ).toBeNull();
  });

  test("identifies a synth on its header and nested fields beside a same-named character", () => {
    const lines = linesOf([
      "define bell as character with",
      '  name = "Bell"',
      "end",
      "define bell as synth with",
      "  pitch = {",
      "    frequency = 660",
      "  }",
      "end",
      SCENE,
    ].join("\n"));
    expect(lines(0)).toEqual({ kind: "setup" });
    expect(lines(3)).toEqual({ kind: "synth", name: "bell", version: 1 });
    expect(lines(5)).toEqual({ kind: "synth", name: "bell", version: 1 });
    expect(lines(9)).toEqual({ kind: "empty" });
  });

  test("identifies the default synth declaration", () => {
    const lines = linesOf(`define synth with\n  volume = 0.42\nend\n${SCENE}`);
    expect(lines(0)).toEqual({ kind: "synth", name: "synth", version: 1 });
    expect(lines(1)).toEqual({ kind: "synth", name: "synth", version: 1 });
  });

  test("labels the selected declaration using current participating definitions", async () => {
    const main = `define bell as washed with
  volume = 0.7
end
define bell as character with
  name = "Bell"
end
${SCENE}`;
    const parent = 'define washed as synth with shape = "triangle" end';
    const files = { [URI]: main, [OTHER]: parent };
    const documents = registryOf(files);
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true,
      files: Object.entries(files).map(([uri, text]) => ({
        uri, text, type: "script", name: uri === URI ? "main" : "other",
        ext: "sd", version: 1, languageId: "sparkdown",
      })),
    });
    const { program } = compiler.compile({ textDocument: { uri: URI } });
    expect(program.scripts).toHaveProperty([OTHER]);
    const source = {
      document: (uri: string) => documents.get(uri),
      tree: (uri: string) => documents.tree(uri),
      currentProgram: async () => program,
    };
    const preview = (line: number) => answerPreviewLine(source, { textDocument: { uri: URI }, line });
    expect.soft(await preview(0)).toEqual({ kind: "synth", name: "bell", version: 1 });
    expect.soft(await preview(1)).toEqual({ kind: "synth", name: "bell", version: 1 });
    expect(await preview(3)).toEqual({ kind: "setup" });

    documents.update({
      textDocument: { uri: OTHER, version: 2 },
      contentChanges: [{ text: parent.replace("washed", "renamed") }],
    });
    expect(await preview(1)).toEqual({ kind: "setup" });

    const pending = preview(1);
    documents.update({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [{ text: SCENE }],
    });
    expect(await pending).toBeNull();
  });

  test.each([true, false])("labels the child using the compiled parent binding (synth first: %s)", async (synthFirst) => {
    const synth = "define river as synth with\n  pitch = { frequency = 330 }\nend\n";
    const character = 'define river as character with\n  name = "River"\nend\n';
    const parents = synthFirst ? synth + character : character + synth;
    const text = parents + "define ripple as river with\n  volume = 0.73\nend\n" + SCENE;
    const documents = registryOf({ [URI]: text });
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true,
      files: [{ uri: URI, text, type: "script", name: "main", ext: "sd", version: 1, languageId: "sparkdown" }],
    });
    const { program } = compiler.compile({ textDocument: { uri: URI } });
    const transported = structuredClone(new ProgramTransportEncoder().encode(program));
    expect(transported.chunks).toBeUndefined();
    const result = await answerPreviewLine({
      document: (uri) => documents.get(uri),
      tree: (uri) => documents.tree(uri),
      currentProgram: async () => transported,
    }, { textDocument: { uri: URI }, line: parents.split("\n").length });
    expect(result).toEqual(synthFirst ? { kind: "synth", name: "ripple", version: 1 } : { kind: "setup" });
  });
});

describe("the line the strip labels while the game displays nothing", () => {
  const lineAt = linesOf(SCRIPT);

  test("calls front matter, definitions, includes, stored values and comments setup", () => {
    for (const line of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(lineAt(line), `line ${line}`).toEqual({ kind: "setup" });
    }
  });

  test("calls every definition the compiler counts as a declaration setup, layouts and morphs included", () => {
    for (const definition of [
      'layout main {\n  content {\n    text = "Hi"\n  }\n}',
      "morph blink {\n  fallback = fade\n}",
    ]) {
      const lines = linesOf(`${definition}\n\nscene start\n  Hello.\nend\n`);
      expect(lines(0), definition).toEqual({ kind: "setup" });
      expect(lines(1), definition).toEqual({ kind: "setup" });
    }
  });

  test("calls any other line empty", () => {
    for (const line of [9, 10, 11, 12, 15, 17, 18, 19, 21, 23, 25, 27, 28]) {
      expect(lineAt(line), `line ${line}`).toEqual({ kind: "empty" });
    }
    expect(linesOf("")(0)).toEqual({ kind: "empty" });
  });
});
