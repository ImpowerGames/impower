import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";

const URI = "inmemory:///main.sd";

const script = (line: string) =>
  ["scene start", "  choose", line, "      Body.", "      done", "  end", "end", ""].join("\n");

const displayScript = (line: string) => ["scene start", line, "  done", "end", ""].join("\n");

const NOT_CLOSED = /^This `(\[\[|\(\()` opens no directive, because no `(\]\]|\)\))` closes it before the line ends or a choice's square bracket starts or ends/;

const reported = (text: string) => {
  const compiler = testCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" } as any],
  });
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  return (program.diagnostics?.[URI] ?? []).flatMap((d: any) => {
    const message = (typeof d.message === "string" ? d.message : d.message.value) as string;
    return NOT_CLOSED.test(message) ? [{ severity: d.severity, range: d.range, message }] : [];
  });
};

const unclosed = (text: string) => {
  const lines = text.split("\n");
  return reported(text).map(({ severity, range }) => {
    const line = lines[range.start.line]!;
    return `${severity === 2 ? "warning" : severity}:${range.start.character}:${line.slice(range.start.character, range.end.character)}`;
  });
};

describe("an opener with no closer in its part of the line is text, and warns that the directive is not closed (I-2337)", () => {
  test.each([
    ["at a display line's end", "  [[mia with shake", ["warning:2:[["]],
    ["after words at a display line's end", "  Hello ((play music theme", ["warning:8:(("]],
    ["after a closed directive", "  Hello [[mia]] and [[bunny", ["warning:20:[["]],
    ["at a choice bracket", "    + Go ((a [x] b)) now", ["warning:9:(("]],
    ["inside the choice brackets", "    + Go [((play music] now", ["warning:10:(("]],
    ["at a choice line's end after the brackets", "    + Go [x] [[mia with shake", ["warning:13:[["]],
    ["at a divert", "    + Go [x] [[mia with shake -> next", ["warning:13:[["]],
    ["in a run of openers", "    + Go (((a [x] b)) now", ["warning:9:(("]],
    ["right after a choice's opening bracket", "    + Go [[[a b] now", ["warning:10:[["]],
    ["right after an escaped bracket", "  Go \\[[[a", ["warning:7:[["]],
  ])("%s: `%s`", (_label, line, expected) => {
    const text = line.trimStart().startsWith("+") ? script(line) : displayScript(line);
    expect(unclosed(text)).toEqual(expected);
  });

  test.each([
    "  [[show portrait bunny",
    "  [[show portrait bunny~{mood}",
    "  [[hide portrait",
    "  [[animate portrait with shake",
    "  [[load Other",
    "  [[open hud",
    "  [[close hud",
    "  [[open menu to hud",
    "  [[clear hud",
    "  [[play intro",
    "  ((play music theme",
    "  ((stop music",
    "  ((fade music to 0.5",
    "  ((queue music theme",
    "  ((await music",
  ])("each kind of directive warns on its opener: `%s` (I-1596)", (line) => {
    const opener = line.trim().slice(0, 2);
    const closer = opener === "[[" ? "]]" : "))";
    expect(reported(displayScript(line))).toEqual([
      {
        severity: 2,
        range: { start: { line: 1, character: 2 }, end: { line: 1, character: 4 } },
        message: `This \`${opener}\` opens no directive, because no \`${closer}\` closes it before the line ends or a choice's square bracket starts or ends, so the game shows it as text. Close it inside the same part of the line.`,
      },
    ]);
  });

  test("a closed directive with a computed layer does not warn", () => {
    expect(reported(displayScript("  [[show portrait bunny~{mood}]]"))).toEqual([]);
  });

  test.each([
    ["a closed directive", "  [[mia with shake]]"],
    ["a closed directive in a choice", "    + Go [x] ((play music theme)) now"],
    ["an escaped opener", "  \\[[mia with shake"],
    ["an opener in raw text", "  `[[mia with shake`"],
    ["a single bracket", "  Go (left) or [right"],
  ])("%s does not warn: `%s`", (_label, line) => {
    const text = line.trimStart().startsWith("+") ? script(line) : displayScript(line);
    expect(unclosed(text)).toEqual([]);
  });
});
