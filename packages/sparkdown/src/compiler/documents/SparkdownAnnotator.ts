import { ChangeDesc, Line, Range, RangeSet, Text } from "@codemirror/state";
import { type SyntaxNodeRef, Tree } from "@lezer/common";
import {
  type AnnotationSource,
  type EmittedAnnotations,
  type EmittingNode,
  emitsBefore,
  keepUnchanged,
  ownNode,
  placesOutside,
  sourceNode,
} from "./AnnotationSource";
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
    this.removeDeleted(changes);
    this.current = this.current.map(changes);
    this.sources = this.sources.map(changes);
  }

  private removeDeleted(changes: ChangeDesc) {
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
    const deleted = new Set<SparkdownAnnotation>();
    for (const { filterFrom, filterTo } of deletions) {
      this.current = this.current.update({
        filterFrom,
        filterTo,
        filter: (from, to, value) => {
          if (!value.offNode) return true;
          if (orphaned.delete(value)) return false;
          const survives =
            from === to ? from === filterFrom || to === filterTo : from < filterFrom || to > filterTo;
          if (!survives) deleted.add(value);
          return survives;
        },
      });
    }
    if (orphaned.size > 0) {
      this.current = this.current.update({ filter: (_from, _to, value) => !orphaned.delete(value) });
    }
    if (deleted.size === 0) return;
    const filter = (_from: number, _to: number, source: AnnotationSource) => !deleted.delete(source.annotation);
    for (const deletion of deletions) this.sources = this.sources.update({ ...deletion, filter });
    if (deleted.size > 0) this.sources = this.sources.update({ filter });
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
    const { places, spans } = placesOutside(emitted, walkFrom, walkTo);
    for (const { filterFrom, filterTo } of spans) {
      survivors = survivors.update({
        filterFrom,
        filterTo,
        filter: (from, to, value) => {
          if (!places.has(from)) return !replaced.delete(value);
          const mark = value.range(from, to) as Range<AnnotationType>;
          (replaced.delete(value) ? replacedOutside : sharingPlace).push(mark);
          return false;
        },
      });
    }
    if (replaced.size > 0) {
      survivors = survivors.update({ filter: (_from, _to, value) => !replaced.delete(value) });
    }
    const { marks, sources } = keepUnchanged(emitted, replacedOutside);
    this.sources = this.sources.update({ add: sources, sort: true });
    this.current = survivors.update({
      add: this.inEmissionOrder(marks, sources, sharingPlace),
      sort: true,
    });
  }

  private inEmissionOrder(
    marks: Range<AnnotationType>[],
    sources: Range<AnnotationSource>[],
    kept: Range<AnnotationType>[],
  ): Range<AnnotationType>[] {
    if (kept.length === 0) return marks;
    const waiting = new Map<number, Range<AnnotationType>[]>();
    for (const mark of kept) {
      const queue = waiting.get(mark.from);
      if (queue) queue.push(mark);
      else waiting.set(mark.from, [mark]);
    }
    const emittedBy = new Map(sources.map((source) => [source.value.annotation, sourceNode(source)]));
    const keptBy = this.emittingNodesOf(kept);
    const goesBefore = (a: Range<AnnotationType>, b: Range<AnnotationType>) => Number(emitsBefore(keptBy(a), keptBy(b)));
    for (const queue of waiting.values()) {
      if (queue.length > 1) queue.sort((a, b) => goesBefore(b, a) - goesBefore(a, b));
    }
    const ordered: Range<AnnotationType>[] = [];
    for (const mark of marks) {
      const queue = waiting.get(mark.from);
      if (queue) {
        const node = emittedBy.get(mark.value) ?? ownNode(mark);
        while (queue.length > 0 && emitsBefore(keptBy(queue[0]!), node)) ordered.push(queue.shift()!);
      }
      ordered.push(mark);
    }
    for (const queue of waiting.values()) ordered.push(...queue);
    return ordered;
  }

  private emittingNodesOf(kept: Range<AnnotationType>[]): (mark: Range<SparkdownAnnotation>) => EmittingNode {
    const found = new Map<SparkdownAnnotation, EmittingNode>();
    const collect = (from: number, to: number, value: AnnotationSource) => {
      found.set(value.annotation, sourceNode({ from, to, value }));
    };
    let searched = false;
    return (mark) => {
      if (!mark.value.offNode) return ownNode(mark);
      if (!found.has(mark.value)) this.sources.between(mark.from, mark.to, collect);
      if (!found.has(mark.value) && !searched) {
        searched = true;
        const wanted = new Set<SparkdownAnnotation>(kept.map(({ value }) => value));
        this.sources.between(0, Infinity, (from, to, source) => {
          if (wanted.has(source.annotation)) collect(from, to, source);
        });
      }
      return found.get(mark.value) ?? ownNode(mark);
    };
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
