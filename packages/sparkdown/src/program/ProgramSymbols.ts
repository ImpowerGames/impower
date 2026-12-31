import { deepFreeze, type CompiledDirective, type CompiledTag } from "../display/storyParts";
import { byteStringText, isAscii } from "./luauBytes";
import type { ProgramTable, ProgramTableSnapshot } from "./ProgramTable";

export const SymbolKind = {
  Scene: 1,
  Branch: 2,
  Function: 3,
  Label: 4,
  Alternator: 5,
  Choice: 6,
} as const;

export type SymbolKindValue = (typeof SymbolKind)[keyof typeof SymbolKind];

export const UNDEFINED_KIND = -1;

export type SequenceKind = SymbolKindValue | typeof UNDEFINED_KIND;

export { START_FLOW_NAME } from "../compiler/types/programAddress";

export const ANONYMOUS_FUNCTION_LABEL = "<anonymous>";

export const VARARGS_LOCAL_NAME = "__varargs$";

export const NUMBERED_SYNTHETIC_NAME = /^__synth\$[^$]*\$\d+$/;

export const NUMBERED_SYNTHETIC_NAMES = /__synth\$[^$\s]*\$\d+/g;

const GENERATED_LABEL_PART = /^__[A-Za-z]\w*\$/;

const FIELD_NAMED_PART = /^(__[A-Za-z]\w*\$[\w$]*)=(\w+)$/;

export const fieldNamedPart = (
  generated: string,
  field: string | null,
): string => {
  const named = `${generated}=${field}`;
  return field && FIELD_NAMED_PART.test(named) ? named : generated;
};

export const identifyingLabel = (label: string): string =>
  label
    .split(".")
    .map((part) => FIELD_NAMED_PART.exec(part)?.[1] ?? part)
    .join(".");

export const readableVariableName = (name: string): string =>
  name === VARARGS_LOCAL_NAME ? "..." : name;

export const readableSymbolLabel = (label: string): string =>
  label
    .split(".")
    .map(
      (part) =>
        FIELD_NAMED_PART.exec(part)?.[2] ??
        (GENERATED_LABEL_PART.test(part) ? ANONYMOUS_FUNCTION_LABEL : part),
    )
    .join(".");

export const isGeneratedLabel = (label: string): boolean =>
  label
    .split(".")
    .some(
      (part) =>
        part === ANONYMOUS_FUNCTION_LABEL || GENERATED_LABEL_PART.test(part),
    );

export const internSymbol = (
  table: ProgramTable,
  name: string,
  counted = true,
): number => {
  let id = table.symbolIds.get(name);
  if (id === undefined) {
    id = table.symbols.length;
    table.symbols.push(name);
    table.symbolIds.set(name, id);
    table.countIds.push(counted ? table.counted++ : -1);
  }
  return id;
};

export const parentScene = (
  flow: { readonly name: string; readonly kind: SequenceKind },
  symbolNamed: (name: string) => number | undefined,
  flowKind: (symbol: number) => SequenceKind | undefined,
): number => {
  const dot = flow.kind === SymbolKind.Branch ? flow.name.lastIndexOf(".") : -1;
  const scene = dot < 0 ? undefined : symbolNamed(flow.name.slice(0, dot));
  return scene !== undefined && flowKind(scene) === SymbolKind.Scene ? scene : -1;
};

export const snapshotTable = (table: ProgramTable): ProgramTableSnapshot => ({
  ...table,
  extent: {
    strings: table.strings.length,
    numbers: table.numbers.length,
    symbols: table.symbols.length,
    tags: table.tags.length,
    directives: table.directives.length,
  },
});

export const countIdOf = (table: ProgramTable, id: number): number =>
  table.countIds[id] ?? -1;

const ANONYMOUS = "\u0000";

export const anonymousSymbol = (table: ProgramTable): number => {
  const id = table.symbols.length;
  const entry = `${ANONYMOUS}${id}`;
  table.symbols.push(entry);
  table.symbolIds.set(entry, id);
  table.countIds.push(table.counted++);
  return id;
};

export const isAnonymousSymbol = (table: ProgramTable, id: number): boolean =>
  table.symbols[id]?.startsWith(ANONYMOUS) ?? false;

export const renumberAnonymousSymbols = (table: ProgramTable): void => {
  table.symbols.forEach((entry, id) => {
    const renamed = `${ANONYMOUS}${id}`;
    if (entry.startsWith(ANONYMOUS) && entry !== renamed) {
      table.symbolIds.delete(entry);
      table.symbols[id] = renamed;
      table.symbolIds.set(renamed, id);
    }
  });
};

export const internString = (table: ProgramTable, text: string): number => {
  let id = table.stringIds.get(text);
  if (id === undefined) {
    id = table.strings.length;
    table.strings.push(text);
    table.stringIds.set(text, id);
  }
  return id;
};

export const internTag = (table: ProgramTable, tag: CompiledTag): number => {
  const key = JSON.stringify(tag);
  let id = table.tagIds.get(key);
  if (id === undefined) {
    id = table.tags.length;
    table.tags.push(deepFreeze(tag));
    table.tagIds.set(key, id);
  }
  return id;
};

export const internDirective = (table: ProgramTable, directive: CompiledDirective): number => {
  const key = JSON.stringify(directive);
  let id = table.directiveIds.get(key);
  if (id === undefined) {
    id = table.directives.length;
    table.directives.push(deepFreeze(directive));
    table.directiveIds.set(key, id);
  }
  return id;
};

export const internBytes = (table: ProgramTable, bytes: Uint8Array): number => {
  const text = byteStringText(bytes);
  if (isAscii(bytes)) {
    return internString(table, text);
  }
  let id = table.byteStringIds.get(text);
  if (id === undefined) {
    id = table.strings.length;
    table.strings.push(text);
    table.byteStrings.set(id, bytes);
    table.byteStringIds.set(text, id);
  }
  return id;
};

export const internNumber = (table: ProgramTable, value: number): number => {
  if (Object.is(value, -0)) {
    let zero = table.numbers.findIndex((n) => Object.is(n, -0));
    if (zero < 0) {
      zero = table.numbers.length;
      table.numbers.push(value);
    }
    return zero;
  }
  let id = table.numberIds.get(value);
  if (id === undefined) {
    id = table.numbers.length;
    table.numbers.push(value);
    table.numberIds.set(value, id);
  }
  return id;
};
