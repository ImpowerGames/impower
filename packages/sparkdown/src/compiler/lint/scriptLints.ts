import type { Tree } from "@lezer/common";
import type { Range } from "vscode-languageserver-textdocument";
import { isLuauFile } from "../syntax/parser";
import { FAST_TIER_ORIGIN } from "../types/diagnosticTypes";
import { DiagnosticTag, type NamedScriptData, type SparkDiagnostic } from "../types/diagnosticTypes";
import { LANGUAGE_NAME } from "../types/documentTypes";
import { reportUpstream } from "../diagnostics/defineDiagnostics.ts";
import { wordingOfReport } from "../diagnostics/wordedDiagnostics";
import { evaluatedIn, topLevelNodeCount, type PassWorkCounter } from "../diagnostics/passWork";
import type { LuauDocumentCache } from "../typecheck/bridge/luauDocumentCache";
import type { DefineReader } from "./unreadLines";
import { collectLuauLints, type LuauLint, type LuauScriptLints } from "./collectLuauLints";

export interface LintDocument {
  read(from: number, to: number): string;
  range(from: number, to: number): Range;
}

export const SCRIPT_LINTS = "scriptLints";

const kept = new WeakMap<Tree, LuauScriptLints>();

export function scriptLints(
  uri: string,
  document: Pick<LintDocument, "read">,
  tree: Tree,
  defineReader: DefineReader,
  counter?: PassWorkCounter,
  cache?: LuauDocumentCache,
): LuauScriptLints {
  const work = counter?.pass(SCRIPT_LINTS, "top-level nodes");
  let lints = kept.get(tree);
  if (lints) {
    if (work) work.reused += topLevelNodeCount(tree);
    return lints;
  }
  if (work) evaluatedIn(work, uri, topLevelNodeCount(tree));
  lints = collectLuauLints(tree, (from, to) => document.read(from, to), { luauFile: isLuauFile(uri), cache, defineReader });
  kept.set(tree, lints);
  return lints;
}

const byPlace = (a: LuauLint, b: LuauLint) => a.from - b.from || a.to - b.to;

export function lintDiagnostics(document: LintDocument, lints: readonly LuauLint[]): SparkDiagnostic[] {
  return [...lints].sort(byPlace).map((lint) => {
    const deprecated = lint.code === "DeprecatedApi";
    return {
      range: document.range(lint.from, lint.to),
      ...wordingOfReport(reportUpstream(lint.code, deprecated ? "information" : "warning", lint.message)),
      ...(deprecated ? { tags: [DiagnosticTag.Deprecated] } : {}),
      message: { kind: lint.code === "TableLiteral" ? "plaintext" : "markdown", value: lint.message },
      ...(lint.namedScript === undefined ? {} : { data: { namedScript: lint.namedScript } satisfies NamedScriptData }),
      source: LANGUAGE_NAME,
    };
  });
}

export function scriptLintDiagnostics(
  uri: string,
  document: LintDocument,
  tree: Tree,
  defineReader: DefineReader,
  counter?: PassWorkCounter,
  cache?: LuauDocumentCache,
): SparkDiagnostic[] {
  return lintDiagnostics(document, scriptLints(uri, document, tree, defineReader, counter, cache).lints).map((d) => ({ ...d, origin: FAST_TIER_ORIGIN }));
}
