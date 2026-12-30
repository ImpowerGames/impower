import { describe, expect, test, vi } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { reportText } from "../reportText";

const { CONDITION_THAT_ENDS_BEHIND_END } = vi.hoisted(() => ({ CONDITION_THAT_ENDS_BEHIND_END: "(?=[^\\S\\n]*do\\b)" }));

vi.mock("../../language/sparkdown.language-grammar.json", async (importOriginal) => {
  const { default: grammar } = await importOriginal<{ default: { repository: Record<string, object> } }>();
  const repository = { ...grammar.repository };
  for (const name of ["LuauForCondition", "LuauWhileCondition", "LuauSparkdownExplicitLoopCondition", "LuauSparkdownLoopCondition"]) {
    repository[name] = { ...repository[name], end: CONDITION_THAT_ENDS_BEHIND_END };
  }
  return { default: { ...grammar, repository } };
});

const URI = "inmemory:///main.sd";

function errorsOf(text: string): string[] {
  const compiler = testCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1)
    .map(reportText);
}

const inFunction = (loop: string) => `store s = 0\nfunction f(it)\n  ${loop}\nend\nscene start\n  Done.\nend\n`;
const behindAmpersand = (loop: string) => `store s = 0\nscene start\n  & ${loop}\nend\n`;
const onSceneLines = (header: string) => `store s = 0\nscene start\n  ${header} do\n    & s = 5\n  end\nend\n`;
const notRead = (keyword: string) => [`This \`${keyword}\` statement cannot run here: its line is not read as a \`${keyword}\` statement.`];

describe("a loop whose body the grammar does not read as the loop's is reported (I-4377)", () => {
  test.each([
    ["while", "while cycle | true | false end do s = 5 end"],
    ["for", "for i = 1, cycle | 3 | 4 end do s = i end"],
    ["for", "for a in pairs, function() end do s = a end"],
  ])("a `%s` loop: %s", (keyword, loop) => {
    expect(errorsOf(inFunction(loop))).toEqual(notRead(keyword));
    expect(errorsOf(behindAmpersand(loop))).toEqual(notRead(keyword));
  });

  test("a `while` loop on a scene's lines", () => {
    expect(errorsOf(onSceneLines("while cycle | true | false end"))).toEqual(notRead("while"));
  });

  test("one whose body is read is not", () => {
    for (const loop of ["while s < 5 do s = 5 end", "for i = 1, 3 do s = i end", "for a in pairs, (function() end) do s = a end"]) {
      expect(errorsOf(inFunction(loop)), loop).toEqual([]);
      expect(errorsOf(behindAmpersand(loop)), loop).toEqual([]);
      expect(errorsOf(onSceneLines(loop.slice(0, loop.lastIndexOf(" do ")))), loop).toEqual([]);
    }
  });
});
