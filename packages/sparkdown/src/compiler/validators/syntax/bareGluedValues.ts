import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { diagnosticMarkup } from "../../diagnostics/compilerDiagnostics";
import { nodeNameSet } from "../../syntax/ruleNames";
import type { LocalSyntaxRule, NodeView } from "../contracts";

export const BARE_GLUED_VALUE_CODE = "bare-glued-value";

const NOT_STORY_TEXT: ReadonlySet<string> = nodeNameSet([
  "LuauString",
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauMultilineString",
  "LuauInterpolatedString",
  "LuauStoryTextLiteral",
  "Raw",
  "ChoiceStartRawContent",
  "ChoiceOnlyRawContent",
  "ChoiceInnerRawContent",
]);

const KEYWORDS: ReadonlySet<string> = new Set(["match", "plural"]);

const STRUCK_SPANS: ReadonlySet<string> = nodeNameSet([
  "Strikethrough",
  "ChoiceStartStrikethrough",
  "ChoiceOnlyStrikethrough",
  "ChoiceInnerStrikethrough",
  "ArmStrikethrough",
  "GluedArmStrikethrough",
  "NestedStrikethrough",
  "ChoiceStartNestedStrikethrough",
  "ChoiceOnlyNestedStrikethrough",
  "ChoiceInnerNestedStrikethrough",
  "ArmNestedStrikethrough",
  "GluedArmNestedStrikethrough",
]);

const TEXT_UNITS: ReadonlySet<string> = nodeNameSet(["Word", "Space", "Punctuation", "SpanOpenMark", "SpanCloseMark", "Glue"]);

const CHOICE_TEXT_RUNS: ReadonlySet<string> = nodeNameSet([
  "ChoiceStartTextContent",
  "ChoiceOnlyTextContent",
  "ChoiceInnerTextContent",
  "ChoiceStartSpanText",
  "ChoiceOnlySpanText",
  "ChoiceInnerSpanText",
]);

const DISPLAY_TEXT_RUNS: ReadonlySet<string> = nodeNameSet(["TextChunk"]);

const BREAKS: ReadonlySet<string> = nodeNameSet(["Break"]);

const UNCLOSED_SPAN_MARKS: ReadonlySet<string> = new Set(["*", "_", "^", "/", "-", "~", ":"]);

const CHOICE_DOTS: ReadonlySet<string> = nodeNameSet(["ChoiceTextDots"]);

const VALUE_MARKS: ReadonlySet<string> = nodeNameSet(["SpanOpenMark", "SpanCloseMark", "ChoiceSpanMarkText"]);

const isMark = (node: NodeView | null | undefined, mark: string): boolean =>
  node?.name === "Punctuation" && node.text() === mark;

const isSpace = (node: NodeView | null | undefined): boolean =>
  node?.name === "Space" || (node?.name === "Punctuation" && node.text().trim() === "");

function beforeOpenMarks(node: NodeView | null): NodeView | null {
  let at = node;
  while (at?.name === "Punctuation" && UNCLOSED_SPAN_MARKS.has(at.text())) at = at.prevSibling;
  return at;
}

function glueEndingAt(dot: NodeView | null): boolean {
  const first = dot?.prevSibling ?? null;
  if (!dot || !first || !isMark(dot, ".") || !isMark(first, ".")) return false;
  const before = beforeOpenMarks(first.prevSibling);
  return first.to === dot.from && (before === null || isSpace(before));
}

function glueStartsAt(nodes: readonly NodeView[], at: number): boolean {
  const [space, dot, second, after] = [nodes[at], nodes[at + 1], nodes[at + 2], nodes[at + 3]];
  if (!space || !dot || !second || !isSpace(space) || !isMark(dot, ".") || !isMark(second, ".")) return false;
  return dot.to === second.from && (!after || isSpace(after));
}

function skipSpaces(node: NodeView | null): NodeView | null {
  let at = node;
  while (at && isSpace(at)) at = at.prevSibling;
  return at;
}

