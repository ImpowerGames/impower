import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { isStatement } from "../../syntax/cstTraversal";
import { ErrorType } from "../../../inkjs/compiler/Parser/ErrorType";
import { RunCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/RunCall";
import type { SourceMetadata } from "../../types/Error";
import type { CompiledBlock, RunOperand } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import { closeQuoteMessage, quotePathMessage } from "../../diagnostics/compilerDiagnostics";
import { withoutLuauExtension } from "../../syntax/parser";
import type { LowerContext } from "../context";
import { makeSource, statementBounds, statementSource } from "../weave/debugMetadata";

export function lowerRun(
  nodeRef: SparkdownSyntaxNodeRef,
  ctx: LowerContext,
): CompiledBlock {
  const runContentNode = getDescendent("RunContent", nodeRef.node);
  const quoted = runContentNode
    ? getDescendent("RunQuotedPath", runContentNode)
    : null;
  const unquoted = runContentNode
    ? getDescendent("RunUnquotedPath", runContentNode)
    : null;
  const value = quoted ?? unquoted;
  const raw = value ? ctx.read(value.from, value.to) : "";
  // value-level: the operand's own text, measuring its trailing whitespace
  const written = quoted ? raw.slice(1, -1) : raw.trim();
  const from = value
    ? quoted
      ? value.from
      : value.from + (raw.length - raw.trimStart().length)
    : nodeRef.from;
  const to = value ? from + (quoted ? raw.length : written.length) : nodeRef.to;
  const source: SourceMetadata = makeSource(from, to, ctx);
  // value-level: normalize the extension of the isolated operand.
  const path = withoutLuauExtension(written);
  if (!path.trim()) {
    return {
      diagnostics: [
        {
          message: "Expected a file path after 'run'.",
          severity: ErrorType.Error,
          source: statementSource(nodeRef, ctx),
        },
      ],
    };
  }
  const error = (message: string): CompiledBlock => ({
    diagnostics: [{ message, severity: ErrorType.Error, source }],
  });
  // value-level: the isolated unquoted operand, whose first character opens
  if (!quoted && /^["']/.test(written)) {
    return error(closeQuoteMessage(written));
  }
  // value-level: the isolated operand, whose slash makes it a path
  if (!quoted && written.includes("/")) {
    return error(quotePathMessage(written));
  }
  const bounds = statementBounds(nodeRef.from, nodeRef.to, ctx);
  const line: SourceMetadata = makeSource(bounds.from, bounds.to, ctx);
  const run: RunOperand = {
    path,
    written,
    quote: quoted ? raw[0]! : "",
    source,
    line,
  };
  return isStatement(nodeRef.node) ? { run } : { content: [new RunCall(run)] };
}
