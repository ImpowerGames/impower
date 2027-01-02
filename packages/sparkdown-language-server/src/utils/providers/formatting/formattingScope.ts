import { type FormatType, SparkdownAnnotations, SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { ChangeSet } from "@codemirror/state";
import { Tree } from "@lezer/common";
import { type Position, type Range } from "vscode-languageserver";
import { outermostFlowAt } from "./flowBodies";
import { type Span } from "./formattingEdits";

export interface FormattingScope {
  from: number;
  to?: number;
  range?: Range | Position;
  walk: Partial<Span>;
  reachesEnd: boolean;
}

const FIRST_SEARCH_REACH = 4096;

class Sections {
  constructor(
    protected readonly document: SparkdownDocument,
    protected readonly tree: Tree | undefined,
    protected readonly annotations: SparkdownAnnotations,
  ) {}

  around({ from, to }: Span): Span {
    return { from: this.startAtOrAbove(from), to: this.startBelow(to) };
  }

  protected isStart(type: FormatType, at: number): boolean {
    if (type === "scene_begin") return true;
    return (
      type === "top_level_begin" &&
      !outermostFlowAt(this.tree, at) &&
      this.document.positionAt(at).character === 0 &&
      !/\s/.test(this.document.read(at, at + 1))
    );
  }

  protected lineStart(pos: number): number {
    return this.document.offsetAt({ line: this.document.lineAt(pos), character: 0 });
  }

  protected lineEnd(pos: number): number {
    const line = this.document.lineAt(pos);
    return this.document.offsetAt({ line, character: 0 }) + this.document.getLineText(line).replace(/[\r\n]+$/, "").length;
  }

  protected startAtOrAbove(pos: number): number {
    let to = this.lineEnd(pos);
    for (let reach = FIRST_SEARCH_REACH; to > 0; reach *= 2) {
      const from = Math.max(0, to - reach);
      let start = -1;
      this.annotations.formatting.between(from, to, (at, _to, { type }) => {
        if (at > start && this.isStart(type, at)) start = at;
      });
      if (start >= 0) return this.lineStart(start);
      to = from;
    }
    return 0;
  }

  protected startBelow(pos: number): number {
    const end = this.lineEnd(pos);
    const mark = this.annotations.formatting.iter(end);
    while (mark.value) {
      if (mark.from > end && this.isStart(mark.value.type, mark.from)) return this.lineStart(mark.from);
      mark.next();
    }
    return this.document.length;
  }
}

export function requestedSpan(
  document: SparkdownDocument,
  range: Range | Position | undefined,
  typedAt: Position | undefined,
  dirty: Span | undefined,
): Span | undefined {
  if (typedAt) return { from: document.offsetAt(typedAt), to: document.offsetAt(typedAt) };
  if (!range) return dirty;
  if ("start" in range) return { from: document.offsetAt(range.start), to: document.offsetAt(range.end) };
  return { from: document.offsetAt(range), to: document.length };
}

export function formattingScope(
  document: SparkdownDocument,
  tree: Tree | undefined,
  annotations: SparkdownAnnotations,
  requested: Span | undefined,
  selection: Range | Position | undefined,
): FormattingScope {
  if (!requested || document.length === 0) return { from: 0, range: selection, walk: {}, reachesEnd: true };
  const section = new Sections(document, tree, annotations).around(requested);
  return {
    from: section.from,
    to: selection ? requested.to : section.to,
    range: selection ?? document.range(section.from, section.to),
    walk: section,
    reachesEnd: section.to >= document.length,
  };
}

export function scopeThrough(
  { from, to, range, walk, reachesEnd }: FormattingScope,
  before: SparkdownDocument,
  after: SparkdownDocument,
  changes: ChangeSet,
): FormattingScope {
  const start = (at: number) => changes.mapPos(at, -1);
  const end = (at: number) => changes.mapPos(at, 1);
  const startPosition = (at: Position) => after.positionAt(start(before.offsetAt(at)));
  const endPosition = (at: Position) => after.positionAt(end(before.offsetAt(at)));
  return {
    from: start(from),
    to: to === undefined ? undefined : end(to),
    range: range && ("start" in range ? { start: startPosition(range.start), end: endPosition(range.end) } : startPosition(range)),
    walk: {
      from: walk.from === undefined ? undefined : start(walk.from),
      to: walk.to === undefined ? undefined : end(walk.to),
    },
    reachesEnd,
  };
}
