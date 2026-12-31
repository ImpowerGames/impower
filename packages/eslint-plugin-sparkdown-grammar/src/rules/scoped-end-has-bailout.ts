import { defineFindingRule, type Finding } from "../utils/finding.ts";
import { getGrammarIndex, type GrammarIndex } from "../utils/grammar-index.ts";
import { regexGroups, scanRegex } from "../utils/regex-scan.ts";
import { isAsOriginal, ruleReadings, topicsOf, writtenOut } from "../utils/rule-readings.ts";

const NESTED_LEVELS = 2;

const BACKREFERENCE_SENTINEL = "(?:▓)";

const FILLERS = ["a", "7", "░"];

const LINE_PROBES: ((f: string) => [text: string, at: number])[] = [
  (f) => [`${f}${f}\n${f}`, 2],
  (f) => [`${f}${f}\r\n${f}`, 2],
  (f) => [`${f}${f}\r${f}`, 2],
  (f) => [`${f}${f}`, 2],
  (f) => [`${f}\n${f}`, 2],
  (f) => [`${f}\r\n${f}`, 3],
];

const DEFAULT_BEAT_KEYWORDS = ["scene", "branch"];

const BEAT_INDENTS = ["", "  ", "\t"];
const BEAT_PAYLOADS = [" ░", " next", " Next_2", ":", " :", ""];
const beatCandidates = (keyword: string): string[] =>
  BEAT_INDENTS.flatMap((indent) =>
    BEAT_PAYLOADS.map((payload) => `░\n${indent}${keyword}${payload}\n`),
  );

function matchesAt(regex: RegExp, text: string, at: number): boolean {
  regex.lastIndex = at;
  return regex.test(text);
}

export function withoutBackreferences(source: string): string {
  return source.replace(/\\(?:[1-9]|k<[^>]*>|[^])/g, (escape) =>
    /^\\(?:[1-9]|k<)/.test(escape) ? BACKREFERENCE_SENTINEL : escape,
  );
}

const beatPattern = (index: GrammarIndex): string | undefined => {
  const { variables, patternOf } = topicsOf(index);
  return variables["BEAT"] === undefined ? undefined : patternOf("BEAT");
};

export function compile(source: string): RegExp | undefined {
  try {
    return new RegExp(writtenOut(withoutBackreferences(source), NESTED_LEVELS), "muy");
  } catch {
    return undefined;
  }
}

const beatLinesCache = new WeakMap<GrammarIndex, string[]>();
function beatLines(index: GrammarIndex): string[] {
  let lines = beatLinesCache.get(index);
  if (!lines) {
    const pattern = beatPattern(index);
    const beat = pattern === undefined ? undefined : compile(pattern);
    const keywords = [topicsOf(index).variables["FLOW_BEAT_KEYWORDS"] ?? []].flat();
    lines = [...new Set([...keywords, ...DEFAULT_BEAT_KEYWORDS])]
      .flatMap(beatCandidates)
      .filter((line) => beat && matchesAt(beat, line, 2));
    beatLinesCache.set(index, lines);
  }
  return lines;
}

function atLineBoundary(regex: RegExp): boolean {
  return LINE_PROBES.some((probe) =>
    FILLERS.every((filler) => matchesAt(regex, ...probe(filler))),
  );
}

export function hasBailOut(index: GrammarIndex, end: string): boolean {
  const regex = compile(end);
  if (!regex) return hasTextualBailOut(index, end);
  if (atLineBoundary(regex)) return true;
  const beats = beatLines(index);
  return beats.length > 0 && beats.every((line) => matchesAt(regex, line, 2));
}

function hasTextualBailOut(index: GrammarIndex, end: string): boolean {
  const beat = beatPattern(index);
  const negated = regexGroups(end).filter((g) => g.kind === "negative-lookahead" || g.kind === "negative-lookbehind");
  return [...scanRegex(end)].some(({ text, index: at, inCharClass }) => {
    if (inCharClass || negated.some((g) => g.start < at && at < g.end)) return false;
    return text === "$" || end.startsWith("^(?!", at) || (beat !== undefined && end.startsWith(beat, at));
  });
}

export default defineFindingRule(
  {
    type: "problem",
    docs: {
      description:
        "Require a `{{BEAT}}` or `$` bail-out in every `begin`/`end` rule's `end:` pattern.",
    },
    messages: {
      noBailOut: `\`end:\` of {{name}} matches only after its closer, with no \`{{BEAT}}\` or line-end alternative, so a missing closer lets the rule run on to the end of the document. Add \`{{BEAT}}\` or \`$\` to its \`stopBefore:\`. See GRAMMAR.md §3.1, §18.`,
    },
  },
  (context) => {
    const index = getGrammarIndex(context);
    const findings: Finding[] = [];
    for (const reading of ruleReadings(index)) {
      const { name, sites } = reading;
      if (!sites.begin || !sites.end || isAsOriginal(index, reading, "end") || hasBailOut(index, sites.end.source)) continue;
      findings.push({ loc: sites.end.scalar.loc, messageId: "noBailOut", data: { name } });
    }
    return findings;
  },
);
