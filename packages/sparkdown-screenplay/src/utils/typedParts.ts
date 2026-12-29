import {
  isTextPart,
  writtenRaw,
  writtenTag,
  type MarkedTagPart,
  type PrintedPart,
  type WrittenMark,
} from "../../../sparkdown/src/display/storyParts";

interface MarkPair {
  readonly open: number;
  readonly close: number;
  readonly opener: WrittenMark;
  readonly closer: WrittenMark;
}

const JOINS_A_MARK = /[\p{L}\p{N}*/_\-^~:\\]/u;

const TOUCHES_A_MARK = /[\p{L}.,!?]/u;

const MARK_CHARACTER = /[*/_\-^~:]/g;

const markOf = (part: PrintedPart): WrittenMark | undefined =>
  part.kind === "tag" ? (part as MarkedTagPart).mark : undefined;

const markPairs = (parts: readonly PrintedPart[]): MarkPair[] => {
  const pairs: MarkPair[] = [];
  const opened: { open: number; opener: WrittenMark }[] = [];
  parts.forEach((part, index) => {
    const mark = markOf(part);
    if (part.kind !== "tag" || !mark) return;
    if (!part.tag.closes) {
      opened.push({ open: index, opener: mark });
      return;
    }
    const last = opened.pop();
    if (last?.opener.text === mark.text) pairs.push({ ...last, close: index, closer: mark });
  });
  return pairs;
};

const pieceOf = (part: PrintedPart, next: PrintedPart | undefined): string => {
  if (part.kind === "raw") return writtenRaw(part.text);
  if (part.kind === "escape") return next?.kind === "text" ? "\\" : "";
  if (part.kind === "tag") return writtenTag(part.tag);
  return isTextPart(part) ? part.text : "";
};

const escapedMarks = (text: string, marks: ReadonlySet<string>, escaped: boolean): string =>
  marks.size === 0
    ? text
    : text.replace(MARK_CHARACTER, (mark, at: number) => (marks.has(mark) && !(escaped && at === 0) ? `\\${mark}` : mark));

const mayStandBefore = (written: string, typed: string): boolean => written === typed || !JOINS_A_MARK.test(written);

const mayStandAfter = (written: string, typed: string): boolean => written !== ">" && mayStandBefore(written, typed);

const mayStandInside = (written: string, typed: string): boolean => written === typed || TOUCHES_A_MARK.test(written);

export function typedParts(parts: readonly PrintedPart[]): string {
  let pairs = markPairs(parts);
  const writtenAsTags = new Set<string>();
  while (true) {
    const pieces = parts.map((part, index) =>
      part.kind === "text"
        ? escapedMarks(part.text, writtenAsTags, parts[index - 1]?.kind === "escape")
        : pieceOf(part, parts[index + 1]),
    );
    for (const { open, close, opener, closer } of pairs) {
      pieces[open] = opener.text;
      pieces[close] = closer.text;
    }
    const starts: number[] = [];
    let text = "";
    for (const piece of pieces) {
      starts.push(text.length);
      text += piece;
    }
    const before = (index: number) => text.charAt(starts[index]! - 1);
    const after = (index: number) => text.charAt(starts[index]! + pieces[index]!.length);
    const unreadable = pairs.findIndex(
      ({ open, close, opener, closer }) =>
        !mayStandBefore(before(open), opener.before) ||
        !mayStandInside(after(open), opener.after) ||
        !mayStandInside(before(close), closer.before) ||
        !mayStandAfter(after(close), closer.after),
    );
    if (unreadable < 0) return text;
    writtenAsTags.add(pairs[unreadable]!.opener.text[0]!);
    pairs = pairs.filter((_, index) => index !== unreadable);
  }
}
