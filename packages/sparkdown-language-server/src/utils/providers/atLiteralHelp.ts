import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/classes/SparkdownDocument";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types/SparkdownNodeName";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type SyntaxNode, type Tree } from "@lezer/common";
import {
  CompletionItemKind,
  InsertTextFormat,
  MarkupKind,
  type CompletionItem,
  type Hover,
  type Position,
} from "vscode-languageserver";
import { insideString } from "./defineValueAt";

const REGEX_LITERAL_HOVER =
  "A regex literal (`@/pattern/flags`): a compiled regular expression pattern with optional flags (`d`, `g`, `i`, `m`, `s`, `u`, `v`, `y`).";

const STORY_TEXT_LITERAL_HOVER =
  "A story-text literal (`` @`…` ``): styled story text, tags, directives, and `{expr}` interpolations compiled at build time.";

const EXPRESSION_CONTAINER_NODES: ReadonlySet<string> = new Set([
  "ChoiceCondition",
  "DivertArguments",
  "LuauAlternatorHead",
  "LuauAlternatorLineStartHead",
  "LuauArithmeticOperation",
  "LuauAssignmentOperation",
  "LuauBacktickFunctionCallShorthand",
  "LuauBacktickStringInterpolation",
  "LuauCompareOperation",
  "LuauConcatOperation",
  "LuauConditionalAlternatorCondition",
  "LuauConfigValue",
  "LuauDoubleQuotedFunctionCallShorthand",
  "LuauDoubleQuotedStringInterpolation",
  "LuauElseExpression",
  "LuauElseifBlockCondition",
  "LuauEventAttribute",
  "LuauForCondition",
  "LuauFunctionCallParameters",
  "LuauFunctionCallShorthand",
  "LuauIfBlockCondition",
  "LuauInterpolatedStringExpression",
  "LuauLengthOperation",
  "LuauLogicalOperation",
  "LuauParenthetical",
  "LuauPropertyColonOperation",
  "LuauPropertyIndexer",
  "LuauReassignment",
  "LuauReturnStatement",
  "LuauSparkdownAssignmentOperation",
  "LuauSparkdownChooseBlock",
  "LuauSparkdownChooseThenClause",
  "LuauSparkdownConditionalAlternatorHead",
  "LuauSparkdownExplicitAlternatorHead",
  "LuauSparkdownExplicitArithmeticOperation",
  "LuauSparkdownExplicitAssignmentOperation",
  "LuauSparkdownExplicitCompareOperation",
  "LuauSparkdownExplicitConcatOperation",
  "LuauSparkdownExplicitConditionalAlternatorCondition",
  "LuauSparkdownExplicitElseExpression",
  "LuauSparkdownExplicitFunctionCallShorthand",
  "LuauSparkdownExplicitIfCondition",
  "LuauSparkdownExplicitInterpolatedStringExpression",
  "LuauSparkdownExplicitLengthOperation",
  "LuauSparkdownExplicitLogicalOperation",
  "LuauSparkdownExplicitLoopCondition",
  "LuauSparkdownExplicitReassignment",
  "LuauSparkdownExplicitReturnStatement",
  "LuauSparkdownExplicitTernaryExpression",
  "LuauSparkdownExplicitTernaryExpressionCondition",
  "LuauSparkdownExplicitThenExpression",
  "LuauSparkdownExplicitUntilCondition",
  "LuauSparkdownExplicitVariableDefinition",
  "LuauSparkdownReassignment",
  "LuauSparkdownVariableDefinition",
  "LuauSparkleCallArguments",
  "LuauSparkleCaseValue",
  "LuauSparkleEventHandler",
  "LuauSparkleEventParenAttribute",
  "LuauSparkleMatchCondition",
  "LuauSparklePropClosure",
  "LuauSparkleValueParens",
  "LuauStoryTextInterpolation",
  "LuauStrayUntilStatement",
  "LuauTable",
  "LuauTableIndexDeclaration",
  "LuauTernaryExpression",
  "LuauTernaryExpressionCondition",
  "LuauThenExpression",
  "LuauThenNextLineArm",
  "LuauUntilCondition",
  "LuauVariableDefinition",
  "LuauWhileCondition",
  "TextCommandArgument",
]);

const NON_EXPRESSION_STOP_NODES: ReadonlySet<string> = new Set([
  "AudioCommand",
  "DialogueCharacter",
  "Divert",
  "FrontMatter",
  "ImageCommand",
  "ImplicitAction",
  "LuauAccessPath",
  "LuauDefineName",
  "LuauDefineParentName",
  "LuauDoubleQuotedString",
  "LuauInterpolatedString",
  "LuauMultilineString",
  "LuauRegexLiteral",
  "LuauSingleQuotedString",
  "LuauSparkdownExplicitAccessPath",
  "LuauStoryTextLiteral",
  "LuauString",
  "Run",
  "SelectorStateName",
  "SimpleSelectorFunction",
  "StylingAccessPath",
  "WriteTarget",
]);

const DEFINE_CONTAINER_NODES: ReadonlySet<string> = new Set([
  "LuauAnimation",
  "LuauComponent",
  "LuauDefine",
  "LuauFraming",
  "LuauLayout",
  "LuauMorph",
  "LuauScreen",
  "LuauStream",
  "LuauStyle",
  "LuauTheme",
]);

