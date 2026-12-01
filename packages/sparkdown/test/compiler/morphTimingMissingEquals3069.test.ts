import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "inmemory:///main.sd";

const diagnosticsOf = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: false,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  const program = compiler.compile({ textDocument: { uri: URI } }).program as any;
  return (program.diagnostics?.[URI] ?? [])
    .map((d: any) => ({
      at: `${d.range.start.line + 1}:${d.range.start.character + 1}-${d.range.end.line + 1}:${d.range.end.character + 1}`,
      message: typeof d.message === "string" ? d.message : d.message?.value,
    }))
    .filter((d: { message: string }) => !d.message.startsWith("no scene named start"));
};

const rimOut = (...lines: string[]) => `morph rim_out {
  method = match
  timing {
    trigger = change
    duration = 0.08
${lines.map((line) => `    ${line}`).join("\n")}
  }
}
`;

describe("a field written without `=` in a morph's `timing` (#3069)", () => {
  test("the reproduction reports only the missing `=`, on its own line", () => {
    expect(diagnosticsOf(rimOut("easing cubic-bezier(0.541, 1.65, 0.609, 1.65)"))).toEqual([
      { at: "6:5-6:50", message: "`easing` needs `=` before its value: `easing = cubic-bezier(0.541, 1.65, 0.609, 1.65)`." },
    ]);
  });

  test.each([
    ["a plain word", "easing ease-in", "6:5-6:19", "easing = ease-in"],
    ["a number", "frame_rate 120", "6:5-6:19", "frame_rate = 120"],
    ["`steps(…)` with a comma", "easing steps(3, end)", "6:5-6:25", "easing = steps(3, end)"],
    ["`linear(…)` with percentages", "easing linear(0, 0.25 20%, 1)", "6:5-6:34", "easing = linear(0, 0.25 20%, 1)"],
  ])("%s reports only the missing `=`", (_, line, at, fixed) => {
    const field = fixed.split(" = ")[0];
    expect(diagnosticsOf(rimOut(line))).toEqual([{ at, message: `\`${field}\` needs \`=\` before its value: \`${fixed}\`.` }]);
  });

  test("two such lines are each reported on their own line", () => {
    expect(diagnosticsOf(rimOut("frame_rate 120", "easing steps(3, end)"))).toEqual([
      { at: "6:5-6:19", message: "`frame_rate` needs `=` before its value: `frame_rate = 120`." },
      { at: "7:5-7:25", message: "`easing` needs `=` before its value: `easing = steps(3, end)`." },
    ]);
  });

  test("a line that is not a timing field keeps the block message", () => {
    const messages = diagnosticsOf(rimOut("speed fast")).map((d: { message: string }) => d.message);
    expect(messages).toContain("`timing` is a block of fields: `timing { duration = 0.25 }`.");
    expect(messages.filter((message: string) => message.includes("needs `=`"))).toEqual([]);
  });

  test("the colon form and the correct form are unchanged", () => {
    expect(diagnosticsOf(rimOut("easing: cubic-bezier(0.541, 1.65, 0.609, 1.65)"))).toEqual([
      { at: "6:11-6:12", message: "Expected '=' when parsing field, got ':'" },
    ]);
    expect(diagnosticsOf(rimOut("easing = cubic-bezier(0.541, 1.65, 0.609, 1.65)"))).toEqual([]);
  });
});
