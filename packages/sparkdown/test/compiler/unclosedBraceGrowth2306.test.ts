import { CompileStack } from "@impower/textmate-grammar-tree/src/compiler/classes/CompileStack";
import { GrammarState } from "@impower/textmate-grammar-tree/src/grammar/classes/GrammarState";
import vstm from "vscode-textmate";
import { describe, expect, test, vi } from "vitest";
import { createSparkdownParser } from "../../src/compiler/syntax/parser";
import { parseSource } from "./grammarSnapshot";
import { createRegistry } from "./vscodeGrammarSnapshot";

const BRACES = 2000;

const FEW = 500;

const PLACES: [string, (unit: string) => string][] = [
  ["a display line", (unit) => `scene start\n  A${unit.repeat(BRACES)}\nend\n`],
  ["a choice start", (unit) => `scene start\n  choose\n    + ${unit.repeat(BRACES)}\n      done\n  end\nend\n`],
];

const timeRun = (read: () => unknown) => {
  const t0 = performance.now();
  read();
  return performance.now() - t0;
};

const comparePaired = (
  baseline: () => unknown,
  candidate: () => unknown,
  {
    rounds = 5,
    slackMs = 0,
    measure = timeRun,
  }: {
    rounds?: number;
    slackMs?: number;
    measure?: (read: () => unknown) => number;
  } = {},
) => {
  const pairs: { baselineMs: number; candidateMs: number; ratio: number }[] = [];
  for (let i = 0; i < rounds; i++) {
    let baselineMs: number;
    let candidateMs: number;
    if (i % 2 === 0) {
      baselineMs = measure(baseline);
      candidateMs = measure(candidate);
    } else {
      candidateMs = measure(candidate);
      baselineMs = measure(baseline);
    }
    const ratio = candidateMs <= slackMs ? 0 : (candidateMs - slackMs) / Math.max(baselineMs, 0.01);
    pairs.push({ baselineMs, candidateMs, ratio });
  }
  const sorted = [...pairs].sort((a, b) => a.ratio - b.ratio);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  return { median, pairs };
};

const formatPairs = (
  baselineLabel: string,
  candidateLabel: string,
  result: ReturnType<typeof comparePaired>,
) =>
  `median ratio ${result.median.ratio.toFixed(2)}x (${baselineLabel} ${result.median.baselineMs.toFixed(2)}ms, ${candidateLabel} ${result.median.candidateMs.toFixed(2)}ms; pairs: ${result.pairs.map((p) => `${p.baselineMs.toFixed(1)}/${p.candidateMs.toFixed(1)}`).join(", ")})`;

const LONG_LINES: [string, (items: number) => string][] = [
  ["unclosed braces", (n) => `  A${" {b".repeat(n)}`],
  ["closed braces", (n) => `  A${" {b}".repeat(n)}`],
  ["a sum", (n) => `  A {b${" + b".repeat(n)}}`],
  ["comparisons joined by and", (n) => `  A {${"b == c and ".repeat(n)}b}`],
  ["call arguments", (n) => `  A {f(${"b, ".repeat(n)}b)}`],
  ["call arguments with longer names", (n) => `  A {f(${"value, ".repeat(n)}value)}`],
  ["a dotted path", (n) => `  A {${"b.".repeat(n)}b}`],
  ["joined strings", (n) => `  A {${'"x" .. '.repeat(n)}"x"}`],
  ["a method chain", (n) => `  A {a${":m()".repeat(n)}}`],
  ["an index chain", (n) => `  A {a${"[b]".repeat(n)}}`],
  ["table fields", (n) => `  A {{${"b = 1, ".repeat(n)}}}`],
  ["a local's sum", (n) => `  local x = b${" + b".repeat(n)}`],
  ["a local's call", (n) => `  local x = f(${"b, ".repeat(n)}b)`],
  ["if expressions", (n) => `  local x = ${"if a then b else ".repeat(n)}c`],
  ["action text", (n) => `  A${" word".repeat(n)}`],
  ["dialogue text", (n) => `  NARRATOR: ${"word ".repeat(n)}`],
];

const TEXT_LINES = LONG_LINES.filter(([name]) => name === "action text" || name === "dialogue text");

const inScene = (line: string) => `scene start\n${line}\nend\n`;

const NON_ASCII_SCAN = "[^\\x00-\\x7f]";

