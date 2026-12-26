import { describe, expect, it } from "vitest";
import { MAIN_URI, programCompiler } from "./programHarness";
import { CONFIG, divergence, quiet, surface, update } from "./incrementalOracleHarness";

type Edit = [find: string, replace: string];

function expectColdAfter(text: string, edits: Edit[]) {
  const edited = programCompiler({ [MAIN_URI]: text }, CONFIG);
  let program = quiet(() => edited.compile().program);
  edits.forEach(([find, replace], i) => {
    const at = text.indexOf(find);
    expect(at, `${JSON.stringify(find)} is in the script`).toBeGreaterThanOrEqual(0);
    text = update(edited.compiler, text, i + 2, at, at + find.length, replace);
    program = quiet(() => edited.compile().program);
  });
  const cold = programCompiler({ [MAIN_URI]: text }, CONFIG);
  const coldProgram = quiet(() => cold.compile().program);
  expect(divergence(surface(program), surface(coldProgram))).toBeUndefined();
  const treeOf = ({ compiler }: typeof cold) => compiler.documents.tree(MAIN_URI)!.toString();
  expect(treeOf(edited) === treeOf(cold), "the edited tree is the cold one").toBe(true);
}

const armLine = (loop: string, k: number) => `  V${k} {cycle | local n = 0 ${loop} ${k} | 0 end}.\n`;

const REPEAT = "repeat n = n + 1 until n == 2";

const LOOPS = [
  REPEAT,
  "while n < 2 do n = n + 1 end",
  "for i = 1, 2 do n = n + i end",
  "for _, v in {1, 2} do n = n + v end",
];

const FILLER = Array.from({ length: 12 }, (_, i) => `  Filler ${i}.\n`).join("");

const ARMS = `scene start\n  First.\n  Second.\n${LOOPS.map(armLine).join("")}end\n`;

describe("loops in alternator arms when the flow around them changes (I-4416)", () => {
  it("a branch line is typed above them", () => {
    expectColdAfter(ARMS, [["scene start\n", "scene start\nbranch extra_branch\n"]]);
  }, 120_000);

  it("a branch line is typed above them, then removed", () => {
    expectColdAfter(ARMS, [
      ["scene start\n", "scene start\nbranch extra_branch\n"],
      ["branch extra_branch\n", ""],
    ]);
  }, 120_000);

  it("their scene is renamed", () => {
    expectColdAfter(ARMS, [["scene start\n", "scene opening\n"]]);
  }, 120_000);

  it("the scene of the function values that hold them is renamed", () => {
    const values = LOOPS.map(
      (loop, k) =>
        `  local f${k} = function() return tostring({cycle | local n = 0 ${loop} ${k} | 0 end}) end\n  Value {f${k}()}.\n`,
    ).join("");
    expectColdAfter(`scene start\n  First.\n${FILLER}${values}end\n`, [
      ["scene start\n", "scene opening\n"],
    ]);
  }, 120_000);
});

const STATEMENTS: Record<string, { write: (k: number) => string; edit: Edit }> = {
  "a loop in a do block": {
    write: (k) => `  do\n    local n${k} = 0\n    repeat\n      n${k} = n${k} + 1\n    until n${k} == 2\n  end\n`,
    edit: ["n2 == 2", "n2 == 3"],
  },
  "a loop in an alternator arm": {
    write: (k) => armLine(REPEAT, k),
    edit: ["n == 2 2 |", "n == 3 2 |"],
  },
  "a glued line": {
    write: (k) => `  hero: Glued ${k} ..\n  .. more ${k}.\n\n`,
    edit: ["more 2.", "more 5."],
  },
  "a function value": {
    write: (k) => `  local f${k} = function(x) return x + ${k} end\n  Value {f${k}(1)}.\n`,
    edit: ["x + 2 end", "x + 5 end"],
  },
};

const OPEN_A_SCENE_ABOVE: Edit = ["store out = 0\n", "scene opening\nHello there.\nstore out = 0\n"];

describe("generated names of statements that return to the story (I-4416)", () => {
  for (const [name, { write, edit }] of Object.entries(STATEMENTS)) {
    it(`${name}: named in an earlier compile, and others took those names since`, () => {
      const rest = `${FILLER}${write(1)}`;
      expectColdAfter(
        `store out = 0\nscene start\n  First.\n${write(0)}${rest}${FILLER}${write(2)}${write(3)}  Last.\nend\n`,
        [
          [rest, `end\n${rest}`],
          ["  First.\n", `  First.\n${[6, 7, 8, 9].map(write).join("")}`],
          OPEN_A_SCENE_ABOVE,
        ],
      );
    }, 120_000);

    it(`${name}: two lowered at the same offset by different edits`, () => {
      const padding = (length: number) => `  ${"x".repeat(length)}.\n`;
      const distance = write(1).length + FILLER.length;
      expectColdAfter(
        `store out = 0\nscene start\n  First.\nend\n${FILLER}${padding(distance + 5)}${FILLER}${write(1)}${FILLER}${write(2)}${FILLER}`,
        [[padding(distance + 5), padding(5)], edit, OPEN_A_SCENE_ABOVE],
      );
    }, 120_000);
  }
});
