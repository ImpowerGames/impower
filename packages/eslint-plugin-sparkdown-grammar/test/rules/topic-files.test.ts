import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Linter } from "eslint";
import { collectGrammarFindings } from "../../src/baseline-cli.ts";
import plugin, { BASELINE_FILE, GRAMMAR_FILES, GRAMMAR_SOURCES, TOPIC_FILES } from "../../src/index.ts";
import { lintRules, readGrammarSource } from "../../src/utils/lint-fixture.ts";

const RECOMMENDED = (plugin.configs["recommended"] as { rules: Linter.RulesRecord }).rules;

const SELECTORS = join(GRAMMAR_SOURCES.topics, "selectors.yaml");

const lintTopic = (source: string, rule: string): Linter.LintMessage[] =>
  lintRules(source, { [`sparkdown-grammar/${rule}`]: "error" }, "topic");

const found = (source: string, rule: string): string[] =>
  lintTopic(source, rule).map((m) => `${m.line}: ${m.message}`);

const linted = (file: string, change: (source: string) => string = (source) => source): string[] => {
  const source = readFileSync(file, "utf8");
  const changed = change(source);
  return lintRules(changed, RECOMMENDED, { file }).map((m) => `${m.ruleId}: ${m.message}`);
};

const EXTRA_RULE = (body: string) => (source: string) => {
  const changed = source.replace(/^repository:\n/m, () => `repository:\n${body}`);
  assert.notEqual(changed, source, "the file declares no `repository:`");
  return changed;
};

test("the linted files include every file of the grammar folder", () => {
  assert.ok(TOPIC_FILES.includes(SELECTORS));
  assert.deepEqual(GRAMMAR_FILES.slice(2), TOPIC_FILES);
});

test("no topic file has a finding", () => {
  for (const file of TOPIC_FILES) assert.deepEqual(linted(file), [], file);
});

test("no baseline entry names a rule or a variable of a topic file", () => {
  const baseline = JSON.parse(readFileSync(BASELINE_FILE, "utf8")) as Record<string, Record<string, number>>;
  const owners = new Set(Object.values(baseline).flatMap((counts) => Object.keys(counts)));
  const declared = TOPIC_FILES.flatMap((file) => {
    const source = readFileSync(file, "utf8");
    return ["variables", "repository"].flatMap((section) => {
      const body = source.split(new RegExp(`^${section}:\\n`, "m"))[1]?.split(/^\w/m)[0] ?? "";
      return [...body.matchAll(/^ {2}(\w+):/gm)].map(([, name]) => `${section}.${name}`);
    });
  });
  assert.ok(declared.includes("repository.SelectorCssWord"));
  assert.ok(declared.includes("variables.SELECTOR_WORD"));
  assert.deepEqual(declared.filter((owner) => owners.has(owner)), []);
  assert.deepEqual(Object.values(collectGrammarFindings(TOPIC_FILES)).flat(), []);
});

test("a baseline allowance does not apply in a topic file", () => {
  const source = "repository:\n  Lonely:\n    match: x\n";
  const messages = lintRules(
    source,
    { "sparkdown-grammar/no-unreferenced-rule": ["error", { baseline: { "repository.Lonely": 1 } }] },
    "topic",
  );
  assert.equal(messages.length, 1);
});

test("a new rule with a finding in a topic file fails", () => {
  const messages = linted(SELECTORS, EXTRA_RULE("  SelectorLonely:\n    match: x(?=y)\n"));
  assert.deepEqual(
    messages.map((m) => m.split(":")[0]).sort(),
    ["sparkdown-grammar/lookaround-needs-rival-comment", "sparkdown-grammar/no-unreferenced-rule"],
  );
});

test("the names of a topic file follow neither the capture nor the prefix convention", () => {
  const source = `variables:
  _PLAIN_: x
  LUAU_NAMED: '{{#LuauName}}'
repository:
  LuauName:
    match: '{{_PLAIN_}}'
`;
  assert.deepEqual(found(source, "capturing-var-naming"), []);
  assert.deepEqual(found(source, "prefix-matches-file"), []);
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
    lintTopic(source, "no-handwritten-alternation").map((m) => [m.line, m.messageId]),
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
    lintTopic(source, "no-handwritten-alternation").map((m) => [m.line, m.messageId]),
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

test("a fragment repeated in a topic file and an old file is reported", () => {
  const fragment = "(repeatedfragment[0-9]+)";
  const rule = "sparkdown-grammar/no-repeated-fragment";
  const inTopic = (body: string) =>
    lintRules(EXTRA_RULE(body)(readFileSync(SELECTORS, "utf8")), { [rule]: "error" }, { file: SELECTORS });
  assert.equal(inTopic(`  One:\n    match: ${fragment}\n`).length, 0);
  assert.equal(inTopic(`  One:\n    match: ${fragment}x\n  Two:\n    match: ${fragment}y\n`).length, 2);

  const story = readGrammarSource("story").match(/\(\?:[^()|]{14,}\)/)?.[0];
  assert.ok(story, "the story source holds no plain group to repeat");
  const across = inTopic(`  One:\n    match: '${story.replace("(?:", "(").replace(/'/g, "''")}x'\n`);
  assert.equal(across.length, 1);
  assert.match(across[0]!.message, /also in /);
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

test("a variable of either format is used by a pattern of the other", () => {
  const rule = "sparkdown-grammar/no-unreferenced-variable";
  const withVariable = (source: string) =>
    source.replace(/^variables:\n/m, "variables:\n  UNUSED_4059: x\n");
  const topic = withVariable(readFileSync(SELECTORS, "utf8"));
  assert.deepEqual(
    lintRules(topic, { [rule]: "error" }, { file: SELECTORS }).map((m) => m.message.split("`")[1]),
    ["UNUSED_4059"],
  );
  const used = topic.replace(/^repository:\n/m, "repository:\n  Uses:\n    match: '{{UNUSED_4059}}'\n");
  assert.deepEqual(lintRules(used, { [rule]: "error" }, { file: SELECTORS }), []);
  const readOnlyByTopics = "SKIP_BRACES_CHARACTER";
  const story = readGrammarSource("story");
  assert.ok(story.includes(`\n  ${readOnlyByTopics}: `));
  assert.ok(!story.includes(`{{${readOnlyByTopics}}}`));
  const unused = lintRules(story, { [rule]: "error" }, "story").map((m) => m.message.split("`")[1]);
  assert.ok(!unused.includes(readOnlyByTopics));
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
