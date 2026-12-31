import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Linter } from "eslint";
import { GRAMMAR_FILES } from "../../src/index.ts";
import { grammarFile, lintRule, lintRules, readGrammarFile, RECOMMENDED } from "../../src/utils/lint-fixture.ts";

const SELECTORS = grammarFile("selectors");

const found = (source: string, rule: string): string[] =>
  lintRule(source, rule).map((m) => `${m.line}: ${m.message}`);

const linted = (file: string, change: (source: string) => string = (source) => source): string[] => {
  const source = readFileSync(file, "utf8").replaceAll("\r", "");
  return lintRules(change(source), RECOMMENDED, file).map((m) => `${m.ruleId}: ${m.message}`);
};

const EXTRA_RULE = (body: string) => (source: string) => {
  const changed = source.replace(/^repository:\n/m, () => `repository:\n${body}`);
  assert.notEqual(changed, source, "the file declares no `repository:`");
  return changed;
};

test("no file of the grammar has a finding", () => {
  assert.ok(GRAMMAR_FILES.includes(SELECTORS));
  assert.ok(GRAMMAR_FILES.includes(grammarFile("sparkdown")));
  for (const file of GRAMMAR_FILES) assert.deepEqual(linted(file), [], file);
});

test("a new rule with a finding in a topic file fails", () => {
  const messages = linted(SELECTORS, EXTRA_RULE("  SelectorLonely:\n    match: x(?=y)\n"));
  assert.deepEqual(
    messages.map((m) => m.split(":")[0]).sort(),
    ["sparkdown-grammar/lookaround-needs-rival-comment", "sparkdown-grammar/no-unreferenced-rule"],
  );
});

test("a `|` between alternatives is reported, once a pattern", () => {
  const source = `variables:
  UNITS: ms|s|px
repository:
  Rule:
    match:
      - (a|b)
      - '[|]'
      - '\\|'
      - (?<#One|#Two>x)
`;
  assert.deepEqual(
    lintRule(source, "no-handwritten-alternation").map((m) => [m.line, m.messageId]),
    [
      [2, "bar"],
      [6, "bar"],
    ],
  );
});

test("a list of alternatives holding only words is reported", () => {
  const source = `variables:
  KEYWORDS: [red, green, blue]
  DECLARED:
    words: [red, green, blue]
  MIXED: [red, green, '#']
  PAIR: [ms, s]
repository:
  Rule:
    match:
      - one
      - two
      - three
`;
  assert.deepEqual(
    lintRule(source, "no-handwritten-alternation").map((m) => [m.line, m.messageId]),
    [
      [2, "wordsOnly"],
      [10, "wordsOnly"],
    ],
  );
});

test("the plain groups of a topic file count towards a long pattern", () => {
  const source = `repository:
  Short:
    match: (a)(b){{#Short}}(?<#Short>c)
  Long:
    match: (a)(b)(c)
`;
  const messages = found(source, "name-long-pattern-parts");
  assert.equal(messages.length, 1);
  assert.match(messages[0]!, /^5: .*3 `\(…\)` groups/);
});

test("a fragment repeated in one topic file or in two is reported", () => {
  const fragment = "(repeatedfragment[0-9]+)";
  const inTopic = (body: string) =>
    lintRule(EXTRA_RULE(body)(readGrammarFile("selectors")), "no-repeated-fragment", SELECTORS);
  assert.equal(inTopic(`  One:\n    match: ${fragment}\n`).length, 0);
  assert.equal(inTopic(`  One:\n    match: ${fragment}x\n  Two:\n    match: ${fragment}y\n`).length, 2);

  const other = readGrammarFile("luau-define").match(
    /\(\{\{WS\}\}\*\{\{[A-Z_]+\}\}\)/,
  )?.[0];
  assert.ok(other, "the other topic file holds no plain group to repeat");
  const across = inTopic(`  One:\n    match: '${other}x'\n`);
  assert.equal(across.length, 1);
  assert.match(across[0]!.message, /also in /);
});

