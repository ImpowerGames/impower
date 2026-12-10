import {
  SCAN_CLOSE,
  SCAN_OPEN,
  SPAN_CLOSE,
  readSpanOpen,
  readTagCode,
} from "../../src/display/displayStyle";
import { tagMarks } from "../../src/display/shorthandTags";

export interface StyleRun {
  text: string;
  marks?: string[];
  value?: true;
}

export function styleRuns(text: string): StyleRun[] {
  const runs: StyleRun[] = [];
  const marks: { mark: string; tag?: string }[] = [];
  let value = false;
  let current: StyleRun | null = null;
  for (let i = 0; i < text.length; ) {
    const char = text[i]!;
    const tag = readTagCode(text, i);
    const shorthand = tag && tagMarks(tag.content);
    const closed = tag?.content.startsWith("/")
      ? marks.findLastIndex((entry) => entry.tag === tag.content.slice(1))
      : -1;
    if (tag && (shorthand || closed >= 0)) {
      if (shorthand) marks.push({ mark: shorthand.marks, tag: shorthand.tag });
      else marks.splice(closed, 1);
      current = null;
      i = tag.next;
      continue;
    }
    const opened = readSpanOpen(text, i);
    if (opened) {
      marks.push({ mark: opened.mark });
      current = null;
      i = opened.next;
      continue;
    }
    i++;
    if (char === SCAN_OPEN || char === SCAN_CLOSE) {
      value = char === SCAN_OPEN;
      current = null;
    } else if (char === SPAN_CLOSE) {
      const span = marks.findLastIndex((entry) => entry.tag === undefined);
      if (span >= 0) marks.splice(span, 1);
      current = null;
    } else {
      if (!current) {
        current = { text: "" };
        if (marks.length > 0) current.marks = marks.map((entry) => entry.mark);
        if (value) current.value = true;
        runs.push(current);
      }
      current.text += char;
    }
  }
  return runs;
}
