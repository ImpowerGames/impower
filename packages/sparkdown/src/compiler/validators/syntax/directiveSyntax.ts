import GRAMMAR_DEFINITION from "../../../../language/sparkdown.language-grammar.json";
import { LAYOUT_VERBS, LayoutVerb } from "../../../../language/sparkdown.layout-verbs";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import { formatList } from "../../diagnostics/messageFormatting";
import { ancestorMatching, hasAncestorNamed } from "../../syntax/cstTraversal";
import {
  DIRECTIVE_CLAUSE_WORDS,
  DIRECTIVE_FLAG_WORDS,
  DIRECTIVE_NODE_BRACKETS,
  DIRECTIVE_TIMING_WORDS,
  directiveClauseWords,
  directiveOwners,
  directiveValueKind,
  readSourceDirective,
  usingRefusalOf,
  type SourceDirective,
} from "../../syntax/directives";
import { nodeNameSet } from "../../syntax/ruleNames";
import { inPlainDefineKey } from "../../syntax/styleSyntax";
import unreadDiagnostics from "../../syntax/unreadSyntax.diagnostics.ts";
import type { LocalSyntaxRule, NodeRule, NodeView, Outcome } from "../contracts";
import { statementReader, viewReader } from "../viewReader";
import diagnostics from "./directiveSyntax.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

const UNCLOSED_DIRECTIVE_CLOSERS: Readonly<Record<string, string>> = { "[[": "]]", "((": "))" };

const STORY_TEXT_LITERAL = new Set(["LuauStoryTextLiteral"]);

const IMAGE_CONTROL_KEYWORDS = GRAMMAR_DEFINITION.variables.IMAGE_CONTROL_KEYWORDS || [];
const AUDIO_CONTROL_KEYWORDS = GRAMMAR_DEFINITION.variables.AUDIO_CONTROL_KEYWORDS || [];
const LOAD_CONTROL_KEYWORDS = GRAMMAR_DEFINITION.variables.LOAD_CONTROL_KEYWORDS || [];
const MOVIE_CONTROL_KEYWORDS: string[] = GRAMMAR_DEFINITION.variables.MOVIE_CONTROL_KEYWORDS || [];

const BRACKET_CONTROL_KEYWORDS = [
  ...IMAGE_CONTROL_KEYWORDS,
  ...LAYOUT_VERBS,
  ...LOAD_CONTROL_KEYWORDS,
  ...MOVIE_CONTROL_KEYWORDS,
];

const ASSET_COMMAND = nodeNameSet(["ImageCommand", "AudioCommand"]);
const NAME_VALUE_CLAUSE_KEYWORDS: ReadonlySet<string> = new Set(["with", "using", "ease"]);

const REFUSED_USINGS = {
  sound: diagnostics["using-on-sound-line"],
  clear: diagnostics["using-on-clear"],
  animate: diagnostics["using-on-animate-without-picture"],
} as const;

const notOneVideo = (from: number, to: number): Outcome => validationDiagnostic(report(diagnostics["not-one-video"]), from, to);

function cutsceneIssues(outcomes: Outcome[], directive: SourceDirective): void {
  const { control, target, names } = directive;
  if (!control) return;
  if (!target) {
    outcomes.push(notOneVideo(control.from, control.to));
    return;
  }
  if (target.text.includes("+")) {
    outcomes.push(notOneVideo(target.from, names.at(-1)?.to ?? target.to));
    return;
  }
  if (names.length > 0) {
    outcomes.push(notOneVideo(names[0]!.from, names.at(-1)!.to));
  }
  for (const clause of directive.clauses) {
    const stray = clause.takesValue
      ? NAME_VALUE_CLAUSE_KEYWORDS.has(clause.word.text)
        ? undefined
        : clause.value
      : DIRECTIVE_CLAUSE_WORDS.includes(clause.word.text)
        ? undefined
        : clause.word;
    if (stray && directiveValueKind(stray.text) === "name") {
      outcomes.push(notOneVideo(stray.from, stray.to));
    }
  }
}

function controlIssues(outcomes: Outcome[], directive: SourceDirective): void {
  const { bracket, kind, control } = directive;
  if (!control) return;
  if (bracket === "image" && !BRACKET_CONTROL_KEYWORDS.includes(control.text)) {
    const commands = formatList(BRACKET_CONTROL_KEYWORDS)!;
    outcomes.push(validationDiagnostic(report(diagnostics["unknown-command"], { commands }), control.from, control.to));
  } else if (bracket === "audio" && !AUDIO_CONTROL_KEYWORDS.includes(control.text)) {
    const controls = formatList(AUDIO_CONTROL_KEYWORDS)!;
    outcomes.push(validationDiagnostic(report(diagnostics["unknown-audio-control"], { controls }), control.from, control.to));
  } else if (kind === "cutscene") {
    cutsceneIssues(outcomes, directive);
  }
}

