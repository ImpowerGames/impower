import { explicitRuleNames, isExplicitRuleName } from "../../utils/explicitRuleNames";
import { LUAU_STATEMENT_KEYWORDS } from "../../utils/luauStatementKeywords";
import { ancestorMatching } from "../../utils/ancestorMatching";
import { nodeNameSet } from "../../utils/nodeNameSet";
import { documentString } from "../../utils/documentString";
import { type ChangeDesc, Range, type Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { getContextNames } from "@impower/textmate-grammar-tree/src/tree/utils/getContextNames";
import GRAMMAR_DEFINITION from "../../../../language/sparkdown.language-grammar.json";
import {
  LAYOUT_VERBS,
  LayoutVerb,
} from "../../../../language/sparkdown.layout-verbs";
import VALID_STYLE_PROPS_DATA from "../../constants/validStyleProps.json";
import { hyphenateName } from "../../../../../sparkle-style-transformer/src/utils/hyphenateName";
import {
  CUSTOM_PROPERTY_ALIASES,
  ENGINE_PROPS,
  isAliasedAttributeProp,
  isReservedAttribute,
} from "../../constants/dataAttributeProps";
import { isKnownSelectorState, selectorStateArguments } from "../../constants/selectorStates";
import type { SparkdownNodeName } from "../../types/SparkdownNodeName";
import type { SparkdownSyntaxNodeRef } from "../../types/SparkdownSyntaxNodeRef";
import { eachNodeTouching } from "../../utils/eachNodeTouching";
import { formatList } from "../../utils/formatList";
import { MALFORMED_NUMBER, UNSUPPORTED_INTEGER } from "../../utils/numberLiteralMessages";
import { cutIslands, isStoryCondition } from "../../utils/storyIslands";
import {
  isLineContinuation,
  TYPE_NAME_EXTRA_QUALIFIER,
} from "../../lower/utils/lineContinuation";
import { FIELD_COLON } from "../../lower/utils/fieldColon";
import { readStoryTag, storyTagLevel } from "../../../display/storyTags";
import { authoredIslandEnd, nextSignificantToken, typeCheckerReportsMissingValue } from "../../lower/utils/validateAssignmentValue";
import { luauPositionOffset, readLuauBlock, readLuauExpressionAfter, readLuauMethod, readLuauStatements } from "../../typecheck/readLuauAst";
import { closureReadingErrors } from "../../typecheck/closureReading";
import { containsUnreadToken, UNREAD_TOKENS } from "../../utils/unreadTokens";
import { isTrivia, soleVariableName } from "../../lint/luauTree";
import { checkerReadsOnTo, isLuauDocument, isLuauFile, isReadLuau, loweredExpressionOf, loweredLuauBodyOf, luauReadingReportsAllAt, RESERVED, SPARKDOWN_ONLY } from "../../typecheck/LuauUnitNodes";
import {
  ownAssignmentOperation,
  VARIABLE_DEFINITION_CONTENT_NAMES,
} from "../../utils/variableDefinitionNames";
import { SparkdownAnnotation } from "../SparkdownAnnotation";
import { TreeNodeView } from "../TreeNodeView";
import { withMessageLines } from "../../typecheck/messageLines";
import { DiagnosticSeverity, type DiagnosticTag, type MarkupContent } from "../../types/SparkDiagnostic";
import { mapScope, type LocalSyntaxRule, type Outcome, type OutcomeSpan, type ScriptFacts, type ScriptPlace, type SuppressionScope } from "../../validators/contracts";
import { LOCAL_SYNTAX_RULES } from "../../validators/registry";
import { NO_NAMES, type NameSet } from "../../utils/scriptFacts";
import { SparkdownAnnotator, type SparkdownAnnotatorSnapshot } from "../SparkdownAnnotator";
import {
  blockIsClosed,
  blockOpenBrace,
} from "../../lower/utils/structBodyEntries";
import { RUN_WRAPPER_SUFFIX, runWrapperName } from "../../utils/runWrapper";
import { propClosureHoldsExpression } from "../../utils/propClosureHoldsExpression";
import { luauNameAtStart, LUAU_NAME_SOURCE } from "../../utils/luauName";
import { usingRefusalOf, type UsingRefusal } from "../../utils/clauseWordKind";
import { isPictureWithOptions, readStylePictureProps, STYLE_PICTURE_HOSTS } from "../../utils/stylePictureProp";
import { configDefineKindAround, isDefineMemberContent } from "../../utils/defineParts";
import {
  DIRECTIVE_CLAUSE_WORDS,
  DIRECTIVE_FLAG_WORDS,
  DIRECTIVE_NODE_BRACKETS,
  DIRECTIVE_TIMING_WORDS,
  directiveClauseWords,
  directiveOwners,
  directiveValueKind,
  readSourceDirective,
  type SourceDirective,
} from "../../utils/readDirective";

const UNCLOSED_DIRECTIVE_CLOSERS: Readonly<Record<string, string>> = { "[[": "]]", "((": "))" };

const unclosedDirectiveMessage = (opener: string, closer: string, inStoryText: boolean) =>
  inStoryText
    ? `This \`${opener}\` opens no directive, because no \`${closer}\` closes it before the story text's closing backtick, so the game shows it as text. Close it inside the same story text.`
    : `This \`${opener}\` opens no directive, because no \`${closer}\` closes it before the line ends or a choice's square bracket starts or ends, so the game shows it as text. Close it inside the same part of the line.`;

const STORY_TEXT_LITERAL = new Set(["LuauStoryTextLiteral"]);

const IMAGE_CONTROL_KEYWORDS =
  GRAMMAR_DEFINITION.variables.IMAGE_CONTROL_KEYWORDS || [];
const AUDIO_CONTROL_KEYWORDS =
  GRAMMAR_DEFINITION.variables.AUDIO_CONTROL_KEYWORDS || [];
const LOAD_CONTROL_KEYWORDS =
  GRAMMAR_DEFINITION.variables.LOAD_CONTROL_KEYWORDS || [];
const MOVIE_CONTROL_KEYWORDS: string[] =
  GRAMMAR_DEFINITION.variables.MOVIE_CONTROL_KEYWORDS || [];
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

const VALID_SPARKLE_EVENTS = new Set([
  "click", "mousedown", "mouseenter", "mouseleave", "mousemove", "mouseout",
  "mouseover", "mouseup",
  "pointercancel", "pointerdown", "pointerenter", "pointerleave", "pointermove",
  "pointerout", "pointerover", "pointerup", "gotpointercapture",
  "lostpointercapture",
  "touchcancel", "touchend", "touchmove", "touchstart",
  "drag", "dragend", "dragenter", "dragleave", "dragover", "dragstart", "drop",
  "wheel",
  "scroll", "scrollend",
  "input", "change",
  "keydown", "keyup", "keypress",
  "focus", "focusin", "focusout", "blur",
]);

const VALID_STYLE_PROPS = new Set<string>(VALID_STYLE_PROPS_DATA.props);

const LUAU_QUOTED_STRING = nodeNameSet([
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauInterpolatedString",
]);
const LUAU_STRING = nodeNameSet([
  "LuauDoubleQuotedString",
  "LuauSingleQuotedString",
  "LuauInterpolatedString",
  "LuauMultilineString",
]);

const LUAU_NUMBER = nodeNameSet([
  "LuauNumericDecimal",
  "LuauNumericHex",
  "LuauNumericBinary",
]);
const LUAU_TYPE_END_BEFORE_OPTIONAL = /(?:[\w)}"'`?]|[^-]>)$/;

const TEXT_COMMAND_CONTROL = nodeNameSet(["TextCommandControl"]);

const LUAU_WHITESPACE_RUN = /^[ \t\r\n\v\f]+$/;

const MALFORMED_STRING = "Malformed string; did you forget to finish it?";
const BACKTICK_INTERPOLATIONS = nodeNameSet([
  "LuauBacktickStringInterpolation",
  "LuauBacktickFunctionCallShorthand",
]);

function backtickLexeme(text: string): string {
  return /^`(?:[^`{\\\r\n]|\\.)*[`{]?/.exec(text)?.[0] ?? "";
}
const BACKTICK_INTERPOLATION_ENDS = nodeNameSet([
  "LuauBacktickStringInterpolation_end",
  "LuauBacktickFunctionCallShorthand_end",
]);
const UNFINISHED_COMMENT =
  "Expected identifier when parsing expression, got unfinished comment";
const STRAY_OPTIONAL = "Expected type, got '?'";
const MISSING_EXPRESSION = "Expected identifier when parsing expression";
const LINE_BREAK_BINARY_OPERATORS = new Set(
  ["LuauArithmeticOperator", "LuauCompareOperator", "LuauConcatOperator", "LuauLogicalOperator"].flatMap(explicitRuleNames),
);
const TREE_LINE_FORM =
  "A line in a layout, component or screen is an element or a control block: write the element's content after its name (`image \"black\"`), a prop on its head (`stage #color=white`) and its children in a block (`stage { … }`).";
const TREE_DECLARATIONS: ReadonlySet<string> = nodeNameSet(["LuauLayout", "LuauComponent", "LuauScreen"]);
const TREE_LINE_OPERATOR = nodeNameSet(["LuauSparkleBlockAssignOperator"]);
const TREE_LINE_NAME = nodeNameSet(["LuauSparkleBlockAssignName"]);
const UNCLOSED_STRUCT_BLOCK =
  "This block is missing its closing `}`. Without it, every line up to the declaration's `end`, the next `scene` or `branch`, or the end of the file is read as part of this block.";
const UNCLOSED_BLOCK_COMMENT =
  "This comment is missing its closing `*/`. Without it, the rest of the script is read as part of this comment.";
const INVALID_STRUCT_BLOCK_TOKENS: ReadonlySet<string> = nodeNameSet([
  "LuauStructStrayBlockClose",
  "LuauStructBlockItemMark",
]);
const INVALID_SPARKLE_BLOCK_TOKENS: ReadonlySet<string> = nodeNameSet([
  "LuauSparkleBlockUnknown",
  "LuauSparkleElementInvalid",
]);
const PROP_PAREN_OVERFLOW: Set<string> = nodeNameSet(["LuauSparklePropParenOverflow", "LuauSparklePropRunOverflow"]);
const HEADER_CONTENT: ReadonlySet<string> = nodeNameSet(["Scene_content", "Branch_content"]);
const MISSING_TYPE = "Expected type";
const HEADER_METHOD_COLON_NAMES: SparkdownNodeName[] = ["LuauLoopHeaderMethodColon", "LuauIfHeaderMethodColon"];
const HEADER_METHOD_COLONS = nodeNameSet(HEADER_METHOD_COLON_NAMES);
const METHOD_RECEIVERS = nodeNameSet([
  "LuauAccessPath",
  "LuauParenthetical",
  "LuauChainedFunctionCall",
  "LuauChainedPropertyAccess",
]);
const TYPE_ERROR_TOKENS = nodeNameSet([
  "LuauTypeStrayOptionalOperator",
  "LuauTypeStrayColon",
  "LuauTypeAnnotationMissingType",
  ...HEADER_METHOD_COLON_NAMES,
  "LuauTypeBinaryOperatorMissingType",
  "LuauFunctionReturnMissingType",
  "LuauTargetTypeCastOperator",
  "LuauTypeOptionalOperator",
]);
const MISSING_METHOD_NAME = "Expected identifier when parsing method name";
const TARGET_TYPECAST = "Expected identifier when parsing expression, got '::'";
const MISSING_VARIABLE_NAME = "Expected identifier when parsing variable name";
const DECLARATION_COMMA = nodeNameSet([
  "LuauCommaSeparator",
  "LuauCommaLineBreak",
]);
const DECLARATION_ASSIGNMENT = nodeNameSet(["LuauAssignmentOperation"]);
const MISSING_TYPE_NODES = nodeNameSet([
  "LuauTypeAnnotationMissingType",
  ...HEADER_METHOD_COLON_NAMES,
  "LuauTypeBinaryOperatorMissingType",
  "LuauFunctionReturnMissingType",
]);
const EMPTY_AT_END_OPERATIONS = nodeNameSet([
  "LuauTypeAnnotationOperation",
  "LuauFunctionReturnType",
]);
const TYPE_COLON_BEGINS = nodeNameSet([
  "LuauTypeAnnotationOperator_begin",
  "LuauFunctionReturnType_begin",
]);
const LUAU_TYPE_LITERAL = nodeNameSet(["LuauTypeLiteral"]);
const LUAU_NAME_START = /[A-Za-z_]/;
const LUAU_NON_TYPE_KEYWORDS = new Set<string>(
  GRAMMAR_DEFINITION.variables.LUAU_NON_TYPE_KEYWORDS,
);
const LUAU_TRIVIA = /\s+|--\[(=*)\[[\s\S]*?\]\1\]|--(?!\[=*\[)[^\n]*/y;
const LUAU_BLOCK_COMMENT_OPENER = /--\[=*\[/y;
const LUAU_TOKEN = new RegExp(String.raw`${LUAU_NAME_SOURCE}|(?:\d|\.\d)[\d._]*(?:[eE][+-]?)?\w*|\.\.\.|\.\.=?|\/\/=?|[=~<>]=|::|->|[+\-*/%^]=|\S`, "y");
const RUN_WRAPPER_END = RUN_WRAPPER_SUFFIX.slice("\n".length);
const STRAY_CLOSING_BRACKET =
  "Expected identifier when parsing expression, got ']'";
const LUAU_TRAILING_BLOCK_COMMENTS: SparkdownNodeName[] = [
  "LuauTypeTrailingBlockComment",
  "LuauUncallableValueTrailingBlockComment",
  "LuauCallableValueTrailingBlockComment",
];
const LUAU_TRAILING_BLOCK_COMMENT = nodeNameSet(LUAU_TRAILING_BLOCK_COMMENTS);
const LUAU_BLOCK_COMMENT_OPENINGS: SparkdownNodeName[] = [
  "LuauBlockComment",
  ...LUAU_TRAILING_BLOCK_COMMENTS,
];
const LUAU_BLOCK_COMMENT_NAMES: SparkdownNodeName[] = [
  ...LUAU_BLOCK_COMMENT_OPENINGS,
  "LuauTypeTrailingBlockCommentClose",
];
const LUAU_BLOCK_COMMENT_OPENING = nodeNameSet(LUAU_BLOCK_COMMENT_OPENINGS);
const LUAU_BLOCK_COMMENT = nodeNameSet(LUAU_BLOCK_COMMENT_NAMES);
const LUAU_COMMENT = nodeNameSet([
  ...LUAU_BLOCK_COMMENT_NAMES,
  "LuauDocLineComment",
  "LuauLineComment",
]);
const NAME_ON_LATER_LINE =
  "Expected identifier after '.' on the same line\n> e.g. `t.a.b`, not `t.a.` with `b` on the next line";
const IF_EXPRESSION_WITHOUT_VALUE =
  "Expected identifier when parsing expression";
const IF_EXPRESSION_WITHOUT_THEN =
  "Expected 'then' when parsing if then else expression";
const IF_EXPRESSION_WITHOUT_ELSE =
  "Expected 'else' when parsing if then else expression";
const IF_STATEMENT_WITHOUT_THEN = "Expected 'then' when parsing if statement";
const LUAU_IF_STATEMENT_CONDITION = nodeNameSet([
  "LuauIfBlockCondition",
  "LuauElseifBlockCondition",
  "LuauSparkdownExplicitIfCondition",
]);
const STORY_CONDITION_BLOCKS: ReadonlySet<string> = new Set(["LuauSparkdownIfBlock", "LuauSparkdownElseifBlock"]);
const IF_CONDITION_TRIVIA = nodeNameSet([
  "LuauConditionLeadingBreak",
  "LuauComment",
  "LuauLineComment",
  "LuauDocLineComment",
  "LuauBlockComment",
  "ExtraWhitespace",
  "Newline",
]);
const LUAU_IF_KEYWORD = nodeNameSet(["LuauIfKeyword"]);
const LAYOUT_NAMES = nodeNameSet(["LuauLayout"]);
const ELEMENT_NAME_NODES = nodeNameSet([
  "LuauSparkleElementName",
  "LuauSparkleEntryElementName",
  "BuiltinComponentName",
  "CustomComponentName",
]);
const LUAU_THEN_KEYWORD = nodeNameSet(["LuauThenKeyword"]);
const LUAU_UNTIL_KEYWORD = nodeNameSet(["LuauUntilKeyword"]);
const LUAU_ELSE_KEYWORD = nodeNameSet(["LuauElseKeyword"]);
const LUAU_ELSEIF_KEYWORD = nodeNameSet(["LuauElseifKeyword"]);
const IF_CLAUSE_TRIVIA = new Set([
  "LuauThenOperator",
  "LuauElseOperator",
  "LuauSparkdownExplicitThenOperator",
  "LuauSparkdownExplicitElseOperator",
  "LuauComment",
  "LuauLineComment",
  "LuauDocLineComment",
  ...LUAU_BLOCK_COMMENT_NAMES,
  "LuauCommaSeparator",
  "ExtraWhitespace",
  "OptionalWhitespace",
  "Newline",
]);
const LUAU_BINDING_INTERPOLATION_HOSTS = nodeNameSet([
  "LuauSparklePropAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauSparklePropParenAttribute",
  "StringFieldValueInterpolated",
  "LuauElementContentStringInterpolated",
]);

const LUAU_SPARKLE_PROP_ATTRIBUTES = nodeNameSet([
  "LuauSparklePropAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauSparklePropParenAttribute",
]);
const PROP_ATTRIBUTE_NAME = nodeNameSet(["StyleAttributeName"]);
const BOUND_PROP_VALUE = nodeNameSet([
  "LuauSparklePropClosure",
  "LuauInterpolatedStringExpression",
  "LuauFunctionCallShorthand",
]);

function isInlineConditional(node: any): boolean {
  return (
    isExplicitRuleName(node.parent?.name, "LuauInterpolatedStringExpression_content") &&
    !ancestorMatching(node.parent.parent, LUAU_BINDING_INTERPOLATION_HOSTS)
  );
}

const OPERATOR_FIRST_OPERATIONS = nodeNameSet([
  "LuauArithmeticOperation",
  "LuauCompareOperation",
  "LuauConcatOperation",
  "LuauLogicalOperation",
  "LuauLengthOperation",
  "LuauTypeCastOperation",
]);
const UNARY_OPERATORS = new Set(["-", "not", "#"]);

function firstPart(node: any, start = node?.firstChild): any {
  let part = start;
  while (part && IF_CLAUSE_TRIVIA.has(part.name)) part = part.nextSibling;
  return part ?? null;
}

function clauseHasValue(
  clause: any,
  read: (from: number, to: number) => string,
): boolean {
  const content = childNamed(clause, `${clause.name}_content`);
  let part = firstPart(content);
  if (part?.name === "LuauThenNextLineArm") {
    part = firstPart(childNamed(part, `${part.name}_content`));
  }
  return !!part && !isLineContinuation(part) && isValue(part, read);
}

function isValue(
  part: any,
  read: (from: number, to: number) => string,
): boolean {
  if (OPERATOR_FIRST_OPERATIONS.has(part.name)) {
    const operator = firstPart(childNamed(part, `${part.name}_content`));
    return !!operator && isValue(operator, read);
  }
  if (!part.name.endsWith("Operator")) return true;
  if (!UNARY_OPERATORS.has(read(part.from, part.to).trim())) return false;
  const operand = firstPart(part.parent, part.nextSibling);
  return !!operand && isValue(operand, read);
}

function missingIfExpressionPart(
  node: any,
  read: (from: number, to: number) => string,
): { message: string; at: any } | null {
  const content = childNamed(node, "LuauTernaryExpression_content");
  let at = firstDescendant(node, LUAU_IF_KEYWORD);
  let expecting: "condition" | "then" | "then value" | "else" = "condition";
  const missing = () => ({
    message:
      expecting === "condition" || expecting === "then value"
        ? IF_EXPRESSION_WITHOUT_VALUE
        : expecting === "then"
          ? IF_EXPRESSION_WITHOUT_THEN
          : IF_EXPRESSION_WITHOUT_ELSE,
    at,
  });
  for (const c of ifExpressionParts(content)) {
    if (isExplicitRuleName(c.name, "LuauTernaryExpressionCondition")) {
      if (expecting !== "condition") return missing();
      if (!clauseHasValue(c, read)) return { message: IF_EXPRESSION_WITHOUT_VALUE, at };
      const end = childNamed(c, `${c.name}_end`);
      const gluedThen = end && firstDescendant(end, LUAU_THEN_KEYWORD);
      if (gluedThen) at = gluedThen;
      expecting = gluedThen ? "then value" : "then";
    } else if (isExplicitRuleName(c.name, "LuauThenExpression")) {
      if (expecting !== "then" && expecting !== "then value") return missing();
      if (!clauseHasValue(c, read)) {
        return {
          message: IF_EXPRESSION_WITHOUT_VALUE,
          at: firstDescendant(c, LUAU_THEN_KEYWORD) ?? at,
        };
      }
      expecting = "else";
    } else if (c.name === "LuauElseifKeyword") {
      if (expecting !== "else") return missing();
      at = c;
      expecting = "condition";
    } else if (isExplicitRuleName(c.name, "LuauElseExpression")) {
      if (expecting !== "else") return missing();
      if (!clauseHasValue(c, read)) {
        return {
          message: IF_EXPRESSION_WITHOUT_VALUE,
          at: firstDescendant(c, LUAU_ELSE_KEYWORD) ?? at,
        };
      }
      return null;
    }
  }
  return missing();
}

function* ifExpressionParts(content: any): Generator<any> {
  for (let c = content?.firstChild; c; c = c.nextSibling) {
    if (!isExplicitRuleName(c.name, "LuauTernaryElseifClause")) {
      yield c;
      continue;
    }
    yield firstDescendant(c, LUAU_ELSEIF_KEYWORD);
    for (let part = childNamed(c, `${c.name}_content`)?.firstChild; part; part = part.nextSibling) {
      yield part;
    }
  }
}

const MAX_UNICODE_ESCAPE = 0x7fffffff;

function childNamed(node: any, name: string): any {
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (isExplicitRuleName(c.name, name)) return c;
  }
  return null;
}

function normalizeStylePropName(name: string): string {
  return name
    .replace(/_/g, "-")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();
}

function firstDescendant(node: any, names: Set<string>): any {
  if (names.has(node.name)) return node;
  let c = node.firstChild;
  while (c) {
    const found = firstDescendant(c, names);
    if (found) return found;
    c = c.nextSibling;
  }
  return null;
}

const PAREN_CLOSED_LISTS = nodeNameSet([
  "RecursiveSelectorFunctionParameters",
  "NthSelectorFunction",
  "SimpleSelectorFunctionParameters",
  "SelectorAtRuleGroup",
  "SelectorSupportsAtRuleGroup",
  "StylingFunctionParameters",
]);

const PAREN_OPEN = nodeNameSet(["PunctuationParenOpen"]);

const PAREN_CLOSE = nodeNameSet(["PunctuationParenClose"]);

const PURE_LUAU_BODY_CONTENT = nodeNameSet([
  "LuauDefine_content",
  "LuauDefineBody_content",
  "LuauMethodDefinition_content",
  "LuauSparkleHandlerClosure_content",
  "LuauFunctionDefinition_content",
  "LuauFunctionBody_content",
  "LuauForLoop_content",
  "LuauWhileLoop_content",
  "LuauRepeatLoop_content",
  "LuauDoBlock_content",
  "LuauIfBlock_content",
  "LuauElseifBlock_content",
  "LuauElseBlock_content",
  "LuauAlternatorArms_content",
  "LuauFunctionTypeDeclaration_content",
]);

const ALTERNATOR_CONTENT = nodeNameSet(["LuauAlternatorArms_content"]);
const MEMBER_FUNCTIONS = nodeNameSet(["LuauMethodDefinition", "LuauFunctionDefinition"]);
const MEMBER_CONTENT = nodeNameSet(["LuauDefine_content", "LuauDefineBody_content", "LuauSparkleHandlerClosure_content"]);

function armNodeOf(node: SyntaxNode | null): SyntaxNode | null {
  while (node && !ALTERNATOR_CONTENT.has(node.parent?.name ?? "")) node = node.parent;
  return node;
}

function armHoldsUnreadToken(armNode: SyntaxNode): boolean {
  let first = armNode;
  while (first.prevSibling && first.prevSibling.name !== "LuauAlternatorSeparator") first = first.prevSibling;
  for (let node: SyntaxNode | null = first; node && node.name !== "LuauAlternatorSeparator"; node = node.nextSibling) {
    if (containsUnreadToken(node)) return true;
  }
  return false;
}

function bodyStatementOf(node: SyntaxNode | null): SyntaxNode | null {
  while (node && !PURE_LUAU_BODY_CONTENT.has(node.parent?.name ?? "")) node = node.parent;
  return node;
}

function outermostStatementOf(statement: SyntaxNode): SyntaxNode {
  let top = statement;
  for (let parent = statement.parent; parent?.parent; parent = parent.parent) {
    if (MEMBER_CONTENT.has(parent.name)) break;
    if (!parent.name.startsWith("Luau") || parent.name.startsWith("LuauSparkdown") || SPARKDOWN_ONLY.has(parent.name)) break;
    top = parent;
  }
  return top;
}

export interface RuleDiagnostic {
  severity: DiagnosticSeverity;
  message: string | MarkupContent;
  data?: unknown;
  tags?: DiagnosticTag[];
  rule?: string;
  messageLinesAbove?: number;
  supersedes?: readonly string[];
  suppressedBy?: readonly string[];
  suppressedAt?: SuppressionScope;
}

export interface Diagnostic {
  code?: string;
  message?: string;
  severity?: "info" | "warning" | "error";
  rule?: RuleDiagnostic;
  reading?: RuleReading;
}

export interface RuleReading {
  rule: string;
  depth: number;
  pastEnd?: number;
}

export interface ValidationAnnotatorConfig {
  rules?: readonly LocalSyntaxRule[];
  builtinNames?: NameSet;
  builtinTypes?: NameSet;
}

const ruleIndexes = new WeakMap<readonly LocalSyntaxRule[], ReadonlyMap<string, readonly LocalSyntaxRule[]>>();

const ruleIndexOf = (rules: readonly LocalSyntaxRule[]): ReadonlyMap<string, readonly LocalSyntaxRule[]> => {
  let index = ruleIndexes.get(rules);
  if (!index) {
    const built = new Map<string, LocalSyntaxRule[]>();
    for (const rule of rules) {
      for (const name of rule.nodes) {
        let list = built.get(name);
        if (!list) {
          list = [];
          built.set(name, list);
        }
        list.push(rule);
      }
    }
    index = built;
    ruleIndexes.set(rules, index);
  }
  return index;
};

const MARK_SEVERITY: Readonly<Record<number, Diagnostic["severity"]>> = {
  [DiagnosticSeverity.Error]: "error",
  [DiagnosticSeverity.Warning]: "warning",
  [DiagnosticSeverity.Information]: "info",
  [DiagnosticSeverity.Hint]: "info",
};

const spanFrom = ({ from, to }: OutcomeSpan, start: number): OutcomeSpan => ({ from: from - start, to: to - start });

export const ruleMark = (name: string, outcome: Extract<Outcome, { kind: "diagnostic" }>): Diagnostic => ({
  code: outcome.code,
  message: typeof outcome.message === "string" ? outcome.message : outcome.message.value,
  severity: MARK_SEVERITY[outcome.severity] ?? "warning",
  rule: {
    severity: outcome.severity,
    message: typeof outcome.message === "string" ? outcome.message : { ...outcome.message },
    ...(outcome.data !== undefined ? { data: outcome.data } : {}),
    ...(outcome.tags ? { tags: [...outcome.tags] } : {}),
    ...(outcome.supersedes ? { supersedes: outcome.supersedes } : {}),
    ...(outcome.suppressedBy ? { rule: name, suppressedBy: outcome.suppressedBy } : {}),
    ...(outcome.suppressedAt ? { suppressedAt: mapScope(outcome.suppressedAt, (span) => spanFrom(span, outcome.from)) } : {}),
  },
});

type Island = { from: number; to: number };

interface ValidationAnnotatorSnapshot extends SparkdownAnnotatorSnapshot {
  knownCutIslands: readonly Island[];
}

export class ValidationAnnotator extends SparkdownAnnotator<
  SparkdownAnnotation<Diagnostic>,
  ValidationAnnotatorConfig
> {
  private diagnosticDocument?: { text: Text; source: string };
  private walked = { from: 0, to: 0 };
  private walkedCutIslands?: readonly Island[];
  private knownCutIslands: readonly Island[] = [];
  private cutIslandChanges: readonly Island[] = [];
  private walkedUnreadTokens?: boolean;
  private unreadReadings = new Map<string, ReadonlySet<string>>();
  private loweredReadings = new Map<string, readonly { message: string; from: number; to: number }[]>();


  private facts?: ScriptFacts;

  private readings = new Map<string, { from: number; to: number; depth: number }[]>();

  private plainKeyTo = -1;

  override update(tree: Tree, text: Text, uri?: string): void {
    if (text !== this.text) this.diagnosticDocument = undefined;
    this.unreadReadings.clear();
    this.loweredReadings.clear();
    super.update(tree, text, uri);
  }

  override begin(iterateFrom: number, iterateTo: number): void {
    super.begin(iterateFrom, iterateTo);
    this.readings.clear();
    this.plainKeyTo = -1;
    this.walked = { from: iterateFrom, to: iterateTo };
    this.walkedCutIslands = undefined;
    this.walkedUnreadTokens = undefined;
    const uri = this.uri ?? "";
    const builtinNames = this.config?.builtinNames ?? NO_NAMES;
    const builtinTypes = this.config?.builtinTypes ?? NO_NAMES;
    if (this.facts?.uri !== uri || this.facts.builtinNames !== builtinNames || this.facts.builtinTypes !== builtinTypes) {
      this.facts = { uri, builtinNames, builtinTypes };
    }
  }

  override end(): void {
    const { from, to } = this.walked;
    const whole = from <= 0 && to >= (this.tree?.length ?? 0);
    const touched = (island: Island) => whole || (island.to >= from && island.from <= to);
    const walked = (this.walkedCutIslands ?? []).filter(touched);
    const before = this.knownCutIslands.filter(touched);
    const same = (a: Island) => (b: Island) => a.from === b.from && a.to === b.to;
    this.cutIslandChanges = [
      ...before.filter((island) => !walked.some(same(island))),
      ...walked.filter((island) => !before.some(same(island))),
    ];
    this.knownCutIslands = [...this.knownCutIslands.filter((island) => !touched(island)), ...walked].sort(
      (a, b) => a.from - b.from,
    );
  }

  override mapState(changes: ChangeDesc): void {
    this.knownCutIslands = this.knownCutIslands.map((island) => ({
      from: changes.mapPos(island.from, 1),
      to: changes.mapPos(island.to, 1),
    }));
  }

  override snapshot(): SparkdownAnnotatorSnapshot {
    const snapshot: ValidationAnnotatorSnapshot = { ...super.snapshot(), knownCutIslands: this.knownCutIslands };
    return snapshot;
  }

  override restore(snapshot: SparkdownAnnotatorSnapshot): void {
    super.restore(snapshot);
    this.knownCutIslands = (snapshot as ValidationAnnotatorSnapshot).knownCutIslands;
  }

  changedCutIslands(): readonly Island[] {
    return this.cutIslandChanges;
  }

  override rederived(from: number, _to: number, value: SparkdownAnnotation<Diagnostic>): boolean {
    const reading = value.type.reading;
    if (!reading) return false;
    const { rule, depth, pastEnd } = reading;
    const read = this.readings.get(rule);
    return !!read?.some((node) =>
      node.depth === depth && (pastEnd === undefined ? from >= node.from && from < node.to : from - pastEnd === node.to),
    );
  }

  protected placedMark(rule: string, outcome: Extract<Outcome, { kind: "diagnostic" }>, statementFrom: number): Diagnostic {
    const mark = ruleMark(rule, outcome);
    const { message } = mark.rule!;
    if (typeof message !== "string" || withMessageLines(message, () => 0) === message) return mark;
    const line = this.text!.lineAt(statementFrom + outcome.from).number;
    const first = this.text!.lineAt(statementFrom).number;
    const relative = withMessageLines(message, (n) => n - first + 1);
    return { ...mark, message: relative, rule: { ...mark.rule!, message: relative, messageLinesAbove: line - first } };
  }

  protected applyRules(annotations: Range<SparkdownAnnotation<Diagnostic>>[], nodeRef: SparkdownSyntaxNodeRef): void {
    const rules = ruleIndexOf(this.config?.rules ?? LOCAL_SYNTAX_RULES).get(nodeRef.name);
    if (!rules) return;
    const node = nodeRef.node;
    let statement: SyntaxNode = node;
    let depth = 0;
    while (statement.parent?.parent) {
      statement = statement.parent;
      depth += 1;
    }
    if (!statement.parent) return;
    const view = TreeNodeView.within(node, statement, depth, (from, to) => this.read(from, to));
    const facts = this.facts!;
    const place: ScriptPlace = {
      node: () => TreeNodeView.placed(node, depth, (from, to) => this.read(from, to)),
      documentText: () => documentString(this.text!),
    };
    for (const rule of rules) {
      let read = this.readings.get(rule.name);
      if (!read) this.readings.set(rule.name, (read = []));
      read.push({ from: node.from, to: node.to, depth });
      for (const outcome of rule.check(view, facts, place)) {
        if (outcome.kind !== "diagnostic") {
          throw new Error(`Rule ${rule.name} returned a ${outcome.kind} outcome; a rule reports diagnostics only`);
        }
        const from = statement.from + outcome.from;
        const reading: RuleReading = { rule: rule.name, depth, ...(from >= node.to ? { pastEnd: from - node.to } : {}) };
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({ ...this.placedMark(rule.name, outcome, statement.from), reading }).range(from, statement.from + outcome.to),
        );
      }
    }
  }

  private elementBeforeOnLine(name: SyntaxNode): SyntaxNode | null {
    let element: SyntaxNode | null = name.parent;
    while (element && element.name !== "LuauSparkleElement") element = element.parent;
    let before = element?.prevSibling ?? null;
    while (before && before.name === "Whitespace") before = before.prevSibling;
    if (before?.name !== "LuauSparkleElement") return null;
    const begin = childNamed(before, "LuauSparkleElement_begin");
    return begin ? firstDescendant(begin, ELEMENT_NAME_NODES) : null;
  }

  private deadSelectorStateConsequence(node: SyntaxNode): string {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (parent.name === "RecursiveSelectorFunction" && /^@(?:is|where)\(/.test(this.read(parent.from, parent.from + 7))) {
        return "this alternative never matches";
      }
    }
    return "this block never applies";
  }

  private inCutIsland(at: number): boolean {
    const tree = this.tree;
    if (!tree) return false;
    this.walkedCutIslands ??= cutIslands(tree, this.statementDocumentText(), this.walked.from, this.walked.to);
    return this.walkedCutIslands.some((island) => island.from <= at && at < island.to);
  }

  private walksUnreadTokens(): boolean {
    this.walkedUnreadTokens ??= this.bodiesWalkedHoldUnreadToken();
    return this.walkedUnreadTokens;
  }

  private bodiesWalkedHoldUnreadToken(): boolean {
    if (!this.tree) return false;
    let found = false;
    eachNodeTouching(this.tree, this.walked.from, this.walked.to, (nodeRef) => {
      found ||= UNREAD_TOKENS.has(nodeRef.name);
      if (found) return false;
      const handler = nodeRef.name === "LuauSparkleHandlerClosure_content";
      if (!handler && MEMBER_CONTENT.has(nodeRef.name)) return true;
      if (!handler && !PURE_LUAU_BODY_CONTENT.has(nodeRef.name) && !MEMBER_FUNCTIONS.has(nodeRef.name)) return true;
      found = containsUnreadToken(handler ? nodeRef.node : outermostStatementOf(nodeRef.node));
      return false;
    });
    return found;
  }

  private loweredReadingReports(message: string, from: number, to: number): boolean {
    const errors = this.loweredReadingErrors(this.tree?.resolveInner(from, 1) ?? null);
    return !!errors?.some(
      (error) =>
        error.message === message &&
        ((error.from <= to && from <= error.to) || (to <= error.from && this.read(to, error.from).trim() === "")),
    );
  }

  private loweredReadingErrors(node: SyntaxNode | null): readonly { message: string; from: number; to: number }[] | undefined {
    const body = loweredLuauBodyOf(node);
    if (!body) return undefined;
    const key = `${body.from}:${body.to}`;
    let errors = this.loweredReadings.get(key);
    if (!errors) {
      const text = this.statementDocumentText();
      const content = body.getChild("LuauSparkleHandlerClosure_content");
      const reading =
        body.name === "LuauMethodDefinition"
          ? readLuauMethod(body, text)
          : content
            ? readLuauStatements([content], text)
            : readLuauBlock([body], text);
      errors = closureReadingErrors(reading.errors, body, text)
        .filter((error) => !error.sparkdown && !error.pastChunkEnd)
        .map((error) => ({
          message: error.message,
          from: luauPositionOffset(error.location.begin, text),
          to: luauPositionOffset(error.location.end, text),
        }));
      this.loweredReadings.set(key, errors);
    }
    return errors;
  }

  private ownedByUnreadReading(node: SyntaxNode): boolean {
    const arm = armNodeOf(node);
    if (arm) return armHoldsUnreadToken(arm);
    const statement = bodyStatementOf(node);
    if (!statement) return false;
    const top = outermostStatementOf(statement);
    if (isDefineMemberContent(top.parent) && !MEMBER_FUNCTIONS.has(top.name)) {
      return UNREAD_TOKENS.has(statement.name);
    }
    const reading = top.parent?.name === "LuauSparkleHandlerClosure_content" ? top.parent : top;
    return this.unreadStatementsIn(reading).has(`${statement.from}:${statement.to}`);
  }

  private unreadStatementsIn(reading: SyntaxNode): ReadonlySet<string> {
    const key = `${reading.name}:${reading.from}:${reading.to}`;
    let owned = this.unreadReadings.get(key);
    if (owned) return owned;
    const found = new Set<string>();
    if (containsUnreadToken(reading)) {
      const text = this.statementDocumentText();
      const ranges = reading.name === "LuauMethodDefinition"
        ? readLuauMethod(reading, text).unreadStatements
        : reading.name === "LuauSparkleHandlerClosure_content"
          ? readLuauStatements([reading], text).unreadStatements
          : readLuauBlock([reading], text).unreadStatements ?? [];
      for (const range of ranges) {
        const statement = bodyStatementOf(reading.resolveInner(range.from, 1));
        if (statement) found.add(`${statement.from}:${statement.to}`);
      }
    }
    this.unreadReadings.set(key, found);
    return found;
  }

  private statementDocumentText = (): string => {
    const text = this.text;
    if (!text) return "";
    if (this.diagnosticDocument?.text !== text) {
      this.diagnosticDocument = { text, source: documentString(text) };
    }
    return this.diagnosticDocument.source;
  };

  protected directiveIssues(
    annotations: Range<SparkdownAnnotation<Diagnostic>>[],
    directive: SourceDirective,
  ): void {
    const { bracket, kind, control, target, names } = directive;
    const issue = (message: string, from: number, to: number, severity?: "error" | "warning") =>
      annotations.push(
        SparkdownAnnotation.mark<Diagnostic>({ message, ...(severity ? { severity } : {}) }).range(from, to),
      );
    const navigate = kind === "layout" && control?.text === LayoutVerb.navigate;
    if (control && bracket === "image" && !BRACKET_CONTROL_KEYWORDS.includes(control.text)) {
      issue(
        `Unrecognized command: \`[[ ]]\` commands only support ${formatList(BRACKET_CONTROL_KEYWORDS)}`,
        control.from,
        control.to,
      );
    } else if (control && bracket === "audio" && !AUDIO_CONTROL_KEYWORDS.includes(control.text)) {
      issue(
        `Unrecognized audio control: Audio commands only support ${formatList(AUDIO_CONTROL_KEYWORDS)}`,
        control.from,
        control.to,
      );
    } else if (control && navigate) {
      if (!directive.destination) {
        issue(
          "Incomplete \`navigate\`: name the destination screen\n> e.g. \`[[navigate menu to settings]]\`",
          control.from,
          control.to,
          "warning",
        );
      }
    } else if (control && kind === "cutscene") {
      if (!target) {
        this.error(annotations, PLAY_ONE_VIDEO, control.from, control.to);
      } else if (target.text.includes("+")) {
        this.error(annotations, PLAY_ONE_VIDEO, target.from, names.at(-1)?.to ?? target.to);
      } else {
        if (names.length > 0) this.error(annotations, PLAY_ONE_VIDEO, names[0]!.from, names.at(-1)!.to);
        for (const clause of directive.clauses) {
          const stray = clause.takesValue
            ? NAME_VALUE_CLAUSE_KEYWORDS.has(clause.word.text)
              ? undefined
              : clause.value
            : DIRECTIVE_CLAUSE_WORDS.includes(clause.word.text)
              ? undefined
              : clause.word;
          if (stray && directiveValueKind(stray.text) === "name") {
            this.error(annotations, PLAY_ONE_VIDEO, stray.from, stray.to);
          }
        }
      }
    }
    if (bracket === "image" && kind === "image") {
      for (const name of names) {
        if (/^[:~]/.test(name.text)) {
          issue(
            `An image name can't start with \`${name.text[0]}\`: write the picture's name first, then its filters\n> e.g. \`[[portrait~happy]]\``,
            name.from,
            name.to,
            "error",
          );
        }
      }
      this.framingClauseIssues(issue, directive);
      this.untimedLineClauseIssues(issue, directive);
    } else {
      for (const { word } of directive.clauses) {
        if (word.text !== "at") continue;
        issue(
          "`at` places a picture as it is shown, so it belongs on `show` or a bare picture line\n> e.g. `[[show backdrop bg_apartment at right]]`",
          word.from,
          word.to,
        );
      }
    }
    if (bracket === "audio") {
      for (const { word } of directive.clauses.filter((clause) => clause.word.text === "with").slice(1)) {
        issue("A sound line takes one `with`\n> e.g. `((play music theme with echo))`", word.from, word.to, "error");
      }
    }
    this.usingClauseIssues(issue, directive);
    directive.clauses.forEach((clause, index) => {
      const keyword = clause.word.text;
      const value = clause.value;
      const valueKind = value ? directiveValueKind(value.text) : undefined;
      const missingAt = this.getNextNonWhitespacePos(clause.word.to);
      const expect = (message: string) => {
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({ message, severity: "error" }).range(
            value ? value.from : missingAt,
            value ? value.to : missingAt,
          ),
        );
      };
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
          annotations.push(
            SparkdownAnnotation.mark<Diagnostic>({
              message: `\`${keyword}\` is a flag and cannot take an argument`,
              severity: "error",
            }).range(clause.word.from, next.word.to),
          );
        }
        return;
      }
      if ((keyword === "after" || keyword === "over") && valueKind !== "time" && valueKind !== "number") {
        expect(`\`${keyword}\` should be followed by a time value\n> e.g. \`${keyword} 2\`, \`${keyword} 2s\`, \`${keyword} 200ms\``);
      } else if (keyword === "with" && bracket === "image" && valueKind !== "name") {
        expect("\`with\` should be followed by the name of an animation\n> e.g. \`with shake\`");
      } else if (keyword === "using" && valueKind !== "name") {
        expect("\`using\` should be followed by the name of a transition\n> e.g. \`using fade\`");
      } else if (keyword === "with" && bracket === "audio" && valueKind !== "name") {
        expect("\`with\` should be followed by the name of a modulation\n> e.g. \`with echo\`");
      } else if (keyword === "ease" && bracket === "image" && valueKind !== "name") {
        expect("\`ease\` should be followed by the name of an ease\n> e.g. \`ease linear\`");
      } else if ((keyword === "at" || keyword === "to") && bracket === "image" && kind === "image") {
        if (valueKind !== "name") {
          expect(`\`${keyword}\` should be followed by the name of a framing\n> e.g. \`${keyword} left\`, \`${keyword} sofa\``);
        }
      } else if (keyword === "to" && !navigate && (valueKind !== "number" || Number(value!.text) < 0)) {
        expect("\`to\` should be followed by a number greater than 0\n> e.g. \`to 0\`, \`to 0.5\`, \`to 1\`");
      }
    });
  }

  protected framingClauseIssues(
    issue: (message: string, from: number, to: number) => void,
    directive: SourceDirective,
  ): void {
    const control = directive.control?.text;
    const shows = control === undefined || control === "show";
    for (const clause of directive.clauses) {
      const { word } = clause;
      if (word.text === "at" && !shows) {
        issue(
          `\`at\` places a picture as it is shown, so it belongs on \`show\` or a bare picture line, not on \`${control}\`\n> To move a layer's picture, write \`to\`: \`[[animate backdrop to left over 2s]]\``,
          word.from,
          word.to,
        );
      } else if (word.text === "at" && directive.names.length === 0) {
        issue(
          "`at` places the picture this line shows, and this line names no picture\n> e.g. `[[show backdrop bg_apartment at right]]`",
          word.from,
          word.to,
        );
      } else if (word.text === "to" && control !== "animate") {
        issue(
          `\`to\` moves a layer's picture, so it belongs on \`animate\`, not on ${control ? `\`${control}\`` : "a bare picture line"}\n> e.g. \`[[animate backdrop to sofa over 1s]]\`; to place a picture as it is shown, write \`at\``,
          word.from,
          word.to,
        );
      }
    }
    const first = directive.names[0];
    const last = directive.names.at(-1);
    if (control === "animate" && first && last && directive.clauses.some((clause) => clause.word.text === "to")) {
      issue(
        "`to` moves the picture the layer already shows, so an `animate … to` line names no picture\n> e.g. `[[animate backdrop to sofa over 1s]]`",
        first.from,
        last.to,
      );
    }
  }

  protected usingClauseIssues(
    issue: (message: string, from: number, to: number, severity?: "error" | "warning") => void,
    directive: SourceDirective,
  ): void {
    const usings = directive.clauses.filter((clause) => clause.word.text === "using").map((clause) => clause.word);
    if (usings.length === 0) return;
    const control = directive.control?.text;
    const refusal = usingRefusalOf(directive);
    const misplaced = refusal ? USING_REFUSAL_MESSAGES[refusal] : undefined;
    if (misplaced) {
      for (const word of usings) issue(misplaced, word.from, word.to, "error");
      return;
    }
    const oneUsing =
      directive.kind === "layout"
        ? control === LayoutVerb.navigate
          ? "navigate main to inventory using fade with shake"
          : `${control ?? LayoutVerb.open} inventory using fade with shake`
        : "show portrait hero using fade with shake";
    for (const word of usings.slice(1)) {
      issue(`A line takes one \`using\`\n> e.g. \`[[${oneUsing}]]\``, word.from, word.to, "error");
    }
  }

  protected untimedLineClauseIssues(
    issue: (message: string, from: number, to: number, severity?: "error" | "warning") => void,
    directive: SourceDirective,
  ): void {
    if (directive.control?.text !== "animate" || directive.names.length > 0) return;
    if (directive.clauses.some((clause) => clause.word.text === "to")) return;
    for (const clause of directiveOwners(directive.kind, directive.clauses).line) {
      const keyword = clause.word.text;
      if (!DIRECTIVE_TIMING_WORDS.includes(keyword)) continue;
      issue(
        `\`${keyword}\` times nothing here: this line has no show, hide or travel of its own. Write it after the \`with\` it should time.`,
        clause.word.from,
        clause.value?.to ?? clause.word.to,
        "warning",
      );
    }
  }

  protected conditionExpressionEnd(condition: any): number {
    if (condition.name === "LuauSparkdownExplicitIfCondition") {
      const text = this.statementDocumentText();
      return luauPositionOffset(readLuauExpressionAfter(condition.from, text, condition.to).expr.location.end, text);
    }
    const content = childNamed(condition, `${condition.name}_content`);
    let end = content?.from ?? condition.from;
    for (let c = content?.firstChild; c; c = c.nextSibling) {
      if (c.type.isError) break;
      if (!IF_CONDITION_TRIVIA.has(c.name)) end = c.to;
    }
    return end;
  }

  protected error(
    annotations: Range<SparkdownAnnotation<Diagnostic>>[],
    message: string,
    from: number,
    to: number,
  ) {
    if (this.loweredReadingReports(message, from, to)) return;
    annotations.push(
      SparkdownAnnotation.mark<Diagnostic>({ message, severity: "error" }).range(
        from,
        to,
      ),
    );
  }

  protected validateStructBlock(
    annotations: Range<SparkdownAnnotation<Diagnostic>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): boolean {
    if (
      nodeRef.name === "LuauStructBlockBody" ||
      nodeRef.name === "LuauStructListBlock"
    ) {
      if (!blockIsClosed(nodeRef.node)) {
        const open = blockOpenBrace(nodeRef.node);
        this.error(
          annotations,
          UNCLOSED_STRUCT_BLOCK,
          open?.from ?? nodeRef.from,
          open?.to ?? nodeRef.from + 1,
        );
      }
      return false;
    }
    if (nodeRef.name === "LuauSparklePropParenAttribute") {
      const content = childNamed(nodeRef.node, "LuauSparklePropParenAttribute_content");
      const overflow = content && firstDescendant(content, PROP_PAREN_OVERFLOW);
      const from = overflow && ((childNamed(overflow, `${overflow.name}_begin`) ?? childNamed(overflow, `${overflow.name}_c1`))?.to ?? overflow.from);
      if (overflow && from < content.to) {
        this.error(annotations, "Invalid syntax", from, content.to);
      }
      return false;
    }
    if (INVALID_SPARKLE_BLOCK_TOKENS.has(nodeRef.name)) {
      this.error(annotations, "Invalid syntax", nodeRef.from, nodeRef.to);
      return true;
    }
    if (nodeRef.name === "LuauSparkleBlockAssign") {
      const name = firstDescendant(nodeRef.node, TREE_LINE_NAME);
      const operator = firstDescendant(nodeRef.node, TREE_LINE_OPERATOR);
      this.error(annotations, TREE_LINE_FORM, name?.from ?? nodeRef.from, operator?.to ?? nodeRef.to);
      return true;
    }
    if (nodeRef.name === "LuauSparkleElementEqual") {
      this.error(annotations, TREE_LINE_FORM, nodeRef.from, nodeRef.to);
      return true;
    }
    if (nodeRef.name === "LuauStructInvalidColon") {
      const inTree = getContextNames(nodeRef.node).some((name) => TREE_DECLARATIONS.has(name));
      this.error(annotations, inTree ? TREE_LINE_FORM : FIELD_COLON, nodeRef.from, nodeRef.to);
      return true;
    }
    if (INVALID_STRUCT_BLOCK_TOKENS.has(nodeRef.name)) {
      this.error(annotations, "Invalid syntax", nodeRef.from, nodeRef.to);
      return true;
    }
    return false;
  }

  protected isClosedInterpolation(node: any): boolean {
    const end = childNamed(node, `${node.name}_end`);
    return !!end && this.read(end.from, end.to).startsWith("}");
  }

  protected validateLuauLiteral(
    annotations: Range<SparkdownAnnotation<Diagnostic>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): boolean {
    const name = nodeRef.name as string;
    if (LUAU_STRING.has(name)) {
      if (name === "LuauInterpolatedString") return false;
      const node = nodeRef.node as any;
      if (!LUAU_QUOTED_STRING.has(name)) {
        if (!childNamed(node, `${name}_end`)) {
          this.error(annotations, MALFORMED_STRING, nodeRef.from, nodeRef.to);
          return true;
        }
        return false;
      }
      const escapeMessage = "String literal contains malformed escape sequence";
      const content = childNamed(node, `${name}_content`);
      for (let c = content?.firstChild; c; c = c.nextSibling) {
        const esc = this.read(c.from, c.to);
        let malformed = false;
        if (c.name === "LuauEscapeAny") {
          malformed = esc === "\\x" || esc === "\\u";
        } else if (c.name === "LuauEscapeDecimal") {
          malformed = parseInt(esc.slice(1), 10) > 255;
        } else if (c.name === "LuauEscapeUnicode") {
          const hex = esc.match(/^\\u\{([0-9a-fA-F]*)\}$/)?.[1];
          malformed =
            hex === undefined ||
            hex.length === 0 ||
            parseInt(hex, 16) > MAX_UNICODE_ESCAPE;
        }
        if (malformed) {
          this.error(annotations, escapeMessage, c.from, c.to);
          return true;
        }
      }
      const end = childNamed(node, `${name}_end`);
      if (!end || end.from === end.to) {
        if (ancestorMatching(nodeRef.node, BACKTICK_INTERPOLATION_ENDS)) {
          return true;
        }
        this.error(annotations, MALFORMED_STRING, nodeRef.from, nodeRef.to);
        return true;
      }
      return false;
    }
    if (LUAU_NUMBER.has(name)) {
      if (ancestorMatching(nodeRef.node, TEXT_COMMAND_CONTROL)) {
        return false;
      }
      const literal = (nodeRef.node as any).firstChild;
      const literalTo = literal ? literal.to : nodeRef.to;
      const text = this.read(nodeRef.from, literalTo);
      const lineTo = this.text?.lineAt(literalTo).to ?? literalTo;
      const rest = this.read(literalTo, lineTo).match(/^[A-Za-z0-9_.]+/);
      const noDigits = /^0_*[xXbB]_*$/.test(text);
      if (rest || noDigits) {
        const integer = /^(?:[0-9]+|0[xX][0-9a-fA-F]*|0[bB][01]+)i$/.test(
          (text + (rest?.[0] ?? "")).replaceAll("_", ""),
        );
        this.error(
          annotations,
          integer ? UNSUPPORTED_INTEGER : MALFORMED_NUMBER,
          nodeRef.from,
          literalTo + (rest ? rest[0].length : 0),
        );
        return true;
      }
      return false;
    }
    if (LUAU_BLOCK_COMMENT_OPENING.has(name)) {
      if (!childNamed(nodeRef.node, `${name}_end`)) {
        this.error(annotations, UNFINISHED_COMMENT, nodeRef.from, nodeRef.to);
        return true;
      }
      return false;
    }
    if (name === "LuauTypeTrailingBlockCommentClose") {
      if (!this.endsTrailingTypeComment(nodeRef.from)) {
        this.error(annotations, STRAY_CLOSING_BRACKET, nodeRef.from, nodeRef.from + 1);
        return true;
      }
      return false;
    }
    return false;
  }

  protected tokenAfterTrivia(pos: number, to = this.text?.length ?? pos): string {
    for (;;) {
      if (pos >= to) return "";
      const char = this.read(pos, pos + 1);
      if (!char || this.isRunWrapperEnd(pos)) {
        return "";
      }
      if (/\s/.test(char)) {
        pos += 1;
        continue;
      }
      let node = this.tree?.resolveInner(pos, 1) ?? null;
      while (node && !LUAU_COMMENT.has(node.name)) {
        node = node.parent;
      }
      if (!node || node.to <= pos) {
        if (!LUAU_NAME_START.test(char)) {
          return char;
        }
        const lineTo = Math.min(to, this.text?.lineAt(pos).to ?? pos + 1);
        return luauNameAtStart(this.read(pos, lineTo)) ?? char;
      }
      pos = node.to;
    }
  }

  protected missingTypeEnd(from: number, to: number): number {
    const lineBreak = this.read(from, to).indexOf("\n");
    return lineBreak < 0 ? to : from + lineBreak + 1;
  }

  protected checkerReadsOnTo(node: SyntaxNode, tokenFrom: number | undefined): boolean {
    if (this.uri && isLuauFile(this.uri)) return true;
    return checkerReadsOnTo(node, tokenFrom, (from, to) => this.read(from, to));
  }

  protected isRunWrapperEnd(pos: number): boolean {
    const length = this.text?.length ?? 0;
    return (
      !!this.uri &&
      runWrapperName(this.uri) !== undefined &&
      pos === length - RUN_WRAPPER_END.length &&
      this.read(pos, length) === RUN_WRAPPER_END
    );
  }

  protected followsForBinding(node: SyntaxNode): boolean {
    let path = node.prevSibling;
    while (path && isTrivia(path)) {
      path = path.prevSibling;
    }
    if (!path || !isExplicitRuleName(path.name, "LuauAccessPath") || path.parent?.name !== "LuauForCondition_content") {
      return false;
    }
    const content = childNamed(path, `${path.name}_content`);
    const part = content?.firstChild;
    let after = part?.nextSibling;
    while (after && isTrivia(after)) {
      after = after.nextSibling;
    }
    if (!part || !isExplicitRuleName(part.name, "LuauAccessPart") || after) {
      return false;
    }
    for (let before = path.prevSibling; before; before = before.prevSibling) {
      if (before.name === "LuauInKeyword" || isExplicitRuleName(before.name, "LuauAssignmentOperation")) {
        return false;
      }
    }
    return true;
  }

  protected followsMethodReceiver(node: SyntaxNode): boolean {
    let value: SyntaxNode | null = node.prevSibling;
    while (value && isTrivia(value)) {
      value = value.prevSibling;
    }
    while (value) {
      if (METHOD_RECEIVERS.has(value.name)) {
        return true;
      }
      let last = value.lastChild;
      while (last && isTrivia(last)) {
        last = last.prevSibling;
      }
      value = last;
    }
    return false;
  }

  protected inPureLuau(node: SyntaxNode): boolean {
    return luauReadingReportsAllAt(node, (from, to) => this.read(from, to), this.uri);
  }

  protected inLuauDocument(): boolean {
    return !!this.uri && isLuauDocument(this.uri);
  }

  protected isMethodColon(node: SyntaxNode): boolean {
    if (HEADER_METHOD_COLONS.has(node.name)) {
      return true;
    }
    const part = node.parent;
    if (!part || !isExplicitRuleName(part.name, "LuauAccessPart")) {
      return false;
    }
    let path: SyntaxNode | null = part.parent;
    while (path && !isExplicitRuleName(path.name, "LuauAccessPath")) {
      path = path.parent;
    }
    if (!path || path.parent?.name !== "LuauForCondition_content") {
      return true;
    }
    if (!part.prevSibling || !isExplicitRuleName(part.prevSibling.name, "LuauAccessPart") || part.prevSibling.prevSibling) {
      return true;
    }
    for (let before = path.prevSibling; before; before = before.prevSibling) {
      if (
        before.name === "LuauInKeyword" ||
        isExplicitRuleName(before.name, "LuauAssignmentOperation")
      ) {
        return true;
      }
    }
    return false;
  }

  protected luauTokenAfter(pos: number): { text: string | null; to: number } | undefined {
    const read = (from: number, to: number) => this.read(from, to);
    const got = this.luauTokenAt(pos);
    if (got === undefined) return undefined;
    if (got && !read(pos, got.from).includes("\n")) {
      return { text: got.text, to: got.from + got.text.length };
    }
    if (got) {
      const node = this.tree?.resolveInner(got.from, 1) ?? null;
      if (LUAU_NON_TYPE_KEYWORDS.has(got.text) || (node && isReadLuau(node, read))) {
        return { text: got.text, to: got.from + got.text.length };
      }
      return { text: null, to: this.text?.lineAt(got.from).from ?? got.from };
    }
    return { text: null, to: this.text?.length ?? pos };
  }

  protected luauTokenAt(pos: number, to = this.text?.length ?? pos): { text: string; from: number } | null | undefined {
    const rest = this.read(pos, to);
    let i = 0;
    for (;;) {
      LUAU_TRIVIA.lastIndex = i;
      const trivia = LUAU_TRIVIA.exec(rest);
      if (!trivia || !trivia[0]) break;
      i += trivia[0].length;
    }
    LUAU_BLOCK_COMMENT_OPENER.lastIndex = i;
    if (LUAU_BLOCK_COMMENT_OPENER.test(rest)) return undefined;
    LUAU_TOKEN.lastIndex = i;
    const token = LUAU_TOKEN.exec(rest);
    return token ? { text: token[0], from: pos + i } : null;
  }

  protected lineBreakEnd(pos: number): number {
    const next = this.read(pos, pos + 2);
    return pos + (next.startsWith("\r\n") ? 2 : next.startsWith("\n") || next.startsWith("\r") ? 1 : 0);
  }

  protected endOfTokenBefore(pos: number): number {
    const before = this.startBeforeBlockComments(pos) ?? pos;
    let end = before;
    while (end > 0 && LUAU_WHITESPACE_RUN.test(this.read(end - 1, end))) {
      end -= 1;
    }
    return end;
  }

  protected endsTrailingTypeComment(pos: number): boolean {
    let node = this.tree?.resolveInner(pos, -1) ?? null;
    while (node && !LUAU_TRAILING_BLOCK_COMMENT.has(node.name)) {
      node = node.parent;
    }
    return node?.to === pos;
  }

  protected declarationTargetBefore(
    node: SyntaxNode,
  ): SyntaxNode | null | undefined {
    let before: SyntaxNode | null = null;
    for (let sibling = node.prevSibling; sibling; sibling = sibling.prevSibling) {
      if (
        DECLARATION_ASSIGNMENT.has(sibling.name) ||
        (isExplicitRuleName(sibling.name, "LuauVariableAssignment") && ownAssignmentOperation(sibling))
      ) {
        return undefined;
      }
      if (!before && !isTrivia(sibling)) {
        before = sibling;
      }
    }
    return before;
  }

  protected startBeforeBlockComments(pos: number): number | null {
    let skipped = false;
    for (;;) {
      while (pos > 0 && LUAU_WHITESPACE_RUN.test(this.read(pos - 1, pos))) {
        pos -= 1;
      }
      let node = this.tree?.resolveInner(pos, -1) ?? null;
      while (node && !LUAU_BLOCK_COMMENT.has(node.name)) {
        node = node.parent;
      }
      if (!node || node.from >= pos) {
        return skipped ? pos : null;
      }
      pos = node.from;
      skipped = true;
    }
  }

  protected validateLineEndOperator(
    annotations: Range<SparkdownAnnotation<Diagnostic>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ) {
    if (!LINE_BREAK_BINARY_OPERATORS.has(nodeRef.name) || !/[\r\n]/.test(this.read(nodeRef.from, nodeRef.to))) {
      return;
    }
    const got = this.luauTokenAt(nodeRef.to);
    if (got && LUAU_STATEMENT_KEYWORDS.has(got.text) && !this.checkerReadsOnTo(nodeRef.node, got.from)) {
      this.error(annotations, `${MISSING_EXPRESSION}, got '${got.text}'`, got.from, got.from + got.text.length);
    }
  }

  private unclosedDirectiveIssue(annotations: Range<SparkdownAnnotation<Diagnostic>>[], nodeRef: SparkdownSyntaxNodeRef): void {
    const { from, to } = nodeRef;
    const opener = this.read(from, to);
    if (!Object.hasOwn(UNCLOSED_DIRECTIVE_CLOSERS, opener)) return;
    annotations.push(
      SparkdownAnnotation.mark<Diagnostic>({
        message: unclosedDirectiveMessage(opener, UNCLOSED_DIRECTIVE_CLOSERS[opener]!, !!ancestorMatching(nodeRef.node, STORY_TEXT_LITERAL)),
        severity: "warning",
      }).range(from, to),
    );
  }

  override enter(
    annotations: Range<SparkdownAnnotation<Diagnostic>>[],
    nodeRef: SparkdownSyntaxNodeRef,
  ): Range<SparkdownAnnotation<Diagnostic>>[] {
    this.applyRules(annotations, nodeRef);
    if (nodeRef.from < this.plainKeyTo) {
      return annotations;
    }
    if (nodeRef.name === "LuauDefineParenKeyText" && !configDefineKindAround(nodeRef.node, (from, to) => this.read(from, to) ?? "")) {
      this.plainKeyTo = nodeRef.to;
      return annotations;
    }
    if (nodeRef.name === "SparkdownBlockComment") {
      if (!childNamed(nodeRef.node, "SparkdownBlockComment_end")) {
        const begin = childNamed(nodeRef.node, "SparkdownBlockComment_begin");
        const opener = begin && childNamed(begin, "SparkdownBlockComment_begin_c2");
        this.error(
          annotations,
          UNCLOSED_BLOCK_COMMENT,
          opener?.from ?? nodeRef.from,
          opener?.to ?? nodeRef.from + 2,
        );
      }
      return annotations;
    }
    if (nodeRef.name.startsWith("Luau") && this.inCutIsland(nodeRef.from)) {
      return annotations;
    }
    this.validateLineEndOperator(annotations, nodeRef);
    if (nodeRef.name.startsWith("Luau") && this.walksUnreadTokens() && this.ownedByUnreadReading(nodeRef.node)) {
      return annotations;
    }
    if (this.validateLuauLiteral(annotations, nodeRef)) {
      return annotations;
    }
    if (this.validateStructBlock(annotations, nodeRef)) {
      return annotations;
    }
    const checkerReportsType =
      TYPE_ERROR_TOKENS.has(nodeRef.name) && isReadLuau(nodeRef.node, (from, to) => this.read(from, to));
    if (nodeRef.name === "LuauTypeStrayOptionalOperator") {
      if (!checkerReportsType) {
        this.error(annotations, STRAY_OPTIONAL, this.endOfTokenBefore(nodeRef.from), nodeRef.to);
      }
      return annotations;
    }
    if (nodeRef.name === "LuauTypeStrayColon") {
      if (!checkerReportsType) {
        const colon = childNamed(nodeRef.node, "LuauTypeStrayColon_c1");
        this.error(
          annotations,
          `${MISSING_TYPE}, got '${this.read(colon.from, colon.to)}'`,
          this.endOfTokenBefore(colon.from),
          colon.to,
        );
      }
      return annotations;
    }
    if (isExplicitRuleName(nodeRef.name, "LuauOperatorMissingOperand")) {
      const lineStart = this.text?.lineAt(nodeRef.from).from ?? nodeRef.from;
      const afterAnnotationColon = /(?:^|[^:]):\s*$/.test(this.read(lineStart, nodeRef.from));
      const authoredEnd = authoredIslandEnd(nodeRef.node, this.statementDocumentText());
      const got = this.luauTokenAt(nodeRef.to, authoredEnd);
      if (!afterAnnotationColon && !this.checkerReadsOnTo(nodeRef.node, got?.from)) {
        const eof = authoredEnd === undefined ? undefined : { from: authoredEnd, to: this.lineBreakEnd(authoredEnd) };
        this.error(
          annotations,
          `${MISSING_EXPRESSION}, got ${got ? `'${got.text}'` : "<eof>"}`,
          got?.from ?? eof?.from ?? nodeRef.from,
          got ? got.from + got.text.length : (eof?.to ?? nodeRef.to),
        );
      }
      return annotations;
    }
    if (nodeRef.name === "LuauKeywordMethodName") {
      if (this.inPureLuau(nodeRef.node) || loweredExpressionOf(nodeRef.node)) {
        return annotations;
      }
      const accessor = nodeRef.node.parent?.parent;
      if (
        accessor &&
        isExplicitRuleName(accessor.name, "LuauExpressionKeywordMethodAccessor") &&
        (this.followsForBinding(accessor) || !this.followsMethodReceiver(accessor))
      ) {
        return annotations;
      }
      this.error(
        annotations,
        `${MISSING_METHOD_NAME}, got '${this.read(nodeRef.from, nodeRef.to)}'`,
        nodeRef.from,
        nodeRef.to,
      );
      return annotations;
    }
    if (MISSING_TYPE_NODES.has(nodeRef.name)) {
      if (HEADER_METHOD_COLONS.has(nodeRef.name) && (this.inPureLuau(nodeRef.node) || !this.followsMethodReceiver(nodeRef.node))) {
        return annotations;
      }
      const isMethodColon = this.isMethodColon(nodeRef.node);
      const authoredEnd = isMethodColon ? authoredIslandEnd(nodeRef.node, this.statementDocumentText()) : undefined;
      if (checkerReportsType && (!isMethodColon || this.checkerReadsOnTo(nodeRef.node, this.luauTokenAt(nodeRef.to, authoredEnd)?.from))) {
        return annotations;
      }
      if (isMethodColon && loweredExpressionOf(nodeRef.node)) {
        return annotations;
      }
      if (!isMethodColon) {
        const operator = /^\s*(->|[:|&])/.exec(this.read(nodeRef.from, nodeRef.to));
        const from = nodeRef.from + (operator?.[0].length ?? 0);
        const islandEnd = authoredIslandEnd(nodeRef.node, this.statementDocumentText());
        const inIsland = islandEnd === undefined ? undefined : this.luauTokenAt(nodeRef.to, islandEnd);
        const got = inIsland === null
          ? { text: null, to: this.lineBreakEnd(islandEnd!) }
          : inIsland
            ? { text: inIsland.text, to: inIsland.from + inIsland.text.length }
            : this.luauTokenAfter(nodeRef.to);
        if (!got) return annotations;
        this.error(
          annotations,
          `${MISSING_TYPE}, got ${got.text == null ? "<eof>" : `'${got.text}'`}`,
          from,
          this.missingTypeEnd(from, got.to),
        );
        return annotations;
      }
      const token = this.tokenAfterTrivia(nodeRef.to, authoredEnd);
      const got = token ? this.luauTokenAt(nodeRef.to, authoredEnd) : null;
      this.error(
        annotations,
        `${MISSING_METHOD_NAME}, got ${token ? `'${token}'` : "<eof>"}`,
        got?.from ?? nodeRef.from,
        got ? got.from + got.text.length : nodeRef.to,
      );
      return annotations;
    }
    if (nodeRef.name === "LuauTargetTypeCastOperator") {
      if (!checkerReportsType) {
        this.error(annotations, TARGET_TYPECAST, nodeRef.from, nodeRef.to);
      }
      return annotations;
    }
    if (
      (isExplicitRuleName(nodeRef.name, "LuauTypeCastOperation") ||
        isExplicitRuleName(nodeRef.name, "LuauTypeAnnotationOperation")) &&
      nodeRef.node.parent?.name === "LuauFunctionParameters_content" &&
      !isReadLuau(nodeRef.node, (from, to) => this.read(from, to))
    ) {
      const operator = isExplicitRuleName(nodeRef.name, "LuauTypeCastOperation") ? "::" : ":";
      const from = nodeRef.from + this.read(nodeRef.from, nodeRef.to).indexOf(operator);
      let before = nodeRef.node.prevSibling;
      while (before && isTrivia(before)) {
        before = before.prevSibling;
      }
      if (!before || before.name === "LuauCommaSeparator") {
        this.error(
          annotations,
          `${MISSING_VARIABLE_NAME}, got '${operator}'`,
          from,
          from + operator.length,
        );
        return annotations;
      }
      const parameters = nodeRef.node.parent.parent;
      if (operator === "::" && parameters) {
        const column = parameters.from - (this.text?.lineAt(parameters.from).from ?? 0) + 1;
        this.error(
          annotations,
          `Expected ')' (to close '(' at column ${column}), got '::'`,
          from,
          from + operator.length,
        );
        return annotations;
      }
    }
    if (
      (isExplicitRuleName(nodeRef.name, "LuauTypeCastOperation") ||
        isExplicitRuleName(nodeRef.name, "LuauTypeAnnotationOperation")) &&
      VARIABLE_DEFINITION_CONTENT_NAMES.has(nodeRef.node.parent?.name ?? "")
    ) {
      const operator = isExplicitRuleName(nodeRef.name, "LuauTypeCastOperation") ? "::" : ":";
      const from = nodeRef.from + this.read(nodeRef.from, nodeRef.to).indexOf(operator);
      const before = this.declarationTargetBefore(nodeRef.node);
      if (before === null || (before && DECLARATION_COMMA.has(before.name))) {
        this.error(
          annotations,
          `${MISSING_VARIABLE_NAME}, got '${operator}'`,
          from,
          from + operator.length,
        );
        return annotations;
      }
      const comma = before && this.declarationTargetBefore(before);
      if (
        operator === "::" &&
        before &&
        isExplicitRuleName(before.name, "LuauAccessPath") &&
        soleVariableName(before) &&
        comma &&
        DECLARATION_COMMA.has(comma.name)
      ) {
        this.error(annotations, TARGET_TYPECAST, from, from + operator.length);
        return annotations;
      }
    }
    if (nodeRef.name === "LuauTypeAnnotationOperator") {
      let previous = nodeRef.node.prevSibling;
      while (previous && isTrivia(previous)) {
        previous = previous.prevSibling;
      }
      if (previous?.name === "LuauTypeAnnotationOperator") {
        const colonEnd = (node: SyntaxNode) =>
          node.from + this.read(node.from, node.to).indexOf(":") + 1;
        this.error(
          annotations,
          `${MISSING_TYPE}, got ':'`,
          colonEnd(previous),
          colonEnd(nodeRef.node),
        );
        return annotations;
      }
    }
    if (
      EMPTY_AT_END_OPERATIONS.has(nodeRef.name) &&
      !isReadLuau(nodeRef.node, (from, to) => this.read(from, to))
    ) {
      const colon = firstDescendant(nodeRef.node, TYPE_COLON_BEGINS);
      const token = colon ? this.tokenAfterTrivia(colon.to) : undefined;
      if (
        colon &&
        ((token && LUAU_NON_TYPE_KEYWORDS.has(token)) ||
          !firstDescendant(nodeRef.node, LUAU_TYPE_LITERAL))
      ) {
        const from = colon.from + this.read(colon.from, colon.to).indexOf(":") + 1;
        const got = this.luauTokenAfter(from);
        if (!got) return annotations;
        this.error(
          annotations,
          `${MISSING_TYPE}, got ${got.text == null ? "<eof>" : `'${got.text}'`}`,
          from,
          this.missingTypeEnd(from, got.to),
        );
        return annotations;
      }
    }
    if (nodeRef.name === "LuauTypeOptionalOperator" && !checkerReportsType) {
      const operator = childNamed(nodeRef.node, "LuauTypeOptionalOperator_c2");
      const before = this.startBeforeBlockComments(operator.from);
      if (
        before !== null &&
        !LUAU_TYPE_END_BEFORE_OPTIONAL.test(this.read(Math.max(0, before - 2), before))
      ) {
        this.error(annotations, STRAY_OPTIONAL, this.endOfTokenBefore(operator.from), operator.to);
        return annotations;
      }
    }
    if (nodeRef.name === "LuauDanglingAccessor") {
      const got = nextSignificantToken(nodeRef.node, nodeRef.to,
        (from, to) => this.read(from, to), this.statementDocumentText);
      const nameOnLaterLine =
        got != null &&
        /^[A-Za-z_]/.test(got.text) &&
        !RESERVED.has(got.text) &&
        this.read(nodeRef.to, got.from).includes("\n");
      if (nameOnLaterLine) {
        this.error(annotations, NAME_ON_LATER_LINE, nodeRef.to - 1, nodeRef.to);
      } else if (!this.checkerReadsOnTo(nodeRef.node, got?.from)) {
        const backtick = got?.text === "`" ? backtickLexeme(this.read(got.from, this.text?.lineAt(got.from).to ?? got.from)) : undefined;
        const finished = backtick !== undefined && backtick.length > 1 && /[`{]$/.test(backtick);
        const description = got == null ? "<eof>" : backtick !== undefined ? (finished ? backtick : "malformed string") : `'${got.text}'`;
        const length = backtick !== undefined ? backtick.length : (got?.text.length ?? 0);
        this.error(
          annotations,
          `Expected identifier, got ${description}`,
          got?.from ?? nodeRef.to - 1,
          got ? got.from + length : nodeRef.to,
        );
      }
      return annotations;
    }
    if (nodeRef.name === "LuauTypeNameExtraQualifier" || isExplicitRuleName(nodeRef.name, "LuauTypeNameExtraQualifierContinuation")) {
      const to = isExplicitRuleName(nodeRef.name, "LuauTypeNameExtraQualifierContinuation")
        ? nodeRef.from + this.read(nodeRef.from, nodeRef.to).trimEnd().length
        : nodeRef.to;
      this.error(
        annotations,
        TYPE_NAME_EXTRA_QUALIFIER,
        nodeRef.from,
        to,
      );
      return annotations;
    }
    if (
      isExplicitRuleName(nodeRef.name, "LuauTernaryExpression") &&
      !isInlineConditional(nodeRef.node) &&
      !loweredExpressionOf(nodeRef.node)
    ) {
      const found = missingIfExpressionPart(nodeRef.node, (from, to) =>
        this.read(from, to),
      );
      const after = found ? this.luauTokenAt(found.at?.to ?? nodeRef.to, authoredIslandEnd(nodeRef.node, this.statementDocumentText())) : undefined;
      const lowered = this.loweredReadingErrors(nodeRef.node);
      const readingReports = lowered
        ? lowered.some((error) => !!found && error.message.startsWith(found.message) && error.from >= nodeRef.from)
        : !!after && this.checkerReadsOnTo(nodeRef.node, after.from);
      const missing = found && this.inPureLuau(nodeRef.node) && readingReports ? undefined : found;
      const read = (from: number, to: number) => this.read(from, to);
      const checkerReportsValue =
        missing?.message === IF_EXPRESSION_WITHOUT_VALUE &&
        typeCheckerReportsMissingValue(nodeRef.node, missing.at?.to ?? nodeRef.to, read, this.statementDocumentText);
      let reportedElse = false;
      if (missing?.message === IF_EXPRESSION_WITHOUT_ELSE) {
        const text = this.statementDocumentText();
        const start = firstDescendant(nodeRef.node, LUAU_IF_KEYWORD)?.from ?? nodeRef.from;
        const error = readLuauExpressionAfter(start, text, authoredIslandEnd(nodeRef.node, this.statementDocumentText())).errors[0];
        if (error?.message.startsWith(`${IF_EXPRESSION_WITHOUT_ELSE}, got `)) {
          let from = luauPositionOffset(error.location.begin, text);
          let to = luauPositionOffset(error.location.end, text);
          let message = error.message;
          if (this.isRunWrapperEnd(from)) {
            from = to = from - 1;
            message = `${IF_EXPRESSION_WITHOUT_ELSE}, got <eof>`;
          }
          const atEof = message.endsWith("got <eof>");
          if (this.checkerReadsOnTo(nodeRef.node, atEof ? undefined : from)) {
            this.error(annotations, message, from, to);
            reportedElse = true;
          }
        }
      }
      if (missing && !checkerReportsValue && !reportedElse) {
        this.error(
          annotations,
          missing.message,
          missing.at?.from ?? nodeRef.from,
          missing.at?.to ?? nodeRef.to,
        );
      }
    }
    if (STORY_CONDITION_BLOCKS.has(nodeRef.name)) {
      const content = childNamed(nodeRef.node, `${nodeRef.name}_content`);
      if (!content?.getChild("LuauSparkdownExplicitIfCondition")) {
        const begin = childNamed(nodeRef.node, `${nodeRef.name}_begin`);
        const at = this.text?.lineAt(begin?.to ?? nodeRef.from).to ?? nodeRef.to;
        this.error(annotations, `${MISSING_EXPRESSION}, got <eof>`, at, this.lineBreakEnd(at));
      }
    }
    if (nodeRef.name === "LuauSparkdownRepeatLoop") {
      const end = childNamed(nodeRef.node, `${nodeRef.name}_end`);
      const until = end ? firstDescendant(end, LUAU_UNTIL_KEYWORD) : null;
      if (until) {
        const at = this.text?.lineAt(until.to).to ?? until.to;
        let next = nodeRef.node.nextSibling;
        while (next && next.from === next.to) next = next.nextSibling;
        if (next?.name !== "LuauSparkdownExplicitUntilCondition" || next.from > at) {
          this.error(annotations, `${MISSING_EXPRESSION}, got <eof>`, at, this.lineBreakEnd(at));
        }
      }
    }
    if (LUAU_IF_STATEMENT_CONDITION.has(nodeRef.name) && !this.inLuauDocument()) {
      const end = childNamed(nodeRef.node, `${nodeRef.name}_end`);
      if (!end || !firstDescendant(end, LUAU_THEN_KEYWORD)) {
        const authoredEnd = authoredIslandEnd(nodeRef.node, this.statementDocumentText());
        if (authoredEnd !== undefined && isStoryCondition(nodeRef.node)) {
          const expressionError = readLuauExpressionAfter(nodeRef.from, this.statementDocumentText(), authoredEnd).errors[0];
          if (expressionError && !expressionError.message.startsWith("Expected the end of the expression")) {
            if (expressionError.message.endsWith("got <eof>")) {
              this.error(annotations, expressionError.message, authoredEnd, this.lineBreakEnd(authoredEnd));
            }
            return annotations;
          }
        }
        const got = nextSignificantToken(
          nodeRef.node,
          this.conditionExpressionEnd(nodeRef.node),
          (from, to) => this.read(from, to),
          this.statementDocumentText,
          authoredEnd,
        );
        const eof = authoredEnd ?? this.tree?.length ?? nodeRef.to;
        const eofEnd = authoredEnd !== undefined && isStoryCondition(nodeRef.node) ? this.lineBreakEnd(eof) : eof;
        this.error(
          annotations,
          `${IF_STATEMENT_WITHOUT_THEN}, got ${got == null ? "<eof>" : `'${got.text}'`}`,
          got?.from ?? eof,
          got == null ? eofEnd : got.from + got.text.length,
        );
      }
    }
    if (nodeRef.name === "LiteralDirectiveOpener") this.unclosedDirectiveIssue(annotations, nodeRef);
    if (Object.hasOwn(DIRECTIVE_NODE_BRACKETS, nodeRef.name)) {
      const directive = readSourceDirective(nodeRef, (from, to) => this.read(from, to));
      if (directive) this.directiveIssues(annotations, directive);
    }
    if (nodeRef.name === "EventAttributeName") {
      const name = this.read(nodeRef.from, nodeRef.to).trim();
      if (name && !VALID_SPARKLE_EVENTS.has(name)) {
        const message = `Unrecognized event \`@${name}\` — Sparkle dispatches a fixed set of events, so this handler never fires\n> e.g. \`@click\`, \`@input\`, \`@change\`, \`@keydown\``;
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message,
            severity: "warning",
          }).range(nodeRef.from, nodeRef.to),
        );
        return annotations;
      }
    }
    if (nodeRef.name === "LuauSparklePropClosure") {
      const close = nodeRef.node.getChild("LuauSparklePropClosure_end");
      if (!close || close.from === close.to) {
        this.error(
          annotations,
          "This prop's value is missing its closing `}`. Without it, the value runs to the next line that starts with `end`, `else`, `elseif` or `case`, the next `scene` or `branch`, or the end of the file.",
          nodeRef.from,
          nodeRef.from + 1,
        );
        return annotations;
      }
      if (!propClosureHoldsExpression(nodeRef.node)) {
        this.error(
          annotations,
          "This prop's braces hold no expression; write its value between `{` and `}`.",
          nodeRef.from,
          nodeRef.to,
        );
        return annotations;
      }
    }
    if (
      isExplicitRuleName(nodeRef.name, "LuauInterpolatedStringExpression") ||
      nodeRef.name === "LuauDoubleQuotedStringInterpolation" ||
      nodeRef.name === "LuauBacktickStringInterpolation" ||
      nodeRef.name === "LuauStoryTextInterpolation" ||
      isExplicitRuleName(nodeRef.name, "LuauFunctionCallShorthand") ||
      nodeRef.name === "LuauDoubleQuotedFunctionCallShorthand" ||
      nodeRef.name === "LuauBacktickFunctionCallShorthand"
    ) {
      const raw = this.read(nodeRef.from, nodeRef.to);
      if (/^\{\s*\}$/.test(raw.trim())) {
        if (BACKTICK_INTERPOLATIONS.has(nodeRef.name)) return annotations;
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message:
              "Malformed interpolated string, expected expression inside `{}`",
            severity: "error",
          }).range(nodeRef.from, nodeRef.to),
        );
        return annotations;
      }
      const backtick = BACKTICK_INTERPOLATIONS.has(nodeRef.name);
      const closed = backtick
        ? this.isClosedInterpolation(nodeRef.node)
        : raw.trimEnd().endsWith("}");
      if (!closed && (backtick || nodeRef.name === "LuauStoryTextInterpolation")) return annotations;
      if (!closed) {
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message:
              "Malformed interpolated string; did you forget to add a `}`?",
            severity: "error",
          }).range(nodeRef.from, nodeRef.to),
        );
        return annotations;
      }
    }
    if (nodeRef.name === "Unknown" && HEADER_CONTENT.has(nodeRef.node.parent?.name ?? "") && !this.inLuauDocument()) {
      const raw = this.read(nodeRef.from, nodeRef.to);
      const from = nodeRef.from + (raw.length - raw.trimStart().length);
      const kind = nodeRef.node.parent!.name === "Scene_content" ? "scene" : "branch";
      this.error(
        annotations,
        `Unexpected text after the ${kind}'s header: \`${raw.trim()}\`. Only tags (\`# name\`) and a \`--\` comment can follow a ${kind}'s name and parameters on its line.`,
        from,
        nodeRef.to,
      );
      return annotations;
    }
    if (nodeRef.name === "TextCommand") {
      const content = this.read(nodeRef.from + 1, nodeRef.to - 1);
      const tag = readStoryTag(content);
      const problem = storyTagLevel(tag)?.problem;
      if (problem) {
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message: problem,
            severity: "warning",
          }).range(nodeRef.from, nodeRef.to),
        );
        return annotations;
      }
      if (!tag.known) {
        const [, before, after] = /^([^:]*):(.*)$/s.exec(content) ?? [];
        const equalsForm =
          before !== undefined && readStoryTag(`${before}=${after}`).known
            ? `\n> A tag's value follows an equals sign: \`<${before}=${after}>\``
            : "";
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message: `Unknown tag \`<${content}>\`; the player removes it from the text and does nothing else${equalsForm}`,
            severity: "warning",
          }).range(nodeRef.from, nodeRef.to),
        );
        return annotations;
      }
    }
    if (nodeRef.name === "SparkleRichTextTagUnknown") {
      const raw = this.read(nodeRef.from, nodeRef.to).trim();
      const name = raw.replace(/^<\/?/, "").replace(/[=>].*$/s, "");
      const context = getContextNames(nodeRef.node);
      const inPropValue =
        context.includes("LuauSparklePropAttribute") ||
        context.includes("LuauSparklePropClosureAttribute") ||
        context.includes("LuauSparklePropParenAttribute");
      if (name && !inPropValue) {
        const message = `Unrecognized rich text tag \`<${name}>\` — not a known inline tag, so it renders literally instead of styling anything\n> Styling tags are \`<b>\`, \`<i>\`, \`<u>\`, \`<s>\`, \`<sub>\`, \`<sup>\`, \`<mark=…>\`, \`<color=…>\`, \`<size=…>\`; wrap text in \`<noparse>…</noparse>\` to keep angle brackets literal`;
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message,
            severity: "warning",
          }).range(nodeRef.from, nodeRef.to),
        );
        return annotations;
      }
    }
    if (
      nodeRef.name === "LuauSparkleElementName" &&
      this.read(nodeRef.from, nodeRef.to) === "clear"
    ) {
      const before = this.elementBeforeOnLine(nodeRef.node);
      if (before && ancestorMatching(nodeRef.node, LAYOUT_NAMES, Infinity)) {
        const name = this.read(before.from, before.to);
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message: `\`clear\` here starts a second element named \`clear\`, so \`${name}\` keeps its content after its line\n> Write \`${name} #clear\` to empty \`${name}\` after its line, or put a \`;\` between two elements on one line`,
            severity: "warning",
          }).range(nodeRef.from, nodeRef.to),
        );
        return annotations;
      }
    }
    if (STYLE_PICTURE_HOSTS.has(nodeRef.name)) {
      for (const prop of readStylePictureProps(nodeRef.node, (from, to) => this.read(from, to))) {
        if (prop.property === "image" && prop.bound) {
          annotations.push(
            SparkdownAnnotation.mark<Diagnostic>({
              message: "`image` takes a written picture, not a bound value.",
              severity: "warning",
            }).range(prop.bound.from, prop.bound.to),
          );
        }
        if (prop.property === "background-image" && prop.value && isPictureWithOptions(prop.value.text)) {
          annotations.push(
            SparkdownAnnotation.mark<Diagnostic>({
              message: "A background image is drawn still and takes no options. Set `image` to choose a layered picture's options.",
              severity: "warning",
            }).range(prop.value.from, prop.value.to),
          );
        }
      }
    }
    if (LUAU_SPARKLE_PROP_ATTRIBUTES.has(nodeRef.name)) {
      const nameNode = firstDescendant(nodeRef.node, PROP_ATTRIBUTE_NAME);
      const bound = firstDescendant(nodeRef.node, BOUND_PROP_VALUE);
      if (
        nameNode &&
        bound &&
        this.read(nameNode.from, nameNode.to).trim().replace(/^#/, "") === "clear"
      ) {
        this.error(
          annotations,
          "`#clear` takes no bound value; the mark is read once when the layout is built, so this element is never emptied after its line. Write `#clear` bare, or `#clear=true` or `#clear=false`.",
          nodeRef.from,
          nodeRef.to,
        );
      }
    }
    if (
      nodeRef.name === "StyleAttributeName" &&
      !getContextNames(nodeRef.node).includes("StyleAttribute")
    ) {
      const raw = this.read(nodeRef.from, nodeRef.to).trim();
      const name = raw.replace(/^#/, "");
      const hyphenated = hyphenateName(name);
      const isPassThrough =
        (name.length > 2 && (name.startsWith("--") || name.startsWith("__"))) ||
        (hyphenated.startsWith("data-") && !isReservedAttribute(hyphenated)) ||
        hyphenated.startsWith("aria-") ||
        isAliasedAttributeProp(name) ||
        ENGINE_PROPS.has(name) ||
        CUSTOM_PROPERTY_ALIASES.has(normalizeStylePropName(name));
      if (
        name &&
        !isPassThrough &&
        !VALID_STYLE_PROPS.has(name) &&
        !VALID_STYLE_PROPS.has(normalizeStylePropName(name))
      ) {
        const customName = name.replace(/^[_-]+/, "") || "name";
        const message = `Unrecognized prop \`#${name}\` — not a known style property, so it has no effect\n> Sparkle props are style property names (\`background_color\`, \`gap\`, \`padding\`) or short aliases; use \`#__${customName}\` for a custom CSS variable`;
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message,
            severity: "warning",
          }).range(nodeRef.from, nodeRef.to),
        );
        return annotations;
      }
    }
    if (
      nodeRef.name === "LuauStructBlockProperty" &&
      getContextNames(nodeRef.node).includes("LuauStyle")
    ) {
      let next = nodeRef.node.nextSibling;
      while (next?.name === "Whitespace") next = next.nextSibling;
      if (next?.name === "LuauStructListBlock") {
        const key = this.read(nodeRef.from, nodeRef.to).trim();
        const attribute = key.replace(/\s*=\s*/, "=");
        const message = `\`${key}\` is not a selector, so this block never applies\n> Write \`#${attribute}\` or \`[${attribute}]\` to match the attribute`;
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message,
            severity: "warning",
          }).range(nodeRef.from, nodeRef.to),
        );
        return annotations;
      }
    }
    if (nodeRef.name === "SelectorStateName") {
      const state = this.read(nodeRef.from, nodeRef.to);
      if (!isKnownSelectorState(state)) {
        const message = `\`@${state}\` is not a known state, so ${this.deadSelectorStateConsequence(nodeRef.node)}\n> States are the player's names such as \`@hovered\`, \`@focused\`, \`@pressed\`, \`@first\` and \`@before\``;
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message,
            severity: "warning",
          }).range(nodeRef.from - 1, nodeRef.to),
        );
      } else if (state !== "theme") {
        const takes = selectorStateArguments(state);
        const called = this.read(nodeRef.to, nodeRef.to + 1) === "(";
        const empty =
          takes === "required" && called && /^\(\s*\)/.test(this.read(nodeRef.to, nodeRef.to + 200));
        const problem =
          takes === "required" && !called
            ? `needs its arguments in parentheses right after it`
            : empty
              ? `needs an argument between its parentheses`
              : takes === "none" && called
              ? `takes no arguments`
              : undefined;
        if (problem) {
          const argument = called
            ? /^\(\s*([\p{L}\p{N}_@-]+)\s*\)/u.exec(this.read(nodeRef.to, nodeRef.to + 200))?.[1]
            : undefined;
          const hint = state === "show" && argument
            ? `> Write \`@showing(${argument})\` to apply while \`${argument}\` is on screen, or remove the parentheses after \`@show\``
            : empty
            ? `> e.g. \`@${state}(…)\`, with the argument between the parentheses`
            : called
            ? `> Remove the parentheses after \`@${state}\``
            : `> e.g. \`@${state}(…)\`, with no space before \`(\``;
          annotations.push(
            SparkdownAnnotation.mark<Diagnostic>({
              message: `\`@${state}\` ${problem}, so ${this.deadSelectorStateConsequence(nodeRef.node)}\n${hint}`,
              severity: "warning",
            }).range(nodeRef.from - 1, nodeRef.to),
          );
        }
      }
    }
    if (
      nodeRef.name === "SelectorStateName" &&
      this.read(nodeRef.from, nodeRef.to) === "theme"
    ) {
      const parameters = /^\(([^()\r\n]*)\)?/.exec(
        this.read(nodeRef.to, nodeRef.to + 64),
      );
      const scheme = parameters?.[1]?.trim();
      const unclosed = parameters != null && !parameters[0].endsWith(")");
      if (!unclosed && scheme !== "light" && scheme !== "dark") {
        const to = nodeRef.to + (parameters?.[0].length ?? 0);
        const given = parameters ? `, not \`${parameters[0]}\`` : " right after it";
        const message = `\`@theme\` takes \`(light)\` or \`(dark)\`${given}, so ${this.deadSelectorStateConsequence(nodeRef.node)}\n> e.g. \`@theme(dark) { text-color = slate_90 }\``;
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message,
            severity: "warning",
          }).range(nodeRef.from - 1, to),
        );
      }
    }
    if (PAREN_CLOSED_LISTS.has(nodeRef.name)) {
      const end = childNamed(nodeRef.node, `${nodeRef.name}_end`);
      if (!end || !firstDescendant(end, PAREN_CLOSE)) {
        const message =
          nodeRef.name !== "StylingFunctionParameters"
            ? "Missing ')' to close the selector's parameter list"
            : /^[ \t]*;/.test(this.read(nodeRef.to, nodeRef.to + 64))
              ? "Missing ')' to close the function's parameter list before ';', which ends the property"
              : "Missing ')' to close the function's parameter list";
        const begin = childNamed(nodeRef.node, `${nodeRef.name}_begin`);
        const open = (begin && firstDescendant(begin, PAREN_OPEN)) ?? nodeRef;
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message,
            severity: "error",
          }).range(open.from, open.from + 1),
        );
      }
    }
    if (nodeRef.name === "IllegalChar") {
      const context = getContextNames(nodeRef.node);
      const command = ancestorMatching(nodeRef.node, ASSET_COMMAND);
      const directive = command ? readSourceDirective(command, (from, to) => this.read(from, to)) : undefined;
      if (directive && directiveClauseWords(directive).some((word) => word.from <= nodeRef.from && nodeRef.to <= word.to)) {
        return annotations;
      }
      if (context.includes("ImageCommand")) {
        const message = `Invalid syntax`;
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message,
            severity: "error",
          }).range(nodeRef.from, nodeRef.to),
        );
        return annotations;
      }
      if (context.includes("AudioCommand")) {
        const message = `Invalid syntax`;
        annotations.push(
          SparkdownAnnotation.mark<Diagnostic>({
            message,
            severity: "error",
          }).range(nodeRef.from, nodeRef.to),
        );
        return annotations;
      }
    }
    return annotations;
  }
}
