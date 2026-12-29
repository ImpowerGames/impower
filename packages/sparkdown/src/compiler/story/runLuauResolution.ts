import type { IFileHandler } from "../../inkjs/compiler/IFileHandler";
import { ErrorType } from "../../inkjs/compiler/Parser/ErrorType";
import { IncludedFile } from "../../inkjs/compiler/Parser/ParsedHierarchy/IncludedFile";
import type { Story } from "../../inkjs/compiler/Parser/ParsedHierarchy/Story";
import type { SourceMetadata } from "../types/Error";
import type { RunOperand } from "../documents/annotators/CompilationAnnotator";
import type { SparkdownDocumentRegistry } from "../documents/SparkdownDocumentRegistry";
import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import { publishedData } from "../diagnostics/wordedDiagnostics";
import {
  displayScriptPath,
  hasLuauExtension,
  hasUnreadLuauExtension,
  renamedLuauFile,
} from "../syntax/parser";
import type { SparkdownCompilerState } from "../types/configTypes";
import type { File, SparkProgram } from "../types/programTypes";
import {
  ambiguousRunNameMessage,
  findRunName,
  findRunPath,
  missingRunNameMessage,
  missingRunPathMessage,
  quotedRunPath,
  relativeRunPath,
  runPathNearMisses,
  type RunFix,
  type RunFixData,
} from "./runOperand";
import diagnostics from "./runOperand.diagnostics.ts";
import {
  runDeclarationText,
  runWrapperFunctionName,
  runWrapperUri,
} from "./runWrapper";
import type { StoryDiagnosticCallback } from "./storyDiagnostics";

export interface RunResolutionHost {
  readonly uriPathsAsWritten: boolean | undefined;
  readonly documents: Pick<SparkdownDocumentRegistry, "get" | "has" | "add">;
  allFiles(): Iterable<File>;
  projectLuauFilesOf(uri: string, files?: readonly string[]): string[];
}

function unreadRunReport(
  run: RunOperand,
  scriptUri: string,
  program: SparkProgram,
  host: RunResolutionHost,
): Reported | undefined {
  const asWritten = host.uriPathsAsWritten;
  const uris = new Set([...host.allFiles()].map((file) => file.uri));
  const unread = new Map(
    [...uris]
      .filter(hasUnreadLuauExtension)
      .map((uri): [renamed: string, uri: string] => [renamedLuauFile(uri), uri])
      .filter(([renamed]) => !uris.has(renamed)),
  );
  if (unread.size === 0) {
    return undefined;
  }
  const written = hasUnreadLuauExtension(run.written)
    ? renamedLuauFile(run.written)
    : run.written;
  const renamed = [...unread.keys()];
  const found = run.quote
    ? findRunPath(scriptUri, written, renamed, asWritten)
    : findRunName(
        written,
        host.projectLuauFilesOf(program.uri, renamed),
        asWritten,
      ).matches[0];
  if (found === undefined) {
    return undefined;
  }
  return report(diagnostics["unread-luau-file"], {
    file: displayScriptPath(unread.get(found)!, program.uri, asWritten),
    file_renamed: displayScriptPath(found, program.uri, asWritten)
      .split("/")
      .at(-1)!,
  });
}

function resolveRunOperand(
  run: RunOperand,
  scriptUri: string,
  program: SparkProgram,
  host: RunResolutionHost,
): { uri?: string; report?: Reported; message?: string; fixes?: RunFix[] } {
  const asWritten = host.uriPathsAsWritten;
  const resolved = (resolvedUri: string) => {
    program.scripts[resolvedUri] = host.documents.get(resolvedUri)?.version ?? -1;
    return { uri: resolvedUri };
  };
  if (run.quote) {
    const registered = [...host.allFiles()]
      .map((file) => file.uri)
      .filter((file) => hasLuauExtension(file) && host.documents.has(file))
      .sort();
    const foundUri = findRunPath(
      scriptUri,
      run.written,
      registered,
      asWritten,
    );
    if (foundUri) {
      return resolved(foundUri);
    }
    const unread = unreadRunReport(run, scriptUri, program, host);
    if (unread) {
      return { report: unread };
    }
    const spellings = runPathNearMisses(
      run.written,
      scriptUri,
      registered,
      asWritten,
    );
    return {
      message: missingRunPathMessage(
        run.written,
        spellings.map(({ file }) => file),
      ),
      fixes: spellings.map(({ path }) => ({
        title: `Change to '${path}'`,
        newText: run.quote + path + run.quote,
      })),
    };
  }
  const { matches, nearMisses } = findRunName(
    run.written,
    host.projectLuauFilesOf(program.uri),
    asWritten,
  );
  if (matches.length === 1) {
    return resolved(matches[0]!);
  }
  if (matches.length > 1) {
    return {
      message: ambiguousRunNameMessage(
        run.path,
        matches.map((matchUri) =>
          displayScriptPath(matchUri, program.uri, asWritten),
        ),
      ),
      fixes: matches.map((matchUri) => {
        const file = relativeRunPath(scriptUri, matchUri, asWritten);
        const newText = `"${hasLuauExtension(run.written) ? file : quotedRunPath(file)}"`;
        return { title: `Use ${newText}`, newText };
      }),
    };
  }
  const unread = unreadRunReport(run, scriptUri, program, host);
  if (unread) {
    return { report: unread };
  }
  return {
    message: missingRunNameMessage(run.written, nearMisses),
    fixes: nearMisses.map((name) => ({
      title: `Change to '${name}'`,
      newText: name,
    })),
  };
}