test("what the build refuses is a finding, and the other rules still run", () => {
  const messages = linted(SELECTORS, EXTRA_RULE("  BrokenAlternatives:\n    match: (a|b)(?!c)\n"));
  assert.deepEqual(messages.map((m) => m.split(": ")[0]).sort(), [
    "sparkdown-grammar/lookaround-needs-rival-comment",
    "sparkdown-grammar/no-handwritten-alternation",
    "sparkdown-grammar/topic-file-builds",
  ]);
  assert.match(messages.join("\n"), /refuses this file: selectors\.yaml: rule `BrokenAlternatives` \(`match`\) writes alternatives with `\|`/);
});

test("a refused file is reported at the name the build names", () => {
  const source = "variables:\n  PART: a\nrepository:\n  Broken:\n    match: '{{NONE}}'\nvariants:\n  Copy:\n    of: []\n";
  const at = (text: string) => lintRule(text, "topic-file-builds").map((m) => m.line);
  assert.deepEqual(at(source), [7]);
  assert.deepEqual(at(source.replace("of: []", "of: [Broken]")), [4, 7]);
  assert.deepEqual(at("rules: {}\n"), [1]);
  assert.deepEqual(at("variables:\n  PART: a\n"), []);
});

test("a topic rule is reached by a list, a reader, a copy set and a bare name", () => {
  const source = `repository:
  # referenced-from: a fixture
  Start:
    patterns: [Listed, OtherListed]
  Listed:
    match: '{{#Bare}}(?<#Reader>b)(?<#ReaderOne|#ReaderTwo>c)'
  Bare:
    tag: keyword
    name: keyword.sd
    match: a
  Reader:
    match: .+
  ReaderOne:
    match: .+
  ReaderTwo:
    match: .+
  Lonely:
    patterns: [LonelyInside]
  LonelyInside:
    match: d
variants:
  Other:
    of: [Listed]
`;
  assert.deepEqual(
    found(source, "no-unreferenced-rule").map((m) => m.match(/^(\d+): Rule `(\w+)`/)!.slice(1).join(" ")),
    ["17 Lonely", "19 LonelyInside"],
  );
});

test("a rule with only a scope is reached by the `replace` of a set", () => {
  const source = `repository:
  # referenced-from: a fixture
  Start:
    patterns: [CopyWord, OtherWord]
  Word:
    match: (?<#Mark>a)(?<#Second>b)
  Mark: { tag: keyword, name: keyword.a.sd }
  Second: { tag: keyword, name: keyword.b.sd }
  CopyMark: { tag: keyword, name: keyword.c.sd }
  OtherMark: { tag: keyword, name: keyword.d.sd }
  Lonely: { tag: keyword, name: keyword.e.sd }
variants:
  Copy:
    of: [Word]
    replace: { Mark: CopyMark }
  Other:
    of: [Word]
    replace:
      Word: { replace: { Mark: '#OtherMark' } }
`;
  assert.deepEqual(lintRule(source, "topic-file-builds"), []);
  assert.deepEqual(
    found(source, "no-unreferenced-rule").map((m) => m.match(/Rule `(\w+)`/)![1]),
    ["Word", "Lonely"],
  );
});

const SET = (body: string) => `variables:
  SPACE: ' '
  STOP: '[;]'
repository:
  Start:
    patterns: [Span, Word, CopySpan]
  Span:
    begin: '[(]'
    end: '[)]'
    stopBefore: $
    patterns: [Word]
  Word:
    match: a{{STOP}}{{SPACE}}
variants:
  Copy:
    of: [Span, Word]
${body}`;