function textUnits(container: NodeView, nodes: NodeView[]): void {
  for (let child = container.firstChild; child; child = child.nextSibling) {
    if (child.from === child.to) continue;
    if (TEXT_UNITS.has(child.name) || !child.firstChild) nodes.push(child);
    else textUnits(child, nodes);
  }
}

function textAfter(keyword: NodeView): NodeView[] {
  const nodes: NodeView[] = [];
  const take = (first: NodeView | null) => {
    for (let at = first; at; at = at.nextSibling) {
      if (STRUCK_SPANS.has(at.name) || CHOICE_TEXT_RUNS.has(at.name) || CHOICE_DOTS.has(at.name)) textUnits(at, nodes);
      else nodes.push(at);
    }
  };
  take(keyword.nextSibling);
  let run = keyword.parent;
  while (run && !CHOICE_TEXT_RUNS.has(run.name)) run = run.parent;
  if (run) take(run.nextSibling);
  else takeAcrossArrows(keyword, nodes);
  return nodes;
}

function takeAcrossArrows(keyword: NodeView, nodes: NodeView[]): void {
  const chunk = keyword.parent?.parent;
  if (!chunk || !DISPLAY_TEXT_RUNS.has(chunk.name)) return;
  let crossed = false;
  for (let at = chunk.nextSibling; at; at = at.nextSibling) {
    const last = nodes[nodes.length - 1];
    const arrow = BREAKS.has(at.name) && isMark(last, "=") && last?.to === at.from;
    if (!arrow && (!crossed || BREAKS.has(at.name))) return;
    crossed = true;
    if (DISPLAY_TEXT_RUNS.has(at.name)) textUnits(at, nodes);
    else nodes.push(at);
  }
}

const isValuePart = (node: NodeView): boolean =>
  node.name === "Word" ||
  node.name === "TextDirective" ||
  VALUE_MARKS.has(node.name) ||
  (node.name === "Punctuation" && !isSpace(node) && !isMark(node, "|"));

function bareGluedValue(keyword: NodeView): { from: number; to: number; text: string } | null {
  if (!isSpace(keyword.prevSibling) || !glueEndingAt(skipSpaces(keyword.prevSibling))) return null;
  const nodes = textAfter(keyword);
  if (!nodes[0] || !isSpace(nodes[0])) return null;
  let at = 1;
  while (nodes[at] && isSpace(nodes[at])) at++;
  const value = nodes[at];
  if (!value || !isValuePart(value) || isMark(value, "(")) return null;
  const parts = [value];
  for (at++; nodes[at] && nodes[at]!.from === parts[parts.length - 1]!.to && isValuePart(nodes[at]!); at++) parts.push(nodes[at]!);
  while (nodes[at] && isSpace(nodes[at])) at++;
  if (!nodes[at] || !isMark(nodes[at], "|")) return null;
  for (at++; nodes[at]; at++) {
    if (nodes[at]!.name === "Glue" || glueStartsAt(nodes, at)) {
      return { from: value.from, to: parts[parts.length - 1]!.to, text: parts.map((part) => part.text()).join("") };
    }
  }
  return null;
}

function inStoryText(node: NodeView): boolean {
  for (let at: NodeView | null = node; at; at = at.parent) {
    if (NOT_STORY_TEXT.has(at.name)) return false;
  }
  return true;
}

export const BARE_GLUED_VALUES: LocalSyntaxRule = {
  name: "bareGluedValues",
  nodes: ["Word"],
  check(node) {
    const keyword = node.text();
    if (!KEYWORDS.has(keyword) || !inStoryText(node)) return [];
    const value = bareGluedValue(node);
    if (!value) return [];
    return [
      {
        kind: "diagnostic",
        from: value.from,
        to: value.to,
        code: BARE_GLUED_VALUE_CODE,
        severity: DiagnosticSeverity.Warning,
        message: diagnosticMarkup(
          `This line looks like a \`${keyword}\` set between \`..\` marks, but it is printed as text because its value has no brackets. If a set was meant, write \`.. ${keyword}(${value.text}) | ...\``,
        ),
      },
    ];
  },
};
