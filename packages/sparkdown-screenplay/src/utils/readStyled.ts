import type { SyntaxNode, Tree } from "@lezer/common";
import {
  type PartCode,
  type StoryPartCodes,
  collectStoryParts,
  spanTags,
  writePartRange,
} from "@impower/sparkdown/src/compiler/lower";
import { isControlledTextDirective, statementsFrom } from "@impower/sparkdown/src/compiler/syntax";
import { appendPart, compileTag, type CompiledTag, type PrintedPart, type StoryPart } from "../../../sparkdown/src/display/storyParts";
import { readStoryTag, STORY_TAG_HELP } from "../../../sparkdown/src/display/storyTags";
import { isPrintedTag } from "./styleText";
import { styledLength } from "./styledParts";

export const SHOWN_AS_SOURCE: ReadonlySet<string> = new Set(["LuauInterpolatedStringExpression", "Divert"]);

const UNPRINTED = new Set(["ImageCommand", "AudioCommand", "TextCommand"]);

const ESCAPE_MARK = "EscapeMark";

const isPitchTag = (content: string): boolean => {
  const { name } = readStoryTag(content);
  return name === "pitch" || STORY_TAG_HELP[name]?.closedBy === "pitch";
};

export interface StyledReading {
  styled: PrintedPart[];
  at?: number[];
}

export interface OpenTag {
  name: string;
  content: string;
}

const applyTag = (open: OpenTag[], content: string): OpenTag[] => {
  if (!isPrintedTag(content)) return open;
  const tag = readStoryTag(content);
  if (!tag.closes) return [...open, { name: tag.name, content }];
  const index = open.findLastIndex((entry) => entry.name === tag.name);
  return index >= 0 ? open.filter((_, at) => at !== index) : open;
};

const tagContent = (tag: CompiledTag): string =>
  tag.closes ? `/${tag.name}` : tag.argument !== undefined ? `${tag.name}=${tag.argument}` : tag.name;

const tagPart = (content: string): StoryPart[] => {
  const tag = compileTag(content);
  return tag ? [{ kind: "tag", tag }] : [];
};

const restoringParts = (open: readonly OpenTag[], restored: readonly OpenTag[]): StoryPart[] => [
  ...open
    .filter((entry) => !restored.includes(entry))
    .reverse()
    .flatMap((entry) => tagPart(`/${entry.name}`)),
  ...restored.filter((entry) => !open.includes(entry)).flatMap((entry) => tagPart(entry.content)),
];

export const withTagsRestored = (reading: StyledReading, before: readonly OpenTag[]): StyledReading => {
  let open = [...before];
  const start = open;
  for (const run of reading.styled) {
    if (run.kind === "tag") open = applyTag(open, tagContent(run.tag));
  }
  const runs = restoringParts(open, start);
  if (runs.length === 0) return reading;
  return { ...reading, styled: [...reading.styled, ...runs] };
};

const LINE_ENDS = new Set(["Break", "Carry", "Chain"]);

function* childrenAfter(node: SyntaxNode, at: number): Generator<SyntaxNode, void> {
  for (let child = node.childAfter(at); child; child = child.nextSibling) yield child;
}

const walkOpenTags = (
  nodes: Iterable<SyntaxNode>,
  range: { from: number; to: number },
  read: (from: number, to: number) => string,
  opaque: (node: SyntaxNode) => boolean,
  restored?: (at: number, open: readonly OpenTag[], before: readonly OpenTag[]) => void,
): OpenTag[] => {
  let open: OpenTag[] = [];
  let beforeSuppression: OpenTag[] | undefined;
  const visit = (children: Iterable<SyntaxNode>) => {
    for (const child of children) {
      if (child.from >= range.to) break;
      const inside = child.from >= range.from;
      if (child.name === "TextCommand") {
        if (inside && child.to <= range.to) open = applyTag(open, read(child.from + 1, child.to - 1));
        continue;
      }
      if (opaque(child)) continue;
      if (inside && LINE_ENDS.has(child.name)) {
        open = [];
        beforeSuppression = undefined;
        continue;
      }
      if (inside && child.name === "ChoiceSuppression") beforeSuppression = open;
      if (inside && child.name === "ChoiceInnerText" && beforeSuppression) {
        restored?.(child.from, open, beforeSuppression);
        open = beforeSuppression;
        beforeSuppression = undefined;
      }
      const span = inside ? spanTags(child, { read }) : undefined;
      if (span) open = applyTag(open, span.open);
      visit(childrenAfter(child, range.from));
      if (span && child.to <= range.to) open = applyTag(open, span.close);
    }
  };
  visit(nodes);
  return open;
};

