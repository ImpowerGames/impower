import { ErrorType } from "../../inkjs/compiler/Parser/ErrorType";
import { Divert } from "../../inkjs/compiler/Parser/ParsedHierarchy/Divert/Divert";
import { FlowBase } from "../../inkjs/compiler/Parser/ParsedHierarchy/Flow/FlowBase";
import { Knot } from "../../inkjs/compiler/Parser/ParsedHierarchy/Knot";
import type { Story } from "../../inkjs/compiler/Parser/ParsedHierarchy/Story";
import type {
  DeclarationReport,
  UnsupportedConstructSite,
} from "../../program/ChunkStore";
import { StatementFailure } from "../../program/ProgramEmitter";
import type { DebugMetadata } from "../diagnostics/DebugMetadata";
import type { SourceMetadata } from "../types/Error";
import type { SourceLocation } from "../types/programAddress";
import { buildDiagnostic } from "../diagnostics/compilerDiagnostics";
import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import { severityOf } from "../diagnostics/loweringDiagnostics";
import { publishedDataField, wordingOfReport } from "../diagnostics/wordedDiagnostics";
import type { CompiledBlock } from "../documents/annotators/CompilationAnnotator";
import type { SparkdownDocument } from "../documents/SparkdownDocument";
import { UNREACHABLE_STATEMENT_MESSAGE } from "../lower/lowerers/lowerDoneOrFin";
import { isLuauDocument } from "../syntax/parser";
import type { SparkdownCompilerState } from "../types/configTypes";
import {
  DiagnosticSeverity,
  DiagnosticTag,
  type DeferredStoryDiagnostic,
  type DiagnosticOrigin,
  type PlainText,
} from "../types/diagnosticTypes";
import type { SparkProgram } from "../types/programTypes";
import builtinNameDiagnostics from "../validators/script/builtinGlobalNames.diagnostics.ts";
import {
  REPORTED_WHERE_WRITTEN,
  unsupportedConstructMessage,
} from "./unsupportedConstructMessage";

export type StoryDiagnosticCallback = (
  message: string,
  type: ErrorType,
  source: SourceMetadata | null,
  tags?: number[],
  data?: unknown,
  code?: string,
) => void;

export function makeDiagnosticHandler(
  uri: string,
  program: SparkProgram,
): StoryDiagnosticCallback {
  return (message, type, source, tags, data, code) => {
    const severity = severityOf(type);
    const diagUri = source?.filePath || uri;
    const startLine = source ? source.startLineNumber - 1 : 0;
    const startCharacter = source ? source.startCharacterNumber - 1 : 0;
    const endLine = source ? source.endLineNumber - 1 : 0;
    const endCharacter = source ? source.endCharacterNumber - 1 : 0;
    const docDiagnostic = buildDiagnostic(
      message,
      severity,
      diagUri,
      {
        start: { line: startLine, character: startCharacter },
        end: { line: endLine, character: endCharacter },
      },
      tags,
    );
    if (!docDiagnostic) {
      return;
    }
    if (code !== undefined) {
      docDiagnostic.code = code;
    }
    if (data !== undefined) {
      docDiagnostic.data = data;
    }
    program.diagnostics ??= {};
    program.diagnostics[diagUri] ??= [];
    program.diagnostics[diagUri].push(docDiagnostic);
    if (docDiagnostic.relatedInformation) {
      for (const info of docDiagnostic.relatedInformation) {
        const relatedUri = info.location.uri;
        if (relatedUri && relatedUri !== diagUri) {
          program.diagnostics[relatedUri] ??= [];
          program.diagnostics[relatedUri].push(docDiagnostic);
        }
      }
    }
  };
}

export function recordSparkleDeclarations(
  sparkle: NonNullable<CompiledBlock["sparkle"]>,
  uri: string,
  state: SparkdownCompilerState,
): boolean {
  const declaredIn = (state.sparkleDeclaredIn ??= new Map());
  let collides = false;
  for (const kind of ["layouts", "components"] as const) {
    for (const name of Object.keys(sparkle[kind] ?? {})) {
      const key = `${kind}:${name}`;
      const first = declaredIn.get(key);
      if (first === undefined) declaredIn.set(key, uri);
      else if (first !== uri) collides = true;
    }
  }
  return collides;
}

