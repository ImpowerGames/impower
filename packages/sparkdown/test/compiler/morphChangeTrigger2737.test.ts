import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText, reported } from "../reportText";

const URI = "file:///main.sd";

const FACE = `<svg xmlns="http://www.w3.org/2000/svg">
<g data-name="mouth.smile default"><path data-name="lip" d="M0,50 C30,75 70,75 100,50Z"/></g>
<g data-name="mouth.frown"><path data-name="lip" d="M0,50 C30,25 70,25 100,50Z"/></g>
</svg>`;

const SCENE = `scene start
  [[mia:mouth.smile]]
  Mia smiles.
  [[mia:mouth.frown]]
  Then she does not.
end
`;

function diagnosticsOf(text: string) {
  const source = `${text}\n${SCENE}`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" },
      { uri: "file:///mia.svg", type: "image", name: "mia", ext: "svg", data: FACE },
    ],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const lines = source.split("\n");
  return {
    program,
    diagnostics: (program.diagnostics?.[URI] ?? []).map((d) => {
      const { start, end } = d.range;
      return {
        message: reportText(d),
        severity: d.severity,
        text: start.line === end.line ? lines[start.line]!.slice(start.character, end.character) : lines[start.line]!.slice(start.character),
      };
    }),
  };
}

const bend = (body = "", timing = "") => `define morph.bend {
  method = "match"
${body}  timing {
    trigger = "change"
    duration = 0.08
${timing}  }
}
`;

describe("a morph with `trigger = change`", () => {
  test("is accepted with no keyframes, and the program marks it as a change morph", () => {
    const { program, diagnostics } = diagnosticsOf(bend());
    expect(diagnostics).toEqual([]);
    expect(program.morphs?.change).toEqual({ bend: {} });
    expect(program.morphs?.variants ?? {}).toEqual({});
  });

  test("reads keyframes written in it as the change it plays on", () => {
    const keyframes = `  keyframes {
    (from) { mouth { state = "smile" } }
    (to) { mouth { state = "frown" } }
  }
`;
    const { program, diagnostics } = diagnosticsOf(bend(keyframes));
    expect(diagnostics).toEqual([]);
    expect(program.morphs?.change).toEqual({ bend: { from: { mouth: "smile" }, to: { mouth: "frown" } } });
  });

  test("refuses the timing fields that only a morph with its own plays takes", () => {
    const { diagnostics } = diagnosticsOf(bend("", '    iterations = 2\n    direction = "reverse"\n'));
    expect(diagnostics.filter((d) => d.severity === 1).map((d) => [d.text, d.message])).toEqual([
      ["iterations", reported("repeat-in-change-morph", { field: "iterations" })],
      ["direction", reported("direction-in-change-morph", { field: "direction" })],
    ]);
  });

  test("the Portrait Morphs guide's change example compiles with no diagnostics, and its rules are the compiler's", () => {
    const chapter = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../docs/guide/PortraitMorphs.md"), "utf8");
    const section = chapter.slice(chapter.indexOf("### Playing on a change"), chapter.indexOf("### Replaying part of a play"));
    const example = [...section.matchAll(/^```sparkdown\n([\s\S]*?)^```$/gm)].map((m) => m[1]!)[0]!;
    expect(example).toContain('trigger = "change"');
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [
        { uri: URI, type: "script", name: "main", ext: "sd", text: `${example}\nscene start\nend\n`, version: 1, languageId: "sparkdown" },
        { uri: "file:///mia.svg", type: "image", name: "mia", ext: "svg", data: FACE.replaceAll("smile", "open").replaceAll("frown", "closed") },
      ],
    } as any);
    const program = compiler.compile({ textDocument: { uri: URI } }).program;
    expect(program.diagnostics?.[URI] ?? []).toEqual([]);
    expect(program.morphs?.change).toEqual({ bend: {} });
    expect(section).toContain("A change morph with no keyframes plays once, from the drawing on screen to the drawing the new options choose");
    expect(section).toContain("It takes no `iterations`, `direction`, `iteration_delay_min`, `iteration_delay_max` or `replay`.");
    expect(chapter).toContain("`change` when the options of a portrait already on screen change ([Playing on a change](#playing-on-a-change))");
  });

  test("refuses `replay`", () => {
    const { diagnostics } = diagnosticsOf(bend('  replay {\n    chance = "50%"\n  }\n'));
    expect(diagnostics.filter((d) => d.severity === 1).map((d) => d.message)).toEqual([
      reported("replay-in-change-morph"),
    ]);
  });

  test("names `change` among the triggers when the value is unknown", () => {
    const { diagnostics } = diagnosticsOf(bend().replace('trigger = "change"', 'trigger = "swap"'));
    expect(diagnostics.map((d) => d.message)).toContain(coded("unknown-morph-value", { value: '"swap"', field: "trigger", choices: '`"appear"`, `"speech"` or `"change"`' }));
  });
});
