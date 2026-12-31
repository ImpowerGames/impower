import { closeQuoteMessage, quotePathMessage } from "../diagnostics/compilerDiagnostics";
import { report, type Reported } from "../diagnostics/defineDiagnostics.ts";
import diagnostics from "./runOperand.diagnostics.ts";
import {
  hasLuauExtension,
  LUAU_EXTENSION,
  luauFileName,
  projectPath,
  UNREAD_LUAU_EXTENSION,
  withoutLuauExtension,
} from "../syntax/parser";

export { closeQuoteMessage, quotePathMessage };

const moduleExtensionIn = (text: string): string =>
  [LUAU_EXTENSION, UNREAD_LUAU_EXTENSION].find((extension) =>
    text.toLowerCase().endsWith(extension),
  ) ?? "";

export const endsWithLuauExtension = (text: string): boolean =>
  moduleExtensionIn(text) !== "";

const withoutLuauExtensionInAnyCase = (text: string): string =>
  text.slice(0, text.length - moduleExtensionIn(text).length);

export const runPathDisplay = (path: string): string =>
  endsWithLuauExtension(path) ? path : path + LUAU_EXTENSION;

const quoted = (items: readonly string[]): string => items.map((item) => `'${item}'`).join(", ");

const eitherOf = (items: readonly string[]): string =>
  items.length === 1 ? quoted(items) : `${quoted(items.slice(0, -1))} or ${quoted(items.slice(-1))}`;

export const unknownRunName = (name: string, matches: readonly string[]): Reported =>
  matches.length > 0
    ? report(diagnostics["unknown-run-name-with-matches"], { name, matches: eitherOf(matches) })
    : report(diagnostics["unknown-run-name"], { name });

export const unknownRunPath = (written: string, matches: readonly string[]): Reported => {
  const path = runPathDisplay(written);
  return matches.length > 0
    ? report(diagnostics["unknown-run-path-with-matches"], { path, matches: eitherOf(matches) })
    : report(diagnostics["unknown-run-path"], { path });
};

export const ambiguousRunName = (name: string, paths: readonly string[]): Reported =>
  report(diagnostics["ambiguous-run-name"], { name, paths: quoted(paths.slice(0, -1)), path_last: paths.at(-1)! });

export interface RunFix {
  title: string;
  newText: string;
}

export interface RunFixData {
  runFixes: RunFix[];
}

export const runFixesOf = (data: unknown): RunFix[] => {
  const fixes = (data as Partial<RunFixData> | undefined)?.runFixes;
  return Array.isArray(fixes)
    ? fixes.filter(
        (fix): fix is RunFix =>
          typeof fix?.title === "string" && typeof fix?.newText === "string",
      )
    : [];
};

export function relativeRunPath(
  scriptUri: string,
  fileUri: string,
  asWritten = false,
): string {
  const from = scriptUri.split("/").slice(0, -1);
  const to = fileUri.split("/");
  let shared = 0;
  while (
    shared < from.length &&
    shared < to.length - 1 &&
    from[shared] === to[shared]
  ) {
    shared += 1;
  }
  return [
    ...from.slice(shared).map(() => ".."),
    ...to.slice(shared).map((segment) => projectPath(segment, asWritten)),
  ].join("/");
}

const fileSystemUri = (uri: string, asWritten: boolean): string =>
  asWritten
    ? uri
    : uri
        .split("/")
        .map((segment) => projectPath(segment))
        .join("/");

function runPathTarget(
  scriptUri: string,
  path: string,
  asWritten: boolean,
): string {
  const script = fileSystemUri(scriptUri, asWritten);
  const scheme = script.indexOf("://");
  const rootEnd = script.indexOf("/", scheme < 0 ? 0 : scheme + 3) + 1;
  const segments = script.slice(rootEnd).split("/").slice(0, -1);
  for (const segment of path.trim().split("/")) {
    if (segment === "..") {
      segments.pop();
    } else if (segment !== "." && segment !== "") {
      segments.push(segment);
    }
  }
  return script.slice(0, rootEnd) + segments.join("/");
}

export function findRunPath(
  scriptUri: string,
  path: string,
  luauUris: Iterable<string>,
  asWritten = false,
): string | undefined {
  const target = runPathTarget(
    scriptUri,
    withoutLuauExtension(path) + LUAU_EXTENSION,
    asWritten,
  );
  return [...luauUris].find((uri) => fileSystemUri(uri, asWritten) === target);
}

export function runOperandNameSpan(text: string): [number, number] {
  const trimmed = text.trimEnd();
  const quoted = /^["']/.test(trimmed);
  const innerStart = quoted ? 1 : 0;
  const innerEnd =
    quoted && trimmed.length > 1 && trimmed.endsWith(trimmed[0]!)
      ? trimmed.length - 1
      : trimmed.length;
  const start = Math.max(innerStart, trimmed.lastIndexOf("/", innerEnd - 1) + 1);
  const dot = trimmed.indexOf(".", start);
  return [start, dot < 0 || dot > innerEnd ? innerEnd : dot];
}

export const quotedRunPath = withoutLuauExtension;

export function findRunName(
  name: string,
  luauUris: readonly string[],
  asWritten = false,
): { matches: string[]; nearMisses: string[] } {
  const stem = withoutLuauExtension(name);
  const matches = luauUris.filter((uri) => luauFileName(uri, asWritten) === stem);
  if (matches.length > 0) {
    return { matches, nearMisses: [] };
  }
  const folded = withoutLuauExtensionInAnyCase(name).toLowerCase();
  const nearMisses = new Set<string>();
  for (const uri of luauUris) {
    const fileName = luauFileName(uri, asWritten);
    if (fileName.toLowerCase() === folded) {
      nearMisses.add(fileName);
    }
  }
  return { matches, nearMisses: [...nearMisses] };
}

export interface RunPathSuggestion {
  path: string;
  file: string;
}

export function runPathNearMisses(
  path: string,
  scriptUri: string,
  luauUris: readonly string[],
  asWritten = false,
): RunPathSuggestion[] {
  const stem = withoutLuauExtensionInAnyCase(path);
  const targets = new Set(
    [stem, path].map((start) =>
      runPathTarget(scriptUri, start + LUAU_EXTENSION, asWritten).toLowerCase(),
    ),
  );
  const suggestions = new Map<string, RunPathSuggestion>();
  for (const uri of luauUris) {
    if (targets.has(fileSystemUri(uri, asWritten).toLowerCase())) {
      const respelled = respell(path, uri, asWritten);
      if (respelled !== path && !suggestions.has(respelled)) {
        const file = hasLuauExtension(respelled)
          ? respelled
          : respelled + LUAU_EXTENSION;
        suggestions.set(respelled, { path: respelled, file });
      }
    }
  }
  return [...suggestions.values()];
}

function respell(path: string, uri: string, asWritten: boolean): string {
  const segments = path.split("/");
  let first = segments.length;
  while (first > 0 && ![".", "..", ""].includes(segments[first - 1]!)) {
    first -= 1;
  }
  const count = segments.length - first;
  const fileSegments = uri
    .split("/")
    .slice(-count)
    .map((segment) => projectPath(segment, asWritten));
  if (count === 0 || fileSegments.length !== count) {
    return path;
  }
  if (!endsWithLuauExtension(segments.at(-1)!)) {
    fileSegments[fileSegments.length - 1] = quotedRunPath(fileSegments.at(-1)!);
  }
  return [...segments.slice(0, first), ...fileSegments].join("/");
}