function framingWordReport(word: string, control: string | undefined, namesPicture: boolean): Reported | undefined {
  if (word === "at") {
    if (control !== undefined && control !== "show") return report(diagnostics["at-without-show"], { control });
    return namesPicture ? undefined : report(diagnostics["at-without-picture"]);
  }
  if (word !== "to" || control === "animate") return undefined;
  return control ? report(diagnostics["to-without-animate"], { control }) : report(diagnostics["to-on-bare-picture-line"]);
}

function framingClauseIssues(outcomes: Outcome[], directive: SourceDirective): void {
  const control = directive.control?.text;
  for (const { word } of directive.clauses) {
    const misplaced = framingWordReport(word.text, control, directive.names.length > 0);
    if (misplaced) outcomes.push(validationDiagnostic(misplaced, word.from, word.to));
  }
  const first = directive.names[0];
  const last = directive.names.at(-1);
  if (control === "animate" && first && last && directive.clauses.some((clause) => clause.word.text === "to")) {
    outcomes.push(validationDiagnostic(report(diagnostics["picture-on-animate-to"]), first.from, last.to));
  }
}

function usingClauseIssues(outcomes: Outcome[], directive: SourceDirective): void {
  const usings = directive.clauses.filter((clause) => clause.word.text === "using").map((clause) => clause.word);
  if (usings.length === 0) return;
  const control = directive.control?.text;
  const refusal = usingRefusalOf(directive);
  if (refusal) {
    for (const word of usings) outcomes.push(validationDiagnostic(report(REFUSED_USINGS[refusal]), word.from, word.to));
    return;
  }
  const line = directive.kind === "layout" ? `${control ?? LayoutVerb.open} inventory` : "show portrait hero";
  for (const word of usings.slice(1)) {
    outcomes.push(validationDiagnostic(report(diagnostics["second-using"], { line }), word.from, word.to));
  }
}

function untimedLineClauseIssues(outcomes: Outcome[], directive: SourceDirective): void {
  if (directive.control?.text !== "animate" || directive.names.length > 0) return;
  if (directive.clauses.some((clause) => clause.word.text === "to")) return;
  for (const clause of directiveOwners(directive.kind, directive.clauses).line) {
    const keyword = clause.word.text;
    if (!DIRECTIVE_TIMING_WORDS.includes(keyword)) continue;
    outcomes.push(
      validationDiagnostic(report(diagnostics["untimed-clause"], { clause: keyword }), clause.word.from, clause.value?.to ?? clause.word.to),
    );
  }
}

const MISSING_NAMES = {
  "with:image": diagnostics["missing-animation-name"],
  "with:audio": diagnostics["missing-modulation-name"],
  "using:image": diagnostics["missing-transition-name"],
  "using:audio": diagnostics["missing-transition-name"],
  "ease:image": diagnostics["missing-ease-name"],
} as const;

const missingNameOf = (clause: string) => (Object.hasOwn(MISSING_NAMES, clause) ? MISSING_NAMES[clause as keyof typeof MISSING_NAMES] : undefined);

function layoutPathReport(
  directive: SourceDirective,
  valueText: string | undefined,
  valueKind: string | undefined,
): Reported {
  const { control, target, path = [] } = directive;
  const name = target?.text ?? "menu";
  if (control?.text === LayoutVerb.close) return report(diagnostics["to-on-close"], { layout: name });
  if (control?.text === LayoutVerb.clear) return report(diagnostics["to-on-clear"], { layout: name });
  const steps = [name, ...path.map((step) => step.text)];
  const placeholder = steps.includes("settings") ? "controls" : "settings";
  const shown = valueKind === "name" ? valueText : placeholder;
  const line = `open ${[...steps, shown].join(" to ")}`;
  return valueKind === "name"
    ? report(diagnostics["late-layout-path"], { line })
    : report(diagnostics["missing-inner-layout"], { layout: steps.at(-1)!, line });
}

function clauseValueReport(
  directive: SourceDirective,
  keyword: string,
  valueText: string | undefined,
  valueKind: string | undefined,
): Reported | undefined {
  if (keyword === "after" || keyword === "over") {
    return valueKind !== "time" && valueKind !== "number"
      ? report(diagnostics["missing-clause-time"], { clause: keyword })
      : undefined;
  }
  const missingName = missingNameOf(`${keyword}:${directive.bracket}`);
  if (missingName) {
    return valueKind !== "name" ? report(missingName) : undefined;
  }
  if (directive.bracket === "image" && directive.kind === "image" && (keyword === "at" || keyword === "to")) {
    return valueKind !== "name"
      ? report(diagnostics["missing-framing-name"], { clause: keyword })
      : undefined;
  }
  if (directive.kind === "layout" && keyword === "to") {
    return layoutPathReport(directive, valueText, valueKind);
  }
  if (keyword === "to" && (valueKind !== "number" || Number(valueText) < 0)) {
    return report(diagnostics["missing-fade-level"]);
  }
  return undefined;
}