test("the patterns written in a set are read by every rule that reads patterns", () => {
  const cases: [rule: string, body: string, lines: number[]][] = [
    ["no-raw-whitespace-class", "    begin: b\\s\n", [17]],
    ["no-raw-whitespace-class", "    with:\n      STOP: b\\s\n", [18]],
    ["no-raw-whitespace-class", "    replace:\n      Word: { match: 'b\\s' }\n", [18]],
    ["no-handwritten-alternation", "    begin: b|c\n", [17]],
    ["no-handwritten-alternation", "    with:\n      STOP: [one, two, three]\n", [18]],
    ["name-long-pattern-parts", "    begin: (a)(b)(c)\n", [17]],
    ["lookaround-needs-rival-comment", "    begin: b(?!c)\n", [17]],
    ["lookaround-needs-rival-comment", "    # lookaround: steps aside for `Word`.\n    begin: b(?!c)\n", []],
    ["lookaround-needs-rival-comment", "    replace:\n      # lookaround: steps aside for `Span`.\n      Word:\n        match: b(?!c)\n", []],
    ["scoped-end-has-bailout", "    stopBefore: ~\n", [17]],
    ["scoped-end-has-bailout", "    replace:\n      Span: { stopBefore: ~, begin: b }\n", [18]],
    ["no-line-crossing-class", "    begin: b[^c]+\n", [17]],
    ["no-line-crossing-class", "    with:\n      STOP: '[^c]+'\n", [15]],
    ["no-newline-in-lookaround", "    begin: b(?=\\n+)\n", [17]],
    ["no-zero-width-in-patterns", "    replace:\n      Word: { match: b? }\n", [15]],
    ["parse-tag-valid", "    tag: 'noSuchTag({{$original}})'\n    name: b\n", [17]],
    ["parse-tag-valid", "    tag: 'definition({{$original}})'\n    name: b\n", []],
  ];
  for (const [rule, body, lines] of cases) {
    const text = SET(body);
    assert.deepEqual(lintRule(text, rule).map((m) => m.line), lines, `${rule}\n${body}`);
  }
});

test("a finding of the original is not repeated at each copy", () => {
  const source = SET("    begin: b\n").replace("    stopBefore: $\n", "").replace("a{{STOP}}{{SPACE}}", "'[^a]+'");
  assert.deepEqual(lintRule(source, "scoped-end-has-bailout").map((m) => m.line), [9]);
  assert.deepEqual(lintRule(source, "no-line-crossing-class").map((m) => m.line), [12]);
});

test("a copy that includes a zero-width rule is reported at its set, once", () => {
  const source = (body: string, start = "Span, CopySpan") => `variables:
  PIECE: a
repository:
  # referenced-from: a fixture
  Start:
    patterns: [${start}]
  Span:
    begin: '[(]'
    end: '[)]'
    stopBefore: $
    patterns: [Word]
  Word:
    match: '{{PIECE}}'
  Zero:
    match: z?
variants:
  Copy:
    of: [Span, Word]
${body}`;
  const zeroWidth = (text: string) => {
    assert.deepEqual(lintRule(text, "topic-file-builds"), []);
    return found(text, "no-zero-width-in-patterns").map((m) => m.match(/^(\d+): Rule `(\w+)`/)!.slice(1).join(" "));
  };
  assert.deepEqual(zeroWidth(source("    begin: b\n")), []);
  assert.deepEqual(zeroWidth(source("    replace: { Word: Zero }\n")), ["17 Zero"]);
  assert.deepEqual(zeroWidth(source("    with: { PIECE: a? }\n")), ["17 CopyWord"]);
  assert.deepEqual(zeroWidth(source("    replace:\n      Word: { match: b? }\n")), ["17 CopyWord"]);
  assert.deepEqual(zeroWidth(source("    patterns: [Zero]\n")), ["19 Zero"]);
  assert.deepEqual(zeroWidth(source("    replace:\n      Span: { patterns: [Zero] }\n")), ["20 Zero"]);
  assert.deepEqual(zeroWidth(source("    begin: b\n").replace("PIECE: a", "PIECE: a?")), ["11 Word"]);
  assert.deepEqual(zeroWidth(source("    begin: b\n").replace("[Word]\n", "[Zero]\n")), ["11 Zero"]);
});

test("a topic file that holds no map is refused, as in the build", () => {
  for (const source of ["- Word\n- Other\n", "Word\n", "# only a comment\n", ""]) {
    const findings = lintRule(source, "topic-file-builds");
    assert.deepEqual(findings.map((m) => [m.line, m.messageId]), [[1, "refused"]], source);
    assert.match(findings[0]!.message, /must be a map that holds `variables`, `repository`, `variants`/);
  }
});

test("a set that takes away only one of `tag` and `name` is reported", () => {
  const source = (body: string) => `repository:
  # referenced-from: a fixture
  Start:
    patterns: [Word, CopyWord]
  Word:
    tag: keyword
    name: keyword.sd
    match: a
variants:
  Copy:
    of: [Word]
${body}`;
  const symmetry = (body: string) => lintRule(source(body), "tag-name-symmetry").map((m) => [m.line, m.messageId]);
  assert.deepEqual(symmetry("    name: ~\n"), [[10, "missingName"]]);
  assert.deepEqual(symmetry("    replace:\n      Word: { tag: ~ }\n"), [[10, "missingTag"]]);
  assert.deepEqual(symmetry("    tag: ~\n    name: ~\n"), []);
  assert.deepEqual(symmetry("    match: b\n"), []);
});

