import {
  STDLIB_ALIAS_NAMES,
  STDLIB_CONSTANT_NAMES,
  STDLIB_SIGNATURES,
  lookupStdLibDeprecation,
} from "@impower/sparkdown/src/program/stdlib/StdLibSignatures";
import { CompletionItemKind, CompletionItemTag, type CompletionItem } from "vscode-languageserver";

const GLOBALS = "";

const INTERNAL_NAME = /^__/;

const libraries = new Map<string, Map<string, CompletionItem>>();

const add = (library: string, item: CompletionItem) => {
  const members = libraries.get(library) ?? new Map<string, CompletionItem>();
  libraries.set(library, members);
  if (!members.has(item.label)) members.set(item.label, item);
};

const addPath = (path: string, kind: CompletionItemKind, description: string) => {
  const segments = path.split(".");
  const name = segments.pop()!;
  if (INTERNAL_NAME.test(name)) return;
  segments.forEach((library, index) =>
    add(segments.slice(0, index).join("."), {
      label: library,
      labelDetails: { description: "library" },
      kind: CompletionItemKind.Module,
    }),
  );
  const deprecated = lookupStdLibDeprecation(path);
  add(segments.join("."), {
    label: name,
    labelDetails: { description },
    kind,
    ...(deprecated && { tags: [CompletionItemTag.Deprecated], documentation: deprecated }),
  });
};

for (const path of [...STDLIB_SIGNATURES.keys(), ...STDLIB_ALIAS_NAMES]) {
  addPath(path, CompletionItemKind.Function, "function");
}
for (const path of STDLIB_CONSTANT_NAMES) addPath(path, CompletionItemKind.Constant, "constant");

export const standardLibraryGlobals = (): CompletionItem[] => [...libraries.get(GLOBALS)!.values()];

export const standardLibraryMembers = (library: string, operator: "." | ":"): CompletionItem[] =>
  [...(libraries.get(library)?.values() ?? [])].filter(
    ({ kind }) => operator === "." || kind === CompletionItemKind.Function,
  );