const scannedForNonAscii = (read: () => unknown) => {
  const test = RegExp.prototype.test;
  let scanned = 0;
  RegExp.prototype.test = function (this: RegExp, text: string) {
    if (this.source === NON_ASCII_SCAN) scanned += text.length;
    return test.call(this, text);
  };
  try {
    read();
  } finally {
    RegExp.prototype.test = test;
  }
  return scanned;
};

const positionWork = (read: () => unknown) => {
  const NativeRegExp = globalThis.RegExp;
  const charCodeAt = String.prototype.charCodeAt;
  let compiled = 0;
  let characters = 0;
  globalThis.RegExp = new Proxy(NativeRegExp, {
    construct(target, args, newTarget) {
      compiled++;
      return Reflect.construct(target, args, newTarget);
    },
  });
  String.prototype.charCodeAt = function (this: string, at: number) {
    characters++;
    return charCodeAt.call(this, at);
  };
  try {
    read();
  } finally {
    globalThis.RegExp = NativeRegExp;
    String.prototype.charCodeAt = charCodeAt;
  }
  return { compiled, characters };
};

const quietly = <T>(read: () => T) => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    return read();
  } finally {
    warn.mockRestore();
  }
};

describe("comparePaired tolerates isolated load spikes while catching quadratic growth (#2839)", () => {
  test("passes linear growth when isolated load spikes hit one or two candidate samples", () => {
    const baseline = () => "baseline";
    const candidate = () => "candidate";
    const baselineTimings = [30, 32, 31, 30, 33];
    const candidateTimings = [125, 420, 128, 390, 130];
    let bi = 0;
    let ci = 0;
    const result = comparePaired(baseline, candidate, {
      rounds: 5,
      slackMs: 20,
      measure: (fn) => (fn === baseline ? baselineTimings[bi++]! : candidateTimings[ci++]!),
    });
    expect(result.median.ratio).toBeLessThan(6);
  });

  test("passes linear growth under sustained runner load affecting both sides", () => {
    const baseline = () => "baseline";
    const candidate = () => "candidate";
    const baselineTimings = [90, 96, 93, 90, 99];
    const candidateTimings = [375, 390, 384, 370, 405];
    let bi = 0;
    let ci = 0;
    const result = comparePaired(baseline, candidate, {
      rounds: 5,
      slackMs: 20,
      measure: (fn) => (fn === baseline ? baselineTimings[bi++]! : candidateTimings[ci++]!),
    });
    expect(result.median.ratio).toBeLessThan(6);
  });

  test("fails quadratic growth even when load spikes slow down one or two baseline samples", () => {
    const baseline = () => "baseline";
    const candidate = () => "candidate";
    const baselineTimings = [30, 300, 31, 250, 32];
    const candidateTimings = [500, 510, 520, 505, 515];
    let bi = 0;
    let ci = 0;
    const result = comparePaired(baseline, candidate, {
      rounds: 5,
      slackMs: 20,
      measure: (fn) => (fn === baseline ? baselineTimings[bi++]! : candidateTimings[ci++]!),
    });
    expect(result.median.ratio).toBeGreaterThan(6);
  });
});

