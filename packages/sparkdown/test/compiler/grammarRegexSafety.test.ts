import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import onig from "vscode-oniguruma";
import { describe, expect, test, vi } from "vitest";
import { RegExpMatcher } from "@impower/textmate-grammar-tree/src/grammar/classes/RegExpMatcher";
import { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { parseSource } from "./grammarSnapshot";
import { measureGrowth } from "./timingGrowth";
import { tokenize } from "./vscodeGrammarSnapshot";

const __dirname = dirname(fileURLToPath(import.meta.url));
const GRAMMAR_PATH = join(
  __dirname,
  "../../language/sparkdown.language-grammar.json",
);

const grammar = JSON.parse(readFileSync(GRAMMAR_PATH, "utf8"));

function collectPatterns(): { where: string; source: string }[] {
  const out: { where: string; source: string }[] = [];
  const walk = (node: unknown, path: string) => {
    if (Array.isArray(node)) {
      node.forEach((v, i) => walk(v, `${path}[${i}]`));
    } else if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (
          typeof v === "string" &&
          (k === "match" || k === "begin" || k === "end" || k === "while")
        ) {
          out.push({ where: `${path}.${k}`, source: v });
        } else {
          walk(v, `${path}.${k}`);
        }
      }
    }
  };
  walk(grammar, "$");
  return out;
}

