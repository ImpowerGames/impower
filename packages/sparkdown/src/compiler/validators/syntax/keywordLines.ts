import { blockCommentOpener, commentAt } from "../../syntax/codeComments";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import type { KeywordLineData } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule } from "../contracts";
import { KEYWORD_LINES, readKeywordLine, type KeywordLine } from "../../typecheck/bridge/keywordLineReading";
import { alternatorWithTextArm } from "../../syntax/armsAfterCode";
import diagnostics from "./keywordLines.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

const ALTERNATORS: ReadonlySet<string> = new Set(["queue", "cycle", "chain", "shuffle"]);

const STARTS_TEXT = {
  scene: diagnostics["text-starts-with-scene"],
  branch: diagnostics["text-starts-with-branch"],
  choose: diagnostics["text-starts-with-choose"],
  then: diagnostics["text-starts-with-then"],
  if: diagnostics["text-starts-with-if"],
  elseif: diagnostics["text-starts-with-elseif"],
  else: diagnostics["text-starts-with-else"],
  for: diagnostics["text-starts-with-for"],
  while: diagnostics["text-starts-with-while"],
  repeat: diagnostics["text-starts-with-repeat"],
  until: diagnostics["text-starts-with-until"],
  end: diagnostics["text-starts-with-end"],
  label: diagnostics["text-starts-with-label"],
  done: diagnostics["text-starts-with-done"],
  fin: diagnostics["text-starts-with-fin"],
} as const;

const ON_ARM_LINE = {
  scene: diagnostics["scene-on-arm-line"],
  branch: diagnostics["branch-on-arm-line"],
} as const;

const LONGEST_QUOTE = 48;
const LONGEST_LINE_BEFORE = 1000;

const alternatorWords = (text: string): string => /^\s*((?:shuffle\s+)?(?:queue|cycle|chain|shuffle|match|plural))/.exec(text)?.[1]?.replace(/\s+/g, " ") ?? "queue";

const shorten = (text: string): string => {
  if (text.length <= LONGEST_QUOTE) return text;
  const cut = text.lastIndexOf(" ", LONGEST_QUOTE);
  return `${text.slice(0, cut > 0 ? cut : LONGEST_QUOTE)}…`;
};

