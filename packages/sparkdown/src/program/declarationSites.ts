import type { DeclarationDiagnostic } from "../vm";
import type { DeclarationSource, StatementSource } from "./ChunkStore";
import { chunkOfAddress } from "./ProgramChunk";
import type { ProgramRoot } from "./ProgramRoot";
import { authoredLocation, RUN_QUERY } from "./runDocument";

export interface SourceLine {
  readonly uri: string;
  readonly line: number;
}

export interface DeclarationSite {
  readonly uri: string;
  readonly line: number;
  readonly endLine: number;
}

export const lastLineOf = (statement: StatementSource): number =>
  statement.range
    ? Math.max(statement.firstLine, statement.range.endLineNumber - 1)
    : statement.firstLine;

const declarationSiteOf = (
  source: DeclarationSource | undefined,
  globalIndex: number,
): DeclarationSite | undefined => {
  if (!source) {
    return undefined;
  }
  const metadata = source.globals[globalIndex]?.assignment.debugMetadata;
  if (!metadata) {
    return { uri: source.uri, line: source.firstLine, endLine: lastLineOf(source) };
  }
  const line = metadata.startLineNumber - 1;
  return { uri: source.uri, line, endLine: Math.max(line, metadata.endLineNumber - 1) };
};

export const locateDeclarationDiagnostic = (
  diagnostic: DeclarationDiagnostic,
  sources: ReadonlyMap<number, DeclarationSource>,
  root: ProgramRoot,
): DeclarationSite | undefined => {
  const site = declarationSiteOf(
    sources.get(chunkOfAddress(diagnostic.declaration)),
    diagnostic.global,
  );
  if (site) {
    return site;
  }
  const at = diagnostic.address === null ? undefined : root.locationOf(diagnostic.address);
  if (!at) {
    return undefined;
  }
  const { uri, startLine } = authoredLocation(at);
  return { uri, line: startLine, endLine: startLine };
};

export const raisedInRunFile = (
  { address }: DeclarationDiagnostic,
  root: ProgramRoot,
): SourceLine | undefined => {
  const at = address === null ? undefined : root.locationOf(address);
  if (!at?.uri.includes(RUN_QUERY)) {
    return undefined;
  }
  const { uri, startLine } = authoredLocation(at);
  return { uri, line: startLine };
};