export function reportUnreachableBranches(
  unreached: readonly FlowBase[],
  getDocument: (uri: string) => SparkdownDocument | undefined,
  flowEndsOf: (uri: string) => [headerLine: number, endLine: number][],
  onDiagnostic: StoryDiagnosticCallback,
): void {
  const endsByUri = new Map<string, Map<number, number>>();
  for (const branch of unreached) {
    const metadata = branch.identifier?.debugMetadata;
    const uri = metadata?.filePath;
    const doc = uri ? getDocument(uri) : undefined;
    if (!metadata || !uri || !doc) {
      continue;
    }
    const header = metadata.startLineNumber - 1;
    if (!/^\s*branch\b/.test(doc.getLineText(header) ?? "")) {
      continue;
    }
    let ends = endsByUri.get(uri);
    if (!ends) {
      ends = new Map(flowEndsOf(uri));
      endsByUri.set(uri, ends);
    }
    const end = ends.get(header);
    if (end === undefined) {
      continue;
    }
    const endText = (doc.getLineText(end) ?? "").trimEnd();
    onDiagnostic(
      UNREACHABLE_STATEMENT_MESSAGE,
      ErrorType.Hint,
      {
        fileName: null,
        filePath: uri,
        startLineNumber: header + 1,
        endLineNumber: end + 1,
        startCharacterNumber: 1,
        endCharacterNumber: endText.length + 1,
      },
      [DiagnosticTag.Unnecessary],
    );
  }
}

const reportedParts = (reported: Reported) => ({ ...wordingOfReport(reported), ...publishedDataField(undefined, reported) });

export function reportBuiltinGlobalCollisions(
  parsedStory: Story,
  names: ReadonlySet<string>,
  program: SparkProgram,
  uri: string,
): void {
  const reported = new Set<string>();
  const push = (
    worded: Reported | PlainText,
    dm: DebugMetadata | null | undefined,
    unconvertedSeverity: DiagnosticSeverity = DiagnosticSeverity.Error,
  ): void => {
    if (!dm) {
      return;
    }
    const diagUri = dm.filePath || uri;
    const line = dm.startLineNumber - 1;
    const startCharacter = dm.startCharacterNumber - 1;
    const { message, severity, ...published } =
      typeof worded === "string" ? { message: worded, severity: unconvertedSeverity } : { ...reportedParts(worded), message: worded.message.value };
    const key = `${diagUri}:${line}:${startCharacter}:${message}`;
    if (reported.has(key)) {
      return;
    }
    reported.add(key);
    const diagnostic = buildDiagnostic(message, severity, diagUri, {
      start: { line, character: startCharacter },
      end: { line: dm.endLineNumber - 1, character: dm.endCharacterNumber - 1 },
    });
    if (diagnostic) {
      program.diagnostics ??= {};
      program.diagnostics[diagUri] ??= [];
      program.diagnostics[diagUri].push({ ...diagnostic, ...published });
    }
  };
  for (const child of parsedStory.content ?? []) {
    const script = child.debugMetadata?.filePath || uri;
    if (
      child instanceof FlowBase &&
      (child.isFunction || !(child instanceof Knot)) &&
      isLuauDocument(script)
    ) {
      const name = child.identifier?.name;
      if (name && names.has(name)) {
        push(
          report(builtinNameDiagnostics["builtin-global-name"], { name }),
          child.identifier?.debugMetadata,
        );
      }
    }
  }
  for (const { name, divert, warning } of parsedStory.builtinGlobalDiverts) {
    const target = divert instanceof Divert ? divert.pathIdentifiers?.[0] : null;
    push(
      warning
        ? `\`${name}\` is a builtin global; unless the \`${name}\` this divert reads holds a divert target when it runs, the divert binds to the builtin and cannot reach a scene, branch, or label named \`${name}\``
        : `\`${name}\` is a builtin global, so this divert binds to it and cannot reach a scene, branch, or label named \`${name}\``,
      target?.debugMetadata ?? divert.debugMetadata,
      warning ? DiagnosticSeverity.Warning : DiagnosticSeverity.Error,
    );
  }
}

