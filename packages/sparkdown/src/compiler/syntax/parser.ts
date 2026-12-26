import { TextmateGrammarParser } from "@impower/textmate-grammar-tree/src/tree/classes/TextmateGrammarParser";
import { GrammarRegistry } from "@impower/textmate-grammar-tree/src/grammar/classes/GrammarRegistry";
import LUAU_FILE_GRAMMAR_DEFINITION from "../../../language/sparkdown-luau.language-grammar.json";
import GRAMMAR_DEFINITION from "../../../language/sparkdown.language-grammar.json";
import SPARKDOWN_LUAU_CONFIG from "../../../language/sparkdown-luau.language-config.json";
import SPARKDOWN_CONFIG from "../../../language/sparkdown.language-config.json";
import SPARKDOWN_LUAU_SNIPPETS from "../../../language/sparkdown-luau.language-snippets.json";
import SPARKDOWN_SNIPPETS from "../../../language/sparkdown.language-snippets.json";
import { RUN_QUERY } from "../../program/runDocument";

export const LUAU_EXTENSION = ".luau";

export const RUN_WRAPPER_SUFFIX = "\nend\n";

export const hasLuauExtension = (uri: string): boolean =>
  uri.endsWith(LUAU_EXTENSION);

export function projectRootUri(entryUri: string): string | undefined {
  const at = entryUri.lastIndexOf("/");
  if (at < 0) {
    return undefined;
  }
  return entryUri.slice(0, at + 1);
}

export const projectPath = (relative: string, asWritten = false): string => {
  if (asWritten) {
    return relative;
  }
  try {
    return decodeURIComponent(relative);
  } catch {
    return relative;
  }
};

export const luauFileName = (uri: string, asWritten = false): string => {
  const file = projectPath(uri.slice(uri.lastIndexOf("/") + 1), asWritten);
  const dot = file.indexOf(".");
  return dot < 0 ? file : file.slice(0, dot);
};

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

export function runWrapperName(uri: string): string | undefined {
  const at = uri.indexOf(RUN_QUERY);
  if (at < 0) return undefined;
  return uri.slice(at + RUN_QUERY.length);
}

export function isLuauFile(uri: string): boolean {
  const path = uri.split(/[?#]/, 1)[0]!;
  return path.endsWith(LUAU_EXTENSION) && !uri.includes(RUN_QUERY);
}

export function isLuauDocument(uri: string): boolean {
  return isLuauFile(uri) || runWrapperName(uri) !== undefined;
}

export function documentTag(filePath: string | undefined | null): string {
  if (!filePath) {
    return "";
  }
  let tag = "";
  for (const ch of filePath) {
    if (/[A-Za-z0-9]/.test(ch)) {
      tag += ch;
    } else {
      const code = ch.codePointAt(0)!;
      tag +=
        code <= 0xff
          ? `_${code.toString(16).padStart(2, "0")}`
          : `_u${code.toString(16).padStart(6, "0")}`;
    }
  }
  return `${tag}__`;
}

export function createSparkdownParser(uri?: string): TextmateGrammarParser {
  const parser = new TextmateGrammarParser(sparkdownGrammarFor(uri));
  parser.lookaheadStart = (input, pos) =>
    lookaheadContextStart(input.read(0, pos), pos);
  return parser;
}

const sharedParsers = new WeakMap<object, WeakRef<TextmateGrammarParser>>();

export function sharedSparkdownParser(uri?: string): TextmateGrammarParser {
  const grammar = sparkdownGrammarFor(uri);
  let parser = sharedParsers.get(grammar)?.deref();
  if (!parser) {
    parser = createSparkdownParser(uri);
    sharedParsers.set(grammar, new WeakRef(parser));
  }
  return parser;
}

export function lookaheadContextStart(text: string, pos: number): number {
  const comments = longComments(text, pos);
  const runningInto = (lineFrom: number) =>
    comments.findLast((c) => c.from < lineFrom && c.to > lineFrom);
  let start = lineStart(text, pos);
  for (;;) {
    const comment = runningInto(start);
    if (comment) {
      start = lineStart(text, comment.from);
      if (!skippable(text.slice(start, comment.from)) && !runningInto(start)) {
        return start;
      }
      continue;
    }
    if (start === 0) return 0;
    const prev = lineStart(text, start - 1);
    if (!skippable(text.slice(prev, start)) && !runningInto(prev)) {
      return prev;
    }
    start = prev;
  }
}

function lineStart(text: string, pos: number): number {
  return pos <= 0 ? 0 : text.lastIndexOf("\n", pos - 1) + 1;
}

function skippable(line: string): boolean {
  const trimmed = line.trim();
  return trimmed === "" || trimmed.startsWith("--");
}

function longComments(text: string, pos: number): { from: number; to: number }[] {
  const comments: { from: number; to: number }[] = [];
  const opener = /--\[(=*)\[/g;
  for (let match = opener.exec(text); match && match.index < pos; match = opener.exec(text)) {
    const close = `]${match[1]}]`;
    const at = text.indexOf(close, match.index + match[0].length);
    if (at < 0 || at + close.length > pos) {
      comments.push({ from: match.index, to: Number.POSITIVE_INFINITY });
      break;
    }
    comments.push({ from: match.index, to: at + close.length });
  }
  return comments;
}

let _luauFileGrammarRegistry: GrammarRegistry | undefined;

function getLuauFileGrammarRegistry(): GrammarRegistry {
  _luauFileGrammarRegistry ??= new GrammarRegistry(
    [GRAMMAR_DEFINITION, LUAU_FILE_GRAMMAR_DEFINITION],
    LUAU_FILE_GRAMMAR_DEFINITION.scopeName,
  );
  return _luauFileGrammarRegistry;
}

export function sparkdownGrammarFor(uri: string | undefined): typeof GRAMMAR_DEFINITION | GrammarRegistry {
  return uri !== undefined && isLuauFile(uri) ? getLuauFileGrammarRegistry() : GRAMMAR_DEFINITION;
}

export const SPARKDOWN_LANGUAGE = "sparkdown";

export const SPARKDOWN_LUAU_LANGUAGE = "sparkdown-luau";

export const SPARKDOWN_LANGUAGE_CONFIGS = {
  [SPARKDOWN_LANGUAGE]: SPARKDOWN_CONFIG,
  [SPARKDOWN_LUAU_LANGUAGE]: SPARKDOWN_LUAU_CONFIG,
};

export const SPARKDOWN_LANGUAGE_SNIPPETS: Readonly<
  Record<string, Readonly<Record<string, unknown>>>
> = {
  [SPARKDOWN_LANGUAGE]: SPARKDOWN_SNIPPETS,
  [SPARKDOWN_LUAU_LANGUAGE]: SPARKDOWN_LUAU_SNIPPETS,
};

export const SPARKDOWN_EMBEDDED_LANGUAGES: Readonly<Record<string, string>> = {
  "meta.embedded.block.luau": SPARKDOWN_LUAU_LANGUAGE,
  "meta.embedded.line.luau": SPARKDOWN_LUAU_LANGUAGE,
};

export function sparkdownLanguageFor(uri: string | undefined): string {
  return uri !== undefined && isLuauFile(uri)
    ? SPARKDOWN_LUAU_LANGUAGE
    : SPARKDOWN_LANGUAGE;
}
