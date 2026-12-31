import { defineFindingRule, type Finding } from "../utils/finding.ts";
import { getGrammarIndex } from "../utils/grammar-index.ts";
import { rangeInSite, readSites, writtenOut } from "../utils/rule-readings.ts";
import { type RegexGroup, regexGroups, scanRegex } from "../utils/regex-scan.ts";

interface CharClass {
  start: number;
  end: number;
  text: string;
}

function charClasses(source: string): CharClass[] {
  const classes: CharClass[] = [];
  let start: number | null = null;
  for (const tok of scanRegex(source)) {
    if (tok.text === "[" && !tok.inCharClass) {
      start = tok.index;
    } else if (tok.text === "]" && tok.inCharClass && start !== null) {
      classes.push({ start, end: tok.index, text: source.slice(start, tok.index + 1) });
      start = null;
    }
  }
  return classes;
}

export function negatedClassMatchesLineBreak(text: string): boolean {
  if (!text.startsWith("[^")) return false;
  for (const flags of ["u", ""]) {
    try {
      return new RegExp(text, flags).test("\n");
    } catch {}
  }
  return false;
}

export function repeats(source: string, at: number): boolean {
  const ch = source[at];
  if (ch === "*" || ch === "+") return true;
  if (ch === "{") {
    const m = /^\{(\d*)(,(\d*))?\}/.exec(source.slice(at));
    if (!m) return false;
    if (m[2] === undefined) return Number(m[1]) > 1;
    return m[3] === "" || Number(m[3]) > 1;
  }
  return false;
}

function skipQuantifier(source: string, at: number): number {
  let i = at;
  const ch = source[i];
  if (ch === "*" || ch === "+" || ch === "?") {
    i++;
  } else if (ch === "{") {
    const m = /^\{\d*(,\d*)?\}/.exec(source.slice(i));
    if (!m) return at;
    i += m[0].length;
  } else {
    return at;
  }
  if (source[i] === "?") i++;
  return i;
}

export const isLookbehind = (g: RegexGroup) =>
  g.kind === "lookbehind" || g.kind === "negative-lookbehind";
export const isLookahead = (g: RegexGroup) =>
  g.kind === "lookahead" || g.kind === "negative-lookahead";

export function readsOnAfter(source: string, after: number, groups: RegexGroup[]): boolean {
  let i = skipQuantifier(source, after);
  for (;;) {
    if (i >= source.length) return false;
    const ch = source[i];
    if (ch !== ")" && ch !== "|") return true;
    const group = groups.filter((g) => g.start < i && g.end >= i).sort((a, b) => b.start - a.start)[0];
    if (!group) {
      return false;
    }
    if (isLookahead(group)) return false;
    i = skipQuantifier(source, group.end + 1);
  }
}

function crossesLine(source: string, cls: CharClass, groups: RegexGroup[]): boolean {
  if (!negatedClassMatchesLineBreak(cls.text)) return false;
  const enclosing = groups.filter((g) => g.start < cls.start && g.end > cls.end);
  if (enclosing.some(isLookbehind)) return false;
  const lookahead = enclosing.filter(isLookahead).sort((a, b) => b.start - a.start)[0];
  const repeatable = enclosing.filter((g) => !lookahead || g.start > lookahead.start);
  return (
    repeats(source, cls.end + 1) ||
    repeatable.some((g) => repeats(source, g.end + 1)) ||
    readsOnAfter(source, cls.end + 1, groups)
  );
}

export default defineFindingRule(
  {
    type: "problem",
    docs: {
      description:
        "Disallow a negated character class that lets a pattern read past its line's break; add `\\r\\n` to the class.",
    },
    messages: {
      crosses: `{{site}}: \`{{cls}}\` matches a line break and the pattern reads on past it, into the next line, which VS Code and the editor never show it and an incremental reparse does not redo. Add \`\\r\\n\` to the class. See GRAMMAR.md §11.5.`,
    },
  },
  (context) => {
    const index = getGrammarIndex(context);
    const findings: Finding[] = [];
    for (const site of readSites(index)) {
      const source = writtenOut(site.source, 1);
      const groups = regexGroups(source);
      for (const cls of charClasses(source)) {
        if (!crossesLine(source, cls, groups)) continue;
        findings.push({
          loc: rangeInSite(context, site, source, cls.start, cls.text.length),
          messageId: "crosses",
          data: { site: `${site.name}.${site.key}`, cls: cls.text },
        });
      }
    }
    return findings;
  },
);
