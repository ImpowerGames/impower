import { droppedEntries } from "../syntax/layoutStreams";
import { locateProp, propSpan } from "../syntax/styleSyntax";

export function rebaseSparkleSpans(trees: unknown, lines: number, offset: number): void {
  if (lines === 0 && offset === 0) return;
  const move = (span: { line: number; from: number; to: number }) => {
    span.line += lines;
    span.from += offset;
    span.to += offset;
  };
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    const at = propSpan(value);
    if (at) {
      move(at);
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const record = value as Record<string, unknown>;
    const span = record["span"] as { line: number; from: number; to: number } | undefined;
    if (typeof record["exprId"] === "string" && record["exprId"] !== "" && span) {
      move(span);
    }
    for (const dropped of droppedEntries(record)) {
      const span = propSpan(dropped);
      if (span) {
        move(span);
      }
    }
    for (const key in record) {
      if (key !== "span") visit(record[key]);
    }
  };
  visit(trees);
}

const cloneWithSymbols = <T>(
  value: T,
  seen = new Map<object, unknown>(),
): T => {
  if (!value || typeof value !== "object") return value;
  const existing = seen.get(value);
  if (existing !== undefined) return existing as T;
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(value, out);
    for (const item of value) out.push(cloneWithSymbols(item, seen));
    const span = propSpan(value);
    return (span ? locateProp(out, cloneWithSymbols(span, seen)) : out) as T;
  }
  const out: Record<PropertyKey, unknown> = {};
  seen.set(value, out);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(descriptors)) {
    const desc = descriptors[key as keyof typeof descriptors]!;
    if ("value" in desc) {
      Object.defineProperty(out, key, {
        ...desc,
        value: cloneWithSymbols(desc.value, seen),
      });
    } else {
      Object.defineProperty(out, key, desc);
    }
  }
  return out as T;
};

export function rebasedSparkleSpans<T>(
  trees: T,
  lines: number,
  offset: number,
): T {
  if (lines === 0 && offset === 0) return trees;
  const copy = cloneWithSymbols(trees);
  rebaseSparkleSpans(copy, lines, offset);
  return copy;
}
