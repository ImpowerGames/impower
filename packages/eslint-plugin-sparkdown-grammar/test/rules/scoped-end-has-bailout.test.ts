import assert from "node:assert/strict";
import { test } from "node:test";
import { grammar, grammarFile, lintRule, readGrammarFile } from "../../src/utils/lint-fixture.ts";

const open = (source: string, file?: string): string[] => {
  assert.deepEqual(lintRule(source, "topic-file-builds", file), []);
  return lintRule(source, "scoped-end-has-bailout", file).map((m) => m.message.match(/^`end:` of (\w+)/)![1]!);
};

const BEAT = "BEAT: ^{{BEAT_WORD}}[ ]\nBEAT_WORD: [scene, branch]";

test("an end with a line end or BEAT passes; a bare closer fails", () => {
  const source = grammar({
    variables: `${BEAT}
EOL: [$, '[ ]*$']
STOP: ['{{EOL}}', '[;]']`,
    repository: `LineEnd:
  begin: a
  end: '[)]'
  stopBefore: $
Beat:
  begin: a
  end: '[)]'
  stopBefore: '{{BEAT}}'
ThroughVariable:
  begin: a
  end: '{{STOP}}'
CharClassDollar:
  begin: a
  end: '[$]'
Closer:
  begin: a
  end: '[)]'
MatchOnly:
  match: a`,
  });
  assert.deepEqual(open(source), ["CharClassDollar", "Closer"]);
});

test("a line end or BEAT inside a negative lookaround is no bail-out", () => {
  const source = grammar({
    variables: `${BEAT}
COMMENT: [$, '//']`,
    repository: `NotAtEnd:
  begin: a
  end: (?!$)[)]
NotBeat:
  begin: a
  end: (?<!{{BEAT}})[)]
IndentationBlock:
  begin: a
  stopBefore: ^(?!{{COMMENT}})`,
  });
  assert.deepEqual(open(source), ["NotAtEnd", "NotBeat"]);
});

test("a line end reached only through the closer is no bail-out", () => {
  const source = grammar({
    repository: `NeedsCloser:
  begin: '[(]'
  end: '[)]$'
OptionalCloser:
  begin: '[(]'
  end: '[)]?$'`,
  });
  assert.deepEqual(open(source), ["NeedsCloser"]);
});

test("a pattern JavaScript does not compile falls back to the textual check", () => {
  const source = grammar({
    variables: BEAT,
    repository: `TextualEnd:
  begin: a
  end: \\G[)]
  stopBefore: \\G$
TextualBeat:
  begin: a
  end: \\G[)]
  stopBefore: '{{BEAT}}'
TextualNegatedBeat:
  begin: a
  end: \\G(?!{{BEAT}})[)]
TextualCloser:
  begin: a
  end: \\G[)]`,
  });
  assert.deepEqual(open(source), ["TextualNegatedBeat", "TextualCloser"]);
});

test("a back-reference to a label of the begin is a required closer", () => {
  const source = grammar({
    repository: `Delimited:
  begin: (?<quote>["])
  end: \\k<quote>
DelimitedOrLineEnd:
  begin: (?<quote>["])
  end: \\k<quote>
  stopBefore: $`,
  });
  assert.deepEqual(open(source), ["Delimited"]);
});

test("only a reachable BEAT counts, whatever the closer spells", () => {
  const source = grammar({
    variables: BEAT,
    repository: `ClosesOnKeyword:
  begin: '[(]'
  end: scene
BeatOrWord:
  begin: '[(]'
  end: '[a-z]+'
  stopBefore: '{{BEAT}}'`,
  });
  assert.deepEqual(open(source), ["ClosesOnKeyword"]);
});

