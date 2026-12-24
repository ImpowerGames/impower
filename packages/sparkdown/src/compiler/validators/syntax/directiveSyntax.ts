import GRAMMAR_DEFINITION from "../../../../language/sparkdown.language-grammar.json";
import { LAYOUT_VERBS, LayoutVerb } from "../../../../language/sparkdown.layout-verbs";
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
  type UsingRefusal,
} from "../../syntax/directives";
import { nodeNameSet } from "../../syntax/ruleNames";
import { inPlainDefineKey } from "../../syntax/styleSyntax";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule, NodeView, Outcome, ScriptPlace } from "../contracts";
import { statementReader, viewReader } from "../viewReader";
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

const PLAY_ONE_VIDEO =
  "`play` takes one video name\n> e.g. `[[play intro]]`, `[[play intro loop using fade]]`";

const ASSET_COMMAND = nodeNameSet(["ImageCommand", "AudioCommand"]);
const NAME_VALUE_CLAUSE_KEYWORDS: ReadonlySet<string> = new Set(["with", "using", "ease"]);

const USING_REFUSAL_MESSAGES: Readonly<Record<UsingRefusal, string>> = {
  sound:
    "`using` names how a picture arrives or leaves, so it does not belong on a sound line\n> e.g. `[[show portrait hero using fade]]`",
  clear:
    "`using` names how a layout arrives or leaves, and `clear` opens and closes none\n> e.g. `[[close inventory using fade]]`",
  animate:
    "`using` names how the picture an `animate` adds arrives, and this `animate` names no picture\n> e.g. `[[animate backdrop dusk using fade]]`",
};

const unclosedDirectiveMessage = (opener: string, closer: string, inStoryText: boolean): string =>
  inStoryText
    ? `This \`${opener}\` opens no directive, because no \`${closer}\` closes it before the story text's closing backtick, so the game shows it as text. Close it inside the same story text.`
    : `This \`${opener}\` opens no directive, because no \`${closer}\` closes it before the line ends or a choice's square bracket starts or ends, so the game shows it as text. Close it inside the same part of the line.`;

function nextNonWhitespaceOffset(offset: number, node: NodeView, place: ScriptPlace): number {
  const text = place.documentText();
  const statementFrom = place.node().from - node.from;
  let pos = statementFrom + offset;
  while (pos < text.length && !/\S/.test(text[pos]!)) pos += 1;
  return pos - statementFrom;
}

function cutsceneIssues(outcomes: Outcome[], directive: SourceDirective): void {
  const { control, target, names } = directive;
  if (!control) return;
  if (!target) {
    outcomes.push(validationDiagnostic(PLAY_ONE_VIDEO, control.from, control.to, DiagnosticSeverity.Error));
    return;
  }
  if (target.text.includes("+")) {
    outcomes.push(validationDiagnostic(PLAY_ONE_VIDEO, target.from, names.at(-1)?.to ?? target.to, DiagnosticSeverity.Error));
    return;
  }
  if (names.length > 0) {
    outcomes.push(validationDiagnostic(PLAY_ONE_VIDEO, names[0]!.from, names.at(-1)!.to, DiagnosticSeverity.Error));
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
      outcomes.push(validationDiagnostic(PLAY_ONE_VIDEO, stray.from, stray.to, DiagnosticSeverity.Error));
    }
  }
}

function controlIssues(outcomes: Outcome[], directive: SourceDirective): void {
  const { bracket, kind, control } = directive;
  if (!control) return;
  if (bracket === "image" && !BRACKET_CONTROL_KEYWORDS.includes(control.text)) {
    outcomes.push(
      validationDiagnostic(
        `Unrecognized command: \`[[ ]]\` commands only support ${formatList(BRACKET_CONTROL_KEYWORDS)}`,
        control.from,
        control.to,
      ),
    );
  } else if (bracket === "audio" && !AUDIO_CONTROL_KEYWORDS.includes(control.text)) {
    outcomes.push(
      validationDiagnostic(
        `Unrecognized audio control: Audio commands only support ${formatList(AUDIO_CONTROL_KEYWORDS)}`,
        control.from,
        control.to,
      ),
    );
  } else if (kind === "cutscene") {
    cutsceneIssues(outcomes, directive);
  }
}

