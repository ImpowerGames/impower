import { blockCommentOpener, commentAt } from "../../syntax/codeComments";
import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { DiagnosticSeverity, KEYWORD_LINE_CODE, type KeywordLineData } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule } from "../contracts";
import { KEYWORD_LINES, readKeywordLine, type KeywordLine } from "../../typecheck/bridge/keywordLineReading";

const DOES: Readonly<Record<string, string>> = {
  scene: "opens a scene",
  branch: "opens a branch",
  choose: "opens a menu",
  for: "opens a loop",
  while: "opens a loop",
  repeat: "opens a loop",
  elseif: "opens the next part of a block",
  else: "opens the last part of a block",
  then: "opens the last part of a menu",
  end: "closes a block",
  until: "closes a loop",
  label: "names a place",
  done: "ends the flow",
  fin: "ends the story",
};

const TAKES: Readonly<Record<string, string>> = {
  scene: "only a name, parameters and tags",
  branch: "only a name, parameters and tags",
  if: "only a condition and `then`",
  elseif: "only a condition and `then`",
  for: "only a loop's values and `do`",
  while: "only a condition and `do`",
  until: "only a condition",
  match: "only a value",
  plural: "only a value",
  label: "only a name",
};

const ALTERNATORS: ReadonlySet<string> = new Set(["queue", "cycle", "chain", "shuffle", "match", "plural"]);

const VALUE: Readonly<Record<string, string>> = { until: "condition", match: "value", plural: "value" };

const LONGEST_QUOTE = 48;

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

function place({ keyword, part }: KeywordLine): string {
  if (keyword === "label") return `\`label ${part}\``;
  if (VALUE[keyword]) return `the ${VALUE[keyword]} of \`${keyword}\``;
  return part === "then" || part === "do" ? `the \`${part}\` of this \`${keyword}\`` : `\`${part ?? keyword}\``;
}

const CLOSED_COMMENT = /--\[(=*)\[(?<luau>.*?)\]\1\]|\/\*(?<story>.*?)\*\//g;

function commentRemedy(text: string): string {
  if (commentAt(text)?.isBlock === false) return `Write it as ${quote(`// ${text.replace(/^-+/, "").trim()}`.trimEnd())}.`;
  const notes = [...text.matchAll(CLOSED_COMMENT)].map(({ groups }) => (groups!["luau"] ?? groups!["story"] ?? "").trim());
  const after = text.replace(CLOSED_COMMENT, "").trim();
  if (blockCommentOpener(after) || after.startsWith("/*")) return "Write it on a line of its own.";
  return `Write it as ${quote(`// ${[...notes, after.replace(/^-+/, "").trim()].filter(Boolean).join(" ")}`.trimEnd())}.`;
}

function remedy({ keyword, is, rest }: KeywordLine): string {
  if (is === "comment") return commentRemedy(rest.text);
  if (is === "elseif") return "Write `elseif`, as one word, to test another condition.";
  if (is === "block") return "Put each part of the block on a line of its own.";
  if (!/[\p{L}\p{N}]/u.test(rest.text)) return `Remove ${quote(rest.text)}.`;
  if (ALTERNATORS.has(keyword)) return "Write each arm on a line of its own, as `| ...`.";
  const written = quote(rest.text.replace(/^[;\s]+/, ""));
  return keyword === "done" || keyword === "fin" ? `Write ${written} on a line of its own.` : `Write ${written} on the next line.`;
}

function messageOf(line: KeywordLine, written: string): string {
  const { keyword, is } = line;
  if (is === "flow") {
    return `\`${keyword}\` opens a ${keyword}, and a ${keyword} can't start on an arm's line. To show this line as text, write ${quote(`\\${written}`)}.`;
  }
  if (is === "prose") {
    return `\`${keyword}\` ${DOES[keyword] ?? "opens a block"} here, and ${TAKES[keyword] ?? "nothing"} can follow it on its line. To show this line as text, write ${quote(`\\${written}`)}.`;
  }
  return `${is === "comment" ? "Only a `//` comment" : "Nothing"} can follow ${place(line)} on its line. ${remedy(line)}`;
}

const linesIn = (text: string): number => text.split("\n").length - 1;

function dataOf({ opensBlock, markWidth }: KeywordLine, headerLinesAbove: number): { data?: KeywordLineData } {
  if (!opensBlock && markWidth === undefined && headerLinesAbove === 0) return {};
  return {
    data: {
      ...(opensBlock ? { opensBlock } : {}),
      ...(markWidth !== undefined ? { markWidth } : {}),
      ...(headerLinesAbove > 0 ? { headerLinesAbove } : {}),
    },
  };
}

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
          kind: "diagnostic",
          from: from - start,
          to: line.to - start,
          code: KEYWORD_LINE_CODE,
          severity: DiagnosticSeverity.Error,
          message: diagnosticMarkup(messageOf(line, read(line.from, line.to))),
          ...dataOf(line, linesIn(read(line.from, from))),
        },
      ];
    });
  },
};