function quote(text: string): string {
  const short = shorten(text);
  const longest = Math.max(0, ...[...short.matchAll(/`+/g)].map(([run]) => run.length));
  const fence = "`".repeat(longest + 1);
  return longest > 0 ? `${fence} ${short} ${fence}` : `${fence}${short}${fence}`;
}

const CLOSED_COMMENT = /--\[(=*)\[(?<luau>.*?)\]\1\]|\/\*(?<story>.*?)\*\//g;

function commentWithSlashes(text: string): string | undefined {
  if (commentAt(text)?.isBlock === false) return quote(`// ${text.replace(/^-+/, "").trim()}`.trimEnd());
  const notes = [...text.matchAll(CLOSED_COMMENT)].map(({ groups }) => (groups!["luau"] ?? groups!["story"] ?? "").trim());
  const after = text.replace(CLOSED_COMMENT, "").trim();
  if (blockCommentOpener(after) || after.startsWith("/*")) return undefined;
  return quote(`// ${[...notes, after.replace(/^-+/, "").trim()].filter(Boolean).join(" ")}`.trimEnd());
}

type After = { place: "keyword"; header: string } | { place: "part"; part: string; keyword: string } | { place: "condition"; keyword: string } | { place: "value"; keyword: string };

function placeOf({ keyword, part }: KeywordLine): After {
  if (keyword === "label") return { place: "keyword", header: `label ${part}` };
  if (keyword === "until") return { place: "condition", keyword };
  if (keyword === "match" || keyword === "plural") return { place: "value", keyword };
  return part === "then" || part === "do" ? { place: "part", part, keyword } : { place: "keyword", header: part ?? keyword };
}

function commentReport(after: After, text: string): Reported {
  const comment = commentWithSlashes(text);
  if (after.place === "part") {
    const { part, keyword } = after;
    return comment === undefined
      ? report(diagnostics["comment-over-lines-after-keyword-part"], { part, keyword })
      : report(diagnostics["comment-after-keyword-part"], { part, keyword, comment });
  }
  const header = after.place === "keyword" ? after.header : after.keyword;
  return comment === undefined ? report(diagnostics["comment-over-lines-after-keyword"], { header }) : report(diagnostics["comment-after-keyword"], { header, comment });
}

function symbolsReport(after: After, symbols: string): Reported {
  const text = quote(symbols);
  if (after.place === "keyword") return report(diagnostics["symbols-after-keyword"], { header: after.header, text });
  if (after.place === "part") return report(diagnostics["symbols-after-keyword-part"], { part: after.part, keyword: after.keyword, text });
  return report(diagnostics[`symbols-after-keyword-${after.place}`], { keyword: after.keyword, text });
}

function blockReport(after: After): Reported {
  if (after.place === "part") return report(diagnostics["block-after-keyword-part"], { part: after.part, keyword: after.keyword });
  if (after.place === "keyword") return report(diagnostics["block-after-keyword"], { header: after.header });
  return report(diagnostics["block-after-keyword-value"], { keyword: after.keyword });
}

function textReport(after: After, keyword: string, written: string): Reported {
  if (after.place === "value") return report(diagnostics["text-after-alternator-value"], { keyword });
  const text = quote(written.replace(/^[;\s]+/, ""));
  if (after.place === "condition") return report(diagnostics["text-after-keyword-condition"], { keyword, text });
  if (after.place === "part") return report(diagnostics["text-after-keyword-part"], { part: after.part, keyword, text });
  const { header } = after;
  if (ALTERNATORS.has(keyword)) return report(diagnostics["text-after-alternator"], { header });
  return report(diagnostics[keyword === "done" || keyword === "fin" ? "text-after-flow-end" : "text-after-keyword"], { header, text });
}

function startsTextReport(keyword: string, written: string): Reported {
  const escaped = quote(`\\${written}`);
  if (Object.hasOwn(STARTS_TEXT, keyword)) return report(STARTS_TEXT[keyword as keyof typeof STARTS_TEXT], { escaped });
  return report(diagnostics[keyword === "match" || keyword === "plural" ? "text-starts-with-value-keyword" : "text-starts-with-block-keyword"], { keyword, escaped });
}

function reportOf(line: KeywordLine, written: string): Reported {
  const { keyword, is, rest } = line;
  if (is === "flow") return report(ON_ARM_LINE[keyword as keyof typeof ON_ARM_LINE], { escaped: quote(`\\${written}`) });
  if (is === "prose") return startsTextReport(keyword, written);
  if (is === "elseif") return report(diagnostics["if-after-else"]);
  const after = placeOf(line);
  if (is === "comment") return commentReport(after, rest.text);
  if (is === "block") return blockReport(after);
  return /[\p{L}\p{N}]/u.test(rest.text) ? textReport(after, keyword, rest.text) : symbolsReport(after, rest.text);
}

const linesIn = (text: string): number => text.split("\n").length - 1;

function dataOf({ opensBlock, markWidth }: Pick<KeywordLine, "opensBlock" | "markWidth">, headerLinesAbove: number): { data?: KeywordLineData } {
  if (!opensBlock && markWidth === undefined && headerLinesAbove === 0) return {};
  return {
    data: {
      ...(opensBlock ? { opensBlock } : {}),
      ...(markWidth !== undefined ? { markWidth } : {}),
      ...(headerLinesAbove > 0 ? { headerLinesAbove } : {}),
    },
  };
}

export const TEXT_ARM_AFTER_CODE: LocalSyntaxRule = {
  name: "textArmAfterCode",
  nodes: ["LuauSparkdownExplicitStatement"],
  check(node) {
    return node.inTree((syntax, read) => {
      const alternator = alternatorWithTextArm(syntax);
      if (!alternator) return [];
      const text = read(alternator.from, alternator.to);
      const from = alternator.from + text.search(/\S/);
      const start = syntax.from - node.from;
      const line = read(Math.max(0, from - LONGEST_LINE_BEFORE), from);
      return [
        {
          ...validationDiagnostic(report(diagnostics["text-arm-after-code"], { alternator: alternatorWords(text) }), from - start, alternator.from + text.trimEnd().length - start),
          ...dataOf({ opensBlock: false, markWidth: line.length - (line.lastIndexOf("\n") + 1) }, 0),
        },
      ];
    });
  },
};

export const TEXT_AFTER_KEYWORD: LocalSyntaxRule = {
  name: "textAfterKeyword",
  nodes: [...KEYWORD_LINES],
  check(node, _script, place) {
    return node.inTree((syntax, read) => {
      const line = readKeywordLine(syntax, read, place.noteRead);
      if (!line) return [];
      const start = syntax.from - node.from;
      const from = line.is === "prose" || line.is === "flow" ? line.from : line.rest.from;
      return [
        {
          ...validationDiagnostic(reportOf(line, read(line.from, line.to)), from - start, line.to - start),
          ...dataOf(line, linesIn(read(line.from, from))),
        },
      ];
    });
  },
};