function framingClauseIssues(outcomes: Outcome[], directive: SourceDirective): void {
  const control = directive.control?.text;
  const shows = control === undefined || control === "show";
  for (const { word } of directive.clauses) {
    if (word.text === "at" && !shows) {
      outcomes.push(
        validationDiagnostic(
          `\`at\` places a picture as it is shown, so it belongs on \`show\` or a bare picture line, not on \`${control}\`\n> To move a layer's picture, write \`to\`: \`[[animate backdrop to left over 2s]]\``,
          word.from,
          word.to,
        ),
      );
    } else if (word.text === "at" && directive.names.length === 0) {
      outcomes.push(
        validationDiagnostic(
          "`at` places the picture this line shows, and this line names no picture\n> e.g. `[[show backdrop bg_apartment at right]]`",
          word.from,
          word.to,
        ),
      );
    } else if (word.text === "to" && control !== "animate") {
      outcomes.push(
        validationDiagnostic(
          `\`to\` moves a layer's picture, so it belongs on \`animate\`, not on ${control ? `\`${control}\`` : "a bare picture line"}\n> e.g. \`[[animate backdrop to sofa over 1s]]\`; to place a picture as it is shown, write \`at\``,
          word.from,
          word.to,
        ),
      );
    }
  }
  const first = directive.names[0];
  const last = directive.names.at(-1);
  if (control === "animate" && first && last && directive.clauses.some((clause) => clause.word.text === "to")) {
    outcomes.push(
      validationDiagnostic(
        "`to` moves the picture the layer already shows, so an `animate … to` line names no picture\n> e.g. `[[animate backdrop to sofa over 1s]]`",
        first.from,
        last.to,
      ),
    );
  }
}

function usingClauseIssues(outcomes: Outcome[], directive: SourceDirective): void {
  const usings = directive.clauses.filter((clause) => clause.word.text === "using").map((clause) => clause.word);
  if (usings.length === 0) return;
  const control = directive.control?.text;
  const refusal = usingRefusalOf(directive);
  const misplaced = refusal ? USING_REFUSAL_MESSAGES[refusal] : undefined;
  if (misplaced) {
    for (const word of usings) outcomes.push(validationDiagnostic(misplaced, word.from, word.to, DiagnosticSeverity.Error));
    return;
  }
  const oneUsing =
    directive.kind === "layout"
      ? `${control ?? LayoutVerb.open} inventory using fade with shake`
      : "show portrait hero using fade with shake";
  for (const word of usings.slice(1)) {
    outcomes.push(validationDiagnostic(`A line takes one \`using\`\n> e.g. \`[[${oneUsing}]]\``, word.from, word.to, DiagnosticSeverity.Error));
  }
}

function untimedLineClauseIssues(outcomes: Outcome[], directive: SourceDirective): void {
  if (directive.control?.text !== "animate" || directive.names.length > 0) return;
  if (directive.clauses.some((clause) => clause.word.text === "to")) return;
  for (const clause of directiveOwners(directive.kind, directive.clauses).line) {
    const keyword = clause.word.text;
    if (!DIRECTIVE_TIMING_WORDS.includes(keyword)) continue;
    outcomes.push(
      validationDiagnostic(
        `\`${keyword}\` times nothing here: this line has no show, hide or travel of its own. Write it after the \`with\` it should time.`,
        clause.word.from,
        clause.value?.to ?? clause.word.to,
        DiagnosticSeverity.Warning,
      ),
    );
  }
}

const NAME_CLAUSE_MESSAGES: Readonly<Record<string, string>> = {
  "with:image": "`with` should be followed by the name of an animation\n> e.g. `with shake`",
  "with:audio": "`with` should be followed by the name of a modulation\n> e.g. `with echo`",
  "using:image": "`using` should be followed by the name of a transition\n> e.g. `using fade`",
  "using:audio": "`using` should be followed by the name of a transition\n> e.g. `using fade`",
  "ease:image": "`ease` should be followed by the name of an ease\n> e.g. `ease linear`",
};

function layoutPathMessage(
  directive: SourceDirective,
  valueText: string | undefined,
  valueKind: string | undefined,
): string {
  const { control, target, path = [] } = directive;
  const name = target?.text ?? "menu";
  if (control?.text === LayoutVerb.close) {
    return `\`close\` takes no \`to\`: it closes the whole layout, as \`[[close ${name}]]\``;
  }
  if (control?.text === LayoutVerb.clear) {
    return `\`clear\` takes no \`to\`: it clears the layout wherever it shows, as \`[[clear ${name}]]\``;
  }
  const steps = [name, ...path.map((step) => step.text)];
  const placeholder = steps.includes("settings") ? "controls" : "settings";
  const shown = valueKind === "name" ? valueText : placeholder;
  const example = `open ${[...steps, shown].join(" to ")}`;
  return valueKind === "name"
    ? `\`to\` comes right after the layout it opens inside, before the line's other words\n> e.g. \`[[${example}]]\``
    : `\`to\` should be followed by the name of a layout that shows inside \`${steps.at(-1)}\`, as \`[[${example}]]\``;
}