describe("grammar regex safety (#280)", () => {
  test("no pattern quantifies a group containing a nullable whitespace-star alternative", () => {
    const bombArm = String.raw`|[^\S\n\r]*)`;
    const bombArmFirst = String.raw`([^\S\n\r]*|`;
    const offenders = collectPatterns().filter(
      ({ source }) =>
        source.includes(bombArm + "*") ||
        source.includes(bombArm + "+") ||
        source.includes(bombArmFirst),
    );
    expect(
      offenders.map((o) => o.where),
      "quantified groups must not contain a nullable whitespace-star alternative " +
        "(each iteration must consume at least one character, uniquely)",
    ).toEqual([]);
  });

  test("TextDirective fails fast on a deeply indented or unclosed paren line", () => {
    const source = grammar.repository?.TextDirective?.match;
    expect(source, "TextDirective.match exists").toBeTruthy();
    const re = new RegExp(source, "muy");
    for (const line of [" ".repeat(28) + "[Seen 7:21 PM]", "(" + "a ".repeat(1000) + "unclosed"]) {
      re.lastIndex = 0;
      const t0 = performance.now();
      const result = re.exec(line);
      const ms = performance.now() - t0;
      expect(result).toBeNull();
      expect(ms, `TextDirective took ${ms.toFixed(1)}ms on the adversarial line`).toBeLessThan(250);
    }
  });

  test("a line of commands fails fast on many spaces between a command and text", () => {
    for (const [key, command] of [
      ["ImageLine", "[[show bg]]"],
      ["AudioLine", "((play chime))"],
      ["ImageAndAudioLine", "[[show bg]]"],
    ] as const) {
      const re = new RegExp(grammar.repository[key].match, "muy");
      expect(re.test(command + " ".repeat(30)), key).toBe(true);
      re.lastIndex = 0;
      const t0 = performance.now();
      const read = re.test(command + " ".repeat(30) + "She left.");
      const ms = performance.now() - t0;
      expect(read, key).toBe(false);
      expect(ms, `${key} took ${ms.toFixed(1)}ms`).toBeLessThan(250);
    }
  });

  test("a line of commands fails fast on many escapes in a command that nothing closes", () => {
    for (const [key, opener, closer] of [
      ["ImageLine", "[[show ", "]]"],
      ["AudioLine", "((play ", "))"],
      ["ImageAndAudioLine", "[[show ", "]]"],
    ] as const) {
      const re = new RegExp(grammar.repository[key].match, "muy");
      const open = opener + "\\a".repeat(30);
      expect(re.test(open + closer), key).toBe(true);
      re.lastIndex = 0;
      expect(re.test(open + "\\" + closer), key).toBe(true);
      re.lastIndex = 0;
      const t0 = performance.now();
      const read = re.test(open);
      const ms = performance.now() - t0;
      expect(read, key).toBe(false);
      expect(ms, `${key} took ${ms.toFixed(1)}ms`).toBeLessThan(250);
    }
  });

  test("InlineDialogue and BlockDialogue stay linear on escaped colons inside 1-, 2-, and 3-backtick raw spans", () => {
    const rep = "a\\:".repeat(200);
    const cases: readonly (readonly [string, boolean, boolean])[] = [
      [`Alice (\`${rep}\`): hi`, true, false],
      [`Alice (\`\`${rep}\`\`)`, false, false],
      [`Alice (\`\`\`${rep}\`\`\`): hi`, true, false],
      [`Alice (\`\`\`${rep}\`\`\` `, false, false],
      [`Alice (\`${rep}\`):`, true, true],
      [`Alice (\`${rep}\` b: c)`, false, false],
    ];
    for (const key of ["InlineDialogue", "BlockDialogue"] as const) {
      const source = grammar.repository?.[key]?.begin;
      expect(source, `${key}.begin exists`).toBeTruthy();
      const re = new RegExp(source, "muy");
      for (const [line, expectInline, expectBlock] of cases) {
        re.lastIndex = 0;
        const t0 = performance.now();
        const match = re.exec(line);
        const ms = performance.now() - t0;
        const shouldMatch = key === "InlineDialogue" ? expectInline : expectBlock;
        expect(Boolean(match), `${key}.begin match outcome on ${line.slice(0, 30)}`).toBe(shouldMatch);
        expect(ms, `${key}.begin took ${ms.toFixed(1)}ms on ${line.slice(0, 30)}`).toBeLessThan(250);
      }
    }
  });

  test("TextDirective, InlineDialogue, and BlockDialogue stay linear on repeated block comments and 4+/5+-backtick runs", () => {
    const inlineRe = new RegExp(grammar.repository.InlineDialogue.begin, "muy");
    const blockRe = new RegExp(grammar.repository.BlockDialogue.begin, "muy");
    const textDirRe = new RegExp(grammar.repository.TextDirective.match, "muy");

    const commentRep = "/*a*/".repeat(250);
    const emptyCommentRep = "/**/".repeat(250);
    const raw4 = "a````".repeat(250);
    const raw5 = "a`````".repeat(250);
    const adj2 = "``a``".repeat(250);
    const adj3 = "```a```".repeat(250);

    const cases: readonly (readonly [string, string, boolean, boolean, boolean])[] = [
      ["unclosed block comments", `Alice (a: ${commentRep}`, true, true, false],
      ["closed outer unclosed inner comments", `Alice (a: (${commentRep})`, false, false, false],
      ["closed brackets that hold colons", `Alice ${"(a:b) ".repeat(250)}`, false, false, true],
      ["unclosed brackets", `Alice ${"(a ".repeat(250)}`, false, false, false],
      ["unclosed brackets before a closed one and a colon", `Alice ${"(a ".repeat(250)}b): hi`, false, false, false],
      ["empty block comments", `Alice (a: ${emptyCommentRep}`, true, true, false],
      ["closed block comments bare directive", `Alice (a: ${commentRep}): hi`, false, false, true],
      ["1-bt + 4-bt unclosed", `Alice (\`${raw4}`, false, false, false],
      ["2-bt + 4-bt unclosed", `Alice (\`\`${raw4}`, false, false, false],
      ["3-bt + 5-bt unclosed", `Alice (\`\`\`${raw5}`, false, false, false],
      ["1-bt + 4-bt after colon closed", `Alice (a: \`${raw4}\`)`, false, false, true],
      ["adjacent 2-bt before colon", `Alice (${adj2}: hi)`, false, false, true],
      ["adjacent 3-bt before colon", `Alice (${adj3}: hi)`, false, false, true],
      ["adjacent 2-bt after colon", `Alice (a: ${adj2}`, true, false, false],
      ["adjacent 3-bt after colon", `Alice (a: ${adj3}`, true, false, false],
    ];

    for (const [label, line, expectInline, expectBlock, expectTextDir] of cases) {
      for (const [name, re, startIdx, expected] of [
        ["InlineDialogue.begin", inlineRe, 0, expectInline],
        ["BlockDialogue.begin", blockRe, 0, expectBlock],
        ["TextDirective.match", textDirRe, line.indexOf("("), expectTextDir],
      ] as const) {
        re.lastIndex = startIdx;
        const t0 = performance.now();
        const match = re.exec(line);
        const ms = performance.now() - t0;
        expect(Boolean(match), `${name} match outcome on ${label}`).toBe(expected);
        expect(ms, `${name} took ${ms.toFixed(1)}ms on ${label}`).toBeLessThan(250);
      }
    }
  });

  test("every grammar pattern completes quickly on whitespace-heavy adversarial lines", () => {
    const adversarials = [
      " ".repeat(28) + "[Seen 7:21 PM]",
      " ".repeat(28) + "x".repeat(20),
      "\t".repeat(28) + "(",
      " ".repeat(28) + "= < unclosed",
    ];
    const slow: string[] = [];
    for (const { where, source } of collectPatterns()) {
      const matcher = new RegExpMatcher(source);
      if (where.endsWith(".end")) matcher.backReferences = new Array(10).fill(" ");
      for (let warm = 0; warm < 2; warm++) matcher.test("warm", 0);
      for (const line of adversarials) {
        const t0 = performance.now();
        matcher.test(line, 0);
        if (performance.now() - t0 > 100) {
          slow.push(`${where} on ${JSON.stringify(line.slice(0, 20))}...`);
          break;
        }
      }
    }
    expect(slow, "patterns exceeding 100ms on adversarial lines").toEqual([]);
  });
});