function clauseValueIssues(outcomes: Outcome[], directive: SourceDirective): void {
  for (let index = 0; index < directive.clauses.length; index++) {
    const clause = directive.clauses[index]!;
    const keyword = clause.word.text;
    if (!clause.takesValue) {
      const next = directive.clauses[index + 1];
      const nextKind = next ? directiveValueKind(next.word.text) : undefined;
      if (
        DIRECTIVE_FLAG_WORDS.includes(keyword) &&
        next &&
        !next.takesValue &&
        !DIRECTIVE_CLAUSE_WORDS.includes(next.word.text) &&
        (nextKind === "time" || nextKind === "number")
      ) {
        outcomes.push(
          validationDiagnostic(report(diagnostics["value-after-flag"], { flag: keyword }), clause.word.from, next.word.to),
        );
      }
      continue;
    }
    const value = clause.value;
    const valueKind = value ? directiveValueKind(value.text) : undefined;
    const refused = clauseValueReport(directive, keyword, value?.text, valueKind);
    if (!refused) continue;
    const at = value ?? clause.word;
    const isPath = directive.kind === "layout" && keyword === "to";
    outcomes.push(validationDiagnostic(refused, isPath ? clause.word.from : at.from, at.to));
  }
}

export const DIRECTIVE_SYNTAX: NodeRule = {
  name: "directiveSyntax",
  nodes: Object.keys(DIRECTIVE_NODE_BRACKETS),
  check(node) {
    if (inPlainDefineKey(node, statementReader(node))) return [];
    const directive = readSourceDirective(node, viewReader(node));
    if (!directive) return [];
    const outcomes: Outcome[] = [];
    controlIssues(outcomes, directive);
    if (directive.bracket === "image" && directive.kind === "image") {
      for (const name of directive.names) {
        if (/^[:~]/.test(name.text)) {
          outcomes.push(validationDiagnostic(report(diagnostics["filter-before-image-name"], { mark: name.text[0]! }), name.from, name.to));
        }
      }
      framingClauseIssues(outcomes, directive);
      untimedLineClauseIssues(outcomes, directive);
    } else {
      for (const { word } of directive.clauses) {
        if (word.text !== "at") continue;
        outcomes.push(validationDiagnostic(report(diagnostics["at-outside-picture-line"]), word.from, word.to));
      }
    }
    if (directive.bracket === "audio") {
      for (const { word } of directive.clauses.filter((clause) => clause.word.text === "with").slice(1)) {
        outcomes.push(validationDiagnostic(report(diagnostics["second-with"]), word.from, word.to));
      }
    }
    usingClauseIssues(outcomes, directive);
    clauseValueIssues(outcomes, directive);
    return outcomes;
  },
};

export const UNCLOSED_DIRECTIVE: LocalSyntaxRule = {
  name: "unclosedDirective",
  nodes: ["LiteralDirectiveOpener"],
  check(node) {
    if (inPlainDefineKey(node, statementReader(node))) return [];
    const opener = node.text();
    if (!Object.hasOwn(UNCLOSED_DIRECTIVE_CLOSERS, opener)) return [];
    const unclosed = diagnostics[hasAncestorNamed(node, STORY_TEXT_LITERAL) ? "unclosed-directive-in-story-text" : "unclosed-directive"];
    return [validationDiagnostic(report(unclosed, { opener, closer: UNCLOSED_DIRECTIVE_CLOSERS[opener]! }), node.from, node.to)];
  },
};

export const DIRECTIVE_ILLEGAL_CHAR: LocalSyntaxRule = {
  name: "directiveIllegalChar",
  nodes: ["IllegalChar"],
  check(node) {
    if (inPlainDefineKey(node, statementReader(node))) return [];
    const command = ancestorMatching(node, ASSET_COMMAND, Infinity) as NodeView | null;
    if (!command) return [];
    const directive = readSourceDirective(command, statementReader(node));
    if (directive && directiveClauseWords(directive).some((word) => word.from <= node.from && node.to <= word.to)) {
      return [];
    }
    return [validationDiagnostic(report(unreadDiagnostics["invalid-syntax"]), node.from, node.to)];
  },
};
