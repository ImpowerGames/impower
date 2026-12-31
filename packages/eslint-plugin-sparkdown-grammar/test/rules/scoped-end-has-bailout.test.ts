import assert from "node:assert/strict";
import { test } from "node:test";
import { grammar, lintRule, readGrammarSource } from "../../src/utils/lint-fixture.ts";

const lines = (source: string) =>
  lintRule(source, "scoped-end-has-bailout").map((m) => m.line);

test("an end: with a line end or BEAT passes; a bare closer fails", () => {
  const source = grammar({
    variables: `BEAT: (?:^(?:scene|branch)[ ])
EOL: (?:$|[ ]*$)
STOP: (?:{{EOL}}|[;])`,
    repository: `LineEnd:
  begin: a
  end: $|([)])
Beat:
  begin: a
  end: (?={{BEAT}})|([)])
ThroughVariable:
  begin: a
  end: ({{STOP}})
CharClassDollar:
  begin: a
  end: ([$])
Closer:
  begin: a
  end: ([)])
MatchOnly:
  match: a`,
  });
  assert.deepEqual(lines(source), [18, 21]);
});

test("inline begin/end rules are checked too", () => {
  const source = grammar({
    repository: `Outer:
  patterns:
    - begin: a
      end: b`,
  });
  const messages = lintRule(source, "scoped-end-has-bailout");
  assert.equal(messages.length, 1);
  assert.match(messages[0]!.message, /^`end:` of Outer \(inline rule\)/);
});

test("a line end or BEAT inside a negative lookaround is no bail-out", () => {
  const source = grammar({
    variables: "BEAT: (?:^(?:scene|branch)[ ])",
    repository: `NotAtEnd:
  begin: a
  end: (?!$)[)]
NotBeat:
  begin: a
  end: (?<!{{BEAT}})[)]
StillBeat:
  begin: a
  end: (?={{BEAT}})|(?!$|[ ])
IndentationBlock:
  begin: a
  end: (?=^(?!$|//))`,
  });
  assert.deepEqual(lines(source), [7, 10]);
});

test("a line end reached only through the closer is no bail-out", () => {
  const source = grammar({
    repository: `NeedsCloser:
  begin: "[(]"
  end: "[)]$"
OptionalCloser:
  begin: "[(]"
  end: "[)]?$"`,
  });
  assert.deepEqual(lines(source), [5]);
});

test("a pattern that does not compile falls back to the textual check", () => {
  const source = grammar({
    repository: `TextualEnd:
  begin: a
  end: ({{MISSING}})$
TextualCloser:
  begin: a
  end: ({{MISSING}})`,
  });
  assert.deepEqual(lines(source), [8]);
});

test("a back-reference to a begin capture is a required closer", () => {
  const source = grammar({
    variables: "EOL: (?:$)",
    repository: String.raw`Delimited:
  begin: (["])
  end: (\1)
DelimitedOrLineEnd:
  begin: (["])
  end: (\1)|(?={{EOL}})
IndentationBlock:
  begin: ^([ ]*)a
  end: (?=^(?!$|\1[ ]))`,
  });
  assert.deepEqual(lines(source), [7]);
});

test("only a reachable BEAT counts, whatever the closer spells", () => {
  const source = grammar({
    variables: "BEAT: (?:^(?:scene|branch)[ ])",
    repository: `ClosesOnKeyword:
  begin: "[(]"
  end: (scene)
BeatOrWord:
  begin: "[(]"
  end: (?={{BEAT}})|([a-z]+)`,
  });
  assert.deepEqual(lines(source), [7]);
});

test("assertions around BEAT keep their meaning", () => {
  const source = grammar({
    variables: "BEAT: (?:^(?:scene|branch)[ ])",
    repository: String.raw`WordBoundaryBeat:
  begin: "[(]"
  end: (?=\b{{BEAT}})|([)])
ContradictedBeat:
  begin: "[(]"
  end: (?={{BEAT}})(?!scene[ ])|([)])`,
  });
  assert.deepEqual(lines(source), [10]);
});

test("the grammar's own BEAT is probed as written", () => {
  const source =
    readGrammarSource("story") +
    String.raw`repository:
  ProbePlainBeat:
    begin: "[(]"
    end: (?={{BEAT}})|([)])
  ProbeMissesIndentedBeats:
    begin: "[(]"
    end: (?=\b{{BEAT}})|([)])
  ProbeExcludesEveryBeat:
    begin: "[(]"
    end: (?={{BEAT}})(?![^\S\r\n]*\w)|([)])
  ProbeBorrowedCloser:
    begin: "[(]"
    end: (?={{BEAT}})(?!{{BEAT}})|((?:scene|branch)[ ]+\W)
`;
  const names = lintRule(source, "scoped-end-has-bailout", {}, "story")
    .map((m) => m.message.match(/`end:` of (\w+)/)?.[1] ?? m.message)
    .filter((name) => name.startsWith("Probe"));
  assert.deepEqual(names, [
    "ProbeMissesIndentedBeats",
    "ProbeExcludesEveryBeat",
    "ProbeBorrowedCloser",
  ]);
});

