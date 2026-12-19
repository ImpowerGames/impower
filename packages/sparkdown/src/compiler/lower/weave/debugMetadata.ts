import { Identifier } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Identifier";
import { ParsedObject } from "../../../inkjs/compiler/Parser/ParsedHierarchy/Object";
import { DebugMetadata } from "../../../runtime/DebugMetadata";
import type { SourceMetadata } from "../../../runtime/Error";
import { nodeNameSet } from "../../syntax/ruleNames";
import type { LowerContext } from "../context";

export function buildDebugMetadata(
  from: number,
  to: number,
  ctx: LowerContext,
): DebugMetadata {
  const dm = new DebugMetadata();
  dm.startLineNumber = ctx.lineNumber(from) + 1;
  dm.endLineNumber = ctx.lineNumber(to) + 1;
  dm.startCharacterNumber = ctx.characterNumber(from) + 1;
  dm.endCharacterNumber = ctx.characterNumber(to) + 1;
  if (ctx.filePath) {
    dm.filePath = ctx.filePath;
  }
  return dm;
}

export function identifierAt(
  node: { from: number; to: number },
  ctx: LowerContext,
): Identifier {
  const identifier = new Identifier(ctx.read(node.from, node.to));
  identifier.debugMetadata = buildDebugMetadata(node.from, node.to, ctx);
  return identifier;
}

export function headerLineRange(
  from: number,
  to: number,
  ctx: LowerContext,
): { from: number; to: number } {
  const text = ctx.read(from, to);
  const start = text.length - text.trimStart().length;
  // value-level: the source text of one statement range, finding its first line end
  const newline = text.indexOf("\n", start);
  const line = newline < 0 ? text : text.slice(0, newline);
  return { from: from + start, to: from + line.trimEnd().length };
}

export function statementBounds(
  rangeFrom: number,
  rangeTo: number,
  ctx: LowerContext,
): { from: number; to: number } {
  // value-level: the statement's isolated source range, trimming its trailing whitespace
  const text = ctx.read(rangeFrom, rangeTo).replace(/\s+$/, "");
  // value-level: the isolated statement text, measuring its indentation
  const indentation = text.length - text.replace(/^[ \t]+/, "").length;
  return { from: rangeFrom + indentation, to: rangeFrom + text.length };
}

export function stampDebugMetadata(
  objects: ParsedObject[] | undefined,
  from: number,
  to: number,
  ctx: LowerContext,
): void {
  if (!objects || objects.length === 0) return;
  const dm = buildDebugMetadata(from, to, ctx);
  for (const obj of objects) {
    if (!obj.debugMetadata) {
      obj.debugMetadata = dm;
    }
  }
}

export function statementSource(
  node: { from: number; to: number },
  ctx: LowerContext,
): SourceMetadata {
  const text = ctx.read(node.from, node.to);
  // value-level: the statement text, measuring its indentation
  const indentation = text.length - text.replace(/^[ \t]+/, "").length;
  const from = node.from + indentation;
  return {
    fileName: null,
    filePath: ctx.filePath ?? null,
    startLineNumber: ctx.lineNumber(from) + 1,
    endLineNumber: ctx.lineNumber(node.to) + 1,
    startCharacterNumber: ctx.characterNumber(from) + 1,
    endCharacterNumber: ctx.characterNumber(node.to) + 1,
  };
}

export const LUAU_BLOCK_NAMES = nodeNameSet([
  "LuauSparkleElementBlock",
  "LuauControlBlock",
  "LuauForLoop",
  "LuauWhileLoop",
  "LuauRepeatLoop",
  "LuauDoBlock",
  "LuauIfBlock",
  "LuauElseifBlock",
  "LuauElseBlock",
  "LuauConditionalAlternatorBlock",
  "LuauSequentialAlternatorBlock",
  "LuauConditionalAlternatorLineStart",
  "LuauSequentialAlternatorLineStart",
]);

export const BLOCK_NAMES = nodeNameSet([
  "LuauSparkdownInlineGluedSequentialAlternatorBlock",
  "LuauSparkdownInlineGluedConditionalAlternatorBlock",
  "FrontMatterStringBlock",
  "LuauSparkleElementBlock",
  "LuauSparkdownControlBlock",
  "LuauControlBlock",
  "LuauSparkdownForLoop",
  "LuauForLoop",
  "LuauSparkdownWhileLoop",
  "LuauWhileLoop",
  "LuauSparkdownRepeatLoop",
  "LuauRepeatLoop",
  "LuauSparkdownDoBlock",
  "LuauSparkdownExplicitDoBlock",
  "LuauSparkdownExplicitIfBlock",
  "LuauSparkdownExplicitElseifBlock",
  "LuauSparkdownExplicitElseBlock",
  "LuauSparkdownExplicitLoop",
  "LuauSparkdownExplicitRepeatLoop",
  "LuauDoBlock",
  "LuauSparkdownIfBlock",
  "LuauIfBlock",
  "LuauSparkdownElseifBlock",
  "LuauElseifBlock",
  "LuauSparkdownElseBlock",
  "LuauElseBlock",
  "LuauSparkdownChooseBlock",
  "LuauSparkdownAlternatorBlocks",
  "LuauAlternatorBlocks",
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
  "LuauSparkdownSingleLineSequentialAlternatorBlock",
  "LuauSparkdownSingleLineConditionalAlternatorBlock",
  "LuauSequentialAlternatorBlock",
  "LuauConditionalAlternatorLineStart",
  "LuauSequentialAlternatorLineStart",
]);

export const NARRATIVE_STATEMENT_NAMES = nodeNameSet([
  "LuauSparkdownInlineGluedSequentialAlternatorBlock",
  "LuauSparkdownInlineGluedConditionalAlternatorBlock",
  "LuauSparkdownInlineGluedAlternatorArm",
  "LuauSparkdownAlternatorArm",
  "LuauSparkdownReassignment",
  "LuauSparkdownVariableDefinition",
  "LuauSparkdownControlBlock",
  "LuauSparkdownBlockBody",
  "LuauSparkdownForLoop",
  "LuauSparkdownWhileLoop",
  "LuauSparkdownRepeatLoop",
  "LuauSparkdownDoBlock",
  "LuauSparkdownIfBlock",
  "LuauSparkdownElseifBlock",
  "LuauSparkdownElseBlock",
  "LuauSparkdownChooseBlock",
  "LuauSparkdownChooseThenClause",
  "LuauSparkdownAlternatorBlocks",
  "LuauSparkdownConditionalAlternatorBlock",
  "LuauSparkdownSequentialAlternatorBlock",
  "LuauSparkdownSingleLineSequentialAlternatorBlock",
  "LuauSparkdownSingleLineConditionalAlternatorBlock",
]);

export const CALLEE_END_NAMES = nodeNameSet([
  "PunctuationParenClose",
  "PunctuationBracketClose",
  "PropertyName",
  "StylingFunctionName",
  "LuauFunctionName",
  "LuauSelfKeyword",
  "LuauPropertyName",
  "LuauVariableName",
  "LuauStdLibGlobals",
  "LuauStdLibFunctions",
  "LuauStdLibConstants",
  "LuauStdLibMethods",
  "LuauTypeFunctionName",
  "LuauTypeofFunctionName",
  "LuauTypePropertyName",
]);