const DEFINE_VALUE_NODES: ReadonlySet<string> = new Set([
  "LuauAssignmentOperation",
  "LuauConfigValue",
  "LuauSparkdownAssignmentOperation",
  "LuauSparkdownExplicitAssignmentOperation",
]);

const BLOCK_BODY_NODES: ReadonlySet<string> = new Set([
  "LuauFile",
  "LuauMethodDefinition",
  "LuauSparkleHandlerClosure",
  "LuauFunctionDefinition",
  "LuauFunctionBody",
  "LuauForLoop",
  "LuauWhileLoop",
  "LuauRepeatLoop",
  "LuauDoBlock",
  "LuauIfBlock",
  "LuauElseifBlock",
  "LuauElseBlock",
  "LuauSparkdownForLoop",
  "LuauSparkdownWhileLoop",
  "LuauSparkdownRepeatLoop",
  "LuauSparkdownDoBlock",
  "LuauSparkdownIfBlock",
  "LuauSparkdownElseifBlock",
  "LuauSparkdownElseBlock",
  "LuauSparkdownExplicitDoBlock",
  "LuauSparkdownExplicitIfBlock",
  "LuauSparkdownExplicitElseifBlock",
  "LuauSparkdownExplicitElseBlock",
  "LuauSparkdownExplicitLoop",
  "LuauSparkdownExplicitRepeatLoop",
  "LuauSparkdownExplicitBlockStatement",
]);

const EXPRESSION_PREFIX_OPERATOR = /(?:^|[=([{,;+\-*/%^#<>~]|\.\.)$/;
const EXPRESSION_PREFIX_KEYWORD = /(?:^|[^_\p{L}\p{N}])(?:return|and|or|not|if|elseif|then|else|while|until|in)$/u;

const canStartExpressionBeforeAt = (beforeAt: string): boolean => {
  const trimmed = beforeAt.trimEnd();
  if (trimmed === "") {
    return true;
  }
  if (EXPRESSION_PREFIX_OPERATOR.test(trimmed)) {
    return true;
  }
  return beforeAt.length > trimmed.length && EXPRESSION_PREFIX_KEYWORD.test(trimmed);
};

const inExpressionContext = (stack: readonly SyntaxNode[], hasLinePrefix: boolean): boolean => {
  let matched = false;
  for (const node of stack) {
    if (!matched && (node.name.includes("Comment") || NON_EXPRESSION_STOP_NODES.has(node.name))) {
      return false;
    }
    if (DEFINE_VALUE_NODES.has(node.name)) {
      return true;
    }
    if (DEFINE_CONTAINER_NODES.has(node.name)) {
      return false;
    }
    if (EXPRESSION_CONTAINER_NODES.has(node.name)) {
      matched = true;
    } else if (hasLinePrefix && BLOCK_BODY_NODES.has(node.name)) {
      matched = true;
    }
  }
  return matched;
};

export const getAtLiteralCompletions = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): CompletionItem[] | null => {
  const offset = document.offsetAt(position);
  if (offset < 1 || document.read(offset - 1, offset) !== "@") {
    return null;
  }
  if (insideString(tree, offset - 1)) {
    return null;
  }
  const lineBeforeAt = document.getLineText(position.line).slice(0, position.character - 1);
  if (!canStartExpressionBeforeAt(lineBeforeAt)) {
    return null;
  }
  const stack = getStack<SparkdownNodeName>(tree, offset, -1);
  if (!inExpressionContext(stack, lineBeforeAt.trimEnd().length > 0)) {
    return null;
  }
  const range = document.range(offset - 1, offset);
  return [
    {
      label: "@`…`",
      filterText: "@`",
      kind: CompletionItemKind.Snippet,
      insertTextFormat: InsertTextFormat.Snippet,
      textEdit: { range, newText: "@`$0`" },
      labelDetails: { description: "story-text literal" },
      detail: "Story-text literal compiled at build time",
    },
    {
      label: "@/…/",
      filterText: "@/",
      kind: CompletionItemKind.Snippet,
      insertTextFormat: InsertTextFormat.Snippet,
      textEdit: { range, newText: "@/$0/" },
      labelDetails: { description: "regex literal" },
      detail: "Regular expression literal",
    },
  ];
};

const literalEndOffset = (document: SparkdownDocument, node: SyntaxNode): number => {
  const text = document.read(node.from, node.to);
  return node.from + text.trimEnd().length;
};

export const getAtLiteralHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
): Hover | null => {
  const offset = document.offsetAt(position);
  for (const side of [1, -1] as const) {
    const stack = getStack<SparkdownNodeName>(tree, offset, side);
    for (const node of stack) {
      if (node.name === "LuauStoryTextInterpolation") {
        break;
      }
      if (node.name === "LuauRegexLiteral") {
        const end = literalEndOffset(document, node);
        if (offset >= node.from && offset <= end) {
          return {
            contents: { kind: MarkupKind.Markdown, value: REGEX_LITERAL_HOVER },
            range: document.range(node.from, end),
          };
        }
        break;
      }
      if (node.name === "LuauStoryTextLiteral") {
        const end = literalEndOffset(document, node);
        if (offset >= node.from && offset <= end) {
          return {
            contents: { kind: MarkupKind.Markdown, value: STORY_TEXT_LITERAL_HOVER },
            range: document.range(node.from, end),
          };
        }
        break;
      }
    }
  }
  return null;
};