test("a copy that nothing reaches is reported at its set", () => {
  const source = `repository:
  # referenced-from: a fixture
  Start:
    patterns: [Word, Other, CopyWord]
  Word:
    match: a
  Other:
    match: b
variants:
  Copy:
    of: [Word, Other]
`;
  assert.deepEqual(lintRule(source, "topic-file-builds"), []);
  assert.deepEqual(
    found(source, "no-unreferenced-rule").map((m) => m.match(/^(\d+): Rule `(\w+)`/)!.slice(1).join(" ")),
    ["10 CopyOther"],
  );
});

const lintFolder = (
  files: Record<string, string>,
  linted: string,
  rules: Linter.RulesRecord = { ...RECOMMENDED, "sparkdown-grammar/no-unreferenced-variable": "off" },
): string[] => {
  const folder = mkdtempSync(join(tmpdir(), "grammar-"));
  try {
    for (const [name, source] of Object.entries(files)) writeFileSync(join(folder, name), source);
    return lintRules(files[linted]!, rules, join(folder, linted)).map((m) => `${m.line} ${m.ruleId?.split("/")[1]}: ${m.message}`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

const FOLDER = {
  "sparkdown.yaml": "scopeName: text\npatterns: [Start]\n",
  "shared.yaml": "variables:\n  STORY_NAME_START: a\n  STORY_NAME_END: b\n  LUAU_NAME_START: a\n  LUAU_NAME_END: b[^c]+\n  WORDS:\n    words: [one, two]\n  LUAU_WORDS:\n    words: [one, two]\n",
  "topic.yaml": "repository:\n  Start:\n    patterns: [Word, LuauWord]\n  Word:\n    match: '{{WORDS}}'\n  LuauWord:\n    match: '{{LUAU_WORDS}}'\n",
};

test("a word list whose name starts with `LUAU_` has a Luau name's edges", () => {
  const [finding, ...others] = lintFolder(FOLDER, "topic.yaml");
  assert.match(finding ?? "", /^7 no-line-crossing-class: LuauWord\.match: `\[\^c\]`/);
  assert.deepEqual(others, []);
});

test("a rule is reached from the `patterns` and the `luauFile` of the root file", () => {
  const files = {
    "sparkdown.yaml": "luauFile:\n  rule: FileRoot\npatterns: [Root]\n",
    "topic.yaml": "repository:\n  Root:\n    match: r{{#Child}}\n  Child:\n    match: c\n  FileRoot:\n    patterns: [FileChild]\n  FileChild:\n    match: f\n  Dead:\n    match: d\n",
  };
  const unreached = (source: string) =>
    lintFolder({ ...files, "sparkdown.yaml": source }, "topic.yaml", { "sparkdown-grammar/no-unreferenced-rule": "error" }).map(
      (m) => m.match(/Rule `(\w+)`/)![1],
    );
  assert.deepEqual(unreached(files["sparkdown.yaml"]), ["Dead"]);
  assert.deepEqual(unreached("patterns: [Root]\n"), ["FileRoot", "FileChild", "Dead"]);
  assert.deepEqual(unreached("luauFile:\n  rule: FileRoot\npatterns: []\n"), ["Root", "Child", "Dead"]);
});

test("a zero-width rule in the root `patterns` is reported there", () => {
  const files = { ...FOLDER, "topic.yaml": "repository:\n  Start:\n    match: x?\n" };
  const findings = lintFolder(files, "sparkdown.yaml");
  assert.equal(findings.length, 1, findings.join("\n"));
  assert.match(findings[0]!, /^2 no-zero-width-in-patterns: Rule `Start`/);
});

test("what the build refuses is reported in the file it names alone", () => {
  const files = { ...FOLDER, "topic.yaml": "repository:\n  Start:\n    tag: keyword\n    name: keyword.sd\n" };
  const [finding, ...others] = lintFolder(files, "sparkdown.yaml");
  assert.match(finding ?? "", /^1 topic-file-builds: .*sparkdown\.yaml .*`Start`/);
  assert.deepEqual(others, []);
  assert.deepEqual(lintFolder(files, "topic.yaml"), []);
  const withSection = { ...FOLDER, "sparkdown.yaml": `${FOLDER["sparkdown.yaml"]}repository:\n  Extra:\n    match: x\n` };
  assert.match(lintFolder(withSection, "sparkdown.yaml").join("\n"), /topic-file-builds: .*has a section `repository`/);
});

test("a grammar source that is not YAML is a finding in the files that read it", () => {
  const files = { ...FOLDER, "other.yaml": "repository: [\n" };
  for (const linted of ["sparkdown.yaml", "topic.yaml"]) {
    const findings = lintFolder(files, linted);
    assert.equal(findings.length, 1, findings.join("\n"));
    assert.match(findings[0]!, /^1 topic-file-builds: The grammar could not be read.*other\.yaml/);
  }
});

test("a variable used by a pattern of another file is used", () => {
  const unused = (match: string) =>
    lintFolder(
      { ...FOLDER, "shared.yaml": "variables:\n  PART: x\n", "topic.yaml": `repository:\n  Start:\n    match: '${match}'\n` },
      "shared.yaml",
      { "sparkdown-grammar/no-unreferenced-variable": "error" },
    );
  assert.deepEqual(unused("{{PART}}"), []);
  assert.equal(unused("y").length, 1);
});

test("a zero-width rule in a topic file's `patterns` is reported", () => {
  const source = `variables:
  SPACES: '[ ]*'
repository:
  Start:
    patterns: [Empty, Full, ThroughSwitch]
  ThroughSwitch:
    patterns: [Empty]
  Empty:
    match: '{{SPACES}}'
  Full:
    match: x
`;
  assert.deepEqual(
    found(source, "no-zero-width-in-patterns").map((m) => m.match(/^(\d+): Rule `(\w+)`/)!.slice(1).join(" ")),
    ["5 Empty", "5 ThroughSwitch", "7 Empty"],
  );
});

test("`stopBefore` is a bail-out, and an `end` alone is not", () => {
  const source = `repository:
  Bounded:
    begin: '[(]'
    end: '[)]'
    stopBefore: $
  Listed:
    begin: '[(]'
    stopBefore:
      - ']'
      - $
  Open:
    begin: '[(]'
    end: '[)]'
  OpenStop:
    begin: '[(]'
    stopBefore: ']'
`;
  assert.deepEqual(
    found(source, "scoped-end-has-bailout").map((m) => m.match(/^(\d+): `end:` of (\w+)/)!.slice(1).join(" ")),
    ["13 Open", "16 OpenStop"],
  );
});

test("a self-including variable is read by the rules that run patterns", () => {
  const source = `variables:
  NESTED: '[{]{{NESTED_PIECE}}*[}]'
  NESTED_PIECE:
    - '[^{}]'
    - '{{NESTED}}'
repository:
  Start:
    patterns: [Full, Empty]
  Full:
    match: '{{NESTED}}'
  Empty:
    match: '{{NESTED}}?'
`;
  assert.deepEqual(
    found(source, "no-zero-width-in-patterns").map((m) => m.match(/Rule `(\w+)`/)![1]),
    ["Empty"],
  );
});

test("a class in a group that another group calls is read too", () => {
  const source = `variables:
  OUTER: '[(]{{INNER}}?{{OUTER}}?[)]'
  INNER: '<{{INNER}}?[^>]+>'
repository:
  Start:
    match: a{{OUTER}}
`;
  assert.deepEqual(lintRule(source, "topic-file-builds"), []);
  assert.deepEqual(lintRule(source, "no-line-crossing-class").map((m) => m.line), [6]);
});

test("a lookaround written in a topic file needs its comment, and one the build writes does not", () => {
  const source = `repository:
  Written:
    match: x(?!y)
  Built:
    begin: x
    stopBefore: $
  Explained:
    # lookaround: steps aside for \`Built\`.
    match: x(?!y)
`;
  assert.deepEqual(
    found(source, "lookaround-needs-rival-comment").map((m) => m.split(":")[0]),
    ["3"],
  );
});
