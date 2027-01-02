import { describe, expect, it } from "vitest";
import { coldSurface, cumulativeRun, quiet } from "./incrementalOracleHarness";
import { compileScript, describeRoot, errorsOf, programSession } from "./programHarness";

function loopsAndChooseScreenplay(): string {
  const loops = (pad: string, i: number): string[] => {
    switch (Math.floor(i / 5) % 4) {
      case 0:
        return [`${pad}while heat > ${i * 100} do`, `${pad}  & heat = heat - 1`, `${pad}  if heat < 0 then`, `${pad}    break`, `${pad}  end`, `${pad}end`];
      case 1:
        return [`${pad}for i = 1, ${i} do`, `${pad}  Count {i} of ${i}.`, `${pad}  if i > 1 then`, `${pad}    continue`, `${pad}  end`, `${pad}end`];
      case 2:
        return [`${pad}for k, v in { a = ${i} } do`, `${pad}  local seen = v`, `${pad}  Seen {k} {seen}.`, `${pad}end`];
      default:
        return [`${pad}repeat`, `${pad}  & heat = heat + ${i}`, `${pad}until heat > ${i}`];
    }
  };
  const beats = (pad: string, n: number, tag: string) =>
    Array.from({ length: n }, (_, i) => {
      const id = `${tag.split(" ").join("_")}_${i}`;
      switch (i % 5) {
        case 0:
          return `${pad}HERO: Line ${i} of ${tag}, said aloud.`;
        case 1:
          return loops(pad, i).join("\n");
        case 2:
          return `${pad}Seen {heat} times in ${tag}, beat ${i}.`;
        case 3:
          return [
            `${pad}choose`,
            `${pad}  * label pick_${id}`,
            `${pad}    [Pick ${i}]`,
            `${pad}    Picked ${i} in ${tag}.`,
            `${pad}  + [Pass ${i}]`,
            `${pad}    Passed ${i}.`,
            `${pad}then`,
            `${pad}  label after_${id}`,
            `${pad}  After ${i}, picked {pick_${id}}.`,
            `${pad}end`,
          ].join("\n");
        default:
          return `${pad}A quiet beat ${i} of ${tag}.`;
      }
    });
  return [
    "store trust = 0",
    "store heat = 0",
    "",
    "define character.hero {",
    '  name = "Hero"',
    "}",
    "",
    "scene LOOPS",
    "  The scene begins.",
    "  choose",
    "    + [Go on]",
    "      You go on.",
    ...beats("      ", 20, "the first choice"),
    "    + [Stay]",
    "      You stay.",
    ...beats("      ", 10, "the second choice"),
    "  then",
    ...beats("    ", 60, "the clause"),
    "  end",
    "  -> ENDING",
    "end",
    "",
    "scene ENDING",
    "  Done with {heat}.",
    "  done",
    "end",
    "",
  ].join("\n");
}

const LOOP_LINES = [
  "HERO: A new line of dialogue.",
  "A new line of action.",
  "local heat = 5",
  "& heat = heat + 1",
  "end",
  "while heat < 2 do",
  "for i = 1, 2 do",
  "for k, v in { b = 2 } do",
  "repeat",
  "until heat > 0",
  "break",
  "choose",
  "* [A late choice]",
  "then",
];

describe("the oracles over loops and `choose` blocks in long bodies, served from their memos (#1683)", () => {
  it("incremental == cold across many cumulative edits on ONE compiler, half inside the long bodies", () => {
    quiet(() => {
      const text = loopsAndChooseScreenplay();
      expect(coldSurface(text).chunks).not.toBeNull();
      const inserts = ["x", "\n", " ", "1", "}", "{", "{heat}", "// c", "->", "end", ")", "", "HERO:", "-> ENDING", "then", " += 1", "do", "until", "break"];
      const EDIT_COUNT = 80;
      const { failures, chunked, nested, served } = cumulativeRun(text, 0x1683a, EDIT_COUNT, inserts, LOOP_LINES, [], true);
      expect(failures, `incremental-vs-cold divergences:\n${failures.join("\n")}`).toEqual([]);
      expect(chunked, "compiles that built chunks").toBeGreaterThan(EDIT_COUNT / 3);
      expect(nested, "edits inside bodies").toBeGreaterThan(EDIT_COUNT / 4);
      expect(served, "statements served from their memos").toBeGreaterThan(EDIT_COUNT * 10);
    });
  }, 600_000);
});

describe("an edit of a loop's kind around a `break` and a `continue` (I-4159)", () => {
  const KINDS: Record<string, [open: string, close: string]> = {
    while: ["while n < 9 do", "end // loop"],
    for: ["for i = 1, 9 do", "end // loop"],
    "for in": ["for i, v in {7, 8, 9} do", "end // loop"],
    repeat: ["repeat", "until n >= 9"],
  };
  const pairs = Object.keys(KINDS).flatMap((from) =>
    Object.keys(KINDS).filter((to) => to !== from).map((to) => [from, to] as const),
  );

  it.each(pairs)("compiles a `%s` turned into a `%s` as a cold compile does", (from, to) => {
    const [open, close] = KINDS[from]!;
    const text = [
      "store n = 0",
      "scene start",
      `  ${open}`,
      "    & n = n + 1",
      "    do",
      "      local a = n",
      "      if a == 2 then",
      "        continue",
      "      end",
      "      if a == 4 then",
      "        break",
      "      end",
      "    end",
      "    Pass {n}.",
      `  ${close}`,
      "  After {n}.",
      "end",
      "",
    ].join("\n");
    const session = programSession(text);
    session.edit(open, KINDS[to]![0]);
    session.edit(close, KINDS[to]![1]);
    expect(errorsOf(session.program)).toEqual([]);
    const cold = quiet(() => compileScript(session.text).program);
    expect(describeRoot(session.program.chunks!)).toEqual(describeRoot(cold.chunks!));
  });
});