const CHOICE_CLOSE_SEARCHES: [string, string, "begin" | "match", string][] = [
  ["unclosed braces in a suppression", "ChoiceSuppression", "begin", "[" + "{".repeat(20000) + " -> next]"],
  ["unclosed `{1` in a suppression", "ChoiceSuppression", "begin", "[a" + " {1".repeat(20000) + " -> next]"],
  [
    "interpolations in a suppression with no `]` and a comment that closes",
    "ChoiceSuppression",
    "begin",
    "[a" + " {1}".repeat(30000) + " -> next /* c */",
  ],
  ["comment openers in a text command", "ChoiceStartTextContent", "match", "Go <wait" + " /*".repeat(8000) + " now"],
  ["comment openers in an audio command", "ChoiceStartTextContent", "match", "Go ((a" + " /*".repeat(8000) + " now"],
  ["escaped comment openers in a closed text command", "ChoiceStartTextContent", "match", "Go <wait " + "\\/*".repeat(16000) + "> now"],
  [
    "escaped comment openers in a closed text command in a suppression",
    "ChoiceOnlyTextContent",
    "match",
    "Go <wait " + "\\/*".repeat(16000) + "> now",
  ],
  [
    "escaped comment openers in a closed text command in inner text",
    "ChoiceInnerTextContent",
    "match",
    "Go <wait " + "\\/*".repeat(16000) + "> now",
  ],
  ["unclosed braces in choice start text", "ChoiceStartTextContent", "match", "Go" + " {".repeat(40000) + " now"],
  ["unclosed braces in a suppression's text", "ChoiceOnlyTextContent", "match", "Go" + " {".repeat(40000) + " now"],
  ["unclosed braces in choice inner text", "ChoiceInnerTextContent", "match", "Go" + " {".repeat(40000) + " now"],
  ["unclosed braces in a styled span", "ChoiceStartSpanText", "match", "Go" + " {".repeat(40000) + " now"],
];

const LONG_RUN_PLACES: [string, (run: string) => string][] = [
  ["a display line", (run) => `scene start\n  ${run}\nend\n`],
  ["choice start text", (run) => `scene start\n  choose\n    + ${run}\n      done\n  end\nend\n`],
  ["a suppression's text", (run) => `scene start\n  choose\n    + [${run}]\n      done\n  end\nend\n`],
  ["choice inner text", (run) => `scene start\n  choose\n    + [a] ${run}\n      done\n  end\nend\n`],
];

const LONG_RUNS = ["*", "/", "_", "-", "^", "~", ":", "`"].flatMap((mark) =>
  LONG_RUN_PLACES.map(([where, at]) => [mark, where, (n: number) => at(`A ${mark.repeat(n)}x`)] as const),
);

const MARK_LINES: [what: string, open: string, unit: string][] = [
  ["unclosed stars", "", "*a "],
  ["unclosed double stars", "", "**a "],
  ["unclosed slashes", "", "/a "],
  ["unclosed underscores", "", "_a "],
  ["unclosed dashes", "", "-a "],
  ["unclosed carets", "", "^a "],
  ["unclosed tildes", "", "~~a "],
  ["unclosed colons", "", "::a "],
  ["stars inside words", "", "a*"],
  ["stars that neither open nor close", "", "* "],
];

const SPAN_LINES: [what: string, open: string, unit: string][] = [
  ...MARK_LINES,
  ["backticks", "", "`a "],
  ["every mark left open", "", "*a /b _c -d ^e ~~f ::g "],
  ["a span open over closed spans", "*a", " /b/"],
  ["a span open over interpolations", "*a", " {x}"],
  ["a span open over escaped text command ends", "*a <b", " \\>"],
  ["a span open over comments", "*a", " /* c */"],
  ["a span open over code spans", "*a", " `c`"],
  ["a span open over unclosed braces", "*a", " {"],
];

