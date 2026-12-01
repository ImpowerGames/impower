import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "inmemory:///main.sd";

const programOf = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: false,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program as any;
};

const diagnosticsOf = (text: string) => {
  const program = programOf(text);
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

  test("a line that is not a field at all keeps the block message", () => {
    const messages = diagnosticsOf(rimOut("fast")).map((d: { message: string }) => d.message);
    expect(messages).toContain("`timing` is a block of fields: `timing { duration = 0.25 }`.");
    expect(messages.filter((message: string) => message.includes("needs `=`"))).toEqual([]);
  });

  test("an unknown name written without `=` is reported as an unknown field on its own line", () => {
    expect(diagnosticsOf(rimOut("speed fast"))).toEqual([{ at: "6:5-6:15", message: "Unknown morph field `speed`." }]);
  });

  test("the reproduction keeps the block's assigned fields in the compiled timing", () => {
    expect(programOf(rimOut("easing cubic-bezier(0.541, 1.65, 0.609, 1.65)")).context.morph.rim_out.timing).toEqual({
      trigger: "change",
      duration: 0.08,
    });
  });

  test("an assigned field beside a mistyped one is still validated", () => {
    expect(diagnosticsOf(rimOut("easing ease-in", "frame_rate = 0"))).toEqual([
      { at: "6:5-6:19", message: "`easing` needs `=` before its value: `easing = ease-in`." },
      { at: "7:18-7:19", message: "`frame_rate` is a number of frames a second greater than 0, such as `frame_rate = 60`." },
    ]);
  });

  test("a child of a change morph with a mistyped field is not told it needs keyframes", () => {
    const source = `${rimOut("frame_rate 120")}\nmorph rim_in as rim_out {\n  method = match\n}\n`;
    expect(diagnosticsOf(source)).toEqual([{ at: "6:5-6:19", message: "`frame_rate` needs `=` before its value: `frame_rate = 120`." }]);
  });

  test("an appear morph with a mistyped field and no keyframes still needs keyframes", () => {
    const source = `morph rim_out {\n  method = match\n  timing {\n    trigger = appear\n    frame_rate 120\n  }\n}\n`;
    expect(diagnosticsOf(source)).toEqual([
      { at: "5:5-5:19", message: "`frame_rate` needs `=` before its value: `frame_rate = 120`." },
      { at: "1:7-1:14", message: "A morph needs at least two keyframes to move between." },
    ]);
  });

  test("a mistyped field beside an unknown line is still reported, and the unknown name too", () => {
    expect(diagnosticsOf(rimOut("frame_rate 120", "speed fast"))).toEqual([
      { at: "6:5-6:19", message: "`frame_rate` needs `=` before its value: `frame_rate = 120`." },
      { at: "7:5-7:15", message: "Unknown morph field `speed`." },
    ]);
  });

  test("two mistyped fields on one line separated by `;` are reported separately", () => {
    expect(diagnosticsOf(rimOut("frame_rate 120; easing steps(3, end)"))).toEqual([
      { at: "6:5-6:19", message: "`frame_rate` needs `=` before its value: `frame_rate = 120`." },
      { at: "6:21-6:41", message: "`easing` needs `=` before its value: `easing = steps(3, end)`." },
    ]);
  });

  test("a genuinely unclosed parenthesis is still reported", () => {
    const unclosed = diagnosticsOf(rimOut("easing steps(3, end")).map((d: { message: string }) => d.message);
    expect(unclosed).toContain("Missing ')' to close the function's parameter list");
    const between = diagnosticsOf(rimOut("frame_rate 120; easing = steps(3, end; duration 0.08")).map((d: { message: string }) => d.message);
    expect(between.some((message: string) => message.startsWith("Missing ')' to close the function's parameter list"))).toBe(true);
    expect(between).toContain("`frame_rate` needs `=` before its value: `frame_rate = 120`.");
  });

  test("the colon form and the correct form are unchanged", () => {
    expect(diagnosticsOf(rimOut("easing: cubic-bezier(0.541, 1.65, 0.609, 1.65)"))).toEqual([
      { at: "6:11-6:12", message: "Expected '=' when parsing field, got ':'" },
    ]);
    expect(diagnosticsOf(rimOut("easing = cubic-bezier(0.541, 1.65, 0.609, 1.65)"))).toEqual([]);
  });
});
