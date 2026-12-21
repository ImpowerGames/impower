import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { readCueNode } from "../../src/compiler/lower/display/cueSource";
import { createSparkdownParser } from "../../src/compiler/syntax/parser";
import { plainText } from "../../src/display/storyParts";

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

describe("cue parenthetical compiler builtins, cue reading & guide (#3235)", () => {
  test("builtins define text_cue = speakerparen and prefix/suffix on typewriter.speakerparen", () => {
    const program = compile("scene start\n  Hello.\nend\n");
    expect(program.diagnostics?.[URI] ?? []).toEqual([]);
    const context = program.context as Record<string, any>;
    expect(context?.["config"]?.["interpreter"]?.["fallbacks"]?.["text_cue"]).toBe("speakerparen");
    expect(context?.["typewriter"]?.["speakerparen"]?.["prefix"]).toBe("(");
    expect(context?.["typewriter"]?.["speakerparen"]?.["suffix"]).toBe(")");
  });

  test("readCueNode carries cue parenthetical without outer parentheses while preserving inner formatting", () => {
    const source = "scene start\n  BUNNY (very /softly/): Hello?\nend\n";
    const tree = createSparkdownParser().parse(source);
    let cue: ReturnType<typeof readCueNode> = null;
    tree.iterate({
      enter(node) {
        if (node.name === "InlineDialogue") {
          cue = readCueNode(node.node, { read: (from, to) => source.slice(from, to) });
          return false;
        }
        return undefined;
      },
    });
    expect(cue).not.toBeNull();
    expect(plainText(cue!.parenthetical ?? [])).toBe("very softly");
    expect(cue!.parenthetical?.some((p) => p.kind === "tag" && p.tag.name === "i")).toBe(true);
  });

  test("guide sections describe text_cue and cue parentheticals and all examples compile cleanly", () => {
    const writing = readFileSync(resolve(GUIDE, "WritingText.md"), "utf8");
    const variants = readFileSync(resolve(GUIDE, "Variants.md"), "utf8");
    const morphs = readFileSync(resolve(GUIDE, "PortraitMorphs.md"), "utf8");

    const sectionStart = writing.indexOf("## Speaker cue parentheticals and the `text_cue` fallback");
    expect(sectionStart).toBeGreaterThan(-1);
    const section = writing.slice(sectionStart);

    expect(variants).toContain("fallbacks.text_cue");
    expect(variants).toContain("except `parenthetical` and `speakerparen`, which ship with `(` and `)`");
    expect(morphs).toContain("cue parenthetical (`NAME (text):`)");

    const blocks = sparkdownBlocks(section);
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    for (const block of blocks) {
      const program = compile(block);
      expect(program.diagnostics?.[URI] ?? [], block).toEqual([]);
    }
  });
});