function buildDeferredEntry(
  message: string,
  type: ErrorType,
  source: SourceMetadata,
  fallbackUri: string,
  origin: DiagnosticOrigin,
  suppressIfErrorInLines?: DeferredStoryDiagnostic["suppressIfErrorInLines"],
  suppressIfErrorMeets = false,
): DeferredStoryDiagnostic | undefined {
  const diagUri = source.filePath || fallbackUri;
  const diagnostic = buildDiagnostic(message, severityOf(type), diagUri, {
    start: {
      line: source.startLineNumber - 1,
      character: source.startCharacterNumber - 1,
    },
    end: {
      line: source.endLineNumber - 1,
      character: source.endCharacterNumber - 1,
    },
  });
  if (!diagnostic) {
    return undefined;
  }
  diagnostic.origin = origin;
  return {
    uri: diagUri,
    diagnostic,
    ...(suppressIfErrorInLines ? { suppressIfErrorInLines } : {}),
    ...(suppressIfErrorMeets ? { suppressIfErrorMeets } : {}),
  };
}

const sourceOfRange = (range: SourceLocation): SourceMetadata => ({
  fileName: null,
  filePath: range.uri,
  startLineNumber: range.startLine + 1,
  startCharacterNumber: range.startColumn + 1,
  endLineNumber: range.endLine + 1,
  endCharacterNumber: range.endColumn + 1,
});

function declarationEntries(
  { severity, message, startingValue, site, range, raisedAt }: DeclarationReport,
  uri: string,
  lineSource: (uri: string, line: number) => SourceMetadata,
): DeferredStoryDiagnostic[] {
  const failed = severity === "error";
  const type = failed ? ErrorType.Error : ErrorType.Warning;
  const origin = failed ? "declaration-errors" : "declaration-warnings";
  const raised = `raised ${failed ? "an error" : "a warning"} when it ran: ${message}`;
  const entries = [
    buildDeferredEntry(
      `This ${startingValue ? "starting value" : "statement"} ${raised}`,
      type,
      range ? sourceOfRange(range) : lineSource(site?.uri ?? uri, site?.line ?? 0),
      uri,
      origin,
      undefined,
      failed,
    ),
    raisedAt &&
      buildDeferredEntry(
        `This line ${raised}`,
        type,
        lineSource(raisedAt.uri, raisedAt.line),
        uri,
        origin,
        { startLine: 0, endLine: Infinity },
      ),
  ];
  return entries.filter((entry) => entry !== undefined);
}

export function buildDeferredStoryDiagnostics(params: {
  uri: string;
  unsupported?: UnsupportedConstructSite;
  declarationReports: readonly DeclarationReport[];
  compileThrew: boolean;
  thrown: unknown;
  lineSource: (uri: string, line: number) => SourceMetadata;
}): DeferredStoryDiagnostic[] {
  const { uri, unsupported, declarationReports, compileThrew, thrown, lineSource } =
    params;
  const deferred: DeferredStoryDiagnostic[] = [];
  if (unsupported) {
    const message = unsupportedConstructMessage(unsupported.construct);
    const entry = buildDeferredEntry(
      message,
      ErrorType.Error,
      lineSource(unsupported.uri, unsupported.line),
      uri,
      "unsupported-construct",
      REPORTED_WHERE_WRITTEN.has(unsupported.construct)
        ? { startLine: 0, endLine: Infinity }
        : {
            startLine: unsupported.line,
            endLine: unsupported.line,
            matchMessage: message,
          },
    );
    if (entry) {
      entry.diagnostic.construct = unsupported.construct;
      deferred.push(entry);
    }
  }
  for (const report of declarationReports) {
    deferred.push(...declarationEntries(report, uri, lineSource));
  }
  if (compileThrew) {
    const site = thrown instanceof StatementFailure ? thrown : undefined;
    const cause = site ? site.error : thrown;
    const detail = cause instanceof Error ? cause.message : String(cause);
    const entry = buildDeferredEntry(
      `The compile stopped ${site ? "at this statement" : "in this script"}, so no program was made: ${detail}`,
      ErrorType.Error,
      lineSource(site?.uri ?? uri, site?.line ?? 0),
      uri,
      "compile-throw",
      site ? { startLine: site.line, endLine: site.endLine } : undefined,
    );
    if (entry) {
      deferred.push(entry);
    }
  }
  return deferred;
}
