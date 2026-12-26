import { ChangeDesc, Line, Range, RangeSet, Text } from "@codemirror/state";
import { type SyntaxNodeRef, Tree } from "@lezer/common";
import {
  type AnnotationSource,
  type EmittedAnnotations,
  type EmittingNode,
  emptyNodesStarting,
  keepUnchanged,
  placesOutside,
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
    const replacedBy = new Map<SparkdownAnnotation, EmittingNode>();
    this.sources = this.sources.update({
      filterFrom: walkFrom,
      filterTo: walkTo,
      filter: (from, to, source) => {
        replaced.add(source.annotation);
        replacedBy.set(source.annotation, { from, to });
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
          if (from < filterFrom) return true;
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
    for (const value of unchanged) replacedBy.delete(value);
    this.sources = this.sources.update({ add: sources, sort: true });
    this.current = survivors.update({
      add: this.inEmissionOrder(marks, sources, sharingPlace, unchanged, replacedBy),
      sort: true,
    });
  }

  private inEmissionOrder(
    marks: Range<AnnotationType>[],
    sources: Range<AnnotationSource>[],
    sharingPlace: Range<AnnotationType>[],
    unchanged: ReadonlySet<SparkdownAnnotation>,
    replacedBy: ReadonlyMap<SparkdownAnnotation, EmittingNode>,
  ): Range<AnnotationType>[] {
    if (sharingPlace.length === 0) return marks;
    const waiting = new Map<number, Range<AnnotationType>[]>();
    for (const mark of sharingPlace) {
      const queue = waiting.get(mark.from);
      if (queue) queue.push(mark);
      else waiting.set(mark.from, [mark]);
    }
    const emittedBy = new Map<SparkdownAnnotation, EmittingNode>();
    for (const { from, to, value } of sources) emittedBy.set(value.annotation, { from, to, onLeave: value.onLeave });
    const keptBy = this.emittingNodesOf(sharingPlace);
    const ordered: Range<AnnotationType>[] = [];
    const isKept = ({ value }: Range<AnnotationType>) => !replacedBy.has(value);
    for (const mark of marks) {
      const queue = waiting.get(mark.from) ?? [];
      if (unchanged.has(mark.value)) {
        const place = queue.findIndex(({ value }) => value === mark.value);
        ordered.push(...queue.splice(0, place + 1).filter(isKept));
        continue;
      }
      const node = emittedBy.get(mark.value) ?? mark;
      const place = queue.findIndex(({ value }) => {
        const old = replacedBy.get(value);
        return old?.from === node.from && old.to === node.to;
      });
      if (place >= 0) {
        ordered.push(...queue.splice(0, place + 1).filter(isKept));
      } else {
        const kept = queue.filter(isKept);
        while (kept.length > 0 && !unchanged.has(kept[0]!.value) && this.emitsBefore(kept.map(keptBy), node)) {
          ordered.push(kept.shift()!);
        }
        const next = kept[0];
        queue.splice(0, next ? queue.indexOf(next) : queue.length);
      }
      ordered.push(mark);
    }
    for (const queue of waiting.values()) ordered.push(...queue.filter(isKept));
    return ordered;
  }

  private emitsBefore([kept, ...later]: EmittingNode[], added: EmittingNode): boolean {
    if (!kept) return false;
    if (kept.from < added.from) return !(kept.onLeave && kept.to >= added.to);
    if (kept.from > added.from || kept.from < kept.to) return !!added.onLeave && kept.to <= added.to;
    if (added.onLeave || !this.tree) return true;
    const laterEmpty = later.filter(({ from, to }) => from === kept.from && to === kept.from);
    return laterEmpty.length >= emptyNodesStarting(this.tree, added);
  }

  private emittingNodesOf(kept: Range<AnnotationType>[]): (mark: Range<SparkdownAnnotation>) => EmittingNode {
    const found = new Map<SparkdownAnnotation, EmittingNode>();
    const collect = (from: number, to: number, { annotation, onLeave }: AnnotationSource) => {
      found.set(annotation, { from, to, onLeave });
    };
    let searched = false;
    return (mark) => {
      if (!mark.value.offNode) return mark;
      if (!found.has(mark.value)) this.sources.between(mark.from, mark.to, collect);
      if (!found.has(mark.value) && !searched) {
        searched = true;
        const wanted = new Set<SparkdownAnnotation>(kept.map(({ value }) => value));
        this.sources.between(0, Infinity, (from, to, source) => {
          if (wanted.has(source.annotation)) collect(from, to, source);
        });
      }
      return found.get(mark.value) ?? mark;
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