test("a closer that matches one beat sample does not count", () => {
  const source = grammar({
    variables: "BEAT: (?:^(?:scene|branch)[ ])",
    repository: String.raw`BorrowedCloser:
  begin: "[(]"
  end: (?={{BEAT}})(?!{{BEAT}})|((?:scene|branch)[ ]+\W)`,
  });
  assert.deepEqual(lines(source), [7]);
});

test("a BEAT that demands an identifier still has witnesses", () => {
  const source = grammar({
    variables:
      'FLOW_BEAT_KEYWORDS: ["scene", "branch"]\nBEAT: (?:^{{FLOW_BEAT_KEYWORDS}}[ ]+[A-Za-z_][A-Za-z0-9_]*)',
    repository: `Valid:
  begin: "[(]"
  end: (?={{BEAT}})|([)])
CloserOnly:
  begin: "[(]"
  end: ([)])`,
  });
  assert.deepEqual(lines(source), [11]);
});

test("the beat keywords are witnesses in a topic file's `words:` as in an old file's list", () => {
  const source = (keywords: string, end: string) => `variables:
  FLOW_BEAT_KEYWORDS: ${keywords}
  BEAT: ^{{FLOW_BEAT_KEYWORDS}}[ ]+[A-Za-z_]
repository:
  Chapter:
    begin: "[(]"
    ${end}
  Scene:
    begin: "[(]"
    ${end.replace("chapter", "scene")}
`;
  const old = source('["chapter"]', "end: (?=^chapter[ ])|([)])");
  const topic = source("{ words: [chapter] }", "stopBefore: ^chapter[ ]");
  assert.deepEqual(lines(old), [10]);
  assert.deepEqual(lintRule(topic, "scoped-end-has-bailout", {}, "topic").map((m) => m.line), [10]);
});

test("with no recognisable beat line, a positive BEAT reference counts", () => {
  const source = grammar({
    variables: "BEAT: (?:^beat-[0-9]+[ ])",
    repository: `NamesBeat:
  begin: "[(]"
  end: (?={{BEAT}})|([)])
NegatesBeat:
  begin: "[(]"
  end: (?!{{BEAT}})[)]`,
  });
  assert.deepEqual(lines(source), [10]);
});

test("an impossible BEAT branch cannot borrow a match from a closer", () => {
  const source = grammar({
    variables: "BEAT: (?:^(?:scene|branch)[ ])",
    repository: String.raw`SelfContradicting:
  begin: "[(]"
  end: (?={{BEAT}})(?!{{BEAT}})|(scene)
ExcludesKeywords:
  begin: "[(]"
  end: (?={{BEAT}})(?!scene\b|branch\b)|(scene)
GroupedBeat:
  begin: "[(]"
  end: (?:(?={{BEAT}})|([a-z]+))`,
  });
  assert.deepEqual(lines(source), [7, 10]);
});

test("a closer class that matches some line text is no bail-out", () => {
  const source = grammar({
    repository: String.raw`SymbolCloser:
  begin: "[(]"
  end: ([^\w\s])
AnyNonSpace:
  begin: "[(]"
  end: (?=\S)`,
  });
  assert.deepEqual(lines(source), [5]);
});

test("nested and variable wrappers do not hide a BEAT alternative", () => {
  const source = grammar({
    variables: "BEAT: (?:^(?:scene|branch)[ ])\n_STOP_: (?:(?={{BEAT}})|([a-z]+))",
    repository: `DoubleWrapped:
  begin: "[(]"
  end: (?:(?:(?={{BEAT}})|([a-z]+)))
Named:
  begin: "[(]"
  end: ({{_STOP_}})`,
  });
  assert.deepEqual(lines(source), []);
});

test("alternatives may share the line-end check between them", () => {
  const source = grammar({
    repository: String.raw`SplitLookbehind:
  begin: "[(]"
  end: (?<=\w)$|(?<=\W)$
WordOnly:
  begin: "[(]"
  end: (?<=\w)[)]|(?<=\W)[)]`,
  });
  assert.deepEqual(lines(source), [8]);
});

test("BEAT inside a shared lookahead, after a prefix or in a named group counts", () => {
  const source = grammar({
    variables:
      "BEAT: (?:^(?:scene|branch)[ ])\nWS: (?:[ ])\nSTOPS: (?:{{BEAT}}|[a-z]+)",
    repository: `SharedLookahead:
  begin: "[(]"
  end: (?={{BEAT}}|[a-z]+)
Prefixed:
  begin: "[(]"
  end: ({{WS}}*)(?:(?={{BEAT}})|([a-z]+))
Named:
  begin: "[(]"
  end: (?<stop>(?={{BEAT}})|([a-z]+))
ThroughVariable:
  begin: "[(]"
  end: (?={{STOPS}})
OneKeywordOnly:
  begin: "[(]"
  end: (?={{BEAT}})(?!branch)|([)])`,
  });
  assert.deepEqual(lines(source), [21]);
});

test("each newline form counts as a line end", () => {
  const source = grammar({
    repository: String.raw`CrLf:
  begin: "[(]"
  end: (?=\r\n)|([)])
Cr:
  begin: "[(]"
  end: (?=\r)|([)])`,
  });
  assert.deepEqual(lines(source), []);
});
