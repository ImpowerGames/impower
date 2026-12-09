import type { SyntaxNode } from "@lezer/common";
import {
  type SpanCode,
  collectDisplaySpans,
  writeStyledRange,
} from "../../../sparkdown/src/compiler/lower/utils/displaySpans";
import { SCAN_CLOSE, SCAN_OPEN, readTagCode, tagCode } from "../../../sparkdown/src/display/displayStyle";
import { readStoryTag } from "../../../sparkdown/src/display/storyTags";
import { isPrintedTag } from "./styleText";

export const SHOWN_AS_SOURCE: ReadonlySet<string> = new Set(["LuauInterpolatedStringExpression", "Divert"]);

const UNPRINTED = new Set(["ImageCommand", "AudioCommand", "TextCommand"]);

const ESCAPE_MARKS = new Set(["Escape_c1", "Escape_c3", "Escape_c5"]);

export interface StyledReading {
  styled: string;
  at?: number[];
}

export const withOpenTagsClosed = (reading: StyledReading): StyledReading => {
  const open: string[] = [];
  for (let i = 0; i < reading.styled.length; ) {
    const code = readTagCode(reading.styled, i);
    if (!code) {
      i += 1;
      continue;
    }
    i = code.next;
    if (!isPrintedTag(code.content)) continue;
    const tag = readStoryTag(code.content);
    const index = open.lastIndexOf(tag.name);
    if (!tag.closes) open.push(tag.name);
    else if (index >= 0) open.splice(index, 1);
  }
  if (open.length === 0) return reading;
  const closes = open
    .reverse()
    .map((name) => tagCode(`/${name}`))
    .join("");
  return reading.at
    ? { styled: reading.styled + closes, at: [...reading.at, ...new Array<number>(closes.length).fill(-1)] }
    : { styled: reading.styled + closes };
};

interface OpenTag {
  name: string;
  content: string;
}

const suppressionRestores = (
  node: SyntaxNode,
  range: { from: number; to: number },
  read: (from: number, to: number) => string,
  hidden: (child: SyntaxNode) => boolean,
): SpanCode[] => {
  const restores: SpanCode[] = [];
  let open: OpenTag[] = [];
  let beforeSuppression: OpenTag[] | undefined;
  const visit = (parent: SyntaxNode) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (child.to <= range.from || child.from >= range.to) continue;
      if (child.name === "ChoiceSuppression") beforeSuppression = [...open];
      if (child.name === "ChoiceInnerText" && beforeSuppression) {
        const restored = beforeSuppression;
        const codes = [
          ...open
            .filter((entry) => !restored.includes(entry))
            .reverse()
            .map((entry) => tagCode(`/${entry.name}`)),
          ...restored.filter((entry) => !open.includes(entry)).map((entry) => tagCode(entry.content)),
        ];
        for (const code of codes) restores.push({ at: child.from, code, closes: true, depth: -1 });
        open = restored;
        beforeSuppression = undefined;
      }
      if (child.name === "TextCommand") {
        const content = read(child.from + 1, child.to - 1);
        if (child.from >= range.from && child.to <= range.to && isPrintedTag(content)) {
          const tag = readStoryTag(content);
          if (!tag.closes) {
            open.push({ name: tag.name, content });
          } else {
            const index = open.findLastIndex((entry) => entry.name === tag.name);
            if (index >= 0) open = open.filter((_, at) => at !== index);
          }
        }
      } else if (!hidden(child)) {
        visit(child);
      }
    }
  };
  visit(node);
  return restores;
};

export const readStyled = (
  node: SyntaxNode,
  read: (from: number, to: number) => string,
  skipped: (descendant: SyntaxNode) => boolean = () => false,
  replaced?: (descendant: SyntaxNode) => StyledReading | undefined,
  positions = false,
  range: { from: number; to: number } = node,
): StyledReading => {
  const ctx = { read };
  const hidden = (child: SyntaxNode) =>
    skipped(child) || UNPRINTED.has(child.name) || ESCAPE_MARKS.has(child.name);
  const printedTag = (child: SyntaxNode) =>
    child.name === "TextCommand" && isPrintedTag(read(child.from + 1, child.to - 1));
  const spans = collectDisplaySpans(
    node,
    range.from,
    range.to,
    ctx,
    (child) => !printedTag(child) && (hidden(child) || SHOWN_AS_SOURCE.has(child.name)),
  );
  spans.codes.push(...suppressionRestores(node, range, read, hidden));
  spans.codes.sort((a, b) => a.at - b.at || Number(b.closes) - Number(a.closes));
  const cuts: { from: number; to: number; text?: StyledReading }[] = [];
  const visit = (parent: SyntaxNode) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (child.to <= range.from || child.from >= range.to) continue;
      if (hidden(child)) {
        if (child.from < child.to) {
          spans.marks.push({ from: child.from, to: child.to });
        }
        const text = replaced?.(child);
        if (text !== undefined) {
          cuts.push({ from: child.from, to: child.to, text });
        }
      } else if (SHOWN_AS_SOURCE.has(child.name)) {
        cuts.push({ from: child.from, to: child.to });
      } else {
        visit(child);
      }
    }
  };
  visit(node);
  spans.marks.sort((a, b) => a.from - b.from);
  const cursor = { code: 0, mark: 0 };
  const at = positions ? [] as number[] : undefined;
  let out = "";
  let pos = range.from;
  for (const cut of cuts) {
    out += writeStyledRange(spans, pos, cut.from, ctx, cursor, at);
    if (cut.text) {
      out += cut.text.styled;
      at?.push(...(cut.text.at ?? new Array<number>(cut.text.styled.length).fill(-1)));
    } else {
      out += SCAN_OPEN;
      at?.push(-1);
      out += writeStyledRange(spans, cut.from, cut.to, ctx, cursor, at);
      out += SCAN_CLOSE;
      at?.push(-1);
    }
    pos = cut.to;
  }
  out += writeStyledRange(spans, pos, range.to, ctx, cursor, at);
  return at ? { styled: out, at } : { styled: out };
};
