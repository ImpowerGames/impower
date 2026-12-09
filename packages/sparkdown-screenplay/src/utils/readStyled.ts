import type { SyntaxNode } from "@lezer/common";
import {
  collectDisplaySpans,
  writeStyledRange,
} from "../../../sparkdown/src/compiler/lower/utils/displaySpans";
import { SCAN_CLOSE, SCAN_OPEN, isStyleCode, stripStyleCodes } from "../../../sparkdown/src/display/displayStyle";
import { isPrintedTag } from "./styleText";

export const SHOWN_AS_SOURCE: ReadonlySet<string> = new Set(["LuauInterpolatedStringExpression", "Divert"]);

const UNPRINTED = new Set(["ImageCommand", "AudioCommand", "TextCommand"]);

const ESCAPE_MARKS = new Set(["Escape_c1", "Escape_c3", "Escape_c5"]);

export interface StyledReading {
  styled: string;
  at?: number[];
}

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
  const printed = stripStyleCodes(out);
  if (printed.length < out.length && printed.trim() === "" && !out.includes(SCAN_OPEN)) {
    const kept = [...out].flatMap((char, index) => (isStyleCode(char) ? [] : [index]));
    return at ? { styled: printed, at: kept.map((index) => at[index]!) } : { styled: printed };
  }
  return at ? { styled: out, at } : { styled: out };
};
