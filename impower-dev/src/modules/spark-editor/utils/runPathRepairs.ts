import { findRunPath, relativeRunPath } from "@impower/sparkdown/src/compiler/story";
import { hasLuauExtension, LUAU_EXTENSION, sharedSparkdownParser } from "@impower/sparkdown/src/compiler/syntax";

const PROJECT_ROOT = "file://project/";

const uriOf = (path: string) => PROJECT_ROOT + path;

export type RunPathRepairer = (path: string, text: string) => string;

export const runPathRepairer = (paths: readonly string[], finalPathOf: (path: string) => string): RunPathRepairer => {
  const luauFiles = paths.filter(hasLuauExtension);
  const before = luauFiles.map(uriOf);
  const after = luauFiles.map((file) => uriOf(finalPathOf(file)));
  const finalUris = new Map(before.map((uri, i) => [uri, after[i]!]));

  return (path, text) => {
    const oldScript = uriOf(path);
    const newScript = uriOf(finalPathOf(path));

    const repaired = (written: string): string => {
      const extension = written.endsWith(LUAU_EXTENSION) ? LUAU_EXTENSION : "";
      const file = extension ? written : written + LUAU_EXTENSION;
      const named = findRunPath(oldScript, file, before, true);
      const target = named && finalUris.get(named);
      if (!target || findRunPath(newScript, file, after, true) === target) {
        return written;
      }
      const lead = /^\s*(?:\.\/)?/.exec(written)![0];
      return lead + relativeRunPath(newScript, target, true).slice(0, -LUAU_EXTENSION.length) + extension;
    };

    const edits: { from: number; to: number; path: string }[] = [];
    const cursor = sharedSparkdownParser(oldScript).parse(text).cursor();
    do {
      if (cursor.name === "RunQuotedPath") {
        const from = cursor.from + 1;
        const to = cursor.to - 1;
        const written = text.slice(from, to);
        const next = repaired(written);
        if (next !== written && !next.includes(text[cursor.from]!)) {
          edits.push({ from, to, path: next });
        }
      }
    } while (cursor.next());
    return edits.reduceRight((result, edit) => result.slice(0, edit.from) + edit.path + result.slice(edit.to), text);
  };
};
