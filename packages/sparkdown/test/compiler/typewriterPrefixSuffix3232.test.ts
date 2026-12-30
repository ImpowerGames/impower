import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";

const HERE = dirname(fileURLToPath(import.meta.url));
const GUIDE = resolve(HERE, "../../docs/guide");
const URI = "file:///proj/main.sd";

const sparkdownBlocks = (text: string): string[] =>
  [...text.matchAll(/^```sparkdown\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);

function compile(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: [
      {
        uri: URI,
        type: "script",
        name: "main",
        ext: "sd",
        text,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

describe("typewriter prefix and suffix compiler & guide (#3232)", () => {
  test("define typewriter.dialogue { prefix = … } warns and keeps built-in fields it does not set", () => {
    const program = compile(
      [
        "define character.MC {",
        '  name = "MC"',
        "}",
        "",
        "define typewriter.dialogue {",
        '  prefix = "“"',
        "}",
        "",
        "scene start",
        "  MC: Hello.",
        "end",
        "",
      ].join("\n"),
    );
    expect((program.diagnostics?.[URI] ?? []).map((d) => [d.severity, reportText(d)])).toEqual([
      [2, coded("redefined-builtin", { definition: "typewriter `dialogue`", form: "override typewriter.dialogue { … }" })],
    ]);
    const typewriters = (program.context as Record<string, any>)?.["typewriter"];
    expect(typewriters?.["dialogue"]?.["prefix"]).toBe("“");
    expect(typewriters?.["dialogue"]?.["suffix"]).toBe("");
    expect(typewriters?.["dialogue"]?.["letter_pause"]).toBe(0.025);
    expect(typewriters?.["dialogue"]?.["phrase_pause_scale"]).toBe(5);
    expect(typewriters?.["dialogue"]?.["em_dash_pause_scale"]).toBe(16);

    for (const name of [
      "$default",
      "title",
      "heading",
      "transitional",
      "action",
      "speakername",
      "portrait",
    ]) {
      expect(typewriters?.[name]?.["prefix"], name).toBe("");
      expect(typewriters?.[name]?.["suffix"], name).toBe("");
    }
    expect(typewriters?.["speakerparen"]?.["prefix"]).toBe("(");
    expect(typewriters?.["speakerparen"]?.["suffix"]).toBe(")");
  });

  test("guide sections describe prefix and suffix with the table and compiling examples", () => {
    const variants = readFileSync(resolve(GUIDE, "Variants.md"), "utf8");
    const textBoxes = readFileSync(resolve(GUIDE, "TextBoxes.md"), "utf8");
    const joining = readFileSync(resolve(GUIDE, "JoiningLines.md"), "utf8");

    const sectionStart = variants.indexOf("### Prefix and suffix");
    expect(sectionStart).toBeGreaterThan(-1);
    const sectionEnd = variants.indexOf("\n## ", sectionStart);
    const section = variants.slice(
      sectionStart,
      sectionEnd < 0 ? undefined : sectionEnd,
    );

    expect(section).toContain("| `MC: Hello.` | “Hello.” |");
    expect(section).toContain(
      "| `MC: One. > Two.` | “One.” then, after the click, “Two.” |",
    );
    expect(section).toContain(
      "| `MC: Hold on .. > .. tight.` | “Hold on, then after the click “Hold on tight.” |",
    );

    const blocks = sparkdownBlocks(section);
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    for (const block of blocks) {
      const program = compile(
        `define character.MC {\n  name = "MC"\n}\n${block}\nscene start\n  MC: Hello.\nend\n`,
      );
      expect(program.diagnostics?.[URI] ?? [], block).toEqual([]);
    }

    expect(textBoxes).toContain("`prefix` and `suffix`");
    expect(joining).toContain("`prefix` and `suffix`");
  });
});