function expectedClauseValueMessage(
  directive: SourceDirective,
  keyword: string,
  valueText: string | undefined,
  valueKind: string | undefined,
): string | undefined {
  if (keyword === "after" || keyword === "over") {
    return valueKind !== "time" && valueKind !== "number"
      ? `\`${keyword}\` should be followed by a time value\n> e.g. \`${keyword} 2\`, \`${keyword} 2s\`, \`${keyword} 200ms\``
      : undefined;
  }
  const nameMessage = NAME_CLAUSE_MESSAGES[`${keyword}:${directive.bracket}`];
  if (nameMessage) {
    return valueKind !== "name" ? nameMessage : undefined;
  }
  if (directive.bracket === "image" && directive.kind === "image" && (keyword === "at" || keyword === "to")) {
    return valueKind !== "name"
      ? `\`${keyword}\` should be followed by the name of a framing\n> e.g. \`${keyword} left\`, \`${keyword} sofa\``
      : undefined;
  }
  if (directive.kind === "layout" && keyword === "to") {
    return layoutPathMessage(directive, valueText, valueKind);
  }
  if (keyword === "to" && (valueKind !== "number" || Number(valueText) < 0)) {
    return "`to` should be followed by a number greater than 0\n> e.g. `to 0`, `to 0.5`, `to 1`";
  }
  return undefined;
}

function clauseValueIssues(
  outcomes: Outcome[],
  directive: SourceDirective,
  node: NodeView,
  place: ScriptPlace,
): void {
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
          validationDiagnostic(`\`${keyword}\` is a flag and cannot take an argument`, clause.word.from, next.word.to, DiagnosticSeverity.Error),
        );
      }
      continue;
    }
    const value = clause.value;
    const valueKind = value ? directiveValueKind(value.text) : undefined;
    const message = expectedClauseValueMessage(directive, keyword, value?.text, valueKind);
    if (!message) continue;
    if (directive.kind === "layout" && keyword === "to") {
      outcomes.push(validationDiagnostic(message, clause.word.from, (value ?? clause.word).to, DiagnosticSeverity.Error));
    } else if (value) {
      outcomes.push(validationDiagnostic(message, value.from, value.to, DiagnosticSeverity.Error));
    } else {
      const missingAt = nextNonWhitespaceOffset(clause.word.to, node, place);
      outcomes.push(validationDiagnostic(message, missingAt, missingAt, DiagnosticSeverity.Error));
    }
  }
}

export const DIRECTIVE_SYNTAX: LocalSyntaxRule = {
  name: "directiveSyntax",
  nodes: Object.keys(DIRECTIVE_NODE_BRACKETS),
  check(node, _script, place) {
    if (inPlainDefineKey(node, statementReader(node))) return [];
    const directive = readSourceDirective(node, viewReader(node));
    if (!directive) return [];
    const outcomes: Outcome[] = [];
    controlIssues(outcomes, directive);
    if (directive.bracket === "image" && directive.kind === "image") {
      for (const name of directive.names) {
        if (/^[:~]/.test(name.text)) {
          outcomes.push(
            validationDiagnostic(
              `An image name can't start with \`${name.text[0]}\`: write the picture's name first, then its filters\n> e.g. \`[[portrait~happy]]\``,
              name.from,
              name.to,
              DiagnosticSeverity.Error,
            ),
          );
        }
      }
      framingClauseIssues(outcomes, directive);
      untimedLineClauseIssues(outcomes, directive);
    } else {
      for (const { word } of directive.clauses) {
        if (word.text !== "at") continue;
        outcomes.push(
          validationDiagnostic(
            "`at` places a picture as it is shown, so it belongs on `show` or a bare picture line\n> e.g. `[[show backdrop bg_apartment at right]]`",
            word.from,
            word.to,
          ),
        );
      }
    }
    if (directive.bracket === "audio") {
      for (const { word } of directive.clauses.filter((clause) => clause.word.text === "with").slice(1)) {
        outcomes.push(validationDiagnostic("A sound line takes one `with`\n> e.g. `((play music theme with echo))`", word.from, word.to, DiagnosticSeverity.Error));
      }
    }
    usingClauseIssues(outcomes, directive);
    clauseValueIssues(outcomes, directive, node, place);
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
    const message = unclosedDirectiveMessage(
      opener,
      UNCLOSED_DIRECTIVE_CLOSERS[opener]!,
      hasAncestorNamed(node, STORY_TEXT_LITERAL),
    );
    return [validationDiagnostic(message, node.from, node.to, DiagnosticSeverity.Warning)];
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
    return [validationDiagnostic("Invalid syntax", node.from, node.to, DiagnosticSeverity.Error)];
  },
};
