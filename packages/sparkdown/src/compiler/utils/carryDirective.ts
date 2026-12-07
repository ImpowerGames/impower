import type {
  CarriedClauses,
  CarriedDirective,
  CarriedWith,
} from "../../display/displayStyle";
import { getNumberValue } from "../../display/getNumberValue";
import { getTimeValue } from "../../display/getTimeValue";
import {
  DIRECTIVE_CLOSERS,
  directiveOwners,
  readDirective,
  readSourceDirective,
  type DirectiveBracket,
  type DirectiveClause,
  type DirectiveReading,
} from "./readDirective";

export function carriedClauses(
  clauses: readonly DirectiveClause<{ text: string }>[],
): CarriedClauses {
  const values: CarriedClauses = {};
  for (const { word, takesValue, value } of clauses) {
    const key = word.text;
    const read = !takesValue
      ? true
      : key === "after" || key === "over"
        ? getTimeValue(value?.text)
        : key === "to"
          ? getNumberValue(value?.text, undefined)
          : value?.text;
    values[key] = read ?? null;
  }
  return values;
}

function carriedReading(reading: DirectiveReading, written: string): CarriedDirective {
  const owners = directiveOwners(reading.kind, reading.clauses);
  const clauses = carriedClauses(owners.line);
  if (reading.kind === "image") {
    const framing = reading.clauses.findLast((clause) => clause.word.text === "to");
    if (framing) clauses["to"] = framing.value?.text ?? null;
  }
  const withs = owners.withs.flatMap((entry): CarriedWith[] =>
    entry.name ? [{ name: entry.name.text, clauses: carriedClauses(entry.clauses) }] : [],
  );
  return {
    written,
    bracket: reading.bracket,
    kind: reading.kind,
    ...(reading.control ? { control: reading.control.text } : {}),
    ...(reading.target ? { target: reading.target.text } : {}),
    names: reading.names.map((name) => name.text),
    ...(reading.destination ? { destination: reading.destination.text } : {}),
    clauses,
    ...(withs.length > 0 ? { with: withs } : {}),
  };
}

export function carryDirective(
  node: { name: string; from: number; to: number },
  read: (from: number, to: number) => string,
): { directive: CarriedDirective; to: number } | undefined {
  const source = readSourceDirective(node, read);
  if (!source) return undefined;
  const to = source.contentTo + DIRECTIVE_CLOSERS[source.bracket].length;
  return { directive: carriedReading(source, read(node.from, to)), to };
}

export function carryBuiltDirective(
  bracket: DirectiveBracket,
  content: string,
): CarriedDirective {
  const opener = bracket === "image" ? "[[" : "((";
  return carriedReading(
    readDirective(bracket, content),
    `${opener}${content}${DIRECTIVE_CLOSERS[bracket]}`,
  );
}
