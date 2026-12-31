import { libraryDeprecation } from "@impower/sparkdown/src/compiler/lower";
import {
  STDLIB_ALIAS_NAMES,
  STDLIB_CONSTANT_NAMES,
  STDLIB_SIGNATURES,
} from "@impower/sparkdown/src/program/stdlib/StdLibSignatures";
import { CompletionItemKind, CompletionItemTag, MarkupKind, type CompletionItem } from "vscode-languageserver";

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
  const deprecated = libraryDeprecation(path);
  add(segments.join("."), {
    label: name,
    labelDetails: { description },
    kind,
    ...(deprecated && { tags: [CompletionItemTag.Deprecated], documentation: { kind: MarkupKind.Markdown, value: deprecated.text } }),
  });
};

for (const path of [...STDLIB_SIGNATURES.keys(), ...STDLIB_ALIAS_NAMES]) {
  addPath(path, CompletionItemKind.Function, "function");
}
for (const path of STDLIB_CONSTANT_NAMES) addPath(path, CompletionItemKind.Constant, "constant");

const deprecatedLast = (items: CompletionItem[]) => [
  ...items.filter(({ tags }) => !tags),
  ...items.filter(({ tags }) => tags),
];

const itemsOf = (library: string) => deprecatedLast([...(libraries.get(library)?.values() ?? [])]);

export const standardLibraryGlobals = (): CompletionItem[] => itemsOf(GLOBALS);

export const standardLibraryMembers = (library: string, operator: "." | ":"): CompletionItem[] =>
  itemsOf(library).filter(({ kind }) => operator === "." || kind === CompletionItemKind.Function);
