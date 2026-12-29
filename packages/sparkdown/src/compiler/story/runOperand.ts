import { closeQuoteMessage, quotePathMessage } from "../diagnostics/compilerDiagnostics";
import {
  hasLuauExtension,
  LUAU_EXTENSION,
  LUAU_EXTENSIONS,
  luauExtensionOf,
  luauFileName,
  projectPath,
  unshadowedLuauFiles,
  withoutLuauExtension,
} from "../syntax/parser";

export { closeQuoteMessage, quotePathMessage };

export const endsWithLuauExtension = (text: string): boolean =>
  hasLuauExtension(text.toLowerCase());

const withoutLuauExtensionInAnyCase = (text: string): string =>
  text.slice(0, text.length - luauExtensionOf(text.toLowerCase()).length);

export const runPathDisplay = (path: string): string =>
  endsWithLuauExtension(path) ? path : path + LUAU_EXTENSION;

const quotedList = (items: string[], conjunction: string): string => {
  const quoted = items.map((item) => `'${item}'`);
  return quoted.length <= 1
    ? (quoted[0] ?? "")
    : `${quoted.slice(0, -1).join(", ")} ${conjunction} ${quoted.at(-1)}`;
};

const didYouMean = (suggestions: string[]): string =>
  suggestions.length > 0 ? ` Did you mean ${quotedList(suggestions, "or")}?` : "";

export const missingRunNameMessage = (
  name: string,
  suggestions: string[] = [],
): string =>
  `Could not find a Luau file named '${name}' in the project.${didYouMean(suggestions)}`;

export const missingRunPathMessage = (
  path: string,
  suggestions: string[] = [],
): string =>
  `Could not find '${runPathDisplay(path)}' for 'run' statement.${didYouMean(suggestions)}`;

export const ambiguousRunNameMessage = (name: string, paths: string[]): string =>
  `More than one Luau file in the project is named '${name}': ${quotedList(paths, "and")}. Quote the path of the one to run.`;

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
  const files = [...luauUris];
  const extensions = hasLuauExtension(path) ? [""] : LUAU_EXTENSIONS;
  for (const extension of extensions) {
    const target = runPathTarget(scriptUri, path + extension, asWritten);
    const found = files.find((uri) => fileSystemUri(uri, asWritten) === target);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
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
  const extension = luauExtensionOf(name);
  const stem = withoutLuauExtension(name);
  const candidates = extension
    ? luauUris.filter((uri) => uri.endsWith(extension))
    : unshadowedLuauFiles(luauUris);
  const matches = candidates.filter((uri) => luauFileName(uri, asWritten) === stem);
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
    [stem, path].flatMap((start) =>
      LUAU_EXTENSIONS.map((extension) =>
        runPathTarget(scriptUri, start + extension, asWritten).toLowerCase(),
      ),
    ),
  );
  const suggestions = new Map<string, RunPathSuggestion>();
  const files = endsWithLuauExtension(path) ? luauUris : unshadowedLuauFiles(luauUris);
  for (const uri of files) {
    if (targets.has(fileSystemUri(uri, asWritten).toLowerCase())) {
      const respelled = respell(path, uri, asWritten);
      if (respelled !== path && !suggestions.has(respelled)) {
        const file = hasLuauExtension(respelled)
          ? respelled
          : respelled + luauExtensionOf(uri);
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