const SPAN_LINE_PLACES = LONG_RUN_PLACES.slice(0, 2);

const lineCases = (lines: typeof SPAN_LINES, places: typeof SPAN_LINE_PLACES) =>
  lines.flatMap(([what, open, unit]) =>
    places.map(
      ([where, at]) => [what, where, (n: number) => at(`A ${open}${unit.repeat(Math.floor(n / unit.length))}`)] as const,
    ),
  );

const DISPLAY_LINE = SPAN_LINE_PLACES.slice(0, 1);

describe("a line of open, nested or unmatched marks is read in time linear in its length (#2196)", () => {
  test.each([...lineCases(SPAN_LINES, DISPLAY_LINE), ...lineCases(MARK_LINES, SPAN_LINE_PLACES.slice(1))])(
    "%s in %s, in the tree parser, grows less than eightfold from 4,000 characters to 16,000",
    async (_what, _where, line) => {
      const result = await growth(parseSource, line);
      expect(result.ok, result.summary).toBe(true);
    },
  );

  test.each(lineCases(MARK_LINES, DISPLAY_LINE))(
    "%s in %s, in vscode-textmate, grows less than eightfold from 4,000 characters to 16,000",
    async (_what, _where, line) => {
      const result = await growth(tokenize, line);
      expect(result.ok, result.summary).toBe(true);
    },
  );
});

const growth = async (read: (source: string) => unknown, line: (n: number) => string) => {
  await read("scene start\n  A *a* b\nend\n");
  const shortInput = line(4000);
  const longInput = line(16000);
  return measureGrowth(
    () => read(shortInput),
    () => read(longInput),
    { shortRuns: 4, maxRatio: 8, slackMs: 40 },
  );
};

const COMMENT_RUNS: [what: string, before: string, after: string][] = [
  ["comments before one over two lines", "", "/* b\n        c */ Text."],
  ["comments between two over two lines", "/* a\n        b */ ", "/* c\n        d */ Text."],
  ["comments after one over two lines", "/* a\n        b */ ", "Text."],
  ["comments after one over two lines, with no text", "/* a\n        b */ ", ""],
];

describe("a run of comments in a block that opens after other text is read in time linear in its length (#4054)", () => {
  const block = (cue: string, before: string, after: string) => (n: number) =>
    `scene start\n  cycle\n    ${cue}\n        ${before}${"/* a */ ".repeat(Math.floor(n / 8))}${after}\n  end\nend\n`;

  test.each(COMMENT_RUNS)(
    "%s, in the tree parser, grow less than eightfold from 4,000 characters to 16,000",
    async (_what, before, after) => {
      const result = await growth(parseSource, block("| GUIDE:", before, after));
      expect(result.ok, result.summary).toBe(true);
    },
  );

  test.each(COMMENT_RUNS)(
    "%s, in vscode-textmate, take less than twice as long as under a cue on a line of its own",
    async (_what, before, after) => {
      const ownLine = block("|\n      GUIDE:", before, after)(16000);
      const midLine = block("| GUIDE:", before, after)(16000);
      await tokenize(block("| GUIDE:", before, after)(40));
      const result = await measureGrowth(
        () => tokenize(ownLine),
        () => tokenize(midLine),
        { maxRatio: 2, slackMs: 40 },
      );
      expect(result.ok, result.summary).toBe(true);
    },
  );
});

describe("a run of one mark is read in time linear in its length (#2196)", () => {
  test.each(LONG_RUNS)("%s in %s, in the tree parser, grows less than eightfold from 4,000 marks to 16,000", async (_mark, _where, line) => {
    const result = await growth(parseSource, line);
    expect(result.ok, result.summary).toBe(true);
  });

  test.each(LONG_RUNS.filter(([mark]) => mark !== "_"))(
    "%s in %s, in vscode-textmate, grows less than eightfold from 4,000 marks to 16,000",
    async (_mark, _where, line) => {
      const result = await growth(tokenize, line);
      expect(result.ok, result.summary).toBe(true);
    },
  );

  test.each(LONG_RUNS.filter(([mark]) => mark === "_"))(
    "%s in %s, in vscode-textmate, finishes for 8,000 underscores",
    async (_mark, _where, line) => {
      await tokenize("scene start\n  A *a* b\nend\n");
      const result = await tokenize(line(8000));
      expect(result.length).toBeGreaterThan(0);
    },
  );
});

const CHOICE_RAW_RULES = ["ChoiceStartRaw", "ChoiceOnlyRaw", "ChoiceInnerRaw"];

