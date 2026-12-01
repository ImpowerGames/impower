import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "inmemory:///main.sd";

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  const program = compiler.compile({ textDocument: { uri: URI } }).program as any;
  const messages: string[] = Object.values(program.diagnostics ?? {})
    .flat()
    .map((d: any) => (typeof d.message === "string" ? d.message : (d.message?.value ?? "")));
  return { program, messages };
};

const morph = (timing: string) => `morph rim_in {
  blend = cut
  timing {
    trigger = change
    duration = 0.04
${timing}  }
}

scene start
  Hi.
end
`;

const RATE_PROBLEM = "`frame_rate` is a number of frames a second greater than 0, such as `frame_rate = 60`.";

const PROJECT_SETTING =["morph", "frame", "rate"].join("_");
const PLAYER_SETTING = ["morph", "Frame", "Rate"].join("");

const PACKAGES = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SEARCHED = [
  "sparkdown/src",
  "sparkdown/test",
  "sparkdown/docs",
  "spark-engine/src",
  "spark-engine/test",
  "spark-web-player/src",
  "spark-web-player/test",
  "sparkdown-language-server/src",
  "sparkdown-language-server/test",
];
const TEXT = /\.(ts|mts|js|mjs|sd|md|json|yaml)$/;

const filesUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === "dist" || name === "out") return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesUnder(path);
    return TEXT.test(name) ? [path] : [];
  });

describe("a morph's own `frame_rate` in `timing` (#3095)", () => {
  test("`frame_rate = 120` compiles clean and is kept on the morph's timing", () => {
    const { program, messages } = compile(morph("    frame_rate = 120\n"));
    expect(messages).toEqual([]);
    expect(program.context.morph.rim_in.timing.frame_rate).toBe(120);
  });

  test.each([
    ["0", "0"],
    ["a negative rate", "-30"],
    ["a word", "fast"],
    ["text", `"60"`],
  ])("%s is reported on the value as not a positive frame rate", (_, value) => {
    const { program, messages } = compile(morph(`    frame_rate = ${value}\n`));
    const found = Object.values(program.diagnostics ?? {})
      .flat()
      .filter((d: any) => (typeof d.message === "string" ? d.message : d.message?.value) === RATE_PROBLEM);
    expect(found, messages.join("\n")).toHaveLength(1);
    expect((found[0] as any).range).toEqual({ start: { line: 5, character: 17 }, end: { line: 5, character: 17 + value.length } });
    expect(messages.filter((message) => message.startsWith("Unknown morph field"))).toEqual([]);
  });

  test("a morph that does not write `frame_rate` compiles with 60 on its timing", () => {
    const { program, messages } = compile(morph(""));
    expect(messages).toEqual([]);
    expect(program.context.morph.rim_in.timing.frame_rate).toBe(60);
  });

  test("the old project setting written in `timing` is reported as an unknown field on its name", () => {
    const { program } = compile(morph(`    ${PROJECT_SETTING} = 120\n`));
    const found = Object.values(program.diagnostics ?? {})
      .flat()
      .filter((d: any) => String(typeof d.message === "string" ? d.message : d.message?.value).includes(`Unknown morph field \`${PROJECT_SETTING}\``));
    expect(found).toHaveLength(1);
    expect((found[0] as any).range).toEqual({ start: { line: 5, character: 4 }, end: { line: 5, character: 4 + PROJECT_SETTING.length } });
  });

  test("`frame_rate 120` with no `=` is reported on its own line, saying to write `=`", () => {
    const { program, messages } = compile(morph("    frame_rate 120\n"));
    const found = Object.values(program.diagnostics ?? {})
      .flat()
      .filter((d: any) => (typeof d.message === "string" ? d.message : d.message?.value) === "`frame_rate` needs `=` before its value: `frame_rate = 120`.");
    expect(found, messages.join("\n")).toHaveLength(1);
    expect((found[0] as any).range.start.line).toBe(5);
    expect(messages.filter((message) => message.startsWith("`timing` is a block of fields"))).toEqual([]);
    expect(program.context.morph.rim_in.timing?.frame_rate).not.toBe(120);
  });

  test("the assets config has no project-wide morph frame rate", () => {
    const { program, messages } = compile(morph(""));
    expect(messages).toEqual([]);
    expect(Object.keys(program.context.config.assets)).not.toContain(PROJECT_SETTING);
  });

  test("no source, test or guide file names the project-wide morph frame rate", () => {
    const named = SEARCHED.flatMap((dir) => filesUnder(join(PACKAGES, dir))).filter((path) => {
      const text = readFileSync(path, "utf8");
      return text.includes(PROJECT_SETTING) || text.includes(PLAYER_SETTING);
    });
    expect(named.map((path) => relative(PACKAGES, path))).toEqual([]);
  });
});