export interface ResolveRunWrapperParams {
  readonly run: RunOperand;
  readonly lineNumberOffset: number;
  readonly uri: string;
  readonly fileName: string | null;
  readonly state: SparkdownCompilerState;
  readonly program: SparkProgram;
  readonly fileHandler: IFileHandler;
  readonly host: RunResolutionHost;
  readonly onDiagnostic: StoryDiagnosticCallback;
  readonly topLevelIncludedFileObjs: IncludedFile[];
  readonly parseVirtualDocument: (virtualUri: string) => Story;
}

export function resolveRunWrapper(
  params: ResolveRunWrapperParams,
): string | undefined {
  const {
    run,
    lineNumberOffset,
    uri,
    fileName,
    state,
    program,
    fileHandler,
    host,
    onDiagnostic,
    topLevelIncludedFileObjs,
    parseVirtualDocument,
  } = params;
  const previousParentUri = state.fileResolutionState?.currentParentUri ?? uri;
  if (state.fileResolutionState) {
    state.fileResolutionState.currentParentUri = uri;
  }
  const resolution = resolveRunOperand(run, uri, program, host);
  const resolvedFilePath = resolution.uri ?? null;
  const sourceMetadata: SourceMetadata = {
    fileName,
    filePath: uri,
    startLineNumber: run.source.startLineNumber + lineNumberOffset,
    endLineNumber: run.source.endLineNumber + lineNumberOffset,
    startCharacterNumber: run.source.startCharacterNumber,
    endCharacterNumber: run.source.endCharacterNumber,
  };
  let wrapper: string | undefined;
  if (resolution.report) {
    onDiagnostic(
      resolution.report.message.value,
      ErrorType.Error,
      sourceMetadata,
      undefined,
      publishedData(undefined, resolution.report),
      resolution.report.code,
    );
  } else if (!resolvedFilePath) {
    const fixes = resolution.fixes ?? [];
    onDiagnostic(
      resolution.message!,
      ErrorType.Error,
      sourceMetadata,
      undefined,
      fixes.length > 0 ? ({ runFixes: fixes } satisfies RunFixData) : undefined,
    );
  } else if (state.fileResolutionState?.runStack?.includes(resolvedFilePath)) {
    onDiagnostic(
      `'run' cycle detected: ${[
        ...(state.fileResolutionState.runStack ?? []),
        resolvedFilePath,
      ].join(" -> ")}`,
      ErrorType.Error,
      sourceMetadata,
    );
  } else {
    wrapper = ensureRunWrapperDocument({
      resolvedFilePath,
      state,
      fileHandler,
      host,
      topLevelIncludedFileObjs,
      parseVirtualDocument,
    });
  }
  if (state.fileResolutionState) {
    state.fileResolutionState.currentParentUri = previousParentUri;
  }
  return wrapper;
}

function ensureRunWrapperDocument(params: {
  resolvedFilePath: string;
  state: SparkdownCompilerState;
  fileHandler: IFileHandler;
  host: RunResolutionHost;
  topLevelIncludedFileObjs: IncludedFile[];
  parseVirtualDocument: (virtualUri: string) => Story;
}): string {
  const {
    resolvedFilePath,
    state,
    fileHandler,
    host,
    topLevelIncludedFileObjs,
    parseVirtualDocument,
  } = params;
  const wrapperName = runWrapperFunctionName(resolvedFilePath);
  const declared = state.fileResolutionState
    ? (state.fileResolutionState.runDeclared ??= new Set())
    : undefined;
  if (!declared?.has(resolvedFilePath)) {
    declared?.add(resolvedFilePath);
    state.fileResolutionState?.runFiles?.set(wrapperName, resolvedFilePath);
    const virtualUri = runWrapperUri(resolvedFilePath, wrapperName);
    const documentText = runDeclarationText(
      wrapperName,
      fileHandler.LoadInkFileContents(resolvedFilePath),
    ).replace(/\r\n|\r/g, "\n");
    const registered = host.documents.get(virtualUri);
    if (registered?.getText() !== documentText) {
      host.documents.add({
        textDocument: {
          uri: virtualUri,
          languageId: "sparkdown",
          version: (registered?.version ?? 0) + 1,
          text: documentText,
        },
      });
    }
    if (state.fileResolutionState) {
      state.fileResolutionState.runStack ??= [];
      state.fileResolutionState.runStack.push(resolvedFilePath);
    }
    let runStory: Story;
    try {
      runStory = parseVirtualDocument(virtualUri);
    } finally {
      state.fileResolutionState?.runStack?.pop();
    }
    topLevelIncludedFileObjs.push(new IncludedFile(runStory));
  }
  return wrapperName;
}
