import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { isStatement } from "../../syntax/cstTraversal";
import { RunCall } from "../../../inkjs/compiler/Parser/ParsedHierarchy/RunCall";
import type { SourceMetadata } from "../../types/Error";
import type { CompiledBlock, RunOperand } from "../types";
import type { SparkdownSyntaxNodeRef } from "../../types/documentTypes";
import { withoutLuauExtension } from "../../syntax/parser";
import type { LowerContext } from "../context";
import { makeSource, statementBounds, statementSource } from "../weave/debugMetadata";
import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import diagnostics from "./lowerRun.diagnostics.ts";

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
          report: report(diagnostics["empty-run"]),
          source: statementSource(nodeRef, ctx),
        },
      ],
    };
  }
  const error = (reported: Reported): CompiledBlock => ({ diagnostics: [{ report: reported, source }] });
  // value-level: the isolated unquoted operand, whose first character opens
  if (!quoted && /^["']/.test(written)) {
    return error(report(diagnostics["unclosed-run-quote"], { path: written, quote: written[0]! }));
  }
  // value-level: the isolated operand, whose slash makes it a path
  if (!quoted && written.includes("/")) {
    return error(report(diagnostics["unquoted-run-path"], { path: written }));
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
