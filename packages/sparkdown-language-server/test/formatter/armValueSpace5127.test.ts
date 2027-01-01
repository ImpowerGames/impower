import { compileScript, describeRoot, errorsOf } from "@impower/sparkdown/test/program/programHarness";
import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";
import { tokenChange } from "./tokenChanges";

const compiled = (text: string) => {
  const { program } = compileScript(text);
  return {
    errors: errorsOf(program).map(([, message]) => message),
    instructions:
      program.chunks &&
      describeRoot(program.chunks)
        .filter((line) => /^\s+\d+: /.test(line))
        .map((line) => line.replace(/function@[-\d,]+/g, "function")),
  };
};

const PRELUDE = `store x = 1
store t = { a = same }

function same(a)
  return a
end

`;

const START = `
scene start
  Done.
end
`;

const PLACES = {
  "a returned set": (arm: string) => `${PRELUDE}function f()\n  return cycle|${arm}|0 end\nend\n${START}`,
  "a returned match": (arm: string) => `${PRELUDE}function f()\n  return match x|1=>${arm}|other=>0 end\nend\n${START}`,
  "story braces": (arm: string) => `${PRELUDE}scene start\n  Value {cycle|${arm}|0 end}.\nend\n`,
  "a store": (arm: string) => `${PRELUDE}store s = cycle|${arm}|0 end\n${START}`,
  "a set run as a statement": (arm: string) => `${PRELUDE}function f()\n  cycle | ${arm} | 0 end\nend\n${START}`,
  "a set written over several lines": (arm: string) => `${PRELUDE}function f()\n  return cycle | 0\n    | ${arm}\n  end\nend\n${START}`,
};

const expectFormat = (source: string, expected: string) => {
  const once = formatSource(source);
  expect(once).toBe(expected);
  expect(formatSource(once)).toBe(once);
  expect(tokenChange(source, once)).toBeUndefined();
  const program = compiled(source);
  expect(program.errors).toEqual([]);
  expect(compiled(once)).toEqual(program);
};

describe("the space between two values of an arm stays (I-5127)", { timeout: 60_000 }, () => {
  test.for(Object.entries(PLACES))("in %s", ([, place]) => {
    for (const arm of [
      'same(6) "A"',
      "same(6) [[A]]",
      "same(6) `A`",
      "same(6) {}",
      'same"a" "b"',
      'same(6) "A" "B"',
      '-same(6) "A"',
      'same(6) same(7) "A"',
      't.a(1) "A"',
      '{} "A"',
    ]) {
      expect(formatSource(place(arm))).toBe(place(arm));
      expectFormat(place(arm.replaceAll(" ", "   ")), place(arm));
    }
  });

  test("after an assignment, a declaration and a loop's condition", () => {
    const compact = PLACES["a returned set"];
    for (const arm of [
      'x=same(6) "You {x}"',
      "x=same(6) {}",
      'x=same(6),same(7) "A"',
      'x+=same(6) "A"',
      'local y=same(6) "A"',
      'local y,z=same(6),same(7) "A"',
      'repeat x=1 until same(6) "A"',
    ]) {
      expect(formatSource(compact(arm))).toBe(compact(arm));
      expectFormat(compact(arm.replace(/ (?=["{])/, "   ")), compact(arm));
    }
  });

  test("after the condition of a loop written over several lines", () => {
    const loop = PLACES["a set written over several lines"]('repeat\n        x = 1\n      until same(6)   "A"');
    const once = formatSource(loop);
    expect(once).toContain('until same(6) "A"\n');
    expect(compiled(once)).toEqual(compiled(loop));
  });
});

describe("a space that parts no values of an arm goes", { timeout: 60_000 }, () => {
  test.for([
    ['same "A"', 'same"A"'],
    ["same {}", "same{}"],
    ["same (6)", "same(6)"],
    ["same(6) (7)", "same(6)(7)"],
    ["same(6) [1]", "same(6)[1]"],
    ['(same) "A"', '(same)"A"'],
    ['same(6)"A"', 'same(6)"A"'],
    ["same(6) + 1", "same(6)+1"],
    ['same(same(6) "A")', 'same(same(6)"A")'],
    ["{ 1 , 2 }", "{1,2}"],
    ['same(6) --[[ c ]] "A"', 'same(6) --[[ c ]]"A"'],
  ])("%s", ([arm, formatted]) => {
    const compact = PLACES["a returned set"];
    expectFormat(compact(arm!), compact(formatted!));
  });
});

describe("an option with an assignment that has no value yet still formats", { timeout: 60_000 }, () => {
  test.for(["1 =", "1 +=", "repeat x=1 until 1 =", 'same(6) "A" ='])("%s", (arm) => {
    for (const place of [PLACES["a returned set"], PLACES["story braces"]]) {
      const source = place(`${arm} `);
      expect(() => formatSource(source)).not.toThrow();
      const once = formatSource(source);
      expect(tokenChange(source, once)).toBeUndefined();
      expect(formatSource(once)).toBe(once);
    }
  });
});