const CHOICE_TEXT_SEARCHES: [what: string, rules: string[], open: string, unit: string][] = [
  ["a raw span open over brackets", CHOICE_RAW_RULES, "`a", " [b]"],
  ["a raw span open over closing brackets", CHOICE_RAW_RULES, "`a", " ]b"],
  ["a raw span open over arrows", CHOICE_RAW_RULES, "`a", " -> b"],
  ["a raw span open over unclosed braces", CHOICE_RAW_RULES, "`a", " {b"],
  ["a suppression over code spans holding its closer", ["ChoiceSuppression"], "[a", " `]`"],
  ["a suppression over unclosed backticks before closers", ["ChoiceSuppression"], "[a", " `]"],
  ["a suppression over runs of three backticks", ["ChoiceSuppression"], "[a ]", " ```b"],
  ["a suppression over code spans of three backticks holding its closer", ["ChoiceSuppression"], "[a", " ```]```"],
  ["a suppression after a run of three backticks with no closer, over code spans holding its closer", ["ChoiceSuppression"], "[a ```b", " `]`"],
];

const CHOICE_TEXT_CASES = CHOICE_TEXT_SEARCHES.flatMap(([what, rules, open, unit]) =>
  rules.map((rule) => [what, rule, (n: number) => open + unit.repeat(Math.floor(n / unit.length))] as const),
);

const rulePattern = (rule: string): string => grammar.repository[rule].match ?? grammar.repository[rule].begin;

const onigScanner = async (source: string) => {
  await tokenize("scene start\n  A *a* b\nend\n");
  const scanner = new onig.OnigScanner([source]);
  return (line: string) => scanner.findNextMatchSync(new onig.OnigString(line), 0);
};

const ruleGrowth = async (search: (line: string) => unknown, line: (n: number) => string) => {
  search(line(40));
  const shortInput = line(4000);
  const longInput = line(16000);
  return measureGrowth(
    () => search(shortInput),
    () => search(longInput),
    { shortRuns: 4, maxRatio: 8, slackMs: 40 },
  );
};

describe("a choice text rule that reads a code span whole searches a long line in time linear in its length (#2144)", () => {
  test.each(CHOICE_TEXT_CASES)("%s, %s, as the tree parser runs it, grows less than eightfold from 4,000 characters to 16,000", async (_what, rule, line) => {
    const re = new RegExp(rulePattern(rule), "muyd");
    const result = await ruleGrowth((text) => {
      re.lastIndex = 0;
      return re.exec(text);
    }, line);
    expect(result.ok, result.summary).toBe(true);
  });

  test.each(CHOICE_TEXT_CASES)("%s, %s, as vscode-textmate runs it, grows less than eightfold from 4,000 characters to 16,000", async (_what, rule, line) => {
    const search = await onigScanner(rulePattern(rule));
    const result = await ruleGrowth(search, line);
    expect(result.ok, result.summary).toBe(true);
  });
});

describe("building a parser compiles no pattern before it is used (#2196)", () => {
  test("constructing the Sparkdown parser defers grammar regex compilation until parsing", () => {
    const marker = "(?:(?:))";
    const unseen = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(unseen);
      if (!node || typeof node !== "object") return node;
      return Object.fromEntries(
        Object.entries(node).map(([k, v]) => [
          k,
          typeof v === "string" && ["match", "begin", "end", "while"].includes(k) ? marker + v : unseen(v),
        ]),
      );
    };
    const fresh = unseen(grammar) as typeof grammar;
    const constructors = vi.spyOn(globalThis, "RegExp");
    const compiledGrammarPattern = () => constructors.mock.calls.some(
      ([pattern]) => typeof pattern === "string" && pattern.includes(marker),
    );
    try {
      const parser = new TextmateGrammarParser(fresh);
      expect(compiledGrammarPattern()).toBe(false);
      parser.parse("scene start\nend\n");
      expect(compiledGrammarPattern()).toBe(true);
    } finally {
      constructors.mockRestore();
    }
  });
});

describe("a choice line that never meets a close is read at once (#2083)", () => {
  test.each(CHOICE_CLOSE_SEARCHES)("%s", (_what, rule, key, line) => {
    const source = grammar.repository?.[rule]?.[key];
    expect(source, `${rule}.${key} exists`).toBeTruthy();
    const re = new RegExp(source, "muy");
    re.lastIndex = 0;
    const t0 = performance.now();
    re.exec(line);
    const ms = performance.now() - t0;
    expect(ms, `${rule}.${key} took ${ms.toFixed(1)}ms`).toBeLessThan(5000);
  });
});
