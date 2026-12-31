import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

const GUIDE = resolve(dirname(fileURLToPath(import.meta.url)), "../../docs/guide");
const URI = "file:///main.sd";

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
<g data-name="shape.dialogue default"><path data-name="rim" d="M0,0 L100,0 L100,100 L0,100Z"/></g>
<g data-name="shape.folded"><path data-name="rim" d="M10,10 L90,10 L90,90 L10,90Z"/></g>
</svg>`;

const chapter = (name: string) => readFileSync(resolve(GUIDE, name), "utf8");

const section = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));

const sparkdownBlocks = (text: string): string[] => [...text.matchAll(/^```sparkdown\n([\s\S]*?)^```$/gm)].map((m) => m[1]!);

const compile = (example: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: `${example}\nscene start\n  Hello.\nend\n`, version: 1, languageId: "sparkdown" },
      { uri: "file:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX },
    ],
  } as any);
  return compiler.compile({ textDocument: { uri: URI } }).program;
};

describe("the guide's `image` in `@initial`, `@show` and `@hide` (#3065)", () => {
  const appearing = section(chapter("StyleProps.md"), "### Appearing and leaving", "### How to read these tables");
  const folding = sparkdownBlocks(appearing).find((block) => block.includes("ui_box:shape.folded"));

  test("the folding box compiles, and the program lists the blocks that set its picture", () => {
    expect(folding).toBeDefined();
    const program = compile(folding!);
    expect(program.diagnostics?.[URI] ?? []).toEqual([]);
    expect(program.styleImages).toEqual({ box: { presence: ["initial", "hide"], always: true } });
    expect(program.morphs?.change).toEqual({ unfold: {} });
  });

  test("an `image` in `@show`, and one in a block nested under `@initial`, are listed too", () => {
    const program = compile(`layout menu {
  frame {
    box { image }
  }
}

define style.menu {
  (>> frame) {
    (@initial) {
      (> box) { image = "ui_box:shape.folded" }
    }
  }
}

define style.box {
  image = "ui_box"
  (@show) { image = "ui_box:shape.folded" }
}
`);
    expect(program.diagnostics?.[URI] ?? []).toEqual([]);
    expect(program.styleImages).toEqual({
      box: { presence: ["show"], always: true },
      "menu frame > box": { presence: ["initial"] },
    });
  });

  test("states the four rules", () => {
    expect(appearing).toContain("- `@initial`: the element appears showing that picture, with no motion, and starts to bend to its settled picture as it appears, as part of its arrival.");
    expect(appearing).toContain("- `@show`: the picture holds while the element arrives");
    expect(appearing).toContain("- `@hide`: the element starts to bend to that picture in the frame it starts to leave, and is removed when the bend ends.");
    expect(appearing).toContain("- An arrival or a departure lasts at least as long as the bend it starts");
  });
});
