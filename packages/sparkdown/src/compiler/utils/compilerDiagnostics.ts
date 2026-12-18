import type { SourceMetadata } from "../../runtime/Error";
import type { SparkdownDocument } from "../classes/SparkdownDocument";
import type { DiagnosticOrigin } from "../types/DiagnosticOrigin";
import { DiagnosticSeverity, type SparkDiagnostic } from "../types/SparkDiagnostic";
import type { SparkProgram } from "../types/SparkProgram";
import { diagnosticMarkup } from "./diagnosticMarkup";
import { LANGUAGE_NAME } from "./languageName";
import { projectPath, projectRootUri } from "./projectMembership";

export function displayScriptPath(
  scriptUri: string,
  mainUri: string,
  asWritten = false,
): string {
  const root = projectRootUri(mainUri);
  if (root !== undefined && scriptUri.startsWith(root)) {
    return projectPath(scriptUri.slice(root.length), asWritten);
  }
  return scriptUri;
}

export function stampOrigin(
  program: SparkProgram,
  origin: DiagnosticOrigin,
): void {
  for (const diagnostics of Object.values(program.diagnostics ?? {})) {
    for (const diagnostic of diagnostics) diagnostic.origin ??= origin;
  }
}

export function lineSourceOf(
  document: SparkdownDocument | undefined,
  uri: string,
  line: number,
): SourceMetadata {
  const text =
    document?.getLineText(line).replace(/\r?\n$|\r$/, "") ?? "";
  const blank = text.trim() === "";
  return {
    filePath: uri,
    startLineNumber: line + 1,
    startCharacterNumber: blank
      ? 1
      : 1 + (text.length - text.trimStart().length),
    endLineNumber: line + 1,
    endCharacterNumber: 1 + (blank ? text.length : text.trimEnd().length),
  } as SourceMetadata;
}

export function buildDiagnostic(
  message: string,
  severity: DiagnosticSeverity,
  uri: string,
  startLine: number,
  startCharacter: number,
  endLine: number,
  endCharacter: number,
  tags?: number[],
): SparkDiagnostic | null {
  if (startCharacter < 0) {
    console.warn(
      "HIDDEN",
      message,
      severity,
      uri,
      startLine,
      startCharacter,
      endLine,
      endCharacter,
    );
    return null;
  }
  if (
    startLine > endLine ||
    (startLine === endLine && startCharacter > endCharacter)
  ) {
    console.warn(
      "HIDDEN",
      message,
      severity,
      uri,
      startLine,
      startCharacter,
      endLine,
      endCharacter,
    );
    return null;
  }
  const range = {
    start: {
      line: startLine,
      character: startCharacter,
    },
    end: {
      line: endLine,
      character: endCharacter,
    },
  };
  const relatedInformation = uri
    ? [
        {
          location: { uri, range },
          message: "",
        },
      ]
    : [];
  const source = LANGUAGE_NAME;
  const diagnostic: SparkDiagnostic = {
    range,
    severity,
    message: diagnosticMarkup(message),
    relatedInformation,
    source,
  };
  if (tags && tags.length > 0) {
    diagnostic.tags = tags;
  }
  return diagnostic;
}