test("assertions around BEAT keep their meaning", () => {
  const source = grammar({
    variables: BEAT,
    repository: `WordBoundaryBeat:
  begin: '[(]'
  end: '[)]'
  stopBefore: \\b{{BEAT}}
ContradictedBeat:
  begin: '[(]'
  end: '[)]'
  stopBefore: (?!scene[ ]){{BEAT}}
OneKeywordOnly:
  begin: '[(]'
  end: '[)]'
  stopBefore: (?!branch){{BEAT}}
SharedStops:
  begin: '[(]'
  stopBefore: ['{{BEAT}}', '[a-z]+']`,
  });
  assert.deepEqual(open(source), ["ContradictedBeat", "OneKeywordOnly"]);
});

test("the grammar's own BEAT is probed as written", () => {
  const changed = readGrammarFile("selectors").replace(/^repository:\n/m, () => `repository:
  # referenced-from: a fixture
  Probes:
    patterns: [ProbePlainBeat, ProbeMissesIndentedBeats, ProbeExcludesEveryBeat, ProbeBorrowedCloser]
  ProbePlainBeat:
    begin: '[(]'
    end: '[)]'
    stopBefore: '{{BEAT}}'
  ProbeMissesIndentedBeats:
    begin: '[(]'
    end: '[)]'
    stopBefore: \\b{{BEAT}}
  ProbeExcludesEveryBeat:
    begin: '[(]'
    end: '[)]'
    stopBefore: (?![^\\S\\r\\n]*\\w){{BEAT}}
  ProbeBorrowedCloser:
    begin: '[(]'
    end: '{{PROBE_WORD}}[ ]+\\W'
    stopBefore: (?!{{BEAT}}){{BEAT}}
`);
  const source = changed.replace(/^variables:\n/m, "variables:\n  PROBE_WORD: [scene, branch]\n");
  assert.deepEqual(open(source, grammarFile("selectors")), [
    "ProbeMissesIndentedBeats",
    "ProbeExcludesEveryBeat",
    "ProbeBorrowedCloser",
  ]);
});

test("the words of FLOW_BEAT_KEYWORDS are witnesses for a BEAT that demands an identifier", () => {
  const source = grammar({
    variables: `STORY_NAME_START: (?<![a-z])
STORY_NAME_END: (?![a-z])
FLOW_BEAT_KEYWORDS:
  words: [chapter]
BEAT: ^{{FLOW_BEAT_KEYWORDS}}[ ]+[A-Za-z_]`,
    repository: `Chapter:
  begin: '[(]'
  end: '[)]'
  stopBefore: ^chapter[ ]
Scene:
  begin: '[(]'
  end: '[)]'
  stopBefore: ^scene[ ]`,
  });
  assert.deepEqual(open(source), ["Scene"]);
});

test("without a BEAT that a beat line matches, only a line end is a bail-out", () => {
  const rules = `LineEnd:
  begin: '[(]'
  end: '[)]'
  stopBefore: $
Closer:
  begin: '[(]'
  end: '[)]'`;
  assert.deepEqual(open(grammar({ repository: rules })), ["Closer"]);
  assert.deepEqual(open(grammar({ variables: "BEAT: ^beat-[0-9]+[ ]", repository: rules })), ["Closer"]);
});

test("a closer class that matches some line text is no bail-out", () => {
  const source = grammar({
    repository: `SymbolCloser:
  begin: '[(]'
  end: '[^\\w\\s]'
AnyNonSpace:
  begin: '[(]'
  stopBefore: \\S`,
  });
  assert.deepEqual(open(source), ["SymbolCloser"]);
});

test("alternatives may share the line-end check between them", () => {
  const source = grammar({
    repository: `SplitLookbehind:
  begin: '[(]'
  stopBefore: ['(?<=\\w)$', '(?<=\\W)$']
WordOnly:
  begin: '[(]'
  end: ['(?<=\\w)[)]', '(?<=\\W)[)]']`,
  });
  assert.deepEqual(open(source), ["WordOnly"]);
});

test("each newline form counts as a line end", () => {
  const source = grammar({
    repository: `CrLf:
  begin: '[(]'
  end: '[)]'
  stopBefore: \\r\\n
Cr:
  begin: '[(]'
  end: '[)]'
  stopBefore: \\r`,
  });
  assert.deepEqual(open(source), []);
});
