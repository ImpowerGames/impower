import type { SynthFieldSource, SynthFieldSources } from "@impower/sparkdown/src/compiler/utils/synthFieldSources";
import type { Range } from "@impower/sparkdown/src/compiler/types/SparkDiagnostic";
import { useEffect, useRef } from "preact/hooks";

export function sourceOf(fields: SynthFieldSources | undefined, path: string): SynthFieldSource | undefined {
  const parts = path.split(".");
  for (let i = 1; i < parts.length; i++) {
    const parent = fields?.[parts.slice(0, i).join(".")];
    if (parent?.kind === "expression") return parent;
  }
  return fields?.[path];
}

export const calculatedNote = (source: SynthFieldSource) =>
  `Calculated on line ${source.range.start.line + 1}. Edit it in the script.`;

const atOrBefore = (a: { line: number; character: number }, b: { line: number; character: number }) =>
  a.line < b.line || (a.line === b.line && a.character <= b.character);

export function recordAt(
  fields: SynthFieldSources | undefined,
  path: string,
  line: number | undefined,
  character?: number,
): number | undefined {
  if (line == null || !fields) return undefined;
  const caret = character == null ? undefined : { line, character };
  const list = fields[path]?.range;
  if (caret && list && !(atOrBefore(list.start, caret) && atOrBefore(caret, list.end))) return undefined;
  let following: number | undefined;
  let last: number | undefined;
  for (let index = 0; fields[`${path}.${index}`]; index++) {
    const { start, end }: Range = fields[`${path}.${index}`]!.range;
    if (start.line > line || end.line < line) continue;
    if (!caret || (atOrBefore(start, caret) && atOrBefore(caret, end))) return index;
    if (following == null && atOrBefore(caret, end)) following = index;
    last = index;
  }
  return following ?? last;
}

export function useChange<T extends HTMLElement>(handler: (event: Event) => void) {
  const ref = useRef<T>(null);
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const listener = (event: Event) => latest.current(event);
    element.addEventListener("change", listener);
    return () => element.removeEventListener("change", listener);
  }, []);
  return ref;
}
