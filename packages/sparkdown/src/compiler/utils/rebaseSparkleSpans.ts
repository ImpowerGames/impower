import type { StreamNode } from "../types/SparkleNode";
import { droppedEntries } from "./layoutStreams";
import { propSpan } from "./propSpan";

export function rebaseSparkleSpans(trees: unknown, lines: number, offset: number): void {
  if (lines === 0 && offset === 0) return;
  const move = (span: { line: number; from: number; to: number }) => {
    span.line += lines;
    span.from += offset;
    span.to += offset;
  };
  const visit = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    const record = value as Record<string, unknown>;
    const span = record["span"] as { line: number; from: number; to: number } | undefined;
    if (typeof record["exprId"] === "string" && record["exprId"] !== "" && span) {
      move(span);
    }
    const at = propSpan(record);
    if (at) {
      move(at);
    }
    for (const dropped of droppedEntries(record as StreamNode)) {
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
