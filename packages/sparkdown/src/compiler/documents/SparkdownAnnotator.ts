import { ChangeDesc, Line, Range, RangeSet, Text } from "@codemirror/state";
import { type SyntaxNodeRef, Tree } from "@lezer/common";
import { type AnnotationSource, type EmittedAnnotations, keepUnchanged } from "./AnnotationSource";
import { SparkdownAnnotation } from "./SparkdownAnnotation";

const NON_WHITESPACE_REGEX = /\S/;

export interface SparkdownAnnotatorSnapshot {
  current: RangeSet<any>;
  sources: RangeSet<AnnotationSource>;
  tree?: Tree;
  text?: Text;
  uri?: string;
}

export abstract class SparkdownAnnotator<
  AnnotationType extends SparkdownAnnotation = SparkdownAnnotation,
  ConfigType extends Record<string, any> = {},
> {
  current: RangeSet<AnnotationType> = RangeSet.empty;

  protected sources: RangeSet<AnnotationSource> = RangeSet.empty;

  config?: ConfigType;

  text?: Text;

  tree?: Tree;

  uri?: string;

  _annotationType!: AnnotationType;

  constructor(config?: ConfigType) {
    this.config = config;
  }

  update(tree: Tree, text: Text, uri?: string) {
    this.tree = tree;
    this.text = text;
    if (uri !== undefined) this.uri = uri;
  }

  mapState(_changes: ChangeDesc) {}

  snapshot(): SparkdownAnnotatorSnapshot {
    return {
      current: this.current,
      sources: this.sources,
      tree: this.tree,
      text: this.text,
      uri: this.uri,
    };
  }

  restore(snapshot: SparkdownAnnotatorSnapshot) {
    this.current = snapshot.current as RangeSet<AnnotationType>;
    this.sources = snapshot.sources;
    this.tree = snapshot.tree;
    this.text = snapshot.text;
    this.uri = snapshot.uri;
  }

  begin(_iterateFrom: number, _iterateTo: number) {}

  end() {}

  clear() {
    this.current = RangeSet.empty;
    this.sources = RangeSet.empty;
  }

  mapThrough(changes: ChangeDesc) {
    this.removeEmittedByDeletedNodes(changes);
    this.current = this.current.map(changes);
    this.sources = this.sources.map(changes);
  }

  private removeEmittedByDeletedNodes(changes: ChangeDesc) {
    const deletions: { filterFrom: number; filterTo: number }[] = [];
    changes.iterChangedRanges((filterFrom, filterTo) => {
      if (filterFrom < filterTo) deletions.push({ filterFrom, filterTo });
    });
    const orphaned = new Set<SparkdownAnnotation>();
    for (const deletion of deletions) {
      this.sources = this.sources.update({
        ...deletion,
        filter: (from, to, source) => {
          if (from < deletion.filterFrom || to > deletion.filterTo) return true;
          orphaned.add(source.annotation);
          return false;
        },
      });
    }
    if (orphaned.size === 0) return;
    const filter = (_from: number, _to: number, value: AnnotationType) => !orphaned.delete(value);
    for (const deletion of deletions) this.current = this.current.update({ ...deletion, filter });
    if (orphaned.size > 0) this.current = this.current.update({ filter });
  }

  replaceAll({ marks, sources }: EmittedAnnotations<AnnotationType>) {
    this.current = marks.length > 0 ? RangeSet.of(marks, true) : RangeSet.empty;
    this.sources = sources.length > 0 ? RangeSet.of(sources, true) : RangeSet.empty;
  }

  replaceEmittedWithin(
    walkFrom: number,
    walkTo: number,
    emitted: EmittedAnnotations<AnnotationType>,
  ) {
    const replaced = new Set<SparkdownAnnotation>();
    this.sources = this.sources.update({
      filterFrom: walkFrom,
      filterTo: walkTo,
      filter: (_from, _to, source) => {
        replaced.add(source.annotation);
        return false;
      },
    });
    const addedOutside = new Set<number>();
    for (const { from } of emitted.marks) {
      if (from < walkFrom || from > walkTo) addedOutside.add(from);
    }
    const replacedOutside: Range<AnnotationType>[] = [];
    const sharingPlace: Range<AnnotationType>[] = [];
    let survivors = this.current.update({
      filterFrom: walkFrom,
      filterTo: walkTo,
      filter: (from, to, value) => {
        if (!value.offNode || replaced.delete(value)) return false;
        if (from < walkFrom || from > walkTo) return true;
        sharingPlace.push(value.range(from, to) as Range<AnnotationType>);
        return false;
      },
    });
    for (const place of addedOutside) {
      survivors = survivors.update({
        filterFrom: place,
        filterTo: place,
        filter: (from, to, value) => {
          if (from !== place) return addedOutside.has(from) || !replaced.delete(value);
          const mark = value.range(from, to) as Range<AnnotationType>;
          if (replaced.delete(value)) replacedOutside.push(mark);
          sharingPlace.push(mark);
          return false;
        },
      });
    }
    if (replaced.size > 0) {
      survivors = survivors.update({ filter: (_from, _to, value) => !replaced.delete(value) });
    }
    const { marks, sources, unchanged } = keepUnchanged(emitted, replacedOutside);
    const dropped = new Set<SparkdownAnnotation>();
    for (const { value } of replacedOutside) if (!unchanged.has(value)) dropped.add(value);
    this.sources = this.sources.update({ add: sources, sort: true });
    this.current = survivors.update({
      add: this.inEmissionOrder(
        marks,
        sources,
        sharingPlace.filter(({ value }) => !dropped.has(value)),
        unchanged,
      ),
      sort: true,
    });
  }

  private inEmissionOrder(
    marks: Range<AnnotationType>[],
    sources: Range<AnnotationSource>[],
    kept: Range<AnnotationType>[],
    unchanged: ReadonlySet<SparkdownAnnotation>,
  ): Range<AnnotationType>[] {
    if (kept.length === 0) return marks;
    const waiting = new Map<number, Range<AnnotationType>[]>();
    for (const mark of kept) {
      const queue = waiting.get(mark.from);
      if (queue) queue.push(mark);
      else waiting.set(mark.from, [mark]);
    }
    const addedFrom = new Map(sources.map(({ from, value }) => [value.annotation, from]));
    const ordered: Range<AnnotationType>[] = [];
    for (const mark of marks) {
      const queue = waiting.get(mark.from) ?? [];
      if (unchanged.has(mark.value)) {
        ordered.push(...queue.splice(0, queue.findIndex(({ value }) => value === mark.value) + 1));
        continue;
      }
      const emittedFrom = addedFrom.get(mark.value) ?? mark.from;
      while (
        queue.length > 0 &&
        !unchanged.has(queue[0]!.value) &&
        this.emittingNodeFrom(queue[0]!) < emittedFrom
      ) {
        ordered.push(queue.shift()!);
      }
      ordered.push(mark);
    }
    for (const queue of waiting.values()) ordered.push(...queue);
    return ordered;
  }

  private emittingNodeFrom(mark: Range<AnnotationType>): number {
    if (!mark.value.offNode) return mark.from;
    let nodeFrom: number | undefined;
    const find = (from: number, _to: number, source: AnnotationSource) => {
      if (source.annotation !== mark.value) return undefined;
      nodeFrom = from;
      return false;
    };
    this.sources.between(mark.from, mark.to, find);
    if (nodeFrom === undefined) this.sources.between(0, Infinity, find);
    return nodeFrom ?? mark.from;
  }

  enter(
    annotations: Range<AnnotationType>[],
    _nodeRef: SyntaxNodeRef,
    _iteratingFrom: number,
    _iteratingTo: number,
  ): Range<AnnotationType>[] {
    return annotations;
  }

  leave(
    annotations: Range<AnnotationType>[],
    _nodeRef: SyntaxNodeRef,
    _iteratingFrom: number,
    _iteratingTo: number,
  ): Range<AnnotationType>[] {
    return annotations;
  }

  read(from: number, to: number) {
    if (!this.text) {
      return "";
    }
    return this.text?.sliceString(from, to);
  }

  readLine(pos: number) {
    if (!this.text) {
      return "";
    }
    const currentLine = this.text.lineAt(pos);
    if (currentLine.number >= this.text.lines) {
      return "";
    }
    return currentLine.text;
  }

  readNextLine(pos: number) {
    if (!this.text) {
      return "";
    }
    const currentLine = this.text.lineAt(pos);
    if (currentLine.number >= this.text.lines) {
      return "";
    }
    const nextLine = this.text.line(currentLine.number + 1);
    return nextLine.text;
  }

  getLineAt(pos: number) {
    if (!this.text) {
      return new Line();
    }
    return this.text.lineAt(pos);
  }

  getNextNonWhitespacePos(pos: number): number {
    if (!this.text) {
      return 0;
    }

    const iter = this.text.iterRange(pos);

    let currentPos = pos;

    while (!iter.done) {
      const chunk = iter.value;

      const match = chunk.search(NON_WHITESPACE_REGEX);

      if (match !== -1) {
        return currentPos + match;
      }

      currentPos += chunk.length;
      iter.next();
    }

    return this.text.length;
  }

  debug() {
    const iter = this.current.iter(0);
    while (iter.value) {
      console.log(
        iter.from,
        iter.to,
        JSON.stringify(this.read(iter.from, iter.to)),
        iter.value,
      );
      iter.next();
    }
  }
}
