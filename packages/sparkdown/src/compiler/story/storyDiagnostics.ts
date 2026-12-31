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
import { publishedData, publishedDataField, severityOfLevel } from "../diagnostics/wordedDiagnostics";
import type { CompiledBlock } from "../documents/annotators/CompilationAnnotator";
import type { SparkdownDocument } from "../documents/SparkdownDocument";
import unreachableDiagnostics from "../lower/lowerers/lowerDoneOrFin.diagnostics.ts";
import { isLuauDocument } from "../syntax/parser";
import type { SparkdownCompilerState } from "../types/configTypes";
import {
  DiagnosticTag,
  type DeferredStoryDiagnostic,
  type DiagnosticLevel,
  type DiagnosticOrigin,
  type Range,
  type SparkDiagnostic,
} from "../types/diagnosticTypes";
import type { SparkProgram } from "../types/programTypes";
import builtinNameDiagnostics from "../validators/script/builtinGlobalNames.diagnostics.ts";
import {
  REPORTED_WHERE_WRITTEN,
  unsupportedConstruct,
} from "./unsupportedConstructMessage";
import diagnostics from "./storyDiagnostics.diagnostics.ts";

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

const ERROR_TYPES: Readonly<Record<DiagnosticLevel, ErrorType>> = {
  error: ErrorType.Error,
  warning: ErrorType.Warning,
  information: ErrorType.Information,
  hint: ErrorType.Hint,
};

export const reportStoryDiagnostic = (
  onDiagnostic: StoryDiagnosticCallback,
  reported: Reported,
  source: SourceMetadata,
  { tags, data }: { tags?: number[]; data?: object } = {},
): void => onDiagnostic(reported.message.value, ERROR_TYPES[reported.severity], source, tags, publishedData(data, reported), reported.code);

const buildReport = (reported: Reported, uri: string, range: Range): SparkDiagnostic | null => {
  const diagnostic = buildDiagnostic(reported.message.value, severityOfLevel(reported.severity), uri, range);
  return diagnostic && { ...diagnostic, code: reported.code, ...publishedDataField(undefined, reported) };
};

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
    reportStoryDiagnostic(
      onDiagnostic,
      report(unreachableDiagnostics["unreachable-statement"]),
      {
        fileName: null,
        filePath: uri,
        startLineNumber: header + 1,
        endLineNumber: end + 1,
        startCharacterNumber: 1,
        endCharacterNumber: endText.length + 1,
      },
      { tags: [DiagnosticTag.Unnecessary] },
    );
  }
}

export function reportBuiltinGlobalCollisions(
  parsedStory: Story,
  names: ReadonlySet<string>,
  program: SparkProgram,
  uri: string,
): void {
  const seen = new Set<string>();
  const push = (reported: Reported, dm: DebugMetadata | null | undefined): void => {
    if (!dm) {
      return;
    }
    const diagUri = dm.filePath || uri;
    const line = dm.startLineNumber - 1;
    const startCharacter = dm.startCharacterNumber - 1;
    const key = `${diagUri}:${line}:${startCharacter}:${reported.code}:${JSON.stringify(reported.values)}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    const diagnostic = buildReport(reported, diagUri, {
      start: { line, character: startCharacter },
      end: { line: dm.endLineNumber - 1, character: dm.endCharacterNumber - 1 },
    });
    if (diagnostic) {
      program.diagnostics ??= {};
      program.diagnostics[diagUri] ??= [];
      program.diagnostics[diagUri].push(diagnostic);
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
      report(diagnostics[warning ? "divert-by-builtin-global" : "divert-to-builtin-global"], { name }),
      target?.debugMetadata ?? divert.debugMetadata,
    );
  }
}

function buildDeferredEntry(
  reported: Reported,
  source: SourceMetadata,
  fallbackUri: string,
  origin: DiagnosticOrigin,
  suppressIfErrorInLines?: DeferredStoryDiagnostic["suppressIfErrorInLines"],
  suppressIfErrorMeets = false,
): DeferredStoryDiagnostic | undefined {
  const diagUri = source.filePath || fallbackUri;
  const diagnostic = buildReport(reported, diagUri, {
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
  const level = failed ? "error" : "warning";
  const origin = failed ? "declaration-errors" : "declaration-warnings";
  const raised = { raised: message };
  const entries = [
    buildDeferredEntry(
      report(diagnostics[`${level}-in-${startingValue ? "starting-value" : "statement"}`], raised),
      range ? sourceOfRange(range) : lineSource(site?.uri ?? uri, site?.line ?? 0),
      uri,
      origin,
      undefined,
      failed,
    ),
    raisedAt &&
      buildDeferredEntry(
        report(diagnostics[`${level}-on-line`], raised),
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
    const reported = unsupportedConstruct(unsupported.construct);
    const entry = buildDeferredEntry(
      reported,
      lineSource(unsupported.uri, unsupported.line),
      uri,
      "unsupported-construct",
      REPORTED_WHERE_WRITTEN.has(unsupported.construct)
        ? { startLine: 0, endLine: Infinity }
        : {
            startLine: unsupported.line,
            endLine: unsupported.line,
            matchCode: reported.code,
          },
    );
    if (entry) {
      entry.diagnostic.construct = unsupported.construct;
      deferred.push(entry);
    }
  }
  for (const declarationReport of declarationReports) {
    deferred.push(...declarationEntries(declarationReport, uri, lineSource));
  }
  if (compileThrew) {
    const site = thrown instanceof StatementFailure ? thrown : undefined;
    const cause = site ? site.error : thrown;
    const thrownText = cause instanceof Error ? cause.message : String(cause);
    const entry = buildDeferredEntry(
      report(diagnostics[site ? "stopped-compile-at-statement" : "stopped-compile"], { thrown: thrownText }),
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