describe("the tree parser reads a long line in time linear in its length (#2306)", () => {
  test.each(PLACES)("%s of 2,000 unclosed braces takes less than four times the same line with each brace closed", (_where, source) => {
    parseSource("scene start\n  A {b} {b\nend\n");
    const closedSource = source(" {b}");
    const unclosedSource = source(" {b");
    const result = comparePaired(
      () => parseSource(closedSource),
      () => parseSource(unclosedSource),
      { slackMs: 40 },
    );
    expect(result.median.ratio, formatPairs("closed", "unclosed", result)).toBeLessThan(4);
  });

  test("it counts each node it emits in time that does not grow with the rules open around it", () => {
    const makeStack = (open: number) => {
      const stack = new CompileStack();
      for (let i = 0; i < open; i++) {
        stack.push(i, i, 0);
        stack.increment();
      }
      return stack;
    };
    const few = makeStack(2);
    const many = makeStack(BRACES);
    const rounds = 5;
    const result = comparePaired(
      () => {
        for (let k = 0; k < 20000; k++) {
          few.increment();
        }
      },
      () => {
        for (let k = 0; k < 20000; k++) {
          many.increment();
        }
      },
      { rounds, slackMs: 5 },
    );
    const emitted = BRACES + rounds * 20000;
    expect(many.childCount(0), "the outermost entry counts every node emitted inside it").toBe(emitted);
    expect(many.childCount(BRACES - 1), "the innermost entry counts the nodes emitted since it opened").toBe(1 + rounds * 20000);
    expect(many.pop()[2], "a closed entry carries its count").toBe(1 + rounds * 20000);
    expect(new CompileStack(many).childCount(0), "a copied stack keeps its counts").toBe(emitted);
    expect(result.median.ratio, formatPairs("2 open", `${BRACES} open`, result)).toBeLessThan(4);
  });

  test("it checks a rule for recursion in time that does not grow with the rules open before it", () => {
    quietly(() => {
      const makeState = (open: number) => {
        const state = new GrammarState("");
        for (let i = 0; i < open; i++) {
          state.enter("rule", i, true);
        }
        return state;
      };
      const few = makeState(2);
      const many = makeState(BRACES);
      const result = comparePaired(
        () => {
          for (let k = 0; k < 20000; k++) {
            few.possibleStackOverflow("rule", 2);
          }
        },
        () => {
          for (let k = 0; k < 20000; k++) {
            many.possibleStackOverflow("rule", BRACES);
          }
        },
        { slackMs: 5 },
      );
      expect(many.possibleStackOverflow("rule", BRACES), "a rule not yet tried at a position is allowed").toBe(false);
      many.enter("rule", BRACES);
      many.enter("other", BRACES);
      expect(many.possibleStackOverflow("rule", BRACES), "a rule tried again at the position it is already open at is refused").toBe(true);
      expect(result.median.ratio, formatPairs("2 open", `${BRACES} open`, result)).toBeLessThan(4);
    });
  });

  test.each(LONG_LINES)("%s is scanned for non-ASCII text at most a few times over", (_line, line) => {
    quietly(() => {
      const source = inScene(line(BRACES));
      parseSource(source);
      expect(scannedForNonAscii(() => parseSource(source))).toBeLessThan(4 * source.length);
    });
  });

  test.each(LONG_LINES)(
    "%s of 2,000 items compiles no regex that 500 items did not, and reads its characters as few times over (#4211)",
    (_line, line) => {
      quietly(() => {
        const parser = createSparkdownParser();
        const fewSource = inScene(line(FEW));
        const manySource = inScene(line(BRACES));
        parser.parse(fewSource);
        const few = positionWork(() => parser.parse(fewSource));
        const many = positionWork(() => parser.parse(manySource));
        const read = `${FEW} read ${few.characters}, ${BRACES} read ${many.characters}`;
        expect(few.characters).toBeGreaterThan(0);
        expect.soft(many.compiled, "regexes compiled for the longer line").toBe(0);
        expect.soft(many.characters, read).toBeLessThan(5 * few.characters);
      });
    },
    60000,
  );

  test.each(LONG_LINES)(
    "%s takes less than six times as long with 2,000 items as with 500",
    (_line, line) => {
      quietly(() => {
        const fewSource = inScene(line(FEW));
        const manySource = inScene(line(BRACES));
        parseSource(fewSource);
        const result = comparePaired(
          () => parseSource(fewSource),
          () => parseSource(manySource),
          { slackMs: 20 },
        );
        expect(result.median.ratio, formatPairs(`${FEW}`, `${BRACES}`, result)).toBeLessThan(6);
      });
    },
    60000,
  );
});

describe("VS Code's highlighter reads a long line of story text in time linear in its length (#2306)", () => {
  test.each(TEXT_LINES)(
    "%s takes less than six times as long with 2,000 words as with 500",
    async (_line, line) => {
      const { registry, scopeName } = await createRegistry();
      const highlighter = (await registry.loadGrammar(scopeName))!;
      const scene = highlighter.tokenizeLine("scene start", vstm.INITIAL).ruleStack;
      const highlight = (text: string) => highlighter.tokenizeLine(text, scene);
      const fewLine = line(FEW);
      const manyLine = line(BRACES);
      highlight(fewLine);
      const result = comparePaired(
        () => highlight(fewLine),
        () => highlight(manyLine),
        { slackMs: 20 },
      );
      expect(result.median.ratio, formatPairs(`${FEW}`, `${BRACES}`, result)).toBeLessThan(6);
    },
    60000,
  );
});