export const openTagsBefore = (
  tree: Tree,
  lineStart: number,
  at: number,
  read: (from: number, to: number) => string,
  opaque: (node: SyntaxNode) => boolean,
): OpenTag[] => walkOpenTags(statementsFrom(tree, lineStart + 1), { from: lineStart, to: at }, read, opaque);

const suppressionRestores = (
  node: SyntaxNode,
  range: { from: number; to: number },
  read: (from: number, to: number) => string,
  hidden: (child: SyntaxNode) => boolean,
): PartCode[] => {
  const restores: PartCode[] = [];
  walkOpenTags(childrenAfter(node, range.from), range, read, hidden, (at, open, before) => {
    for (const part of restoringParts(open, before)) restores.push({ at, part, closes: true, depth: -1 });
  });
  return restores;
};

const withMark = (
  { mark, ...code }: PartCode,
  read: (from: number, to: number) => string,
): PartCode<PrintedPart> => {
  if (!mark || code.part.kind !== "tag") return code;
  const { from, to } = mark;
  const written = { text: read(from, to), before: read(Math.max(from - 1, 0), from), after: read(to, to + 1) };
  return { ...code, part: { ...code.part, mark: written } };
};

export const readStyled = (
  node: SyntaxNode,
  read: (from: number, to: number) => string,
  skipped: (descendant: SyntaxNode) => boolean = () => false,
  replaced?: (descendant: SyntaxNode) => StyledReading | undefined,
  positions = false,
  range: { from: number; to: number } = node,
): StyledReading => {
  const ctx = { read, rawTextDirectives: true as const };
  const hidden = (child: SyntaxNode) =>
    skipped(child) ||
    UNPRINTED.has(child.name) ||
    isControlledTextDirective(child) ||
    child.name === ESCAPE_MARK;
  const carriedTag = (child: SyntaxNode) => {
    if (child.name !== "TextCommand") return false;
    const content = read(child.from + 1, child.to - 1);
    return isPrintedTag(content) || isPitchTag(content);
  };
  const { codes, marks } = collectStoryParts(
    node,
    range.from,
    range.to,
    ctx,
    (child) => !carriedTag(child) && (hidden(child) || SHOWN_AS_SOURCE.has(child.name)),
  );
  const spans: StoryPartCodes<PrintedPart> = { marks, codes: codes.map((code) => withMark(code, read)) };
  spans.codes.push(...suppressionRestores(node, range, read, hidden));
  const cuts: { from: number; to: number; text?: StyledReading }[] = [];
  const visit = (parent: SyntaxNode) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (child.to <= range.from || child.from >= range.to) continue;
      if (hidden(child)) {
        if (child.from < child.to) {
          spans.marks.push({ from: child.from, to: child.to });
        }
        if (child.name === ESCAPE_MARK) {
          spans.codes.push({ at: child.from, part: { kind: "escape" }, closes: false, depth: 0 });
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
  spans.codes.sort((a, b) => a.at - b.at || Number(b.closes) - Number(a.closes));
  spans.marks.sort((a, b) => a.from - b.from);
  const cursor = { code: 0, mark: 0 };
  const at = positions ? ([] as number[]) : undefined;
  const styled: PrintedPart[] = [];
  const write = (from: number, to: number, kind: "text" | "source") => {
    for (const piece of writePartRange(spans, from, to, ctx, cursor, at)) {
      appendPart(styled, typeof piece === "string" ? { kind, text: piece } : piece);
    }
  };
  let pos = range.from;
  for (const cut of cuts) {
    write(pos, cut.from, "text");
    if (cut.text) {
      for (const run of cut.text.styled) appendPart(styled, run);
      at?.push(...(cut.text.at ?? new Array<number>(styledLength(cut.text.styled)).fill(-1)));
    } else {
      write(cut.from, cut.to, "source");
    }
    pos = cut.to;
  }
  write(pos, range.to, "text");
  return at ? { styled, at } : { styled };
};
